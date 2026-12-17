-- Eldion Pro v202. No data backfill. Recalculate affected drafts before approval.
begin;
set local lock_timeout='5s';

-- A period row contains team aggregates. Expose a specialist's own totals through
-- the scoped workspace, not through the raw period (including its fingerprint).
alter policy payroll_periods_member_read on public.payroll_periods
  using (public.has_organization_role(organization_id,array['owner','admin']));

-- Preserve personal plan snapshots independently of the period's visibility.
alter policy payroll_period_snapshots_member_read on public.payroll_period_plan_snapshots
  using (public.has_organization_role(organization_id,array['owner','admin'])
    or (performer_id=auth.uid() and public.has_organization_role(organization_id,array['specialist'])));

-- Internal to the definer routines. v133 posts whole-ruble debt in minor units.
-- Use the gross payment, not its net after commission. Count only live postings.
create or replace function public.minuta_payroll_received_v202(
  p_org uuid,p_booking uuid,p_initial integer
) returns integer language sql stable strict security invoker set search_path to '' as $$
  select p_initial + (coalesce(sum(s.gross_minor),0) / 100)::integer
  from public.financial_transactions visit
  join public.financial_debt_settlement_sources s
    on s.organization_id=visit.organization_id and s.visit_transaction_id=visit.id
  join public.financial_transactions payment
    on payment.organization_id=s.organization_id and payment.source_id=s.id
   and payment.operation_type='customer_debt_settlement'
   and payment.source_type='financial_debt_settlement_source'
  where visit.organization_id=p_org and visit.source_id=p_booking
    and visit.operation_type='visit_service' and visit.source_type='booking_outcome'
    and not exists(select 1 from public.financial_transactions r
      where r.organization_id=p_org and r.reversal_of=visit.id)
    and not exists(select 1 from public.financial_transactions r
      where r.organization_id=p_org and r.reversal_of=payment.id)
$$;
revoke all on function public.minuta_payroll_received_v202(uuid,uuid,integer)
  from public,anon,authenticated,service_role;

create or replace function public.get_minuta_payroll_workspace(
  p_organization uuid,p_start date,p_end date
) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_role text; v_user uuid:=auth.uid();
begin
  v_role:=public.get_minuta_payroll_role(p_organization);
  if p_start is null or p_end is null or p_end<p_start or p_end-p_start>366 then
    raise exception using errcode='22023',message='invalid_payroll_range';
  end if;
  return jsonb_build_object(
    'organization_id',p_organization,'current_role',v_role,'can_manage',v_role in ('owner','admin'),
    'enabled',coalesce((select enabled from public.organization_payroll_settings where organization_id=p_organization),false),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',membership.user_id,'display_name',profile.display_name,
      'role',membership.role,'is_bookable',membership.is_bookable) order by profile.display_name,membership.user_id)
      from public.organization_memberships membership join public.performer_profiles profile on profile.id=membership.user_id
      where membership.organization_id=p_organization and membership.active
        and (v_role in ('owner','admin') or membership.user_id=v_user)),'[]'::jsonb),
    'locations',coalesce((select jsonb_agg(jsonb_build_object('id',location.id,'name',location.name,'active',location.active)
      order by location.is_primary desc,location.name,location.id) from public.locations location
      where location.organization_id=p_organization),'[]'::jsonb),
    'plans',coalesce((select jsonb_agg(jsonb_build_object('id',plan.id,'performer_id',plan.performer_id,'name',plan.name,
      'effective_from',plan.effective_from,'effective_to',plan.effective_to,'base_rate_bps',plan.base_rate_bps,
      'active',plan.active,'tiers',coalesce((select jsonb_agg(jsonb_build_object('threshold_rub',tier.threshold_rub,
        'rate_bps',tier.rate_bps) order by tier.threshold_rub) from public.payroll_plan_tiers tier where tier.plan_id=plan.id),'[]'::jsonb))
      order by plan.performer_id,plan.effective_from desc,plan.id)
      from public.payroll_plans plan where plan.organization_id=p_organization
        and (v_role in ('owner','admin') or plan.performer_id=v_user)),'[]'::jsonb),
    'periods',coalesce((select jsonb_agg(jsonb_build_object('id',period.id,'name',period.name,'location_id',period.location_id,
      'starts_on',period.starts_on,'ends_on',period.ends_on,'status',period.status,
      'total_revenue_rub',case when v_role in ('owner','admin') then period.total_revenue_rub
        else coalesce((select sum(i.amount_rub) from public.payroll_items i
          where i.period_id=period.id and i.organization_id=p_organization and i.performer_id=v_user),0) end,
      'total_payroll_rub',case when v_role in ('owner','admin') then period.total_payroll_rub
        else coalesce((select sum(i.payroll_rub) from public.payroll_items i
          where i.period_id=period.id and i.organization_id=p_organization and i.performer_id=v_user),0)
          +coalesce((select sum(a.amount_rub) from public.payroll_adjustments a
          where a.period_id=period.id and a.organization_id=p_organization and a.performer_id=v_user),0) end,
      'source_fingerprint',case when v_role in ('owner','admin') then period.source_fingerprint end,
      'calculated_at',period.calculated_at,'approved_at',period.approved_at,'paid_at',period.paid_at)
      order by period.starts_on desc,period.id)
      from public.payroll_periods period where period.organization_id=p_organization
        and period.starts_on<=p_end and period.ends_on>=p_start
        and (v_role in ('owner','admin') or exists(select 1 from public.payroll_items own_item
          where own_item.period_id=period.id and own_item.performer_id=v_user))),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',item.id,'period_id',item.period_id,
      'performer_id',item.performer_id,'booking_id',item.booking_id,'amount_rub',item.amount_rub,
      'rate_bps',item.rate_bps,'payroll_rub',item.payroll_rub,'service_name',item.service_name,'booking_date',item.booking_date)
      order by item.booking_date,item.booking_id)
      from public.payroll_items item join public.payroll_periods period on period.id=item.period_id
      where item.organization_id=p_organization and period.starts_on<=p_end and period.ends_on>=p_start
        and (v_role in ('owner','admin') or item.performer_id=v_user)),'[]'::jsonb),
    'adjustments',coalesce((select jsonb_agg(jsonb_build_object('id',adjustment.id,'period_id',adjustment.period_id,
      'performer_id',adjustment.performer_id,'amount_rub',adjustment.amount_rub,'reason',adjustment.reason,
      'request_id',adjustment.request_id,'created_at',adjustment.created_at) order by adjustment.created_at,adjustment.id)
      from public.payroll_adjustments adjustment join public.payroll_periods period on period.id=adjustment.period_id
      where adjustment.organization_id=p_organization and period.starts_on<=p_end and period.ends_on>=p_start
        and (v_role in ('owner','admin') or adjustment.performer_id=v_user)),'[]'::jsonb),
    'audit',case when v_role in ('owner','admin') then coalesce((select jsonb_agg(jsonb_build_object('id',entry.id,
      'actor_id',entry.actor_id,'action',entry.action,'subject_id',entry.subject_id,'details',entry.details,
      'created_at',entry.created_at) order by entry.created_at desc,entry.id desc)
      from (select * from public.payroll_audit_log where organization_id=p_organization
        order by created_at desc,id desc limit 100) entry),'[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

create or replace function public.calculate_minuta_payroll_period(
  p_organization uuid,p_period uuid,p_location uuid,p_starts_on date,p_ends_on date,p_name text
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text; v_period uuid; v_status text; v_revenue bigint; v_payroll bigint;
  v_fingerprint text; v_unmatched integer;
begin
  v_role:=public.get_minuta_payroll_role(p_organization);
  if v_role not in ('owner','admin') then raise exception using errcode='42501',message='payroll_manager_role_required'; end if;
  if not coalesce((select enabled from public.organization_payroll_settings where organization_id=p_organization),false) then
    raise exception using errcode='55000',message='payroll_disabled';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on<p_starts_on or p_ends_on-p_starts_on>366
     or nullif(trim(p_name),'') is null then
    raise exception using errcode='22023',message='invalid_payroll_period';
  end if;
  if p_location is not null and not exists(select 1 from public.locations where id=p_location and organization_id=p_organization) then
    raise exception using errcode='23503',message='payroll_location_not_in_organization';
  end if;
  -- Same ordering as v133 settlement, reversal and v136 accrual, before period row locks.
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':financial-ledger',129));
  -- One organization-wide lock serializes exact retries and partially
  -- overlapping periods, including an all-branches period racing a branch one.
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text,7200));

  if p_period is null then
    select id,status into v_period,v_status from public.payroll_periods
    where organization_id=p_organization and location_id is not distinct from p_location
      and starts_on=p_starts_on and ends_on=p_ends_on for update;
    if v_period is null then
      if exists(select 1 from public.payroll_periods period
        where period.organization_id=p_organization
          and (period.location_id is null or p_location is null or period.location_id=p_location)
          and period.starts_on<=p_ends_on and period.ends_on>=p_starts_on) then
        raise exception using errcode='23P01',message='payroll_period_overlap';
      end if;
      insert into public.payroll_periods(organization_id,location_id,name,starts_on,ends_on,calculated_by)
      values(p_organization,p_location,trim(p_name),p_starts_on,p_ends_on,auth.uid())
      returning id,status into v_period,v_status;
    end if;
  else
    select id,status into v_period,v_status from public.payroll_periods
    where id=p_period and organization_id=p_organization for update;
    if v_period is null then raise exception using errcode='P0002',message='payroll_period_not_found'; end if;
    if not exists(select 1 from public.payroll_periods where id=v_period and location_id is not distinct from p_location and starts_on=p_starts_on and ends_on=p_ends_on) then
      raise exception using errcode='22023',message='payroll_period_scope_mismatch';
    end if;
    if exists(select 1 from public.payroll_periods period
      where period.organization_id=p_organization and period.id<>v_period
        and (period.location_id is null or p_location is null or period.location_id=p_location)
        and period.starts_on<=p_ends_on and period.ends_on>=p_starts_on) then
      raise exception using errcode='23P01',message='payroll_period_overlap';
    end if;
  end if;
  if v_status<>'draft' then raise exception using errcode='55000',message='payroll_period_immutable'; end if;

  update public.payroll_periods set name=trim(p_name) where id=v_period;
  delete from public.payroll_items where period_id=v_period;
  delete from public.payroll_period_plan_snapshots where period_id=v_period;

  insert into public.payroll_period_plan_snapshots(
    period_id,organization_id,source_plan_id,performer_id,plan_name,effective_from,effective_to,base_rate_bps,tiers
  )
  select v_period,p_organization,plan.id,plan.performer_id,plan.name,plan.effective_from,plan.effective_to,plan.base_rate_bps,
    coalesce((select jsonb_agg(jsonb_build_object('threshold_rub',tier.threshold_rub,'rate_bps',tier.rate_bps)
      order by tier.threshold_rub) from public.payroll_plan_tiers tier where tier.plan_id=plan.id),'[]'::jsonb)
  from public.payroll_plans plan
  where plan.organization_id=p_organization and plan.active
    and plan.effective_from<=p_ends_on and coalesce(plan.effective_to,'infinity'::date)>=p_starts_on;

  with source_base as (
    select booking.id booking_id,booking.performer_id,booking.booking_date,service.name service_name,
      public.minuta_payroll_received_v202(p_organization,booking.id,outcome.amount_rub::integer) amount_rub,outcome.visit_status,plan.id source_plan_id,plan.base_rate_bps
    from public.booking_outcomes outcome
    join public.bookings booking on booking.id=outcome.booking_id
    join public.services service on service.id=booking.service_id
    join lateral (
      select candidate.id,candidate.base_rate_bps
      from public.payroll_plans candidate
      where candidate.organization_id=p_organization and candidate.performer_id=booking.performer_id and candidate.active
        and booking.booking_date>=candidate.effective_from
        and (candidate.effective_to is null or booking.booking_date<=candidate.effective_to)
      order by candidate.effective_from desc,candidate.id
      limit 1
    ) plan on true
    where booking.organization_id=p_organization
      and booking.booking_date between p_starts_on and p_ends_on
      and (p_location is null or booking.location_id=p_location)
      and outcome.visit_status='completed' and outcome.amount_rub is not null and outcome.amount_rub>=0
  ), with_totals as (
    select source.*,sum(source.amount_rub) over(partition by source.source_plan_id,source.performer_id) plan_revenue_rub
    from source_base source
  ), rated as (
    select source.*,
      coalesce((select tier.rate_bps from public.payroll_plan_tiers tier
        where tier.plan_id=source.source_plan_id
          and tier.threshold_rub<=source.plan_revenue_rub
        order by tier.threshold_rub desc limit 1),source.base_rate_bps) rate_bps
    from with_totals source
  )
  insert into public.payroll_items(
    period_id,organization_id,performer_id,booking_id,source_plan_id,booking_date,service_name,
    amount_rub,rate_bps,payroll_rub,source_snapshot
  )
  select v_period,p_organization,performer_id,booking_id,source_plan_id,booking_date,service_name,
    amount_rub,rate_bps,round(amount_rub::bigint*rate_bps/10000.0)::integer,
    jsonb_build_object('booking_id',booking_id,'visit_status',visit_status,'amount_rub',amount_rub,
      'service_name',service_name,'booking_date',booking_date,'source_plan_id',source_plan_id)
  from rated
  order by booking_date,booking_id;

  select count(*) into v_unmatched
  from public.booking_outcomes outcome join public.bookings booking on booking.id=outcome.booking_id
  where booking.organization_id=p_organization and booking.booking_date between p_starts_on and p_ends_on
    and (p_location is null or booking.location_id=p_location)
    and outcome.visit_status='completed' and outcome.amount_rub is not null and outcome.amount_rub>=0
    and not exists(select 1 from public.payroll_plans plan where plan.organization_id=p_organization
      and plan.performer_id=booking.performer_id and plan.active and booking.booking_date>=plan.effective_from
      and (plan.effective_to is null or booking.booking_date<=plan.effective_to));

  if v_unmatched>0 then
    raise exception using errcode='55000',message='payroll_plan_missing_for_completed_booking';
  end if;
  if not exists(select 1 from public.payroll_items where period_id=v_period) then
    raise exception using errcode='55000',message='payroll_requires_completed_bookings';
  end if;

  select coalesce(sum(amount_rub),0),coalesce(sum(payroll_rub),0),
    md5(coalesce(string_agg(booking_id::text||':'||amount_rub::text||':'||rate_bps::text||':'||payroll_rub::text,'|' order by booking_id),'empty'))
  into v_revenue,v_payroll,v_fingerprint from public.payroll_items where period_id=v_period;
  select v_payroll+coalesce(sum(amount_rub),0) into v_payroll from public.payroll_adjustments where period_id=v_period;
  update public.payroll_periods set total_revenue_rub=v_revenue,total_payroll_rub=v_payroll,
    source_fingerprint=v_fingerprint,calculated_at=now(),calculated_by=auth.uid(),
    calculation_version=calculation_version+1 where id=v_period;
  perform public.write_minuta_payroll_audit(p_organization,'payroll_period_calculated',v_period,
    jsonb_build_object('starts_on',p_starts_on,'ends_on',p_ends_on,'location_id',p_location,
      'revenue_rub',v_revenue,'payroll_rub',v_payroll,'unmatched_outcomes',v_unmatched,'source_fingerprint',v_fingerprint));
  return jsonb_build_object('id',v_period,'organization_id',p_organization,'status','draft','total_revenue_rub',v_revenue,
    'total_payroll_rub',v_payroll,'unmatched_outcomes',v_unmatched,'source_fingerprint',v_fingerprint);
end;
$$;

create or replace function public.set_minuta_payroll_period_status(
  p_organization uuid,p_period uuid,p_status text
)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text; v_current text; v_start date; v_end date; v_location uuid; v_calculated timestamptz;
  v_stored_fingerprint text; v_current_fingerprint text;
begin
  v_role:=public.get_minuta_payroll_role(p_organization);
  if v_role<>'owner' then raise exception using errcode='42501',message='owner_required'; end if;
  -- Same ordering as v133 settlement, reversal and v136 accrual, before period row locks.
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':financial-ledger',129));
  select status,starts_on,ends_on,location_id,calculated_at,source_fingerprint
  into v_current,v_start,v_end,v_location,v_calculated,v_stored_fingerprint from public.payroll_periods
  where id=p_period and organization_id=p_organization for update;
  if v_current is null then raise exception using errcode='P0002',message='payroll_period_not_found'; end if;
  if (v_current='draft' and p_status='approved') then
    if v_calculated is null then raise exception using errcode='55000',message='payroll_period_not_calculated'; end if;
    select md5(coalesce(string_agg(booking_id::text||':'||amount_rub::text||':'||rate_bps::text||':'||payroll_rub::text,
      '|' order by booking_id),'empty')) into v_current_fingerprint
    from public.payroll_items where period_id=p_period;
    if v_current_fingerprint is distinct from v_stored_fingerprint then
      raise exception using errcode='55000',message='payroll_source_changed_recalculate_required';
    end if;
    if exists(
      select 1 from public.booking_outcomes outcome
      join public.bookings booking on booking.id=outcome.booking_id
      where booking.organization_id=p_organization and booking.booking_date between v_start and v_end
        and (v_location is null or booking.location_id=v_location)
        and outcome.visit_status='completed' and outcome.amount_rub is not null and outcome.amount_rub>=0
        and not exists(select 1 from public.payroll_items item where item.period_id=p_period
          and item.booking_id=booking.id and item.amount_rub=public.minuta_payroll_received_v202(p_organization,booking.id,outcome.amount_rub::integer)
          and item.performer_id=booking.performer_id and item.booking_date=booking.booking_date)
    ) or exists(
      select 1 from public.payroll_items item
      where item.period_id=p_period and not exists(
        select 1 from public.booking_outcomes outcome join public.bookings booking on booking.id=outcome.booking_id
        where outcome.booking_id=item.booking_id and outcome.visit_status='completed'
          and public.minuta_payroll_received_v202(p_organization,booking.id,outcome.amount_rub::integer)=item.amount_rub and booking.organization_id=p_organization
          and booking.booking_date between v_start and v_end
          and (v_location is null or booking.location_id=v_location)
          and booking.performer_id=item.performer_id and booking.booking_date=item.booking_date
      )
    ) or exists(
      select 1 from public.payroll_period_plan_snapshots snapshot
      join public.payroll_plans plan on plan.id=snapshot.source_plan_id
      where snapshot.period_id=p_period and (
        plan.active is distinct from true or plan.organization_id is distinct from snapshot.organization_id
        or plan.performer_id is distinct from snapshot.performer_id or plan.name is distinct from snapshot.plan_name
        or plan.effective_from is distinct from snapshot.effective_from
        or plan.effective_to is distinct from snapshot.effective_to
        or plan.base_rate_bps is distinct from snapshot.base_rate_bps
        or coalesce((select jsonb_agg(jsonb_build_object('threshold_rub',tier.threshold_rub,'rate_bps',tier.rate_bps)
             order by tier.threshold_rub) from public.payroll_plan_tiers tier where tier.plan_id=plan.id),'[]'::jsonb)
           is distinct from snapshot.tiers
      )
    ) then
      raise exception using errcode='55000',message='payroll_source_changed_recalculate_required';
    end if;
    update public.payroll_periods set status='approved',approved_at=now(),approved_by=auth.uid() where id=p_period;
  elsif v_current='approved' and p_status='paid' then
    raise exception using errcode='55000',message='payroll_paid_status_managed_by_ledger';
  elsif v_current=p_status then
    null;
  else
    raise exception using errcode='55000',message='invalid_payroll_status_transition';
  end if;
  perform public.write_minuta_payroll_audit(p_organization,'payroll_period_status_changed',p_period,
    jsonb_build_object('from',v_current,'to',p_status));
  return jsonb_build_object('id',p_period,'organization_id',p_organization,'status',p_status);
end
$$;

commit;
