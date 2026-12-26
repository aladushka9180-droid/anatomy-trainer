-- Shared guard for rehearsal, deployment and read-only verification.
set local search_path=pg_catalog,public;
do $guard$
declare fingerprint text;
begin
  if current_user <> 'postgres' or
     (select count(*) from pg_class where relnamespace='public'::regnamespace
      and relname in ('payroll_periods','payroll_period_plan_snapshots') and relrowsecurity)<>2 or
     (select count(*) from pg_proc where pronamespace='public'::regnamespace
      and proname like '%certificate%')<>16 then raise exception 'unexpected target'; end if;
  select encode(sha256(convert_to(string_agg(v,chr(10) order by v collate "C"),'utf8')),'hex') into fingerprint from (
   select jsonb_build_array(replace(pg_get_functiondef(oid),chr(13),''),pg_get_userbyid(proowner),has_function_privilege('authenticated',oid,'execute'),has_function_privilege('anon',oid,'execute'),has_function_privilege('service_role',oid,'execute'))::text v
   from pg_proc where pronamespace='public'::regnamespace and proname in ('calculate_minuta_payroll_period','set_minuta_payroll_period_status','get_minuta_payroll_workspace','minuta_payroll_received_v202')
   union all select to_jsonb(p)::text from pg_policies p where schemaname='public' and tablename in ('payroll_periods','payroll_period_plan_snapshots')) z;
  if fingerprint is distinct from (case current_setting('eldion.release_phase')
    when 'before' then 'c08716ae5322777564334e86a7c25240b7773d6ef401ee7299c1f5b694a39b7a'
    when 'after' then '67a03a204c64860fb67a631082f8c2cd3eabbe095f23ab8fc047ec9ba115d0c7'
    when 'rollback' then '38f95cd3dd7999e47169e1cadf18b51a044a7846cf1c2118fbe637a413914633'
    else 'invalid' end) then raise exception 'payroll drift'; end if;
end $guard$;
set local search_path=public,extensions;
