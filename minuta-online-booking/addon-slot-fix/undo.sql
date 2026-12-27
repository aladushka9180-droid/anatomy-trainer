begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '10s';
do $guard$
declare
  target constant regprocedure := 'minuta_offer_private.interval_allowed(text,uuid,uuid,date,time,integer,uuid[])'::regprocedure;
  definition text;
  metadata text;
  permissions text;
begin
  select encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex'),
         encode(sha256(convert_to(jsonb_build_array(pg_get_userbyid(proowner),(select lanname from pg_language where oid=prolang),prosecdef,provolatile,proisstrict,proparallel,proconfig,procost,proargnames,proleakproof)::text,'UTF8')),'hex'),
         encode(sha256(convert_to(proacl::text,'UTF8')),'hex')
    into strict definition, metadata, permissions from pg_proc where oid=target;
  if metadata is distinct from '9e8123ffb289f561df94587a2b54d82dcd794e1440623533247994ce4f6a6715'
     or permissions is distinct from 'c027e95beca64045f15d2075c66162eeeeb192e6756be61c73f91c7ce14dd4f3'
  then raise exception 'offer interval metadata or permissions drift'; end if;

  if definition = '389f4c7d92d58838c9f71386775827a5733ef8f56aa57a6ba74a802cf6072ab0' then
    execute replace(pg_get_functiondef(target), $before$  -- Both callers first validate the public service and location in terms().
  -- Avoid rebuilding the entire public catalog for each candidate start.
  select * into strict v_service from public.services where id=p_service and active;$before$, $after$  v_service:=minuta_offer_private.context(p_slug,p_location,p_service);$after$);
    select encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex'),
           encode(sha256(convert_to(jsonb_build_array(pg_get_userbyid(proowner),(select lanname from pg_language where oid=prolang),prosecdef,provolatile,proisstrict,proparallel,proconfig,procost,proargnames,proleakproof)::text,'UTF8')),'hex'),
           encode(sha256(convert_to(proacl::text,'UTF8')),'hex')
      into strict definition, metadata, permissions from pg_proc where oid=target;
    if metadata is distinct from '9e8123ffb289f561df94587a2b54d82dcd794e1440623533247994ce4f6a6715'
       or permissions is distinct from 'c027e95beca64045f15d2075c66162eeeeb192e6756be61c73f91c7ce14dd4f3'
    then raise exception 'offer interval metadata or permissions drift'; end if;
  end if;
  if definition is distinct from '1ea05153a3c451d6f75ebf4529ffc33c8db2e64db35cb25b806727899dfff943'
  then raise exception 'unexpected interval definition %',definition; end if;
  raise notice 'offer slots undo OK definition=% metadata=% acl=%',definition,metadata,permissions;
end
$guard$;
commit;
