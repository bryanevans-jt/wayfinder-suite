-- Mark a vocational authorization "service complete" without archiving the client.
-- completed_* is additive; no backfill. Apply only after Bryan's separate OK.
--
-- App code is dual-safe: if this migration is not applied yet, completion features
-- no-op / return a clear migration-required message. Prefer applying this migration
-- before relying on auto-complete or the Accounts mark/undo UI.

alter table public.client_authorizations
  add column if not exists completed_at timestamptz,
  add column if not exists completed_by uuid references auth.users (id) on delete set null,
  add column if not exists completion_source text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'client_authorizations_completion_source_check'
      and conrelid = 'public.client_authorizations'::regclass
  ) then
    alter table public.client_authorizations
      add constraint client_authorizations_completion_source_check
      check (
        completion_source is null
        or completion_source in ('auto', 'manual')
      );
  end if;
end $$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'client_authorizations_completion_consistency_check'
      and conrelid = 'public.client_authorizations'::regclass
  ) then
    alter table public.client_authorizations
      add constraint client_authorizations_completion_consistency_check
      check (
        -- Incomplete: no timestamp/source. completed_by may remain as last undo actor.
        (completed_at is null and completion_source is null)
        or (completed_at is not null and completion_source is not null)
      );
  end if;
end $$;

create index if not exists client_authorizations_auto_complete_idx
  on public.client_authorizations (end_date)
  where completed_at is null and end_date is not null;

comment on column public.client_authorizations.completed_at is
  'When this authorization was marked service-complete (auto after grace days, or manual by Accounts/admin). Null means not complete.';
comment on column public.client_authorizations.completed_by is
  'auth.users id who marked complete or last undid (null for auto).';
comment on column public.client_authorizations.completion_source is
  'auto = cron grace-period completion; manual = Accounts/admin mark. Cleared on undo.';

-- Existing RLS already lets admin_tier + accountant UPDATE rows (including these columns).
-- No policy change required for mark/undo. Service role used by cron bypasses RLS.

-- end_date is immutable after insert for everyone except admin tier (super_admin / admin /
-- operations_specialist via public.auth_user_is_admin_tier()), who may fix typos.
-- Accounts (accountant) and all other roles still get the exception; they must add a new row.
-- SECURITY INVOKER so the check uses the caller's auth.uid(); auth_user_is_admin_tier() is
-- SECURITY DEFINER and resolves role from profiles.
create or replace function public.prevent_client_authorization_end_date_mutation()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.end_date is distinct from old.end_date then
    if not public.auth_user_is_admin_tier() then
      raise exception
        'client_authorizations.end_date cannot be changed; add a new authorization row instead (admin tier may correct typos)';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists client_authorizations_immutable_end_date on public.client_authorizations;
create trigger client_authorizations_immutable_end_date
  before update on public.client_authorizations
  for each row
  execute function public.prevent_client_authorization_end_date_mutation();
