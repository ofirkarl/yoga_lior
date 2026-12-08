-- =====================================================================
-- הדגשת סדנאות לתלמידים (8.12):
--   1. open_workshops(): הסדנאות הפתוחות לרכישה, לבאנר בראש לוח השיעורים
--      (ימים, מקומות שנותרו, מחירים, והאם התלמיד כבר רשום).
--   2. shop_products() מחזירה גם workshop_id, כדי שהחנות תציג סדנאות בנפרד
--      ותוכל להיפתח ישר על הכרטיסים של סדנה מסוימת.
--   3. admin_announce_workshop(): הודעה חד-פעמית לכל התלמידים על סדנה חדשה (ליאור בוחרת אם לשלוח).
-- =====================================================================

alter table workshops add column announced_at timestamptz;

drop function shop_products();
create function shop_products()
returns table (id uuid, name text, kind product_kind, mode attend_mode, price_ils numeric, entries int,
               validity_days int, available boolean, pending_order uuid,
               description text, session_id uuid, session_starts_at timestamptz, sold_out boolean, workshop_id uuid)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.kind, p.mode, p.price_ils, p.entries, p.validity_days,
         not (p.once_per_user and exists (select 1 from entitlements e where e.user_id = auth.uid() and e.product_id = p.id)),
         (select o.id from orders o where o.user_id = auth.uid() and o.product_id = p.id and o.status = 'pending'
          order by o.created_at desc limit 1),
         p.description, coalesce(p.session_id, f.id), f.starts_at,
         (f.id is not null and product_full(p.id)),
         coalesce(p.workshop_id, (select s.workshop_id from class_sessions s where s.id = p.session_id))
  from products p
  left join lateral (select s.id, s.starts_at, s.status from product_sessions(p.id) s limit 1) f on true
  where p.active and not p.is_system and is_active_member()
    and ((p.session_id is null and p.workshop_id is null) or (f.status = 'scheduled' and f.starts_at > now()))
  order by f.starts_at nulls first, p.sort_order, p.price_ils;
$$;
revoke execute on function shop_products() from public, anon;
grant execute on function shop_products() to authenticated;

-- סדנאות פתוחות: עד תחילת היום הראשון, וכשיש להן כרטיס פעיל בחנות
create function open_workshops()
returns table (id uuid, title text, description text, price_day numeric, price_both numeric, days jsonb, mine int)
language sql stable security definer set search_path = public as $$
  select w.id, w.title, w.description, w.price_day, w.price_both,
         jsonb_agg(jsonb_build_object('session_id', s.id, 'starts_at', s.starts_at, 'duration_min', s.duration_min,
                                      'places_left', greatest(s.max_participants - studio_taken(s.id), 0))
                   order by s.starts_at),
         count(*) filter (where exists (select 1 from bookings b where b.session_id = s.id
                                          and b.user_id = auth.uid() and b.status = 'booked'))::int
  from workshops w
  join class_sessions s on s.workshop_id = w.id and s.status = 'scheduled'
  where is_active_member()
  group by w.id
  having min(s.starts_at) > now()
     and exists (select 1 from products p where p.workshop_id = w.id and p.active)
  order by min(s.starts_at);
$$;
revoke all on function open_workshops() from public, anon;
grant execute on function open_workshops() to authenticated;

-- הודעה לכל התלמידים על סדנה חדשה. נשלחת פעם אחת בלבד לכל סדנה.
create function admin_announce_workshop(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update workshops set announced_at = now() where id = p_id and announced_at is null;
  if not found then return false; end if;
  perform log_action('workshop_announced', p_id, '{}'::jsonb);
  perform notify_admins_internal('workshop_published', jsonb_build_object('workshop_id', p_id));
  return true;
end;
$$;
revoke all on function admin_announce_workshop(uuid) from public, anon;
grant execute on function admin_announce_workshop(uuid) to authenticated;
