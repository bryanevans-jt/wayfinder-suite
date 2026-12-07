-- Operations Specialist: profiles check, admin-tier helpers, RLS policies, Pre-ETS enabled_roles.
-- Rule: only ADD 'operations_specialist' to existing production role lists. Do not widen with
-- transition_specialist, directors, instructor, hospitality, etc.

alter table public.profiles drop constraint if exists profiles_role_allowed;
alter table public.profiles add constraint profiles_role_allowed check (
  role::text in (
    'client',
    'support',
    'es',
    'supervisor',
    'accountant',
    'admin',
    'counselor',
    'super_admin',
    'hr',
    'hospitality_specialist',
    'operations_specialist',
    'wrt_admin',
    'instructor',
    'transition_specialist',
    'gvra_supervisor',
    'transition_director',
    'vocational_director'
  )
);

comment on column public.profiles.role is
  'Includes operations_specialist (Admin-equivalent ops; not Super Admin).';

-- Admin / supervisor tier helpers (base: 20250524000000_rbac_super_admin_portal.sql)
create or replace function public.auth_user_is_admin_tier()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    public.get_auth_user_role() in ('super_admin', 'admin', 'operations_specialist'),
    false
  );
$$;

create or replace function public.auth_user_is_supervisor_tier()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    public.get_auth_user_role() in (
      'super_admin',
      'admin',
      'operations_specialist',
      'supervisor'
    ),
    false
  );
$$;

-- Base: 20250613100000_fix_auth_profile_load.sql (es, supervisor, accountant, admin, counselor, super_admin)
create or replace function public.auth_user_has_staff_role()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    public.get_auth_user_role() in (
      'es',
      'supervisor',
      'accountant',
      'admin',
      'counselor',
      'super_admin',
      'operations_specialist'
    ),
    false
  );
$$;

-- Base: 20250524000000 (es, supervisor, admin, super_admin) — do NOT add transition_specialist
create or replace function public.auth_user_has_es_staff_role()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    public.get_auth_user_role() in (
      'es',
      'supervisor',
      'admin',
      'super_admin',
      'operations_specialist'
    ),
    false
  );
$$;

-- Base: 20260612190000_es_time_tracking.sql
create or replace function public.auth_user_can_access_time_tracking()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    public.get_auth_user_role() in (
      'es',
      'supervisor',
      'accountant',
      'admin',
      'super_admin',
      'operations_specialist'
    ),
    false
  );
$$;

-- Base: 20260612190000 — keep self-view as role = 'es' only
create or replace function public.auth_user_can_view_es_time(target_es_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    (
      public.get_auth_user_role() = 'es'
      and auth.uid() = target_es_user_id
    )
    or (
      public.get_auth_user_role() = 'supervisor'
      and target_es_user_id in (select public.auth_user_supervised_es_ids())
    )
    or public.get_auth_user_role() in (
      'accountant',
      'admin',
      'super_admin',
      'operations_specialist'
    ),
    false
  );
$$;

-- Base: 20260723180000_staff_time_clock.sql
create or replace function public.auth_user_can_use_staff_clock()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    public.get_auth_user_role() in (
      'es',
      'supervisor',
      'accountant',
      'admin',
      'super_admin',
      'hr',
      'hospitality_specialist',
      'operations_specialist'
    ),
    false
  );
$$;

-- Base: 20260624100000_reporting_integration.sql
create or replace function public.is_report_org_user()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role::text in (
        'es',
        'supervisor',
        'admin',
        'super_admin',
        'operations_specialist'
      )
  );
$$;

create or replace function public.is_report_admin_user()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role::text in ('super_admin', 'admin', 'operations_specialist')
  )
  or exists (
    select 1
    from public.report_user_roles r
    where r.user_id = auth.uid()
  );
$$;

-- Base: 20260728140000_fix_clients_rls_recursion.sql — admin check via auth_user_is_admin_tier()
create or replace function public.message_thread_visible_to_auth_user(
  p_client_id uuid,
  p_current_es_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return false;
  end if;

  set local row_security = off;

  if p_current_es_user_id is not null and p_current_es_user_id = v_uid then
    return true;
  end if;

  if exists (
    select 1
    from public.clients c
    where c.id = p_client_id
      and coalesce(c.user_id, c.profile_id) = v_uid
  ) then
    return true;
  end if;

  if p_current_es_user_id is not null and exists (
    select 1
    from public.supervisor_es_assignments s
    where s.supervisor_user_id = v_uid
      and s.es_user_id = p_current_es_user_id
  ) then
    return true;
  end if;

  if public.auth_user_is_admin_tier() then
    return true;
  end if;

  return false;
end;
$$;

-- Base: 20261120120000_director_roles.sql — only add operations_specialist
create or replace function rendezvous.can_access_staff_app()
returns boolean
language sql
stable
security definer
set search_path = public, rendezvous
as $$
  select rendezvous.feature_enabled()
    and (
      coalesce(public.auth_user_is_super_admin(), false)
      or (
        coalesce(
          (select ac.rendezvous_open_to_all from public.admin_config ac limit 1),
          false
        )
        and coalesce(
          public.get_auth_user_role() in (
            'super_admin',
            'admin',
            'operations_specialist',
            'supervisor',
            'es',
            'transition_specialist',
            'transition_director',
            'vocational_director'
          ),
          false
        )
      )
    );
$$;

-- RLS: replace admin/super_admin hardcodes with auth_user_is_admin_tier(); keep other roles unchanged.

-- Base: 20260626120000 — es, supervisor, admin, super_admin, counselor
drop policy if exists "employment_celebrations_staff_read" on public.client_employment_celebrations;
create policy "employment_celebrations_staff_read"
  on public.client_employment_celebrations for select to authenticated
  using (
    public.auth_user_is_admin_tier()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role::text in ('es', 'supervisor', 'counselor')
    )
    or exists (
      select 1 from public.clients c
      where c.id = client_id
        and (c.user_id = auth.uid() or c.profile_id = auth.uid())
    )
    or exists (
      select 1 from public.support_client_assignments sca
      where sca.client_id = client_employment_celebrations.client_id
        and sca.support_user_id = auth.uid()
    )
  );

-- Base: 20260612180000_meetings_select_by_client_email.sql
drop policy if exists "meetings_select_participants" on public.client_meeting_requests;
create policy "meetings_select_participants"
  on public.client_meeting_requests for select to authenticated
  using (
    exists (
      select 1 from public.clients c
      where c.id = client_meeting_requests.client_id
        and coalesce(c.user_id, c.profile_id) = (select auth.uid())
    )
    or exists (
      select 1 from public.clients c
      where c.id = client_meeting_requests.client_id
        and lower(trim(c.contact_email)) = lower(
          coalesce(
            (select email from auth.users where id = (select auth.uid())),
            ''
          )
        )
    )
    or es_user_id = (select auth.uid())
    or exists (
      select 1 from public.support_client_assignments s
      where s.client_id = client_meeting_requests.client_id
        and s.support_user_id = (select auth.uid())
    )
    or public.auth_user_is_admin_tier()
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role::text = 'supervisor'
    )
  );

-- Base: 20250525000000 — admin, super_admin, supervisor
drop policy if exists "message_threads_update_es" on public.client_message_threads;
create policy "message_threads_update_es"
  on public.client_message_threads for update to authenticated
  using (
    current_es_user_id = (select auth.uid())
    or public.auth_user_is_admin_tier()
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role::text = 'supervisor'
    )
  );

-- Base: 20250525000000 — es, supervisor, admin, super_admin (no transition_specialist)
drop policy if exists "natural_support_staff_manage" on public.natural_support_contacts;
create policy "natural_support_staff_manage"
  on public.natural_support_contacts for all to authenticated
  using (
    public.auth_user_is_admin_tier()
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role::text in ('es', 'supervisor')
    )
  )
  with check (
    public.auth_user_is_admin_tier()
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role::text in ('es', 'supervisor')
    )
  );

-- Base: 20250525000000 — supervisor, admin, super_admin
drop policy if exists "message_sla_dismissals_supervisor" on public.message_sla_dismissals;
create policy "message_sla_dismissals_supervisor"
  on public.message_sla_dismissals for all to authenticated
  using (
    public.auth_user_is_admin_tier()
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role::text = 'supervisor'
    )
  )
  with check (
    dismissed_by = (select auth.uid())
    and (
      public.auth_user_is_admin_tier()
      or exists (
        select 1 from public.profiles p
        where p.id = (select auth.uid())
          and p.role::text = 'supervisor'
      )
    )
  );

-- Base: 20250525000000 — admin, super_admin
drop policy if exists "message_purge_runs_admin" on public.message_retention_purge_runs;
create policy "message_purge_runs_admin"
  on public.message_retention_purge_runs for select to authenticated
  using (public.auth_user_is_admin_tier());

-- Base: 20260612120000 — es, supervisor, admin, super_admin (no transition_specialist)
drop policy if exists "employers_insert_community_partners" on public.employers;
create policy "employers_insert_community_partners"
  on public.employers for insert to authenticated
  with check (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() in ('es', 'supervisor')
  );

drop policy if exists "employers_update_community_partners" on public.employers;
create policy "employers_update_community_partners"
  on public.employers for update to authenticated
  using (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() in ('es', 'supervisor')
  )
  with check (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() in ('es', 'supervisor')
  );

-- Base: 20260626120000 — accountant, admin, super_admin, supervisor
drop policy if exists "org_payroll_settings_read_staff" on public.org_payroll_settings;
create policy "org_payroll_settings_read_staff"
  on public.org_payroll_settings for select to authenticated
  using (
    public.auth_user_is_admin_tier()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role::text in ('accountant', 'supervisor')
    )
  );

-- Pre-ETS: include Operations Specialist in enabled_roles when present
update public.pre_ets_settings
set enabled_roles = (
  select array_agg(distinct r order by r)
  from unnest(
    coalesce(enabled_roles, array[]::text[]) || array['operations_specialist']::text[]
  ) as r
)
where not ('operations_specialist' = any (coalesce(enabled_roles, array[]::text[])));

revoke all on function public.auth_user_is_admin_tier() from public, anon;
revoke all on function public.auth_user_is_supervisor_tier() from public, anon;
revoke all on function public.auth_user_has_staff_role() from public, anon;
revoke all on function public.auth_user_has_es_staff_role() from public, anon;
revoke all on function public.auth_user_can_access_time_tracking() from public, anon;
revoke all on function public.auth_user_can_view_es_time(uuid) from public, anon;
revoke all on function public.auth_user_can_use_staff_clock() from public, anon;

grant execute on function public.auth_user_is_admin_tier() to authenticated, service_role;
grant execute on function public.auth_user_is_supervisor_tier() to authenticated, service_role;
grant execute on function public.auth_user_has_staff_role() to authenticated, service_role;
grant execute on function public.auth_user_has_es_staff_role() to authenticated, service_role;
grant execute on function public.auth_user_can_access_time_tracking() to authenticated, service_role;
grant execute on function public.auth_user_can_view_es_time(uuid) to authenticated, service_role;
grant execute on function public.auth_user_can_use_staff_clock() to authenticated, service_role;

revoke all on function rendezvous.can_access_staff_app() from public, anon;
grant execute on function rendezvous.can_access_staff_app() to authenticated, service_role;
