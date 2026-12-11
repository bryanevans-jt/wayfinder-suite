-- RAM-38: shared hides + renewal-requested tracking for Ended Authorizations page.
-- Idempotent. Applied via service role from staff app; RLS mirrors other ops tables.

-- ---------------------------------------------------------------------------
-- Shared hides (keyed by client + the ended authorization that was hidden).
-- When the client's most-recent ended authorization id differs from
-- hidden_authorization_id, the client automatically reappears in the UI.
-- ---------------------------------------------------------------------------
create table if not exists public.ended_authorization_view_hides (
  client_id uuid not null references public.clients (id) on delete cascade,
  hidden_authorization_id uuid not null references public.client_authorizations (id) on delete cascade,
  hidden_by uuid references public.profiles (id) on delete set null,
  hidden_at timestamptz not null default now(),
  primary key (client_id)
);

create index if not exists ended_authorization_view_hides_auth_idx
  on public.ended_authorization_view_hides (hidden_authorization_id);

comment on table public.ended_authorization_view_hides is
  'Shared Ended Authorizations page hides. Auto-unhide when a newer ended auth replaces hidden_authorization_id.';

alter table public.ended_authorization_view_hides enable row level security;
revoke all on table public.ended_authorization_view_hides from anon, authenticated;
grant all on table public.ended_authorization_view_hides to service_role;
grant select on table public.ended_authorization_view_hides to authenticated;

drop policy if exists "ended_authorization_view_hides_select" on public.ended_authorization_view_hides;
create policy "ended_authorization_view_hides_select"
  on public.ended_authorization_view_hides for select to authenticated
  using (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() = 'accountant'
    or public.get_auth_user_role() in ('vocational_director', 'transition_director')
  );

-- Mutations go through service role (staff API). No authenticated insert/update/delete policies.

-- ---------------------------------------------------------------------------
-- Renewal requested (one row per authorization; toggle clears by delete).
-- ---------------------------------------------------------------------------
create table if not exists public.authorization_renewal_requests (
  authorization_id uuid primary key references public.client_authorizations (id) on delete cascade,
  requested_by uuid references public.profiles (id) on delete set null,
  requested_at timestamptz not null default now(),
  notes text
);

create index if not exists authorization_renewal_requests_requested_at_idx
  on public.authorization_renewal_requests (requested_at desc);

comment on table public.authorization_renewal_requests is
  'Ended Authorizations page: shared renewal-requested flag per authorization.';

alter table public.authorization_renewal_requests enable row level security;
revoke all on table public.authorization_renewal_requests from anon, authenticated;
grant all on table public.authorization_renewal_requests to service_role;
grant select on table public.authorization_renewal_requests to authenticated;

drop policy if exists "authorization_renewal_requests_select" on public.authorization_renewal_requests;
create policy "authorization_renewal_requests_select"
  on public.authorization_renewal_requests for select to authenticated
  using (
    public.auth_user_is_admin_tier()
    or public.get_auth_user_role() = 'accountant'
    or public.get_auth_user_role() in ('vocational_director', 'transition_director')
  );
