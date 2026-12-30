// Offline only. Owner extracts Git blobs with LF and supplies the admitted, networkless restore.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const hashes = {
  "forward.sql": "3b524c856261c488016e00a5158fb2244afdbd0dab967431b686b73edb76e568",
  "rollback.sql": "cc926d7ae85438f0cdaed3d8087e8680fa16fcaeb15c92f95adb92b980839758"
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
     or current_setting('eldion.verified_restore',true) is distinct from 'c9d7658a9'
  then raise exception 'owner verified restore required'; end if;
end $environment$;`;
const baseline = `do $base$
begin
  if to_regprocedure('public.touch_minuta_notification_schedule_revision()') is not null
    or exists(select from pg_attribute where attrelid='public.bookings'::regclass
              and attname='notification_schedule_revision' and not attisdropped)
    or exists(select from public.notification_outbox where kind='booking_reminder' and event_key like '%:revision:%')
    or (select md5(prosrc) from pg_proc where oid='public.enqueue_due_minuta_booking_reminders(integer)'::regprocedure)
      is distinct from 'ef39413da3dd8e2094a3b3adeefc143b'
    or (select md5(prosrc) from pg_proc where oid='public.enqueue_minuta_booking_notification(uuid,text)'::regprocedure)
      is distinct from '40d038bebc796e8fb8e6e2cfe58ac906'
  then raise exception 'scheduler baseline drift'; end if;
end $base$;`;
const before = `${baseline}
create temp table originals on commit drop as
select oid,proowner,proacl,proconfig,prosrc,prosecdef from pg_proc where oid in
 ('public.enqueue_due_minuta_booking_reminders(integer)'::regprocedure,
 'public.enqueue_minuta_booking_notification(uuid,text)'::regprocedure,
 'public.minuta_allow_catchup_reminder_claim(uuid,uuid[],jsonb)'::regprocedure);
do $rights$
begin
  if exists(select from pg_temp.originals p where not p.prosecdef or p.proowner<>'postgres'::regrole
     or has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')
     or has_function_privilege('service_role',p.oid,'execute') <>
        (p.oid='public.enqueue_due_minuta_booking_reminders(integer)'::regprocedure))
  then raise exception 'unexpected initial privileges'; end if;
end $rights$;`;
const unchanged = `do $metadata$
begin
  if (select count(*) from pg_temp.originals o join pg_proc p using(oid)
    where (o.proowner,o.proacl,o.proconfig,o.prosecdef) is not distinct from
          (p.proowner,p.proacl,p.proconfig,p.prosecdef))<>3
    or (select md5(prosrc) from pg_proc where oid='public.minuta_allow_catchup_reminder_claim(uuid,uuid[],jsonb)'::regprocedure)
       is distinct from '76fb9f5d6b096ce538b99653256ee722'
  then raise exception 'scheduler rights or claim drift'; end if;
end $metadata$;`;
const applied = `${unchanged}
do $installed$
begin
  if not exists(select from pg_trigger g join pg_proc p on p.oid=g.tgfoid
    where g.tgrelid='public.bookings'::regclass and g.tgname='zzz_bookings_notification_schedule_revision'
      and g.tgtype=23 and g.tgenabled='O' and p.oid='public.touch_minuta_notification_schedule_revision()'::regprocedure
      and md5(p.prosrc)='658e4f068638fff4a2f3fad38190b849'
      and not exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner))
    or exists(select from public.bookings where notification_schedule_revision is distinct from 0)
    or (select md5(prosrc) from pg_proc where oid='public.enqueue_due_minuta_booking_reminders(integer)'::regprocedure)
       is distinct from '93e7787c4dae84a4b70e849554b5b30d'
    or (select md5(prosrc) from pg_proc where oid='public.enqueue_minuta_booking_notification(uuid,text)'::regprocedure)
       is distinct from '259fd9709703b7e607ddf73f140aba57'
  then raise exception 'scheduler patch drift'; end if;
end $installed$;`;
const restored = unchanged+'\n'+baseline;
const finalCheck = baseline;
const sql = [guard, before, up, applied, down, restored, up, applied, 'rollback;', finalCheck].join('\n');
assert.equal(sql.match(/^begin;$/gm)?.length, 1);
assert.equal(sql.match(/^rollback;$/gm)?.length, 1);
assert(!/^\s*(?:commit;|\\)/im.test(sql));
assert.deepEqual(process.argv.slice(2), process.argv.length===2 ? [] : ['--emit']);
if (process.argv.length===2) console.log('Offline assembly PASS', createHash('sha256').update(sql+'\n').digest('hex'));
else process.stdout.write(sql+'\n');
