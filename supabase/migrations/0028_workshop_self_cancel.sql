-- =====================================================================
-- ביטול השתתפות בסדנה (8.12, במקום הבקשה מ-0027): התלמיד מבטל בעצמו, בלי לחכות לליאור.
-- לפני האישור מוצגת לו המשמעות: עד 7 ימים לפני היום הראשון של הסדנה, החזר בניכוי 5%;
-- אחר כך ללא החזר. הביטול מיידי, והמקום מתפנה.
-- ליאור מקבלת התראה. כשמגיע החזר, הוא מופיע אצלה ב"החזרים לביצוע" עד שתסמן שבוצע
-- (ההחזר עצמו נעשה ב-Grow / במורנינג, לא באפליקציה), והתלמיד מקבל הודעה שההחזר בוצע.
-- =====================================================================

drop function request_workshop_cancel(uuid);
drop function admin_cancel_requests();
drop function admin_resolve_cancel_request(uuid, text);

alter table bookings rename column cancel_requested_at to member_cancelled_at;
alter table bookings add column refund_done_at timestamptz;

-- תנאי הביטול להשתתפות מסוימת: האם מגיע החזר, כמה שולם, וכמה בערך יוחזר
create function workshop_cancel_quote_internal(p_booking uuid)
returns table (refund_due boolean, paid numeric, refund numeric, ticket_days int)
language sql stable security definer set search_path = public as $$
  select now() <= (select min(x.starts_at) from class_sessions x
                   where x.id = s.id or (s.workshop_id is not null and x.workshop_id = s.workshop_id))
                  - interval '7 days',
         pay.amount_ils,
         round(pay.amount_ils * 0.95 / greatest(coalesce(e.entries_total, 1), 1)),
         coalesce(e.entries_total, 1)
  from bookings b
  join class_sessions s on s.id = b.session_id
  left join entitlements e on e.id = b.entitlement_id
  left join payments pay on pay.id = e.payment_id
  where b.id = p_booking;
$$;
revoke execute on function workshop_cancel_quote_internal(uuid) from public, anon, authenticated;

-- מה יקרה אם אבטל (לחלון האישור)
create function workshop_cancel_quote(p_booking uuid)
returns table (refund_due boolean, paid numeric, refund numeric, ticket_days int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from bookings where id = p_booking and user_id = auth.uid()) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return query select * from workshop_cancel_quote_internal(p_booking);
end;
$$;
revoke all on function workshop_cancel_quote(uuid) from public, anon;
grant execute on function workshop_cancel_quote(uuid) to authenticated;

-- הביטול עצמו. מחזיר האם מגיע החזר. הכניסה לא חוזרת לכרטיס הסדנה.
create function cancel_workshop_booking(p_booking uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_b   bookings;
  v_s   class_sessions;
  v_due boolean;
begin
  select * into v_b from bookings where id = p_booking for update;
  if not found or v_b.user_id <> auth.uid() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into v_s from class_sessions where id = v_b.session_id;
  if v_s.kind <> 'workshop' or v_b.status <> 'booked' then raise exception 'cannot_cancel'; end if;
  if v_s.starts_at <= now() then raise exception 'session_started'; end if;
  select q.refund_due into v_due from workshop_cancel_quote_internal(p_booking) q;
  update bookings set status = 'cancelled', member_cancelled_at = now(), cancel_refund = v_due, updated_at = now()
  where id = p_booking;
  perform promote_waitlist(v_b.session_id);
  perform notify_admins_internal('workshop_cancelled', jsonb_build_object('booking_id', p_booking));
  return v_due;
end;
$$;
revoke all on function cancel_workshop_booking(uuid) from public, anon;
grant execute on function cancel_workshop_booking(uuid) to authenticated;

-- החזרים שליאור צריכה לבצע
create function admin_pending_refunds()
returns table (booking_id uuid, user_id uuid, full_name text, phone text, title text, starts_at timestamptz,
               cancelled_at timestamptz, paid numeric, refund numeric, ticket text, ticket_days int)
language sql stable security definer set search_path = public as $$
  select b.id, b.user_id, p.full_name, p.phone, s.title, s.starts_at, b.member_cancelled_at,
         pay.amount_ils, round(pay.amount_ils * 0.95 / greatest(coalesce(e.entries_total, 1), 1)),
         e.title, coalesce(e.entries_total, 1)
  from bookings b
  join class_sessions s on s.id = b.session_id
  join profiles p on p.id = b.user_id
  left join entitlements e on e.id = b.entitlement_id
  left join payments pay on pay.id = e.payment_id
  where is_admin() and b.status = 'cancelled' and b.cancel_refund and b.refund_done_at is null
  order by b.member_cancelled_at;
$$;
revoke all on function admin_pending_refunds() from public, anon;
grant execute on function admin_pending_refunds() to authenticated;

create function admin_mark_refunded(p_booking uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_b bookings;
begin
  perform require_admin();
  select * into v_b from bookings where id = p_booking for update;
  if not found or v_b.status <> 'cancelled' or not coalesce(v_b.cancel_refund, false) then
    raise exception 'request_not_found';
  end if;
  if v_b.refund_done_at is not null then return; end if;
  update bookings set refund_done_at = now(), updated_at = now() where id = p_booking;
  perform log_action('workshop_refunded', p_booking, jsonb_build_object('user', v_b.user_id));
  perform notify_admins_internal('workshop_refunded', jsonb_build_object('booking_id', p_booking));
end;
$$;
revoke all on function admin_mark_refunded(uuid) from public, anon;
grant execute on function admin_mark_refunded(uuid) to authenticated;
