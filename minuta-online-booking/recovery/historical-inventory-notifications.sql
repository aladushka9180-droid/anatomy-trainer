-- Run before inventory-forward. For rollback after inventory-rollback, replace
-- the single 'forward' direction literal below with 'rollback' in this script.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $guard$
declare
  direction constant text := 'forward';
  rpc constant regprocedure := 'public.create_minuta_historical_booking(uuid,uuid,date,time,text,text,integer)'::regprocedure;
  original_hash constant text := '0dbec83a1deb2e3881a2b5ff00a87503';
  anchor constant text := '    insert into public.bookings(';
  finish constant text := '    ) returning id into v_booking;';
  open_guard constant text := $a$    perform set_config('minuta.historical_code',v_code,true);
$a$;
  close_guard constant text := $b$
    perform set_config('minuta.historical_code',coalesce(v_old_code,''),true);$b$;
  saved constant text := $c$  v_old_code text:=current_setting('minuta.historical_code',true);
$c$;
  header constant text := 'CREATE TRIGGER new_booking_telegram AFTER INSERT ON public.bookings FOR EACH ROW WHEN ';
  original constant text := header || $d$((new.client_phone <> '0000000000'::text))$d$;
  guarded constant text := header || $d$(((new.client_phone <> '0000000000'::text) AND (new.booking_code IS DISTINCT FROM NULLIF(current_setting('minuta.historical_code'::text, true), ''::text))))$d$;
  boundary constant text := ' EXECUTE FUNCTION supabase_functions.http_request(';
  body text; base text; patch text; definition text; hook text; prefix text; target text; desired text;
begin
  if direction not in ('forward','rollback') then raise exception 'invalid_direction'; end if;
  perform pg_advisory_xact_lock(98014516);
  lock table public.bookings in share row exclusive mode;
  select prosrc,pg_get_functiondef(oid) into strict body,definition from pg_proc where oid=rpc;
  base:=replace(replace(replace(body,saved,''),open_guard,''),close_guard,'');
  patch:=replace(replace(replace(base,'  v_code text;',saved||'  v_code text;'),anchor,open_guard||anchor),finish,finish||close_guard);
  if md5(base)<>original_hash or body not in (base,patch) or position(saved in patch)=0
     or position(open_guard in patch)=0 or position(close_guard in patch)=0 then
    raise exception 'historical_rpc_drift';
  end if;
  if (select count(*) from pg_trigger where tgrelid='public.bookings'::regclass
      and tgfoid='supabase_functions.http_request()'::regprocedure and tgtype&4=4 and tgenabled in ('O','A'))<>1 then
    raise exception 'unexpected_booking_hooks';
  end if;
  select pg_get_triggerdef(oid) into strict hook from pg_trigger where tgrelid='public.bookings'::regclass
    and tgname='new_booking_telegram' and tgenabled='O' and tgtype=5 and not tgisinternal;
  prefix:=split_part(hook,boundary,1);
  if prefix not in (original,guarded) or position('/telegram-booking-notify' in hook)=0 then
    raise exception 'historical_hook_drift';
  end if;
  target:=case when direction='forward' then guarded else original end;
  desired:=case when direction='forward' then patch else base end;
  if body<>desired then execute replace(definition,body,desired); end if;
  if prefix<>target then
    -- Keep all existing arguments opaque. Never print dynamic SQL on failure.
    begin
      execute 'CREATE OR REPLACE TRIGGER '||substr(target,length('CREATE TRIGGER ')+1)||substr(hook,length(prefix)+1);
    exception when others then raise exception 'historical_hook_replace_failed';
    end;
  end if;
  if (select prosrc from pg_proc where oid=rpc) is distinct from desired or
     (select pg_get_triggerdef(oid) from pg_trigger where tgrelid='public.bookings'::regclass and tgname='new_booking_telegram')
        is distinct from target||substr(hook,length(prefix)+1) then
    raise exception 'historical_hook_verification_failed';
  end if;
end $guard$;
commit;
