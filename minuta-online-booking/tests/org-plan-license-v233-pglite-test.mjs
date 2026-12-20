// Isolated PGlite check for sql-candidates/org-plan-license (v233).
// Real v65 table shapes and the v142 owner guard from the repository; no network, no production DB.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(process.env.MINUTA_PGLITE_MODULE ? pathToFileURL(process.env.MINUTA_PGLITE_MODULE).href : '@electric-sql/pglite');
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const apply = read('../sql-candidates/org-plan-license/apply.sql');
const rollback = read('../sql-candidates/org-plan-license/rollback.sql');
const v142 = read('../supabase-migration-v142.sql');
const html = read('../provider.html');
const ownerGuard = v142.match(/create or replace function public\.require_minuta_integration_owner_v142\([\s\S]*?\$\$;/);
assert.ok(ownerGuard, 'v142 owner guard');

const db = new PGlite();
const sql = async (s, p = []) => (await db.query(s, p)).rows;
const scalar = async (s, p = []) => Object.values((await sql(s, p))[0])[0];
const pad = n => String(n).padStart(12, '0');
const U = n => '00000000-0000-0000-0000-' + pad(n);
const O = n => '10000000-0000-0000-0000-' + pad(n);
const R = n => '30000000-0000-0000-0000-' + pad(n);
const org1 = O(1), org2 = O(2), uOwner = U(1), uSpec = U(2), uOther = U(3);
const as = async n => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${U(n)}';`);
const asRoot = () => db.exec('reset role');
const today = await scalar('select current_date::text d');
const plusMonth = async d => scalar(`select ($1::date + interval '1 month')::date::text d`, [d]);
const change = (org, req, command, plan, rev, actor = 1) => as(actor)
  .then(() => scalar('select public.change_minuta_org_plan_v233($1,$2,$3,$4,$5) r', [org, R(req), command, plan, rev]));
const state = async (org = org1, actor = 1) => { await as(actor); return scalar('select public.get_minuta_org_plan_state_v233($1) r', [org]); };

try {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.organizations (
      id uuid primary key default gen_random_uuid(),
      name text not null check (char_length(name) between 2 and 120),
      public_slug text not null default ('org-' || replace(gen_random_uuid()::text, '-', '')) check (public_slug ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
      status text not null default 'active' check (status in ('active','suspended')),
      public_booking_enabled boolean not null default false,
      created_by uuid references auth.users(id) on delete set null,
      legacy_performer_id uuid unique,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (public_slug)
    );
    create table public.locations (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(id) on delete cascade,
      name text not null check (char_length(name) between 2 and 120),
      timezone text not null default 'Europe/Samara' check (char_length(timezone) between 1 and 80),
      address text not null default '' check (char_length(address) <= 500),
      active boolean not null default true,
      is_primary boolean not null default false,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (id, organization_id)
    );
    create unique index locations_one_primary_per_org_idx on public.locations (organization_id) where is_primary;
    create table public.organization_memberships (
      organization_id uuid not null references public.organizations(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      role text not null check (role in ('owner', 'admin', 'specialist')),
      is_bookable boolean not null default false,
      active boolean not null default true,
      created_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      primary key (organization_id, user_id)
    );
    create index organization_memberships_active_user_idx on public.organization_memberships (user_id) where active;
    create index organization_memberships_active_role_idx on public.organization_memberships (organization_id, role) where active;
    insert into auth.users select ('00000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 100) g;
    insert into public.organizations(id,name,public_slug) values ('${org1}','Учебная организация 1','org-training-1'),('${org2}','Учебная организация 2','org-training-2');
    insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values
      ('${org1}','${uOwner}','owner',false,true),('${org1}','${uSpec}','specialist',true,true),('${org2}','${uOther}','owner',false,true);
    ${ownerGuard[0]}
  `);
  await asRoot(); await db.exec(apply);
  // The model is the same four plan cards the cabinet already shows.
  const plans = (await state()).plans;
  assert.equal(plans.length, 4);
  assert.deepEqual(plans.map(p => [p.plan, p.title, p.staff_limit, p.location_limit, p.monthly_price_rub, p.annual_price_rub]), [
    ['master', 'Мастер', 1, null, 490, 4900], ['team', 'Команда', 5, 1, 990, 9900],
    ['business', 'Бизнес', 15, 3, 1490, 14900], ['network', 'Сеть', 50, 10, 2490, 24900]]);
  for (const text of ['1 принимающий специалист', 'До 5 специалистов', '1 филиал', 'До 15 специалистов', 'До 3 филиалов', 'До 50 специалистов', 'До 10 филиалов']) {
    assert.ok(html.includes(text), 'provider.html card text: ' + text);
  }
  assert.ok(html.includes('Сейчас доступ без тарифа и оплаты'), 'free access note stays');

  await asRoot();
  const membersBefore = await sql('select organization_id,user_id,role,is_bookable,active from public.organization_memberships order by organization_id,user_id');
  const locationsBefore = await sql('select id,organization_id,name,active from public.locations order by id');

  await db.exec(apply); // Re-apply is idempotent.
  assert.deepEqual(await sql('select organization_id,user_id,role,is_bookable,active from public.organization_memberships order by organization_id,user_id'), membersBefore, 'composition is not touched');
  assert.deepEqual(await sql('select id,organization_id,name,active from public.locations order by id'), locationsBefore, 'locations are not touched');

  // Free access: no license row means no limits at all.
  let s = await state();
  assert.equal(s.mode, 'free'); assert.equal(s.revision, 0); assert.equal(s.allowed, true);
  assert.equal(s.staff_used, 1); assert.equal(s.locations_used, 0);
  await asRoot();
  await db.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active)
    select $1,('00000000-0000-0000-0000-'||lpad(g::text,12,'0'))::uuid,'specialist',true,true from generate_series(10,60) g`, [org1]);
  await db.query(`insert into public.locations(organization_id,name,active) values ($1,'Филиал A',true),($1,'Филиал B',true)`, [org1]);
  assert.equal((await state()).allowed, true, 'free access has no cap (51 bookable, 2 locations)');
  await asRoot();
  await db.exec(`delete from public.organization_memberships where organization_id='${org1}' and user_id::text > '00000000-0000-0000-0000-000000000003' and user_id<>'${uSpec}'; delete from public.locations`);
  assert.equal((await state()).staff_used, 1);

  // Start: owner only, one calendar month, boundary excluded later.
  await assert.rejects(change(org1, 1, 'start', 'team', 0, 2), /integration_access_denied/);
  await assert.rejects(change(org1, 1, 'start', 'team', 0, 3), /integration_access_denied/);
  await assert.rejects(state(org1, 2), /integration_access_denied/);
  await asRoot(); await db.query(`insert into public.locations(organization_id,name,is_primary,active) values ($1,'Главный филиал',true,true)`, [org1]);
  await as(1);
  const until0 = await plusMonth(today);
  let r = await change(org1, 1, 'start', 'team', 0);
  assert.deepEqual(r, { ok: true, organization_id: org1, command: 'start', plan: 'team', started_on: today, until_at: until0, revision: 1 });
  s = await state();
  assert.equal(s.mode, 'licensed'); assert.equal(s.plan, 'team'); assert.equal(s.staff_limit, 5); assert.equal(s.location_limit, 1);
  assert.equal(s.staff_used, 1); assert.equal(s.locations_used, 1); assert.equal(s.allowed, true);

  // Server-side checks on the real composition: only growth beyond the plan is refused.
  const addMember = (n, role, bookable, active) => db.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,$3,$4,$5)`, [org1, U(n), role, bookable, active]);
  await asRoot();
  for (const n of [11, 12, 13, 14]) await addMember(n, 'specialist', true, true); // 5 bookable total
  await assert.rejects(addMember(15, 'specialist', true, true), /plan_limit_exceeded/);
  await addMember(16, 'admin', false, true); // admin without appointments does not consume the limit
  await addMember(17, 'specialist', true, false); // inactive does not consume the limit
  await assert.rejects(db.query(`update public.organization_memberships set active=true where organization_id=$1 and user_id=$2`, [org1, U(17)]), /plan_limit_exceeded/);
  await db.query(`update public.organization_memberships set active=false where organization_id=$1 and user_id=$2`, [org1, U(14)]);
  await db.query(`update public.organization_memberships set active=true where organization_id=$1 and user_id=$2`, [org1, U(17)]);
  await db.query(`update public.organization_memberships set active=false where organization_id=$1 and user_id=$2`, [org1, U(17)]);
  await db.query(`update public.organization_memberships set active=true where organization_id=$1 and user_id=$2`, [org1, U(14)]);
  await assert.rejects(db.query(`insert into public.locations(organization_id,name,active) values ($1,'Второй активный',true)`, [org1]), /plan_limit_exceeded/);
  const loc2 = await scalar(`insert into public.locations(organization_id,name,active) values ($1,'Второй выключенный',false) returning id`, [org1]);
  await assert.rejects(db.query(`update public.locations set active=true where id=$1`, [loc2]), /plan_limit_exceeded/);
  await db.query(`update public.locations set active=false where organization_id=$1 and is_primary`, [org1]);
  await db.query(`update public.locations set active=true where id=$1`, [loc2]);
  await db.query(`update public.locations set active=false where id=$1`, [loc2]);
  await db.query(`update public.locations set active=true where organization_id=$1 and is_primary`, [org1]);

  // Change keeps the term; reversal/conflict/stale revision are refused.
  r = await change(org1, 2, 'change', 'business', 1);
  assert.deepEqual(r, { ok: true, organization_id: org1, command: 'change', plan: 'business', started_on: today, until_at: until0, revision: 2 });
  await asRoot();
  await addMember(15, 'specialist', true, true);
  await addMember(18, 'specialist', true, true); // 7 bookable now: fits Business, not Team
  await db.query(`insert into public.locations(organization_id,name,active) values ($1,'Третий филиал',true),($1,'Четвёртый филиал',true)`, [org1]);
  await assert.rejects(db.query(`insert into public.locations(organization_id,name,active) values ($1,'Пятый филиал',true)`, [org1]), /plan_limit_exceeded/);
  await assert.rejects(change(org1, 3, 'change', 'team', 2), /plan_capacity_exceeded/);
  await assert.rejects(change(org1, 3, 'change', 'network', 1), /plan_revision_conflict/);
  await assert.rejects(change(org1, 3, 'change', 'business', 2), /invalid_plan_transition/);
  await assert.rejects(change(org1, 3, 'renew', 'team', 2), /invalid_plan_transition/);
  await assert.rejects(change(org1, 3, 'start', 'team', 2), /invalid_plan_transition/);
  const replay = await change(org1, 2, 'change', 'business', 1); // exact retry of a lost response
  assert.deepEqual(replay, r);
  await assert.rejects(change(org1, 2, 'change', 'network', 1), /plan_request_conflict/);
  assert.equal((await state()).revision, 2, 'replay made no second write');

  // Renewal extends from until_at while the term is active.
  const until1 = await plusMonth(until0);
  r = await change(org1, 4, 'renew', 'business', 2);
  assert.deepEqual(r, { ok: true, organization_id: org1, command: 'renew', plan: 'business', started_on: today, until_at: until1, revision: 3 });

  // Expiry: the end date itself is already outside the term; only renewal restores work.
  await asRoot();
  await db.query(`update public.minuta_org_licenses_v233 set started_on=current_date-1, until_at=current_date where organization_id=$1`, [org1]);
  s = await state();
  assert.equal(s.mode, 'expired'); assert.equal(s.allowed, false); assert.equal(s.revision, 3);
  await asRoot();
  await assert.rejects(db.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,'specialist',true,true)`, [org1, U(19)]), /plan_limit_exceeded/);
  await assert.rejects(change(org1, 5, 'change', 'network', 3), /invalid_plan_transition/);
  await assert.rejects(change(org1, 5, 'renew', 'business', 2), /plan_revision_conflict/);
  r = await change(org1, 5, 'renew', 'business', 3);
  assert.deepEqual(r, { ok: true, organization_id: org1, command: 'renew', plan: 'business', started_on: today, until_at: until0, revision: 4 });
  s = await state();
  assert.equal(s.mode, 'licensed'); assert.equal(s.allowed, true);
  await asRoot();
  await db.query(`delete from public.organization_memberships where organization_id=$1 and user_id in ($2,$3)`, [org1, U(15), U(18)]); // down to 5 bookable
  await assert.rejects(change(org1, 6, 'change', 'team', 4), /plan_capacity_exceeded/); // 4 active locations still > 1
  // After the failed change the revision and plan are unchanged.
  s = await state();
  assert.equal(s.plan, 'business'); assert.equal(s.revision, 4);
  // Reduce locations to 1 active and staff to 3, then Team fits.
  await asRoot();
  await db.query(`update public.locations set active=(name='Главный филиал') where organization_id=$1`, [org1]);
  await db.query(`delete from public.organization_memberships where organization_id=$1 and user_id=$2`, [org1, U(11)]);
  await db.query(`delete from public.organization_memberships where organization_id=$1 and user_id=$2`, [org1, U(12)]); // 3 bookable left
  r = await change(org1, 6, 'change', 'team', 4);
  assert.equal(r.plan, 'team'); assert.equal(r.revision, 5);
  // Network change for growth is separate; org2 stays free until its own owner starts a plan.
  await asRoot();
  await db.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,'specialist',true,true)`, [org1, U(11)]);
  await db.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,'specialist',true,true)`, [org1, U(12)]); // 5 bookable now
  await assert.rejects(db.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,'specialist',true,true)`, [org1, U(19)]), /plan_limit_exceeded/); // 6 > 5
  s = await state(org2, 3);
  assert.equal(s.mode, 'free'); assert.equal(s.revision, 0);
  await assert.rejects(change(org2, 7, 'start', 'master', 0, 1), /integration_access_denied/);
  r = await change(org2, 7, 'start', 'master', 0, 3);
  assert.equal(r.plan, 'master'); assert.equal(r.revision, 1);
  const master = await state(org2, 3);
  assert.equal(master.staff_limit, 1); assert.equal(master.location_limit, null); // Master card has no branch cap
  assert.equal((await state(org1)).revision, 5, 'organizations are isolated');

  // Direct tables stay closed to clients.
  await as(1);
  assert.equal(await scalar(`select has_table_privilege('authenticated','public.minuta_org_licenses_v233','select')`), false);
  assert.equal(await scalar(`select has_table_privilege('authenticated','public.minuta_org_license_receipts_v233','select')`), false);
  assert.equal(await scalar(`select has_table_privilege('authenticated','public.minuta_org_plans_v233','select')`), false);
  await assert.rejects(sql('select * from public.minuta_org_licenses_v233'), /permission denied/);

  // Rollback removes only the candidate and restores the unconstrained composition.
  await asRoot();
  await db.exec(rollback); await db.exec(rollback);
  assert.equal(await scalar(`select to_regclass('public.minuta_org_licenses_v233') is null`), true);
  assert.equal(await scalar(`select to_regprocedure('public.change_minuta_org_plan_v233(uuid,uuid,text,text,integer)') is null`), true);
  await db.query(`insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values ($1,$2,'specialist',true,true)`, [org1, U(20)]);
  await db.query(`insert into public.locations(organization_id,name,active) values ($1,'После отката',true)`, [org1]);
  assert.equal((await sql(`select count(*)::int c from public.organization_memberships where organization_id=$1 and active and is_bookable`, [org1]))[0].c, 6);
  console.log('PASS v233 free default, plan start/change/renew, expiry, capacity, history triggers, roles, replay/conflict, isolation, rollback');
} finally {
  await db.close();
}
