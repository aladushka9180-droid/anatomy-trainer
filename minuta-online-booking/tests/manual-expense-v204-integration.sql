-- Only the isolated restore rehearsal. Synthetic data, rolled back.
\set ON_ERROR_STOP on
begin;
set local statement_timeout='30s';
do $verify$
declare
  org uuid; actor uuid; manager uuid; specialist uuid; outsider uuid;
  branch_a uuid;
  account_id uuid; rent uuid; original uuid; edited uuid; request uuid:=gen_random_uuid(); subject uuid;
  d date:=(now() at time zone 'Europe/Samara')::date-3;
  result jsonb;
begin
  if current_database()<>'eldion_rehearsal' then raise exception 'wrong database'; end if;
  if has_function_privilege('authenticated','public.reverse_manual_expense_for_edit_v1(uuid,uuid,uuid)','execute')
    or has_function_privilege('anon','public.edit_minuta_manual_expense_v1(uuid,uuid,uuid,uuid,bigint,date,text,uuid)','execute')
    then raise exception 'unexpected execute'; end if;
    org:=gen_random_uuid(); actor:=gen_random_uuid(); manager:=gen_random_uuid();
    specialist:=gen_random_uuid(); outsider:=gen_random_uuid();
    branch_a:=gen_random_uuid();
    insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
    select uid,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      uid::text||'@qa.invalid',now(),'{}','{}'
    from unnest(array[actor,manager,specialist,outsider]) as uid;
    insert into public.organizations(id,name,public_slug) values (org,'Expense QA','qa-'||left(org::text,8));
    insert into public.performer_profiles(id,display_name) values
      (actor,'Owner QA'),(manager,'Admin QA'),(specialist,'Specialist QA'),(outsider,'Outsider QA')
    on conflict(id) do nothing;
    insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active,created_by) values
      (org,actor,'owner',true,true,actor),
      (org,manager,'admin',false,true,actor),
      (org,specialist,'specialist',true,true,actor);
    insert into public.locations(id,organization_id,name,timezone,active,is_primary)
    values(branch_a,org,'Primary QA','Europe/Samara',true,true);

  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  perform public.set_minuta_finance_enabled_v133(org,true);
  perform public.initialize_minuta_finance_screen_v163(org);
  account_id:=(public.create_minuta_financial_account_v129(org,gen_random_uuid(),'Cash QA','cash')->>'id')::uuid;
  select id into strict rent from public.organization_finance_categories_v163 where organization_id=org and system_key='rent';
  original:=(public.record_minuta_branch_expense_v201(org,rent,'Rent','Rent',1800000,account_id,d,specialist,gen_random_uuid(),branch_a)->>'id')::uuid;
  foreach subject in array array[specialist,outsider] loop
    perform set_config('request.jwt.claim.sub',subject::text,true);
    begin
      perform public.edit_minuta_manual_expense_v1(org,original,rent,account_id,2000000,d+1,'QA',request);
      raise exception 'role bypass';
    exception when insufficient_privilege then
      if sqlerrm<>'financial_manager_role_required' then raise; end if;
    end;
  end loop;
  perform set_config('request.jwt.claim.sub',manager::text,true);
  result:=public.edit_minuta_manual_expense_v1(org,original,rent,account_id,2000000,d+1,'QA',request);
  edited:=(result->>'id')::uuid;
  if edited is null or result->>'replayed' is distinct from 'false' then raise exception 'first receipt';end if;
  result:=public.edit_minuta_manual_expense_v1(org,original,rent,account_id,2000000,d+1,'QA',request);
  if result->>'replayed' is distinct from 'true' or (result->>'id')::uuid is distinct from edited then raise exception 'replay'; end if;
  reset role;
  if (select count(*) from public.financial_manual_expenses_v163 where organization_id=org and performer_id=specialist
    and location_id=branch_a and id in(original,edited))<>2 then raise exception 'ownership';end if;
  set local role postgres;
  result:=public.minuta_branch_finance_v201(org,d,d+1,specialist,50,null,null,branch_a);
  if (result#>>'{summary,expense_minor}')::bigint is distinct from 2000000 then raise exception 'branch amount'; end if;
  if (select -sum(flow_minor) from public.minuta_finance_event_rows_v163(org,d::timestamp at time zone 'Europe/Samara',
    (d+1)::timestamp at time zone 'Europe/Samara',specialist) where source_kind='manual_expense') is distinct from 0 then raise exception 'old date';end if;
end $verify$;
rollback;
select 'PASS v204 expense correction';
