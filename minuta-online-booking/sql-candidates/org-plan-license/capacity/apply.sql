-- Install v233 fences. No plan commands or enrollment.
-- A committed contender must invalidate an older REPEATABLE READ snapshot.
do $capacity$
declare
  item record;
  fn oid;
  attrs jsonb;
  ddl text;
  anchor constant text := '  perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text,23301));';
  fenced constant text := anchor || '
  update public.minuta_org_plan_contour_v233 c set added_at=c.added_at
    where c.organization_id=new.organization_id;';
begin
  perform pg_catalog.set_config('search_path', 'pg_catalog', true);
  perform set_config('lock_timeout', '1s', true);
  lock table public.organization_memberships, public.locations,
    public.minuta_org_plan_contour_v233 in share row exclusive mode nowait;
  if current_user <> 'postgres' or not exists (
    select from pg_class where oid='public.minuta_org_plan_contour_v233'::regclass
      and relowner='postgres'::regrole and relkind='r' and relrowsecurity and not relforcerowsecurity
      and not has_table_privilege('authenticated',oid,'UPDATE')
      and not has_table_privilege('anon',oid,'UPDATE')
  ) or exists (
    select from pg_trigger where tgrelid='public.minuta_org_plan_contour_v233'::regclass
      and not tgisinternal
  ) then raise exception 'unexpected capacity environment'; end if;

  for item in select * from (values
      ('membership', 'organization_memberships',
       'fb09ae26f8318ef7b5d24c0c181ebe797eb06c71088b095bb3bb693e19280568',
       'fd3987beaa311adfec01f2ddd963c5bcc02c591d93ad8ba72e4a0deb63464328'),
      ('location', 'locations',
       '4e6ae4ca474f0c2d989fd24e519149e5712be6a41f404989300b288beec71141',
       'f1b0b054a012fbb0f90e38909ab2e1aa117b9faa08af7b19e9710cd4f4f235fa')
  ) as v(kind, tbl, expected, desired) loop
    fn := format('public.guard_minuta_org_plan_%s_v233()', item.kind)::regprocedure;
    select to_jsonb(p)-'prosrc', pg_get_functiondef(p.oid)
      into strict attrs, ddl from pg_proc p
      where p.oid=fn and p.proowner='postgres'::regrole and p.prosecdef
        and p.prorettype='trigger'::regtype and p.provolatile='v'
        and p.prolang=(select oid from pg_language where lanname='plpgsql')
        and p.proconfig=array['search_path=""'] and p.proacl::text='{postgres=X/postgres}'
        and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=item.expected;
    if not exists (
      select from pg_trigger where tgrelid=format('public.%I', item.tbl)::regclass
        and tgname='minuta_org_plan_'||item.kind||'_guard_v233'
        and tgfoid=fn and tgtype=23 and tgenabled='O' and tgqual is null
        and tgattr::text='' and tgnargs=0 and not tgisinternal
    ) then raise exception 'unexpected capacity trigger'; end if;
    execute replace(ddl, anchor, fenced);
    if not exists (
      select from pg_proc p where p.oid=fn and to_jsonb(p)-'prosrc'=attrs
        and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=item.desired
    ) then raise exception 'unexpected capacity definition'; end if;
  end loop;
end $capacity$;
