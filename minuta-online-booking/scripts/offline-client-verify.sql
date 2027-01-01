do $guard$
declare
  proc oid := 'public.create_minuta_offline_client(uuid,uuid,text,text)'::regprocedure;
begin
  if not coalesce((select prosecdef and prorettype='jsonb'::regtype and 'search_path=""'=any(proconfig) from pg_proc where oid=proc),false)
     or not has_function_privilege('authenticated',proc,'execute')
     or has_function_privilege('anon',proc,'execute')
     or has_function_privilege('service_role',proc,'execute')
     or exists(select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
               where p.oid=proc and a.privilege_type='EXECUTE' and a.grantee not in (p.proowner,'authenticated'::regrole)) then
    raise exception 'offline permissions mismatch';
  end if;
end
$guard$;
begin;
set local role authenticated;
do $guard$
begin
  if auth.uid() is not null then raise exception 'nonempty local actor'; end if;
  begin
    perform public.create_minuta_offline_client(null,null,null,null);
    raise exception 'missing role rejection';
  exception when insufficient_privilege then
    if sqlerrm <> 'organization_write_denied' then raise; end if;
  end;
end
$guard$;
rollback;
