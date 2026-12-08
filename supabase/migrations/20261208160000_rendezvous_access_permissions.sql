-- Rendezvous access + schedule edit permissions overhaul.
-- NOT applied automatically by this change — Bryan must approve before production.
--
-- 1) Soft-remove: staff_schedules.removed_at (past bookings preserved; ON DELETE RESTRICT
--    on bookings means we never hard-delete schedules that have history).
-- 2) Expand can_access_staff_app to accountant + instructor (plus existing eligible roles).
-- 3) Expand can_view_staff_schedule so Accounts Specialist can view all schedules.
-- 4) Tighten write RLS: non–super-admin may only write their own schedule / weekly hours.

alter table rendezvous.staff_schedules
  add column if not exists removed_at timestamptz null;

comment on column rendezvous.staff_schedules.removed_at is
  'When set, the member is soft-removed from Rendezvous. Bookings stay intact; public page and team views hide the schedule.';

create index if not exists staff_schedules_removed_at_idx
  on rendezvous.staff_schedules (removed_at)
  where removed_at is null;

-- Eligible staff roles when rendezvous_enabled + open_to_all (Super Admin always when enabled).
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
            'accountant',
            'instructor',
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

-- View: self; supervisor reports; director scope; admin-tier; accountant (everyone).
create or replace function rendezvous.can_view_staff_schedule(target_staff_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, rendezvous
as $$
  select case
    when target_staff_user_id is null then false
    when public.auth_user_is_admin_tier() then true
    when public.get_auth_user_role() = 'accountant' then true
    when target_staff_user_id = auth.uid() then true
    when public.get_auth_user_role() = 'supervisor'
      and target_staff_user_id in (select public.auth_user_supervised_es_ids()) then true
    when public.auth_user_is_director()
      and target_staff_user_id in (select public.auth_user_director_staff_scope_ids()) then true
    else false
  end;
$$;

revoke all on function rendezvous.can_access_staff_app() from public, anon;
grant execute on function rendezvous.can_access_staff_app() to authenticated, service_role;
revoke all on function rendezvous.can_view_staff_schedule(uuid) from public, anon;
grant execute on function rendezvous.can_view_staff_schedule(uuid) to authenticated, service_role;

-- Write: Super Admin any row; others only their own staff_user_id.
drop policy if exists staff_schedules_write on rendezvous.staff_schedules;
create policy staff_schedules_write on rendezvous.staff_schedules
  for all to authenticated
  using (
    rendezvous.can_access_staff_app()
    and (
      public.auth_user_is_super_admin()
      or staff_user_id = auth.uid()
    )
  )
  with check (
    rendezvous.can_access_staff_app()
    and (
      public.auth_user_is_super_admin()
      or staff_user_id = auth.uid()
    )
  );

drop policy if exists weekly_hours_write on rendezvous.weekly_hours;
create policy weekly_hours_write on rendezvous.weekly_hours
  for all to authenticated
  using (
    exists (
      select 1
      from rendezvous.staff_schedules s
      where s.id = weekly_hours.schedule_id
        and rendezvous.can_access_staff_app()
        and (
          public.auth_user_is_super_admin()
          or s.staff_user_id = auth.uid()
        )
    )
  )
  with check (
    exists (
      select 1
      from rendezvous.staff_schedules s
      where s.id = weekly_hours.schedule_id
        and rendezvous.can_access_staff_app()
        and (
          public.auth_user_is_super_admin()
          or s.staff_user_id = auth.uid()
        )
    )
  );
