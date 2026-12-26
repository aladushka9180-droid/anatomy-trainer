-- v200: compare the generated end time with the expected total session duration.
-- Replace only the pinned v197 comparison. All other columns and checks stay protected.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
set local search_path=pg_catalog;
do $migration$
declare
  fn constant regprocedure := 'public.save_minuta_visit_terms_v197(uuid,uuid,jsonb,numeric,numeric)'::regprocedure;
  before_hash constant text := '81ee43060aae99d81b7dd001846853c14c8a844b185a3a62e72a2fe8f38b026a';
  after_hash constant text := 'ae1acf265afaf2c9160e445a95bbbab9994cc8c887daf5ebcb22a4245e1ffb40';
  old_check constant text := $check$(to_jsonb(v_original)-array['original_price_rub','total_price_rub','duration_minutes','updated_at'])$check$;
  new_check constant text := $check$(
      (to_jsonb(v_original)-array['original_price_rub','total_price_rub','duration_minutes','updated_at'])
      || jsonb_build_object('slot_end',v_original.booking_date + v_original.booking_time
        + make_interval(mins => v_minutes::integer)))$check$;
  actual text;
  definition text;
begin
  perform pg_advisory_xact_lock(hashtextextended('minuta_visit_terms_v200',0));
  select encode(sha256(convert_to(replace(prosrc,E'\r',''),'UTF8')),'hex'),
         replace(pg_get_functiondef(oid),E'\r','')
    into strict actual,definition from pg_proc where oid=fn;
  if actual not in (before_hash,after_hash)
     or obj_description(fn,'pg_proc') is distinct from 'minuta_visit_terms_v197:sha256='||actual then
    raise exception 'v200_visit_terms_source_drift';
  end if;
  if actual=after_hash then return; end if;
  if not exists (
    select from pg_attribute a join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where a.attrelid='public.bookings'::regclass and a.attname='slot_end' and a.attgenerated='s'
      and pg_get_expr(d.adbin,d.adrelid)='((booking_date + booking_time) + make_interval(mins => duration_minutes))'
  ) then raise exception 'v200_unexpected_slot_end'; end if;
  execute replace(definition,replace(old_check,E'\r',''),replace(new_check,E'\r',''));
  if (select encode(sha256(convert_to(replace(prosrc,E'\r',''),'UTF8')),'hex')
      from pg_proc where oid=fn) is distinct from after_hash then
    raise exception 'v200_visit_terms_postcondition_failed';
  end if;
  execute format('comment on function %s is %L',fn,'minuta_visit_terms_v197:sha256='||after_hash);
end
$migration$;
commit;
