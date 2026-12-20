-- Rollback for the org plan/license candidate. Removes only objects created by apply.sql.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

drop trigger if exists minuta_org_plan_membership_guard_v233 on public.organization_memberships;
drop trigger if exists minuta_org_plan_location_guard_v233 on public.locations;

drop function if exists public.change_minuta_org_plan_v233(uuid,uuid,text,text,integer);
drop function if exists public.get_minuta_org_plan_state_v233(uuid);
drop function if exists public.guard_minuta_org_plan_location_v233();
drop function if exists public.guard_minuta_org_plan_membership_v233();
drop function if exists public.minuta_org_plan_allows_v233(uuid,integer,integer);
drop function if exists public.minuta_org_actual_usage_v233(uuid);

drop table if exists public.minuta_org_license_receipts_v233;
drop table if exists public.minuta_org_licenses_v233;
drop table if exists public.minuta_org_plans_v233;
commit;
