-- Local draft only. Run as a single statement inside an externally enforced read-only transaction.
-- Fixed catalog entries only. Never return DDL, body text, comments, policy text, grants or row data.
with tables(name) as (
 values ('bookings'),('booking_session_items'),('booking_session_revisions'),('booking_outcomes'),
 ('client_reschedule_requests'),('benefit_redemptions'),('loyalty_redemptions'),('organization_booking_policy_settings'),
 ('organization_memberships'),('organizations'),('locations'),('services'),('provider_schedule'),
 ('provider_days_off'),('staff_absences')
), functions(ns,name) as (
 values ('auth','uid'),('public','book_minuta_appointment'),('public','book_minuta_appointment_v2'),
 ('public','book_minuta_appointment_v3'),('public','get_minuta_schedule_role'),
 ('public','get_minuta_staff_report_availability'),('public','get_public_minuta_available_slots_v101'),
 ('public','get_reschedule_slots_v5'),('public','lookup_primetime_booking_request_v154'),
 ('public','reschedule_booking_v2'),('public','resolve_minuta_booking_policy'),('public','client_visit_v236')
), reserved(name) as (
 values ('get_minuta_hot_windows_v1'),('resolve_minuta_hot_window_v1'),('get_minuta_hot_workspace_v1'),
 ('write_minuta_hot_window_v1'),('book_minuta_hot_window_v1'),('quote_minuta_hot_move_v1'),
 ('move_minuta_hot_window_v1'),('lookup_minuta_hot_booking_v1'),('lookup_minuta_hot_move_v1')
), rel as (
 select 'table' as kind,t.name as object,c.oid is not null as present,
 case when c.oid is not null then pg_catalog.jsonb_build_array(
  c.relkind, c.relrowsecurity, c.relforcerowsecurity,pg_catalog.pg_get_userbyid(c.relowner), c.relacl::text,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod),
    a.attnotnull,a.attidentity,a.attgenerated,a.attacl::text,pg_catalog.pg_get_expr(d.adbin,a.attrelid)) order by a.attnum)
   from pg_catalog.pg_attribute a left join pg_catalog.pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
   where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(x.conname,x.convalidated,x.condeferrable,x.condeferred,
    pg_catalog.pg_get_constraintdef(x.oid)) order by x.conname) from pg_catalog.pg_constraint x where x.conrelid=c.oid),
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(i.indisvalid,pg_catalog.pg_get_indexdef(i.indexrelid))
    order by pg_catalog.pg_get_indexdef(i.indexrelid)) from pg_catalog.pg_index i where i.indrelid=c.oid),
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(p.polname,p.polcmd,p.polpermissive,p.polroles::text,
    pg_catalog.pg_get_expr(p.polqual,c.oid),pg_catalog.pg_get_expr(p.polwithcheck,c.oid)) order by p.polname)
    from pg_catalog.pg_policy p where p.polrelid=c.oid),
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(tg.tgname,tg.tgenabled,pg_catalog.pg_get_triggerdef(tg.oid),
    f.prosecdef,pg_catalog.pg_get_userbyid(f.proowner),f.prosrc) order by tg.tgname) from pg_catalog.pg_trigger tg
    join pg_catalog.pg_proc f on f.oid=tg.tgfoid where tg.tgrelid=c.oid and not tg.tgisinternal)
 ) end as definition
 from tables t left join pg_catalog.pg_class c on c.relname=t.name and c.relnamespace='public'::pg_catalog.regnamespace
), procs as (
 select 'function' as kind, f.ns||'.'||f.name as object, count(p.oid)>0 as present,
 pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(pg_catalog.pg_get_function_identity_arguments(p.oid),
  pg_catalog.pg_get_function_result(p.oid), p.prosecdef,p.provolatile,p.proisstrict,
  pg_catalog.pg_get_userbyid(p.proowner),p.proacl::text,p.prosrc) order by pg_catalog.pg_get_function_identity_arguments(p.oid))
  filter(where p.oid is not null) as definition
 from functions f left join pg_catalog.pg_namespace n on n.nspname=f.ns
 left join pg_catalog.pg_proc p on p.pronamespace=n.oid and p.proname=f.name group by f.ns,f.name
), checks as (
 select * from rel union all select * from procs
 union all select 'reserved','minuta_hot',exists(select from pg_catalog.pg_namespace where nspname='minuta_hot'),null
 union all select 'reserved',r.name,exists(select from pg_catalog.pg_proc p
 where p.pronamespace='public'::pg_catalog.regnamespace and p.proname=r.name),null from reserved r
 union all select 'role',n,exists(select from pg_catalog.pg_roles a where a.rolname=n),null
 from (values ('anon'),('authenticated'),('service_role')) roles(n)
)
select kind,object,present,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(definition::text,'UTF8')),'hex') as digest
from checks where pg_catalog.current_setting('transaction_read_only')='on' order by kind,object;