import { readFileSync, readdirSync, mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fixtureSQL, ids } from './provider-visit-terms-v197-fixture.mjs';

const { PGlite } = await import(process.env.MINUTA_PGLITE_MODULE
  ? pathToFileURL(process.env.MINUTA_PGLITE_MODULE).href : '@electric-sql/pglite');
const db = new PGlite();
const dir = mkdtempSync(join(tmpdir(), 'eldion-pair-'));
const app = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(join(app, name),'utf8').replaceAll('\r','');
const commands = {};
try {
  for (const phase of ['check','apply','rollback','observe']) {
    const path = join(dir, phase+'.sql');
    execFileSync(process.execPath,[join(app,'scripts/calendar-duration-release.mjs'), phase,path]);
    commands[phase] = readFileSync(path,'utf8');
  }
  await db.exec(fixtureSQL);
  for (const n of [53,156]) await db.exec(read('supabase-migration-v'+n+'.sql'));
  const folder = '../supabase/migrations/';
  await db.exec(read(folder+readdirSync(join(app,folder)).find(x=>x.endsWith('_provider_visit_terms_v197.sql'))));
  const calendar = read('supabase-migration-v142.sql').match(/create or replace function public\.ensure_minuta_integration_block_service_v142\([\s\S]*?\$\$;/i)[0];
  const normalize = read('supabase-migration-v160.sql').match(/create function public\.minuta_normalize_service_name_v160\([\s\S]*?\$\$;/i)[0];
  await db.exec(`alter table public.bookings add column slot_end timestamp generated always as
      ((booking_date + booking_time) + make_interval(mins => duration_minutes)) stored;
    alter table public.services add column created_at timestamptz not null default now();
    create function extensions.gen_random_uuid() returns uuid language sql as $$select pg_catalog.gen_random_uuid()$$;
    ${normalize}
    ${calendar}
    revoke all on function public.ensure_minuta_integration_block_service_v142(uuid) from public,anon,authenticated,service_role;
    update public.services set name='__PRIMETIME_EXTERNAL_CALENDAR__' where id='${ids.service}';`);
  await db.exec(commands.check);
  // A failure in the second migration must leave both original functions intact.
  await assert.rejects(db.exec(commands.apply
    .replace('if actual=after_hash then return; end if;', "raise exception 'forced_second_error';")), /forced_second_error/);
  await db.exec('rollback;');
  await db.exec(commands.check);
  await db.exec(commands.apply);
  await db.exec(commands.observe);
  const ensure = async () => (await db.query('select public.ensure_minuta_integration_block_service_v142($1) as id',[ids.actor])).rows[0].id;
  const created = await ensure();
  assert.notEqual(created, ids.service);
  assert.equal(await ensure(),created);
  await db.exec(commands.rollback);
  await db.exec(commands.check);
  await db.exec(commands.apply);
  await db.exec(commands.observe);
  assert.equal(await ensure(),created);
  const result = await db.query('select id,name,price_rub,active from public.services where performer_id=$1',[ids.actor]);
  assert.equal(result.rows.length,2);
  assert.deepEqual(result.rows.find(row=>row.id===ids.service),{id:ids.service,name:'__PRIMETIME_EXTERNAL_CALENDAR__',price_rub:20,active:true});
  assert.equal(result.rows.find(row=>row.id===created).active,false);
  console.log('PASS pair, atomic failure, grants, calendar collision, stable retry, rollback and reapply');
} finally {
  await db.close();
  for (const name of ['check','apply','rollback','observe']) rmSync(join(dir,name+'.sql'),{force:true});
  rmdirSync(dir);
}
