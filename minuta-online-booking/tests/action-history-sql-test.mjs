// Run from minuta-online-booking with PGlite installed outside the project.
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {PGlite}=createRequire(import.meta.url)('@electric-sql/pglite');
const pg=new PGlite('memory://');
const sql=file=>readFileSync(file,'utf8').replaceAll('\r','');
const v93=sql('supabase-migration-v93.sql'),v97=sql('supabase-migration-v97.sql');
const patch=sql('scripts/action-history-candidate.sql'),undo=sql('scripts/action-history-rollback.sql');
const rows=async q=>(await pg.query(q)).rows;
const definitions=()=>rows("select oid,prosrc,proacl::text,proowner from pg_proc where proname like 'capture_minuta_%_event_v93' order by oid");
try{
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
    create table organization_memberships(organization_id uuid,user_id uuid,role text,active boolean);
    create table services(id uuid,name text,price_rub int,duration_minutes int);
    create table performer_profiles(id uuid,display_name text);
    create table bookings(id uuid,organization_id uuid,performer_id uuid,booking_date date,booking_time time,status text,
      duration_minutes int,booking_source text,original_price_rub int,service_id uuid,client_name text);
    create table booking_outcomes(booking_id uuid,visit_status text,amount_rub int,actual_duration_minutes int,calculated_amount_rub int,payment_method text);
    create table booking_events(id serial,organization_id uuid,booking_id uuid,performer_id uuid,event_type text,actor_user_id uuid,actor_role text,
      previous_booking_date date,booking_date date,delta_planned_rub int,delta_received_rub int,delta_completed_rub int,delta_duration_minutes int,
      details jsonb,performer_name_snapshot text,service_name_snapshot text,client_name_snapshot text);
    ${v93.slice(v93.indexOf('create or replace function public.minuta_booking_value_v93'),v93.indexOf('create or replace function public.get_minuta_booking_events('))}
    ${v97.slice(v97.indexOf('create or replace function public.snapshot_minuta_booking_event_v97'),v97.indexOf('for each row execute function public.snapshot_minuta_booking_event_v97();')+'for each row execute function public.snapshot_minuta_booking_event_v97();'.length)}
    insert into performer_profiles values(auth.uid(),'Первый'),('00000000-0000-0000-0000-000000000002','Второй');
    insert into organization_memberships values(auth.uid(),auth.uid(),'owner',true);
    insert into bookings values(auth.uid(),auth.uid(),auth.uid(),'2026-12-01','10:00','pending',40,'provider_manual',1000,null,'Тест');
  `);
  const baseline=await definitions();
  assert.equal(baseline.length,2);
  await pg.exec(patch);
  await pg.exec(`
    update bookings set booking_date='2026-12-03',booking_time='11:00',performer_id='00000000-0000-0000-0000-000000000002',duration_minutes=50,original_price_rub=1200;
    update bookings set status='confirmed';
    insert into booking_outcomes values(auth.uid(),'completed',0,50,1200,'cash');
    update booking_outcomes set amount_rub=900,actual_duration_minutes=55;
    update booking_outcomes set calculated_amount_rub=1400;
  `);
  const events=()=>rows('select * from booking_events order by id');
  const e=await events();
  assert.equal(e.length,6);
  assert.equal(e[0].details.new_duration_minutes,undefined);
  assert.equal(e[1].details.old_performer_name,'Первый');
  assert.equal(e[1].performer_name_snapshot,'Второй');
  assert.equal(e[1].details.old_duration_minutes,40);
  assert.equal(e[1].details.new_planned_rub,1200);
  assert.equal(e[2].details.new_status,'confirmed');
  assert.equal(e[4].details.old_amount_rub,0);
  assert.equal(e[4].details.new_actual_minutes,55);
  assert.equal(e[5].details.new_calculated_rub,1400);
  assert.ok(e.every(x=>x.actor_role==='owner'));
  await pg.exec(undo);
  assert.deepEqual(await definitions(),baseline);
  assert.deepEqual(await events(),e);
  await pg.exec(patch);
  await assert.rejects(pg.exec(patch),/Unexpected/);
  await pg.exec('rollback');
  await pg.exec(undo);
  assert.deepEqual(await definitions(),baseline);
  console.log('PASS isolated v93/v97 snapshots, history, rollback, reapply, drift');
}finally{await pg.close()}
