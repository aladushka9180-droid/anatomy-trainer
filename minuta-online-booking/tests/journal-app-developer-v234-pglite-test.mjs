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
const listDevs = (org, app, actor) => as(actor).then(() =>
  scalar('select public.list_minuta_journal_app_developers_v234($1,$2) r', [org, app]));
const reports = actor => as(actor).then(() =>
  scalar('select public.get_minuta_journal_app_developer_reports_v234() r'));
const asNobody = () => db.exec("reset role; set role authenticated; set request.jwt.claim.sub='';");
const rec = async (app, ev, kind, day) => {
  await asService();
  return day === undefined
    ? scalar('select public.record_minuta_journal_app_event_v234($1,$2,$3) r', [app, ev, kind])
    : scalar('select public.record_minuta_journal_app_event_v234($1,$2,$3,$4::date) r', [app, ev, kind, day]);
};
const providerRec = (actor, app, ev, kind) => asService().then(() =>
  scalar('select public.record_minuta_journal_app_provider_event_v234($1,$2,$3,$4) r', [actor, app, ev, kind]));
const refusedRollback = async () => { try { await db.exec(rollback); return { message: '' }; } catch (e) { await db.exec('rollback'); return e; } };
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

  // Owner/admin reads the verified links of its own app; other roles and other orgs are denied.
  const l1 = await listDevs(org1, app1, 1);
  assert.equal(l1.app_id, app1); assert.equal(l1.organization_id, org1); assert.equal(l1.origin, 'https://app.example.test');
  assert.equal(l1.developers.length, 1); assert.equal(l1.developers[0].developer, U(2));
  assert.equal(l1.developers[0].origin, 'https://app.example.test'); assert.equal(l1.developers[0].origin_matches, true);
  assert.ok(l1.developers[0].assigned_at, 'assignment timestamp is returned');
  await assert.rejects(listDevs(org1, app1, 2), /integration_access_denied/);
  await assert.rejects(listDevs(org1, app1, 3), /integration_access_denied/);
  await assert.rejects(listDevs(org1, app2, 1), /journal_app_scope_denied/);
  await assert.rejects(listDevs(org1, null, 1), /invalid_journal_developer/);
  await asNobody();
  await assert.rejects(scalar('select public.list_minuta_journal_app_developers_v234($1,$2) r', [org1, app1]), /authentication_required/);
  await assert.rejects(scalar('select public.get_minuta_journal_app_developer_reports_v234() r'), /authentication_required/);
  await asRoot();
  assert.equal(await scalar(`select has_function_privilege('anon','public.list_minuta_journal_app_developers_v234(uuid,uuid)','execute')`), false);
  assert.equal(await scalar(`select has_function_privilege('anon','public.get_minuta_journal_app_developer_reports_v234()','execute')`), false);
  assert.equal(await scalar(`select has_function_privilege('service_role','public.list_minuta_journal_app_developers_v234(uuid,uuid)','execute')`), false);
  assert.equal(await scalar(`select has_function_privilege('service_role','public.get_minuta_journal_app_developer_reports_v234()','execute')`), false);
  assert.equal(await scalar(`select has_function_privilege('authenticated','public.list_minuta_journal_app_developers_v234(uuid,uuid)','execute')`), true);
  assert.equal(await scalar(`select has_function_privilege('authenticated','public.get_minuta_journal_app_developer_reports_v234()','execute')`), true);
  assert.equal(await scalar(`select has_function_privilege('service_role','public.record_minuta_journal_app_event_v234(uuid,uuid,text,date)','execute')`), true);
  assert.equal(await scalar(`select has_function_privilege('service_role','public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)','execute')`), true);
  assert.equal(await scalar(`select has_function_privilege('authenticated','public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)','execute')`), false);
  assert.equal(await scalar(`select has_function_privilege('anon','public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)','execute')`), false);

  // The developer sees only explicit assignments of the caller; updated_by (owner) grants nothing.
  assert.deepEqual(await reports(1), { apps: [] }, 'the editor is not the author');
  assert.deepEqual(await reports(2), { apps: [{ app_id: app1, organization_id: org1, title: 'Синтетическое приложение', origin: 'https://app.example.test', link_origin: 'https://app.example.test', origin_matches: true }] });
  assert.deepEqual(await reports(4), { apps: [] }, 'an unassigned user sees no apps');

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
  assert.deepEqual((await reports(4)).apps.map(a => a.app_id), [app2]);
  assert.deepEqual((await reports(2)).apps.map(a => a.app_id), [app1], 'each developer sees only their own apps');
  const l2 = await listDevs(org2, app2, 3);
  assert.deepEqual(l2.developers.map(d => [d.developer, d.origin_matches]), [[U(4), true]]);
  await assert.rejects(listDevs(org2, app1, 3), /journal_app_scope_denied/);

  // Origin move revokes the report until the owner confirms the link again; the old counts stay.
  await save(org1, app1, 'Синтетическое приложение', 'https://moved.example.test/view', "array['journal','booking']", true, 1, 1);
  await assert.rejects(stats(app1, d0, today, 2), /app_access_denied/);
  assert.deepEqual(await reports(2), { apps: [{ app_id: app1, organization_id: org1, title: 'Синтетическое приложение', origin: 'https://moved.example.test', link_origin: 'https://app.example.test', origin_matches: false }] });
  const movedLinks = await listDevs(org1, app1, 1);
  assert.equal(movedLinks.origin, 'https://moved.example.test');
  assert.equal(movedLinks.developers[0].origin, 'https://app.example.test');
  assert.equal(movedLinks.developers[0].origin_matches, false);
  const reconfirmed = await assign(org1, app1, U(2), 1);
  assert.equal(reconfirmed.origin, 'https://moved.example.test');
  assert.deepEqual(counts(await stats(app1, d0, today, 2)), [1, 2, 1]);
  assert.equal((await reports(2)).apps[0].origin_matches, true);
  assert.equal((await listDevs(org1, app1, 1)).developers[0].origin_matches, true);

  // Trusted producer path for the backend Edge Function: only an active member of the
  // enabled application's organization can report use/error, once, with the server date.
  const p1 = await providerRec(U(1), app1, E(31), 'use');
  assert.deepEqual(p1, { ok: true, app_id: app1, event_id: E(31), kind: 'use', day: today, recorded: true });
  assert.equal((await providerRec(U(1), app1, E(31), 'use')).recorded, false, 'provider retry is idempotent');
  assert.equal((await providerRec(U(1), app1, E(32), 'error')).kind, 'error');
  await assert.rejects(providerRec(U(1), app1, E(33), 'install'), /invalid_journal_event/);
  await assert.rejects(providerRec(null, app1, E(33), 'use'), /invalid_journal_event/);
  await assert.rejects(providerRec(U(2), app1, E(33), 'use'), /app_event_denied/, 'assigned developer is not an organization member');
  await assert.rejects(providerRec(U(3), app1, E(33), 'use'), /app_event_denied/, 'another organization member is denied');
  await assert.rejects(providerRec(U(1), A(99), E(33), 'use'), /app_event_denied/);
  await as(1);
  await assert.rejects(scalar('select public.record_minuta_journal_app_provider_event_v234($1,$2,$3,$4) r', [U(1), app1, E(34), 'use']), /permission denied/, 'authenticated clients cannot call the provider wrapper');
  await asService();
  assert.deepEqual(counts(await stats(app1, d0, today, 2)), [1, 3, 2], 'provider use/error reach the developer report');

  // Installation lifecycle: disabling adds nothing and stops provider events, enabling again is a new install.
  await save(org1, app1, 'Синтетическое приложение', 'https://moved.example.test/view', "array['journal']", false, 2, 1);
  await assert.rejects(providerRec(U(1), app1, E(35), 'use'), /app_event_denied/, 'disabled application takes no events');
  assert.deepEqual(counts(await stats(app1, d0, today, 2)), [1, 3, 2], 'disabling is not an install');
  await save(org1, app1, 'Синтетическое приложение', 'https://moved.example.test/view', "array['journal']", true, 3, 1);
  assert.deepEqual(counts(await stats(app1, d0, today, 2)), [2, 3, 2], 're-enabling is a new install');

  // Revocation: only the organization owner, and it takes effect immediately.
  await assert.rejects(revokeDev(org1, app1, U(2), 2), /integration_access_denied/);
  await assert.rejects(revokeDev(org2, app1, U(2), 3), /journal_app_scope_denied/);
  assert.deepEqual(await revokeDev(org1, app1, U(2), 1), { ok: true, app_id: app1, developer: U(2), removed: true });
  await assert.rejects(stats(app1, d0, today, 2), /app_access_denied/);
  assert.deepEqual(await reports(2), { apps: [] }, 'revoked developer loses the app list too');
  assert.deepEqual((await listDevs(org1, app1, 1)).developers, [], 'the owner list is empty after revocation');
  assert.equal((await revokeDev(org1, app1, U(2), 1)).removed, false);

  // Rollback is forbidden under locks while events or developer links exist.
  await asRoot();
  const appsBefore = await sql('select id,organization_id,title,app_url,origin,enabled,revision,updated_by from public.journal_apps_v209 order by id');
  const eventsBefore = await sql('select app_id,event_id,kind,day::text,source from public.minuta_journal_app_events_v234 order by app_id,event_id');
  assert.ok(eventsBefore.length >= 8, 'history exists before the rollback attempt');
  assert.match(String((await refusedRollback()).message || ''), /journal_app_developer_data_retention_hold/);
  assert.equal(await scalar(`select to_regclass('public.minuta_journal_app_events_v234') is null`), false, 'refused rollback keeps the tables');
  assert.equal(await scalar(`select to_regprocedure('public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)') is null`), false);
  assert.equal(await scalar(`select count(*)::int from pg_trigger where tgname='minuta_journal_app_install_lifecycle_v234'`), 1);
  assert.deepEqual(await sql('select app_id,event_id,kind,day::text,source from public.minuta_journal_app_events_v234 order by app_id,event_id'), eventsBefore);
  // Even with events removed, a developer link alone keeps the hold.
  await assign(org1, app1, U(2), 1);
  await asRoot();
  await db.query('delete from public.minuta_journal_app_events_v234');
  assert.match(String((await refusedRollback()).message || ''), /journal_app_developer_data_retention_hold/);
  assert.equal((await sql('select count(*)::int c from public.minuta_journal_app_developers_v234'))[0].c, 2, 'developer links are kept');
  await db.query('delete from public.minuta_journal_app_developers_v234');

  // Synthetic rows are cleaned: rollback removes only the candidate, is idempotent and ends at an empty down.
  await db.exec(rollback); await db.exec(rollback);
  assert.equal(await scalar(`select to_regclass('public.minuta_journal_app_events_v234') is null`), true);
  assert.equal(await scalar(`select to_regclass('public.minuta_journal_app_developers_v234') is null`), true);
  assert.equal(await scalar(`select to_regprocedure('public.get_minuta_journal_app_stats_v234(uuid,date,date)') is null`), true);
  assert.equal(await scalar(`select to_regprocedure('public.record_minuta_journal_app_event_v234(uuid,uuid,text,date)') is null`), true);
  assert.equal(await scalar(`select to_regprocedure('public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)') is null`), true);
  assert.equal(await scalar(`select to_regprocedure('public.list_minuta_journal_app_developers_v234(uuid,uuid)') is null`), true);
  assert.equal(await scalar(`select to_regprocedure('public.get_minuta_journal_app_developer_reports_v234()') is null`), true);
  assert.equal(await scalar(`select count(*)::int from pg_trigger where tgname='minuta_journal_app_install_lifecycle_v234'`), 0);
  assert.deepEqual(await sql('select id,organization_id,title,app_url,origin,enabled,revision,updated_by from public.journal_apps_v209 order by id'), appsBefore, 'v209 rows are untouched by rollback');
  const after = await save(org1, app1, 'После отката', 'https://moved.example.test/view', "array['journal']", false, 4, 1);
  assert.equal(after.revision, 5);

  // Re-apply works after a clean down: the lifecycle trigger and provider wrapper live again, then roll back to empty down.
  await asRoot();
  await db.exec(apply);
  const enabledAgain = await save(org1, app1, 'После отката', 'https://moved.example.test/view', "array['journal']", true, 5, 1);
  assert.equal(enabledAgain.revision, 6);
  await asRoot();
  assert.deepEqual(await sql('select kind,source from public.minuta_journal_app_events_v234 where app_id=$1', [app1]), [{ kind: 'install', source: 'lifecycle' }]);
  assert.equal((await providerRec(U(1), app1, E(36), 'use')).recorded, true, 'provider wrapper works after re-apply');
  await asRoot();
  await db.query('delete from public.minuta_journal_app_events_v234');
  await db.exec(rollback);
  assert.equal(await scalar(`select to_regclass('public.minuta_journal_app_events_v234') is null`), true, 'final state is an empty down');
  console.log('PASS v234 verified developer link, lifecycle install, trusted events and provider wrapper, private report (1/3/2), owner and developer lists, scope, dedup/conflict, origin change, revoke, locked rollback hold, clean down, re-apply');
} finally {
  await db.close();
}
