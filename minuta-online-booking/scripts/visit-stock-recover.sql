-- Operator-only, in the same transaction as visit-stock-defer.sql on first apply.
-- Caller supplies the verified owner's context and the pre-approved digest out of band.
-- Never derive the approval digest from the current data during execution.
do $recovery$
declare
  actor uuid:=auth.uid(); expected text:=current_setting('eldion.approved_visit_digest',true);
  first_day date:=current_setting('eldion.approved_visit_start',true)::date;
  last_day date:=current_setting('eldion.approved_visit_end',true)::date;
  expected_total bigint:=current_setting('eldion.approved_visit_rub',true)::bigint;
  expected_count int:=current_setting('eldion.approved_visit_count',true)::int;
  org uuid; bank uuid; account_request uuid; row_item record; result jsonb;
  ids uuid[]; total bigint; actual text; existing int; verified int;
begin
  if actor is null or first_day is null or last_day is null or first_day>last_day
    or expected_total is null or expected_total<=0 or expected_count is null or expected_count not between 1 and 100
    or expected is null or expected !~ '^[a-f0-9]{64}$' then raise exception 'approval_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('minuta-auto-complete-v106',106));
  select organization_id into strict org from public.organization_memberships
    where user_id=actor and active and role='owner' and organization_id in
      (select organization_id from public.bookings where performer_id=actor and status='confirmed'
       and booking_date between first_day and last_day)
    for update;
  perform pg_advisory_xact_lock(hashtextextended(org::text||':financial-ledger',129));
  account_request:=md5('visit-stock-bank:'||expected)::uuid;
  select count(*) into existing from public.financial_transactions t where t.organization_id=org
    and t.request_id=md5(expected||':'||t.source_id::text)::uuid;
  if existing not in (0,expected_count) then raise exception 'partial_recovery_detected'; end if;

  select array_agg(id order by id), sum(total_price_rub),
    encode(sha256(convert_to(string_agg(concat_ws('|',id,organization_id,performer_id,location_id,service_id,to_char(booking_date,'YYYYMMDD'),booking_time,duration_minutes,total_price_rub),';' order by id),'UTF8')),'hex')
    into ids,total,actual
    from (
      select b.* from public.bookings b
       where b.performer_id=actor and b.organization_id=org and b.status='confirmed'
         and b.booking_date between first_day and last_day
         and b.payment_status='not_required' and b.deposit_amount_rub=0
         and regexp_replace(coalesce(b.client_phone,''),'[^0-9]','','g')<>'0000000000'
         and not exists(select from public.payments where booking_id=b.id)
         and not exists(select from public.payment_provider_attempts where booking_id=b.id)
         and (case when existing=0 then
           not exists(select from public.booking_outcomes where booking_id=b.id)
           and not exists(select from public.financial_transactions where source_id=b.id)
           and not exists(select from public.inventory_movements where booking_id=b.id)
           else exists(select from public.financial_transactions t where t.organization_id=org
              and t.source_id=b.id and t.request_id=md5(expected||':'||b.id::text)::uuid) end)
       order by b.id for update of b
    ) locked;
  if cardinality(ids) is distinct from expected_count or total<>expected_total or actual is distinct from expected then
    raise exception 'approved_visit_set_changed';
  end if;

  if existing=0 then
    if exists(select from public.financial_accounts where organization_id=org and
      (creation_request_id=account_request or name='Переводы' or (active and account_type='bank')))
      then raise exception 'bank_account_changed'; end if;
    result:=public.create_minuta_financial_account_v129(org,account_request,'Переводы','bank');
    bank:=(result->>'id')::uuid;
    for row_item in select * from public.bookings where id=any(ids) order by id loop
      result:=public.save_minuta_visit_payment_v1(org,row_item.id,'transfer',row_item.total_price_rub,null,
        row_item.booking_date,bank,md5(expected||':'||row_item.id::text)::uuid);
      if result->>'replayed' is distinct from 'false' then raise exception 'unexpected_visit_replay'; end if;
    end loop;
  end if;

  select id into strict bank from public.financial_accounts where organization_id=org and active
    and account_type='bank' and name='Переводы' and creation_request_id=account_request;
  select count(distinct b.id) into verified from public.bookings b
    join public.booking_outcomes o on o.booking_id=b.id and o.performer_id=actor
    join public.financial_transactions t on t.source_id=b.id and t.organization_id=org
    join public.locations l on l.id=b.location_id and l.organization_id=org
    where b.id=any(ids) and o.visit_status='completed' and o.payment_method='transfer'
      and o.completion_source='manual' and o.amount_rub=b.total_price_rub and o.calculated_amount_rub=b.total_price_rub
      and t.request_id=md5(expected||':'||b.id::text)::uuid and t.source_type='booking_outcome'
      and t.operation_type='visit_service' and (t.occurred_at at time zone l.timezone)::date=b.booking_date
      and (select count(*) from public.financial_transactions t2 where t2.source_id=b.id)=1
      and (select count(*) from public.financial_postings where transaction_id=t.id)=2
      and exists(select from public.financial_postings where transaction_id=t.id and side='debit'
        and account_id=bank and amount_minor=b.total_price_rub::bigint*100)
      and exists(select from public.financial_postings p join public.financial_accounts a on p.account_id=a.id
        where p.transaction_id=t.id and p.side='credit' and a.system_key='service_revenue'
        and a.organization_id=org and p.amount_minor=b.total_price_rub::bigint*100)
      and (existing=expected_count or (b.booking_policy_snapshot->>'stock_pending'='consume'
        and not exists(select from public.inventory_movements where booking_id=b.id)
        and exists(select from public.inventory_audit_log where subject_id=b.id
          and organization_id=org and action='visit_stock_pending')));
  if verified<>expected_count then raise exception 'visit_recovery_verification_failed'; end if;
  raise notice 'verified visits=%, transfers_rub=%, already_recorded=%', verified,total,existing;
end $recovery$;
