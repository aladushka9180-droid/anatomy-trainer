begin;
set local search_path=pg_catalog;
set local lock_timeout='3s';
set local statement_timeout='20s';
select pg_advisory_xact_lock(hashtextextended('minuta_v201',0));

-- NULL means organization-wide or unknown. Never infer a branch from a person's current assignment.
alter table public.financial_manual_expenses_v163
  add column if not exists location_id uuid references public.locations(id) on delete restrict;
-- Stale input is a business conflict, not a transaction that can succeed on retry.

do $upgrade$
declare
  fn constant regprocedure:='public.move_minuta_team_booking_v104(uuid,uuid,uuid,uuid,uuid,date,time,uuid,uuid,date,time)'::regprocedure;
  actual text;
begin
  select md5(replace(prosrc,E'\r','')) into strict actual from pg_proc where oid=fn;
  if actual='2754a46fbfa0266fea99c66c699e175f' then return; end if;
  if actual<>'fd44e05282b0ea64361f7e7b6c65c64b' then raise exception 'v201_unexpected_move_minuta_team_booking_v104'; end if;
  execute replace(replace(pg_get_functiondef(fn),E'\r',''),
    replace($old$errcode='40001',message='team_booking_changed'$old$,E'\r',''),
    replace($new$errcode='PT409',message='team_booking_changed'$new$,E'\r',''));
  if (select md5(replace(prosrc,E'\r','')) from pg_proc where oid=fn) is distinct from '2754a46fbfa0266fea99c66c699e175f' then
    raise exception 'v201_failed_move_minuta_team_booking_v104';
  end if;
end $upgrade$;

do $upgrade$
declare
  fn constant regprocedure:='public.minuta_finance_event_rows_v163(uuid,timestamptz,timestamptz,uuid)'::regprocedure;
  actual text;
begin
  select md5(replace(prosrc,E'\r','')) into strict actual from pg_proc where oid=fn;
  if actual='eb94d6b0217f318dd6afdd00e1c6417f' then return; end if;
  if actual<>'f3a1722dab47096327201a2d25986beb' then raise exception 'v201_unexpected_minuta_finance_event_rows_v163'; end if;
  execute replace(replace(pg_get_functiondef(fn),E'\r',''),
    replace($old$case when event.base_operation_type='visit_service' and visit_booking.id is not null
        then (visit_booking.booking_date+visit_booking.booking_time)
          at time zone organization_context.timezone
        when event.event_operation_type<>'reversal'$old$,E'\r',''),
    replace($new$case when event.event_operation_type<>'reversal'$new$,E'\r',''));
  if (select md5(replace(prosrc,E'\r','')) from pg_proc where oid=fn) is distinct from 'eb94d6b0217f318dd6afdd00e1c6417f' then
    raise exception 'v201_failed_minuta_finance_event_rows_v163';
  end if;
end $upgrade$;

-- Reuse the pinned rules for access, money, idempotency and paging.
do $specialize$
declare
  body text;
  existing regprocedure:=to_regprocedure('public.record_minuta_branch_expense_v201(uuid,uuid,text,text,bigint,uuid,date,uuid,uuid,uuid)');
begin
  select replace(prosrc,E'\r','') into strict body from pg_proc
    where oid='public.record_minuta_manual_expense_v163(uuid,uuid,text,text,bigint,uuid,date,uuid,uuid)'::regprocedure;
  if md5(body)<>'3f56c2d8a2bd509d98639c09a0bdaaf1' then raise exception 'v201_unexpected_record_minuta_manual_expense_v163'; end if;
  body:=replace(body,replace($old$p_occurred_on,v_timezone,p_performer$old$,E'\r',''),replace($new$p_occurred_on,v_timezone,p_performer,p_location$new$,E'\r',''));
  body:=replace(body,replace($old$v_actor:=public.require_minuta_financial_manager_v129(p_organization);$old$,E'\r',''),replace($new$v_actor:=public.require_minuta_financial_manager_v129(p_organization);
  if p_location is null or not exists(select 1 from public.locations l where l.organization_id=p_organization
      and l.id=p_location and l.active) then
    raise exception using errcode='42501',message='branch_access_denied';
  end if;$new$,E'\r',''));
  body:=replace(body,replace($old$request_id,request_fingerprint,created_by$old$,E'\r',''),replace($new$request_id,request_fingerprint,created_by,location_id$new$,E'\r',''));
  body:=replace(body,replace($old$p_request_id,v_fingerprint,v_actor$old$,E'\r',''),replace($new$p_request_id,v_fingerprint,v_actor,p_location$new$,E'\r',''));
  if md5(body)<>'b9ee59949b203c09c3c74f31c6a1d5dc' then raise exception 'v201_invalid_record_minuta_branch_expense_v201'; end if;
  if existing is null then
    execute format($def$create function public.record_minuta_branch_expense_v201(p_organization uuid,p_category uuid,p_source_label text,p_title text,p_amount_minor bigint,p_payment_account uuid,p_occurred_on date,p_performer uuid,p_request_id uuid,p_location uuid)
      returns jsonb language plpgsql volatile security definer set search_path='' as %L$def$,body);
  elsif (select prosrc from pg_proc where oid=existing) is distinct from body then
    raise exception 'v201_existing_record_minuta_branch_expense_v201';
  end if;
end $specialize$;
revoke all on function public.record_minuta_branch_expense_v201(uuid,uuid,text,text,bigint,uuid,date,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.record_minuta_branch_expense_v201(uuid,uuid,text,text,bigint,uuid,date,uuid,uuid,uuid) to authenticated;

-- Reuse the pinned rules for access, money, idempotency and paging.
do $specialize$
declare
  body text;
  existing regprocedure:=to_regprocedure('public.minuta_branch_finance_v201(uuid,date,date,uuid,integer,timestamptz,text,uuid)');
begin
  select replace(prosrc,E'\r','') into strict body from pg_proc
    where oid='public.get_minuta_finance_screen_v163(uuid,date,date,uuid,integer,timestamptz,text)'::regprocedure;
  if md5(body)<>'146577093482ccc1d4af443b2dd17313' then raise exception 'v201_unexpected_get_minuta_finance_screen_v163'; end if;
  body:=replace(body,replace($old$where booking.organization_id=p_organization and booking.status$old$,E'\r',''),replace($new$where booking.organization_id=p_organization and booking.location_id=p_location and booking.status$new$,E'\r',''));
  body:=replace(body,replace($old$where visit.organization_id=p_organization and visit.operation_type$old$,E'\r',''),replace($new$where booking.location_id=p_location and visit.organization_id=p_organization and visit.operation_type$new$,E'\r',''));
  body:=replace(body,replace($old$'organization_id',p_organization,'currency','RUB','timezone',v_timezone$old$,E'\r',''),replace($new$'organization_id',p_organization,'currency','RUB','timezone',v_timezone,
    'location_id',p_location,'location_name',(select name from public.locations where id=p_location and organization_id=p_organization),
    'date_basis','operations'$new$,E'\r',''));
  body:=replace(body,replace($old$select * from public.minuta_finance_event_rows_v163(
      p_organization,v_period_start,v_period_end,p_performer
    )
    union all
    select * from unposted_outcome_events$old$,E'\r',''),replace($new$-- Only ledger postings are money. Visit statistics and debt retain the visit date.
    select e.* from public.minuta_finance_event_rows_v163(
      p_organization,v_period_start,v_period_end,p_performer
    ) e
    join public.financial_transactions t on t.id=e.transaction_id and t.organization_id=p_organization
    join public.financial_transactions base on base.id=coalesce(t.reversal_of,t.id) and base.organization_id=p_organization
    left join public.financial_manual_expenses_v163 manual
      on base.source_type='financial_expense_source' and manual.expense_source_id=base.source_id and manual.organization_id=p_organization
    left join public.financial_debt_settlement_sources debt
      on base.source_type='financial_debt_settlement_source' and debt.id=base.source_id and debt.organization_id=p_organization
    left join public.financial_transactions paid on paid.id=debt.visit_transaction_id and paid.organization_id=p_organization
    left join public.commercial_sale_refunds refund
      on base.source_type='commercial_sale_refund' and refund.id=base.source_id and refund.organization_id=p_organization
    left join public.commercial_sales sale
      on sale.organization_id=p_organization and sale.id=case when base.source_type='commercial_sale' then base.source_id else refund.sale_id end
    left join public.bookings b on b.organization_id=p_organization and b.id=case
      when base.source_type='booking_outcome' then base.source_id
      when paid.source_type='booking_outcome' then paid.source_id else sale.booking_id end
    left join public.financial_payroll_payment_sources pay
      on base.source_type='financial_payroll_payment_source' and pay.id=base.source_id and pay.organization_id=p_organization
    left join public.financial_payroll_accrual_sources accrual on accrual.id=pay.accrual_source_id and accrual.organization_id=p_organization
    left join public.payroll_periods period on period.id=accrual.period_id and period.organization_id=p_organization
    where coalesce(b.location_id,manual.location_id,period.location_id)=p_location$new$,E'\r',''));
  if md5(body)<>'a585bac5de5d1aa837b5cce774ab1834' then raise exception 'v201_invalid_minuta_branch_finance_v201'; end if;
  if existing is null then
    execute format($def$create function public.minuta_branch_finance_v201(p_organization uuid,p_start date,p_end date,p_performer uuid,p_limit integer,p_before_occurred_at timestamptz,p_before_key text,p_location uuid)
      returns jsonb language plpgsql stable security definer set search_path='' as %L$def$,body);
  elsif (select prosrc from pg_proc where oid=existing) is distinct from body then
    raise exception 'v201_existing_minuta_branch_finance_v201';
  end if;
end $specialize$;
revoke all on function public.minuta_branch_finance_v201(uuid,date,date,uuid,integer,timestamptz,text,uuid) from public,anon,authenticated,service_role;


do $upgrade$
declare
  fn constant regprocedure:='public.get_minuta_statistics_branch_candidate(uuid,date,date,uuid,uuid,text,integer,jsonb)'::regprocedure;
  actual text;
begin
  select md5(replace(prosrc,E'\r','')) into strict actual from pg_proc where oid=fn;
  if actual='bbc69b605eecc2efa0d92ba5a0481f87' then return; end if;
  if actual<>'3018850654cfed684dc1f904246de77b' then raise exception 'v201_unexpected_get_minuta_statistics_branch_candidate'; end if;
  execute replace(replace(pg_get_functiondef(fn),E'\r',''),
    replace($old$return jsonb_build_object('contract','s10-branch-v1','scope',scope,'source',p_source,'available',false,'data',null,'reason','ledger_expenses_have_no_location_attribution');$old$,E'\r',''),
    replace($new$data:=public.minuta_branch_finance_v201(p_organization,p_start,p_end,p_performer,least(p_limit,100),legacy_before_time,legacy_before_key,p_location);$new$,E'\r',''));
  if (select md5(replace(prosrc,E'\r','')) from pg_proc where oid=fn) is distinct from 'bbc69b605eecc2efa0d92ba5a0481f87' then
    raise exception 'v201_failed_get_minuta_statistics_branch_candidate';
  end if;
end $upgrade$;
notify pgrst,'reload schema';
commit;
