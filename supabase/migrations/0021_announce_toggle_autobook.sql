-- =====================================================================
-- הודעה למתאמנים: מתג הצגה (הטקסט נשמר גם כשהיא כבויה).
-- רשימת המתנה: מי שנרשמה אוטומטית ונכנסה לשיעור מקבלת התראה.
-- =====================================================================
alter table settings add column announcement_on boolean not null default true;

create function admin_set_announcement(p_text text, p_until date, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
begin
  perform require_admin();
  if v_text is not null and length(v_text) > 500 then raise exception 'invalid_input'; end if;
  update settings set announcement = v_text,
    announcement_until = case when v_text is null then null else p_until end,
    announcement_on = coalesce(p_on, true)
  where id;
  perform log_action('announcement_set', null, jsonb_build_object('text', v_text, 'until', p_until, 'on', p_on));
end;
$$;
revoke execute on function admin_set_announcement(text, date, boolean) from public, anon;
grant execute on function admin_set_announcement(text, date, boolean) to authenticated;

create function bookings_notify_autobook() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- מרשימת ההמתנה לשיעור, לא בפעולה של המתאמנת עצמה (אישור הצעה)
  if old.status = 'waitlist' and new.status = 'booked' and new.auto_enroll
     and auth.uid() is distinct from new.user_id then
    perform notify_admins_internal('waitlist_auto_booked', jsonb_build_object('booking_id', new.id));
  end if;
  return new;
end;
$$;
create trigger bookings_notify_autobook after update of status on bookings
  for each row execute function bookings_notify_autobook();
revoke execute on function bookings_notify_autobook() from public, anon, authenticated;
