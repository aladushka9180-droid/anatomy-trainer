begin;
set local lock_timeout='10s';set local statement_timeout='2min';
do $guard$ begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.has_organization_role(uuid,text[])') and prosecdef=true and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres' and md5(replace(prosrc,chr(13),''))='d98bad87f89a5116b9c4df99c197419d') then raise exception using errcode='55000',message='group_candidate_unknown_has_organization_role'; end if;
if not exists(select 1 from pg_proc where oid=to_regprocedure('public.write_minuta_group_booking_audit(uuid,text,uuid,uuid,jsonb)') and prosecdef=true and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres' and md5(replace(prosrc,chr(13),''))='b6342a87fa3d7c9bc0803f4a52c9ae5d') then raise exception using errcode='55000',message='group_candidate_unknown_write_minuta_group_booking_audit'; end if;
if not exists(select 1 from pg_proc where oid=to_regprocedure('public.minuta_financial_sha256_v129(jsonb)') and prosecdef=true and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres' and md5(replace(prosrc,chr(13),''))='26f49f82a4daaf51851d1d6425396496') then raise exception using errcode='55000',message='group_candidate_unknown_minuta_financial_sha256_v129'; end if;
if not exists(select 1 from pg_proc where oid=to_regprocedure('public.require_minuta_financial_manager_v129(uuid)') and prosecdef=true and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres' and md5(replace(prosrc,chr(13),''))='9953a969721cc05ff3758c88d5a1fc0d') then raise exception using errcode='55000',message='group_candidate_unknown_require_minuta_financial_manager_v129'; end if;
if not exists(select 1 from pg_proc where oid=to_regprocedure('public.protect_minuta_financial_ledger_v129()') and prosecdef=true and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres' and md5(replace(prosrc,chr(13),''))='59c6cdeea66ceaafc1911c56b126e5da') then raise exception using errcode='55000',message='group_candidate_unknown_protect_minuta_financial_ledger_v129'; end if;
if not exists(select 1 from pg_proc where oid=to_regprocedure('public.assert_minuta_financial_transaction_balanced_v129()') and prosecdef=true and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres' and md5(replace(prosrc,chr(13),''))='0bdf3b0983610a8954db719efbc6a18e') then raise exception using errcode='55000',message='group_candidate_unknown_assert_minuta_financial_transaction_balanced_v129'; end if;
if not exists(select 1 from pg_proc where oid=to_regprocedure('public.assert_minuta_financial_postings_balanced_v129()') and prosecdef=true and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres' and md5(replace(prosrc,chr(13),''))='200c79408d6dce205b79168c17426a3b') then raise exception using errcode='55000',message='group_candidate_unknown_assert_minuta_financial_postings_balanced_v129'; end if;
 if to_regclass('public.group_booking_events') is null or to_regclass('public.group_booking_participants') is null
  or to_regclass('public.financial_transactions') is null or to_regclass('public.financial_postings') is null then
  raise exception using errcode='55000',message='group_candidate_missing_schema';end if;
end $guard$;
do $state$ declare item record;begin
 for item in select unnest(array['group_booking_events','group_booking_participants','group_booking_audit_log','financial_transactions','financial_postings']) name loop
  if not exists(select 1 from pg_class where oid=to_regclass('public.'||item.name) and relrowsecurity) then raise exception 'group_candidate_unknown_rls:%',item.name;end if;
 end loop;
 if (select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and (
  (tgrelid='public.financial_transactions'::regclass and tgname='financial_transactions_immutable_v129' and tgtype=27 and tgfoid='public.protect_minuta_financial_ledger_v129()'::regprocedure)
  or (tgrelid='public.financial_postings'::regclass and tgname='financial_postings_immutable_v129' and tgtype=27 and tgfoid='public.protect_minuta_financial_ledger_v129()'::regprocedure)
  or (tgrelid='public.financial_transactions'::regclass and tgname='financial_transactions_balanced_v129' and tgtype=21 and tgdeferrable and tginitdeferred and tgfoid='public.assert_minuta_financial_transaction_balanced_v129()'::regprocedure)
  or (tgrelid='public.financial_postings'::regclass and tgname='financial_postings_balanced_v129' and tgtype=29 and tgdeferrable and tginitdeferred and tgfoid='public.assert_minuta_financial_postings_balanced_v129()'::regprocedure)))<>4 then raise exception 'group_candidate_unknown_ledger_triggers';end if;
end $state$;
create temporary table group_expected_finance_constraints(operation_type text,source_type text,reversal_of uuid,source_id uuid) on commit drop;
alter table group_expected_finance_constraints
  add constraint financial_transactions_operation_v147_check check(operation_type in(
    'visit_service','commercial_sale','commercial_refund','supplier_expense_accrual','supplier_expense_payment',
    'customer_debt_settlement','payroll_accrual','payroll_payment','payroll_advance','payroll_advance_offset','reversal'
  )),
  add constraint financial_transactions_source_v147_check check(source_type in(
    'booking_outcome','commercial_sale','commercial_sale_refund','financial_expense_source','financial_debt_settlement_source',
    'financial_payroll_accrual_source','financial_payroll_payment_source','financial_payroll_advance_source',
    'financial_payroll_advance_offset','financial_transaction'
  )),
  add constraint financial_transactions_shape_v147_check check(
    (operation_type='visit_service' and source_type='booking_outcome' and reversal_of is null)
    or (operation_type='commercial_sale' and source_type='commercial_sale' and reversal_of is null)
    or (operation_type='commercial_refund' and source_type='commercial_sale_refund' and reversal_of is null)
    or (operation_type in('supplier_expense_accrual','supplier_expense_payment') and source_type='financial_expense_source' and reversal_of is null)
    or (operation_type='customer_debt_settlement' and source_type='financial_debt_settlement_source' and reversal_of is null)
    or (operation_type='payroll_accrual' and source_type='financial_payroll_accrual_source' and reversal_of is null)
    or (operation_type='payroll_payment' and source_type='financial_payroll_payment_source' and reversal_of is null)
    or (operation_type='payroll_advance' and source_type='financial_payroll_advance_source' and reversal_of is null)
    or (operation_type='payroll_advance_offset' and source_type='financial_payroll_advance_offset' and reversal_of is null)
    or (operation_type='reversal' and source_type='financial_transaction' and reversal_of is not null and source_id=reversal_of)
  );

create table public.group_finance_original_checks_candidate(name text primary key,definition text not null,applied_definition text);
alter table public.group_finance_original_checks_candidate enable row level security;
revoke all on public.group_finance_original_checks_candidate from public,anon,authenticated,service_role;
do $checks$ declare item record; new_shape text:=$shape$(operation_type in('group_complete_and_accrue','group_receipt','group_refund') and source_type='group_finance_source' and reversal_of is null)$shape$;
begin
 if (select count(*) from pg_constraint where conrelid='public.financial_transactions'::regclass and contype='c' and (pg_get_constraintdef(oid) like '%operation_type%' or pg_get_constraintdef(oid) like '%source_type%'))<>3 then raise exception 'group_candidate_unknown_finance_checks';end if;
 for item in select expected.conname,pg_get_constraintdef(expected.oid) definition,actual.oid actual_oid from pg_constraint expected
  left join pg_constraint actual on actual.conrelid='public.financial_transactions'::regclass and actual.conname=expected.conname
  where expected.conrelid='group_expected_finance_constraints'::regclass loop
  if item.actual_oid is null or pg_get_constraintdef(item.actual_oid)<>item.definition or not (select convalidated from pg_constraint where oid=item.actual_oid) then raise exception 'group_candidate_unknown_finance_check:%',item.conname;end if;
  insert into public.group_finance_original_checks_candidate(name,definition) values(item.conname,item.definition);
  execute format('alter table public.financial_transactions drop constraint %I',item.conname);
  execute format('alter table public.financial_transactions add constraint %I check ((%s) or (%s))',item.conname,substring(item.definition from 7),new_shape);
  update public.group_finance_original_checks_candidate set applied_definition=(select pg_get_constraintdef(oid) from pg_constraint where conrelid='public.financial_transactions'::regclass and conname=item.conname) where name=item.conname;
 end loop;
end $checks$;
-- UNNUMBERED SOURCE CANDIDATE. Execute only through the generated guarded wrapper,
-- on an isolated synthetic database. No external charge, refund or delivery.
create table public.group_participant_terms_candidate (
 organization_id uuid not null,
 participant_id uuid not null,
 amount_minor bigint not null check(amount_minor between 0 and 1000000000),
 revision integer not null check(revision>0),
 primary key(organization_id,participant_id),
 foreign key(participant_id,organization_id) references public.group_booking_participants(id,organization_id) on delete restrict
);
create table public.group_finance_sources_candidate (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null,
 participant_id uuid not null, request_id uuid not null,
 command text not null check(command in('terms','complete_and_accrue','receipt','refund','void')),
 amount_minor bigint not null check(amount_minor between 0 and 1000000000),
 account_id uuid, reference_id uuid references public.group_finance_sources_candidate(id) on delete restrict,
 transaction_id uuid unique, fingerprint text not null check(fingerprint~'^[a-f0-9]{64}$'),
 receipt jsonb not null, created_by uuid references auth.users(id) on delete restrict,
 created_at timestamptz not null default now(), unique(organization_id,request_id),
 foreign key(participant_id,organization_id) references public.group_booking_participants(id,organization_id) on delete restrict,
 foreign key(transaction_id,organization_id) references public.financial_transactions(id,organization_id) on delete restrict,
 foreign key(account_id,organization_id) references public.financial_accounts(id,organization_id) on delete restrict,
 check((command='terms' and transaction_id is null) or (command<>'terms' and transaction_id is not null and amount_minor>0))
);
alter table public.group_participant_terms_candidate enable row level security;
alter table public.group_finance_sources_candidate enable row level security;
create policy group_terms_manager_read on public.group_participant_terms_candidate for select to authenticated
 using(public.has_organization_role(organization_id,array['owner','admin']::text[]));
create policy group_sources_manager_read on public.group_finance_sources_candidate for select to authenticated
 using(public.has_organization_role(organization_id,array['owner','admin']::text[]));
revoke all on public.group_participant_terms_candidate,public.group_finance_sources_candidate from public,anon,authenticated,service_role;
grant select on public.group_participant_terms_candidate,public.group_finance_sources_candidate to authenticated;
create trigger group_finance_sources_immutable before update or delete on public.group_finance_sources_candidate
 for each row execute function public.protect_minuta_financial_ledger_v129();

create function public.record_group_finance_candidate(
 p_organization uuid,p_participant uuid,p_command text,p_amount bigint,
 p_account uuid,p_reference uuid,p_version integer,p_request uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid:=auth.uid(); v_event_id uuid; v_event public.group_booking_events%rowtype;
 v_participant public.group_booking_participants%rowtype;
 v_terms public.group_participant_terms_candidate%rowtype;
 v_existing public.group_finance_sources_candidate%rowtype;
 v_active public.group_finance_sources_candidate%rowtype;
 v_reference public.group_finance_sources_candidate%rowtype;
 v_fingerprint text; v_source uuid:=gen_random_uuid(); v_transaction uuid;
 v_receivable uuid; v_revenue uuid; v_timezone text; v_end_at timestamptz; v_account public.financial_accounts%rowtype;
 v_net bigint; v_refunded bigint; v_receipt jsonb; v_revision integer;v_evidence jsonb;
begin
 if v_actor is null or not public.has_organization_role(p_organization,array['owner','admin']::text[]) then
  raise exception using errcode='42501',message='group_finance_manager_required'; end if;
 if p_organization is null or p_participant is null or p_request is null or p_command is null
  or p_command not in('terms','complete_and_accrue','receipt','refund','void')
  or p_amount is null or p_amount<0 or p_amount>1000000000 or p_version is null or p_version<0
  or (p_command<>'terms' and p_amount=0)
  or (p_command in('terms','complete_and_accrue','void') and p_account is not null)
  or (p_command in('receipt','refund') and p_account is null)
  or (p_command in('refund','void') and p_reference is null)
  or (p_command not in('refund','void') and p_reference is not null) then
  raise exception using errcode='22023',message='invalid_group_finance_command'; end if;
 -- Same financial lock namespace/order as the existing personal ledger.
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':financial-ledger',129));
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||p_request::text,129));
 -- Waiting for either financial lock must not preserve a revoked permission,
 -- including a terms-only write or the replay fast path.
 perform 1 from public.organization_memberships membership join public.organizations organization on organization.id=membership.organization_id
  where membership.organization_id=p_organization and membership.user_id=v_actor and membership.active
   and membership.role in('owner','admin') and organization.status='active' for share of membership,organization;
 if not found then raise exception using errcode='42501',message='group_finance_manager_required';end if;
 v_fingerprint:=public.minuta_financial_sha256_v129(jsonb_build_array(
  'group-finance-candidate-v1',v_actor,p_organization,p_participant,p_command,p_amount,p_account,p_reference,p_version,p_request));
 select * into v_existing from public.group_finance_sources_candidate
  where organization_id=p_organization and request_id=p_request;
 if found then
  if v_existing.fingerprint<>v_fingerprint then raise exception using errcode='23505',message='group_finance_request_conflict'; end if;
  return v_existing.receipt||jsonb_build_object('replayed',true);
 end if;
 select event_id into v_event_id from public.group_booking_participants where id=p_participant and organization_id=p_organization;
 if not found then raise exception using errcode='42501',message='group_finance_scope_denied'; end if;
 select * into v_event from public.group_booking_events where id=v_event_id and organization_id=p_organization for update;
 -- v80 participant status writer takes its participant row before the event
 -- advisory lock. Never wait here while holding the event row: soft removal
 -- may already hold that advisory lock and be waiting for this event.
 begin
  select * into v_participant from public.group_booking_participants where id=p_participant and organization_id=p_organization for update nowait;
 exception when lock_not_available then
  raise exception using errcode='55P03',message='group_participant_busy';
 end;
 if not found or v_participant.event_id<>v_event.id then raise exception using errcode='42501',message='group_finance_scope_denied'; end if;
 select * into v_terms from public.group_participant_terms_candidate where organization_id=p_organization and participant_id=p_participant for update;
 select * into v_active from public.group_finance_sources_candidate source
  where source.organization_id=p_organization and source.participant_id=p_participant and source.command='complete_and_accrue'
   and not exists(select 1 from public.financial_transactions reversal where reversal.organization_id=p_organization and reversal.reversal_of=source.transaction_id);
 select coalesce(sum(case when command='receipt' then amount_minor when command='refund' then -amount_minor else 0 end),0)
  into v_net from public.group_finance_sources_candidate where organization_id=p_organization and participant_id=p_participant;
 if p_command in('terms','complete_and_accrue','receipt') and (v_event.status='cancelled' or v_participant.status='cancelled') then
  raise exception using errcode='55000',message='group_service_cancelled'; end if;
 if p_command in('terms','complete_and_accrue','receipt') and p_version<>coalesce(v_terms.revision,0) then
  raise exception using errcode='40001',message='group_terms_changed'; end if;
 if p_command='terms' then
  if v_active.id is not null then raise exception using errcode='55000',message='void_group_charge_before_terms_change'; end if;
  v_revision:=coalesce(v_terms.revision,0)+1;
  insert into public.group_participant_terms_candidate(organization_id,participant_id,amount_minor,revision)
   values(p_organization,p_participant,p_amount,v_revision)
   on conflict(organization_id,participant_id) do update set amount_minor=excluded.amount_minor,revision=excluded.revision;
 else
  perform 1 from public.organization_finance_settings where organization_id=p_organization for update;
  perform public.require_minuta_financial_manager_v129(p_organization);
  if not coalesce((select enabled from public.organization_finance_settings where organization_id=p_organization),false) then
   raise exception using errcode='55000',message='finance_disabled'; end if;
  select id into v_receivable from public.financial_accounts where organization_id=p_organization and system_key='receivable' and active;
  select id into v_revenue from public.financial_accounts where organization_id=p_organization and system_key='service_revenue' and active;
  if v_receivable is null or v_revenue is null then raise exception using errcode='55000',message='financial_system_accounts_missing'; end if;
  if p_account is not null then
   -- An archived original account can receive its own bounded correction.
   -- It remains unavailable for a new receipt or an unrelated refund.
   select * into v_account from public.financial_accounts where id=p_account and organization_id=p_organization
    and (active or p_command='refund') for update;
   if not found or v_account.account_type not in('cash','bank') then raise exception using errcode='22023',message='group_account_unavailable'; end if;
  end if;
  if p_command='complete_and_accrue' then
   select timezone into v_timezone from public.locations where id=v_event.location_id and organization_id=p_organization;
   v_end_at:=(v_event.event_date+v_event.start_time+make_interval(mins=>v_event.duration_minutes)) at time zone v_timezone;
   if v_participant.status<>'attended' or v_timezone is null
    or v_end_at>now() then
    raise exception using errcode='55000',message='group_service_not_manually_completed'; end if;
   if v_terms.participant_id is null or v_terms.amount_minor<>p_amount then raise exception using errcode='40001',message='group_terms_changed'; end if;
   if v_active.id is not null then raise exception using errcode='23505',message='group_charge_already_posted'; end if;
   if p_amount<v_net then raise exception using errcode='22023',message='group_charge_below_retained_receipts'; end if;
  elsif p_command='receipt' then
   if v_active.id is null or p_amount>v_active.amount_minor-v_net then raise exception using errcode='22023',message='group_receipt_exceeds_posted_debt'; end if;
   select timezone into v_timezone from public.locations where id=v_event.location_id and organization_id=p_organization;
   v_end_at:=(v_event.event_date+v_event.start_time+make_interval(mins=>v_event.duration_minutes)) at time zone v_timezone;
   if v_participant.status<>'attended'
    or v_timezone is null or v_end_at>now()
    or (v_active.receipt->>'terms_revision') is distinct from v_terms.revision::text
    or (v_active.receipt->>'location_id') is distinct from v_event.location_id::text
    or (v_active.receipt->>'performer_id') is distinct from v_event.performer_id::text
    or (v_active.receipt->>'timezone') is distinct from v_timezone
    or (v_active.receipt->>'event_end_at')::timestamptz is distinct from v_end_at
    or (v_active.receipt->>'event_date') is distinct from v_event.event_date::text
    or (v_active.receipt->>'start_time') is distinct from v_event.start_time::text
    or (v_active.receipt->>'duration_minutes') is distinct from v_event.duration_minutes::text then
    raise exception using errcode='55000',message='group_completion_evidence_changed'; end if;
  else
   select * into v_reference from public.group_finance_sources_candidate where id=p_reference and organization_id=p_organization and participant_id=p_participant;
   if not found then raise exception using errcode='42501',message='group_finance_reference_denied'; end if;
   if p_command='void' then
    if v_reference.command<>'complete_and_accrue' or v_reference.id is distinct from v_active.id or p_amount<>v_reference.amount_minor then
     raise exception using errcode='22023',message='invalid_group_charge_void'; end if;
   else
    if v_reference.command<>'receipt' or p_account is distinct from v_reference.account_id then
     raise exception using errcode='22023',message='invalid_group_receipt_refund'; end if;
    if (v_event.status='cancelled' or v_participant.status='cancelled') and v_active.id is not null then
     raise exception using errcode='55000',message='void_cancelled_group_charge_before_refund'; end if;
    select coalesce(sum(amount_minor),0) into v_refunded from public.group_finance_sources_candidate
     where organization_id=p_organization and reference_id=p_reference and command='refund';
    if p_amount>v_reference.amount_minor-v_refunded then raise exception using errcode='22023',message='group_refund_exceeds_receipt'; end if;
   end if;
  end if;
  v_evidence:=jsonb_build_object('event_date',v_event.event_date,'start_time',v_event.start_time,'duration_minutes',v_event.duration_minutes,
   'location_id',v_event.location_id,'performer_id',v_event.performer_id,'timezone',v_timezone,'event_end_at',v_end_at);
  if p_command in('receipt','refund','void') then
   select jsonb_object_agg(key,value) into v_evidence from jsonb_each(case when p_command='receipt' then v_active.receipt else v_reference.receipt end)
    where key=any(array['event_date','start_time','duration_minutes','location_id','performer_id','timezone','event_end_at']);
  end if;
  insert into public.financial_transactions(organization_id,request_id,request_fingerprint,operation_type,source_type,source_id,source_fingerprint,reversal_of,occurred_at,explanation,created_by)
   values(p_organization,p_request,v_fingerprint,case when p_command='void' then 'reversal' else 'group_'||p_command end,
    case when p_command='void' then 'financial_transaction' else 'group_finance_source' end,
    case when p_command='void' then v_reference.transaction_id else v_source end,v_fingerprint,
    case when p_command='void' then v_reference.transaction_id else null end,now(),
    jsonb_build_object('schema','group-finance-candidate-v1','command',p_command,'participant_id',p_participant,
     'event_id',v_event.id,'terms_revision',v_terms.revision,'amount_minor',p_amount,'evidence_kind','staff_recorded',
     'completion_source','manual','reference_source_id',p_reference)||v_evidence,v_actor)
   returning id into v_transaction;
  if p_command='void' then
   insert into public.financial_postings(organization_id,transaction_id,account_id,side,amount_minor)
    select p_organization,v_transaction,account_id,case side when 'debit' then 'credit' else 'debit' end,amount_minor
     from public.financial_postings where transaction_id=v_reference.transaction_id;
  else
   insert into public.financial_postings(organization_id,transaction_id,account_id,side,amount_minor) values
    (p_organization,v_transaction,case when p_command='receipt' then p_account else v_receivable end,'debit',p_amount),
    (p_organization,v_transaction,case when p_command='complete_and_accrue' then v_revenue when p_command='receipt' then v_receivable else p_account end,'credit',p_amount);
  end if;
 end if;
 v_receipt:=jsonb_build_object('source_id',v_source,'organization_id',p_organization,'participant_id',p_participant,
  'request_id',p_request,'command',p_command,'amount_minor',p_amount,'transaction_id',v_transaction,
  'event_date',v_event.event_date,'start_time',v_event.start_time,'duration_minutes',v_event.duration_minutes,
  'location_id',v_event.location_id,'performer_id',v_event.performer_id,'timezone',v_timezone,'event_end_at',v_end_at,
  'terms_revision',coalesce(v_revision,v_terms.revision),'replayed',false)||coalesce(v_evidence,'{}'::jsonb);
 insert into public.group_finance_sources_candidate(id,organization_id,participant_id,request_id,command,amount_minor,account_id,reference_id,transaction_id,fingerprint,receipt,created_by)
  values(v_source,p_organization,p_participant,p_request,p_command,p_amount,p_account,p_reference,v_transaction,v_fingerprint,v_receipt,v_actor);
 perform public.write_minuta_group_booking_audit(p_organization,'group_finance_'||p_command,v_event.id,p_participant,v_receipt);
 return v_receipt;
end $$;
revoke all on function public.record_group_finance_candidate(uuid,uuid,text,bigint,uuid,uuid,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function public.record_group_finance_candidate(uuid,uuid,text,bigint,uuid,uuid,integer,uuid) to authenticated;

-- Only actual cash postings enter the financial screen. Accrual/void have no
-- cash movement; snapshots retain the original branch and performer on refund.
create function public.group_finance_cash_rows_candidate(
 p_organization uuid,p_period_start timestamptz,p_period_end timestamptz,p_performer uuid
) returns table(event_key text,transaction_id uuid,operation_type text,event_kind text,
 occurred_at timestamptz,flow_minor bigint,label text,category_id uuid,category_name text,
 performer_id uuid,entered_by_id uuid,source_kind text)
language sql stable security definer set search_path='' as $$
 select transaction.id::text||':income',transaction.id,transaction.operation_type,
  case when source.command='refund' then 'refund' else 'income' end,transaction.occurred_at,
  cash.amount_minor,case when source.command='refund' then 'Возврат за групповое занятие' else 'Оплата группового занятия' end,
  null::uuid,null::text,(source.receipt->>'performer_id')::uuid,transaction.created_by,transaction.operation_type
 from public.group_finance_sources_candidate source
 join public.financial_transactions transaction on transaction.id=source.transaction_id and transaction.organization_id=source.organization_id
  and transaction.source_type='group_finance_source' and transaction.source_id=source.id
  and transaction.operation_type='group_'||source.command
 join lateral(select sum(case posting.side when 'debit' then posting.amount_minor else -posting.amount_minor end)::bigint amount_minor
  from public.financial_postings posting join public.financial_accounts account on account.id=posting.account_id and account.organization_id=posting.organization_id
  where posting.transaction_id=transaction.id and posting.organization_id=source.organization_id
   and account.account_class='asset' and account.account_type in('cash','bank')) cash on cash.amount_minor<>0
 where source.organization_id=p_organization and source.command in('receipt','refund')
  and transaction.occurred_at>=p_period_start and transaction.occurred_at<p_period_end
  and (p_performer is null or (source.receipt->>'performer_id')::uuid=p_performer)
$$;
revoke all on function public.group_finance_cash_rows_candidate(uuid,timestamptz,timestamptz,uuid) from public,anon,authenticated,service_role;

create table public.group_finance_original_functions_candidate(identity text primary key,definition text not null,applied_md5 text);
alter table public.group_finance_original_functions_candidate enable row level security;
revoke all on public.group_finance_original_functions_candidate from public,anon,authenticated,service_role;
do $projection$ declare target regprocedure;body text;ddl text;begin
 target:='public.minuta_finance_event_rows_v163(uuid,timestamptz,timestamptz,uuid)'::regprocedure;
 select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into strict body,ddl from pg_proc
  where oid=target and prosecdef and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres';
 if md5(body) not in('f3a1722dab47096327201a2d25986beb','eb94d6b0217f318dd6afdd00e1c6417f','bdd4f0d7ecb01d143e6f9d0a8775953f') then raise exception 'group_finance_unknown_projection';end if;
 insert into public.group_finance_original_functions_candidate values(target::text,pg_get_functiondef(target),null);
 execute replace(ddl,body,body||E'\n union all select * from public.group_finance_cash_rows_candidate(p_organization,p_period_start,p_period_end,p_performer)\n');
 target:=to_regprocedure('public.minuta_branch_finance_v201(uuid,date,date,uuid,integer,timestamptz,text,uuid)');
 if target is not null then
  select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into strict body,ddl from pg_proc
   where oid=target and prosecdef and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres';
  if md5(body)<>'a585bac5de5d1aa837b5cce774ab1834' then raise exception 'group_finance_unknown_branch_projection';end if;
  insert into public.group_finance_original_functions_candidate values(target::text,pg_get_functiondef(target),null);
  ddl:=replace(ddl,'where coalesce(b.location_id,manual.location_id,period.location_id)=p_location',
   'where coalesce(case when base.source_type=''group_finance_source'' then (select (s.receipt->>''location_id'')::uuid from public.group_finance_sources_candidate s where s.id=base.source_id and s.organization_id=p_organization and s.transaction_id=base.id) end,b.location_id,manual.location_id,period.location_id)=p_location');
  if ddl=replace(pg_get_functiondef(target),chr(13),'') then raise exception 'group_finance_missing_branch_anchor';end if;
  execute ddl;
 end if;
 update public.group_finance_original_functions_candidate original set applied_md5=(select md5(prosrc) from pg_proc where oid=to_regprocedure(original.identity));
end $projection$;

commit;
