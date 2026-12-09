-- Director edit-rights scope expansion (NOT applied by agents — Bryan applies separately).
--
-- Vocational director staff scope: ES + supervisors + Transition Specialists (oversees TS
-- caseloads as well as ES). Client visibility: all clients in public.clients (vocational
-- caseload), including unassigned and TS-held cases.
-- Transition director staff scope unchanged (instructor, TS, supervisor); client visibility
-- still assignment / supervisor_user_id based on that scope.
--
-- App layer updates land first and degrade safely if this migration is not yet applied:
-- service-role casework paths use JS directorVisibleStaffRoles / director client access helpers.

create or replace function public.auth_user_director_staff_scope_ids()
returns setof uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text := public.get_auth_user_role();
begin
  if v_role = 'transition_director' then
    return query
    select p.id
    from public.profiles p
    where p.role::text in ('instructor', 'transition_specialist', 'supervisor')
      and coalesce(p.is_active, true);
    return;
  end if;

  if v_role = 'vocational_director' then
    return query
    select p.id
    from public.profiles p
    where p.role::text in ('es', 'supervisor', 'transition_specialist')
      and coalesce(p.is_active, true);
    return;
  end if;
end;
$$;

create or replace function public.client_visible_to_auth_user(p_client_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_office_id uuid;
  v_role text := public.get_auth_user_role();
begin
  if p_client_id is null then
    return false;
  end if;

  if public.auth_user_is_admin_tier() then
    return true;
  end if;

  if exists (
    select 1 from public.es_client_assignments e
    where e.client_id = p_client_id and e.es_user_id = auth.uid()
  ) then
    return true;
  end if;

  if v_role = 'supervisor' then
    select c.office_id into v_office_id
    from public.clients c
    where c.id = p_client_id;

    if v_office_id is not null and v_office_id in (
      select public.auth_user_office_ids()
    ) then
      return true;
    end if;

    if exists (
      select 1
      from public.es_client_assignments e
      where e.client_id = p_client_id
        and e.es_user_id in (select public.auth_user_supervised_es_ids())
    ) then
      return true;
    end if;
  end if;

  -- Vocational director: all vocational clients (including unassigned / TS-held).
  if v_role = 'vocational_director' then
    return exists (
      select 1 from public.clients c where c.id = p_client_id
    );
  end if;

  -- Transition director: clients tied to instructor / TS / supervisor scope.
  if v_role = 'transition_director' then
    if exists (
      select 1
      from public.es_client_assignments e
      where e.client_id = p_client_id
        and e.es_user_id in (select public.auth_user_director_staff_scope_ids())
    ) then
      return true;
    end if;

    if exists (
      select 1
      from public.clients c
      where c.id = p_client_id
        and c.supervisor_user_id in (select public.auth_user_director_staff_scope_ids())
    ) then
      return true;
    end if;
  end if;

  return false;
end;
$$;

comment on function public.auth_user_director_staff_scope_ids() is
  'Staff IDs a director may oversee. Transition: instructor+TS+supervisor. Vocational: ES+supervisor+TS.';

comment on column public.profiles.role is
  'Includes transition_director and vocational_director (scoped oversight with casework edit rights in app).';
