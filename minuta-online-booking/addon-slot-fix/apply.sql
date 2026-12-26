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
  -- These are the only callers. Both resolve terms before testing the interval.
  if exists (
    select 1 from (values
      ('minuta_offer_private.terms(text,uuid,uuid,jsonb)'::regprocedure, 'e5dde5b641fe98ef52f855df305e1bffc28041f401c942802cffe64e9a7615ce'),
      ('public.get_public_minuta_offer_slots(text,uuid,uuid,date,date,jsonb)'::regprocedure, 'c3f5507772d17cbfca9f190f1b732cbf1fad2639a55139a2f55e662a9469ad8f'),
      ('public.book_minuta_service_offers(uuid,text,uuid,uuid,date,time,text,text,integer,integer,text,jsonb)'::regprocedure, '064b394bd08559f81a5c32cdff8cf33c163ac075e3fdca6c3b27b69040fe3f7f')
    ) expected(fn, digest) join pg_proc p on p.oid=expected.fn
    where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') <> expected.digest
  ) then raise exception 'offer validation path changed'; end if;
  if definition = '1ea05153a3c451d6f75ebf4529ffc33c8db2e64db35cb25b806727899dfff943' then
    execute replace(pg_get_functiondef(target), $before$  v_service:=minuta_offer_private.context(p_slug,p_location,p_service);$before$, $after$  -- Both callers first validate the public service and location in terms().
  -- Avoid rebuilding the entire public catalog for each candidate start.
  select * into strict v_service from public.services where id=p_service and active;$after$);
    select encode(sha256(convert_to(pg_get_functiondef(oid),'UTF8')),'hex'),
           encode(sha256(convert_to(jsonb_build_array(pg_get_userbyid(proowner),(select lanname from pg_language where oid=prolang),prosecdef,provolatile,proisstrict,proparallel,proconfig,procost,proargnames,proleakproof)::text,'UTF8')),'hex'),
           encode(sha256(convert_to(proacl::text,'UTF8')),'hex')
      into strict definition, metadata, permissions from pg_proc where oid=target;
    if metadata is distinct from '9e8123ffb289f561df94587a2b54d82dcd794e1440623533247994ce4f6a6715'
       or permissions is distinct from 'c027e95beca64045f15d2075c66162eeeeb192e6756be61c73f91c7ce14dd4f3'
    then raise exception 'offer interval metadata or permissions drift'; end if;
  end if;
  if definition is distinct from '389f4c7d92d58838c9f71386775827a5733ef8f56aa57a6ba74a802cf6072ab0'
  then raise exception 'unexpected interval definition %',definition; end if;
  raise notice 'offer slots apply OK definition=% metadata=% acl=%',definition,metadata,permissions;
end
$guard$;
commit;
