-- שחזור למצב שלפני 0032. להריץ רק אם 0032 גרמה לתקלה. לא נוגע בנתונים.
-- הפונקציות שהוחלפו במלואן חוזרות לנוסח המקורי (0001, 0004, 0013); השאר מוחזרות בהחלפת טקסט הפוכה.

do $$
declare
  v_def text;
  v_new text;
  r record;
  lock_block constant text :=
    E'  select * into v_b from bookings where id = p_booking;\n' ||
    E'  if found then\n' ||
    E'    perform 1 from class_sessions where id = v_b.session_id for update;\n' ||
    E'    select * into v_b from bookings where id = p_booking for update;\n' ||
    E'  end if;';
begin
  for r in
    select * from (values
      -- 1. סדר נעילות
      ('accept_offer',   '  select * into v_b from bookings where id = p_booking for update;', lock_block),
      ('decline_offer',  '  select * into v_b from bookings where id = p_booking for update;', lock_block),
      ('cancel_booking', '  select * into v_b from bookings where id = p_booking for update;', lock_block),
      -- 2. הכרטיסיות של המתאמן ננעלות לפני בחירת כרטיסייה
      ('book_class',
       '  v_ent := pick_entitlement(v_uid, p_mode, v_day, p_session);',
       E'  perform 1 from entitlements where user_id = v_uid and status = ''active'' for update;\n  v_ent := pick_entitlement(v_uid, p_mode, v_day, p_session);'),
      ('accept_offer',
       '  v_ent := pick_entitlement(v_b.user_id, ''studio'', (v_s.starts_at at time zone v_set.timezone)::date, v_s.id);',
       E'  perform 1 from entitlements where user_id = v_b.user_id and status = ''active'' for update;\n  v_ent := pick_entitlement(v_b.user_id, ''studio'', (v_s.starts_at at time zone v_set.timezone)::date, v_s.id);'),
      -- 3. אותו תשלום (מתאמן, מוצר, סכום, אמצעי) פעמיים בתוך דקה נדחה
      ('admin_record_payment',
       '  insert into payments (user_id, product_id, amount_ils, method, note, recorded_by)',
       E'  perform pg_advisory_xact_lock(hashtext(''record_payment:'' || p_user::text));\n' ||
       E'  if exists (select 1 from payments where user_id = p_user and product_id = p_product and amount_ils = p_amount\n' ||
       E'             and method = p_method and recorded_by = auth.uid() and created_at > now() - interval ''1 minute'')\n' ||
       E'     and not exists (select 1 from products where id = p_product and once_per_user) then\n' ||
       E'    raise exception ''duplicate_payment_recent'';\n' ||
       E'  end if;\n' ||
       '  insert into payments (user_id, product_id, amount_ils, method, note, recorded_by)'),
      -- 5. מחיקה: המקומות שהתפנו עוברים לבא בתור (ההרשמות בוטלו באותה טרנזקציה, ולכן updated_at = now())
      ('admin_prepare_delete_member',
       '  update orders set status = ''cancelled'', cancelled_at = now() where user_id = p_user and status = ''pending'';',
       E'  update orders set status = ''cancelled'', cancelled_at = now() where user_id = p_user and status = ''pending'';\n' ||
       E'  perform promote_waitlist(s.id) from class_sessions s\n' ||
       E'  where s.status = ''scheduled'' and s.starts_at > now() and exists (\n' ||
       E'    select 1 from bookings b where b.session_id = s.id and b.user_id = p_user\n' ||
       E'      and b.status = ''cancelled'' and b.updated_at = now());')
    ) as t(fn, old_text, new_text)
  loop
    select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = r.fn;
    if v_def is null then raise exception 'function % not found', r.fn; end if;
    v_new := replace(v_def, r.new_text, r.old_text);
    if v_new = v_def then raise exception 'rollback patch for % did not match', r.fn; end if;
    execute v_new;
  end loop;
end $$;

create or replace function admin_set_member_status(p_user uuid, p_status user_status) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update profiles
  set status = p_status,
      approved_at = case when p_status = 'active' and approved_at is null then now() else approved_at end
  where id = p_user;
  perform log_action('set_member_status', p_user, jsonb_build_object('status', p_status));
end;
$$;

create or replace function admin_import_balances(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_row      jsonb;
  v_inserted int := 0;
  v_claimed  int := 0;
  v_user     uuid;
begin
  perform require_admin();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 500 then
    raise exception 'bad_rows';
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    insert into imported_balances (full_name, email, phone, entries_left, valid_until, mode, note)
    values (
      trim(v_row ->> 'full_name'),
      nullif(lower(trim(coalesce(v_row ->> 'email', ''))), ''),
      nullif(trim(coalesce(v_row ->> 'phone', '')), ''),
      (v_row ->> 'entries_left')::int,
      (v_row ->> 'valid_until')::date,
      coalesce((v_row ->> 'mode')::attend_mode, 'studio'),
      nullif(trim(coalesce(v_row ->> 'note', '')), '')
    );
    v_inserted := v_inserted + 1;
  end loop;
  -- מתאמנות שכבר פעילות באפליקציה מקבלות את היתרה מיד
  for v_user in select id from profiles where status = 'active' and role = 'trainee' loop
    v_claimed := v_claimed + auto_claim_balances(v_user);
  end loop;
  perform log_action('import_balances', null, jsonb_build_object('inserted', v_inserted, 'claimed', v_claimed));
  return jsonb_build_object('inserted', v_inserted, 'claimed', v_claimed);
end;
$$;

create or replace function admin_set_class_rules(p_auto boolean, p_min int, p_morning_time time, p_evening_hours int)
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
