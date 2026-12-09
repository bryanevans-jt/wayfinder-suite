-- Vocational director visibility: exclude discarded and demo clients.
-- Archived clients remain visible.
--
-- App flags (same as clientExcludedFromAuthorizationActiveSurfaces / authorization surfaces):
--   discarded → lower(intake_status) = 'discarded'
--   demo      → is_demo = true
--
-- NOT applied by agents — Bryan applies separately. App-layer helpers already exclude these
-- for vocational directors so UI is correct before this migration lands.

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

  -- Vocational director: all vocational clients except discarded / demo (archived OK).
  if v_role = 'vocational_director' then
    return exists (
      select 1
      from public.clients c
      where c.id = p_client_id
        and coalesce(c.is_demo, false) = false
        and lower(coalesce(c.intake_status, '')) <> 'discarded'
    );
  end if;

  -- Transition director: clients tied to instructor / TS / supervisor scope (unchanged).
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

comment on function public.client_visible_to_auth_user(uuid) is
  'Client visibility for the signed-in user. Vocational directors see all non-demo, non-discarded clients (archived included).';
