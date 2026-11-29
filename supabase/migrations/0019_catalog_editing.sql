-- =====================================================================
-- עריכה של כל מה שעל המדף ובלוח:
--   מוצרים (כולל כרטיס לסדנה שקשור לשיעור אחד), שיעורים קבועים, שיעור בודד,
--   שיעור חד-פעמי / סדנה, והודעה מיוחדת למתאמנים.
-- =====================================================================

-- ---------------------------------------------------------------------
-- מוצרים
-- ---------------------------------------------------------------------
alter table products
  add column description text check (description is null or length(description) <= 400),
  add column session_id  uuid references class_sessions (id) on delete restrict,
  add column is_system   boolean not null default false;

update products set is_system = true where name = 'בדיקת תשלום';

alter table products add constraint products_name_len check (length(btrim(name)) between 2 and 80) not valid;

-- כרטיס לסדנה: הזכאות קשורה לשיעור אחד ולא תקפה לשיעורים אחרים
alter table entitlements add column session_id uuid references class_sessions (id) on delete restrict;
create index on entitlements (session_id) where session_id is not null;

-- סדנה שיש לה כרטיס במדף: נכנסים אליה רק עם הכרטיס
create function session_needs_ticket(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from products where session_id = p_session);
$$;

-- ---------------------------------------------------------------------
-- בחירת זכאות: כרטיסיות רגילות לשיעורים רגילים, כרטיס לסדנה רק לסדנה שלו
-- ---------------------------------------------------------------------
create or replace function pick_entitlement(p_user uuid, p_mode attend_mode, p_day date)
returns entitlements
language sql stable security definer set search_path = public as $$
  select * from entitlements
  where user_id = p_user and status = 'active' and mode = p_mode and session_id is null
    and valid_from <= p_day and valid_until >= p_day
    and (entries_left is null or entries_left > 0)
  order by valid_until, created_at
  limit 1;
$$;

create function pick_entitlement(p_user uuid, p_mode attend_mode, p_day date, p_session uuid)
returns entitlements
language sql stable security definer set search_path = public as $$
  select * from entitlements e
  where e.user_id = p_user and e.status = 'active' and e.mode = p_mode
    and e.valid_from <= p_day and e.valid_until >= p_day
    and (e.entries_left is null or e.entries_left > 0)
    and case when session_needs_ticket(p_session) then e.session_id = p_session else e.session_id is null end
  order by e.valid_until, e.created_at
  limit 1;
$$;
revoke all on function pick_entitlement(uuid, attend_mode, date, uuid) from public, anon, authenticated;
revoke all on function session_needs_ticket(uuid) from public, anon;

-- שלוש הפונקציות שבוחרות זכאות מקבלות עכשיו גם את השיעור.
-- מעדכנים את ההגדרה הקיימת במקום להעתיק אותה, ומוודאים שכל החלפה באמת קרתה.
do $$
declare
  v_def text;
  v_new text;
  r record;
begin
  for r in
    select * from (values
      ('book_class',
       'pick_entitlement(v_uid, p_mode, v_day)',
       'pick_entitlement(v_uid, p_mode, v_day, p_session)'),
      ('book_class',
       E'  if v_ent.id is null then\n    raise exception ''no_entitlement'';',
       E'  if v_ent.id is null then\n    if session_needs_ticket(p_session) then\n      raise exception ''workshop_ticket_required'';\n    end if;\n    raise exception ''no_entitlement'';'),
      ('promote_waitlist',
       'pick_entitlement(v_w.user_id, ''studio'', v_day)',
       'pick_entitlement(v_w.user_id, ''studio'', v_day, p_session)'),
      ('accept_offer',
       'pick_entitlement(v_b.user_id, ''studio'', (v_s.starts_at at time zone v_set.timezone)::date)',
       'pick_entitlement(v_b.user_id, ''studio'', (v_s.starts_at at time zone v_set.timezone)::date, v_s.id)')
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

-- זכאות ממוצר: כרטיס לסדנה תקף לפחות עד יום הסדנה
create or replace function grant_product(p_user uuid, p_product uuid, p_payment uuid, p_start date)
returns entitlements
language plpgsql security definer set search_path = public as $$
declare
  v_p     products;
  v_e     entitlements;
  v_until date;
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
  if v_p.session_id is not null then
    select greatest(v_until, (s.starts_at at time zone (select timezone from settings))::date)
    into v_until from class_sessions s where s.id = v_p.session_id;
  end if;
  insert into entitlements (user_id, product_id, payment_id, title, mode,
                            entries_total, entries_left, valid_from, valid_until, session_id)
  values (p_user, p_product, p_payment, v_p.name, v_p.mode,
          v_p.entries, v_p.entries, p_start, v_until, v_p.session_id)
  returning * into v_e;
  return v_e;
end;
$$;
revoke all on function grant_product(uuid, uuid, uuid, date) from public;

-- ---------------------------------------------------------------------
-- המדף למתאמן: עם תיאור, ובלי כרטיסים לסדנאות שעברו או בוטלו
-- ---------------------------------------------------------------------
drop function shop_products();
create function shop_products()
returns table (id uuid, name text, kind product_kind, mode attend_mode, price_ils numeric, entries int,
               validity_days int, available boolean, pending_order uuid,
               description text, session_id uuid, session_starts_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.kind, p.mode, p.price_ils, p.entries, p.validity_days,
         not (p.once_per_user and exists (select 1 from entitlements e where e.user_id = auth.uid() and e.product_id = p.id)),
         (select o.id from orders o where o.user_id = auth.uid() and o.product_id = p.id and o.status = 'pending'
          order by o.created_at desc limit 1),
         p.description, p.session_id, s.starts_at
  from products p
  left join class_sessions s on s.id = p.session_id
  where p.active and not p.is_system and is_active_member()
    and (p.session_id is null or (s.status = 'scheduled' and s.starts_at > now()))
  order by p.sort_order, p.price_ils;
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
  if v_prod.session_id is not null and not exists (
    select 1 from class_sessions s where s.id = v_prod.session_id and s.status = 'scheduled' and s.starts_at > now()
  ) then
    raise exception 'product_unavailable';
  end if;
  if v_prod.once_per_user and exists (select 1 from entitlements where user_id = auth.uid() and product_id = p_product) then
    raise exception 'once_per_user';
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

-- שמירת מוצר (חדש או קיים)
create function admin_save_product(p_id uuid, p jsonb) returns products
language plpgsql security definer set search_path = public as $$
declare
  v_row     products;
  v_name    text := btrim(coalesce(p ->> 'name', ''));
  v_kind    product_kind := (p ->> 'kind')::product_kind;
  v_mode    attend_mode := coalesce((p ->> 'mode')::attend_mode, 'studio');
  v_price   numeric := (p ->> 'price_ils')::numeric;
  v_entries int := nullif(p ->> 'entries', '')::int;
  v_days    int := (p ->> 'validity_days')::int;
  v_desc    text := nullif(btrim(coalesce(p ->> 'description', '')), '');
  v_session uuid := nullif(p ->> 'session_id', '')::uuid;
begin
  perform require_admin();
  if length(v_name) < 2 or length(v_name) > 80 or v_price is null or v_price < 0 or v_price > 100000
     or v_days is null or v_days < 1 or v_days > 3650 or (v_entries is not null and (v_entries < 1 or v_entries > 500))
     or (v_desc is not null and length(v_desc) > 400) then
    raise exception 'invalid_input';
  end if;
  if v_session is not null and not exists (select 1 from class_sessions where id = v_session) then
    raise exception 'invalid_input';
  end if;
  if p_id is null then
    insert into products (name, kind, mode, price_ils, entries, validity_days, once_per_user, active, sort_order,
                          description, session_id)
    values (v_name, v_kind, v_mode, v_price, v_entries, v_days, coalesce((p ->> 'once_per_user')::boolean, false),
            coalesce((p ->> 'active')::boolean, true),
            coalesce((select max(sort_order) + 1 from products where not is_system), 0),
            v_desc, v_session)
    returning * into v_row;
    perform log_action('product_created', v_row.id, to_jsonb(v_row));
  else
    update products set
      name = v_name, kind = v_kind, mode = v_mode, price_ils = v_price, entries = v_entries,
      validity_days = v_days, once_per_user = coalesce((p ->> 'once_per_user')::boolean, once_per_user),
      active = coalesce((p ->> 'active')::boolean, active), description = v_desc, session_id = v_session
    where id = p_id and not is_system
    returning * into v_row;
    if not found then raise exception 'product_unavailable'; end if;
    perform log_action('product_updated', v_row.id, to_jsonb(v_row));
  end if;
  return v_row;
end;
$$;

-- סדר המוצרים במדף
create function admin_reorder_products(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update products p set sort_order = x.ord
  from unnest(p_ids) with ordinality as x(id, ord)
  where p.id = x.id and not p.is_system;
end;
$$;

-- מחיקת מוצר שעוד לא נמכר. מוצר שנמכר אפשר רק להוריד מהמדף.
create function admin_delete_product(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if exists (select 1 from entitlements where product_id = p_id)
     or exists (select 1 from orders where product_id = p_id)
     or exists (select 1 from payments where product_id = p_id) then
    raise exception 'product_in_use';
  end if;
  delete from products where id = p_id and not is_system;
  perform log_action('product_deleted', p_id, '{}'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- שיעורים קבועים: כל מופע שייך ליום אחד בתבנית, כדי ששינוי שעה או
-- שיעור שהוזז ידנית לא ייפתחו שוב פעם שנייה באותו יום
-- ---------------------------------------------------------------------
alter table class_sessions add column template_day date;
update class_sessions s set template_day = (s.starts_at at time zone (select timezone from settings))::date
where s.template_id is not null;
create unique index class_sessions_template_day on class_sessions (template_id, template_day) where template_id is not null;

create or replace function generate_sessions_internal(p_from date, p_to date) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_tz    text := (select timezone from settings);
  v_day   date := p_from;
  v_t     class_templates;
  v_count int := 0;
begin
  if p_to < p_from or p_to - p_from > 120 then
    raise exception 'bad_range';
  end if;
  while v_day <= p_to loop
    for v_t in
      select * from class_templates where active and weekday = extract(dow from v_day)::int
    loop
      if not exists (select 1 from class_sessions where template_id = v_t.id and template_day = v_day)
         and (v_day + v_t.start_time) at time zone v_tz > now() then
        insert into class_sessions (template_id, template_day, title, starts_at, duration_min,
                                    min_participants, max_participants, zoom_enabled, cancel_deadline)
        values (v_t.id, v_day, v_t.title, (v_day + v_t.start_time) at time zone v_tz, v_t.duration_min,
                v_t.min_participants, v_t.max_participants, v_t.zoom_enabled, now())
        on conflict do nothing;
        if found then
          v_count := v_count + 1;
        end if;
      end if;
    end loop;
    v_day := v_day + 1;
  end loop;
  return v_count;
end;
$$;
revoke execute on function generate_sessions_internal(date, date) from public, anon, authenticated;

create function admin_list_templates() returns setof class_templates
language sql stable security definer set search_path = public as $$
  select * from class_templates where is_admin() order by active desc, weekday, start_time;
$$;

-- שמירת שיעור קבוע. מופעים עתידיים בלי נרשמים נבנים מחדש לפי התבנית;
-- מופעים שיש בהם נרשמים מקבלים את השם והמגבלות, אבל נשארים בשעה שלהם.
create function admin_save_template(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_t       class_templates;
  v_title   text := btrim(coalesce(p ->> 'title', ''));
  v_weekday int := (p ->> 'weekday')::int;
  v_time    time := (p ->> 'start_time')::time;
  v_dur     int := (p ->> 'duration_min')::int;
  v_min     int := (p ->> 'min_participants')::int;
  v_max     int := (p ->> 'max_participants')::int;
  v_zoom    boolean := coalesce((p ->> 'zoom_enabled')::boolean, true);
  v_active  boolean := coalesce((p ->> 'active')::boolean, true);
  v_removed int := 0;
  v_kept    int := 0;
  v_created int := 0;
  v_today   date := (now() at time zone (select timezone from settings))::date;
begin
  perform require_admin();
  if length(v_title) < 2 or length(v_title) > 80 or v_weekday not between 0 and 6 or v_time is null
     or v_dur not between 15 and 300 or v_min not between 0 and 50 or v_max not between 1 and 50 or v_max < v_min then
    raise exception 'invalid_input';
  end if;

  if p_id is null then
    insert into class_templates (title, weekday, start_time, duration_min, min_participants, max_participants, zoom_enabled, active)
    values (v_title, v_weekday, v_time, v_dur, v_min, v_max, v_zoom, v_active)
    returning * into v_t;
  else
    update class_templates set title = v_title, weekday = v_weekday, start_time = v_time, duration_min = v_dur,
      min_participants = v_min, max_participants = v_max, zoom_enabled = v_zoom, active = v_active
    where id = p_id returning * into v_t;
    if not found then raise exception 'invalid_input'; end if;

    -- מופעים עתידיים בלי אף נרשם: נמחקים ונפתחים מחדש לפי התבנית
    with gone as (
      delete from class_sessions s
      where s.template_id = v_t.id and s.starts_at > now() and s.status = 'scheduled'
        and not exists (select 1 from bookings b where b.session_id = s.id)
        and not exists (select 1 from products pr where pr.session_id = s.id)
        and not exists (select 1 from entitlements e where e.session_id = s.id)
      returning 1
    ) select count(*) into v_removed from gone;

    -- מופעים עם נרשמים: מעדכנים פרטים, לא את השעה
    update class_sessions s set title = v_t.title, duration_min = v_t.duration_min,
      min_participants = v_t.min_participants, max_participants = greatest(v_t.max_participants, studio_taken(s.id)),
      zoom_enabled = v_t.zoom_enabled
    where s.template_id = v_t.id and s.starts_at > now() and s.status = 'scheduled';
    get diagnostics v_kept = row_count;
  end if;

  v_created := generate_sessions_internal(v_today, v_today + 35);
  perform log_action('template_saved', v_t.id,
                     jsonb_build_object('template', to_jsonb(v_t), 'removed', v_removed, 'kept', v_kept, 'created', v_created));
  return jsonb_build_object('id', v_t.id, 'removed', v_removed, 'kept', v_kept, 'created', v_created);
end;
$$;

-- ---------------------------------------------------------------------
-- שיעור בודד: עריכה, ושיעור חד-פעמי או סדנה
-- ---------------------------------------------------------------------
create function admin_save_session(p_id uuid, p jsonb) returns class_sessions
language plpgsql security definer set search_path = public as $$
declare
  v_s     class_sessions;
  v_old   class_sessions;
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_start timestamptz := (p ->> 'starts_at')::timestamptz;
  v_dur   int := (p ->> 'duration_min')::int;
  v_min   int := (p ->> 'min_participants')::int;
  v_max   int := (p ->> 'max_participants')::int;
  v_zoom  boolean := coalesce((p ->> 'zoom_enabled')::boolean, false);
  v_kind  session_kind := coalesce((p ->> 'kind')::session_kind, 'regular');
  v_url   text := nullif(btrim(coalesce(p ->> 'zoom_url', '')), '');
begin
  perform require_admin();
  if length(v_title) < 2 or length(v_title) > 80 or v_start is null
     or v_dur not between 15 and 600 or v_min not between 0 and 50 or v_max not between 1 and 200 or v_max < v_min
     or v_kind = 'private' or (v_url is not null and v_url !~ '^https://') then
    raise exception 'invalid_input';
  end if;

  if p_id is null then
    if v_start <= now() then raise exception 'invalid_input'; end if;
    insert into class_sessions (title, kind, starts_at, duration_min, min_participants, max_participants, zoom_enabled, cancel_deadline)
    values (v_title, v_kind, v_start, v_dur, v_min, v_max, v_zoom, now())
    returning * into v_s;
    perform log_action('session_created', v_s.id, to_jsonb(v_s));
  else
    select * into v_old from class_sessions where id = p_id for update;
    if not found then raise exception 'session_unavailable'; end if;
    if v_old.status <> 'scheduled' or v_old.starts_at <= now() then raise exception 'session_started'; end if;
    if v_start <= now() then raise exception 'invalid_input'; end if;
    if v_max < studio_taken(p_id) then raise exception 'max_below_booked'; end if;
    update class_sessions set title = v_title, kind = v_kind, starts_at = v_start, duration_min = v_dur,
      min_participants = v_min, max_participants = v_max, zoom_enabled = v_zoom
    where id = p_id returning * into v_s;
    perform log_action('session_updated', v_s.id, jsonb_build_object('before', to_jsonb(v_old), 'after', to_jsonb(v_s)));
    if v_s.max_participants > v_old.max_participants then
      perform promote_waitlist(v_s.id);
    end if;
  end if;

  if p ? 'zoom_url' then
    insert into session_private (session_id, zoom_url) values (v_s.id, v_url)
    on conflict (session_id) do update set zoom_url = excluded.zoom_url;
  end if;
  return v_s;
end;
$$;

-- מחיקה של שיעור חד-פעמי שאין בו אף נרשם (שיעור קבוע מבטלים, לא מוחקים)
create function admin_delete_session(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if exists (select 1 from class_sessions where id = p_id and template_id is not null) then
    raise exception 'session_is_recurring';
  end if;
  if exists (select 1 from bookings where session_id = p_id)
     or exists (select 1 from products where session_id = p_id)
     or exists (select 1 from entitlements where session_id = p_id) then
    raise exception 'session_in_use';
  end if;
  delete from class_sessions where id = p_id;
  perform log_action('session_deleted', p_id, '{}'::jsonb);
end;
$$;

create function admin_get_zoom_url(p_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select zoom_url from session_private where session_id = p_id and is_admin();
$$;

-- ---------------------------------------------------------------------
-- הודעה מיוחדת למתאמנים
-- ---------------------------------------------------------------------
alter table settings
  add column announcement       text check (announcement is null or length(announcement) <= 500),
  add column announcement_until date;

create function admin_set_announcement(p_text text, p_until date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
begin
  perform require_admin();
  if v_text is not null and length(v_text) > 500 then raise exception 'invalid_input'; end if;
  update settings set announcement = v_text, announcement_until = case when v_text is null then null else p_until end
  where id;
  perform log_action('announcement_set', null, jsonb_build_object('text', v_text, 'until', p_until));
end;
$$;

revoke execute on function admin_save_product(uuid, jsonb), admin_reorder_products(uuid[]), admin_delete_product(uuid),
  admin_list_templates(), admin_save_template(uuid, jsonb), admin_save_session(uuid, jsonb), admin_delete_session(uuid),
  admin_get_zoom_url(uuid), admin_set_announcement(text, date)
  from public, anon;
grant execute on function admin_save_product(uuid, jsonb), admin_reorder_products(uuid[]), admin_delete_product(uuid),
  admin_list_templates(), admin_save_template(uuid, jsonb), admin_save_session(uuid, jsonb), admin_delete_session(uuid),
  admin_get_zoom_url(uuid), admin_set_announcement(text, date)
  to authenticated;
