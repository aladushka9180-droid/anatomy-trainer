import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const read = name => readFileSync(new URL('../supabase-migration-' + name + '.sql', import.meta.url), 'utf8');
function body(name) {
  const sql = read(name);
  assert.equal(sql.match(/^begin;\s*$/gim)?.length, 1);
  assert.equal(sql.match(/^commit;\s*$/gim)?.length, 1);
  assert.match(sql, /commit;\s*$/i);
  return sql.replace(/^begin;\s*$/im, '').replace(/commit;\s*$/i, '');
}

// One transaction per direction. A failed guard leaves the installed pair intact.
export function bundle(direction) {
  assert.ok(['apply', 'rollback'].includes(direction));
  const apply = direction === 'apply';
  const files = apply ? ['v188','v189'] : ['v189-rollback','v188-rollback'];
  return `begin;
set local lock_timeout='5s';
set local statement_timeout='90s';
create temporary table visit_before on commit drop as
select (select count(*) from public.bookings) bookings,
       (select count(*) from public.public_multi_service_routes_v167) routes,
       pg_get_functiondef('public.book_minuta_multi_service_route_v167(uuid,text,uuid,text,text,jsonb)'::regprocedure) legacy,
       pg_get_functiondef('public.book_minuta_appointment_v2(uuid,text,uuid,uuid,date,time without time zone,text,text,integer,integer)'::regprocedure) single_rpc;
${files.map(body).join('\n')}
do $verify$
declare
  wrapper regprocedure := 'public.book_minuta_same_location_route_v189(uuid,text,text,jsonb)'::regprocedure;
  internal_rpc regprocedure := 'public.book_minuta_multi_resource_route_v176(uuid,text,text,jsonb,jsonb)'::regprocedure;
  r text;
  journal regclass;
begin
  if exists(select from pg_temp.visit_before where
    bookings <> (select count(*) from public.bookings) or
    routes <> (select count(*) from public.public_multi_service_routes_v167) or
    legacy is distinct from pg_get_functiondef('public.book_minuta_multi_service_route_v167(uuid,text,uuid,text,text,jsonb)'::regprocedure) or
    single_rpc is distinct from pg_get_functiondef('public.book_minuta_appointment_v2(uuid,text,uuid,uuid,date,time without time zone,text,text,integer,integer)'::regprocedure))
  then raise exception 'legacy_booking_changed'; end if;
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(r,internal_rpc,'EXECUTE') or
       has_function_privilege(r,wrapper,'EXECUTE') is distinct from (r='service_role' and ${apply})
    then raise exception 'unexpected_visit_rpc_grant'; end if;
    foreach journal in array array['public.public_route_travel_evidence_v176'::regclass,
      'public.public_multi_resource_routes_v176'::regclass,'public.public_multi_resource_route_items_v176'::regclass] loop
      if not (select relrowsecurity from pg_class where oid=journal) or
         (r <> 'service_role' and has_table_privilege(r,journal,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
      then raise exception 'unexpected_visit_journal_access'; end if;
    end loop;
  end loop;
end
$verify$;
commit;\n`;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(bundle(process.argv[2]));
}
