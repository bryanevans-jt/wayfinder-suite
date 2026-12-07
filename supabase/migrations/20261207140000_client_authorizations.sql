-- Client authorization history (WRT / IJP / Job Coaching).
-- clients.authorization_number, authorized_hours, and authorization_end_date remain the
-- denormalized "current authorization" (latest row by start_date) for backward compatibility.
-- Writes to client_authorizations sync those columns via trigger sync_clients_current_authorization.

create table if not exists public.client_authorizations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  authorization_number text,
  service_id uuid not null references public.services (id) on delete restrict,
  start_date date not null,
  end_date date,
  authorized_hours numeric,
  notes text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint client_authorizations_hours_nonnegative
    check (authorized_hours is null or authorized_hours >= 0),
  constraint client_authorizations_end_after_start
    check (end_date is null or end_date >= start_date)
);

create index if not exists client_authorizations_client_start_idx
  on public.client_authorizations (client_id, start_date desc, created_at desc);

comment on table public.client_authorizations is
  'Authorization periods per client enrollment. Service_id ties each row to the vocational service catalog (WRT, IJP, Job Coaching and legacy GA names).';

comment on column public.client_authorizations.service_id is
  'FK to services.id — same pattern as service_episodes and clients.current_service_id.';

-- Per-authorization end-of-auth notification dedupe (accountants + field specialist lock notice).
create table if not exists public.client_authorization_ended_notifications (
  authorization_id uuid primary key references public.client_authorizations (id) on delete cascade,
  notified_field_specialist boolean not null default false,
  notified_accountants boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.client_authorizations enable row level security;
alter table public.client_authorization_ended_notifications enable row level security;

create policy client_authorizations_select on public.client_authorizations
  for select to authenticated
  using (public.client_visible_to_auth_user(client_id));

create policy client_authorizations_insert on public.client_authorizations
  for insert to authenticated
  with check (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() = 'accountant'
  );

create policy client_authorizations_update on public.client_authorizations
  for update to authenticated
  using (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() = 'accountant'
  )
  with check (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() = 'accountant'
  );

create policy client_authorizations_delete on public.client_authorizations
  for delete to authenticated
  using (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() = 'accountant'
  );

-- Ended-notification state: service_role only (cron).
create policy client_authorization_ended_notifications_service_role
  on public.client_authorization_ended_notifications
  for all to service_role
  using (true)
  with check (true);

create or replace function public.sync_clients_current_authorization()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
  v_row public.client_authorizations%rowtype;
  v_archived_at timestamptz;
  v_intake_status text;
  v_is_demo boolean;
begin
  if tg_op = 'DELETE' then
    v_client_id := old.client_id;
  else
    v_client_id := new.client_id;
  end if;

  -- Never write denormalized auth fields onto archived / discarded / demo clients
  -- (must not change list visibility or "reactivate" them).
  select c.archived_at, c.intake_status, coalesce(c.is_demo, false)
  into v_archived_at, v_intake_status, v_is_demo
  from public.clients c
  where c.id = v_client_id;

  if not found
     or v_archived_at is not null
     or lower(coalesce(v_intake_status, '')) = 'discarded'
     or v_is_demo then
    return coalesce(new, old);
  end if;

  select *
  into v_row
  from public.client_authorizations ca
  where ca.client_id = v_client_id
  order by ca.start_date desc, ca.created_at desc
  limit 1;

  if found then
    update public.clients c
    set
      authorization_number = nullif(trim(v_row.authorization_number), ''),
      authorized_hours = v_row.authorized_hours,
      authorization_end_date = v_row.end_date
    where c.id = v_client_id
      and c.archived_at is null
      and lower(coalesce(c.intake_status, '')) <> 'discarded'
      and coalesce(c.is_demo, false) = false;
  else
    -- No history rows left: clear denormalized current-auth fields only.
    update public.clients c
    set
      authorization_number = null,
      authorized_hours = null,
      authorization_end_date = null
    where c.id = v_client_id
      and c.archived_at is null
      and lower(coalesce(c.intake_status, '')) <> 'discarded'
      and coalesce(c.is_demo, false) = false;
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists client_authorizations_sync_clients on public.client_authorizations;
create trigger client_authorizations_sync_clients
  after insert or update or delete on public.client_authorizations
  for each row
  execute function public.sync_clients_current_authorization();

-- Backfill one row per client with any authorization data on clients or service_episodes.
insert into public.client_authorizations (
  client_id,
  authorization_number,
  service_id,
  start_date,
  end_date,
  authorized_hours,
  notes,
  created_at
)
select
  c.id,
  nullif(trim(coalesce(c.authorization_number, se.authorization_number, '')), ''),
  coalesce(c.current_service_id, se.service_id),
  coalesce(
    (timezone('America/New_York', se.started_at))::date,
    (timezone('America/New_York', c.created_at))::date
  ),
  c.authorization_end_date,
  c.authorized_hours,
  'Backfilled from clients row (migration 20261207140000)',
  c.created_at
from public.clients c
left join lateral (
  select se0.service_id, se0.authorization_number, se0.started_at
  from public.service_episodes se0
  where se0.client_id = c.id
  order by se0.started_at desc nulls last, se0.created_at desc nulls last
  limit 1
) se on true
where coalesce(c.current_service_id, se.service_id) is not null
  and (
    nullif(trim(coalesce(c.authorization_number, '')), '') is not null
    or c.authorized_hours is not null
    or c.authorization_end_date is not null
    or nullif(trim(coalesce(se.authorization_number, '')), '') is not null
  )
  and not exists (
    select 1 from public.client_authorizations ca where ca.client_id = c.id
  );
-- Backfill inserts history only. Sync trigger skips archived/discarded/demo clients, so
-- those clients are never rewritten as active by this migration.