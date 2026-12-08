-- =====================================================================
-- בקשת ביטול לסדנה (8.12): התלמיד לא מבטל בעצמו. הוא שולח בקשה,
-- ליאור מקבלת התראה ומחליטה: ביטול עם החזר, ביטול ללא החזר, או השארת ההשתתפות.
-- ההחזר עצמו נעשה ידנית במורנינג; האפליקציה מציגה כמה שולם ומה מגיע לפי התנאים
-- (עד 7 ימים לפני הסדנה: החזר בניכוי 5% דמי ביטול; אחר כך ללא החזר).
-- =====================================================================

alter table bookings
  add column cancel_requested_at timestamptz,
  add column cancel_refund       boolean;  -- ההחלטה של ליאור: עם החזר או בלי

-- התלמיד שולח בקשת ביטול להשתתפות שלו בסדנה
create function request_workshop_cancel(p_booking uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_b bookings;
  v_s class_sessions;
begin
  select * into v_b from bookings where id = p_booking for update;
  if not found or v_b.user_id <> auth.uid() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into v_s from class_sessions where id = v_b.session_id;
  if v_s.kind <> 'workshop' or v_b.status <> 'booked' then raise exception 'cannot_cancel'; end if;
  if v_s.starts_at <= now() then raise exception 'session_started'; end if;
  if v_b.cancel_requested_at is not null then return; end if;
  update bookings set cancel_requested_at = now(), updated_at = now() where id = p_booking;
  perform notify_admins_internal('workshop_cancel_request', jsonb_build_object('booking_id', p_booking));
end;
$$;
revoke all on function request_workshop_cancel(uuid) from public, anon;
grant execute on function request_workshop_cancel(uuid) to authenticated;

-- הבקשות שממתינות להחלטה של ליאור
create function admin_cancel_requests()
returns table (booking_id uuid, user_id uuid, full_name text, phone text, title text, starts_at timestamptz,
               requested_at timestamptz, paid numeric, ticket text, refund_due boolean)
language sql stable security definer set search_path = public as $$
  select b.id, b.user_id, p.full_name, p.phone, s.title, s.starts_at, b.cancel_requested_at,
         pay.amount_ils, e.title,
         b.cancel_requested_at <= (select min(x.starts_at) from class_sessions x
                                   where x.id = s.id or (s.workshop_id is not null and x.workshop_id = s.workshop_id))
                                  - interval '7 days'
  from bookings b
  join class_sessions s on s.id = b.session_id
  join profiles p on p.id = b.user_id
  left join entitlements e on e.id = b.entitlement_id
  left join payments pay on pay.id = e.payment_id
  where is_admin() and b.status = 'booked' and b.cancel_requested_at is not null and s.starts_at > now()
  order by b.cancel_requested_at;
$$;
revoke all on function admin_cancel_requests() from public, anon;
grant execute on function admin_cancel_requests() to authenticated;

-- ההחלטה: p_action = 'refund' | 'no_refund' | 'keep'
-- בביטול הכניסה לא חוזרת לכרטיס (הכסף מוחזר ידנית, אם מגיע), והמקום עובר לרשימת ההמתנה.
create function admin_resolve_cancel_request(p_booking uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_b bookings;
begin
  perform require_admin();
  if p_action not in ('refund', 'no_refund', 'keep') then raise exception 'invalid_input'; end if;
  select * into v_b from bookings where id = p_booking for update;
  if not found or v_b.cancel_requested_at is null or v_b.status <> 'booked' then
    raise exception 'request_not_found';
  end if;
  if p_action = 'keep' then
    update bookings set cancel_requested_at = null, updated_at = now() where id = p_booking;
  else
    update bookings set status = 'cancelled', cancel_refund = (p_action = 'refund'), updated_at = now()
    where id = p_booking;
    perform promote_waitlist(v_b.session_id);
  end if;
  perform log_action('workshop_cancel_' || p_action, p_booking, jsonb_build_object('user', v_b.user_id));
  perform notify_admins_internal('workshop_cancel_resolved',
    jsonb_build_object('booking_id', p_booking, 'action', p_action));
end;
$$;
revoke all on function admin_resolve_cancel_request(uuid, text) from public, anon;
grant execute on function admin_resolve_cancel_request(uuid, text) to authenticated;
