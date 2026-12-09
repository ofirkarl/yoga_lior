-- =====================================================================
-- סדנאות (סעיפים 6 ו-18 של ליאור, תשובות 8.12):
--   * סדנה של יום אחד או יומיים. לכל יום מקומות משלו (ברירת מחדל 8).
--   * בסדנה של יומיים יש שלושה כרטיסים: יום ראשון, יום שני, ושני הימים.
--   * קנייה של כרטיס רושמת אוטומטית לימים שלו, כך שאי אפשר למכור יותר מהמקומות.
--   * תלמידים לא מבטלים השתתפות בסדנה באפליקציה. ביטול והחזר דרך ליאור, לפי התנאים.
-- =====================================================================

create table workshops (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(btrim(title)) between 2 and 60),
  description text check (description is null or length(description) <= 400),
  capacity    int  not null default 8 check (capacity between 1 and 200),
  price_day   numeric(10,2) not null check (price_day between 0 and 100000),
  price_both  numeric(10,2) check (price_both between 0 and 100000),
  created_at  timestamptz not null default now()
);
alter table workshops enable row level security;  -- גישה רק דרך הפונקציות

alter table class_sessions add column workshop_id uuid references workshops (id) on delete restrict;
alter table products       add column workshop_id uuid references workshops (id) on delete restrict;
-- כרטיס לכמה ימים: session_id הוא היום הראשון, ו-workshop_id מרחיב את הכרטיס לכל ימי הסדנה
alter table entitlements   add column workshop_id uuid references workshops (id) on delete restrict;
create index on class_sessions (workshop_id) where workshop_id is not null;

-- ימי הסדנה שכרטיס מכסה
create function product_sessions(p_product uuid) returns setof class_sessions
language sql stable security definer set search_path = public as $$
  select s.* from products p join class_sessions s
    on (p.session_id is not null and s.id = p.session_id)
    or (p.session_id is null and p.workshop_id is not null and s.workshop_id = p.workshop_id)
  where p.id = p_product
  order by s.starts_at;
$$;
revoke all on function product_sessions(uuid) from public, anon, authenticated;

-- כרטיס שאזל: באחד הימים שלו כבר אין מקום
create function product_full(p_product uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from product_sessions(p_product) s
                 where s.status = 'scheduled' and studio_taken(s.id) >= s.max_participants);
$$;
revoke all on function product_full(uuid) from public, anon, authenticated;

create or replace function session_needs_ticket(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from products where session_id = p_session)
      or exists (select 1 from class_sessions where id = p_session and workshop_id is not null);
$$;

create or replace function pick_entitlement(p_user uuid, p_mode attend_mode, p_day date, p_session uuid)
returns entitlements
language sql stable security definer set search_path = public as $$
  select * from entitlements e
  where e.user_id = p_user and e.status = 'active' and e.mode = p_mode
    and e.valid_from <= p_day and e.valid_until >= p_day
    and (e.entries_left is null or e.entries_left > 0)
    and case when session_needs_ticket(p_session)
             then e.session_id = p_session
               or (e.workshop_id is not null
                   and e.workshop_id = (select workshop_id from class_sessions where id = p_session))
             else e.session_id is null end
  order by e.valid_until, e.created_at
  limit 1;
$$;

-- זכאות ממוצר. כרטיס לסדנה: תקף עד היום האחרון שלה, ונרשם מיד לכל הימים שיש בהם מקום.
create or replace function grant_product(p_user uuid, p_product uuid, p_payment uuid, p_start date)
returns entitlements
language plpgsql security definer set search_path = public as $$
declare
  v_p     products;
  v_e     entitlements;
  v_until date;
  v_first uuid;
  v_tz    text := (select timezone from settings);
  v_s     class_sessions;
begin
  select * into v_p from products where id = p_product;
  if not found then
    raise exception 'product_not_found';
  end if;
  if v_p.once_per_user and exists (
    select 1 from entitlements where user_id = p_user and product_id = p_product
  ) then
    raise exception 'product_once_per_user';
  end if;
  v_until := p_start + v_p.validity_days - 1;
  v_first := v_p.session_id;
  if v_p.session_id is not null or v_p.workshop_id is not null then
    select greatest(v_until, max((s.starts_at at time zone v_tz)::date)),
           (array_agg(s.id order by s.starts_at))[1]
    into v_until, v_first from product_sessions(p_product) s;
  end if;
  insert into entitlements (user_id, product_id, payment_id, title, mode,
                            entries_total, entries_left, valid_from, valid_until, session_id, workshop_id)
  values (p_user, p_product, p_payment, v_p.name, v_p.mode,
          v_p.entries, v_p.entries, p_start, v_until, v_first,
          case when v_p.session_id is null then v_p.workshop_id end)
  returning * into v_e;

  if v_p.workshop_id is not null then
    for v_s in select * from product_sessions(p_product) loop
      continue when v_s.status <> 'scheduled' or v_s.starts_at <= now()
        or studio_taken(v_s.id) >= v_s.max_participants
        or exists (select 1 from bookings b where b.session_id = v_s.id and b.user_id = p_user
                   and b.status in ('booked', 'attended', 'waitlist'));
      perform use_entry(v_e.id);
      insert into bookings (session_id, user_id, mode, entitlement_id, status)
      values (v_s.id, p_user, 'studio', v_e.id, 'booked');
    end loop;
    select * into v_e from entitlements where id = v_e.id;
  end if;
  return v_e;
end;
$$;
revoke all on function grant_product(uuid, uuid, uuid, date) from public;

-- המדף: כרטיסים לסדנה מוצגים עד היום הראשון שלה, ומסומנים כשאזלו
drop function shop_products();
create function shop_products()
returns table (id uuid, name text, kind product_kind, mode attend_mode, price_ils numeric, entries int,
               validity_days int, available boolean, pending_order uuid,
               description text, session_id uuid, session_starts_at timestamptz, sold_out boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.kind, p.mode, p.price_ils, p.entries, p.validity_days,
         not (p.once_per_user and exists (select 1 from entitlements e where e.user_id = auth.uid() and e.product_id = p.id)),
         (select o.id from orders o where o.user_id = auth.uid() and o.product_id = p.id and o.status = 'pending'
          order by o.created_at desc limit 1),
         p.description, coalesce(p.session_id, f.id), f.starts_at,
         (f.id is not null and product_full(p.id))
  from products p
  left join lateral (select s.id, s.starts_at, s.status from product_sessions(p.id) s limit 1) f on true
  where p.active and not p.is_system and is_active_member()
    and ((p.session_id is null and p.workshop_id is null) or (f.status = 'scheduled' and f.starts_at > now()))
  order by f.starts_at nulls first, p.sort_order, p.price_ils;
$$;
revoke execute on function shop_products() from public, anon;
grant execute on function shop_products() to authenticated;

create or replace function create_order(p_product uuid) returns orders
language plpgsql security definer set search_path = public as $$
declare
  v_p orders%rowtype;
  v_prod products;
begin
  if auth.uid() is null or not is_active_member() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into v_prod from products where id = p_product and active and not is_system;
  if not found then raise exception 'product_unavailable'; end if;
  if (v_prod.session_id is not null or v_prod.workshop_id is not null) and not exists (
    select 1 from product_sessions(p_product) s where s.status = 'scheduled' and s.starts_at > now()
  ) then
    raise exception 'product_unavailable';
  end if;
  if product_full(p_product) then
    raise exception 'workshop_full';
  end if;
  if v_prod.once_per_user and exists (select 1 from entitlements where user_id = auth.uid() and product_id = p_product) then
    raise exception 'once_per_user';
  end if;
  -- כרטיסייה אחת בכל פעם: אפשר לקנות כרטיסייה רגילה רק כשאין כרטיסייה רצה באותו מסלול (סטודיו/זום)
  if v_prod.session_id is null and v_prod.workshop_id is null
     and running_card_until(auth.uid(), v_prod.mode) is not null then
    raise exception 'card_still_active';
  end if;
  select * into v_p from orders where user_id = auth.uid() and product_id = p_product and status = 'pending'
  order by created_at desc limit 1;
  if found then return v_p; end if;
  if (select count(*) from orders where user_id = auth.uid() and status = 'pending') >= 3 then
    raise exception 'too_many_pending_orders';
  end if;
  insert into orders (user_id, product_id, title, amount_ils)
  values (auth.uid(), p_product, v_prod.name, v_prod.price_ils)
  returning * into v_p;
  return v_p;
end;
$$;

-- ביטול השתתפות בסדנה נעשה דרך ליאור (ההחזר ידני, לפי תנאי הביטול)
do $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef('cancel_booking'::regproc) into v_def;
  v_new := replace(v_def,
    E'  elsif v_b.status = ''booked'' then\n',
    E'  elsif v_b.status = ''booked'' then\n    if v_s.kind = ''workshop'' and not is_admin() then\n      raise exception ''workshop_cancel_via_lior'';\n    end if;\n');
  if v_new = v_def then raise exception 'patch for cancel_booking did not match'; end if;
  execute v_new;
end $$;

-- מוצרים של סדנה נערכים רק מעורך הסדנה
do $$
declare
  v_def text;
  v_new text;
  r record;
begin
  for r in
    select * from (values
      ('admin_save_product',
       E'    where id = p_id and not is_system\n',
       E'    where id = p_id and not is_system and workshop_id is null\n'),
      ('admin_delete_product',
       E'  delete from products where id = p_id and not is_system;',
       E'  if exists (select 1 from products where id = p_id and workshop_id is not null) then\n    raise exception ''product_in_use'';\n  end if;\n  delete from products where id = p_id and not is_system;')
    ) as t(fn, old_text, new_text)
  loop
    select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = r.fn;
    v_new := replace(v_def, r.old_text, r.new_text);
    if v_new = v_def then raise exception 'patch for % did not match', r.fn; end if;
    execute v_new;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- עורך הסדנה
-- p: { title, description, capacity, price_day, price_both,
--      days: [{ id (או null), starts_at, duration_min }] }  (יום אחד או שניים)
-- ---------------------------------------------------------------------
create function workshop_day_name(p_start timestamptz) returns text
language sql stable set search_path = public as $$
  select 'יום ' || (array['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'])
                   [extract(dow from p_start at time zone (select timezone from settings))::int + 1];
$$;

create function admin_save_workshop(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_w      workshops;
  v_title  text := btrim(coalesce(p ->> 'title', ''));
  v_desc   text := nullif(btrim(coalesce(p ->> 'description', '')), '');
  v_cap    int := (p ->> 'capacity')::int;
  v_pday   numeric := (p ->> 'price_day')::numeric;
  v_pboth  numeric := nullif(p ->> 'price_both', '')::numeric;
  v_days   jsonb := coalesce(p -> 'days', '[]'::jsonb);
  v_n      int := jsonb_array_length(coalesce(p -> 'days', '[]'::jsonb));
  v_day    jsonb;
  v_s      class_sessions;
  v_ids    uuid[] := '{}';
  v_old    uuid;
  v_want   record;
  v_prod   uuid;
  v_sort   int;
begin
  perform require_admin();
  if length(v_title) not between 2 and 60 or v_cap not between 1 and 200 or v_pday is null or v_pday < 0
     or v_n not between 1 and 2 or (v_n = 2 and (v_pboth is null or v_pboth < 0))
     or (v_desc is not null and length(v_desc) > 400) then
    raise exception 'invalid_input';
  end if;

  if p_id is null then
    insert into workshops (title, description, capacity, price_day, price_both)
    values (v_title, v_desc, v_cap, v_pday, case when v_n = 2 then v_pboth end)
    returning * into v_w;
  else
    update workshops set title = v_title, description = v_desc, capacity = v_cap,
      price_day = v_pday, price_both = case when v_n = 2 then v_pboth end
    where id = p_id returning * into v_w;
    if not found then raise exception 'session_unavailable'; end if;
  end if;

  -- הימים
  for v_day in select * from jsonb_array_elements(v_days) loop
    v_old := nullif(v_day ->> 'id', '')::uuid;
    if v_old is not null and not exists (select 1 from class_sessions where id = v_old and workshop_id = v_w.id) then
      raise exception 'invalid_input';
    end if;
    -- יום שכבר עבר נשאר כמו שהוא
    if v_old is not null and exists (select 1 from class_sessions where id = v_old and starts_at <= now()) then
      v_ids := v_ids || v_old;
      continue;
    end if;
    v_s := admin_save_session(v_old, jsonb_build_object(
      'title', v_title, 'kind', 'workshop', 'starts_at', v_day ->> 'starts_at',
      'duration_min', v_day ->> 'duration_min', 'min_participants', 0, 'max_participants', v_cap,
      'zoom_enabled', false));
    update class_sessions set workshop_id = v_w.id where id = v_s.id;
    v_ids := v_ids || v_s.id;
  end loop;
  if (select count(distinct x) from unnest(v_ids) x) <> v_n then raise exception 'invalid_input'; end if;

  -- הכרטיסים: כרטיס לכל יום, ובסדנה של יומיים גם כרטיס לשני הימים
  v_sort := coalesce((select min(sort_order) from products where workshop_id = v_w.id),
                     (select coalesce(max(sort_order) + 1, 0) from products where not is_system));
  for v_want in
    select s.id as session_id,
           case when v_n = 1 then v_title else v_title || ', ' || workshop_day_name(s.starts_at) end as name,
           v_pday as price, 1 as entries, 'single'::product_kind as kind
    from class_sessions s where s.id = any (v_ids)
    union all
    select null, v_title || ', שני הימים', v_pboth, 2, 'punch'::product_kind where v_n = 2
  loop
    select id into v_prod from products
    where workshop_id = v_w.id and session_id is not distinct from v_want.session_id;
    if found then
      update products set name = v_want.name, price_ils = v_want.price, entries = v_want.entries,
        kind = v_want.kind, description = v_desc, active = true
      where id = v_prod;
    else
      insert into products (name, kind, mode, price_ils, entries, validity_days, once_per_user, active,
                            sort_order, description, session_id, workshop_id)
      values (v_want.name, v_want.kind, 'studio', v_want.price, v_want.entries, 1, false, true,
              v_sort, v_desc, v_want.session_id, v_w.id);
    end if;
  end loop;

  -- מה שירד: כרטיס שלא נמכר נמחק, כרטיס שנמכר יורד מהמדף. יום שהוסר נמחק (רק אם אין בו נרשמים).
  for v_prod in
    select id from products where workshop_id = v_w.id
      and not (session_id = any (v_ids) or (session_id is null and v_n = 2))
  loop
    if exists (select 1 from entitlements where product_id = v_prod)
       or exists (select 1 from orders where product_id = v_prod)
       or exists (select 1 from payments where product_id = v_prod) then
      update products set active = false where id = v_prod;
    else
      delete from products where id = v_prod;
    end if;
  end loop;
  for v_old in select id from class_sessions where workshop_id = v_w.id and not (id = any (v_ids)) loop
    perform admin_delete_session(v_old);
  end loop;

  perform log_action('workshop_saved', v_w.id, to_jsonb(v_w) || jsonb_build_object('days', v_ids));
  return v_w.id;
end;
$$;

-- הסדנה שאליה שייך שיעור, עם הימים, הנרשמים והכרטיסים שנמכרו
create function admin_get_workshop(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_w workshops;
begin
  perform require_admin();
  select w.* into v_w from workshops w join class_sessions s on s.workshop_id = w.id where s.id = p_session;
  if not found then return null; end if;
  return to_jsonb(v_w) || jsonb_build_object(
    'days', (select jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'duration_min', s.duration_min,
                                                  'status', s.status, 'booked', studio_taken(s.id))
                              order by s.starts_at)
             from class_sessions s where s.workshop_id = v_w.id),
    'sold', (select count(*) from entitlements e join products p on p.id = e.product_id where p.workshop_id = v_w.id));
end;
$$;

-- מחיקת סדנה שעוד לא נמכר בה אף כרטיס ואין בה נרשמים
create function admin_delete_workshop(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if exists (select 1 from products p where p.workshop_id = p_id and (
               exists (select 1 from entitlements where product_id = p.id)
            or exists (select 1 from orders where product_id = p.id)
            or exists (select 1 from payments where product_id = p.id)))
     or exists (select 1 from bookings b join class_sessions s on s.id = b.session_id where s.workshop_id = p_id) then
    raise exception 'session_in_use';
  end if;
  delete from products where workshop_id = p_id;
  delete from class_sessions where workshop_id = p_id;
  delete from workshops where id = p_id;
  perform log_action('workshop_deleted', p_id, '{}'::jsonb);
end;
$$;

revoke all on function workshop_day_name(timestamptz) from public, anon;
revoke all on function admin_save_workshop(uuid, jsonb) from public, anon;
revoke all on function admin_get_workshop(uuid) from public, anon;
revoke all on function admin_delete_workshop(uuid) from public, anon;
grant execute on function admin_save_workshop(uuid, jsonb) to authenticated;
grant execute on function admin_get_workshop(uuid) to authenticated;
grant execute on function admin_delete_workshop(uuid) to authenticated;
