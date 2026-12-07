-- Prior IJP attestation rows superseded by re-sign (Drive files are retained; billing uses latest).

create table if not exists public.ijp_attestation_history (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  service_month date not null,
  is_test boolean not null default false,
  attestation_drive_file_id text,
  attestation_drive_file_name text,
  capture_method text not null
    check (capture_method in ('digital', 'upload')),
  captured_by uuid references public.profiles (id) on delete set null,
  captured_at timestamptz,
  superseded_at timestamptz not null default now(),
  superseded_by uuid references public.profiles (id) on delete set null
);

create index if not exists ijp_attestation_history_client_month_idx
  on public.ijp_attestation_history (client_id, service_month, superseded_at desc);

create index if not exists ijp_attestation_history_month_idx
  on public.ijp_attestation_history (service_month, superseded_at desc);

alter table public.ijp_attestation_history enable row level security;
revoke all on table public.ijp_attestation_history from anon, authenticated;
grant all on table public.ijp_attestation_history to service_role;
grant select on table public.ijp_attestation_history to authenticated;

drop policy if exists "ijp_attestation_history_select_staff" on public.ijp_attestation_history;
create policy "ijp_attestation_history_select_staff"
  on public.ijp_attestation_history for select to authenticated
  using (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() = 'accountant'
  );

comment on table public.ijp_attestation_history is
  'Audit trail when ijp_monthly_attestations is overwritten by a new signature; prior Drive files are not deleted.';