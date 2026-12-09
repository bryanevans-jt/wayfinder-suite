-- UNAPPLIED — Bryan must approve before running.
-- Map legacy `hr` into auth_user_is_admin_tier() / supervisor tier so RLS matches
-- the app-layer mapping (legacy HR keeps admin-tier access until reassigned).
-- Does not change any profile.role values or remove the hr enum value.

create or replace function public.auth_user_is_admin_tier()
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
      'hr'
    ),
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
      'hr',
      'supervisor'
    ),
    false
  );
$$;

revoke all on function public.auth_user_is_admin_tier() from public, anon;
revoke all on function public.auth_user_is_supervisor_tier() from public, anon;
grant execute on function public.auth_user_is_admin_tier() to authenticated, service_role;
grant execute on function public.auth_user_is_supervisor_tier() to authenticated, service_role;
