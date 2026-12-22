-- Rollback for the journal app developer candidate. Removes only objects created by apply.sql.
-- Under lock_timeout the candidate tables are locked first, so no developer link or event
-- can appear between the emptiness check and the drop. Any developer link or event
-- (including an install recorded by the lifecycle trigger) stops the rollback with
-- journal_app_developer_data_retention_hold.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

do $guard$
declare v_bad boolean;
begin
  if to_regclass('public.minuta_journal_app_events_v234') is not null then
    execute 'lock table public.minuta_journal_app_events_v234 in access exclusive mode';
    execute 'select exists(select 1 from public.minuta_journal_app_events_v234)' into v_bad;
    if v_bad then raise exception using errcode='55000',message='journal_app_developer_data_retention_hold'; end if;
  end if;
  if to_regclass('public.minuta_journal_app_developers_v234') is not null then
    execute 'lock table public.minuta_journal_app_developers_v234 in access exclusive mode';
    execute 'select exists(select 1 from public.minuta_journal_app_developers_v234)' into v_bad;
    if v_bad then raise exception using errcode='55000',message='journal_app_developer_data_retention_hold'; end if;
  end if;
end $guard$;

drop trigger if exists minuta_journal_app_install_lifecycle_v234 on public.journal_apps_v209;
drop function if exists public.get_minuta_journal_app_developer_reports_v234();
drop function if exists public.list_minuta_journal_app_developers_v234(uuid,uuid);
drop function if exists public.get_minuta_journal_app_stats_v234(uuid,date,date);
drop function if exists public.revoke_minuta_journal_app_developer_v234(uuid,uuid,uuid);
drop function if exists public.assign_minuta_journal_app_developer_v234(uuid,uuid,uuid);
drop function if exists public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text);
drop function if exists public.record_minuta_journal_app_event_v234(uuid,uuid,text,date);
drop function if exists public.journal_app_install_lifecycle_v234();
drop table if exists public.minuta_journal_app_events_v234;
drop table if exists public.minuta_journal_app_developers_v234;
commit;
