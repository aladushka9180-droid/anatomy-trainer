// Isolated two-session PostgreSQL check for sql-candidates/org-plan-license (v233).
// Requires a disposable local database (MINUTA_TEST_DATABASE_URL on 127.0.0.1/localhost only).
// Real v65 table shapes and the v142 owner guard from the repository; no production DB.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Client } = require(process.env.MINUTA_PG_MODULE || 'pg');
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const apply = read('../sql-candidates/org-plan-license/apply.sql');
const v142 = read('../supabase-migration-v142.sql');
const ownerGuard = v142.match(/create or replace function public\.require_minuta_integration_owner_v142\([\s\S]*?\$\$;/);
assert.ok(ownerGuard, 'v142 owner guard');
const url = process.env.MINUTA_TEST_DATABASE_URL || '';
const host = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error('MINUTA_TEST_DATABASE_URL must point to a disposable local database (127.0.0.1/localhost)');
  process.exit(2);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const pad = n => String(n).padStart(12, '0');
const U = n => '00000000-0000-0000-0000-' + pad(n);
const O = n => '10000000-0000-0000-0000-' + pad(n);
const R = n => '30000000-0000-0000-0000-' + pad(n);
const orgs = { A: O(1), B: O(2), C: O(3), D: O(4), E: O(5), F: O(6) };
const owner = U(1);

const clients = [];
async function connect(name) {
  const client = new Client({ connectionString: url, application_name: name });
  await client.connect();
  await client.query("set statement_timeout='20s'");
  clients.push(client);
  return client;
}
const asOwner = async (client, user) => {
  await client.query('reset role'); await client.query('set role authenticated');
  await client.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
};
const asRoot = async client => { await client.query('reset role'); await client.query("select set_config('request.jwt.claim.sub','',false)"); };
const pidOf = async client => (await client.query('select pg_backend_pid()::int p')).rows[0].p;
const waitAdvisory = async (admin, pid, timeoutMs = 6000) => {
  const t0 = Date.now();
  for (;;) {
    const { rows } = await admin.query('select wait_event_type,wait_event,state from pg_stat_activity where pid=$1', [pid]);
    if (rows[0] && rows[0].wait_event_type === 'Lock' && rows[0].wait_event === 'advisory') return true;
    if (Date.now() - t0 > timeoutMs) return false;
    await sleep(25);
  }
};
const changeSql = 'select public.change_minuta_org_plan_v233($1,$2,$3,$4,$5) r';
const callChange = (client, org, req, command, plan, rev) => client.query(changeSql, [org, R(req), command, plan, rev]);
const changeError = async (client, org, req, command, plan, rev) => {
  try { await callChange(client, org, req, command, plan, rev); return { code: '', message: '' }; } catch (e) { return e; }
};
const planOf = async (admin, org) => (await admin.query('select plan,revision from public.minuta_org_licenses_v233 where organization_id=$1', [org])).rows[0];
const bookable = async (admin, org) => (await admin.query('select count(*)::int c from public.organization_memberships where organization_id=$1 and active and is_bookable', [org])).rows[0].c;
const insertMember = (client, org, user, role = 'specialist', bookableFlag = true, active = true) =>
  client.query('insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,$3,$4,$5)', [org, user, role, bookableFlag, active]);

const admin = await connect('v233_admin');
let rpc, sA, sB;
try {
  await admin.query(`
    do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
      if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
    end $$;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.organizations (
      id uuid primary key default gen_random_uuid(),
      status text not null default 'active' check (status in ('active','suspended'))
    );
    create table public.locations (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      name text not null,
      active boolean not null default true,
      is_primary boolean not null default false
    );
    create unique index locations_one_primary_per_org_idx on public.locations (organization_id) where is_primary;
    create table public.organization_memberships (
      organization_id uuid not null references public.organizations(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      role text not null check (role in ('owner', 'admin', 'specialist')),
      is_bookable boolean not null default false,
      active boolean not null default true,
      primary key (organization_id, user_id)
    );
    insert into auth.users select ('00000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 100) g;
    insert into public.organizations(id,status) values ${Object.values(orgs).map(o => `('${o}','active')`).join(',')};
    ${ownerGuard[0]}
  `);
  await admin.query(apply);
  await admin.query(apply); // Idempotent re-apply.

  // Seeding: contour orgs A-E, real non-contour org F.
  for (const [org, users] of [
    [orgs.A, [10, 11, 12, 13]], [orgs.B, [20, 21, 22, 23, 24]], [orgs.C, [30, 31, 32, 33, 34]],
    [orgs.D, []], [orgs.E, [40, 41]]]) {
    await admin.query('insert into public.minuta_org_plan_contour_v233(organization_id) values ($1)', [org]);
    for (const orgId of [org]) await insertMember(admin, orgId, owner, 'owner', false, true);
    for (const n of users) await insertMember(admin, org, U(n));
  }
  await admin.query('insert into public.minuta_org_plan_contour_v233(organization_id) values ($1)', [orgs.F]);
  await admin.query('delete from public.minuta_org_plan_contour_v233 where organization_id=$1', [orgs.F]);
  await insertMember(admin, orgs.F, owner, 'owner', false, true);
  for (const org of [orgs.A, orgs.B, orgs.C, orgs.E]) {
    await admin.query(`insert into public.locations(organization_id,name,active,is_primary) values ($1,'Главный филиал',true,true)`, [org]);
  }
  await admin.query(`insert into public.locations(id,organization_id,name,active,is_primary) values ($1,$2,'Второй выключенный',false,false)`, [R(900), orgs.E]);

  rpc = await connect('v233_rpc');
  await asOwner(rpc, owner);
  const started = async (org, plan, req) => {
    const r = await callChange(rpc, org, req, 'start', plan, 0);
    assert.equal(r.rows[0].r.revision, 1);
    return r.rows[0].r;
  };
  await started(orgs.A, 'team', 101);
  await started(orgs.B, 'business', 102);
  await started(orgs.C, 'business', 103);
  const d4 = await started(orgs.D, 'team', 401); // receipt kept for the replay-under-lock check
  await started(orgs.E, 'team', 105);

  // 1. Last seat race: A holds the fifth seat uncommitted, B waits and is refused after the commit.
  sA = await connect('v233_sA'); sB = await connect('v233_sB');
  await asRoot(sA); await asRoot(sB);
  await sA.query('begin');
  await insertMember(sA, orgs.A, U(14));
  const sleepA1 = sA.query('select pg_sleep(1.5)');
  const pidB1 = await pidOf(sB);
  const insertB1 = insertMember(sB, orgs.A, U(15)).then(() => ({ code: '', message: '' }), e => e);
  assert.equal(await waitAdvisory(admin, pidB1), true, 'B waited on the advisory lock before A committed');
  await sleepA1; await sA.query('commit');
  const errB1 = await insertB1;
  assert.equal(errB1.code, '23514'); assert.equal(errB1.message, 'plan_limit_exceeded');
  assert.equal(await bookable(admin, orgs.A), 5, 'parallel insert never exceeded the team limit of 5');

  // 2a. Plan change while a member grows: A changes business->team uncommitted, B waits and is refused after commit.
  await asRoot(sA);
  await asOwner(sA, owner);
  await sA.query('begin');
  const changeA2 = await callChange(sA, orgs.B, 201, 'change', 'team', 1);
  assert.equal(changeA2.rows[0].r.plan, 'team'); assert.equal(changeA2.rows[0].r.revision, 2);
  const sleepA2 = sA.query('select pg_sleep(1.5)');
  await asRoot(sB);
  const pidB2 = await pidOf(sB);
  const insertB2 = insertMember(sB, orgs.B, U(25)).then(() => ({ code: '', message: '' }), e => e);
  assert.equal(await waitAdvisory(admin, pidB2), true, 'B waited while the plan change was uncommitted');
  await sleepA2; await sA.query('commit');
  const errB2 = await insertB2;
  assert.equal(errB2.code, '23514'); assert.equal(errB2.message, 'plan_limit_exceeded');
  assert.deepEqual(await planOf(admin, orgs.B), { plan: 'team', revision: 2 });
  assert.equal(await bookable(admin, orgs.B), 5, 'growth during the change never exceeded the new plan');

  // 2b. Change waits for an uncommitted growth and re-checks capacity with a fresh count.
  await asRoot(sA);
  await sA.query('begin');
  await insertMember(sA, orgs.C, U(35)); // 6 bookable, still fits business
  const sleepA3 = sA.query('select pg_sleep(1.5)');
  await asOwner(sB, owner);
  const pidB3 = await pidOf(sB);
  const changeB3 = changeError(sB, orgs.C, 301, 'change', 'team', 1);
  assert.equal(await waitAdvisory(admin, pidB3), true, 'plan change waited for the uncommitted growth');
  await sleepA3; await sA.query('commit');
  const errB3 = await changeB3;
  assert.equal(errB3.code, '23514'); assert.equal(errB3.message, 'plan_capacity_exceeded');
  assert.deepEqual(await planOf(admin, orgs.C), { plan: 'business', revision: 1 }, 'refused change wrote nothing');
  assert.equal((await admin.query('select count(*)::int c from public.minuta_org_license_receipts_v233 where organization_id=$1', [orgs.C])).rows[0].c, 1, 'refused change wrote no receipt beyond the initial start');

  // 3. Role is re-checked under the lock before replay and before a new write.
  await asRoot(sA);
  await sA.query('begin');
  await sA.query("select pg_advisory_xact_lock(hashtextextended($1::text,23301))", [orgs.D]);
  await sA.query("update public.organization_memberships set role='specialist' where organization_id=$1 and user_id=$2", [orgs.D, owner]);
  const sleepA4 = sA.query('select pg_sleep(1.5)');
  await asOwner(sB, owner);
  const pidB4 = await pidOf(sB);
  const replayB4 = changeError(sB, orgs.D, 401, 'start', 'team', 0); // exact replay of the stored receipt
  assert.equal(await waitAdvisory(admin, pidB4), true, 'replay waited for the lock while the role change was uncommitted');
  await sleepA4; await sA.query('commit');
  const errReplay = await replayB4;
  assert.equal(errReplay.code, '42501'); assert.equal(errReplay.message, 'integration_access_denied', 'replay is refused after the demotion committed');
  const errWrite = await changeError(sB, orgs.D, 402, 'change', 'business', 1);
  assert.equal(errWrite.code, '42501'); assert.equal(errWrite.message, 'integration_access_denied', 'new write is refused for the demoted user');
  assert.deepEqual(await planOf(admin, orgs.D), { plan: 'team', revision: 1 });
  assert.equal((await admin.query('select count(*)::int c from public.minuta_org_license_receipts_v233 where organization_id=$1', [orgs.D])).rows[0].c, 1, 'refused replay and write made no changes');
  await admin.query("update public.organization_memberships set role='owner' where organization_id=$1 and user_id=$2", [orgs.D, owner]);
  const replayOk = await callChange(sB, orgs.D, 401, 'start', 'team', 0);
  assert.deepEqual(replayOk.rows[0].r, d4, 'the same receipt replays for the owner again');
  const writeOk = await callChange(sB, orgs.D, 402, 'change', 'business', 1);
  assert.equal(writeOk.rows[0].r.plan, 'business'); assert.equal(writeOk.rows[0].r.revision, 2);

  // 4. Expired tariff: an upsert of an existing member/location without growth works, growth does not.
  await admin.query('update public.minuta_org_licenses_v233 set started_on=current_date-2, until_at=current_date-1 where organization_id=$1', [orgs.E]);
  await asOwner(rpc, owner);
  const expiredState = (await rpc.query('select public.get_minuta_org_plan_state_v233($1) r', [orgs.E])).rows[0].r;
  assert.equal(expiredState.mode, 'expired'); assert.equal(expiredState.allowed, false);
  await asRoot(admin);
  await admin.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,'admin',true,true)
    on conflict(organization_id,user_id) do update set role=excluded.role, is_bookable=excluded.is_bookable, active=excluded.active`, [orgs.E, U(40)]);
  assert.equal((await admin.query('select role from public.organization_memberships where organization_id=$1 and user_id=$2', [orgs.E, U(40)])).rows[0].role, 'admin');
  await admin.query(`insert into public.locations(id,organization_id,name,active,is_primary)
    select id,organization_id,name,active,is_primary from public.locations where organization_id=$1 and is_primary
    on conflict(id) do update set name=excluded.name, active=excluded.active`, [orgs.E]);
  const growthCases = [
    () => insertMember(admin, orgs.E, U(42)),
    () => admin.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,'owner',true,true)
      on conflict(organization_id,user_id) do update set is_bookable=excluded.is_bookable`, [orgs.E, owner]),
    () => admin.query(`insert into public.locations(organization_id,name,active) values ($1,'Новый активный',true)`, [orgs.E]),
    () => admin.query(`insert into public.locations(id,organization_id,name,active,is_primary) values ($1,$2,'Второй выключенный',true,false)
      on conflict(id) do update set active=excluded.active`, [R(900), orgs.E])
  ];
  for (const run of growthCases) {
    const err = await run().then(() => ({ code: '', message: '' }), e => e);
    assert.equal(err.code, '23514'); assert.equal(err.message, 'plan_limit_exceeded', 'expired tariff refuses growth, including upsert growth');
  }
  assert.equal(await bookable(admin, orgs.E), 2);
  // Even a no-growth upsert takes the shared lock; a parallel growth waits and is refused after commit.
  await asRoot(sA); await asRoot(sB);
  await sA.query('begin');
  await sA.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,'specialist',true,true)
    on conflict(organization_id,user_id) do update set role=excluded.role, is_bookable=excluded.is_bookable, active=excluded.active`, [orgs.E, U(40)]);
  const sleepA5 = sA.query('select pg_sleep(1.5)');
  const pidB5 = await pidOf(sB);
  const insertB5 = insertMember(sB, orgs.E, U(43)).then(() => ({ code: '', message: '' }), e => e);
  assert.equal(await waitAdvisory(admin, pidB5), true, 'growth waited behind a no-growth upsert');
  await sleepA5; await sA.query('commit');
  const errB5 = await insertB5;
  assert.equal(errB5.code, '23514'); assert.equal(errB5.message, 'plan_limit_exceeded');
  assert.equal(await bookable(admin, orgs.E), 2);

  // 5. A real free organization outside the contour is never restricted by the simulation.
  await asOwner(rpc, owner);
  const freeState = (await rpc.query('select public.get_minuta_org_plan_state_v233($1) r', [orgs.F])).rows[0].r;
  assert.equal(freeState.contour, false); assert.equal(freeState.mode, 'free'); assert.equal(freeState.allowed, true);
  const startDenied = await changeError(rpc, orgs.F, 501, 'start', 'team', 0);
  assert.equal(startDenied.code, '22023'); assert.equal(startDenied.message, 'test_contour_required');
  await asRoot(admin);
  await admin.query(`insert into public.minuta_org_licenses_v233(organization_id,plan,started_on,until_at,revision,updated_by)
    values ($1,'team',current_date-10,current_date-1,3,$2)`, [orgs.F, owner]);
  for (const n of [50, 51, 52, 53, 54, 55, 56, 57, 58, 59]) await insertMember(admin, orgs.F, U(n));
  await admin.query(`insert into public.locations(organization_id,name,active) values ($1,'Филиал 1',true),($1,'Филиал 2',true)`, [orgs.F]);
  await asOwner(rpc, owner);
  const simulated = (await rpc.query('select public.get_minuta_org_plan_state_v233($1) r', [orgs.F])).rows[0].r;
  assert.equal(simulated.contour, false); assert.equal(simulated.mode, 'expired'); assert.equal(simulated.allowed, true);
  assert.equal(simulated.staff_used, 10); assert.equal(simulated.locations_used, 2, 'real free organization keeps adding people and branches');

  console.log('PASS v233 two-session: last-seat race, change-vs-growth both orders, role re-check under lock for replay and write, expired upsert no-growth/growth, real free organization unrestricted');
} finally {
  for (const client of clients) { try { await client.end(); } catch {} }
}
