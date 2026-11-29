-- =====================================================================
-- תשלום מקוון דרך מורנינג (חשבונית ירוקה), שסולקת דרך Grow
--
-- מתאמן לוחץ "המשך לתשלום" ← פונקציית morning-pay פותחת הזמנה ומבקשת
-- ממורנינג דף תשלום ← המתאמן משלם ← מורנינג מפיקה מסמך ושולחת הודעה
-- לפונקציית morning-webhook ← הפונקציה מוודאת מול מורנינג את המסמך והסכום,
-- ורק אז ההזמנה נסגרת והכרטיסייה נפתחת.
--
-- כבוי עד שליאור מפעילה (settings.online_payments). עד אז הכול כמו היום:
-- הזמנה, תיאום בוואטסאפ ואישור ידני.
-- =====================================================================

alter table settings
  add column online_payments boolean not null default false,
  -- 320 = חשבונית מס/קבלה (עוסק מורשה), 400 = קבלה (עוסק פטור)
  add column morning_doc_type int not null default 320 check (morning_doc_type in (320, 400));

alter table orders add column checkout_started_at timestamptz;

-- הזמנת בדיקה של ליאור: מוצר נסתר של 1 ₪ שלא מופיע בחנות
insert into products (name, kind, mode, price_ils, entries, validity_days, active, sort_order)
select 'בדיקת תשלום', 'single', 'studio', 1, 1, 1, false, 999
where not exists (select 1 from products where name = 'בדיקת תשלום');

-- סוד ההודעות ממורנינג. מורנינג לא חותמת על ההודעות, אז הכתובת כוללת סוד,
-- ובנוסף כל הודעה נבדקת מול מורנינג לפני שהזמנה נסגרת.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'morning_webhook_token') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'morning_webhook_token',
      'סוד בכתובת שמורנינג שולחת אליה אישור תשלום'
    );
  end if;
end $$;

create function get_morning_config() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'webhook_token', (select decrypted_secret from vault.decrypted_secrets where name = 'morning_webhook_token'),
    'online_payments', s.online_payments,
    'doc_type', s.morning_doc_type
  ) from settings s;
$$;

-- הזמנת הבדיקה של ליאור
create function admin_create_test_order() returns orders
language plpgsql security definer set search_path = public as $$
declare
  v_p products;
  v_o orders;
begin
  perform require_admin();
  select * into v_p from products where name = 'בדיקת תשלום';
  update orders set status = 'cancelled', cancelled_at = now()
  where user_id = auth.uid() and product_id = v_p.id and status = 'pending';
  insert into orders (user_id, product_id, title, amount_ils)
  values (auth.uid(), v_p.id, v_p.name, v_p.price_ils)
  returning * into v_o;
  return v_o;
end;
$$;

create function admin_set_online_payments(p_on boolean, p_doc_type int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if p_doc_type not in (320, 400) then raise exception 'invalid_input'; end if;
  update settings set online_payments = p_on, morning_doc_type = p_doc_type where id; -- Supabase דוחה UPDATE בלי WHERE
  perform log_action('set_online_payments', null, jsonb_build_object('on', p_on, 'doc_type', p_doc_type));
end;
$$;

-- סגירת הזמנה ששולמה במורנינג. נקראת רק מהשרת, אחרי שהמסמך נבדק מול מורנינג.
create function complete_online_order(p_order uuid, p_doc_id text, p_txn text, p_amount numeric) returns orders
language plpgsql security definer set search_path = public as $$
declare
  v_o orders;
begin
  select * into v_o from orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  if v_o.status = 'paid' then return v_o; end if;               -- הודעה כפולה ממורנינג
  if abs(v_o.amount_ils - p_amount) > 0.01 then raise exception 'amount_mismatch'; end if;
  -- הזמנה שבוטלה בזמן שהתשלום עבר: התשלום הוא מה שקובע
  if v_o.status = 'cancelled' then
    update orders set status = 'pending', cancelled_at = null where id = p_order;
  end if;
  update orders set provider_ref = p_doc_id where id = p_order;
  v_o := complete_order_internal(p_order, 'grow', null, p_txn, p_doc_id);
  perform notify_admins_internal('order_paid', jsonb_build_object('order_id', p_order));
  return v_o;
end;
$$;

-- כשהתשלום מקוון, ליאור מקבלת הודעה כשמשלמים (מ-complete_online_order) ולא על כל הזמנה שנפתחת
create or replace function orders_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not (select online_payments from settings)
     and not exists (select 1 from products p where p.id = new.product_id and p.name = 'בדיקת תשלום') then
    perform notify_admins_internal('new_order', jsonb_build_object('order_id', new.id));
  end if;
  return new;
end;
$$;

revoke execute on function get_morning_config(), admin_create_test_order(), admin_set_online_payments(boolean, int),
  complete_online_order(uuid, text, text, numeric)
  from public, anon, authenticated;
grant execute on function admin_create_test_order(), admin_set_online_payments(boolean, int) to authenticated;
grant execute on function get_morning_config(), complete_online_order(uuid, text, text, numeric) to service_role;
