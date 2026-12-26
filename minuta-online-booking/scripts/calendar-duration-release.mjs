// Emit one transaction for the two reviewed migrations. Never open a connection here.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const [phase, file] = process.argv.slice(2);
assert.ok(['check', 'apply', 'observe', 'rollback'].includes(phase) && file);
const sql = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r','');
const cal = sql('supabase-migration-v199-external-calendar-service.sql');
const revertCal = sql('recovery/rollback-external-calendar-service-v199.sql');
const visit = sql('supabase-migration-v200-visit-duration.sql');
const revertVisit = sql('recovery/rollback-visit-duration-v200.sql');
const inner = source => {
  const match = source.match(/^([\s\S]*?)^begin;\s*\n([\s\S]*?)^commit;\s*$/im);
  assert.ok(match && !/^(?:commit|rollback|begin);/im.test(match[2]));
  return match[2];
};
const digest = value => createHash('sha256').update(value).digest('hex');
const calHash = source => digest(source.match(/as \$\$([\s\S]*?)\$\$;/i)[1]);
const visitHash = which => visit.match(new RegExp(which + "_hash constant text := '([a-f0-9]{64})'"))[1];
const calendar = "'public.ensure_minuta_integration_block_service_v142(uuid)'::regprocedure";
const terms = "'public.save_minuta_visit_terms_v197(uuid,uuid,jsonb,numeric,numeric)'::regprocedure";
const access = `(select md5(string_agg(concat_ws('|', oid,proowner,proacl::text,prosecdef,proconfig::text),',' order by oid))
  from pg_proc where oid in (${calendar},${terms}))`;
function verify(after) {
  const hash = visitHash(after ? 'after' : 'before');
  return `do $assertions$
declare c constant oid := ${calendar}; t constant oid := ${terms};
begin
  if (select encode(sha256(convert_to(replace(prosrc,E'\\r',''),'UTF8')),'hex') from pg_proc where oid=c)
    is distinct from '${calHash(after ? cal : revertCal)}' then raise exception 'calendar_drift'; end if;
  if (select encode(sha256(convert_to(replace(prosrc,E'\\r',''),'UTF8')),'hex') from pg_proc where oid=t)
    is distinct from '${hash}' or obj_description(t,'pg_proc') is distinct from 'minuta_visit_terms_v197:sha256=${hash}'
    then raise exception 'visit_drift'; end if;
  if to_regprocedure('public.minuta_normalize_service_name_v160(text)') is null
    or to_regprocedure('extensions.gen_random_uuid()') is null
    or not exists (select from pg_attribute a join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where a.attrelid='public.bookings'::regclass and a.attname='slot_end' and a.attgenerated='s'
      and pg_get_expr(d.adbin,d.adrelid)='((booking_date + booking_time) + make_interval(mins => duration_minutes))')
    then raise exception 'prerequisite_drift'; end if;
  if exists (select from unnest(array['anon','authenticated','service_role']) r
    where has_function_privilege(r,c,'EXECUTE') or has_function_privilege(r,t,'EXECUTE')<>(r='authenticated'))
    or not (select bool_and(prosecdef) from pg_proc where oid in (c,t)) then raise exception 'access_drift'; end if;
end $assertions$;`;
}
const write = phase === 'apply' || phase === 'rollback';
const result = [write ? 'begin;' : 'begin read only;', "set local lock_timeout='3s'; set local statement_timeout='15s'; set local search_path=pg_catalog;"];
if (write) result.push("select pg_advisory_xact_lock(hashtextextended('eldion-v199-v200',0));");
result.push(verify(phase === 'observe' || phase === 'rollback'));
if (write) {
  result.push(`select set_config('eldion.original_access',${access},true);`,
    ...(phase === 'apply' ? [inner(cal),inner(visit)] : [inner(revertVisit),inner(revertCal)]),
    verify(phase === 'apply'),
    `do $access$ begin
      if ${access} is distinct from current_setting('eldion.original_access') then raise exception 'privileges_changed'; end if;
    end $access$;`);
}
result.push(write ? 'commit;' : 'rollback;');
writeFileSync(file, result.join('\n') + '\n', {mode:0o600});
