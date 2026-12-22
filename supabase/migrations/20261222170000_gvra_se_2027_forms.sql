-- GVRA Traditional SE 2027 forms foundation:
-- contact log In Community + activity categories,
-- SE timesheet participant/guardian signatures,
-- email signing allowances,
-- and report_jobs report_type check expansion.

-- ============================================
-- CONTACT LOG GVRA FIELDS
-- ============================================

alter table public.contact_logs
  add column if not exists in_community boolean null;

alter table public.contact_logs
  add column if not exists gvra_activity_categories text[] null;

alter table public.contact_logs
  add column if not exists gvra_activity_other text null;

comment on column public.contact_logs.in_community is
  'Traditional SE: whether the contact occurred in the community. Nullable for older entries.';

comment on column public.contact_logs.gvra_activity_categories is
  'Traditional SE GVRA activity category slug keys (see @wayfinder/supabase/gvra-se-activity).';

comment on column public.contact_logs.gvra_activity_other is
  'Description when gvra_activity_categories includes other.';

-- ============================================
-- SE TIMESHEET SIGNATURES
-- ============================================

create table if not exists public.se_timesheet_signatures (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  service_month date not null,
  participant_signature_data_url text,
  participant_signed_at timestamptz,
  participant_signed_by uuid references public.profiles (id) on delete set null,
  guardian_signature_data_url text,
  guardian_signed_at timestamptz,
  guardian_signed_by uuid references public.profiles (id) on delete set null,
  timesheet_drive_file_id text,
  timesheet_drive_file_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, service_month)
);

create index if not exists se_timesheet_signatures_month_idx
  on public.se_timesheet_signatures (service_month);

alter table public.se_timesheet_signatures enable row level security;
revoke all on table public.se_timesheet_signatures from anon, authenticated;
grant all on table public.se_timesheet_signatures to service_role;
grant select on table public.se_timesheet_signatures to authenticated;

drop policy if exists "se_timesheet_signatures_select_staff" on public.se_timesheet_signatures;
create policy "se_timesheet_signatures_select_staff"
  on public.se_timesheet_signatures for select to authenticated
  using (public.auth_user_has_staff_role());

comment on table public.se_timesheet_signatures is
  'Participant/guardian signatures for Traditional SE monthly timesheets (service_month = first of month).';

comment on column public.se_timesheet_signatures.service_month is
  'First calendar day of the service month (YYYY-MM-01).';

-- ============================================
-- SE TIMESHEET EMAIL SIGNING ALLOWANCES
-- ============================================

create table if not exists public.se_timesheet_email_signing_allowances (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  service_month date not null,
  allowed_by uuid not null references public.profiles (id) on delete cascade,
  allowed_at timestamptz not null default now(),
  unique (client_id, service_month)
);

create index if not exists se_timesheet_email_signing_allowances_month_idx
  on public.se_timesheet_email_signing_allowances (service_month);

alter table public.se_timesheet_email_signing_allowances enable row level security;
revoke all on table public.se_timesheet_email_signing_allowances from anon, authenticated;
grant all on table public.se_timesheet_email_signing_allowances to service_role;
grant select on table public.se_timesheet_email_signing_allowances to authenticated;

drop policy if exists "se_timesheet_email_signing_allowances_select_staff"
  on public.se_timesheet_email_signing_allowances;
create policy "se_timesheet_email_signing_allowances_select_staff"
  on public.se_timesheet_email_signing_allowances for select to authenticated
  using (public.auth_user_has_staff_role());

comment on table public.se_timesheet_email_signing_allowances is
  'Allows email-based SE timesheet signing for a client/month. Only super_admin may insert via app (enforced in API).';

-- ============================================
-- REPORT JOBS: expand report_type check
-- formal_report_submissions.report_type_slug has no CHECK constraint
-- (free-text slug); only report_jobs.report_type needs expansion.
-- ============================================

do $$
declare
  con_name text;
begin
  if to_regclass('public.report_jobs') is null then
    return;
  end if;

  select c.conname into con_name
  from pg_constraint c
  join pg_class rel on rel.oid = c.conrelid
  join pg_namespace n on n.oid = rel.relnamespace
  where n.nspname = 'public'
    and rel.relname = 'report_jobs'
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) ilike '%report_type%'
  limit 1;

  if con_name is not null then
    execute format('alter table public.report_jobs drop constraint %I', con_name);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'report_jobs_report_type_check'
      and conrelid = 'public.report_jobs'::regclass
  ) then
    alter table public.report_jobs
      add constraint report_jobs_report_type_check
      check (
        report_type in (
          'seMonthly',
          'vpr',
          'jtsgvmr',
          'evf',
          'jtsgtsvs',
          'intakeForms',
          'seMonthly2027',
          'seTimeSheet'
        )
      );
  end if;
end $$;
