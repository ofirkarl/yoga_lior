-- =====================================================================
-- 0031: הקשחה אחרי ביקורת האבטחה (29.11.2026)
-- איחוד של שתי טיוטות (הצ'אט של הביקורת והצ'אט של התיקונים) למיגרציה אחת.
--
--   1. הצהרת בריאות: כתיבה רק דרך submit_health_declaration, שבודקת את כל שדות
--      החובה ואת אישור ההצהרה בשרת וקובעת את תאריך החתימה. בקשה של ליאור למילוי
--      מחדש נאכפת בהרשמה, באישור הצעה ובכניסה אוטומטית מרשימת ההמתנה.
--   2. "חובה להחליף סיסמה" יורד רק כשהסיסמה באמת השתנתה (טריגר על auth.users).
--   3. מתאמנים לא רואים תפוסה, מינימום ושיעורים פרטיים.
--   4. תשלום מקוון: תשלום כפול מסומן ומודיע לליאור; תשלום שעבר בלי שהכרטיסייה
--      נפתחה נרשם כ"דורש טיפול" במקום שמורנינג תנסה שוב בלי סוף.
--   5. הזמנה ממתינה אחת לכל מוצר, גם בלחיצה כפולה.
--   6. מגבלת אורך לשם ולטלפון (לא נבדקת על שורות קיימות).
-- אין שינוי בנתונים קיימים. שחזור: supabase/rollback/0031_security_hardening_down.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. הצהרת בריאות
-- ---------------------------------------------------------------------
drop policy if exists health_insert on health_declarations;
revoke insert, update, delete on health_declarations from anon, authenticated;

-- הצהרה בתוקף: נחתמה אחרי הבקשה האחרונה של ליאור למלא מחדש (אם הייתה)
create function has_valid_health(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from health_declarations h join profiles p on p.id = h.user_id
    where h.user_id = p_user
      and (p.health_refill_requested_at is null or h.signed_at > p.health_refill_requested_at)
  );
$$;
revoke execute on function has_valid_health(uuid) from public, anon, authenticated;

create or replace function has_health_declaration() returns boolean
language sql stable security definer set search_path = public as $$
  select has_valid_health(auth.uid());
$$;

-- אותם כללים כמו validateHealth ב-src/lib/health.ts
create or replace function submit_health_declaration(p_answers jsonb, p_signature text, p_version text default 'v2')
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id  uuid;
  v_key text;
  yn    constant text[] := array['yes', 'no'];
begin
  if auth.uid() is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_version is distinct from 'v2' or p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    raise exception 'invalid_input';
  end if;
  if length(btrim(coalesce(p_answers ->> 'first_name', ''))) = 0
     or length(btrim(coalesce(p_answers ->> 'last_name', ''))) = 0
     or coalesce(p_answers ->> 'birth_date', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(p_answers ->> 'phone', '') !~ '^\+?[0-9\s-]{9,15}$'
     or not (coalesce(p_answers ->> 'practiced_before', '') = any (yn))
     or (p_answers ->> 'practiced_before' = 'yes' and length(btrim(coalesce(p_answers ->> 'practice_details', ''))) = 0)
     or (p_answers -> 'declaration_accepted') is distinct from 'true'::jsonb
     or length(btrim(coalesce(p_signature, ''))) < 2 then
    raise exception 'invalid_input';
  end if;
  foreach v_key in array array['back_joint_pain', 'health_issue', 'regular_medication', 'surgery',
                               'menstrual_irregularity', 'gynecological_issue', 'anything_else'] loop
    if not (coalesce(p_answers ->> v_key, '') = any (yn)) then
      raise exception 'invalid_input';
    end if;
  end loop;

  insert into health_declarations (user_id, answers, signature_name, form_version, signed_at)
  values (auth.uid(), p_answers, btrim(p_signature), 'v2', now())
  returning id into v_id;
  return v_id;
end;
$$;

-- עדכון הפונקציות במקום להעתיק אותן, ובדיקה שכל החלפה באמת קרתה
do $$
declare
  v_def text;
  v_new text;
  r record;
begin
  for r in
    select * from (values
      ('book_class',
       'if not exists (select 1 from health_declarations where user_id = v_uid) then',
       'if not has_valid_health(v_uid) then'),
      ('accept_offer',
       E'    raise exception ''not_allowed'' using errcode = ''42501'';\n  end if;',
       E'    raise exception ''not_allowed'' using errcode = ''42501'';\n  end if;\n  if not has_valid_health(v_b.user_id) then\n    raise exception ''health_declaration_required'';\n  end if;'),
      -- שתי הלולאות (כניסה אוטומטית והצעה לפי התור) מדלגות על מי שאין לה הצהרה בתוקף
      ('promote_waitlist',
       'if v_ent.id is not null then',
       'if v_ent.id is not null and has_valid_health(v_w.user_id) then'),
      -- והצעה פתוחה לכל הרשימה (סמוך לשיעור) לא נשלחת למי שלא תוכל לאשר אותה
      ('promote_waitlist',
       E'      and coalesce(offer_expires_at, ''-infinity'') <= now();',
       E'      and coalesce(offer_expires_at, ''-infinity'') <= now()\n      and has_valid_health(user_id);'),
      -- בתוך security definer, current_user הוא בעל הפונקציה, אז התנאי הישן תמיד התקיים
      ('sessions_below_minimum',
       'and (is_admin() or current_user <> ''authenticated'')',
       'and is_admin()'),
      -- 5. שתי לחיצות במקביל: השנייה מחכה לראשונה ומקבלת את אותה הזמנה
      ('create_order',
       E'  select * into v_prod from products where id = p_product and active and not is_system;',
       E'  perform pg_advisory_xact_lock(hashtext(''create_order:'' || auth.uid()::text));\n  select * into v_prod from products where id = p_product and active and not is_system;')
    ) as t(fn, old_text, new_text)
  loop
    select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = r.fn;
    if v_def is null then raise exception 'function % not found', r.fn; end if;
    v_new := replace(v_def, r.old_text, r.new_text);
    if v_new = v_def then raise exception 'patch for % did not match', r.fn; end if;
    execute v_new;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2. "חובה להחליף סיסמה" יורד רק כשהסיסמה השתנתה בפועל.
-- איפוס של ליאור (admin-users) מעדכן קודם את הסיסמה ורק אחר כך מדליק את הדגל,
-- כך שהטריגר לא מבטל אותו.
-- ---------------------------------------------------------------------
create function auth_password_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    update profiles set must_change_password = false where id = new.id and must_change_password;
  end if;
  return new;
end;
$$;
revoke execute on function auth_password_changed() from public, anon, authenticated;

create trigger on_auth_password_changed
  after update of encrypted_password on auth.users
  for each row execute function auth_password_changed();

-- נשארת כדי שהאפליקציה (שעדיין קוראת לה) לא תיכשל, אבל כבר לא משנה כלום
create or replace function mark_password_changed() returns void
language plpgsql security definer set search_path = public as $$
begin
  return;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. תפוסה, מינימום ושיעורים פרטיים גלויים רק למנהלת.
-- לוח השיעורים מגיע מ-get_schedule_v2. קריאה ישירה נשארת למנהלת,
-- ולמתאמן רק לשיעורים שיש לו בהם הרשמה (מסך "השיעורים שלי").
-- ---------------------------------------------------------------------
drop policy if exists sessions_read on class_sessions;
create policy sessions_read on class_sessions for select to authenticated using (
  is_admin() or exists (
    select 1 from bookings b where b.session_id = class_sessions.id and b.user_id = auth.uid()
  )
);

-- ---------------------------------------------------------------------
-- 4. תשלום מקוון
-- ---------------------------------------------------------------------
alter table orders add column needs_attention text,
                   add column attention_resolved_at timestamptz;

create or replace function complete_online_order(p_order uuid, p_doc_id text, p_txn text, p_amount numeric) returns orders
language plpgsql security definer set search_path = public as $$
declare
  v_o   orders;
  v_pay uuid;
  v_err text;
begin
  select * into v_o from orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;

  if v_o.status = 'paid' then
    -- אותו מסמך שוב: הודעה כפולה ממורנינג. מסמך אחר: המתאמן שילם פעמיים.
    if v_o.provider_ref is distinct from p_doc_id and not exists (
      select 1 from audit_log where action = 'duplicate_payment' and details ->> 'doc' = p_doc_id
    ) then
      insert into audit_log (actor, action, target_id, details)
      values (null, 'duplicate_payment', p_order,
              jsonb_build_object('doc', p_doc_id, 'txn', p_txn, 'amount', p_amount, 'first_doc', v_o.provider_ref));
      perform notify_admins_internal('duplicate_payment', jsonb_build_object('order_id', p_order, 'amount', p_amount));
    end if;
    return v_o;
  end if;

  if abs(v_o.amount_ils - p_amount) > 0.01 then raise exception 'amount_mismatch'; end if;
  if exists (select 1 from orders where provider_ref = p_doc_id and id <> p_order) then
    raise exception 'doc_already_used';
  end if;
  -- הזמנה שבוטלה בזמן שהתשלום עבר: התשלום הוא מה שקובע.
  -- אם בינתיים נפתחה הזמנה ממתינה חדשה לאותו מוצר, היא מתבטלת (הכסף כבר כאן),
  -- אחרת orders_one_pending נכשל, התשלום לא נרשם ומורנינג מנסה שוב בלי סוף.
  -- אם ישולם גם עליה, היא תחזור בדיוק בדרך הזו.
  if v_o.status = 'cancelled' then
    update orders set status = 'cancelled', cancelled_at = now()
    where user_id = v_o.user_id and product_id = v_o.product_id and status = 'pending' and id <> p_order;
    update orders set status = 'pending', cancelled_at = null where id = p_order;
  end if;
  update orders set provider_ref = p_doc_id where id = p_order;

  begin
    v_o := complete_order_internal(p_order, 'grow', null, p_txn, p_doc_id);
  exception when others then
    -- הכסף התקבל אבל אי אפשר לפתוח כרטיסייה (למשל שיעור ניסיון שכבר ניתן).
    -- רושמים את התשלום, מסמנים "דורש טיפול" ומודיעים לליאור, במקום שמורנינג תנסה שוב בלי סוף.
    v_err := sqlerrm;
    insert into payments (user_id, product_id, amount_ils, method, grow_transaction_id, grow_asmachta, note)
    values (v_o.user_id, v_o.product_id, v_o.amount_ils, 'grow', p_txn, p_doc_id, 'הזמנה מהאפליקציה: לא נפתחה כרטיסייה')
    returning id into v_pay;
    update orders set status = 'paid', paid_at = now(), payment_id = v_pay, provider_ref = p_doc_id,
                      cancelled_at = null, needs_attention = left(v_err, 200)
    where id = p_order returning * into v_o;
    insert into audit_log (actor, action, target_id, details)
    values (null, 'order_needs_attention', p_order, jsonb_build_object('error', left(v_err, 200)));
    perform notify_admins_internal('order_needs_attention', jsonb_build_object('order_id', p_order));
    return v_o;
  end;

  perform notify_admins_internal('order_paid', jsonb_build_object('order_id', p_order));
  return v_o;
end;
$$;

-- תשלומים שדורשים טיפול של ליאור: נכשלה פתיחת כרטיסייה, או תשלום כפול
create function admin_payment_issues()
returns table (order_id uuid, user_id uuid, full_name text, phone text, title text, amount_ils numeric,
               issue text, detail text, at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query
    select o.id, o.user_id, p.full_name, p.phone, o.title, o.amount_ils,
           'no_entitlement'::text, o.needs_attention, o.paid_at
    from orders o join profiles p on p.id = o.user_id
    where o.needs_attention is not null and o.attention_resolved_at is null
    union all
    select o.id, o.user_id, p.full_name, p.phone, o.title, (a.details ->> 'amount')::numeric,
           'duplicate_payment'::text, a.details ->> 'doc', a.created_at
    from audit_log a join orders o on o.id = a.target_id join profiles p on p.id = o.user_id
    where a.action = 'duplicate_payment'
      and not exists (select 1 from audit_log r where r.action = 'payment_issue_resolved'
                        and r.target_id = a.target_id and r.details ->> 'doc' = a.details ->> 'doc')
    order by 9 desc;
end;
$$;

create function admin_resolve_payment_issue(p_order uuid, p_issue text, p_doc text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if p_issue = 'no_entitlement' then
    update orders set attention_resolved_at = now() where id = p_order and needs_attention is not null;
  elsif p_issue <> 'duplicate_payment' then
    raise exception 'invalid_input';
  end if;
  perform log_action('payment_issue_resolved', p_order, jsonb_build_object('issue', p_issue, 'doc', p_doc));
end;
$$;

revoke execute on function admin_payment_issues(), admin_resolve_payment_issue(uuid, text, text) from public, anon;
grant execute on function admin_payment_issues(), admin_resolve_payment_issue(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 5. הזמנה ממתינה אחת לכל מוצר (ב-P אין כרגע כפילויות; הנעילה ב-create_order למעלה)
-- ---------------------------------------------------------------------
create unique index orders_one_pending on orders (user_id, product_id) where status = 'pending';


-- ---------------------------------------------------------------------
-- 6. אורך שם וטלפון. NOT VALID: לא נבדק על שורות קיימות, רק על כתיבה חדשה.
-- ---------------------------------------------------------------------
alter table profiles
  add constraint profiles_name_len check (length(full_name) <= 80) not valid,
  add constraint profiles_phone_fmt check (phone is null or phone ~ '^\+?[0-9 -]{7,20}$') not valid;
