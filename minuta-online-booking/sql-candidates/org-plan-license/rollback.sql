-- Rollback for the org plan/license candidate. Removes only objects created by apply.sql.
-- Under lock_timeout the candidate tables are locked first, so no license, receipt or
-- contour row can appear between the emptiness check and the drop. Any data other than
-- the exact standard plan seed stops the rollback with org_plan_license_data_retention_hold.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

do $guard$
declare v_bad boolean; v_rows jsonb;
begin
  if to_regclass('public.minuta_org_license_receipts_v233') is not null then
    execute 'lock table public.minuta_org_license_receipts_v233 in access exclusive mode';
    execute 'select exists(select 1 from public.minuta_org_license_receipts_v233)' into v_bad;
    if v_bad then raise exception using errcode='55000',message='org_plan_license_data_retention_hold'; end if;
  end if;
  if to_regclass('public.minuta_org_licenses_v233') is not null then
    execute 'lock table public.minuta_org_licenses_v233 in access exclusive mode';
    execute 'select exists(select 1 from public.minuta_org_licenses_v233)' into v_bad;
    if v_bad then raise exception using errcode='55000',message='org_plan_license_data_retention_hold'; end if;
  end if;
  if to_regclass('public.minuta_org_plan_contour_v233') is not null then
    execute 'lock table public.minuta_org_plan_contour_v233 in access exclusive mode';
    execute 'select exists(select 1 from public.minuta_org_plan_contour_v233)' into v_bad;
    if v_bad then raise exception using errcode='55000',message='org_plan_license_data_retention_hold'; end if;
  end if;
  if to_regclass('public.minuta_org_plans_v233') is not null then
    execute 'lock table public.minuta_org_plans_v233 in access exclusive mode';
    execute 'select jsonb_agg(jsonb_build_object(''plan'',plan,''title'',title,''staff_limit'',staff_limit,''location_limit'',location_limit,''monthly_price_rub'',monthly_price_rub,''annual_price_rub'',annual_price_rub,''sort_order'',sort_order) order by sort_order) from public.minuta_org_plans_v233' into v_rows;
    if v_rows is distinct from '[{"plan":"master","title":"Мастер","staff_limit":1,"location_limit":null,"monthly_price_rub":490,"annual_price_rub":4900,"sort_order":1},{"plan":"team","title":"Команда","staff_limit":5,"location_limit":1,"monthly_price_rub":990,"annual_price_rub":9900,"sort_order":2},{"plan":"business","title":"Бизнес","staff_limit":15,"location_limit":3,"monthly_price_rub":1490,"annual_price_rub":14900,"sort_order":3},{"plan":"network","title":"Сеть","staff_limit":50,"location_limit":10,"monthly_price_rub":2490,"annual_price_rub":24900,"sort_order":4}]'::jsonb then
      raise exception using errcode='55000',message='org_plan_license_data_retention_hold';
    end if;
  end if;
end $guard$;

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
drop table if exists public.minuta_org_plan_contour_v233;
drop table if exists public.minuta_org_plans_v233;
commit;
