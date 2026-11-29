-- =====================================================================
-- ביטול אוטומטי של שיעור שלא הגיע למינימום נרשמים עד מועד הביטול.
--   settings.auto_cancel       : מופעל או כבוי. מתחיל כבוי: עד שהמתאמנים עוברים לאפליקציה
--                                אין נרשמים, וכל השיעורים היו מתבטלים. מפעילים בהגדרות.
--   class_sessions.keep_open   : "לא לבטל" לשיעור מסוים, גם בלי מינימום
--   class_sessions.auto_checked_at : השיעור כבר נבדק, כדי שלא ייבדק שוב
-- שיעורים שמועד הביטול שלהם כבר עבר לפני ההתקנה מסומנים כנבדקו, ולא יבוטלו.
-- =====================================================================
alter table settings add column auto_cancel boolean not null default false;
alter table class_sessions
  add column keep_open boolean not null default false,
  add column auto_checked_at timestamptz;
update class_sessions set auto_checked_at = now() where cancel_deadline <= now();

-- רץ כל כמה דקות: בודק כל שיעור פעם אחת, כשמועד הביטול שלו מגיע
create function auto_cancel_sessions() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_on     boolean := (select auto_cancel from settings);
  v_s      class_sessions;
  v_b      bookings;
  v_booked int;
  v_count  int := 0;
begin
  for v_s in
    select * from class_sessions
    where status = 'scheduled' and kind <> 'private'
      and auto_checked_at is null and cancel_deadline <= now()
    order by starts_at
    for update skip locked
  loop
    update class_sessions set auto_checked_at = now() where id = v_s.id;
    continue when not v_on or v_s.keep_open or v_s.starts_at <= now();

    select count(*) into v_booked from bookings where session_id = v_s.id and status = 'booked';
    continue when v_booked >= v_s.min_participants;

    update class_sessions set status = 'cancelled', cancel_reason = 'לא נרשמו מספיק משתתפים' where id = v_s.id;
    for v_b in
      select * from bookings
      where session_id = v_s.id and status in ('booked', 'waitlist', 'late_cancel')
      for update
    loop
      if v_b.entitlement_id is not null and v_b.status in ('booked', 'late_cancel') then
        perform refund_entry(v_b.entitlement_id);
      end if;
      update bookings set status = 'cancelled', updated_at = now() where id = v_b.id;
    end loop;
    insert into audit_log (actor, action, target_id, details)
    values (null, 'auto_cancel_session', v_s.id,
            jsonb_build_object('booked', v_booked, 'min', v_s.min_participants));
    perform notify_admins_internal('class_auto_cancelled', jsonb_build_object('session_id', v_s.id, 'booked', v_booked));
    perform notify_admins_internal('class_cancelled_members', jsonb_build_object('session_id', v_s.id));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- "לא לבטל": המנהלת משאירה שיעור מסוים גם בלי מינימום (או מחזירה את הביטול האוטומטי)
create function admin_set_keep_open(p_session uuid, p_keep boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update class_sessions set keep_open = p_keep where id = p_session and status = 'scheduled';
  if not found then
    raise exception 'session_unavailable';
  end if;
  perform log_action('set_keep_open', p_session, jsonb_build_object('keep', p_keep));
end;
$$;

-- כללי הקיום: X (מינימום נרשמים) ו-Y (עד מתי). חלים על המערכת השבועית ועל שיעורים עתידיים.
-- מועד שכבר עבר לא משתנה, וגם לא מועד שהיה עובר בגלל השינוי, כדי ששום שיעור לא יבוטל בהפתעה.
create function admin_set_class_rules(p_auto boolean, p_min int, p_morning_time time, p_evening_hours int)
returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if p_min is null or p_min < 0 or p_min > 50 or p_evening_hours is null or p_evening_hours < 0 or p_evening_hours > 72
     or p_morning_time is null or p_auto is null then
    raise exception 'invalid_input';
  end if;
  update settings set auto_cancel = p_auto, default_min = p_min,
                      morning_cancel_time = p_morning_time, evening_cancel_hours = p_evening_hours
  where id;
  update class_templates set min_participants = least(p_min, max_participants) where true;
  update class_sessions
  set min_participants = least(p_min, max_participants),
      cancel_deadline = case when compute_cancel_deadline(starts_at) > now()
                             then compute_cancel_deadline(starts_at) else cancel_deadline end
  where status = 'scheduled' and kind <> 'private' and cancel_deadline > now();
  perform log_action('set_class_rules', null,
                     jsonb_build_object('auto', p_auto, 'min', p_min, 'morning_time', p_morning_time, 'evening_hours', p_evening_hours));
end;
$$;

revoke execute on function auto_cancel_sessions(), admin_set_keep_open(uuid, boolean),
  admin_set_class_rules(boolean, int, time, int)
  from public, anon, authenticated;
grant execute on function admin_set_keep_open(uuid, boolean), admin_set_class_rules(boolean, int, time, int) to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('yoga-auto-cancel', '*/5 * * * *', 'select public.auto_cancel_sessions()');
  end if;
end;
$$;
