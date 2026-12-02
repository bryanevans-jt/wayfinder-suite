-- Backfill November 2026 GVRA monthly 2.0h allowances for archived IJP/TSE clients
-- who had non-rejected, non-allowance billable service in November but were missed
-- by the active-only grant cron (ran 2026-12-01 ~06:00 UTC).
--
-- Idempotent: safe to re-run. Skips clients that already have a
-- gvra_monthly_allowance_grants row for 2026-11-01. Does not modify existing
-- November allowance rows (including active clients with no November service).

do $$
declare
  activity_id uuid;
  v_month_start date := date '2026-11-01';
  v_month_end date := date '2026-11-30';
  grant_cutoff timestamptz := timestamptz '2026-12-01 06:00:00+00';
  missing_before int := 0;
  inserted_grants int := 0;
  missing_after int := 0;
  r record;
  new_entry_id uuid;
  assignee_id uuid;
begin
  select id
  into activity_id
  from public.service_activity_types
  where code = 'JT-CSE-051'
  limit 1;

  if activity_id is null then
    select id
    into activity_id
    from public.service_activity_types
    where code = 'JT-ACT-040'
    limit 1;
  end if;

  if activity_id is null then
    raise exception
      'backfill_nov2026_gvra_allowance_archived: missing JT-CSE-051 / JT-ACT-040 activity type';
  end if;

  with ijp_tse as (
    select id
    from public.services
    where name in (
      'Individual Job Placement',
      'Individual Job Placement (GA)',
      'Traditional Supported Employment',
      'Traditional Supported Employment (GA)'
    )
  )
  select count(*)::int
  into missing_before
  from public.clients c
  where c.current_service_id in (select id from ijp_tse)
    and c.archived_at is not null
    and c.archived_at <= grant_cutoff
    and coalesce(c.is_demo, false) = false
    and coalesce(c.intake_status, '') <> 'discarded'
    and not exists (
      select 1
      from public.gvra_monthly_allowance_grants g
      where g.client_id = c.id
        and g.service_month = v_month_start
    )
    and exists (
      select 1
      from public.es_time_entries e
      join public.service_activity_types at on at.id = e.activity_type_id
      where e.client_id = c.id
        and e.service_date between v_month_start and v_month_end
        and e.status <> 'rejected'
        and coalesce((e.flags->>'gvra_monthly_admin_allowance')::boolean, false) = false
        and coalesce(at.counts_toward_client_billable, true) = true
        and coalesce(at.code, '') <> 'JT-ACT-099'
    );

  if missing_before = 0 then
    raise notice
      'backfill_nov2026_gvra_allowance_archived: nothing to insert (already applied)';
    return;
  end if;

  if missing_before <> 17 then
    raise exception
      'backfill_nov2026_gvra_allowance_archived: expected 17 missing grants, found %',
      missing_before;
  end if;

  for r in
    with ijp_tse as (
      select id
      from public.services
      where name in (
        'Individual Job Placement',
        'Individual Job Placement (GA)',
        'Traditional Supported Employment',
        'Traditional Supported Employment (GA)'
      )
    ),
    candidates as (
      select c.id as client_id
      from public.clients c
      where c.current_service_id in (select id from ijp_tse)
        and c.archived_at is not null
        and c.archived_at <= grant_cutoff
        and coalesce(c.is_demo, false) = false
        and coalesce(c.intake_status, '') <> 'discarded'
        and not exists (
          select 1
          from public.gvra_monthly_allowance_grants g
          where g.client_id = c.id
            and g.service_month = v_month_start
        )
        and exists (
          select 1
          from public.es_time_entries e
          join public.service_activity_types at on at.id = e.activity_type_id
          where e.client_id = c.id
            and e.service_date between v_month_start and v_month_end
            and e.status <> 'rejected'
            and coalesce((e.flags->>'gvra_monthly_admin_allowance')::boolean, false) = false
            and coalesce(at.counts_toward_client_billable, true) = true
            and coalesce(at.code, '') <> 'JT-ACT-099'
        )
    ),
    current_assign as (
      select distinct on (a.client_id)
        a.client_id,
        a.es_user_id
      from public.es_client_assignments a
      join candidates c on c.client_id = a.client_id
      order by a.client_id, a.created_at desc
    ),
    event_assign as (
      select distinct on (ev.client_id)
        ev.client_id,
        ev.es_user_id
      from public.es_client_assignment_events ev
      join candidates c on c.client_id = ev.client_id
      where ev.effective_at <= timestamptz '2026-11-30 23:59:59.999+00'
      order by ev.client_id, ev.effective_at desc
    )
    select
      c.client_id,
      coalesce(ca.es_user_id, ea.es_user_id) as es_user_id,
      p.role as assignee_role
    from candidates c
    left join current_assign ca on ca.client_id = c.client_id
    left join event_assign ea on ea.client_id = c.client_id
    left join public.profiles p on p.id = coalesce(ca.es_user_id, ea.es_user_id)
    order by c.client_id
  loop
    assignee_id := r.es_user_id;

    if assignee_id is null then
      raise notice
        'backfill_nov2026_gvra_allowance_archived: skip % — no assignee',
        left(r.client_id::text, 8);
      continue;
    end if;

    if r.assignee_role is null
       or r.assignee_role::text not in (
      'es',
      'transition_specialist',
      'supervisor',
      'accountant',
      'admin',
      'counselor',
      'gvra_supervisor',
      'super_admin',
      'hr',
      'hospitality_specialist',
      'wrt_admin',
      'instructor',
      'transition_director',
      'vocational_director'
    ) then
      raise notice
        'backfill_nov2026_gvra_allowance_archived: skip % — non-staff role %',
        left(r.client_id::text, 8),
        coalesce(r.assignee_role::text, '(null)');
      continue;
    end if;

    insert into public.es_time_entries (
      es_user_id,
      client_id,
      activity_type_id,
      service_date,
      duration_minutes,
      narrative,
      linked_source_type,
      flags,
      status,
      approved_at,
      client_present,
      delivery_mode
    )
    values (
      assignee_id,
      r.client_id,
      activity_id,
      v_month_end,
      120,
      'GVRA monthly report and paperwork allowance (2.0 billable hours — system)',
      'manual',
      jsonb_build_object(
        'gvra_monthly_admin_allowance', true,
        'system_generated', true
      ),
      'approved',
      grant_cutoff,
      false,
      null
    )
    returning id into new_entry_id;

    insert into public.gvra_monthly_allowance_grants (
      client_id,
      service_month,
      es_time_entry_id,
      minutes,
      created_at
    )
    values (
      r.client_id,
      v_month_start,
      new_entry_id,
      120,
      grant_cutoff
    );

    inserted_grants := inserted_grants + 1;
  end loop;

  with ijp_tse as (
    select id
    from public.services
    where name in (
      'Individual Job Placement',
      'Individual Job Placement (GA)',
      'Traditional Supported Employment',
      'Traditional Supported Employment (GA)'
    )
  )
  select count(*)::int
  into missing_after
  from public.clients c
  where c.current_service_id in (select id from ijp_tse)
    and c.archived_at is not null
    and c.archived_at <= grant_cutoff
    and coalesce(c.is_demo, false) = false
    and coalesce(c.intake_status, '') <> 'discarded'
    and not exists (
      select 1
      from public.gvra_monthly_allowance_grants g
      where g.client_id = c.id
        and g.service_month = v_month_start
    )
    and exists (
      select 1
      from public.es_time_entries e
      join public.service_activity_types at on at.id = e.activity_type_id
      where e.client_id = c.id
        and e.service_date between v_month_start and v_month_end
        and e.status <> 'rejected'
        and coalesce((e.flags->>'gvra_monthly_admin_allowance')::boolean, false) = false
        and coalesce(at.counts_toward_client_billable, true) = true
        and coalesce(at.code, '') <> 'JT-ACT-099'
    );

  if inserted_grants <> 17 or missing_after <> 0 then
    raise exception
      'backfill_nov2026_gvra_allowance_archived: inserted %, missing_after % (expected 17 / 0)',
      inserted_grants,
      missing_after;
  end if;
end $$;
