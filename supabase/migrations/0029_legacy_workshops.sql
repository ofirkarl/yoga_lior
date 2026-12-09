-- =====================================================================
-- סדנאות שנוצרו לפני מערכת הסדנאות (0026) כמפגש רגיל מסוג "סדנה" (8.12).
-- לסדנה כזו אין רשומת סדנה ואין כרטיס בחנות, ולכן תלמידים לא יכלו לקנות אותה,
-- ובמקביל היה אפשר להירשם אליה בכרטיסייה רגילה.
--   1. כל מפגש מסוג סדנה דורש כרטיס ייעודי, גם אם נוצר בדרך הישנה.
--   2. עורך הסדנאות פותח מפגש כזה כטיוטה (מחיר ריק), ובשמירה הוא הופך לסדנה רגילה עם כרטיסים בחנות.
-- =====================================================================

create or replace function session_needs_ticket(p_session uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from products where session_id = p_session)
      or exists (select 1 from class_sessions where id = p_session and (workshop_id is not null or kind = 'workshop'));
$$;

-- מפגש ישן (סדנה בלי רשומת סדנה) מוחזר כטיוטה: id ריק ומחיר ריק, ליאור משלימה ושומרת
create or replace function admin_get_workshop(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_w workshops;
  v_s class_sessions;
begin
  perform require_admin();
  select w.* into v_w from workshops w join class_sessions s on s.workshop_id = w.id where s.id = p_session;
  if not found then
    select * into v_s from class_sessions where id = p_session and kind = 'workshop' and workshop_id is null;
    if not found then return null; end if;
    return jsonb_build_object(
      'id', null, 'title', v_s.title, 'description', null, 'capacity', v_s.max_participants,
      'price_day', null, 'price_both', null, 'sold', 0, 'legacy', true,
      'days', jsonb_build_array(jsonb_build_object('id', v_s.id, 'starts_at', v_s.starts_at,
        'duration_min', v_s.duration_min, 'status', v_s.status, 'booked', studio_taken(v_s.id))));
  end if;
  return to_jsonb(v_w) || jsonb_build_object(
    'days', (select jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'duration_min', s.duration_min,
                                                  'status', s.status, 'booked', studio_taken(s.id))
                              order by s.starts_at)
             from class_sessions s where s.workshop_id = v_w.id),
    'sold', (select count(*) from entitlements e join products p on p.id = e.product_id where p.workshop_id = v_w.id));
end;
$$;

-- שמירת סדנה מקבלת גם מפגש ישן כיום של הסדנה, ומצרפת אותו אליה
do $$
declare
  v_def text;
  v_new text;
begin
  select pg_get_functiondef('admin_save_workshop'::regproc) into v_def;
  v_new := replace(v_def,
    'not exists (select 1 from class_sessions where id = v_old and workshop_id = v_w.id)',
    'not exists (select 1 from class_sessions where id = v_old
                    and (workshop_id = v_w.id or (kind = ''workshop'' and workshop_id is null)))');
  if v_new = v_def then raise exception 'patch for admin_save_workshop did not match'; end if;
  execute v_new;
end $$;
