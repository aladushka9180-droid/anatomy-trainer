-- Resolve booking wall time in its branch, leaving quiet hours in the configured zone.
-- Locked to reviewed sources. No mass updates, sends, privilege changes or table rewrites.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
set local search_path=pg_catalog;
do $patch$
declare fn regprocedure; src text; original text; ddl text;
begin
  fn:='public.claim_minuta_notification_outbox_before_catchup_once(text[],integer)'::regprocedure;
  select prosrc, pg_get_functiondef(oid) into strict original, ddl from pg_proc where oid=fn and prosecdef;
  if md5(original)<>'61c3cd36e6678e896b69dc1566247623' then raise exception 'unexpected source for %',fn; end if;
  src:=original;
  src:=replace(src,$old$booking.booking_date+booking.booking_time<=now() at time zone 'Europe/Samara'$old$,$new$((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))<=now()$new$);
  src:=replace(src,$old$claimed.attempts,endpoint.destination,claimed.payload$old$,$new$claimed.attempts,endpoint.destination,claimed.payload || jsonb_build_object('location_timezone',
      (select z.timezone from public.bookings b join public.locations z on z.id=b.location_id and z.organization_id=b.organization_id
       where b.id=claimed.booking_id and b.organization_id=claimed.organization_id))$new$);
  if md5(src)<>'bd551d5b3dbc91ebb3e51368dc93854c' or position(original in ddl)=0 then raise exception 'patch mismatch for %',fn; end if;
  execute replace(ddl,original,src);
  if (select prosrc from pg_proc where oid=fn) is distinct from src then raise exception 'write mismatch for %',fn; end if;

  fn:='public.enqueue_due_minuta_booking_reminders(integer)'::regprocedure;
  select prosrc, pg_get_functiondef(oid) into strict original, ddl from pg_proc where oid=fn and prosecdef;
  if md5(original)<>'8b559da37932f727092ba3975ff7ce40' then raise exception 'unexpected source for %',fn; end if;
  src:=original;
  src:=replace(src,$old$and booking.booking_date + booking.booking_time
        between (now() at time zone 'Europe/Samara')$old$,$new$and ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))
        between now()$new$);
  src:=replace(src,$old$and (now() at time zone 'Europe/Samara')$old$,$new$and now()$new$);
  if md5(src)<>'22c23b95d92d32e55c0785d49ab0273e' or position(original in ddl)=0 then raise exception 'patch mismatch for %',fn; end if;
  execute replace(ddl,original,src);
  if (select prosrc from pg_proc where oid=fn) is distinct from src then raise exception 'write mismatch for %',fn; end if;

  fn:='public.enqueue_due_minuta_booking_confirmation_requests_v126(integer)'::regprocedure;
  select prosrc, pg_get_functiondef(oid) into strict original, ddl from pg_proc where oid=fn and prosecdef;
  if md5(original)<>'069149f8d29b83a73afbd73946d3ce55' then raise exception 'unexpected source for %',fn; end if;
  src:=original;
  src:=replace(src,$old$and booking.booking_date+booking.booking_time
        between (now() at time zone settings.quiet_hours_timezone)$old$,$new$and ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))
        between now()$new$);
  src:=replace(src,$old$and (now() at time zone settings.quiet_hours_timezone)$old$,$new$and now()$new$);
  if md5(src)<>'9d6c39de4482cfab65228141e0e8b0d8' or position(original in ddl)=0 then raise exception 'patch mismatch for %',fn; end if;
  execute replace(ddl,original,src);
  if (select prosrc from pg_proc where oid=fn) is distinct from src then raise exception 'write mismatch for %',fn; end if;

  fn:='public.claim_minuta_notification_test_outbox_v128_before_catchup_once(uuid,text,text)'::regprocedure;
  select prosrc, pg_get_functiondef(oid) into strict original, ddl from pg_proc where oid=fn and prosecdef;
  if md5(original)<>'65ee03bbea0ce1739edda0a6d8d27470' then raise exception 'unexpected source for %',fn; end if;
  src:=original;
  src:=replace(src,$old$booking.booking_date+booking.booking_time<=now() at time zone 'Europe/Samara'$old$,$new$((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))<=now()$new$);
  src:=replace(src,$old$claimed.attempts,endpoint.destination,claimed.payload$old$,$new$claimed.attempts,endpoint.destination,claimed.payload || jsonb_build_object('location_timezone',
      (select z.timezone from public.bookings b join public.locations z on z.id=b.location_id and z.organization_id=b.organization_id
       where b.id=claimed.booking_id and b.organization_id=claimed.organization_id))$new$);
  if md5(src)<>'8c6170ded129ae386482b635e23c909f' or position(original in ddl)=0 then raise exception 'patch mismatch for %',fn; end if;
  execute replace(ddl,original,src);
  if (select prosrc from pg_proc where oid=fn) is distinct from src then raise exception 'write mismatch for %',fn; end if;

  fn:='public.minuta_allow_catchup_reminder_claim(uuid,uuid[],jsonb)'::regprocedure;
  select prosrc, pg_get_functiondef(oid) into strict original, ddl from pg_proc where oid=fn and prosecdef;
  if md5(original)<>'9f1ae064e50e8762f773038734b9cc93' then raise exception 'unexpected source for %',fn; end if;
  src:=original;
  src:=replace(src,$old$v_now timestamp;$old$,$new$v_now timestamptz;$new$);
  src:=replace(src,$old$booking.booking_time current_time,booking.client_phone current_phone,$old$,$new$booking.booking_time current_time,booking.client_phone current_phone,
    ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara')) visit_instant,$new$);
  src:=replace(src,$old$v_now:=clock_timestamp() at time zone 'Europe/Samara';$old$,$new$v_now:=clock_timestamp();$new$);
  src:=replace(src,$old$v_job.current_date+v_job.current_time$old$,$new$v_job.visit_instant$new$);
  src:=replace(src,$old$booking.booking_date+booking.booking_time>(clock_timestamp() at time zone 'Europe/Samara')$old$,$new$((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))>clock_timestamp()$new$);
  if md5(src)<>'7b3f343fc9e69245fa57aca3a6f37161' or position(original in ddl)=0 then raise exception 'patch mismatch for %',fn; end if;
  execute replace(ddl,original,src);
  if (select prosrc from pg_proc where oid=fn) is distinct from src then raise exception 'write mismatch for %',fn; end if;

end $patch$;
commit;
