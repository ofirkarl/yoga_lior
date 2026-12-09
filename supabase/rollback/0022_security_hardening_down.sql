-- שחזור למצב שלפני 0022, כפי שנשמר מ-Production ב-29.11.2026 לפני ההחלה.
-- להריץ רק אם 0022 גרמה לתקלה. לא מוחק נתונים: העמודות needs_attention ו-attention_resolved_at
-- נשארות (לא מזיקות), ותקלות תשלום שנרשמו נשארות ב-audit_log.

drop trigger if exists on_auth_password_changed on auth.users;
drop function if exists auth_password_changed();

create policy health_insert on health_declarations for insert to authenticated with check (user_id = auth.uid());
grant insert, update, delete on health_declarations to authenticated;

drop policy if exists sessions_read on class_sessions;
create policy sessions_read on class_sessions for select to authenticated using (is_active_member() or is_admin());

drop index if exists orders_one_pending;
alter table profiles drop constraint if exists profiles_name_len, drop constraint if exists profiles_phone_fmt;
drop function if exists admin_payment_issues();
drop function if exists admin_resolve_payment_issue(uuid, text, text);

CREATE OR REPLACE FUNCTION public.has_health_declaration()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from health_declarations h join profiles p on p.id = h.user_id
    where h.user_id = auth.uid()
      and (p.health_refill_requested_at is null or h.signed_at > p.health_refill_requested_at)
  );
$function$;

CREATE OR REPLACE FUNCTION public.mark_password_changed()
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$
  update profiles set must_change_password = false where id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.submit_health_declaration(p_answers jsonb, p_signature text, p_version text DEFAULT 'v1'::text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  insert into health_declarations (user_id, answers, signature_name, form_version)
  values (auth.uid(), p_answers, p_signature, p_version)
  returning id into v_id;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.complete_online_order(p_order uuid, p_doc_id text, p_txn text, p_amount numeric)
 RETURNS orders LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  v_o orders;
begin
  select * into v_o from orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  if v_o.status = 'paid' then return v_o; end if;
  if abs(v_o.amount_ils - p_amount) > 0.01 then raise exception 'amount_mismatch'; end if;
  if v_o.status = 'cancelled' then
    update orders set status = 'pending', cancelled_at = null where id = p_order;
  end if;
  update orders set provider_ref = p_doc_id where id = p_order;
  v_o := complete_order_internal(p_order, 'grow', null, p_txn, p_doc_id);
  perform notify_admins_internal('order_paid', jsonb_build_object('order_id', p_order));
  return v_o;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sessions_below_minimum(p_hours_ahead integer DEFAULT 24)
 RETURNS TABLE(session_id uuid, title text, starts_at timestamp with time zone, cancel_deadline timestamp with time zone, booked integer, min_participants integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select s.id, s.title, s.starts_at, s.cancel_deadline,
         (select count(*)::int from bookings b where b.session_id = s.id and b.status = 'booked'),
         s.min_participants
  from class_sessions s
  where s.status = 'scheduled' and s.kind <> 'private'
    and s.cancel_deadline between now() and now() + make_interval(hours => p_hours_ahead)
    and (select count(*) from bookings b where b.session_id = s.id and b.status = 'booked') < s.min_participants
    and (is_admin() or current_user <> 'authenticated')
  order by s.cancel_deadline;
$function$;

-- book_class, accept_offer, promote_waitlist, create_order: מחזירים את הטקסט הקודם
do $$
declare v_def text; v_new text; r record;
begin
  for r in select * from (values
    ('book_class', 'if not has_valid_health(v_uid) then', 'if not exists (select 1 from health_declarations where user_id = v_uid) then'),
    ('accept_offer', E'\n  if not has_valid_health(v_b.user_id) then\n    raise exception ''health_declaration_required'';\n  end if;', ''),
    ('promote_waitlist', 'if v_ent.id is not null and has_valid_health(v_w.user_id) then', 'if v_ent.id is not null then'),
    ('promote_waitlist', E'\n      and has_valid_health(user_id);', ';'),
    ('create_order', E'  perform pg_advisory_xact_lock(hashtext(''create_order:'' || auth.uid()::text));\n', '')
  ) as t(fn, old_text, new_text)
  loop
    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = r.fn;
    v_new := replace(v_def, r.old_text, r.new_text);
    if v_new = v_def then raise exception 'rollback patch for % did not match', r.fn; end if;
    execute v_new;
  end loop;
end $$;

drop function if exists has_valid_health(uuid);
