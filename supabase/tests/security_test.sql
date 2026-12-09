-- בדיקות אבטחה וחוקי הרשמה. רצות על Postgres מקומי עם supabase_shim.sql.
\set ON_ERROR_STOP on
\set QUIET on

create schema t;
grant usage on schema t to anon, authenticated;

create function t.ok(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then
    raise exception 'FAIL: %', p_label;
  end if;
  raise notice 'ok: %', p_label;
end $$;

create function t.fails(p_sql text, p_fragment text, p_label text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL (no error): %', p_label;
exception when others then
  if sqlerrm like 'FAIL (no error)%' then raise; end if;
  if position(p_fragment in sqlerrm) = 0 then
    raise exception 'FAIL: % (got: %)', p_label, sqlerrm;
  end if;
  raise notice 'ok: % [%]', p_label, sqlerrm;
end $$;

create function t.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_id::text, false);
$$;
grant execute on all functions in schema t to anon, authenticated;

-- הצהרת בריאות תקינה (גרסה 2), כמו שהטופס שולח
create function t.health(p_name text) returns jsonb language sql as $$
  select jsonb_build_object('first_name', split_part(p_name, ' ', 1), 'last_name', coalesce(nullif(split_part(p_name, ' ', 2), ''), 'כהן'),
    'birth_date', '1990-01-01', 'phone', '0501234567', 'email', '', 'practiced_before', 'no', 'practice_details', '',
    'back_joint_pain', 'no', 'health_issue', 'no', 'regular_medication', 'no', 'surgery', 'no',
    'menstrual_irregularity', 'no', 'gynecological_issue', 'no', 'anything_else', 'no', 'declaration_accepted', true)
$$;
grant execute on function t.health(text) to anon, authenticated;

-- מזהה שיעור לפי שם, גם כשהמתאמנת לא רואה אותו בקריאה ישירה (האפליקציה מקבלת אותו מ-get_schedule_v2)
create function t.sid(p_title text) returns uuid language sql security definer set search_path = public as $$
  select id from class_sessions where title = p_title order by starts_at limit 1
$$;
grant execute on function t.sid(text) to anon, authenticated;

-- משתמשות: ליאור (מנהלת), דנה, מיכל
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'lior@example.com', '{"full_name":"ליאור"}'),
  ('00000000-0000-0000-0000-0000000000d1', 'dana@example.com', '{"name":"דנה"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'michal@users.yoga.invalid', '{"full_name":"מיכל"}');
update profiles set role = 'admin', status = 'active' where id = '00000000-0000-0000-0000-00000000000a';

select t.ok((select full_name from profiles where id = '00000000-0000-0000-0000-0000000000d1') = 'דנה',
            'פרופיל נוצר אוטומטית עם השם מגוגל');
select t.ok((select email from profiles where id = '00000000-0000-0000-0000-0000000000a2') is null,
            'כתובת פנימית של שם משתמש לא נשמרת כאימייל');

-- מועדי ביטול
select t.ok(compute_cancel_deadline('2026-12-07 09:30+02') = '2026-12-06 20:00+02', 'שיעור בוקר: ביטול עד 20:00 בערב שלפני');
select t.ok(compute_cancel_deadline('2026-12-06 18:30+02') = '2026-12-06 15:30+02', 'שיעור ערב: ביטול עד 3 שעות לפני');
select t.ok(compute_cancel_deadline('2026-07-06 09:30+03') = '2026-07-05 20:00+03', 'שעון קיץ מחושב נכון');

-- ===== אורחת לא מחוברת =====
set role anon;
select t.fails('select * from profiles', 'permission denied', 'אורחת לא רואה פרופילים');
select t.fails('select * from get_schedule(now(), now() + interval ''7 days'')', 'permission denied', 'אורחת לא רואה לוח שיעורים');
reset role;

-- ===== דנה, ממתינה לאישור =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select count(*) from profiles) = 1, 'מתאמנת רואה רק את הפרופיל שלה');
update profiles set role = 'admin', status = 'active', full_name = 'דנה כהן' where id = auth.uid();
select t.ok((select role = 'trainee' and status = 'pending' and full_name = 'דנה כהן' from profiles),
            'מתאמנת לא יכולה לשדרג את עצמה, אבל יכולה לעדכן שם');
select t.fails('select admin_set_member_status(''00000000-0000-0000-0000-0000000000d1'', ''active'')', 'admin_only',
               'מתאמנת לא יכולה לאשר את עצמה');
select t.ok((select count(*) from get_schedule(now(), now() + interval '30 days')) = 0, 'ממתינה לאישור לא רואה שיעורים');
select t.fails('insert into entitlements (user_id, title, mode, valid_from, valid_until) values (auth.uid(), ''x'', ''studio'', current_date, current_date)',
               'row-level security', 'מתאמנת לא יכולה ליצור לעצמה כרטיסייה');
select t.fails('select use_entry(gen_random_uuid())', 'permission denied', 'פונקציות פנימיות חסומות למתאמנות');
reset role;

-- ===== ליאור מאשרת ובונה שיעורים =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_member_status('00000000-0000-0000-0000-0000000000d1', 'active');
select admin_set_member_status('00000000-0000-0000-0000-0000000000a2', 'active');
select t.ok((select count(*) from profiles) = 3, 'מנהלת רואה את כל המתאמנות');

insert into products (name, kind, mode, price_ils, entries, validity_days, once_per_user)
values ('כרטיסייה 5', 'punch', 'studio', 375, 5, 42, false),
       ('ניסיון', 'trial', 'studio', 60, 1, 7, true),
       ('זום 4', 'punch', 'zoom', 140, 4, 60, false);

insert into class_sessions (title, starts_at, duration_min, min_participants, max_participants, zoom_enabled, cancel_deadline)
values ('רמה 1', date_trunc('day', now()) + interval '3 days 16 hours 30 minutes', 75, 1, 1, true, now()),
       ('ערב מאוחר', date_trunc('day', now()) + interval '2 days 16 hours 30 minutes', 75, 3, 8, false, now()),
       ('רחוק', now() + interval '40 days', 75, 3, 8, false, now());
insert into session_private (session_id, zoom_url)
select id, 'https://zoom.us/j/123' from class_sessions where title = 'רמה 1';
reset role;

-- שיעור שמועד הביטול שלו כבר עבר
update class_sessions set cancel_deadline = now() - interval '1 minute' where title = 'ערב מאוחר';

-- ===== דנה מאושרת =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select count(*) from get_schedule(now(), now() + interval '60 days')) = 3, 'מתאמנת מאושרת רואה את הלוח');
select t.fails('select book_class(t.sid(''רמה 1''))', 'health_declaration_required',
               'אי אפשר להירשם בלי הצהרת בריאות');
select t.ok(not has_health_declaration(), 'לפני מילוי: אין הצהרה');
select submit_health_declaration(t.health('דנה כהן'), 'דנה כהן', 'v2');
select t.ok(has_health_declaration(), 'אחרי מילוי: המתאמנת יודעת שמילאה');
select t.ok((select count(*) from health_declarations) = 1 and (select bool_and(user_id = auth.uid()) from health_declarations), 'מתאמנת רואה רק את ההצהרה של עצמה, כדי לעדכן אותה');
select t.fails('select book_class(t.sid(''רמה 1''))', 'no_entitlement',
               'אי אפשר להירשם בלי כרטיסייה');
select t.fails('select book_class(t.sid(''רחוק''))', 'too_early',
               'אי אפשר להירשם יותר מחודש מראש');
select t.ok((select count(*) from session_private) = 0, 'קישור זום מוסתר ממי שלא נרשמה לזום');
reset role;

-- ליאור רושמת תשלום במזומן לדנה ולמיכל
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_record_payment('00000000-0000-0000-0000-0000000000d1', (select id from products where name = 'כרטיסייה 5'), 'cash', 375);
select admin_record_payment('00000000-0000-0000-0000-0000000000a2', (select id from products where name = 'כרטיסייה 5'), 'paybox', 375);
select admin_record_payment('00000000-0000-0000-0000-0000000000d1', (select id from products where name = 'ניסיון'), 'cash', 60);
select t.fails('select admin_record_payment(''00000000-0000-0000-0000-0000000000d1'', (select id from products where name = ''ניסיון''), ''cash'', 60)',
               'product_once_per_user', 'שיעור ניסיון פעם אחת בלבד');
select t.fails('select admin_record_payment(''00000000-0000-0000-0000-0000000000d1'', (select id from products where name = ''ניסיון''), ''grow'', 60)',
               'grow_payments_are_automatic', 'תשלום Grow לא נרשם ידנית');
reset role;

-- ===== דנה נרשמת =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select book_class(t.sid('רמה 1'));
select t.ok((select entries_left from entitlements where title = 'ניסיון') = 0, 'ההרשמה השתמשה בכרטיסייה שתוקפה נגמר ראשון');
select t.ok((select status = 'used_up' from entitlements where title = 'ניסיון'), 'כרטיסייה שנגמרה מסומנת כמנוצלת');
select t.fails('select book_class(t.sid(''רמה 1''))', 'already_booked', 'אין הרשמה כפולה');
select t.fails('select book_class(t.sid(''רמה 1''), ''zoom'')', 'already_booked', 'אין הרשמה כפולה גם לזום');
select t.ok((select booked_studio = max_participants and booked_zoom = 0 and waitlist_count = 0 and min_participants = 0
             from get_schedule_v2(now(), now() + interval '30 days') where title = 'רמה 1'), 'מתאמנת רואה רק שהשיעור מלא, בלי מספרים ובלי מינימום');
select t.ok((select min_participants = 0 and waitlist_count = 0 from get_schedule(now(), now() + interval '30 days') where title = 'רמה 1'), 'גם הלוח הישן לא חושף תפוסה');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select booked_studio = 1 and min_participants = 1 from get_schedule_v2(now(), now() + interval '30 days') where title = 'רמה 1'), 'המנהלת רואה את המספרים האמיתיים');
reset role;

-- ===== מיכל: השיעור מלא (מקסימום 1) =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select submit_health_declaration(t.health('מיכל לוי'), 'מיכל לוי', 'v2');
select t.ok((select status from book_class(t.sid('רמה 1'), 'studio', true)) = 'waitlist', 'שיעור מלא: נכנסים לרשימת המתנה');
select t.ok((select entries_left from entitlements) = 5, 'רשימת המתנה לא מורידה ניקוב');
select t.ok((select count(*) from bookings) = 1, 'מתאמנת רואה רק את ההרשמות שלה');
reset role;

-- ===== דנה מבטלת בזמן: ניקוב חוזר, מיכל עולה מרשימת ההמתנה =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select refunded from cancel_booking((select id from bookings where status = 'booked'))), 'ביטול בזמן מחזיר ניקוב');
select t.ok((select entries_left from entitlements where title = 'ניסיון') = 1, 'הניקוב חזר לכרטיסייה');
select t.fails('select cancel_booking((select id from bookings limit 1))', 'cannot_cancel', 'אי אפשר לבטל פעמיים');
reset role;

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.ok((select status from bookings) = 'booked', 'מי שסימנה כניסה אוטומטית עלתה מרשימת ההמתנה');
select t.ok((select entries_left from entitlements) = 4, 'ומהכרטיסייה שלה ירד ניקוב');
select t.fails('select cancel_booking((select id from bookings b where b.user_id <> auth.uid() limit 1))', 'not_allowed',
               'אי אפשר לבטל הרשמה של מישהי אחרת');
reset role;

-- ===== בלי סימון: לא נכנסים אוטומטית, והמקום נשאר פתוח =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select status from book_class(t.sid('רמה 1'))) = 'waitlist', 'דנה ברשימת המתנה, בלי כניסה אוטומטית');
reset role;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select cancel_booking((select id from bookings where status = 'booked'));
reset role;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select status from bookings where session_id = t.sid('רמה 1') and status in ('booked', 'waitlist')) = 'waitlist',
            'בלי סימון: לא נכנסים אוטומטית');
select cancel_booking((select id from bookings where status = 'waitlist'));
reset role;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.ok((select status from book_class(t.sid('רמה 1'))) = 'booked', 'המקום שהתפנה פתוח להרשמה רגילה');
reset role;

-- ===== ביטול מאוחר: לא מחזיר ניקוב =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select book_class(t.sid('ערב מאוחר'));
select t.ok((select not refunded and new_status = 'late_cancel'
             from cancel_booking((select id from bookings where status = 'booked'))), 'ביטול מאוחר לא מחזיר ניקוב');

-- ===== זום =====
reset role;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_record_payment('00000000-0000-0000-0000-0000000000d1', (select id from products where name = 'זום 4'), 'bit', 140);
reset role;

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select status from book_class(t.sid('רמה 1'), 'zoom')) = 'booked',
            'הרשמה לזום עם כרטיסיית זום, גם כשהסטודיו מלא');
select t.ok((select entries_left from entitlements where title = 'זום 4') = 3, 'ניקוב ירד מכרטיסיית הזום');
select t.ok((select zoom_url from session_private) = 'https://zoom.us/j/123', 'נרשמת לזום רואה את הקישור');
reset role;

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.ok((select count(*) from session_private) = 0, 'נרשמת לסטודיו לא רואה את קישור הזום');
reset role;

-- ===== מינימום משתתפים וביטול שיעור =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
update class_sessions set cancel_deadline = now() + interval '2 hours', min_participants = 3, max_participants = 8
where title = 'רמה 1';
select t.ok((select count(*) from sessions_below_minimum(24) where title = 'רמה 1') = 1, 'שיעור עם פחות מ-3 נרשמות מסומן');
select t.ok((select count(*) from health_declarations) = 2, 'מנהלת רואה הצהרות בריאות');
select t.ok(admin_cancel_session(t.sid('רמה 1'), 'אין מספיק נרשמות') = 2,
            'ביטול שיעור מבטל את כל ההרשמות');
select t.ok((select entries_left from entitlements where title = 'זום 4') = 4, 'ביטול שיעור מחזיר ניקוב לזום');
select t.ok((select entries_left from entitlements e join profiles p on p.id = e.user_id
             where p.full_name = 'מיכל') = 5, 'ביטול שיעור מחזיר ניקוב לסטודיו');
select t.ok((select count(*) from audit_log where action = 'cancel_session') = 1, 'הביטול נרשם ביומן');
select t.ok((select id from admin_adjust_entitlement((select id from entitlements order by created_at limit 1), 0)) is not null,
            'תיקון ידני עובר גם בלי סיבה');
reset role;

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select count(*) from audit_log) = 0, 'מתאמנת לא רואה את יומן הפעולות');
reset role;

-- ===== יצירת שיעורים מהמערכת השבועית =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok(admin_generate_sessions(current_date + 1, current_date + 14) = 12, 'שבועיים של מערכת = 12 שיעורים (מחר והלאה, כדי ששיעור שכבר עבר היום לא ישנה את הספירה)');
select t.ok(admin_generate_sessions(current_date + 1, current_date + 14) = 0, 'הרצה חוזרת לא יוצרת כפילויות');
select t.ok((select bool_and(to_char(cancel_deadline at time zone 'Asia/Jerusalem', 'HH24:MI') = '20:00')
             from class_sessions where title = 'מתחילים'), 'שיעור מתחילים (בוקר) נסגר לביטול ב-20:00 בערב שלפני');
reset role;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.fails('select admin_generate_sessions(current_date, current_date + 6)', 'admin_only', 'מתאמנת לא יכולה ליצור שיעורים');
reset role;

-- ===== חדר בקרה =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((admin_dashboard() -> 'kpis' ->> 'active_members')::int = 2, 'חדר בקרה: 2 מתאמנות פעילות');
select t.ok((admin_dashboard() -> 'kpis' ->> 'revenue_month')::numeric = 950, 'חדר בקרה: הכנסות החודש');
select t.ok(jsonb_array_length(admin_dashboard() -> 'revenue_months') = 6, 'חדר בקרה: הכנסות של 6 חודשים');
select t.ok(jsonb_array_length(admin_dashboard() -> 'activity') > 0, 'חדר בקרה: יש פעילות אחרונה');
reset role;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.fails('select admin_dashboard()', 'admin_only', 'מתאמנת לא רואה את חדר הבקרה');
select t.fails('select * from admin_allowlist', 'permission denied', 'מתאמנת לא רואה את רשימת המנהלות');
select t.fails('select generate_sessions_internal(current_date, current_date)', 'permission denied', 'יצירת שיעורים פנימית חסומה');
reset role;

-- ===== מנהלת אוטומטית בכניסה ראשונה =====
insert into admin_allowlist (email) values ('lior.real@gmail.com');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'Lior.Real@gmail.com', '{"full_name":"ליאור"}', '{"provider":"email"}', null);
select t.ok((select role = 'trainee' and status = 'pending' from profiles where id = '00000000-0000-0000-0000-0000000000f1'),
            'הרשמה עם סיסמה לכתובת של ליאור לא נותנת הרשאת מנהלת');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000f1';
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000f2', 'Lior.Real@gmail.com', '{"full_name":"ליאור"}', '{"provider":"google"}', null);
select t.ok((select role = 'trainee' from profiles where id = '00000000-0000-0000-0000-0000000000f2'), 'לפני אישור אימייל: עדיין לא מנהלת');
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-0000000000f2';
select t.ok((select role = 'admin' and status = 'active' from profiles where id = '00000000-0000-0000-0000-0000000000f2'),
            'כניסה ראשונה עם גוגל: ליאור מנהלת מאושרת');
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000f3', 'someone@gmail.com', '{}', '{"provider":"google"}', now());
select t.ok((select role = 'trainee' and status = 'pending' from profiles where id = '00000000-0000-0000-0000-0000000000f3'),
            'כניסה עם גוגל של מישהי אחרת: מתאמנת ממתינה');

-- ===== מעבר מארבוקס: יתרות =====
select t.ok(norm_phone('+972-50-123-4567') = '0501234567' and norm_phone('050 1234567') = '0501234567', 'נרמול טלפון');
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000b1', 'noa@example.com', '{"full_name":"נועה"}');
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-0000000000d1';
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((admin_import_balances('[
  {"full_name":"דנה כהן","email":"Dana@Example.com","entries_left":3,"valid_until":"2027-01-15"},
  {"full_name":"נועה פרץ","phone":"+972 52 765 4321","entries_left":6,"valid_until":"2027-02-01"},
  {"full_name":"יעל מזרחי","phone":"054-1111111","entries_left":2,"valid_until":"2027-01-01"}
]') ->> 'claimed')::int = 1, 'יתרה של מתאמנת פעילה נקשרת מיד לפי אימייל');
select t.ok((select entries_left from entitlements where user_id = '00000000-0000-0000-0000-0000000000d1' and title = 'יתרה מארבוקס') = 3,
            'דנה קיבלה כרטיסייה עם 3 כניסות');
reset role;

-- נועה מצטרפת, מוסיפה טלפון, וליאור מאשרת
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000b1');
update profiles set phone = '052-7654321' where id = auth.uid();
select t.ok((select count(*) from entitlements) = 0, 'לפני אישור: היתרה עוד לא נקשרה');
select t.ok((select count(*) from imported_balances) = 0, 'מתאמנת לא רואה את רשימת היתרות');
reset role;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_member_status('00000000-0000-0000-0000-0000000000b1', 'active');
select t.ok((select count(*) from entitlements where user_id = '00000000-0000-0000-0000-0000000000b1') = 0,
            'התאמה לפי טלפון לא נקשרת לבד (טלפון לא מאומת)');
select t.ok((select count(*) from imported_balances where claimed_by is null) = 2, 'שתי יתרות ממתינות לשיוך ידני');
-- אימייל שלא אומת לא מקבל יתרה גם אם הוא תואם
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000b2', 'yael@example.com');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_import_balances('[{"full_name":"יעל","email":"yael@example.com","entries_left":4,"valid_until":"2027-03-01"}]');
select admin_set_member_status('00000000-0000-0000-0000-0000000000b2', 'active');
select t.ok((select count(*) from entitlements where user_id = '00000000-0000-0000-0000-0000000000b2') = 0, 'אימייל לא מאומת לא מקבל יתרה');
select admin_delete_balance((select id from imported_balances where email = 'yael@example.com'));
select admin_claim_balance((select id from imported_balances where full_name = 'נועה פרץ'), '00000000-0000-0000-0000-0000000000b1');
select t.ok((select entries_left from entitlements where user_id = '00000000-0000-0000-0000-0000000000b1') = 6, 'שיוך ידני של נועה');
select admin_claim_balance((select id from imported_balances where claimed_by is null),
                           '00000000-0000-0000-0000-0000000000a2');
select t.ok((select count(*) from imported_balances where claimed_by is null) = 0, 'שיוך ידני עובד');
select t.fails('select admin_delete_balance((select id from imported_balances limit 1))', 'balance_already_claimed',
               'אי אפשר למחוק יתרה שכבר נקשרה');
reset role;


-- ---------------------------------------------------------------------
-- התראות Push
-- ---------------------------------------------------------------------
reset role;
delete from net.requests;
-- הרשמה עם גוגל, אימייל מאומת: יוצאת התראה
insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at)
values ('00000000-0000-0000-0000-0000000000c1', 'new1@example.com', '{"provider":"google"}', now());
select t.ok((select count(*) from net.requests where body->>'event' = 'new_signup'
             and body->>'user_id' = '00000000-0000-0000-0000-0000000000c1') = 1, 'הרשמה חדשה שולחת התראה');
select t.ok((select headers->>'x-notify-secret' from net.requests limit 1)
            = (select decrypted_secret from vault.decrypted_secrets where name = 'notify_secret'), 'הבקשה נושאת את הסוד');
-- אימייל לא מאומת ומשתמשת שם-משתמש: בלי התראה
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c2', 'spam@example.com');
insert into auth.users (id, email, email_confirmed_at)
values ('00000000-0000-0000-0000-0000000000c3', 'dana.k@users.yoga.invalid', now());
select t.ok((select count(*) from net.requests) = 1, 'בלי התראה לאימייל לא מאומת או למשתמשת שליאור יצרה');

-- מנויים
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select save_push_subscription('https://fcm.googleapis.com/fcm/send/aaa',
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', 'test');
select t.ok((select count(*) from push_subscriptions) = 1, 'משתמשת רואה את המנוי שלה');
select t.fails($q$insert into push_subscriptions (user_id, endpoint, p256dh, auth) values (auth.uid(), 'https://x', 'a', 'b')$q$,
               'permission denied', 'אין כתיבה ישירה לטבלה');
select t.fails($q$select save_push_subscription('http://evil.example', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg')$q$,
               'check constraint', 'רק כתובות https');
select t.fails('select get_push_config()', 'permission denied', 'משתמשת לא קוראת את הסודות');
select t.fails($q$select notify_admins_internal('x', '{}')$q$, 'permission denied', 'משתמשת לא שולחת התראות בעצמה');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select count(*) from push_subscriptions) = 0, 'גם מנהלת לא רואה מנויים של אחרות');
select delete_push_subscription('https://fcm.googleapis.com/fcm/send/aaa');
reset role;
select t.ok((select count(*) from push_subscriptions) = 1, 'אי אפשר למחוק מנוי של מישהי אחרת');
set role service_role;
select (get_push_config()->>'notify_secret') is not null as srv_ok \gset
reset role;
select t.ok(:'srv_ok'::boolean, 'השרת קורא את הסוד');

-- ---------------------------------------------------------------------
-- גיבוי שבועי
-- ---------------------------------------------------------------------
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.fails('select admin_get_backup_token()', 'admin_only', 'מתאמנת לא רואה את מפתח הגיבוי');
select t.fails('select admin_rotate_backup_token()', 'admin_only', 'מתאמנת לא מחליפה את המפתח');
select t.fails('select get_backup_token()', 'permission denied', 'משתמשת לא קוראת את המפתח ישירות');
select t.fails('select admin_backup_status()', 'admin_only', 'מתאמנת לא רואה את מצב הגיבוי');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_get_backup_token() as tok1 \gset
select admin_rotate_backup_token() as tok2 \gset
select t.ok(length(:'tok1') = 64 and :'tok1' <> :'tok2', 'מנהלת רואה מפתח ומחליפה אותו');
select t.ok(admin_get_backup_token() = :'tok2', 'המפתח החדש בתוקף');
select t.ok((admin_backup_status()->>'last_at') is null, 'עוד לא היה גיבוי');
reset role;

-- ---------------------------------------------------------------------
-- רשימת המתנה לפי תור
-- ---------------------------------------------------------------------
-- המתאמנת השלישית (c1) מאושרת, עם כרטיסייה והצהרה
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_member_status('00000000-0000-0000-0000-0000000000c1', 'active');
reset role;
-- רכישה חוזרת אמיתית (לא לחיצה כפולה): התשלומים הקודמים נרשמו לפני יותר מדקה
update payments set created_at = created_at - interval '2 minutes';
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_record_payment('00000000-0000-0000-0000-0000000000c1', (select id from products where name = 'כרטיסייה 5'), 'cash', 375);
select admin_record_payment('00000000-0000-0000-0000-0000000000d1', (select id from products where name = 'כרטיסייה 5'), 'cash', 375);
select admin_record_payment('00000000-0000-0000-0000-0000000000a2', (select id from products where name = 'כרטיסייה 5'), 'cash', 375);
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select submit_health_declaration(t.health('נועה'), 'נועה', 'v2');
reset role;
insert into class_sessions (title, starts_at, duration_min, min_participants, max_participants, zoom_enabled, cancel_deadline)
values ('תור', now() + interval '1 day', 60, 1, 1, false, now() + interval '20 hours'),
       ('אוטו', now() + interval '1 day', 60, 1, 1, false, now() + interval '20 hours'),
       ('קרוב', now() + interval '20 minutes', 60, 1, 1, false, now() + interval '10 minutes');
delete from net.requests;

-- מיכל רשומה, דנה ואחריה נועה ברשימה
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select book_class(t.sid('תור'));
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select book_class(t.sid('תור'));
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select book_class(t.sid('תור'));
-- מיכל מבטלת: המקום נשמר לדנה, הראשונה בתור
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select cancel_booking((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'תור' and b.user_id = auth.uid() and b.status = 'booked'));
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select my_offer_expires_at between now() + interval '59 minutes' and now() + interval '61 minutes' and not my_offer_open
             from get_schedule_v2(now(), now() + interval '2 days') where title = 'תור'), 'דנה קיבלה הצעה לשעה');
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.ok((select booked_studio >= max_participants and held_studio = 0 and waitlist_count = 0 and my_offer_expires_at is null
             from get_schedule_v2(now(), now() + interval '2 days') where title = 'תור'),
            'נועה רואה שהשיעור מלא (המקום שמור), בלי מספרים, ואין לה הצעה');
select t.fails($q$select accept_offer((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'תור' and b.user_id = auth.uid()))$q$,
               'offer_expired', 'אי אפשר לאשר בלי הצעה');
select t.fails($q$select accept_offer((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'תור' and b.user_id = '00000000-0000-0000-0000-0000000000d1'))$q$,
               'not_allowed', 'אי אפשר לאשר הצעה של מישהי אחרת');
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.ok((select status from book_class(t.sid('תור'))) = 'waitlist', 'המקום השמור לא פנוי להרשמה רגילה');
select cancel_booking((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'תור' and b.user_id = auth.uid() and b.status = 'waitlist'));
reset role;
select t.ok((select count(*) from net.requests where body->>'event' = 'waitlist_offer') = 1, 'יצאה הודעה על ההצעה');

-- דנה לא ענתה בזמן: התור עובר לנועה
update bookings set offer_expires_at = now() - interval '1 second'
where user_id = '00000000-0000-0000-0000-0000000000d1' and session_id = t.sid('תור');
select process_waitlists();
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.ok((select my_offer_expires_at is not null and not my_offer_open from get_schedule_v2(now(), now() + interval '2 days') where title = 'תור'),
            'אחרי שפג הזמן, ההצעה עוברת לבאה בתור');
-- נועה מוותרת. כל התור כבר קיבל הזדמנות, אז ההצעה נפתחת לכל הרשימה
select decline_offer((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'תור' and b.user_id = auth.uid()));
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select my_offer_open from get_schedule_v2(now(), now() + interval '2 days') where title = 'תור'), 'אחרי שכולן קיבלו הזדמנות: הצעה פתוחה');
select t.ok((select status from accept_offer((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'תור' and b.user_id = auth.uid()))) = 'booked',
            'דנה מאשרת ונרשמת');
select t.ok((select entitlement_id is not null from bookings b join class_sessions s on s.id = b.session_id where s.title = 'תור' and b.user_id = auth.uid() and b.status = 'booked'),
            'ההרשמה ירדה מהכרטיסייה');
reset role;

-- כניסה אוטומטית קודמת להצעה לפי התור
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select book_class(t.sid('אוטו'));
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select book_class(t.sid('אוטו'));
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select book_class(t.sid('אוטו'), 'studio', true);
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select cancel_booking((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'אוטו' and b.user_id = auth.uid()));
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select my_status = 'booked' from get_schedule_v2(now(), now() + interval '2 days') where title = 'אוטו'), 'מי שסימנה כניסה אוטומטית נכנסת מיד');
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.ok((select my_status = 'waitlist' and my_offer_expires_at is null from get_schedule_v2(now(), now() + interval '2 days') where title = 'אוטו'),
            'והאחרת נשארת ברשימה בלי הצעה');
reset role;

-- חצי שעה לפני השיעור: הודעה לכולן, הראשונה שמאשרת מקבלת
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select book_class(t.sid('קרוב'));
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select book_class(t.sid('קרוב'));
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select book_class(t.sid('קרוב'));
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select cancel_booking((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'קרוב' and b.user_id = auth.uid()));
reset role;
select t.ok((select count(*) from bookings b join class_sessions s on s.id = b.session_id
             where s.title = 'קרוב' and b.status = 'waitlist' and b.offer_open and b.offer_expires_at > now()) = 2, 'סמוך לשיעור: שתיהן קיבלו הצעה פתוחה');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select accept_offer((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'קרוב' and b.user_id = auth.uid()));
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.fails($q$select accept_offer((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'קרוב' and b.user_id = auth.uid()))$q$,
               'offer_expired', 'מי שאיחרה: המקום כבר נתפס');
reset role;

-- זמן שמירת המקום כהגדרה
reset role;
update settings set offer_hold_minutes = 20;
insert into class_sessions (title, starts_at, duration_min, min_participants, max_participants, zoom_enabled, cancel_deadline)
values ('הגדרה', now() + interval '1 day', 60, 1, 1, false, now() + interval '20 hours');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select book_class(t.sid('הגדרה'));
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select book_class(t.sid('הגדרה'));
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select cancel_booking((select b.id from bookings b join class_sessions s on s.id = b.session_id where s.title = 'הגדרה' and b.user_id = auth.uid()));
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.ok((select my_offer_expires_at between now() + interval '19 minutes' and now() + interval '21 minutes'
             from get_schedule_v2(now(), now() + interval '2 days') where title = 'הגדרה'), 'זמן השמירה לפי ההגדרה של ליאור');
update settings set offer_hold_minutes = 200;
select t.ok((select offer_hold_minutes from settings) = 20, 'מתאמנת לא משנה הגדרות');
select t.as_user('00000000-0000-0000-0000-00000000000a');
update settings set offer_hold_minutes = 30;
select t.ok((select offer_hold_minutes from settings) = 30, 'ליאור משנה את זמן השמירה');
reset role;

-- ---------------------------------------------------------------------
-- רכישה מהאפליקציה
-- ---------------------------------------------------------------------
delete from net.requests;
-- כרטיסייה אחת בכל פעם: לנועה יש כרטיסייה רצה בסטודיו
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.fails($q$select create_order((select id from products where name = 'ניסיון'))$q$, 'card_still_active', 'אי אפשר לקנות כרטיסייה כשיש כרטיסייה רצה');
select t.fails($q$select running_card_until(auth.uid(), 'studio')$q$, 'permission denied', 'הבדיקה הפנימית לא חשופה למתאמנים');
reset role;
-- נשארה כניסה אחרונה: מותר לחדש
update entitlements set entries_left = 1
where user_id = '00000000-0000-0000-0000-0000000000c1' and status = 'active' and mode = 'studio' and session_id is null;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.ok((select available from shop_products() where name = 'ניסיון'), 'שיעור ניסיון זמין למי שעוד לא ניצל');
select (create_order((select id from products where name = 'ניסיון'))).id as o1 \gset
select t.ok((select id from create_order((select id from products where name = 'ניסיון'))) = :'o1'::uuid, 'הזמנה כפולה מחזירה את אותה הזמנה');
select t.ok((select status from orders where id = :'o1') = 'pending', 'ההזמנה ממתינה לתשלום');
select t.ok((select count(*) from entitlements e join products p on p.id = e.product_id where e.user_id = auth.uid() and p.name = 'ניסיון') = 0,
            'הזמנה לבד לא פותחת כרטיסייה');
select t.fails(format('select admin_confirm_order(%L, ''bit'')', :'o1'), 'admin_only', 'מתאמן לא מאשר תשלום בעצמו');
select t.fails($q$insert into orders (user_id, product_id, title, amount_ils) values (auth.uid(), (select id from products limit 1), 'x', 0)$q$,
               'permission denied', 'אין כתיבה ישירה להזמנות');
select t.fails(format('select complete_order_internal(%L, ''bit'', auth.uid())', :'o1'), 'permission denied', 'אין גישה לסגירה הפנימית');
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select count(*) from orders) = 0, 'מתאמן אחר לא רואה את ההזמנה');
reset role;
select t.ok((select count(*) from net.requests where body->>'event' = 'new_order') = 1, 'ליאור מקבלת התראה על ההזמנה');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select count(*) from admin_pending_orders() where id = :'o1') = 1, 'ההזמנה מופיעה אצל ליאור');
select admin_confirm_order(:'o1', 'bit');
select admin_confirm_order(:'o1', 'bit');
reset role;
select t.ok((select status from orders where id = :'o1') = 'paid', 'אחרי האישור ההזמנה שולמה');
select t.ok((select count(*) from entitlements e join products p on p.id = e.product_id
             where e.user_id = '00000000-0000-0000-0000-0000000000c1' and p.name = 'ניסיון') = 1, 'הכרטיסייה נפתחה פעם אחת בלבד');
select t.ok((select method from payments p join orders o on o.payment_id = p.id where o.id = :'o1') = 'bit', 'התשלום נרשם');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.ok(not (select available from shop_products() where name = 'ניסיון'), 'אחרי הניצול, שיעור ניסיון כבר לא זמין');
select t.fails($q$select create_order((select id from products where name = 'ניסיון'))$q$, 'once_per_user', 'אי אפשר להזמין ניסיון פעמיים');
select (create_order((select id from products where name = 'זום 4'))).id as o2 \gset
select t.ok(:'o2' is not null, 'כרטיסייה רצה בסטודיו לא חוסמת כרטיסיית זום');
select cancel_order(:'o2');
select t.ok((select status from orders where id = :'o2') = 'cancelled', 'מתאמן מבטל הזמנה שלו');
select t.fails(format('select cancel_order(%L)', :'o2'), 'order_not_pending', 'אי אפשר לבטל פעמיים');
reset role;

-- ===== ביטול אוטומטי כשאין מינימום =====
select t.ok(not (select auto_cancel from settings), 'הביטול האוטומטי מתחיל כבוי');
update settings set auto_cancel = true;
select auto_cancel_sessions(); -- שיעורי הבדיקות הקודמות שמועדם עבר
delete from net.requests where body->>'event' like 'class_%';
insert into class_sessions (title, starts_at, duration_min, min_participants, max_participants, zoom_enabled, cancel_deadline)
-- שיעור ערב בעוד יומיים: מועד הביטול שלו בטוח בעתיד, בכל שעה שמריצים את הבדיקה
values ('אוטומטי', ((current_date + 2) + time '18:30') at time zone 'Asia/Jerusalem', 75, 3, 8, false, now()),
       ('להשאיר', ((current_date + 2) + time '18:30') at time zone 'Asia/Jerusalem', 75, 3, 8, false, now()),
       ('עתידי',  now() + interval '6 days',  75, 3, 8, false, now());
select t.ok((select count(*) from class_sessions where title in ('אוטומטי', 'להשאיר') and cancel_deadline > now()) = 2, 'מועד הביטול של שיעור חדש עוד לא הגיע');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000c1');
select t.fails($q$select admin_set_keep_open(t.sid('להשאיר'), true)$q$, 'admin_only', 'מתאמנת לא קובעת "לא לבטל"');
select t.fails($q$select admin_set_class_rules(true, 1, '20:00', 3)$q$, 'admin_only', 'מתאמנת לא משנה את כללי הקיום');
select t.fails($q$select auto_cancel_sessions()$q$, 'permission denied', 'מתאמנת לא מפעילה ביטול אוטומטי');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_keep_open(t.sid('להשאיר'), true);
reset role;

select t.ok(auto_cancel_sessions() = 0, 'לפני מועד הביטול שום שיעור לא מבוטל');
update class_sessions set cancel_deadline = now() - interval '1 minute' where title in ('אוטומטי', 'להשאיר');
select t.ok(auto_cancel_sessions() = 1, 'במועד הביטול מבוטל רק השיעור שחסרים בו נרשמים');
select t.ok((select status = 'cancelled' and cancel_reason is not null from class_sessions where title = 'אוטומטי'), 'השיעור בוטל אוטומטית, עם סיבה');
select t.ok((select status = 'scheduled' from class_sessions where title = 'להשאיר'), '"לא לבטל" משאיר את השיעור');
select t.ok(auto_cancel_sessions() = 0, 'שיעור נבדק פעם אחת בלבד');
select t.ok((select count(*) from net.requests where body->>'event' = 'class_auto_cancelled') = 1, 'ליאור מקבלת התראה על הביטול');

-- כללי הקיום: X ו-Y
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_class_rules(false, 2, '19:00', 4);
reset role;
select t.ok((select min_participants = 2 from class_sessions where title = 'עתידי'), 'המינימום החדש חל על שיעורים עתידיים');
select t.ok((select cancel_deadline = compute_cancel_deadline(starts_at) from class_sessions where title = 'עתידי'), 'מועד הביטול חושב מחדש');
select t.ok((select bool_and(min_participants <= 2) from class_templates), 'המינימום החדש חל על המערכת השבועית');
update class_sessions set cancel_deadline = now() - interval '1 minute' where title = 'עתידי';
select t.ok(auto_cancel_sessions() = 0, 'כשהביטול האוטומטי כבוי, שום שיעור לא מבוטל');

-- ===== ארכיון ומחיקה של מתאמנים =====
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'eyal@example.com', '{"full_name":"אייל"}');
update profiles set status = 'active' where id = '00000000-0000-0000-0000-0000000000e1';
insert into class_sessions (title, starts_at, duration_min, min_participants, max_participants, zoom_enabled, cancel_deadline)
values ('מחיקה', now() + interval '3 days', 75, 1, 8, false, now());
select t.ok(exists (select 1 from health_declarations where user_id = '00000000-0000-0000-0000-0000000000c1'), 'לנועה יש הצהרת בריאות לפני המחיקה');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000e1');
select t.fails($q$select admin_set_archived('00000000-0000-0000-0000-0000000000e1', true)$q$, 'admin_only', 'מתאמן לא מעביר לארכיון');
update profiles set archived_at = now() where id = auth.uid();
select t.ok((select archived_at is null from profiles where id = auth.uid()), 'מתאמן לא משנה בעצמו את מצב הארכיון');
select t.fails($q$select admin_prepare_delete_member('00000000-0000-0000-0000-0000000000d1')$q$, 'admin_only', 'מתאמן לא מוחק אחרים');
select t.fails($q$select admin_delete_member('00000000-0000-0000-0000-0000000000d1')$q$, 'admin_only', 'מתאמן לא מעביר אחרים למחוקים');
select t.fails($q$select admin_restore_member('00000000-0000-0000-0000-0000000000d1')$q$, 'admin_only', 'מתאמן לא משחזר');
update profiles set deleted_at = now() where id = auth.uid();
select t.ok((select deleted_at is null from profiles where id = auth.uid()), 'מתאמן לא מסמן את עצמו כנמחק');

select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_archived('00000000-0000-0000-0000-0000000000e1', true);
select t.ok((select archived_at is not null and status = 'active' from profiles where id = '00000000-0000-0000-0000-0000000000e1'),
            'ארכיון לא חוסם את החשבון');
select t.fails($q$select admin_set_archived('00000000-0000-0000-0000-00000000000a', true)$q$, 'member_not_found', 'מנהלת לא עוברת לארכיון');
select t.fails($q$select admin_prepare_delete_member('00000000-0000-0000-0000-00000000000a')$q$, 'cannot_delete_self', 'אי אפשר למחוק את עצמך');
reset role;

insert into bookings (session_id, user_id, mode, status)
select id, '00000000-0000-0000-0000-0000000000e1', 'studio', 'booked' from class_sessions where title = 'מחיקה';
select t.ok((select archived_at is null from profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'מי שנרשם לשיעור יוצא מהארכיון');
insert into bookings (session_id, user_id, mode, status)
select id, '00000000-0000-0000-0000-0000000000c1', 'studio', 'booked' from class_sessions where title = 'מחיקה';

set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.fails($q$select admin_delete_member('00000000-0000-0000-0000-00000000000a')$q$, 'cannot_delete_self', 'מחיקה לארכיון: לא את עצמך');
select admin_delete_member('00000000-0000-0000-0000-0000000000e1');
select t.ok((select deleted_at is not null and archived_at is not null and status = 'blocked'
             from profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'מחיקה: הלקוח עובר לארכיון וננעל');
select t.ok((select count(*) from bookings b join class_sessions s on s.id = b.session_id
             where s.title = 'מחיקה' and b.user_id = '00000000-0000-0000-0000-0000000000e1' and b.status = 'booked') = 0,
            'מחיקה: ההרשמות העתידיות בוטלו');
select t.ok((select full_name = 'אייל' from profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'מחיקה: הפרטים נשמרים לשחזור');
select admin_restore_member('00000000-0000-0000-0000-0000000000e1');
select t.ok((select deleted_at is null and archived_at is null and status = 'active'
             from profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'שחזור: הלקוח חוזר לרשימה ופעיל');
select t.fails($q$select admin_restore_member('00000000-0000-0000-0000-0000000000e1')$q$, 'member_not_found', 'שחזור רק למי שנמחק');
select admin_delete_member('00000000-0000-0000-0000-0000000000e1');
select t.ok(admin_prepare_delete_member('00000000-0000-0000-0000-0000000000e1') = 'delete', 'מתאמן בלי תשלומים נמחק לגמרי');
select t.ok(admin_prepare_delete_member('00000000-0000-0000-0000-0000000000c1') = 'anonymized', 'מתאמן עם תשלומים: הפרטים נמחקים והכספים נשמרים');
reset role;

select t.ok((select count(*) from bookings b join class_sessions s on s.id = b.session_id
             where s.title = 'מחיקה' and b.status = 'booked') = 0, 'ההרשמות העתידיות של מי שנמחק בוטלו');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000e1';
select t.ok(not exists (select 1 from profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'מחיקת החשבון מוחקת את הפרופיל ואת כל מה שקשור אליו');
select t.ok((select full_name = 'מתאמן שנמחק' and phone is null and email is null and username is null and status = 'blocked'
             from profiles where id = '00000000-0000-0000-0000-0000000000c1'), 'שם, טלפון ואימייל נמחקו והחשבון ננעל');
select t.ok(not exists (select 1 from health_declarations where user_id = '00000000-0000-0000-0000-0000000000c1'), 'הצהרת הבריאות נמחקה');
select t.ok(exists (select 1 from payments where user_id = '00000000-0000-0000-0000-0000000000c1'), 'התשלומים נשמרו');
select t.ok((select count(*) from audit_log where action = 'delete_member') = 2, 'המחיקות נרשמו ביומן');

-- ===== הצהרת בריאות: עדכון, עריכה ובקשה למלא מחדש =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select count(*) from health_declarations) = 1, 'מתאמנת רואה רק את ההצהרה של עצמה');
select t.ok(has_health_declaration(), 'יש לדנה הצהרה בתוקף');
select t.fails($q$select admin_update_health_declaration('00000000-0000-0000-0000-0000000000d1', '{}')$q$, 'admin_only', 'מתאמנת לא עורכת דרך פונקציית הניהול');
select t.fails($q$select admin_request_health_refill('00000000-0000-0000-0000-0000000000d1')$q$, 'admin_only', 'מתאמנת לא מבקשת מילוי מחדש');
update profiles set health_refill_requested_at = now() where id = auth.uid();
select t.ok((select health_refill_requested_at is null from profiles where id = auth.uid()), 'מתאמנת לא מסמנת לעצמה מילוי מחדש');
select t.fails($q$update health_declarations set answers = '{}' where user_id = auth.uid()$q$, 'permission denied', 'מתאמנת לא משנה הצהרה שכבר נחתמה');

select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_update_health_declaration('00000000-0000-0000-0000-0000000000d1',
  '{"back_joint_pain": "yes", "back_joint_pain_details": "גב תחתון", "declaration_accepted": false}');
reset role;
select t.ok((select answers->>'back_joint_pain' = 'yes' and edited_by = '00000000-0000-0000-0000-00000000000a' and edited_at is not null
             from health_declarations where user_id = '00000000-0000-0000-0000-0000000000d1'), 'ליאור ערכה, ונרשם מי ומתי');
select t.ok((select (answers->>'declaration_accepted') is distinct from 'false'
             from health_declarations where user_id = '00000000-0000-0000-0000-0000000000d1'), 'עריכה לא משנה את אישור ההצהרה של המתאמנת');
select t.ok(not exists (select 1 from audit_log where action = 'edit_health_declaration' and details::text like '%גב%'), 'תוכן ההצהרה לא נכנס ליומן');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_request_health_refill('00000000-0000-0000-0000-0000000000d1');
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok(not has_health_declaration(), 'אחרי בקשה למלא מחדש, דנה תתבקש לחתום שוב');
select submit_health_declaration(t.health('דנה כהן'), 'דנה כהן', 'v2');
select t.ok(has_health_declaration(), 'אחרי חתימה מחדש ההצהרה בתוקף');
select t.ok((select count(*) from health_declarations) = 2, 'ההצהרה הקודמת נשמרת בהיסטוריה');
reset role;

-- ===== תשלום מקוון (מורנינג) =====
select t.ok(not (select online_payments from settings), 'התשלום המקוון מתחיל כבוי');
select t.ok(length((get_morning_config())->>'webhook_token') >= 32, 'נוצר סוד להודעות ממורנינג');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.fails($q$select get_morning_config()$q$, 'permission denied', 'מתאמנת לא רואה את סוד ההודעות');
select t.fails($q$select complete_online_order(gen_random_uuid(), 'x', 'x', 1)$q$, 'permission denied', 'מתאמנת לא סוגרת הזמנה כשולמה');
select t.fails($q$select admin_create_test_order()$q$, 'admin_only', 'רק מנהלת פותחת הזמנת בדיקה');
select t.fails($q$select admin_set_online_payments(true, 320)$q$, 'admin_only', 'רק מנהלת מפעילה תשלום מקוון');
select (create_order((select id from products where name = 'זום 4'))).id as op \gset
select t.as_user('00000000-0000-0000-0000-00000000000a');
select (admin_create_test_order()).id as ot \gset
select t.ok((select amount_ils = 1 from orders where id = :'ot'), 'הזמנת בדיקה של 1 ₪');
reset role;

select t.ok((select count(*) from net.requests where body->>'event' = 'new_order'
             and body->'order_id' = to_jsonb(:'ot'::text)) = 0, 'הזמנת בדיקה לא שולחת התראה על הזמנה חדשה');
select t.fails(format('select complete_online_order(%L, %L, %L, 999)', :'op', 'doc-1', 'txn-1'), 'amount_mismatch', 'סכום שלא תואם להזמנה נדחה');
select complete_online_order(:'op', 'doc-1', 'txn-1', (select amount_ils from orders where id = :'op'));
select complete_online_order(:'op', 'doc-1', 'txn-1', (select amount_ils from orders where id = :'op'));
select t.ok((select status = 'paid' and provider_ref = 'doc-1' from orders where id = :'op'), 'אחרי אישור ממורנינג ההזמנה שולמה');
select t.ok((select count(*) from entitlements e join orders o on o.entitlement_id = e.id where o.id = :'op') = 1, 'הכרטיסייה נפתחה פעם אחת, גם כשההודעה הגיעה פעמיים');
select t.ok((select method = 'grow' from payments p join orders o on o.payment_id = p.id where o.id = :'op'), 'התשלום נרשם כתשלום מקוון');
select t.ok((select count(*) from net.requests where body->>'event' = 'order_paid') = 1, 'ליאור מקבלת הודעה אחת כשמשלמים');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_online_payments(true, 400);
reset role;
select t.ok((select online_payments and morning_doc_type = 400 from settings), 'ליאור מפעילה תשלום מקוון ובוחרת סוג מסמך');

-- ===== איפוס כרטיסייה =====
select id as rent from entitlements where status = 'active' and entries_left > 0 order by created_at limit 1 \gset
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.fails(format('select admin_reset_entitlement(%L, %L)', :'rent', 'בדיקה'), 'admin_only', 'מתאמנת לא מאפסת כרטיסייה');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_adjust_entitlement(:'rent', 0, null, '  ');
select admin_reset_entitlement(:'rent', 'כרטיסיית בדיקה');
reset role;
select t.ok((select status = 'cancelled' and entries_left = 0 from entitlements where id = :'rent'), 'הכרטיסייה אופסה ובוטלה');
select t.ok((select details->>'reason' = 'כרטיסיית בדיקה' from audit_log where action = 'reset_entitlement' order by created_at desc limit 1), 'האיפוס והסיבה נרשמו ביומן');
select t.ok((select details->'reason' = 'null'::jsonb from audit_log where action = 'adjust_entitlement' and target_id = :'rent' order by created_at desc limit 1), 'סיבה ריקה נשמרת כריקה');
select id as rent2 from entitlements where status = 'active' and entries_left > 0 order by created_at limit 1 \gset
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_reset_entitlement(:'rent2', null);
reset role;
select t.ok((select status = 'cancelled' from entitlements where id = :'rent2'), 'איפוס עובר גם בלי סיבה');

-- ===== מדף ושיעורים: עריכה, סדנה עם כרטיס =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.fails($q$select admin_save_product(null, '{"name":"x","kind":"single","price_ils":1,"validity_days":1}')$q$, 'admin_only', 'מתאמנת לא עורכת מוצרים');
select t.fails($q$select admin_set_announcement('שלום', null)$q$, 'admin_only', 'מתאמנת לא כותבת הודעה מיוחדת');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select (admin_save_session(null, jsonb_build_object('title', 'סדנת נשימה', 'kind', 'workshop',
  'starts_at', (now() + interval '10 days')::text, 'duration_min', 120, 'min_participants', 2, 'max_participants', 10,
  'zoom_url', 'https://zoom.us/j/1'))).id as ws \gset
select (admin_save_product(null, jsonb_build_object('name', 'כרטיס לסדנת נשימה', 'kind', 'single', 'price_ils', 120,
  'entries', 1, 'validity_days', 1, 'session_id', :'ws', 'description', 'סדנה של שעתיים'))).id as wp \gset
select t.ok(admin_get_zoom_url(:'ws') = 'https://zoom.us/j/1', 'קישור הזום של הסדנה נשמר');
select t.fails($q$select admin_save_product(null, '{"name":"x","kind":"single","price_ils":-5,"validity_days":1}')$q$, 'invalid_input', 'מחיר שלילי נדחה');
select admin_set_announcement('  הסטודיו סגור בחנוכה  ', current_date + 7);
reset role;
select t.ok((select announcement = 'הסטודיו סגור בחנוכה' from settings), 'ההודעה המיוחדת נשמרה');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok(exists (select 1 from shop_products() where id = :'wp' and session_id = :'ws'), 'הכרטיס לסדנה מופיע במדף');
select t.fails(format('select book_class(%L)', :'ws'), 'workshop_ticket_required', 'בלי כרטיס אי אפשר להירשם לסדנה, גם עם כרטיסייה');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select (admin_record_payment('00000000-0000-0000-0000-0000000000d1', :'wp', 'cash', 120)).id as wt \gset
reset role;
select t.ok((select session_id = :'ws' and valid_until >= (now() + interval '10 days')::date from entitlements where id = :'wt'),
  'הכרטיס קשור לסדנה ותקף עד יום הסדנה');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select book_class(:'ws');
reset role;
select t.ok((select entitlement_id = :'wt' from bookings where session_id = :'ws' and user_id = '00000000-0000-0000-0000-0000000000d1'),
  'ההרשמה לסדנה ירדה מהכרטיס של הסדנה');
select t.ok((select (pick_entitlement('00000000-0000-0000-0000-0000000000d1', 'studio', current_date + 10)).session_id is null),
  'כרטיס לסדנה לא משמש לשיעור רגיל');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.fails(format('select admin_delete_session(%L)', :'ws'), 'session_in_use', 'סדנה שנמכרו לה כרטיסים לא נמחקת');
select t.fails(format('select admin_delete_product(%L)', :'wp'), 'product_in_use', 'מוצר שנמכר לא נמחק, רק יורד מהמדף');
select admin_save_product(:'wp', jsonb_build_object('name', 'כרטיס לסדנת נשימה', 'kind', 'single', 'price_ils', 130,
  'entries', 1, 'validity_days', 1, 'session_id', :'ws', 'active', false));
reset role;
select t.ok((select price_ils = 130 and not active from products where id = :'wp'), 'ליאור משנה מחיר ומורידה מוצר מהמדף');

-- שיעור קבוע: שינוי שעה בונה מחדש את המופעים העתידיים, בלי כפילויות
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select (admin_save_template(null, jsonb_build_object('title', 'ערב רך', 'weekday', extract(dow from current_date + 3)::int,
  'start_time', '19:00', 'duration_min', 60, 'min_participants', 2, 'max_participants', 8)))->>'id' as tp \gset
select admin_save_template(:'tp', jsonb_build_object('title', 'ערב רך', 'weekday', extract(dow from current_date + 3)::int,
  'start_time', '20:15', 'duration_min', 60, 'min_participants', 2, 'max_participants', 8));
reset role;
select t.ok((select count(*) from class_sessions where template_id = :'tp') between 4 and 6, 'נפתחו מופעים לחודש הקרוב');
select t.ok(not exists (select 1 from class_sessions where template_id = :'tp'
  and (starts_at at time zone 'Asia/Jerusalem')::time <> '20:15'), 'כל המופעים עברו לשעה החדשה');
select t.ok(not exists (select template_day from class_sessions where template_id = :'tp' group by 1 having count(*) > 1), 'אין שני מופעים באותו יום');

-- ===== התראות למתאמנות: שינוי מועד וביטול ידני =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_save_session(:'ws', jsonb_build_object('title', 'סדנת נשימה', 'kind', 'workshop',
  'starts_at', (now() + interval '11 days')::text, 'duration_min', 120, 'min_participants', 2, 'max_participants', 10));
select admin_cancel_session(:'ws', 'הסטודיו סגור');
select t.fails($q$select admin_set_notify_prefs('{"signup": "yes"}')$q$, 'invalid_input', 'הגדרת התראות לא תקינה נדחית');
select admin_set_notify_prefs('{"paid": false}');
reset role;
select t.ok((select count(*) from net.requests where body->>'event' = 'class_moved' and body->>'session_id' = :'ws'
  and body->'user_ids' ? '00000000-0000-0000-0000-0000000000d1') = 1, 'שינוי מועד שולח הודעה לנרשמת');
select t.ok((select count(*) from net.requests where body->>'event' = 'class_cancelled_admin' and body->>'session_id' = :'ws'
  and body->'user_ids' ? '00000000-0000-0000-0000-0000000000d1') = 1, 'ביטול ידני שולח הודעה לנרשמת');
select t.ok((select notify_prefs = '{"paid": false}' from settings), 'ליאור בוחרת אילו התראות יוצאות');

-- ===== הרשמה אוטומטית מרשימת ההמתנה שולחת התראה =====
insert into class_sessions (id, title, starts_at, duration_min, min_participants, max_participants, cancel_deadline)
values ('00000000-0000-0000-0000-0000000005a1', 'בדיקת אוטומטי', now() + interval '3 days', 60, 0, 1, now() + interval '2 days');
insert into bookings (session_id, user_id, mode, status) values ('00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-00000000000a', 'studio', 'booked');
insert into entitlements (user_id, title, mode, entries_total, entries_left, valid_from, valid_until)
values ('00000000-0000-0000-0000-0000000000a2', 'בדיקה', 'studio', 2, 2, current_date, current_date + 30);
insert into bookings (id, session_id, user_id, mode, status, auto_enroll)
values ('00000000-0000-0000-0000-0000000005b1', '00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000000a2', 'studio', 'waitlist', true);
update bookings set status = 'cancelled' where session_id = '00000000-0000-0000-0000-0000000005a1' and user_id = '00000000-0000-0000-0000-00000000000a';
select promote_waitlist('00000000-0000-0000-0000-0000000005a1');
select t.ok((select status = 'booked' from bookings where id = '00000000-0000-0000-0000-0000000005b1'), 'מי שנרשמה אוטומטית נכנסה לשיעור');
select t.ok((select count(*) from net.requests where body->>'event' = 'waitlist_auto_booked'
  and body->>'booking_id' = '00000000-0000-0000-0000-0000000005b1') = 1, 'ונשלחה לה התראה שהיא בפנים');

-- ===== סדנה של יומיים: 8 לכל יום, שלושה כרטיסים, הרשמה אוטומטית בקנייה =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_save_workshop(null, jsonb_build_object('title', 'סדנת סוף שבוע', 'description', 'יומיים של תרגול',
  'capacity', 1, 'price_day', 300, 'price_both', 550, 'days', jsonb_build_array(
    jsonb_build_object('starts_at', (now() + interval '12 days')::text, 'duration_min', 180),
    jsonb_build_object('starts_at', (now() + interval '13 days')::text, 'duration_min', 180)))) as wk \gset
reset role;
select t.ok((select count(*) = 2 from class_sessions where workshop_id = :'wk' and kind = 'workshop' and max_participants = 1), 'נוצרו שני ימי סדנה');
select t.ok((select count(*) = 3 from products where workshop_id = :'wk' and active), 'נוצרו שלושה כרטיסים');
select id as wboth from products where workshop_id = :'wk' and session_id is null \gset
select p.id as wday2 from products p join class_sessions s on s.id = p.session_id
  where p.workshop_id = :'wk' order by s.starts_at desc limit 1 \gset
set role authenticated;
select t.fails($q$select admin_save_product('$q$ || :'wboth' || $q$', '{"name":"שינוי","kind":"punch","price_ils":1,"validity_days":1}')$q$,
  'product_unavailable', 'כרטיס של סדנה לא נערך מהחנות');
select admin_record_payment('00000000-0000-0000-0000-0000000000d1', :'wboth', 'cash', 550);
reset role;
select t.ok((select count(*) = 2 from bookings b join class_sessions s on s.id = b.session_id
  where s.workshop_id = :'wk' and b.user_id = '00000000-0000-0000-0000-0000000000d1' and b.status = 'booked'), 'כרטיס לשני הימים רושם לשניהם');
select t.ok((select entries_left = 0 from entitlements where product_id = :'wboth'), 'שתי הכניסות נוצלו');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.ok((select sold_out from shop_products() where id = :'wday2'), 'כרטיס ליום מלא מסומן שאזל');
select t.fails($q$select create_order('$q$ || :'wday2' || $q$')$q$, 'workshop_full', 'אי אפשר להזמין כרטיס ליום מלא');
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.fails($q$select cancel_booking((select b.id from bookings b join class_sessions s on s.id = b.session_id
  where s.workshop_id = '$q$ || :'wk' || $q$' limit 1))$q$, 'workshop_cancel_via_lior', 'ביטול סדנה נעשה בפעולה הייעודית, עם הצגת תנאי ההחזר');
select t.as_user('00000000-0000-0000-0000-00000000000a');
reset role;

-- ===== ביטול השתתפות בסדנה: התלמיד מבטל בעצמו =====
select b.id as wb1 from bookings b join class_sessions s on s.id = b.session_id
  where s.workshop_id = :'wk' and b.user_id = '00000000-0000-0000-0000-0000000000d1' order by s.starts_at limit 1 \gset
select b.id as wb2 from bookings b join class_sessions s on s.id = b.session_id
  where s.workshop_id = :'wk' and b.user_id = '00000000-0000-0000-0000-0000000000d1' order by s.starts_at desc limit 1 \gset
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.fails($q$select cancel_workshop_booking('$q$ || :'wb1' || $q$')$q$, 'not_allowed', 'אי אפשר לבטל בשם מישהו אחר');
select t.fails($q$select * from workshop_cancel_quote('$q$ || :'wb1' || $q$')$q$, 'not_allowed', 'ואי אפשר לראות את התנאים של מישהו אחר');
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select refund_due and paid = 550 and refund = 261 and ticket_days = 2 from workshop_cancel_quote(:'wb1')),
            'יותר מ-7 ימים לפני: מוצג שמגיע החזר, וכמה (חצי מכרטיס יומיים, בניכוי 5%)');
select t.ok(cancel_workshop_booking(:'wb1'), 'הביטול מיידי, ומחזיר שמגיע החזר');
select t.fails($q$select admin_mark_refunded('$q$ || :'wb1' || $q$')$q$, 'admin', 'רק ליאור מסמנת שההחזר בוצע');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select count(*) = 1 and min(refund) = 261 from admin_pending_refunds()), 'ההחזר מופיע אצל ליאור לביצוע');
select admin_mark_refunded(:'wb1');
select t.ok((select count(*) = 0 from admin_pending_refunds()), 'אחרי הסימון ההחזר יורד מהרשימה');
reset role;
select t.ok((select status = 'cancelled' and cancel_refund and refund_done_at is not null from bookings where id = :'wb1'), 'הביטול וההחזר נרשמו');
select t.ok((select entries_left = 0 from entitlements where product_id = :'wboth'), 'הכניסה לא חוזרת לכרטיס הסדנה');
select t.ok((select count(*) = 1 from net.requests where body->>'event' = 'workshop_cancelled'), 'ליאור מקבלת התראה על הביטול');
select t.ok((select count(*) = 1 from net.requests where body->>'event' = 'workshop_refunded'), 'והתלמיד מקבל הודעה שההחזר בוצע');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
-- הורדת היום השני: יש בו נרשמת, ולכן לא נמחק
select t.fails($q$select admin_save_workshop('$q$ || :'wk' || $q$', jsonb_build_object('title', 'סדנת סוף שבוע', 'capacity', 1,
  'price_day', 300, 'days', jsonb_build_array(jsonb_build_object('id', (select id from class_sessions where workshop_id = '$q$ || :'wk' || $q$' order by starts_at limit 1),
  'starts_at', (now() + interval '12 days')::text, 'duration_min', 180))))$q$, 'session_in_use', 'יום עם נרשמים לא נמחק');
select t.fails($q$select admin_delete_workshop('$q$ || :'wk' || $q$')$q$, 'session_in_use', 'סדנה שנמכרה לא נמחקת');
select admin_save_workshop(null, jsonb_build_object('title', 'סדנה קצרה', 'capacity', 8, 'price_day', 200,
  'days', jsonb_build_array(jsonb_build_object('starts_at', (now() + interval '20 days')::text, 'duration_min', 120)))) as wk2 \gset
select t.ok((select jsonb_array_length(admin_get_workshop((select id from class_sessions where workshop_id = :'wk2'))->'days') = 1), 'עורך הסדנה מחזיר את הימים');
select admin_delete_workshop(:'wk2');
reset role;
select t.ok(not exists (select 1 from workshops where id = :'wk2'), 'סדנה שלא נמכרה נמחקת');

-- ביטול בתוך 7 הימים שלפני הסדנה: מבוטל מיד, ללא החזר
update class_sessions set starts_at = starts_at - interval '10 days' where workshop_id = :'wk';
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select not refund_due from workshop_cancel_quote(:'wb2')), 'פחות משבוע לפני: מוצג שאין החזר');
select t.ok(not cancel_workshop_booking(:'wb2'), 'הביטול מתבצע בכל זאת, ללא החזר');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select count(*) = 0 from admin_pending_refunds()), 'ביטול ללא החזר לא נכנס לרשימת ההחזרים');
reset role;
select t.ok((select status = 'cancelled' and not cancel_refund from bookings where id = :'wb2'), 'ביטול ללא החזר נרשם');

-- ===== סדנה ישנה (מפגש מסוג סדנה בלי רשומת סדנה) =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select (admin_save_session(null, jsonb_build_object('title', 'סדנה ישנה', 'kind', 'workshop',
  'starts_at', (now() + interval '15 days')::text, 'duration_min', 150, 'min_participants', 3, 'max_participants', 8,
  'zoom_enabled', false))).id as legacy \gset
reset role;
update class_sessions set workshop_id = null where id = :'legacy';
select t.ok(session_needs_ticket(:'legacy'), 'סדנה ישנה דורשת כרטיס ייעודי (לא כרטיסייה רגילה)');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select (w->>'legacy')::boolean and w->>'id' is null and w->'days'->0->>'id' = :'legacy'
             from admin_get_workshop(:'legacy') w), 'עורך הסדנאות פותח סדנה ישנה כטיוטה');
select admin_save_workshop(null, jsonb_build_object('title', 'סדנה ישנה', 'capacity', 8, 'price_day', 250,
  'days', jsonb_build_array(jsonb_build_object('id', :'legacy', 'starts_at', (now() + interval '15 days')::text, 'duration_min', 150)))) as wkl \gset
reset role;
select t.ok((select workshop_id = :'wkl' from class_sessions where id = :'legacy'), 'בשמירה הסדנה הישנה מצורפת לסדנה חדשה');
select t.ok((select count(*) = 1 from products where workshop_id = :'wkl' and session_id = :'legacy' and price_ils = 250 and active),
            'והכרטיס שלה מופיע בחנות');
select t.ok((select count(*) = 1 from class_sessions where title = 'סדנה ישנה'), 'בלי ליצור מפגש כפול');

-- ===== הדגשת סדנאות: באנר, חנות, הודעה =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok((select (days->0->>'places_left')::int = 8 and mine = 0 and price_day = 250 from open_workshops() where id = :'wkl'),
            'הסדנה מופיעה בבאנר עם מקומות פנויים ומחיר');
select t.ok((select count(*) = 1 from shop_products() where workshop_id = :'wkl'), 'בחנות הכרטיס משויך לסדנה');
select t.fails($q$select admin_announce_workshop('$q$ || :'wkl' || $q$')$q$, 'admin', 'רק ליאור שולחת הודעה על סדנה');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok(admin_announce_workshop(:'wkl'), 'ההודעה על הסדנה נשלחת');
select t.ok(not admin_announce_workshop(:'wkl'), 'ופעם אחת בלבד');
reset role;
select t.ok((select count(*) = 1 from net.requests where body->>'event' = 'workshop_published'), 'יצאה בקשת התראה אחת לכל התלמידים');

-- ===== תיקוני אבטחה (0031) =====
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.fails($q$insert into health_declarations (user_id, answers, signature_name) values (auth.uid(), '{}', 'xx')$q$, 'permission denied', 'מתאמנת לא כותבת הצהרה ישירות לטבלה');
select t.fails($q$select submit_health_declaration('{}', 'דנה כהן', 'v2')$q$, 'invalid_input', 'הצהרה ריקה נדחית בשרת');
select t.fails($q$select submit_health_declaration(t.health('דנה כהן') - 'surgery', 'דנה כהן', 'v2')$q$, 'invalid_input', 'שאלה בלי תשובה נדחית בשרת');
select t.fails($q$select submit_health_declaration(t.health('דנה כהן') || '{"declaration_accepted": false}', 'דנה כהן', 'v2')$q$, 'invalid_input', 'בלי אישור ההצהרה נדחה בשרת');
select t.fails($q$select submit_health_declaration(t.health('דנה כהן') || '{"practiced_before": "yes"}', 'דנה כהן', 'v2')$q$, 'invalid_input', 'תרגול קודם בלי פירוט נדחה');
select t.fails($q$select submit_health_declaration(t.health('דנה כהן'), 'דנה כהן', 'v1')$q$, 'invalid_input', 'טופס בגרסה ישנה נדחה');
select t.ok((select count(*) from sessions_below_minimum(9999)) = 0, 'מתאמנת לא מקבלת רשימת שיעורים מתחת למינימום');
select t.fails($q$update profiles set phone = 'abc<script>' where id = auth.uid()$q$, 'profiles_phone_fmt', 'טלפון לא תקין נדחה');
select t.fails($q$update profiles set full_name = repeat('א', 81) where id = auth.uid()$q$, 'profiles_name_len', 'שם ארוך מדי נדחה');
reset role;

insert into class_sessions (title, kind, starts_at, duration_min, min_participants, max_participants, cancel_deadline)
values ('פרטי-0022', 'private', now() + interval '5 days', 60, 1, 1, now()),
       ('מילוי-0022', 'regular', now() + interval '6 days', 60, 1, 8, now());
insert into products (name, kind, mode, price_ils, entries, validity_days) values ('מוצר-0022', 'punch', 'studio', 100, 5, 60);

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok(not exists (select 1 from class_sessions where title = 'פרטי-0022'), 'מתאמנת לא רואה שיעור פרטי');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok(exists (select 1 from class_sessions where title = 'פרטי-0022'), 'המנהלת רואה שיעור פרטי');
select t.ok((select count(*) from sessions_below_minimum(9999)) >= 0, 'המנהלת עדיין יכולה לקרוא שיעורים מתחת למינימום');
select admin_record_payment('00000000-0000-0000-0000-0000000000d1', (select id from products where name = 'מוצר-0022'), 'cash', 100);
select admin_request_health_refill('00000000-0000-0000-0000-0000000000d1');
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.fails($q$select book_class(t.sid('מילוי-0022'))$q$, 'health_declaration_required',
               'אחרי בקשה למילוי מחדש, השרת לא מאפשר הרשמה לפני חתימה');
select submit_health_declaration(t.health('דנה כהן'), 'דנה כהן', 'v2');
select t.ok((select signed_at <= now() from health_declarations where user_id = auth.uid() order by signed_at desc limit 1), 'תאריך החתימה נקבע בשרת');
select t.ok((select status from book_class(t.sid('מילוי-0022'))) = 'booked', 'אחרי חתימה מחדש ההרשמה עובדת');
reset role;

-- תשלום כפול על אותה הזמנה
insert into orders (id, user_id, product_id, title, amount_ils)
values ('00000000-0000-0000-0000-000000022a01', '00000000-0000-0000-0000-0000000000d1', (select id from products where name = 'מוצר-0022'), 'מוצר-0022', 100);
select t.ok((select status from complete_online_order('00000000-0000-0000-0000-000000022a01', 'DOC-0022-1', 'TX-1', 100)) = 'paid', 'תשלום ראשון סוגר את ההזמנה');
select complete_online_order('00000000-0000-0000-0000-000000022a01', 'DOC-0022-1', 'TX-1', 100);
select t.ok(not exists (select 1 from audit_log where action = 'duplicate_payment'), 'הודעה כפולה על אותו מסמך לא נחשבת תשלום כפול');
select complete_online_order('00000000-0000-0000-0000-000000022a01', 'DOC-0022-2', 'TX-2', 100);
select complete_online_order('00000000-0000-0000-0000-000000022a01', 'DOC-0022-2', 'TX-2', 100);
select t.ok((select count(*) from audit_log where action = 'duplicate_payment') = 1, 'תשלום שני במסמך אחר נרשם פעם אחת');
select t.ok((select count(*) from net.requests where body->>'event' = 'duplicate_payment') = 1, 'וליאור מקבלת התראה על תשלום כפול');
select t.ok((select count(*) from entitlements where product_id = (select id from products where name = 'מוצר-0022')) = 2, 'תשלום כפול לא פותח כרטיסייה נוספת');

insert into orders (id, user_id, product_id, title, amount_ils)
values ('00000000-0000-0000-0000-000000022a02', '00000000-0000-0000-0000-0000000000a2', (select id from products where name = 'מוצר-0022'), 'מוצר-0022', 100);
select t.fails($q$select complete_online_order('00000000-0000-0000-0000-000000022a02', 'DOC-0022-1', 'TX-3', 100)$q$, 'doc_already_used', 'מסמך של הזמנה אחת לא סוגר הזמנה אחרת');

-- התשלום עבר, אבל אי אפשר לפתוח כרטיסייה (שיעור ניסיון שכבר נוצל)
insert into orders (id, user_id, product_id, title, amount_ils)
values ('00000000-0000-0000-0000-000000022a03', '00000000-0000-0000-0000-0000000000d1', (select id from products where name = 'ניסיון'), 'ניסיון', 60);
select t.ok((select status = 'paid' and needs_attention like '%product_once_per_user%' and entitlement_id is null
             from complete_online_order('00000000-0000-0000-0000-000000022a03', 'DOC-0022-3', 'TX-4', 60)),
            'תשלום שעבר בלי כרטיסייה נרשם כדורש טיפול, בלי שגיאה למורנינג');
select t.ok(exists (select 1 from payments where grow_asmachta = 'DOC-0022-3'), 'והתשלום עצמו נרשם');
select t.ok((select count(*) from net.requests where body->>'event' = 'order_needs_attention') = 1, 'וליאור מקבלת התראה');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.fails('select * from admin_payment_issues()', 'admin_only', 'מתאמנת לא רואה תקלות תשלום');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select count(*) from admin_payment_issues()) = 2, 'ליאור רואה את שתי התקלות');
select admin_resolve_payment_issue('00000000-0000-0000-0000-000000022a03', 'no_entitlement');
select admin_resolve_payment_issue('00000000-0000-0000-0000-000000022a01', 'duplicate_payment', 'DOC-0022-2');
select t.ok((select count(*) from admin_payment_issues()) = 0, 'אחרי טיפול התקלות יורדות מהרשימה');
reset role;

-- הזמנה ממתינה אחת לכל מוצר (למיכל כבר יש הזמנה ממתינה ל"מוצר-0022" מהבדיקה הקודמת)
select t.fails($q$insert into orders (user_id, product_id, title, amount_ils) values ('00000000-0000-0000-0000-0000000000a2', (select id from products where name = 'מוצר-0022'), 'ב', 100)$q$,
               'orders_one_pending', 'אין שתי הזמנות ממתינות לאותו מוצר');

-- תשלום מאוחר על הזמנה שבוטלה, כשבינתיים נפתחה הזמנה ממתינה חדשה לאותו מוצר (022a02)
insert into orders (id, user_id, product_id, title, amount_ils, status, cancelled_at)
values ('00000000-0000-0000-0000-000000022a04', '00000000-0000-0000-0000-0000000000a2', (select id from products where name = 'מוצר-0022'), 'מוצר-0022', 100,
        'cancelled', now() - interval '1 hour');
select t.ok((select status = 'paid' and entitlement_id is not null
             from complete_online_order('00000000-0000-0000-0000-000000022a04', 'DOC-0022-4', 'TX-5', 100)),
            'תשלום מאוחר על הזמנה מבוטלת נרשם ופותח כרטיסייה גם כשיש הזמנה ממתינה חדשה');
select t.ok((select status = 'cancelled' from orders where id = '00000000-0000-0000-0000-000000022a02'),
            'וההזמנה הממתינה החדשה לאותו מוצר מתבטלת');

-- סיסמה זמנית: הדגל יורד רק כשהסיסמה באמת מוחלפת
reset role;
update profiles set must_change_password = true where id = '00000000-0000-0000-0000-0000000000a2';
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select mark_password_changed();
reset role;
select t.ok((select must_change_password from profiles where id = '00000000-0000-0000-0000-0000000000a2'), 'קריאה ל-mark_password_changed לבד לא מורידה את חובת ההחלפה');
update auth.users set encrypted_password = 'hash-new' where id = '00000000-0000-0000-0000-0000000000a2';
select t.ok(not (select must_change_password from profiles where id = '00000000-0000-0000-0000-0000000000a2'), 'החלפת סיסמה אמיתית מורידה את חובת ההחלפה');

-- שיעורים: מתאמנת רואה בקריאה ישירה רק שיעורים שהיא רשומה אליהם
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.ok(not exists (select 1 from class_sessions s where not exists (select 1 from bookings b where b.session_id = s.id and b.user_id = auth.uid())),
            'קריאה ישירה מחזירה רק שיעורים עם הרשמה שלה');
select t.ok((select count(*) from get_schedule_v2(now(), now() + interval '30 days')) > 0, 'לוח השיעורים עדיין מוצג');
reset role;


-- ===== שלב 2: עמידות (0023) =====
select t.ok(pg_get_functiondef('accept_offer'::regproc) ~ 'perform 1 from class_sessions where id = v_b.session_id for update.*select \* into v_b from bookings where id = p_booking for update',
            'אישור הצעה נועל קודם את השיעור ואחר כך את ההרשמה');
select t.ok(pg_get_functiondef('cancel_booking'::regproc) like '%perform 1 from class_sessions where id = v_b.session_id for update%', 'גם ביטול');
select t.ok(pg_get_functiondef('decline_offer'::regproc) like '%perform 1 from class_sessions where id = v_b.session_id for update%', 'וגם ויתור');

insert into class_sessions (title, kind, starts_at, duration_min, min_participants, max_participants, cancel_deadline)
values ('חסימה-0023', 'regular', now() + interval '8 days', 60, 1, 1, now()),
       ('סדנה-0023', 'workshop', now() + interval '9 days', 120, 5, 8, now() + interval '8 days');

set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_record_payment('00000000-0000-0000-0000-0000000000a2', (select id from products where name = 'מוצר-0022'), 'cash', 100);
select t.fails($q$select admin_record_payment('00000000-0000-0000-0000-0000000000a2', (select id from products where name = 'מוצר-0022'), 'cash', 100)$q$,
               'duplicate_payment_recent', 'אותו תשלום פעמיים בתוך דקה נדחה');
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.ok((select status from book_class(t.sid('חסימה-0023'))) = 'booked', 'מיכל נרשמה');
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select book_class(t.sid('חסימה-0023'), 'studio', true);
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_member_status('00000000-0000-0000-0000-0000000000a2', 'blocked');
reset role;
select t.ok((select status from bookings where session_id = t.sid('חסימה-0023') and user_id = '00000000-0000-0000-0000-0000000000a2') = 'cancelled', 'חסימה מבטלת הרשמות עתידיות');
select t.ok((select status from bookings where session_id = t.sid('חסימה-0023') and user_id = '00000000-0000-0000-0000-0000000000d1' and status in ('booked','waitlist')) = 'booked',
            'והמקום עובר מיד לבא בתור');
update profiles set status = 'active' where id = '00000000-0000-0000-0000-0000000000a2';

-- כללי הקיום לא דורסים מינימום של סדנה
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_class_rules(false, 2, '20:00', 3);
reset role;
select t.ok((select min_participants from class_sessions where id = t.sid('סדנה-0023')) = 5, 'מינימום של סדנה נשמר');
select t.ok((select min_participants from class_sessions where id = t.sid('חסימה-0023')) = 1, 'שיעור רגיל: המינימום לא עולה מעל המקסימום');

-- ייבוא כפול
set role authenticated;
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((admin_import_balances('[{"full_name":"כפול כפולי","phone":"0529999999","entries_left":3,"valid_until":"2027-06-01"}]'::jsonb) ->> 'inserted')::int = 1, 'ייבוא ראשון נכנס');
select t.ok((admin_import_balances('[{"full_name":"כפול כפולי","phone":"052-999-9999","entries_left":3,"valid_until":"2027-06-01"}]'::jsonb) ->> 'skipped')::int = 1, 'אותה שורה שוב מדולגת');
reset role;
select t.ok((select count(*) from imported_balances where full_name = 'כפול כפולי') = 1, 'אין יתרה כפולה');

-- בקשה למילוי מחדש חוסמת גם אישור הצעה
insert into class_sessions (title, kind, starts_at, duration_min, min_participants, max_participants, cancel_deadline)
values ('הצעה-0023', 'regular', now() + interval '10 days', 60, 1, 1, now());
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select book_class(t.sid('הצעה-0023'));
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select book_class(t.sid('הצעה-0023'));
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select cancel_booking((select id from bookings where session_id = t.sid('הצעה-0023') and user_id = auth.uid()));
select t.as_user('00000000-0000-0000-0000-00000000000a');
select admin_request_health_refill('00000000-0000-0000-0000-0000000000d1');
select t.as_user('00000000-0000-0000-0000-0000000000d1');
select t.fails($q$select accept_offer((select id from bookings where session_id = t.sid('הצעה-0023') and user_id = auth.uid() and status = 'waitlist'))$q$,
               'health_declaration_required', 'בלי הצהרה בתוקף אי אפשר לאשר הצעה');
select submit_health_declaration(t.health('דנה כהן'), 'דנה כהן', 'v2');
reset role;

\echo 'כל הבדיקות עברו'
