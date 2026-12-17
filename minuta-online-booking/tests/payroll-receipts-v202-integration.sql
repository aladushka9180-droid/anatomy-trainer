-- Run on an isolated database with v202 installed (supabase_admin).
-- All identities, organizations, visits and financial operations are synthetic.
-- Nothing is committed.
\set ON_ERROR_STOP on
begin;
set local statement_timeout='20s';
do $verify$
declare
  org uuid;
  actor uuid;
  manager uuid;
  specialist uuid;
  outsider uuid;
  branch_a uuid;
  service_a uuid;
  branch_b uuid;
  service_b uuid;
  month_start date := (date_trunc('month', now() at time zone 'Europe/Samara') - interval '1 month')::date;
  previous_day date := month_start-1;
  report_a jsonb;
  report_b jsonb;
  subject uuid;
  fixture record;
  new_visit uuid;
  desk jsonb;
  cash_id uuid; bid uuid; ctrl uuid;
  request1 uuid; request2 uuid; request3 uuid;
  txn uuid; returned jsonb; repeated jsonb; result jsonb; pid uuid;
  day_visit date;
  expected int;
  scenario text; initial_pay int; final_pay int;
begin
  if has_function_privilege('authenticated','public.minuta_payroll_received_v202(uuid,uuid,integer)','execute')
    or has_function_privilege('anon','public.minuta_payroll_received_v202(uuid,uuid,integer)','execute')
    then raise exception 'internal helper exposed';end if;
  foreach scenario in array array['split','tier','unpaid'] loop
    request1:=gen_random_uuid(); request3:=gen_random_uuid();
    org:=gen_random_uuid(); actor:=gen_random_uuid(); manager:=gen_random_uuid();
    specialist:=gen_random_uuid(); outsider:=gen_random_uuid();
    branch_a:=gen_random_uuid(); branch_b:=gen_random_uuid();
    service_a:=gen_random_uuid(); service_b:=gen_random_uuid();
    bid:=gen_random_uuid(); ctrl:=gen_random_uuid(); day_visit:=month_start+3;
    initial_pay:=case when scenario='unpaid' then 1000 else 1600 end;
    final_pay:=case when scenario='tier' then 2400 else 2000 end;
    insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
    select uid,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      uid::text||'@qa.invalid',now(),'{}','{}'
    from unnest(array[actor,manager,specialist,outsider]) as uid;
    insert into public.organizations(id,name,public_slug) values (org,'Payroll QA','qa-'||left(org::text,8));
    insert into public.performer_profiles(id,display_name) values
      (actor,'Owner QA'),(manager,'Admin QA'),(specialist,'Specialist QA'),(outsider,'Outsider QA')
    on conflict(id) do nothing;
    insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active,created_by) values
      (org,actor,'owner',true,true,actor),
      (org,manager,'admin',false,true,actor),
      (org,specialist,'specialist',true,true,actor);
    insert into public.locations(id,organization_id,name,timezone,active,is_primary)
    values(branch_a,org,'Primary QA','Europe/Samara',true,true);
    insert into public.services(id,performer_id,name,duration_minutes,price_rub,active)
    values(service_a,actor,'QA service A',45,2400,true);
    insert into public.locations(id,organization_id,name,timezone,active,is_primary)
    values(branch_b,org,'Второй филиал QA','Europe/Samara',true,false);
    insert into public.services(id,performer_id,name,duration_minutes,price_rub,active)
    values(service_b,specialist,'Услуга специалиста QA',30,1000,true);
    insert into public.staff_location_shifts(organization_id,location_id,performer_id,shift_date,start_time,end_time,note,created_by) values
      (org,branch_a,specialist,previous_day,'09:00','13:00','QA',actor),
      (org,branch_b,specialist,month_start,'09:00','13:00','QA',actor);

    for fixture in select * from (values
      (actor,service_a,branch_a,previous_day,'09:00'::time,1000),
      (specialist,service_b,branch_a,previous_day,'10:00'::time,1200),
      (actor,service_a,branch_b,month_start,'09:00'::time,1000),
      (specialist,service_b,branch_b,month_start,'10:00'::time,2000),
      (specialist,service_b,branch_b,month_start,'11:00'::time,0)
    ) as f(performer,service,branch,visit_day,visit_time,cash) loop
      new_visit := gen_random_uuid();
      insert into public.bookings(id,booking_code,manage_token,request_id,request_fingerprint,
        performer_id,service_id,client_name,client_phone,booking_date,booking_time,duration_minutes,total_price_rub,
        status,deposit_amount_rub,payment_status,payment_url,organization_id,location_id,booking_scope_source,
        booking_source,created_by_user_id,created_by_role)
      values(new_visit,'PAY-QA-'||left(new_visit::text,8),gen_random_uuid(),gen_random_uuid(),repeat('a',64),
        fixture.performer,fixture.service,'Синтетический визит','+79990000871',fixture.visit_day,fixture.visit_time,30,
        greatest(1000,fixture.cash),'confirmed',0,'not_required','',org,fixture.branch,'team','admin_manual',actor,'owner');
      insert into public.booking_outcomes(booking_id,performer_id,visit_status,payment_method,amount_rub,
        actual_duration_minutes,calculated_amount_rub,completed_performer_id)
      values(new_visit,fixture.performer,'completed',case when fixture.cash=0 then 'unpaid' else 'cash' end,
        fixture.cash,30,greatest(1000,fixture.cash),fixture.performer);
    end loop;

    perform set_config('request.jwt.claim.sub',actor::text,true);
    set local role authenticated;
    perform public.set_minuta_payroll_enabled(org,true);
    perform public.set_minuta_finance_enabled_v133(org,true);
    perform public.create_minuta_financial_account_v129(org,gen_random_uuid(),'Cash QA','cash');
    perform public.set_minuta_payroll_ledger_enabled_v136(org,true);
    perform public.upsert_minuta_payroll_plan(org,null,actor,'Предыдущий процент QA',previous_day,previous_day,4000,'[]'::jsonb);
    perform public.upsert_minuta_payroll_plan(org,null,actor,'Новый процент QA',month_start,month_start+7,5000,
      case when scenario='tier' then '[{"threshold_rub":4000,"rate_bps":6000}]'::jsonb else '[]'::jsonb end);
    perform public.upsert_minuta_payroll_plan(org,null,specialist,'Процент специалиста QA',previous_day,null,3000,'[]'::jsonb);
    report_a := public.calculate_minuta_payroll_period(org,null,branch_a,previous_day,month_start,'Филиал А QA');
    perform set_config('request.jwt.claim.sub',manager::text,true);
    report_b := public.calculate_minuta_payroll_period(org,null,branch_b,previous_day,month_start,'Филиал Б QA');
    if (report_a->>'total_revenue_rub',report_a->>'total_payroll_rub') is distinct from ('2200','760')
       or (report_b->>'total_revenue_rub',report_b->>'total_payroll_rub') is distinct from ('3000','1100') then
      raise exception 'qa_team_payroll_amount_mismatch';
    end if;
    foreach subject in array array[actor,manager,specialist,outsider] loop
      perform set_config('request.jwt.claim.sub',subject::text,true);
      begin
        desk:=public.get_minuta_payroll_ledger_workspace_v136(org,previous_day,month_start);
        if subject not in (actor,manager) or desk->>'can_manage' is distinct from 'true'
           or jsonb_array_length(desk->'items') is distinct from 5 then raise exception 'unexpected ledger read';end if;

      exception when insufficient_privilege then
        if subject in (actor,manager) then raise;end if;

      end;
      if subject in (specialist,outsider) and exists(select from public.payroll_periods where organization_id=org)
        then raise exception 'team aggregates visible';end if;
      if subject=specialist then
        desk:=public.get_minuta_payroll_workspace(org,previous_day,month_start);
        if (select sum((p->>'total_payroll_rub')::int) from jsonb_array_elements(desk->'periods') p) is distinct from 960
          or (select sum((p->>'total_revenue_rub')::int) from jsonb_array_elements(desk->'periods') p) is distinct from 3200
          or exists(select from jsonb_array_elements(desk->'periods') p where p->>'source_fingerprint' is not null)
          or (select count(*) from public.payroll_items where organization_id=org)<>3
          or exists(select from public.payroll_period_plan_snapshots where organization_id=org and performer_id<>subject)
          or not exists(select from public.payroll_period_plan_snapshots where organization_id=org and performer_id=subject)
          then raise exception 'personal detail mismatch';end if;
      end if;
    end loop;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform public.record_minuta_payroll_adjustment_v136(org,(report_a->>'id')::uuid,specialist,'bonus',5000,'QA personal',gen_random_uuid());
    perform public.record_minuta_payroll_adjustment_v136(org,(report_a->>'id')::uuid,actor,'bonus',7500,'QA other',gen_random_uuid());
    perform set_config('request.jwt.claim.sub',specialist::text,true);
    desk:=public.get_minuta_payroll_workspace(org,previous_day,month_start);
    if (select sum((p->>'total_payroll_rub')::int) from jsonb_array_elements(desk->'periods') p) is distinct from 1010
      or jsonb_array_length(desk->'adjustments')<>1 then raise exception 'personal adjustments';end if;
    reset role;
    select id into strict cash_id from public.financial_accounts where organization_id=org and account_type='cash';
    perform set_config('request.jwt.claim.sub',actor::text,true);
    insert into public.bookings(id,booking_code,manage_token,request_id,request_fingerprint,
      performer_id,service_id,client_name,client_phone,booking_date,booking_time,duration_minutes,
      original_price_rub,total_price_rub,status,deposit_amount_rub,payment_status,payment_url,
      organization_id,location_id,booking_scope_source,booking_source,created_by_user_id,created_by_role)
   values (bid,'QA-'||left(bid::text,8),gen_random_uuid(),gen_random_uuid(),repeat('a',64),actor,service_a,'Сверка QA','+79990000530',day_visit,'17:00',45,2400,2000,'confirmed',0,'not_required','',org,branch_a,'team','admin_manual',actor,'owner');
    insert into public.bookings(id,booking_code,manage_token,request_id,request_fingerprint,
      performer_id,service_id,client_name,client_phone,booking_date,booking_time,duration_minutes,
      original_price_rub,total_price_rub,status,deposit_amount_rub,payment_status,payment_url,
      organization_id,location_id,booking_scope_source,booking_source,created_by_user_id,created_by_role)
   values (ctrl,'QA-'||left(ctrl::text,8),gen_random_uuid(),gen_random_uuid(),repeat('a',64),actor,service_a,'Сверка QA','+79990000531',day_visit,'18:00',45,2400,2000,'confirmed',0,'not_required','',org,branch_a,'team','admin_manual',actor,'owner');
   set local role authenticated;
    perform public.save_minuta_visit_payment_v1(org,ctrl,'cash',2000,45,day_visit,cash_id,gen_random_uuid());
    if scenario='unpaid' then
      perform public.save_minuta_booking_outcome_v106(bid,'completed','unpaid',0,45,'manual');
      perform public.post_minuta_visit_finance_v129(org,bid,null,request1);
    else
      perform public.save_minuta_visit_payment_v1(org,bid,'cash',1200,45,day_visit,cash_id,request1);
    end if;
    reset role;
    select id into strict txn from public.financial_transactions
      where source_id=bid and organization_id=org and operation_type='visit_service';
    set local role authenticated;
    result:=public.calculate_minuta_payroll_period(org,null,branch_a,day_visit,day_visit,'QA payments');
    pid:=(result->>'id')::uuid;
    if (result->>'total_payroll_rub')::int is distinct from initial_pay then raise exception 'initial mismatch';end if;
    -- Settle, reverse, then settle again. A replay should never double the amount.
    foreach expected in array array[final_pay,initial_pay,final_pay] loop
      if expected=final_pay then
        request2:=gen_random_uuid();
        returned:=public.settle_minuta_customer_debt_v133(org,txn,cash_id,'cash',null,0,now(),request2);
        repeated:=public.settle_minuta_customer_debt_v133(org,txn,cash_id,'cash',null,0,now(),request2);
      else
        perform public.reverse_minuta_customer_debt_settlement_v133(org,(returned->>'transaction_id')::uuid,request3,'payment_corrected');
        repeated:=public.reverse_minuta_customer_debt_settlement_v133(org,(returned->>'transaction_id')::uuid,request3,'payment_corrected');
      end if;
      if repeated->>'replayed' is distinct from 'true' then raise exception 'replay mismatch';end if;
      begin
        perform public.set_minuta_payroll_period_status(org,pid,'approved');
        raise exception 'stale draft approved';
      exception when sqlstate '55000' then
        if sqlerrm<>'payroll_source_changed_recalculate_required' then raise;end if;
      end;
      result:=public.calculate_minuta_payroll_period(org,pid,branch_a,day_visit,day_visit,'QA payments');
      if (result->>'total_payroll_rub')::int is distinct from expected
        or (result->>'total_revenue_rub')::int is distinct from (case when expected=final_pay then 4000 else 2*initial_pay end)
        or (select payroll_rub from public.payroll_items where period_id=pid and booking_id=bid) is distinct from (case when expected=final_pay then final_pay/2 else initial_pay-1000 end)
        then raise exception 'payment comparison mismatch';end if;
    end loop;
    perform public.set_minuta_payroll_period_status(org,pid,'approved');
    begin
      perform public.calculate_minuta_payroll_period(org,pid,branch_a,day_visit,day_visit,'QA payments');
      raise exception 'approved period changed';
    exception when sqlstate '55000' then
      if sqlerrm<>'payroll_period_immutable' then raise;end if;
    end;
    reset role;
    raise notice 'QA passed %',scenario;
  end loop;
end
$verify$;
rollback;
select 'PASS v202 roles, adjustments, full vs split, retries, reversal, approval';
