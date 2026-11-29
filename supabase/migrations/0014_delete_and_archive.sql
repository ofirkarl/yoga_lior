-- =====================================================================
-- מחיקת מתאמן וארכיון מתאמנים
--
-- מחיקה (admin_prepare_delete_member, ואחריה פונקציית admin-users):
--   * ההרשמות לשיעורים עתידיים מתבטלות, והמקום עובר לבא בתור.
--   * אין לו תשלומים או הזמנות: החשבון נמחק לגמרי (כולל כרטיסיות,
--     הרשמות והצהרת בריאות).
--   * יש לו תשלומים או הזמנות: הרישום הכספי נשמר בלי שם. השם, הטלפון,
--     האימייל, שם המשתמש, הצהרת הבריאות וההתראות נמחקים, והחשבון ננעל.
--   * אי אפשר למחוק את עצמך או מנהלת אחרת.
--
-- ארכיון (admin_set_archived): סידור בלבד. מי שבארכיון יורד מהרשימה
-- הראשית, אבל לא נחסם. כשהוא נרשם לשיעור, הוא יוצא מהארכיון לבד.
-- =====================================================================

alter table profiles add column archived_at timestamptz;

-- מתאמן לא משנה בעצמו את מצב הארכיון
create or replace function protect_profile_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and not is_admin() then
    new.id                   := old.id;
    new.email                := old.email;
    new.username             := old.username;
    new.role                 := old.role;
    new.status               := old.status;
    new.must_change_password := old.must_change_password;
    new.created_at           := old.created_at;
    new.approved_at          := old.approved_at;
    new.archived_at          := old.archived_at;
  end if;
  return new;
end;
$$;

create function admin_set_archived(p_user uuid, p_archived boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update profiles set archived_at = case when p_archived then coalesce(archived_at, now()) end
  where id = p_user and role = 'trainee';
  if not found then
    raise exception 'member_not_found';
  end if;
  perform log_action(case when p_archived then 'archive_member' else 'unarchive_member' end, p_user, '{}'::jsonb);
end;
$$;

-- מי שחוזר ונרשם לשיעור יוצא מהארכיון
create function bookings_unarchive() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('booked', 'waitlist') then
    update profiles set archived_at = null where id = new.user_id and archived_at is not null;
  end if;
  return new;
end;
$$;
create trigger bookings_unarchive after insert on bookings
  for each row execute function bookings_unarchive();

-- שלב ראשון של מחיקה. מחזיר 'delete' (למחוק את החשבון) או 'anonymized'.
create function admin_prepare_delete_member(p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_p    profiles;
  v_keep boolean;
begin
  perform require_admin();
  if p_user = auth.uid() then
    raise exception 'cannot_delete_self';
  end if;
  select * into v_p from profiles where id = p_user for update;
  if not found then
    raise exception 'member_not_found';
  end if;
  if v_p.role = 'admin' then
    raise exception 'cannot_delete_admin';
  end if;

  update bookings b
  set status = 'cancelled', offered_at = null, offer_expires_at = null, offer_open = false, updated_at = now()
  from class_sessions s
  where b.session_id = s.id and b.user_id = p_user
    and b.status in ('booked', 'waitlist') and s.starts_at > now();
  update orders set status = 'cancelled', cancelled_at = now() where user_id = p_user and status = 'pending';
  delete from imported_balances where claimed_by = p_user;

  v_keep := exists (select 1 from payments where user_id = p_user)
         or exists (select 1 from orders where user_id = p_user);

  if v_keep then
    update profiles
    set full_name = 'מתאמן שנמחק', phone = null, email = null, username = null,
        status = 'blocked', must_change_password = false, archived_at = coalesce(archived_at, now())
    where id = p_user;
    delete from health_declarations where user_id = p_user;
    delete from push_subscriptions where user_id = p_user;
    update entitlements set status = 'cancelled' where user_id = p_user and status = 'active';
  end if;

  perform log_action('delete_member', p_user,
                     jsonb_build_object('mode', case when v_keep then 'anonymized' else 'deleted' end));
  return case when v_keep then 'anonymized' else 'delete' end;
end;
$$;

revoke execute on function admin_set_archived(uuid, boolean), admin_prepare_delete_member(uuid), bookings_unarchive()
  from public, anon, authenticated;
grant execute on function admin_set_archived(uuid, boolean), admin_prepare_delete_member(uuid) to authenticated;
