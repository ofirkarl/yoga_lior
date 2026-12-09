-- סיבה לתיקון ידני היא רשות (בקשת ליאור, 7.12): לאדמין חופש מלא.
-- הוספה/הורדה של כניסה ואיפוס כרטיסייה עובדים גם בלי סיבה. אם נכתבה סיבה, היא נשמרת ביומן הפעולות.
-- אותן פונקציות כמו ב-0001 וב-0017, בלי הבדיקה reason_required.

create or replace function admin_adjust_entitlement(
  p_ent         uuid,
  p_entries_add int  default 0,
  p_valid_until date default null,
  p_reason      text default null
) returns entitlements
language plpgsql security definer set search_path = public as $$
declare
  v_e entitlements;
begin
  perform require_admin();
  update entitlements
  set entries_left = case when entries_left is null then null else greatest(entries_left + p_entries_add, 0) end,
      valid_until  = coalesce(p_valid_until, valid_until)
  where id = p_ent
  returning * into v_e;
  update entitlements
  set status = case
        when entries_left = 0 then 'used_up'::entitlement_status
        when status = 'used_up' and entries_left > 0 then 'active'::entitlement_status
        else status end
  where id = p_ent
  returning * into v_e;
  perform log_action('adjust_entitlement', p_ent,
                     jsonb_build_object('entries_add', p_entries_add, 'valid_until', p_valid_until, 'reason', nullif(trim(p_reason), '')));
  return v_e;
end;
$$;

create or replace function admin_reset_entitlement(p_ent uuid, p_reason text) returns entitlements
language plpgsql security definer set search_path = public as $$
declare
  v_e entitlements;
  v_before int;
begin
  perform require_admin();
  select entries_left into v_before from entitlements where id = p_ent for update;
  update entitlements
  set entries_left = case when entries_left is null then null else 0 end,
      status = 'cancelled'
  where id = p_ent and status in ('active', 'used_up', 'expired')
  returning * into v_e;
  if not found then
    raise exception 'entitlement_not_found';
  end if;
  perform log_action('reset_entitlement', p_ent, jsonb_build_object('entries_before', v_before, 'reason', nullif(trim(p_reason), '')));
  return v_e;
end;
$$;
