-- Per-(staff, client) exception: assigned field specialist may log normal contact
-- logs after authorization ended. Admin tier grants/revokes; staff may read own grants.
-- Idempotent. Applied via service role from staff API; RLS as specified.

create table if not exists public.client_contact_log_exceptions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  staff_user_id uuid not null references public.profiles (id) on delete cascade,
  granted_by uuid references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references public.profiles (id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

create unique index if not exists client_contact_log_exceptions_active_unique
  on public.client_contact_log_exceptions (client_id, staff_user_id)
  where revoked_at is null;

create index if not exists client_contact_log_exceptions_staff_idx
  on public.client_contact_log_exceptions (staff_user_id)
  where revoked_at is null;

create index if not exists client_contact_log_exceptions_client_idx
  on public.client_contact_log_exceptions (client_id);

comment on table public.client_contact_log_exceptions is
  'Admin-granted exception allowing an assigned specialist to log contact while authorization is ended. Auto-expires in app when a period covers today.';

alter table public.client_contact_log_exceptions enable row level security;

revoke all on table public.client_contact_log_exceptions from anon, authenticated;
grant all on table public.client_contact_log_exceptions to service_role;
grant select, insert, update on table public.client_contact_log_exceptions to authenticated;

drop policy if exists "client_contact_log_exceptions_select" on public.client_contact_log_exceptions;
create policy "client_contact_log_exceptions_select"
  on public.client_contact_log_exceptions for select to authenticated
  using (
    public.auth_user_is_admin_tier()
    or staff_user_id = auth.uid()
  );

drop policy if exists "client_contact_log_exceptions_insert" on public.client_contact_log_exceptions;
create policy "client_contact_log_exceptions_insert"
  on public.client_contact_log_exceptions for insert to authenticated
  with check (public.auth_user_is_admin_tier());

drop policy if exists "client_contact_log_exceptions_update" on public.client_contact_log_exceptions;
create policy "client_contact_log_exceptions_update"
  on public.client_contact_log_exceptions for update to authenticated
  using (public.auth_user_is_admin_tier())
  with check (public.auth_user_is_admin_tier());
