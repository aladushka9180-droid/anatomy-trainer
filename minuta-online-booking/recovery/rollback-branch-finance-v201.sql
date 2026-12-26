begin;
set local search_path=pg_catalog;
set local lock_timeout='3s';
set local statement_timeout='20s';
select pg_advisory_xact_lock(hashtextextended('minuta_v201',0));

do $upgrade$
declare
  fn constant regprocedure:='public.get_minuta_statistics_branch_candidate(uuid,date,date,uuid,uuid,text,integer,jsonb)'::regprocedure;
  actual text;
begin
  select md5(replace(prosrc,E'\r','')) into strict actual from pg_proc where oid=fn;
  if actual='3018850654cfed684dc1f904246de77b' then return; end if;
  if actual<>'bbc69b605eecc2efa0d92ba5a0481f87' then raise exception 'v201_unexpected_get_minuta_statistics_branch_candidate'; end if;
  execute replace(replace(pg_get_functiondef(fn),E'\r',''),
    replace($old$data:=public.minuta_branch_finance_v201(p_organization,p_start,p_end,p_performer,least(p_limit,100),legacy_before_time,legacy_before_key,p_location);$old$,E'\r',''),
    replace($new$return jsonb_build_object('contract','s10-branch-v1','scope',scope,'source',p_source,'available',false,'data',null,'reason','ledger_expenses_have_no_location_attribution');$new$,E'\r',''));
  if (select md5(replace(prosrc,E'\r','')) from pg_proc where oid=fn) is distinct from '3018850654cfed684dc1f904246de77b' then
    raise exception 'v201_failed_get_minuta_statistics_branch_candidate';
  end if;
end $upgrade$;

do $undo$
begin
  if exists(select from pg_proc where oid=to_regprocedure('public.minuta_branch_finance_v201(uuid,date,date,uuid,integer,timestamptz,text,uuid)') and md5(prosrc)<>'a585bac5de5d1aa837b5cce774ab1834') then
    raise exception 'v201_modified_minuta_branch_finance_v201';
  end if;
end $undo$;
drop function if exists public.minuta_branch_finance_v201(uuid,date,date,uuid,integer,timestamptz,text,uuid);

do $undo$
begin
  if exists(select from pg_proc where oid=to_regprocedure('public.record_minuta_branch_expense_v201(uuid,uuid,text,text,bigint,uuid,date,uuid,uuid,uuid)') and md5(prosrc)<>'b9ee59949b203c09c3c74f31c6a1d5dc') then
    raise exception 'v201_modified_record_minuta_branch_expense_v201';
  end if;
end $undo$;
drop function if exists public.record_minuta_branch_expense_v201(uuid,uuid,text,text,bigint,uuid,date,uuid,uuid,uuid);

do $upgrade$
declare
  fn constant regprocedure:='public.minuta_finance_event_rows_v163(uuid,timestamptz,timestamptz,uuid)'::regprocedure;
  actual text;
begin
  select md5(replace(prosrc,E'\r','')) into strict actual from pg_proc where oid=fn;
  if actual='f3a1722dab47096327201a2d25986beb' then return; end if;
  if actual<>'eb94d6b0217f318dd6afdd00e1c6417f' then raise exception 'v201_unexpected_minuta_finance_event_rows_v163'; end if;
  execute replace(replace(pg_get_functiondef(fn),E'\r',''),
    replace($old$case when event.event_operation_type<>'reversal'$old$,E'\r',''),
    replace($new$case when event.base_operation_type='visit_service' and visit_booking.id is not null
        then (visit_booking.booking_date+visit_booking.booking_time)
          at time zone organization_context.timezone
        when event.event_operation_type<>'reversal'$new$,E'\r',''));
  if (select md5(replace(prosrc,E'\r','')) from pg_proc where oid=fn) is distinct from 'f3a1722dab47096327201a2d25986beb' then
    raise exception 'v201_failed_minuta_finance_event_rows_v163';
  end if;
end $upgrade$;

do $upgrade$
declare
  fn constant regprocedure:='public.move_minuta_team_booking_v104(uuid,uuid,uuid,uuid,uuid,date,time,uuid,uuid,date,time)'::regprocedure;
  actual text;
begin
  select md5(replace(prosrc,E'\r','')) into strict actual from pg_proc where oid=fn;
  if actual='fd44e05282b0ea64361f7e7b6c65c64b' then return; end if;
  if actual<>'2754a46fbfa0266fea99c66c699e175f' then raise exception 'v201_unexpected_move_minuta_team_booking_v104'; end if;
  execute replace(replace(pg_get_functiondef(fn),E'\r',''),
    replace($old$errcode='PT409',message='team_booking_changed'$old$,E'\r',''),
    replace($new$errcode='40001',message='team_booking_changed'$new$,E'\r',''));
  if (select md5(replace(prosrc,E'\r','')) from pg_proc where oid=fn) is distinct from 'fd44e05282b0ea64361f7e7b6c65c64b' then
    raise exception 'v201_failed_move_minuta_team_booking_v104';
  end if;
end $upgrade$;

-- Preserve all recorded locations, including on reapply. Do not drop or rewrite ledger data.
notify pgrst,'reload schema';
commit;
