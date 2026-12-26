-- Execute via psql -X -v ON_ERROR_STOP=1 -f on a disposable restored database only.
\set ON_ERROR_STOP on
do $guard$
begin
  if current_database()<>'eldion_rehearsal' or current_user<>'postgres'
    or current_setting('cron.launch_active_jobs')<>'off'
    or current_setting('max_worker_processes')<>'0' or inet_client_addr() is not null
    or to_regclass('public.staff_shift_week_copy_receipts') is not null
    or exists (select from pg_proc where pronamespace='public'::regnamespace
      and proname in ('copy_minuta_staff_shift_week','preview_minuta_staff_shift_week_copy','minuta_shift_week_copy_plan_v195'))
  then raise exception 'copy_week_wrong_baseline'; end if;
end $guard$;
create temp view schedule_counts as
select (select count(*) from public.staff_location_shifts) shifts,
       (select count(*) from public.staff_absences) absences,
       (select count(*) from public.staff_schedule_audit_log) audit,
       (select count(*) from public.bookings) bookings;
create temp table before_copy as table schedule_counts;
\ir ../supabase-migration-v195.sql
\ir shift-week-copy-installed.sql
create temp table receipt_identity as select 'public.staff_shift_week_copy_receipts'::regclass::oid as id;
\ir ../supabase-migration-v195-rollback.sql
do $rolled$
begin
  if exists (select from pg_proc where pronamespace='public'::regnamespace
    and proname in ('copy_minuta_staff_shift_week','preview_minuta_staff_shift_week_copy','minuta_shift_week_copy_plan_v195'))
    or exists (select from public.staff_shift_week_copy_receipts)
    or exists (table schedule_counts except table before_copy)
  then raise exception 'copy_week_rollback_failed'; end if;
end $rolled$;
\ir ../supabase-migration-v195.sql
\ir shift-week-copy-installed.sql
do $reapplied$
begin
  if (select id from receipt_identity)<>'public.staff_shift_week_copy_receipts'::regclass::oid
    or exists (select from public.staff_shift_week_copy_receipts)
    or exists (table schedule_counts except table before_copy)
  then raise exception 'copy_week_reapply_failed'; end if;
end $reapplied$;
