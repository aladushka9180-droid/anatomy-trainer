// Isolated PGlite check for sql-candidates/journal-app-developer (v234).
// Real v209 migration and the v142 owner guard from the repository; no network, no production DB.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(process.env.MINUTA_PGLITE_MODULE ? pathToFileURL(process.env.MINUTA_PGLITE_MODULE).href : '@electric-sql/pglite');
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const apply = read('../sql-candidates/journal-app-developer/apply.sql');
const rollback = read('../sql-candidates/journal-app-developer/rollback.sql');
const v209 = read('../supabase-migration-v209-journal-apps.sql');
const v142 = read('../supabase-migration-v142.sql');
const ownerGuard = v142.match(/create or replace function public\.require_minuta_integration_owner_v142\([\s\S]*?\$\$;/);
assert.ok(ownerGuard, 'v142 owner guard');

const db = new PGlite();
const sql = async (s, p = []) => (await db.query(s, p)).rows;
const scalar = async (s, p = []) => Object.values((await sql(s, p))[0])[0];
const pad = n => String(n).padStart(12, '0');
const U = n => '00000000-0000-0000-0000-' + pad(n);
const O = n => '10000000-0000-0000-0000-' + pad(n);
const A = n => '20000000-0000-0000-0000-' + pad(n);
const E = n => '40000000-0000-0000-0000-' + pad(n);
const org1 = O(1), org2 = O(2), app1 = A(1), app2 = A(2);
const as = async n => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${U(n)}';`);
const asRoot = () => db.exec('reset role');
const asService = () => db.exec("reset role; set role service_role; set request.jwt.claim.sub='';");
const today = await scalar('select current_date::text d');
const shift = async (d, n) => scalar('select ($1::date + $2::integer)::date::text d', [d, n]);
const d0 = await shift(today, -1), dPlus = await shift(today, 1);
const save = (org, app, title, url, slots, enabled, rev, actor) => as(actor).then(() =>
  scalar(`select public.save_minuta_journal_app_v209($1,$2,$3,$4,${slots}::text[],$5,$6) r`, [org, app, title, url, enabled, rev]));
const assign = (org, app, dev, actor) => as(actor).then(() =>
  scalar('select public.assign_minuta_journal_app_developer_v234($1,$2,$3) r', [org, app, dev]));
const revokeDev = (org, app, dev, actor) => as(actor).then(() =>
  scalar('select public.revoke_minuta_journal_app_developer_v234($1,$2,$3) r', [org, app, dev]));
const stats = (app, from, to, actor) => as(actor).then(() =>
  scalar('select public.get_minuta_journal_app_stats_v234($1,$2::date,$3::date) r', [app, from, to]));
const rec = async (app, ev, kind, day) => {
  await asService();
  return day === undefined
    ? scalar('select public.record_minuta_journal_app_event_v234($1,$2,$3) r', [app, ev, kind])
    : scalar('select public.record_minuta_journal_app_event_v234($1,$2,$3,$4::date) r', [app, ev, kind, day]);
};
const counts = s => [s.installs, s.uses, s.errors];

try {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.organizations (
      id uuid primary key default gen_random_uuid(),
      status text not null default 'active' check (status in ('active','suspended'))
    );
    create table public.organization_memberships (
      organization_id uuid not null references public.organizations(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      role text not null check (role in ('owner','admin','specialist')),
      active boolean not null default true,
      primary key (organization_id, user_id)
    );
    insert into auth.users select ('00000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 8) g;
    insert into public.organizations(id,status) values ('${org1}','active'),('${org2}','active');
    insert into public.organization_memberships(organization_id,user_id,role,active) values
      ('${org1}','${U(1)}','owner',true),('${org2}','${U(3)}','owner',true);
    ${ownerGuard[0]}
  `);
  await db.exec(v209);
  await asRoot(); await db.exec(apply); await db.exec(apply); // Re-apply is idempotent.

  // Registration of an enabled app records exactly one install through the lifecycle trigger.
  const r1 = await save(org1, app1, 'Синтетическое приложение', 'https://app.example.test/view', "array['journal','booking']", true, 0, 1);
  assert.equal(r1.revision, 1); assert.equal(r1.recovered, false);
  await asRoot();
  assert.equal(await scalar('select updated_by::text from public.journal_apps_v209 where id=$1', [app1]), U(1));
  assert.deepEqual(await sql('select kind,source,day::text from public.minuta_journal_app_events_v234 where app_id=$1', [app1]),
    [{ kind: 'install', source: 'lifecycle', day: today }]);
  assert.equal(await scalar('select count(*)::int from public.minuta_journal_app_events_v234 where app_id=$1', [app1]), 1);

  // updated_by is the editor (owner), not the author: the editor and an unassigned user get no report.
  await assert.rejects(stats(app1, d0, today, 1), /app_access_denied/);
  await assert.rejects(stats(app1, d0, today, 2), /app_access_denied/);

  // Clients cannot read or write the journal tables and cannot call the trusted recorder.
  await as(2);
  assert.equal(await scalar(`select has_table_privilege('authenticated','public.minuta_journal_app_events_v234','select,insert,update,delete')`), false);
  assert.equal(await scalar(`select has_table_privilege('authenticated','public.minuta_journal_app_developers_v234','select,insert,update,delete')`), false);
  await assert.rejects(sql('select * from public.minuta_journal_app_events_v234'), /permission denied/);
  await assert.rejects(sql(`insert into public.minuta_journal_app_events_v234(app_id,event_id,kind,day,source) values ('${app1}','${E(9)}','use','${today}','trusted_report')`), /permission denied/);
  await assert.rejects(scalar(`select public.record_minuta_journal_app_event_v234('${app1}','${E(9)}','use')`), /permission denied/);

  // Only an organization owner/admin assigns a developer; the app must belong to that organization.
  await assert.rejects(assign(org1, app1, U(2), 2), /integration_access_denied/);
  await assert.rejects(assign(org2, app1, U(2), 3), /journal_app_scope_denied/);
  await assert.rejects(assign(org1, app1, U(99), 1), /invalid_journal_developer/);
  const a1 = await assign(org1, app1, U(2), 1);
  assert.deepEqual(a1, { ok: true, app_id: app1, organization_id: org1, developer: U(2), origin: 'https://app.example.test' });

  // Assigned developer sees zero uses until the trusted source reports anything; listing apps records nothing.
  let s = await stats(app1, d0, today, 2);
  assert.deepEqual(s, { app_id: app1, organization_id: org1, first_day: d0, last_day: today, installs: 1, uses: 0, errors: 0 });
  await as(1);
  const listed = await scalar('select public.get_minuta_journal_apps_v209($1) r', [org1]);
  assert.equal(listed.apps.length, 1); assert.equal(listed.apps[0].enabled, true);
  assert.deepEqual(counts(await stats(app1, d0, today, 2)), [1, 0, 0], 'loading the slot or iframe is not a use');
  await assert.rejects(stats(app1, today, d0, 2), /invalid_period/);
  await assert.rejects(stats(app1, null, today, 2), /invalid_period/);

  // Trusted source: idempotent event_id, conflict on a different kind, install is refused from outside.
  const e1 = await rec(app1, E(1), 'use', d0);
  assert.equal(e1.recorded, true); assert.equal(e1.kind, 'use'); assert.equal(e1.day, d0);
  const dup = await rec(app1, E(1), 'use', today);
  assert.equal(dup.recorded, false); assert.equal(dup.day, d0, 'the original day is kept');
  await assert.rejects(rec(app1, E(1), 'error', d0), /journal_event_conflict/);
  await assert.rejects(rec(app1, E(2), 'install', d0), /invalid_journal_event/);
  await assert.rejects(rec(A(99), E(2), 'use', today), /invalid_journal_app/);
  assert.equal((await rec(app1, E(2), 'use', today)).recorded, true);
  assert.equal((await rec(app1, E(3), 'error', today)).recorded, true);
  await rec(app1, E(4), 'error', dPlus);
  s = await stats(app1, d0, today, 2);
  assert.deepEqual(counts(s), [1, 2, 1], 'window over two days');
  assert.deepEqual(counts(await stats(app1, today, today, 2)), [1, 1, 1], 'one day boundary');
  assert.deepEqual(counts(await stats(app1, d0, d0, 2)), [0, 1, 0], 'first day only');
  assert.deepEqual(counts(await stats(app1, dPlus, dPlus, 2)), [0, 0, 1], 'next day is separate');

  // Second organization: its own developer gets only its own app; the default day is today.
  await save(org2, app2, 'Второе приложение', 'https://second.example.test/app', "array['journal']", true, 0, 3);
  await assert.rejects(assign(org1, app2, U(4), 1), /journal_app_scope_denied/);
  await assign(org2, app2, U(4), 3);
  const e21 = await rec(app2, E(21), 'error');
  assert.equal(e21.day, today); assert.equal(e21.recorded, true);
  assert.deepEqual(counts(await stats(app2, d0, today, 4)), [1, 0, 1]);
  await assert.rejects(stats(app2, d0, today, 2), /app_access_denied/);
  await assert.rejects(stats(app1, d0, today, 4), /app_access_denied/);

  // Origin move revokes the report until the owner confirms the link again; the old counts stay.
  await save(org1, app1, 'Синтетическое приложение', 'https://moved.example.test/view', "array['journal','booking']", true, 1, 1);
  await assert.rejects(stats(app1, d0, today, 2), /app_access_denied/);
  const reconfirmed = await assign(org1, app1, U(2), 1);
  assert.equal(reconfirmed.origin, 'https://moved.example.test');
  assert.deepEqual(counts(await stats(app1, d0, today, 2)), [1, 2, 1]);

  // Installation lifecycle: disabling adds nothing, enabling again is a new install.
  await save(org1, app1, 'Синтетическое приложение', 'https://moved.example.test/view', "array['journal']", false, 2, 1);
  assert.deepEqual(counts(await stats(app1, d0, today, 2)), [1, 2, 1], 'disabling is not an install');
  await save(org1, app1, 'Синтетическое приложение', 'https://moved.example.test/view', "array['journal']", true, 3, 1);
  assert.deepEqual(counts(await stats(app1, d0, today, 2)), [2, 2, 1], 're-enabling is a new install');

  // Revocation: only the organization owner, and it takes effect immediately.
  await assert.rejects(revokeDev(org1, app1, U(2), 2), /integration_access_denied/);
  await assert.rejects(revokeDev(org2, app1, U(2), 3), /journal_app_scope_denied/);
  assert.deepEqual(await revokeDev(org1, app1, U(2), 1), { ok: true, app_id: app1, developer: U(2), removed: true });
  await assert.rejects(stats(app1, d0, today, 2), /app_access_denied/);
  assert.equal((await revokeDev(org1, app1, U(2), 1)).removed, false);

  // Rollback removes only the candidate: v209 apps stay intact and registration keeps working.
  await asRoot();
  const appsBefore = await sql('select id,organization_id,title,app_url,origin,enabled,revision,updated_by from public.journal_apps_v209 order by id');
  await db.exec(rollback); await db.exec(rollback);
  assert.equal(await scalar(`select to_regclass('public.minuta_journal_app_events_v234') is null`), true);
  assert.equal(await scalar(`select to_regclass('public.minuta_journal_app_developers_v234') is null`), true);
  assert.equal(await scalar(`select to_regprocedure('public.get_minuta_journal_app_stats_v234(uuid,date,date)') is null`), true);
  assert.equal(await scalar(`select to_regprocedure('public.record_minuta_journal_app_event_v234(uuid,uuid,text,date)') is null`), true);
  assert.equal(await scalar(`select count(*)::int from pg_trigger where tgname='minuta_journal_app_install_lifecycle_v234'`), 0);
  assert.deepEqual(await sql('select id,organization_id,title,app_url,origin,enabled,revision,updated_by from public.journal_apps_v209 order by id'), appsBefore, 'v209 rows are untouched by rollback');
  const after = await save(org1, app1, 'После отката', 'https://moved.example.test/view', "array['journal']", false, 4, 1);
  assert.equal(after.revision, 5);
  console.log('PASS v234 verified developer link, lifecycle install, trusted events, private report (1/2/1), scope, dedup/conflict, origin change, revoke, rollback');
} finally {
  await db.close();
}
