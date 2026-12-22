-- Legacy standalone reports DB: expand report_jobs.report_type check for GVRA SE 2027.
-- Production schema changes live in ../../../../supabase/migrations/; this mirrors the
-- report_type constraint only for the historical v2 reports project.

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
