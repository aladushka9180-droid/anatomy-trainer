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
