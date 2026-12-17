-- Refuse rollback once an owner has saved any configuration.
begin;
set local lock_timeout='3s';
lock table public.minuta_named_roles,public.minuta_named_assignments,public.minuta_named_role_events in access exclusive mode;
do $$ begin
  if exists(select from public.minuta_named_roles) or exists(select from public.minuta_named_assignments)
     or exists(select from public.minuta_named_role_events) then raise exception 'named_role_history_exists'; end if;
end $$;
-- Guard only known entry points. Preserve OIDs, argument defaults, ACLs and original checks.
do $patch$
declare rec record; target regprocedure; body text; ddl text; hook text;
begin
  for rec in select * from (values
    ('create_minuta_team_booking_v102','uuid,uuid,uuid,uuid,date,time without time zone,text,text','f52ae242bc88a8d301c94b35749d4035','be07b6e734d4edb035bd1a69ada663b1','team'),
    ('get_minuta_report_export_bookings','uuid,date,date,uuid,uuid,text,integer,integer','681e1c7638507f314f5931283a338719','e1f00bb34daa2802011237ef301a1c53','report'),
    ('get_minuta_report_export_imported_history','uuid,date,date,uuid,uuid,text,integer,integer','453c0dace435fd7a470fb75d3ef4b7b7','cf24b8dfb149fcaece3e49f64f5504ce','report'),
    ('record_minuta_report_file','uuid,uuid,date,date,uuid,uuid,text,text,text,text,uuid','1ad0cf7e9492e0c689b97140a04bafc3','65d39c12486b86ea138639a3bce63dee','report'),
    ('list_minuta_report_files','uuid,bigint','8362560ce1ad409a578d1a1967af4154','25854544246a20731f82f2d9ef24d95d','report')
  ) x(name,args,original,guarded,cap) loop
    target:=('public.'||rec.name||'('||rec.args||')')::regprocedure;
    if (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname=rec.name)<>1
      then raise exception 'unexpected overload %',rec.name; end if;
    select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into strict body,ddl
      from pg_proc where oid=target and prosecdef and proargnames[1]='p_organization';
    if md5(body)<>rec.guarded then raise exception 'unexpected definition %',rec.name; end if;
    hook:=format('  perform public.minuta_named_guard(p_organization,%L);',rec.cap);
    execute replace(ddl,hook||chr(10),'');
    if (select md5(prosrc) from pg_proc where oid=target)<>rec.original then raise exception 'invalid patch %',rec.name; end if;
  end loop;
end $patch$;
drop function public.minuta_named_change(uuid,text,text,boolean,boolean,uuid,uuid,uuid,text);
drop function public.minuta_named_workspace(uuid,bigint);
drop function public.minuta_named_guard(uuid,text);
drop table public.minuta_named_role_events,public.minuta_named_assignments,public.minuta_named_roles;
commit;
