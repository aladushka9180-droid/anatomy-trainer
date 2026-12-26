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
  prior jsonb:='{}'; prior_rls text:=current_setting('row_security'); rel record;
  tab text; delta int; pk text; digest_rows jsonb; row_expr text;
  revision_key constant text:='public.integration_booking_revisions_v142';
  prev_rev public.integration_booking_revisions_v142%rowtype;
  next_rev public.integration_booking_revisions_v142%rowtype;
  started timestamptz; seen uuid[]:='{}';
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

  -- All permanent business tables must be visible to the operator. Hash whole rows,
  -- indexed by primary key for append-only deltas. Do not persist private snapshots.
  perform set_config('row_security','off',true);
  if exists(select from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where c.relkind='r' and n.nspname in ('public','net')
        and (not has_schema_privilege(current_user,n.oid,'USAGE') or not has_table_privilege(current_user,c.oid,'SELECT')))
    then raise exception 'recovery_snapshot_access_missing'; end if;
  for pass in 1..2 loop
    if pass=2 then set constraints all immediate; end if;
    for rel in select c.oid,n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where c.relkind='r' and n.nspname in ('public','net') order by c.oid loop
      tab:=rel.nspname||'.'||rel.relname;
      delta:=case when existing<>0 then 0
        when tab='public.financial_accounts' then 1
        when tab='public.financial_postings' then 2*expected_count
        when tab in ('public.booking_outcomes','public.financial_transactions','public.booking_events','public.inventory_audit_log') then expected_count
        else 0 end;
      if delta>0 or tab=revision_key then
        pk:=case when tab in ('public.booking_outcomes',revision_key) then 'booking_id' else 'id' end;
        execute format('select coalesce(jsonb_object_agg(t.%I::text,encode(sha256(convert_to(to_jsonb(t)::text,''UTF8'')),''hex'')),''{}'') from only %I.%I t',
          pk,rel.nspname,rel.relname) into digest_rows;
      else
        row_expr:='to_jsonb(t)';
        if tab='public.bookings' and pass=1 and existing=0 then
          row_expr:=$expr$case when t.id=any($1) then jsonb_set(to_jsonb(t),'{booking_policy_snapshot}',
            coalesce(t.booking_policy_snapshot,'{}'::jsonb)||'{"stock_pending":"consume","stock_skipped":true}'::jsonb) else to_jsonb(t) end$expr$;
        end if;
        execute format('select to_jsonb(encode(sha256(convert_to(coalesce(string_agg(h,'''' order by h collate "C"),''''),''UTF8'')),''hex'')) from
          (select encode(sha256(convert_to(%s::text,''UTF8'')),''hex'') h from only %I.%I t) q',
          row_expr,rel.nspname,rel.relname) into digest_rows using ids;
      end if;
      if pass=1 then prior:=prior||jsonb_build_object(tab,digest_rows);
      elsif delta=0 then
        if prior->tab is distinct from digest_rows then raise exception 'unexpected_table_change: %',tab; end if;
      elsif not (digest_rows @> (prior->tab)) or (select count(*) from jsonb_object_keys(digest_rows))<>
        delta+(select count(*) from jsonb_object_keys(prior->tab)) then raise exception 'unexpected_append: %',tab;
      end if;
    end loop;
    exit when pass=2;
    if existing=0 then
      if exists(select from public.financial_accounts where organization_id=org and
        (creation_request_id=account_request or name='Переводы' or (active and account_type='bank')))
        then raise exception 'bank_account_changed'; end if;
      result:=public.create_minuta_financial_account_v129(org,account_request,'Переводы','bank');
      bank:=(result->>'id')::uuid;
      for row_item in select * from public.bookings where id=any(ids) order by id loop
        select * into strict prev_rev from public.integration_booking_revisions_v142 where booking_id=row_item.id for update;
        if row_item.performer_id is distinct from actor or row_item.organization_id is distinct from org
          or prev_rev.organization_id is distinct from org or prior->revision_key->>row_item.id::text is distinct from
          encode(sha256(convert_to(to_jsonb(prev_rev)::text,'UTF8')),'hex') then raise exception 'unexpected_prior_revision'; end if;
        started:=clock_timestamp();
        result:=public.save_minuta_visit_payment_v1(org,row_item.id,'transfer',row_item.total_price_rub,null,
          row_item.booking_date,bank,md5(expected||':'||row_item.id::text)::uuid);
        if result->>'replayed' is distinct from 'false' then raise exception 'unexpected_visit_replay'; end if;
        -- v142 touches the revision even on a snapshot-only update. Pin this one row
        -- within the call's time window. Any later change fails the full-table check.
        select * into strict next_rev from public.integration_booking_revisions_v142 where booking_id=row_item.id;
        if next_rev.revision is null or next_rev.revision=prev_rev.revision or next_rev.revision=any(seen)
          or next_rev.updated_at is null or next_rev.updated_at<=prev_rev.updated_at
          or next_rev.updated_at not between started and clock_timestamp()
          or (to_jsonb(next_rev)-'revision'-'updated_at') is distinct from (to_jsonb(prev_rev)-'revision'-'updated_at')
          then raise exception 'unexpected_visit_revision'; end if;
        seen:=array_append(seen,next_rev.revision);
        prior:=jsonb_set(prior,array[revision_key,row_item.id::text],
          to_jsonb(encode(sha256(convert_to(to_jsonb(next_rev)::text,'UTF8')),'hex')),false);
      end loop;
    end if;
  end loop;
  perform set_config('row_security',prior_rls,true);
  if existing=0 and (
    (select count(distinct b.id) from public.bookings b join public.booking_events e on e.booking_id=b.id
     where b.id=any(ids) and not ((prior->'public.booking_events') ? e.id::text)
       and e.organization_id=org and e.performer_id=actor and e.actor_user_id=actor and e.actor_role='owner'
       and e.event_type='visit_completed' and e.booking_date=b.booking_date and e.delta_received_rub=b.total_price_rub
       and e.delta_completed_rub=b.total_price_rub and e.delta_duration_minutes=b.duration_minutes)<>expected_count
    or (select count(distinct a.subject_id) from public.inventory_audit_log a
       where a.subject_id=any(ids) and not ((prior->'public.inventory_audit_log') ? a.id::text)
       and a.organization_id=org and a.actor_id=actor and a.action='visit_stock_pending'
       and a.details=jsonb_build_object('kind','consume','plan',public.visit_stock_plan(a.subject_id),'reason','insufficient_stock'))<>expected_count
  ) then raise exception 'unexpected_visit_audit'; end if;
  select id into strict bank from public.financial_accounts where organization_id=org and active
    and created_by=actor and account_type='bank' and name='Переводы' and creation_request_id=account_request;
  select count(distinct b.id) into verified from public.bookings b
    join public.booking_outcomes o on o.booking_id=b.id and o.performer_id=actor
    join public.financial_transactions t on t.source_id=b.id and t.organization_id=org
    join public.locations l on l.id=b.location_id and l.organization_id=org
    where b.id=any(ids) and o.visit_status='completed' and o.payment_method='transfer'
      and o.completion_source='manual' and o.amount_rub=b.total_price_rub and o.calculated_amount_rub=b.total_price_rub
      and t.request_id=md5(expected||':'||b.id::text)::uuid and t.created_by=actor and t.source_type='booking_outcome'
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
