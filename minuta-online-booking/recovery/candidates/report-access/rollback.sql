-- Synthetic or restored database only. Preserve every issued receipt and v110 access log.
begin;
set local lock_timeout='2s';
lock table public.minuta_personal_data_access_log in share row exclusive mode;
do $guard$
begin
  if exists (select 1 from public.minuta_personal_data_access_log where subject_type='booking_report_file')
  then raise exception 'report_file_history_present'; end if;
end
$guard$;
-- Keep file requests out of the v110 administrative summary, including its 20-row window.
do $compat$
declare
  target regprocedure:='public.get_minuta_data_governance_workspace_v110(uuid)'::regprocedure;
  definition text;
begin
  if (select encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') from pg_proc where oid=target)
     is distinct from 'c2732674ac8ad61829613567b2dc271c1173b9397bb45064daa7a30bd696f447' then raise exception 'unexpected_v110_workspace'; end if;
  definition:=pg_get_functiondef(target);
  execute replace(definition,$old$from public.minuta_personal_data_access_log where organization_id=p_organization and subject_type<>'booking_report_file' order by$old$,$new$from public.minuta_personal_data_access_log where organization_id=p_organization order by$new$);
  if (select encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') from pg_proc where oid=target)
     is distinct from '0f88d6ca3c2249c3fc6036775be0e70bace8ccca0d8d24e88fad26a6eefb7182' then raise exception 'v110_summary_guard_failed'; end if;
end
$compat$;

drop function public.record_minuta_report_file(uuid,uuid,date,date,uuid,uuid,text,text,text,text,uuid);
drop function public.list_minuta_report_files(uuid,bigint);
drop index public.minuta_report_file_request_key;
commit;
