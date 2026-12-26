-- SOURCE candidate only: not applied to production automatically.
-- Tariff and license model for an explicit test contour. Free access stays the default:
-- an organization without a license row has no plan limits at all, and organizations
-- outside minuta_org_plan_contour_v233 are never limited even by a simulated license.
-- No payment provider is called; a license change is confirmed by an idempotent receipt.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- 1. Catalog of future plans (prices are shown in the cabinet only; payment is not enabled).
create table if not exists public.minuta_org_plans_v233 (
  plan text primary key check (plan in ('master','team','business','network')),
  title text not null check (char_length(title) between 1 and 60),
  staff_limit integer not null check (staff_limit > 0),
  location_limit integer check (location_limit is null or location_limit > 0),
  monthly_price_rub integer not null check (monthly_price_rub > 0),
  annual_price_rub integer not null check (annual_price_rub > 0),
  sort_order integer not null unique
);
insert into public.minuta_org_plans_v233(plan,title,staff_limit,location_limit,monthly_price_rub,annual_price_rub,sort_order) values
  ('master','Мастер',1,null,490,4900,1),
  ('team','Команда',5,1,990,9900,2),
  ('business','Бизнес',15,3,1490,14900,3),
  ('network','Сеть',50,10,2490,24900,4)
on conflict(plan) do update set title=excluded.title,staff_limit=excluded.staff_limit,location_limit=excluded.location_limit,
  monthly_price_rub=excluded.monthly_price_rub,annual_price_rub=excluded.annual_price_rub,sort_order=excluded.sort_order;

-- 2. License row. Absence of a row means the current free full access.
create table if not exists public.minuta_org_licenses_v233 (
  organization_id uuid primary key references public.organizations(id) on delete restrict,
  plan text not null references public.minuta_org_plans_v233(plan),
  started_on date not null,
  until_at date not null,
  revision integer not null check (revision > 0),
  updated_by uuid not null references auth.users(id) on delete restrict,
  updated_at timestamptz not null default now(),
  check (until_at > started_on)
);

-- 3. Idempotent receipts: a repeated request returns the saved result, a conflicting retry is refused.
create table if not exists public.minuta_org_license_receipts_v233 (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_id uuid not null,
  actor uuid not null references auth.users(id) on delete restrict,
  command text not null check (command in ('start','change','renew')),
  target_plan text not null references public.minuta_org_plans_v233(plan),
  expected_revision integer not null check (expected_revision >= 0),
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, request_id)
);

-- 3a. Explicit test contour. Plan limits and simulated licenses exist only for the
-- organizations listed here. Membership is assigned only by the operator in SQL;
-- no API can add an organization, so a simulation can never limit a real free org.
create table if not exists public.minuta_org_plan_contour_v233 (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  added_at timestamptz not null default now()
);

alter table public.minuta_org_plans_v233 enable row level security;
alter table public.minuta_org_licenses_v233 enable row level security;
alter table public.minuta_org_license_receipts_v233 enable row level security;
alter table public.minuta_org_plan_contour_v233 enable row level security;
revoke all on public.minuta_org_plans_v233,public.minuta_org_licenses_v233,public.minuta_org_license_receipts_v233,
  public.minuta_org_plan_contour_v233
  from public,anon,authenticated,service_role;

-- 4. Actual composition of the organization: active bookable specialists and active locations.
create or replace function public.minuta_org_actual_usage_v233(p_organization uuid)
returns table(staff integer, locations integer)
language sql stable security definer set search_path='' as $$
  select
    (select count(*)::integer from public.organization_memberships m
      where m.organization_id=p_organization and m.active and m.is_bookable),
    (select count(*)::integer from public.locations l
      where l.organization_id=p_organization and l.active);
$$;

-- True when the composition fits. Only the explicit test contour is limited:
-- any other organization keeps free access even if a simulated license row exists.
-- The end date is outside the term: until_at > today is required.
create or replace function public.minuta_org_plan_allows_v233(p_organization uuid, p_staff integer, p_locations integer)
returns boolean
language plpgsql stable security definer set search_path='' as $$
declare v_license public.minuta_org_licenses_v233%rowtype; v_plan public.minuta_org_plans_v233%rowtype;
begin
  if p_organization is null or p_staff is null or p_locations is null or p_staff<0 or p_locations<0 then return false; end if;
  if not exists(select 1 from public.minuta_org_plan_contour_v233 c where c.organization_id=p_organization) then return true; end if;
  select * into v_license from public.minuta_org_licenses_v233 where organization_id=p_organization;
  if not found then return true; end if;
  if v_license.until_at<=current_date then return false; end if;
  select * into v_plan from public.minuta_org_plans_v233 where plan=v_license.plan;
  if not found then return false; end if;
  return p_staff<=v_plan.staff_limit and (v_plan.location_limit is null or p_locations<=v_plan.location_limit);
end $$;

-- 5. Server-side checks for changes of the real composition. Only growth is checked,
-- so releasing a seat or a location is always possible. Every write takes the same
-- per-organization advisory lock as change_minuta_org_plan_v233 before counting, so a
-- count made after the wait uses a fresh statement snapshot and no parallel insert or
-- plan change can exceed the limit.
create or replace function public.guard_minuta_org_plan_membership_v233()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_rest integer; v_old integer; v_new integer; v_locations integer; v_existing boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text,23301));
  select count(*)::integer into v_rest from public.organization_memberships m
    where m.organization_id=new.organization_id and m.active and m.is_bookable and m.user_id<>new.user_id;
  v_new:=v_rest + case when new.active and new.is_bookable then 1 else 0 end;
  if tg_op='INSERT' then
    -- INSERT ... ON CONFLICT DO UPDATE fires this trigger before the conflict is
    -- resolved, so an existing row of the same key counts as the old state: an upsert
    -- without growth is not growth, while the update trigger still checks any growth.
    select (m.active and m.is_bookable) into v_existing from public.organization_memberships m
      where m.organization_id=new.organization_id and m.user_id=new.user_id;
    v_old:=v_rest + case when coalesce(v_existing,false) then 1 else 0 end;
  elsif old.organization_id=new.organization_id then
    v_old:=v_rest + case when old.active and old.is_bookable then 1 else 0 end;
  else
    v_old:=v_rest;
  end if;
  if v_new<=v_old then return new; end if;
  select count(*)::integer into v_locations from public.locations l
    where l.organization_id=new.organization_id and l.active;
  if not public.minuta_org_plan_allows_v233(new.organization_id,v_new,v_locations) then
    raise exception using errcode='23514',message='plan_limit_exceeded';
  end if;
  return new;
end $$;

create or replace function public.guard_minuta_org_plan_location_v233()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_rest integer; v_old integer; v_new integer; v_staff integer; v_existing_org uuid; v_existing_active boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text,23301));
  select count(*)::integer into v_rest from public.locations l
    where l.organization_id=new.organization_id and l.active and l.id<>new.id;
  v_new:=v_rest + case when new.active then 1 else 0 end;
  if tg_op='INSERT' then
    -- Same reasoning as the membership guard: an upsert of an existing location id
    -- counts its current active state as the old state.
    select l.organization_id,l.active into v_existing_org,v_existing_active from public.locations l where l.id=new.id;
    v_old:=v_rest + case when v_existing_org=new.organization_id and coalesce(v_existing_active,false) then 1 else 0 end;
  elsif old.organization_id=new.organization_id then
    v_old:=v_rest + case when old.active then 1 else 0 end;
  else
    v_old:=v_rest;
  end if;
  if v_new<=v_old then return new; end if;
  select count(*)::integer into v_staff from public.organization_memberships m
    where m.organization_id=new.organization_id and m.active and m.is_bookable;
  if not public.minuta_org_plan_allows_v233(new.organization_id,v_staff,v_new) then
    raise exception using errcode='23514',message='plan_limit_exceeded';
  end if;
  return new;
end $$;

drop trigger if exists minuta_org_plan_membership_guard_v233 on public.organization_memberships;
create trigger minuta_org_plan_membership_guard_v233
before insert or update on public.organization_memberships
for each row execute function public.guard_minuta_org_plan_membership_v233();

drop trigger if exists minuta_org_plan_location_guard_v233 on public.locations;
create trigger minuta_org_plan_location_guard_v233
before insert or update on public.locations
for each row execute function public.guard_minuta_org_plan_location_v233();

-- 6. State for the cabinet: mode free/licensed/expired, actual usage and limits.
create or replace function public.get_minuta_org_plan_state_v233(p_organization uuid)
returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid; v_usage record; v_license public.minuta_org_licenses_v233%rowtype; v_plan public.minuta_org_plans_v233%rowtype; v_plans jsonb; v_contour boolean;
begin
  v_actor:=public.require_minuta_integration_owner_v142(p_organization);
  v_contour:=exists(select 1 from public.minuta_org_plan_contour_v233 c where c.organization_id=p_organization);
  select * into v_usage from public.minuta_org_actual_usage_v233(p_organization);
  select jsonb_agg(jsonb_build_object('plan',p.plan,'title',p.title,'staff_limit',p.staff_limit,'location_limit',p.location_limit,
    'monthly_price_rub',p.monthly_price_rub,'annual_price_rub',p.annual_price_rub) order by p.sort_order)
  into v_plans from public.minuta_org_plans_v233 p;
  select * into v_license from public.minuta_org_licenses_v233 where organization_id=p_organization;
  if found then
    select * into v_plan from public.minuta_org_plans_v233 where plan=v_license.plan;
    return jsonb_build_object('organization_id',p_organization,'contour',v_contour,
      'mode',case when v_license.until_at>current_date then 'licensed' else 'expired' end,
      'plan',v_license.plan,'plan_title',v_plan.title,'started_on',v_license.started_on,'until_at',v_license.until_at,
      'revision',v_license.revision,'staff_limit',v_plan.staff_limit,'location_limit',v_plan.location_limit,
      'staff_used',v_usage.staff,'locations_used',v_usage.locations,
      'allowed',public.minuta_org_plan_allows_v233(p_organization,v_usage.staff,v_usage.locations),'plans',v_plans);
  end if;
  return jsonb_build_object('organization_id',p_organization,'contour',v_contour,'mode','free','plan',null,'plan_title',null,'started_on',null,
    'until_at',null,'revision',0,'staff_limit',null,'location_limit',null,'staff_used',v_usage.staff,'locations_used',v_usage.locations,
    'allowed',true,'plans',v_plans);
end $$;

-- 7. Start, change and renewal with a one-month calendar step and an idempotent test receipt.
-- The confirmation is a receipt only: no provider charge is made here.
create or replace function public.change_minuta_org_plan_v233(
  p_organization uuid,p_request uuid,p_command text,p_plan text,p_expected_revision integer
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid; v_existing public.minuta_org_license_receipts_v233%rowtype;
  v_license public.minuta_org_licenses_v233%rowtype; v_plan public.minuta_org_plans_v233%rowtype;
  v_usage record; v_today date:=current_date; v_started date; v_until date; v_rev integer; v_result jsonb;
begin
  v_actor:=public.require_minuta_integration_owner_v142(p_organization);
  if p_request is null or p_expected_revision is null or p_expected_revision<0
     or p_command is null or p_command not in ('start','change','renew') then
    raise exception using errcode='22023',message='invalid_plan_command';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text,23301));
  -- Role, contour and plan catalog are re-checked under the shared lock before any
  -- replay or write: a role change committed while this call waited for the lock
  -- must stop both the replay of an old receipt and a new write.
  v_actor:=public.require_minuta_integration_owner_v142(p_organization);
  if not exists(select 1 from public.minuta_org_plan_contour_v233 c where c.organization_id=p_organization) then
    raise exception using errcode='22023',message='test_contour_required';
  end if;
  select * into v_plan from public.minuta_org_plans_v233 where plan=p_plan;
  if not found then raise exception using errcode='22023',message='invalid_plan'; end if;
  select * into v_existing from public.minuta_org_license_receipts_v233
    where organization_id=p_organization and request_id=p_request;
  if found then
    if v_existing.actor<>v_actor or v_existing.command<>p_command or v_existing.target_plan<>p_plan
       or v_existing.expected_revision<>p_expected_revision then
      raise exception using errcode='23505',message='plan_request_conflict';
    end if;
    return v_existing.result;
  end if;
  select * into v_license from public.minuta_org_licenses_v233 where organization_id=p_organization for update;
  v_rev:=coalesce(v_license.revision,0);
  if p_expected_revision<>v_rev then raise exception using errcode='40001',message='plan_revision_conflict'; end if;
  if p_command='start' then
    if v_license.organization_id is not null then raise exception using errcode='22023',message='invalid_plan_transition'; end if;
    v_started:=v_today;
    v_until:=(v_today+interval '1 month')::date;
  elsif p_command='change' then
    if v_license.organization_id is null or v_license.until_at<=v_today or v_license.plan=p_plan then
      raise exception using errcode='22023',message='invalid_plan_transition';
    end if;
    v_started:=v_license.started_on;
    v_until:=v_license.until_at;
  else
    if v_license.organization_id is null or v_license.plan<>p_plan then
      raise exception using errcode='22023',message='invalid_plan_transition';
    end if;
    v_started:=case when v_license.until_at>v_today then v_license.started_on else v_today end;
    v_until:=(greatest(v_today,v_license.until_at)+interval '1 month')::date;
  end if;
  select * into v_usage from public.minuta_org_actual_usage_v233(p_organization);
  if v_usage.staff>v_plan.staff_limit or (v_plan.location_limit is not null and v_usage.locations>v_plan.location_limit) then
    raise exception using errcode='23514',message='plan_capacity_exceeded';
  end if;
  insert into public.minuta_org_licenses_v233(organization_id,plan,started_on,until_at,revision,updated_by,updated_at)
    values(p_organization,p_plan,v_started,v_until,v_rev+1,v_actor,now())
  on conflict(organization_id) do update set plan=excluded.plan,started_on=excluded.started_on,until_at=excluded.until_at,
    revision=excluded.revision,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
  v_result:=jsonb_build_object('ok',true,'organization_id',p_organization,'command',p_command,'plan',p_plan,
    'started_on',v_started,'until_at',v_until,'revision',v_rev+1);
  insert into public.minuta_org_license_receipts_v233(organization_id,request_id,actor,command,target_plan,expected_revision,result)
    values(p_organization,p_request,v_actor,p_command,p_plan,p_expected_revision,v_result);
  return v_result;
end $$;

revoke all on function public.minuta_org_actual_usage_v233(uuid),public.minuta_org_plan_allows_v233(uuid,integer,integer),
  public.guard_minuta_org_plan_membership_v233(),public.guard_minuta_org_plan_location_v233(),
  public.get_minuta_org_plan_state_v233(uuid),public.change_minuta_org_plan_v233(uuid,uuid,text,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_org_plan_state_v233(uuid),
  public.change_minuta_org_plan_v233(uuid,uuid,text,text,integer) to authenticated;
commit;
