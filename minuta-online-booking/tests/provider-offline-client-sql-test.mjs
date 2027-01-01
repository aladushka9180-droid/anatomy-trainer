import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db=new PGlite();
const sql=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const schema=sql('supabase-migration-v95.sql');
const org='11111111-1111-4111-8111-111111111111';
const user='22222222-2222-4222-8222-222222222222';
try {
  await db.exec(`
    create schema auth;
    create role anon; create role authenticated; create role service_role;
    create table auth.users(id uuid primary key);
    create table public.organizations(id uuid primary key);
    insert into public.organizations values ('${org}');
    insert into auth.users values ('${user}');
    create function auth.uid() returns uuid language sql as $$select '${user}'::uuid$$;
    create function public.normalize_client_phone(text) returns text language sql as $$select $1$$;
    create function public.has_organization_role(uuid,text[]) returns boolean language sql as $$select $1='${org}'::uuid$$;
    create table bookings(organization_id uuid,client_phone text);
    create table organization_client_profiles(organization_id uuid,normalized_phone text);
    create table organization_imported_booking_history(organization_id uuid,normalized_phone text);
    ${schema.slice(schema.indexOf('create table if not exists public.client_import_batches'),schema.indexOf('do $$',schema.indexOf('create table if not exists public.organization_imported_clients')))}
  `);
  const apply=sql('sql-candidates/offline-client/apply.sql');
  await db.exec(apply);
  const run=(id=user,name='Тест',scope=org)=>db.query('select public.create_minuta_offline_client($1,$2,$3,$4)',[scope,id,'70000000001',name]);
  await db.exec('set role authenticated');
  await run(); await run();
  await assert.rejects(run(user,'Замена'),{code:'23505'});
  await assert.rejects(run(org,'Другой'),{code:'23505'});
  await assert.rejects(run(org,'Другой',user),{code:'42501'});
  await db.exec('reset role; set role anon');
  await assert.rejects(run(),{code:'42501'});
  await db.exec('reset role');
  assert.deepEqual((await db.query('select client_name from organization_imported_clients')).rows,[{client_name:'Тест'}]);
  assert.equal((await db.query('select * from client_import_batches')).rows.length,1);
  await db.exec(sql('sql-candidates/offline-client/rollback.sql'));
  await assert.rejects(run(),{code:'42883'});
  await db.exec(apply); await run();
  console.log('PASS offline client insert, retry, actor/role, duplicate, rollback, reapply');
} finally {await db.close()}
