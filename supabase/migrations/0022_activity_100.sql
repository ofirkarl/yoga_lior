-- פעילות אחרונה בחדר הבקרה: 100 אחרונות במקום 25. האפליקציה מציגה 10 ומוסיפה 10 בכל לחיצה על "עוד".
-- אותה פונקציה בדיוק כמו ב-0003, רק המספר השתנה. ההרשאות נשמרות ב-create or replace.

create or replace function admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tz          text := (select timezone from settings);
  v_today       date := (now() at time zone v_tz)::date;
  v_month_start timestamptz := date_trunc('month', now() at time zone v_tz) at time zone v_tz;
  v_result      jsonb;
begin
  perform require_admin();

  select jsonb_build_object(
    'generated_at', now(),

    'kpis', jsonb_build_object(
      'active_members',   (select count(*) from profiles where status = 'active' and role = 'trainee'),
      'pending_members',  (select count(*) from profiles where status = 'pending'),
      'active_cards',     (select count(*) from entitlements where status = 'active' and valid_until >= v_today),
      'revenue_month',    coalesce((select sum(amount_ils) from payments where created_at >= v_month_start), 0),
      'visits_month',     (select count(*) from bookings b join class_sessions s on s.id = b.session_id
                           where s.starts_at >= v_month_start and s.starts_at < now()
                             and b.status in ('booked', 'attended')),
      'classes_week',     (select count(*) from class_sessions
                           where status = 'scheduled' and starts_at between now() and now() + interval '7 days')
    ),

    -- הכנסות לפי חודש, חצי שנה אחורה (כולל חודשים בלי הכנסה)
    'revenue_months', (
      select coalesce(jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'total', coalesce(t.total, 0)) order by m), '[]')
      from generate_series(date_trunc('month', v_today::timestamp) - interval '5 months',
                           date_trunc('month', v_today::timestamp), interval '1 month') m
      left join (
        select date_trunc('month', created_at at time zone v_tz) mm, sum(amount_ils) total
        from payments group by 1
      ) t on t.mm = m
    ),

    'revenue_by_method', (
      select coalesce(jsonb_agg(jsonb_build_object('method', method, 'total', total) order by total desc), '[]')
      from (select method, sum(amount_ils) total from payments where created_at >= v_month_start group by method) x
    ),

    -- השבוע הקרוב: תפוסה מול מינימום ומקסימום
    'upcoming', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'session_id', s.id, 'title', s.title, 'starts_at', s.starts_at, 'status', s.status,
        'cancel_deadline', s.cancel_deadline,
        'min', s.min_participants, 'max', s.max_participants,
        'studio', (select count(*) from bookings b where b.session_id = s.id and b.mode = 'studio' and b.status in ('booked', 'attended')),
        'zoom',   (select count(*) from bookings b where b.session_id = s.id and b.mode = 'zoom'   and b.status in ('booked', 'attended')),
        'waitlist', (select count(*) from bookings b where b.session_id = s.id and b.status = 'waitlist')
      ) order by s.starts_at), '[]')
      from class_sessions s
      where s.starts_at between now() and now() + interval '7 days' and s.kind <> 'private'
    ),

    -- מתעניינים: ממתינות לאישור
    'pending', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'full_name', p.full_name, 'email', p.email, 'phone', p.phone, 'created_at', p.created_at,
        'has_health', exists (select 1 from health_declarations h where h.user_id = p.id)
      ) order by p.created_at desc), '[]')
      from profiles p where p.status = 'pending'
    ),

    -- כרטיסיות שעומדות להיגמר (כניסה אחרונה או שבוע תוקף)
    'expiring', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'entitlement_id', e.id, 'user_id', e.user_id, 'full_name', p.full_name, 'phone', p.phone,
        'title', e.title, 'entries_left', e.entries_left, 'valid_until', e.valid_until
      ) order by e.valid_until), '[]')
      from entitlements e join profiles p on p.id = e.user_id
      where e.status = 'active' and e.valid_until >= v_today
        and (e.valid_until <= v_today + 7 or e.entries_left <= 1)
    ),

    -- פעילות אחרונה
    'activity', (
      select coalesce(jsonb_agg(a order by (a ->> 'at') desc), '[]')
      from (
        select x as a from (
          select jsonb_build_object('kind', case when b.status = 'waitlist' then 'waitlist' else 'booked' end,
                                    'at', b.created_at, 'who', p.full_name, 'what', s.title, 'when', s.starts_at, 'mode', b.mode) x,
                 b.created_at at_
          from bookings b join profiles p on p.id = b.user_id join class_sessions s on s.id = b.session_id
          union all
          select jsonb_build_object('kind', b.status::text, 'at', b.updated_at, 'who', p.full_name, 'what', s.title, 'when', s.starts_at),
                 b.updated_at
          from bookings b join profiles p on p.id = b.user_id join class_sessions s on s.id = b.session_id
          where b.status in ('cancelled', 'late_cancel')
          union all
          select jsonb_build_object('kind', 'payment', 'at', pay.created_at, 'who', p.full_name,
                                    'what', coalesce(pr.name, ''), 'amount', pay.amount_ils, 'method', pay.method),
                 pay.created_at
          from payments pay join profiles p on p.id = pay.user_id left join products pr on pr.id = pay.product_id
          union all
          select jsonb_build_object('kind', 'joined', 'at', p.created_at, 'who', p.full_name), p.created_at
          from profiles p where p.role = 'trainee'
        ) u
        order by at_ desc
        limit 100
      ) z
    )
  ) into v_result;

  return v_result;
end;
$$;
