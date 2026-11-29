-- =====================================================================
-- התראות: ביטול ידני ושינוי מועד מגיעים גם למתאמנות,
-- וליאור בוחרת אילו סוגי התראות יוצאים (מפתח שחסר = פעיל).
-- =====================================================================
alter table settings add column notify_prefs jsonb not null default '{}'::jsonb;

create function admin_set_notify_prefs(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  k text;
begin
  perform require_admin();
  if jsonb_typeof(p) <> 'object' then raise exception 'invalid_input'; end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('signup', 'order', 'paid', 'auto_cancel', 'waitlist', 'cancelled', 'moved')
       or jsonb_typeof(p -> k) <> 'boolean' then
      raise exception 'invalid_input';
    end if;
  end loop;
  update settings set notify_prefs = p where id;
end;
$$;
revoke execute on function admin_set_notify_prefs(jsonb) from public, anon;
grant execute on function admin_set_notify_prefs(jsonb) to authenticated;

-- ביטול ידני: אחרי הביטול, הודעה למי שהיו רשומים או ברשימת ההמתנה
do $$
declare
  v_def text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'admin_cancel_session';
  v_new := replace(v_def,
    E'  perform log_action(''cancel_session'', p_session, jsonb_build_object(''reason'', p_reason, ''affected'', v_count));',
    E'  perform log_action(''cancel_session'', p_session, jsonb_build_object(''reason'', p_reason, ''affected'', v_count));\n' ||
    E'  if v_count > 0 and exists (select 1 from class_sessions where id = p_session and starts_at > now()) then\n' ||
    E'    perform notify_admins_internal(''class_cancelled_admin'', jsonb_build_object(''session_id'', p_session,\n' ||
    E'      ''user_ids'', (select coalesce(jsonb_agg(distinct user_id), ''[]'') from bookings where session_id = p_session and status = ''cancelled'' and updated_at >= now() - interval ''1 minute'')));\n' ||
    E'  end if;');
  if v_new = v_def then raise exception 'patch for admin_cancel_session did not match'; end if;
  execute v_new;
end $$;

-- שינוי מועד לשיעור שיש בו נרשמים: הודעה להם
do $$
declare
  v_def text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'admin_save_session';
  v_new := replace(v_def,
    E'    if v_s.max_participants > v_old.max_participants then',
    E'    if v_s.starts_at <> v_old.starts_at then\n' ||
    E'      perform notify_admins_internal(''class_moved'', jsonb_build_object(''session_id'', v_s.id, ''old_starts_at'', v_old.starts_at,\n' ||
    E'        ''user_ids'', (select coalesce(jsonb_agg(distinct user_id), ''[]'') from bookings where session_id = v_s.id and status in (''booked'', ''waitlist''))));\n' ||
    E'    end if;\n' ||
    E'    if v_s.max_participants > v_old.max_participants then');
  if v_new = v_def then raise exception 'patch for admin_save_session did not match'; end if;
  execute v_new;
end $$;
