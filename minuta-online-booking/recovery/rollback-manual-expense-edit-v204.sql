-- Roll back only an unused candidate; populated correction history is retained.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('manual_expense_edit_v1',0));
lock table public.financial_manual_expense_edits_v1 in access exclusive mode;
do $$ begin
  if exists(select 1 from public.financial_manual_expense_edits_v1) then
    raise exception 'manual_expense_edit_rollback_requires_preserved_history';
  end if;
end $$;
do $align$
declare
  fn constant regprocedure:='public.minuta_finance_event_rows_v163(uuid,timestamptz,timestamptz,uuid)'::regprocedure;
begin
  if (select md5(replace(prosrc,E'\r','')) from pg_catalog.pg_proc where oid=fn) is distinct from 'bdd4f0d7ecb01d143e6f9d0a8775953f' then
    raise exception 'manual_expense_edit_unknown_date_basis';
  end if;
  execute replace(replace(pg_catalog.pg_get_functiondef(fn),E'\r',''),
    replace($old$case when event.base_operation_type='supplier_expense_payment' and exists(
          select 1 from public.financial_manual_expense_edits_v1 correction
          where correction.organization_id=p_organization
            and manual.id in(correction.original_expense_id,correction.replacement_expense_id))
        then event.event_occurred_at
        when event.event_operation_type<>'reversal'$old$,E'\r',''),replace($new$case when event.event_operation_type<>'reversal'$new$,E'\r',''));
  if (select md5(replace(prosrc,E'\r','')) from pg_catalog.pg_proc where oid=fn) is distinct from 'eb94d6b0217f318dd6afdd00e1c6417f' then
    raise exception 'manual_expense_edit_date_alignment_failed';
  end if;
end $align$;
drop function public.edit_minuta_manual_expense_v1(uuid,uuid,uuid,uuid,bigint,date,text,uuid);
drop function public.get_minuta_manual_expense_edit_capabilities_v1(uuid);
drop function public.reverse_manual_expense_for_edit_v1(uuid,uuid,uuid);
drop table public.financial_manual_expense_edits_v1;
commit;
