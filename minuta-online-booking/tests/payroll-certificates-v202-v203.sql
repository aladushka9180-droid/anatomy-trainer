\set ON_ERROR_STOP on
-- Runs after the native certificate tests, in that same disposable PostgreSQL.
-- The ledger rows below simulate posted payments. The restored-copy test covers
-- the v133 posting routines themselves.
do $$begin
  if current_database()<>'minuta_certificate_test'
     or to_regclass('public.certificate_design_issues') is null
     or to_regclass('public.payroll_periods') is not null then
    raise exception 'expected a disposable certificate fixture';
  end if;
end$$;
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
create table public.organization_shift_settings(organization_id uuid);
alter table public.locations add column name text default 'Test',add unique(id,organization_id);
alter table public.bookings add column location_id uuid,add column service_id uuid,add column booking_date date;
create table public.performer_profiles(id uuid primary key,display_name text);
create table public.booking_outcomes(booking_id uuid primary key,amount_rub integer,visit_status text);
create table public.financial_transactions(id uuid primary key,organization_id uuid,source_id uuid,
  operation_type text,source_type text,reversal_of uuid);
create table public.financial_debt_settlement_sources(id uuid primary key,organization_id uuid,
  visit_transaction_id uuid,gross_minor bigint);
create function public.touch_minuta_organization_updated_at() returns trigger language plpgsql as
  $$begin new.updated_at:=now(); return new; end$$;
create function public.is_organization_member(uuid) returns boolean language sql stable security definer
  set search_path='' as $$select exists(select from public.organization_memberships
  where organization_id=$1 and user_id=auth.uid() and active)$$;
create function public.has_organization_role(uuid,text[]) returns boolean language sql stable security definer
  set search_path='' as $$select exists(select from public.organization_memberships
  where organization_id=$1 and user_id=auth.uid() and active and role=any($2))$$;
\ir ../supabase-migration-v72.sql
-- v121 adds the adjustment replay key to the original payroll schema.
alter table public.payroll_adjustments add column if not exists request_id uuid;
\ir ../supabase-migration-v202-payroll.sql

do $test$
declare
  org uuid:=gen_random_uuid(); boss uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid();
  location uuid:=gen_random_uuid(); service uuid:=gen_random_uuid(); visit uuid:=gen_random_uuid();
  control uuid:=gen_random_uuid(); initial uuid:=gen_random_uuid(); debt uuid:=gen_random_uuid();
  posted uuid:=gen_random_uuid(); period uuid; report jsonb;
begin
  insert into auth.users(id) values (boss),(staff);
  insert into public.organizations(id,status) values (org,'active');
  insert into public.performer_profiles values (boss,'Owner'),(staff,'Staff');
  insert into public.organization_memberships(organization_id,user_id,role,active,is_bookable)
    values(org,boss,'owner',true,true),(org,staff,'specialist',true,true);
  insert into public.locations(id,organization_id,timezone,active,is_primary) values(location,org,'UTC',true,true);
  insert into public.services(id,performer_id,name,duration_minutes,active) values(service,staff,'Test',45,true);
  insert into public.bookings(id,organization_id,performer_id,location_id,service_id,booking_date)
    values(visit,org,staff,location,service,current_date),(control,org,boss,location,service,current_date);
  insert into public.booking_outcomes values(visit,1200,'completed'),(control,2000,'completed');
  insert into public.organization_payroll_settings(organization_id,enabled) values(org,true);
  insert into public.payroll_plans(organization_id,performer_id,name,effective_from,base_rate_bps,created_by)
    values(org,boss,'Owner',current_date,5000,boss),(org,staff,'Staff',current_date,5000,boss);
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  report:=public.get_minuta_certificate_design_workspace(org);
  if report->>'current_role' is distinct from 'owner' then raise exception 'wrong certificate role';end if;
  report:=public.calculate_minuta_payroll_period(org,null,location,current_date,current_date,'Pair');
  period:=(report->>'id')::uuid;
  if (report->>'total_payroll_rub')::integer is distinct from 1600 then raise exception 'initial';end if;
  reset role;
  insert into public.financial_transactions values(initial,org,visit,'visit_service','booking_outcome',null),
    (posted,org,debt,'customer_debt_settlement','financial_debt_settlement_source',null);
  insert into public.financial_debt_settlement_sources values(debt,org,initial,80000);
  set local role authenticated;
  begin
    perform public.set_minuta_payroll_period_status(org,period,'approved');
    raise exception 'stale approval allowed';
  exception when sqlstate '55000' then
    if sqlerrm<>'payroll_source_changed_recalculate_required' then raise;end if;
  end;
  report:=public.calculate_minuta_payroll_period(org,period,location,current_date,current_date,'Pair');
  if (report->>'total_payroll_rub')::integer is distinct from 2000 then raise exception 'settlement';end if;
  perform set_config('request.jwt.claim.sub',staff::text,true);
  report:=public.get_minuta_payroll_workspace(org,current_date,current_date);
  if (report#>>'{periods,0,total_payroll_rub}')::integer is distinct from 1000
    or exists(select from public.payroll_periods where organization_id=org)
    or jsonb_array_length(report->'items')<>1 then raise exception 'staff visibility';end if;
  reset role;
  insert into public.financial_transactions values(gen_random_uuid(),org,null,'reversal',null,posted);
  perform set_config('request.jwt.claim.sub',boss::text,true);
  set local role authenticated;
  report:=public.calculate_minuta_payroll_period(org,period,location,current_date,current_date,'Pair');
  if (report->>'total_payroll_rub')::integer is distinct from 1600 then raise exception 'reversal';end if;
  reset role;
end $test$;
\ir ../recovery/rollback-certificate-designer-v203.sql
do $$begin
  if has_function_privilege('authenticated','public.get_minuta_certificate_design_workspace(uuid)','execute')
     or not has_function_privilege('authenticated','public.get_minuta_payroll_workspace(uuid,date,date)','execute')
    then raise exception 'rollback scope';end if;
end$$;
\ir ../supabase-migration-v203-certificate-designer.sql
do $$begin
  if not has_function_privilege('authenticated','public.get_minuta_certificate_design_workspace(uuid)','execute')
     or not has_function_privilege('authenticated','public.get_minuta_payroll_workspace(uuid,date,date)','execute')
    then raise exception 'reapply scope';end if;
end$$;
select 'PASS v202 and v203 in one database';
