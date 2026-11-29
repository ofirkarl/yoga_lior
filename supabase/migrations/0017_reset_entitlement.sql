-- =====================================================================
-- איפוס כרטיסייה: ליאור סוגרת כרטיסייה של מתאמן (אפס כניסות, מבוטלת).
-- נדרשת סיבה, והיא נשמרת ביומן הפעולות. הרשמות קיימות לא משתנות.
-- =====================================================================
create function admin_reset_entitlement(p_ent uuid, p_reason text) returns entitlements
language plpgsql security definer set search_path = public as $$
declare
  v_e entitlements;
  v_before int;
begin
  perform require_admin();
  if p_reason is null or length(trim(p_reason)) < 2 then
    raise exception 'reason_required';
  end if;
  select entries_left into v_before from entitlements where id = p_ent for update;
  update entitlements
  set entries_left = case when entries_left is null then null else 0 end,
      status = 'cancelled'
  where id = p_ent and status in ('active', 'used_up', 'expired')
  returning * into v_e;
  if not found then
    raise exception 'entitlement_not_found';
  end if;
  perform log_action('reset_entitlement', p_ent, jsonb_build_object('entries_before', v_before, 'reason', p_reason));
  return v_e;
end;
$$;

revoke execute on function admin_reset_entitlement(uuid, text) from public, anon, authenticated;
grant execute on function admin_reset_entitlement(uuid, text) to authenticated;
