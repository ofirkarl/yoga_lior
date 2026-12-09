-- כרטיסייה אחת בכל פעם (בקשת ליאור, 1.12).
-- כרטיסייה "רצה": פעילה, בתוקף, לא כרטיס לסדנה, ונשארו בה יותר מכניסה אחת (או ללא הגבלה).
-- כשנשארה כניסה אחת, או שאין כרטיסייה בתוקף, אפשר לקנות. כרטיסים לסדנאות לא נחשבים.
-- ליאור (מנהלת) ממשיכה להוסיף כרטיסיות ידנית בלי הגבלה.

create function running_card_until(p_user uuid, p_mode attend_mode) returns date
language sql stable security definer set search_path = public as $$
  select max(e.valid_until) from entitlements e
  where e.user_id = p_user and e.mode = p_mode and e.session_id is null and e.status = 'active'
    and e.valid_until >= (now() at time zone (select timezone from settings))::date
    and (e.entries_left is null or e.entries_left > 1);
$$;
revoke execute on function running_card_until(uuid, attend_mode) from public, anon, authenticated;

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
  -- כרטיסייה אחת בכל פעם: אפשר לקנות כרטיסייה רגילה רק כשאין כרטיסייה רצה באותו מסלול (סטודיו/זום)
  if v_prod.session_id is null and running_card_until(auth.uid(), v_prod.mode) is not null then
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
