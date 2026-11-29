-- =====================================================================
-- הצהרת בריאות, גרסה 2
--   * מתאמן רואה את ההצהרה של עצמו (כדי לעדכן אותה, הטופס ממולא מהקודמת).
--     כל עדכון של מתאמן נשמר כהצהרה חדשה וחתומה, וההיסטוריה נשמרת.
--   * ליאור יכולה לערוך את ההצהרה האחרונה (נרשם מי ערך ומתי, בלי התוכן ביומן).
--   * ליאור יכולה לבקש מילוי מחדש: בכניסה הבאה המתאמן יתבקש לעבור על
--     ההצהרה ולחתום שוב לפני שימשיך.
-- =====================================================================

alter table health_declarations
  add column edited_by uuid references profiles (id) on delete set null,
  add column edited_at timestamptz;

alter table profiles add column health_refill_requested_at timestamptz;

create or replace function protect_profile_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and not is_admin() then
    new.id                         := old.id;
    new.email                      := old.email;
    new.username                   := old.username;
    new.role                       := old.role;
    new.status                     := old.status;
    new.must_change_password       := old.must_change_password;
    new.created_at                 := old.created_at;
    new.approved_at                := old.approved_at;
    new.archived_at                := old.archived_at;
    new.health_refill_requested_at := old.health_refill_requested_at;
  end if;
  return new;
end;
$$;

create policy health_self on health_declarations for select to authenticated using (user_id = auth.uid());

-- יש הצהרה בתוקף: נחתמה אחרי הבקשה האחרונה של ליאור למלא מחדש (אם הייתה)
create or replace function has_health_declaration() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from health_declarations h join profiles p on p.id = h.user_id
    where h.user_id = auth.uid()
      and (p.health_refill_requested_at is null or h.signed_at > p.health_refill_requested_at)
  );
$$;

create function admin_update_health_declaration(p_user uuid, p_answers jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  perform require_admin();
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    raise exception 'invalid_input';
  end if;
  select id into v_id from health_declarations where user_id = p_user order by signed_at desc limit 1 for update;
  if v_id is null then
    raise exception 'health_not_found';
  end if;
  -- אישור ההצהרה הוא של המתאמן, ולא משתנה בעריכה
  update health_declarations
  set answers = p_answers || jsonb_build_object('declaration_accepted', answers -> 'declaration_accepted'),
      edited_by = auth.uid(), edited_at = now()
  where id = v_id;
  perform log_action('edit_health_declaration', p_user, '{}'::jsonb);
end;
$$;

create function admin_request_health_refill(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update profiles set health_refill_requested_at = now() where id = p_user and role = 'trainee';
  if not found then
    raise exception 'member_not_found';
  end if;
  perform log_action('request_health_refill', p_user, '{}'::jsonb);
end;
$$;

revoke execute on function admin_update_health_declaration(uuid, jsonb), admin_request_health_refill(uuid)
  from public, anon, authenticated;
grant execute on function admin_update_health_declaration(uuid, jsonb), admin_request_health_refill(uuid) to authenticated;
