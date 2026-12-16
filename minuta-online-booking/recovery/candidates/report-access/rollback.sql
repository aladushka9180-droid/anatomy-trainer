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
drop function public.record_minuta_report_file(uuid,uuid,date,date,uuid,uuid,text,text,text,text);
drop function public.list_minuta_report_files(uuid,bigint);
drop index public.minuta_report_file_request_key;
commit;
