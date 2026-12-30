// Offline only. Owner extracts Git blobs with LF and supplies the admitted, networkless restore.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const hashes = {
  "forward.sql": "cd614a107a05559fa79a2fd5220f754169c9db83d9518205c54e3c9bf939d010",
  "rollback.sql": "8631631f067632d922360def83e829a8b4a2d2d2f98460c68363db24d6b328d7"
};
function body(file) {
  const raw = readFileSync(new URL(file, import.meta.url));
  assert.equal(createHash('sha256').update(raw).digest('hex'), hashes[file], file);
  const lines = raw.toString('utf8').trimEnd().split('\n');
  assert.equal(lines.shift(), '\\set ON_ERROR_STOP on');
  assert.equal(lines.pop(), 'commit;');
  const start = lines.indexOf('begin;');
  assert(start >= 0 && lines.slice(0,start).every(line => !line || line.startsWith('--')));
  const sql = lines.slice(start+1).join('\n');
  assert(!/^\s*(?:\\|(?:commit|rollback|begin)\s*;)/im.test(sql));
  return sql;
}
const up = body('forward.sql');
const down = body('rollback.sql');
const guard = `begin;
set local search_path=pg_catalog;
do $environment$
begin
  if current_database()<>'eldion_rehearsal' or current_user<>'postgres'
     or session_user<>'postgres' or inet_server_addr() is not null
     or current_setting('eldion.verified_restore',true) is distinct from 'fbe29c75f'
  then raise exception 'owner verified restore required'; end if;
end $environment$;`;
const absent = `do $absent$ begin
 if to_regclass('public.minuta_telegram_grant_install_state') is not null then
   raise exception 'unexpected grant state'; end if;
end $absent$;`;
const before = `${absent}
create temp view live_acl as
select c.oid,c.relowner,c.relrowsecurity,c.relforcerowsecurity,a.grantor,a.grantee,a.privilege_type,a.is_grantable
from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
where c.oid in ('public.client_telegram_subscriptions'::regclass,'public.telegram_notification_log'::regclass);
create temp table original_acl on commit drop as table pg_temp.live_acl;
create temp table required_acl(oid oid,privilege_type text) on commit drop;
insert into pg_temp.required_acl values
 ('public.client_telegram_subscriptions'::regclass,'SELECT'),
 ('public.client_telegram_subscriptions'::regclass,'INSERT'),
 ('public.client_telegram_subscriptions'::regclass,'UPDATE'),
 ('public.telegram_notification_log'::regclass,'SELECT');
do $limits$
begin
 if (select count(distinct oid) from pg_temp.original_acl)<>2
  or exists(select from pg_temp.original_acl where relowner<>'postgres'::regrole or not relrowsecurity)
  or exists(select from pg_roles where rolname='service_role' and (rolsuper or not rolbypassrls))
  or exists(select from (select distinct oid from pg_temp.required_acl) t
    cross join (values ('anon'),('authenticated'),('service_role')) r(n)
    cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(priv)
    where (has_table_privilege(r.n::name,t.oid,p.priv)
       or (p.priv in ('SELECT','INSERT','UPDATE','REFERENCES') and
           case when p.priv in ('SELECT','INSERT','UPDATE','REFERENCES')
           then has_any_column_privilege(r.n::name,t.oid,p.priv) else false end))
      and (r.n<>'service_role' or not exists(select from pg_temp.required_acl q where q.oid=t.oid and q.privilege_type=p.priv)
        or has_table_privilege(r.n::name,t.oid,p.priv||' WITH GRANT OPTION')))
 then raise exception 'unexpected initial Telegram privileges'; end if;
end $limits$;
create temp table expected_acl on commit drop as
 select * from pg_temp.original_acl union
 select c.oid,c.relowner,c.relrowsecurity,c.relforcerowsecurity,c.relowner,'service_role'::regrole::oid,r.privilege_type,false
 from pg_temp.required_acl r join pg_class c using(oid)
 where not has_table_privilege('service_role',c.oid,r.privilege_type);`;
function compare(table) {
  return `do $rights$ begin
 if exists((table pg_temp.live_acl except table pg_temp.${table})
     union all (table pg_temp.${table} except table pg_temp.live_acl))
 then raise exception 'Telegram ACL mismatch'; end if;
end $rights$;`;
}
const applied = compare('expected_acl')+`
do $installed$ begin
 if not exists(select from pg_class c where c.oid='public.minuta_telegram_grant_install_state'::regclass
   and c.relrowsecurity and c.relowner='postgres'::regrole
   and not exists(select from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where a.grantee<>c.relowner))
   or exists(select from pg_temp.required_acl r where not has_table_privilege('service_role',r.oid,r.privilege_type))
 then raise exception 'Telegram state or effective access mismatch'; end if;
end $installed$;`;
const restored = compare('original_acl')+'\n'+absent;
const finalCheck = absent;
const sql = [guard, before, up, applied, down, restored, up, applied, 'rollback;', finalCheck].join('\n');
assert.equal(sql.match(/^begin;$/gm)?.length, 1);
assert.equal(sql.match(/^rollback;$/gm)?.length, 1);
assert(!/^\s*(?:commit;|\\)/im.test(sql));
assert.deepEqual(process.argv.slice(2), process.argv.length===2 ? [] : ['--emit']);
if (process.argv.length===2) console.log('Offline assembly PASS', createHash('sha256').update(sql+'\n').digest('hex'));
else process.stdout.write(sql+'\n');
