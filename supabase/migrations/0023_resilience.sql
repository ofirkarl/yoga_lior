-- =====================================================================
-- 0023: עמידות, מצבי קצה ופעולות כפולות (ביקורת 29.11, שלב 2)
--
--   1. סדר נעילות אחיד: קודם השיעור, אחר כך ההרשמה. כך אישור הצעה, ויתור או ביטול
--      לא נתקעים (deadlock) מול המשימה שמעדכנת את רשימות ההמתנה כל 2 דקות.
--   2. שתי הרשמות במקביל של אותו מתאמן עם הכניסה האחרונה: השנייה מחכה לראשונה
--      ומקבלת "אין כרטיסייה" ברורה, במקום שגיאת מסד נתונים.
--   3. רישום תשלום ידני: לחיצה כפולה לא פותחת שתי כרטיסיות.
--   4. חסימת מתאמן מבטלת את ההרשמות העתידיות שלו (עם החזר), והמקום עובר לבא בתור.
--   5. מחיקת מתאמן: המקומות שהתפנו עוברים לבא בתור מיד, לא אחרי 2 דקות.
--   6. ייבוא יתרות מארבוקס: שורה שכבר יובאה לא נכנסת פעמיים.
--   7. כללי הקיום: שינוי המינימום הכללי לא דורס מינימום של סדנאות.
-- אין שינוי בנתונים קיימים. שחזור: supabase/rollback/0023_resilience_down.sql
-- =====================================================================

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
    v_new := replace(v_def, r.old_text, r.new_text);
    if v_new = v_def then raise exception 'patch for % did not match', r.fn; end if;
    execute v_new;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 4. חסימה מבטלת הרשמות עתידיות. cancel_booking רצה כאן בשם המנהלת, ולכן
--    הכניסה חוזרת לכרטיסייה והמקום עובר לבא בתור.
-- ---------------------------------------------------------------------
create or replace function admin_set_member_status(p_user uuid, p_status user_status) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_n  int := 0;
begin
  perform require_admin();
  update profiles
  set status = p_status,
      approved_at = case when p_status = 'active' and approved_at is null then now() else approved_at end
  where id = p_user;
  if p_status = 'blocked' then
    for v_id in
      select b.id from bookings b join class_sessions s on s.id = b.session_id
      where b.user_id = p_user and b.status in ('booked', 'waitlist')
        and s.status = 'scheduled' and s.starts_at > now()
      order by s.starts_at
    loop
      perform cancel_booking(v_id);
      v_n := v_n + 1;
    end loop;
  end if;
  perform log_action('set_member_status', p_user, jsonb_build_object('status', p_status, 'cancelled_bookings', v_n));
end;
$$;

-- ---------------------------------------------------------------------
-- 6. ייבוא יתרות: שורה זהה (שם, אימייל, טלפון, כניסות, תוקף) שכבר קיימת מדולגת
-- ---------------------------------------------------------------------
create or replace function admin_import_balances(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_row      jsonb;
  v_inserted int := 0;
  v_skipped  int := 0;
  v_claimed  int := 0;
  v_user     uuid;
  v_name     text;
  v_email    text;
  v_phone    text;
  v_entries  int;
  v_until    date;
begin
  perform require_admin();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 500 then
    raise exception 'bad_rows';
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_name    := trim(v_row ->> 'full_name');
    v_email   := nullif(lower(trim(coalesce(v_row ->> 'email', ''))), '');
    v_phone   := nullif(trim(coalesce(v_row ->> 'phone', '')), '');
    v_entries := (v_row ->> 'entries_left')::int;
    v_until   := (v_row ->> 'valid_until')::date;
    if exists (
      select 1 from imported_balances b
      where lower(b.full_name) = lower(v_name) and b.email is not distinct from v_email
        and norm_phone(b.phone) is not distinct from norm_phone(v_phone)
        and b.entries_left = v_entries and b.valid_until = v_until
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into imported_balances (full_name, email, phone, entries_left, valid_until, mode, note)
    values (v_name, v_email, v_phone, v_entries, v_until,
            coalesce((v_row ->> 'mode')::attend_mode, 'studio'),
            nullif(trim(coalesce(v_row ->> 'note', '')), ''));
    v_inserted := v_inserted + 1;
  end loop;
  -- מתאמנים שכבר פעילים באפליקציה מקבלים את היתרה מיד
  for v_user in select id from profiles where status = 'active' and role = 'trainee' loop
    v_claimed := v_claimed + auto_claim_balances(v_user);
  end loop;
  perform log_action('import_balances', null, jsonb_build_object('inserted', v_inserted, 'skipped', v_skipped, 'claimed', v_claimed));
  return jsonb_build_object('inserted', v_inserted, 'skipped', v_skipped, 'claimed', v_claimed);
end;
$$;

-- ---------------------------------------------------------------------
-- 7. כללי הקיום: המינימום הכללי חל על שיעורים רגילים בלבד. סדנה שומרת את
--    המינימום שנקבע לה. מועד הביטול מחושב מחדש לכל השיעורים, כמו קודם.
-- ---------------------------------------------------------------------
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
  set min_participants = case when kind = 'regular' then least(p_min, max_participants) else min_participants end,
      cancel_deadline = case when compute_cancel_deadline(starts_at) > now()
                             then compute_cancel_deadline(starts_at) else cancel_deadline end
  where status = 'scheduled' and kind <> 'private' and cancel_deadline > now();
  perform log_action('set_class_rules', null,
                     jsonb_build_object('auto', p_auto, 'min', p_min, 'morning_time', p_morning_time, 'evening_hours', p_evening_hours));
end;
$$;
