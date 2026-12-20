-- Rollback for the journal app developer candidate. Removes only objects created by apply.sql.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

drop trigger if exists minuta_journal_app_install_lifecycle_v234 on public.journal_apps_v209;

drop function if exists public.get_minuta_journal_app_stats_v234(uuid,date,date);
drop function if exists public.revoke_minuta_journal_app_developer_v234(uuid,uuid,uuid);
drop function if exists public.assign_minuta_journal_app_developer_v234(uuid,uuid,uuid);
drop function if exists public.record_minuta_journal_app_event_v234(uuid,uuid,text,date);
drop function if exists public.journal_app_install_lifecycle_v234();

drop table if exists public.minuta_journal_app_events_v234;
drop table if exists public.minuta_journal_app_developers_v234;
commit;
