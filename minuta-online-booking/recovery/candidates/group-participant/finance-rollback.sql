-- Offline-only rollback before ANY new group source/terms data. Never erase money history.
begin;
set local lock_timeout='10s';
lock table public.group_participant_terms_candidate,public.group_finance_sources_candidate in access exclusive mode;
do $$ begin
 if exists(select 1 from public.group_participant_terms_candidate) or exists(select 1 from public.group_finance_sources_candidate)
  or exists(select 1 from public.financial_transactions where source_type='group_finance_source') then
  raise exception using errcode='55000',message='group_candidate_rollback_requires_empty_sources';end if;
end $$;
do $$ declare item record;begin
 if (select count(*) from public.group_finance_original_functions_candidate) not in(1,2)
  then raise exception 'group_finance_missing_original_projection';end if;
 for item in select * from public.group_finance_original_functions_candidate loop
  if not exists(select 1 from pg_proc where oid=to_regprocedure(item.identity) and md5(prosrc)=item.applied_md5)
   then raise exception 'group_finance_unknown_applied_projection';end if;
  execute item.definition;
 end loop;
end $$;
do $$ declare item record;begin
 if (select count(*) from public.group_finance_original_checks_candidate)<>3 then raise exception 'group_candidate_missing_original_checks';end if;
 for item in select * from public.group_finance_original_checks_candidate loop
  if not exists(select 1 from pg_constraint where conrelid='public.financial_transactions'::regclass and conname=item.name and pg_get_constraintdef(oid)=item.applied_definition) then raise exception 'group_candidate_unknown_applied_check';end if;
  execute format('alter table public.financial_transactions drop constraint %I',item.name);
  execute format('alter table public.financial_transactions add constraint %I %s',item.name,item.definition);
 end loop;
end $$;
drop function public.record_group_finance_candidate(uuid,uuid,text,bigint,uuid,uuid,integer,uuid);
drop function public.group_finance_cash_rows_candidate(uuid,timestamptz,timestamptz,uuid);
drop table public.group_finance_original_functions_candidate,public.group_finance_sources_candidate,public.group_participant_terms_candidate,public.group_finance_original_checks_candidate;
commit;
