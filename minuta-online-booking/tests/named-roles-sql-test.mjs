import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {PGlite}=createRequire(import.meta.url)('@electric-sql/pglite');
const pg=new PGlite('memory://');
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8').replaceAll('\r','');
const migration=v=>read('supabase-migration-v'+v+'.sql');
const fn=(v,name)=>{
  const src=migration(v), start=src.indexOf('create or replace function public.'+name+'(');
  assert.ok(start>=0);
  return src.slice(start,src.indexOf('\n$$;',start)+4);
};
const id=n=>"'00000000-0000-0000-0000-"+String(n).padStart(12,'0')+"'";
const org=id(1),owner=id(2),admin=id(3),staff=id(4),loc=id(5),svc=id(6);
const apply=read('scripts/named-roles-candidate.sql'),undo=read('scripts/named-roles-rollback.sql');
const run=s=>pg.exec(s);
const scalar=async s=>Object.values((await pg.query('select '+s)).rows[0])[0];
const login=async who=>run("reset role;set test.actor="+who+";set role authenticated");
const view=()=>scalar('minuta_named_workspace('+org+')');
const book=()=>scalar(`create_minuta_team_booking_v102(${org},gen_random_uuid(),${loc},${svc},'2027-01-03','10:00','Test','1234567')`);
const exportRows=(source,mode)=>scalar(`get_minuta_report_export_${source}(${org},'2027-01-01','2027-01-10',null,null,'${mode}',100,0)`);
const record=()=>scalar(`record_minuta_report_file(${org},gen_random_uuid(),'2027-01-01','2027-01-10',null,null,'all','masked','csv','requested',gen_random_uuid())`);
const create=async (name,team,report)=>{
  const data=await scalar(`minuta_named_change(${org},'create','${name}',${team},${report},null,null,null,null)`);
  return "'"+data.presets.find(x=>x.name===name).id+"'";
};
const assign=(preset,expected='null',member=admin,base='admin')=>scalar(`minuta_named_change(${org},'assign',null,null,null,${member},${preset},${expected},'${base}')`);
const state=()=>scalar("jsonb_agg(jsonb_build_array(oid,proowner,proacl,prosrc) order by oid) from pg_proc where pronamespace='public'::regnamespace");
try{
  await run(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.actor')::uuid $$;
    create table organizations(id uuid primary key,status text);
    create table organization_memberships(organization_id uuid,user_id uuid,role text,active boolean,is_bookable boolean,primary key(organization_id,user_id));
    create table locations(id uuid,organization_id uuid,active boolean);
    create table performer_profiles(id uuid,display_name text);
    create table services(id uuid,performer_id uuid,active boolean,name text,price_rub int,duration_minutes int);
    create table bookings(id uuid,organization_id uuid,location_id uuid,request_id uuid,booking_code text,service_id uuid,performer_id uuid,
      client_account_id uuid,client_name text,client_phone text,booking_date date,booking_time time,duration_minutes int,original_price_rub int,
      total_price_rub int,status text,created_at timestamptz,reschedule_count int,deposit_amount_rub int,payment_status text,booking_source text,created_by_user_id uuid,created_by_role text);
    create table booking_outcomes(booking_id uuid,completed_performer_id uuid,visit_status text,payment_method text,amount_rub int,
      actual_duration_minutes int,calculated_amount_rub int,completion_source text);
    create table booking_session_items(id uuid,booking_id uuid,position int,item_kind text,service_id uuid,title text,duration_minutes int,price_rub int,extends_duration boolean);
    create table organization_imported_booking_history(id uuid,organization_id uuid,performer_id uuid,normalized_phone text,display_phone text,client_name text,
      booking_date date,booking_time time,duration_minutes int,price_rub int,service_name text,source_provider_name text,source_note text);
    create table minuta_personal_data_access_log(id bigserial,organization_id uuid,actor_user_id uuid,action text,subject_type text,subject_id text,details jsonb,created_at timestamptz);
    create function normalize_client_phone(text) returns text language sql as $$select $1$$;
    -- The synthetic sink replaces only scheduling side effects below the actual v102 entry.
    create function book_appointment(uuid,uuid,date,time,text,text) returns table(booking_code text,manage_token uuid)
      language plpgsql as $$begin
        insert into public.bookings(id,organization_id,location_id,request_id,service_id,performer_id,booking_date,booking_time,client_name,client_phone)
        values(gen_random_uuid(),current_setting('minuta.booking_organization')::uuid,current_setting('minuta.booking_location')::uuid,$1,$2,${staff},$3,$4,$5,$6);
        return query select 'ok'::text,gen_random_uuid();
      end $$;
    revoke all on function book_appointment(uuid,uuid,date,time,text,text) from public;
    insert into organizations values(${org},'active'),(${id(9)},'active');
    insert into organization_memberships values(${org},${admin},'admin',true,false),(${org},${staff},'specialist',true,true),(${org},${owner},'owner',true,false),(${id(9)},${admin},'owner',true,false);
    insert into locations values(${loc},${org},true);
    insert into services values(${svc},${staff},true,'Test',1200,30);
    insert into organization_imported_booking_history(id,organization_id,performer_id,booking_date,normalized_phone) values(gen_random_uuid(),${org},${staff},'2027-01-03','1234567');
    ${fn(71,'get_minuta_schedule_role')}
    ${fn(102,'create_minuta_team_booking_v102')}
    revoke all on function public.get_minuta_schedule_role(uuid) from public,anon,authenticated,service_role;
    revoke all on function public.create_minuta_team_booking_v102(uuid,uuid,uuid,uuid,date,time,text,text) from public,anon,authenticated,service_role;
    grant execute on function public.create_minuta_team_booking_v102(uuid,uuid,uuid,uuid,date,time,text,text) to authenticated;
    ${migration(191)}
    ${migration('210-report-access').split('create function public.record_minuta_report_file(').map((x,i)=>i?'create function public.record_minuta_report_file('+x.split('commit;')[0]:'').join('')}
  `);
  const baseline=await state();
  const membership=()=>scalar('jsonb_agg(to_jsonb(m) order by organization_id,user_id) from organization_memberships m');
  const original=await membership();
  await run(apply);
  await run(undo);
  assert.deepEqual(await state(),baseline);
  await run('create function public.get_minuta_report_export_bookings(int) returns int language sql as $$select 0$$');
  await assert.rejects(run(apply),/unexpected overload/);
  await run('rollback; drop function public.get_minuta_report_export_bookings(int)');
  await run(apply);
  assert.deepEqual(await membership(),original);
  await run('set role anon');
  await assert.rejects(view(),/permission denied/);
  await assert.rejects(exportRows('bookings','none'),/permission denied/);
  await login(admin);
  await assert.rejects(view(),/owner_required/);
  await assert.rejects(create('Fake',true,true),/owner_required/);
  await assert.rejects(run('select * from minuta_named_assignments'),/permission denied/);
  await assert.rejects(run('delete from minuta_named_role_events'),/permission denied/);
  assert.ok((await book()).booking_id);
  assert.equal((await exportRows('bookings','masked')).bookings.length,1);
  await assert.rejects(exportRows('bookings','full'),/full_phone_export_owner_required/);
  assert.equal((await record()).result,'requested');
  await login(owner);
  assert.equal((await view()).events.length,0);
  await assert.rejects(create('Нет запретов',false,false),/check constraint/);
  await run("reset role;update organization_memberships set active=false where user_id="+staff);
  await login(owner);
  assert.equal((await view()).members.find(x=>x.role==='specialist').reports,'none');
  await assert.rejects(assign('null','null',staff,'specialist'),/member_unavailable/);
  await run("reset role;update organization_memberships set active=true where user_id="+staff);
  await login(owner);
  const preset=await create('Регистратор',false,true);
  await assert.rejects(assign(preset,'null',owner,'owner'),/member_unavailable/);
  const assigned=await assign(preset);
  assert.equal(assigned.events.length,2);
  assert.equal(assigned.members.find(m=>m.role==='admin').reports,'none');
  await assert.rejects(assign('null'),/assignment_changed/);
  await login(admin);
  assert.ok((await book()).booking_id);
  for(const src of ['bookings','imported_history'])for(const mode of ['none','masked','full'])
    await assert.rejects(exportRows(src,mode),/named_role_denied/);
  await assert.rejects(record(),/named_role_denied/);
  await assert.rejects(scalar('list_minuta_report_files('+org+')'),/named_role_denied/);
  await assert.rejects(assign('null',preset),/owner_required/);
  const foreign=await scalar(`minuta_named_change(${id(9)},'create','Foreign',true,true,null,null,null,null)`);
  await login(owner);
  await assert.rejects(assign("'"+foreign.presets[0].id+"'",preset),/foreign key/);
  assert.equal((await exportRows('bookings','full')).bookings.length,2);
  assert.equal((await scalar('list_minuta_report_files('+org+')')).items.length,1);
  const noTeam=await create('Отчёты',true,false);
  await assign(noTeam,preset);
  await login(admin);
  await assert.rejects(book(),/named_role_denied/);
  assert.equal((await exportRows('bookings','masked')).bookings.length,2);
  await login(staff);
  await assert.rejects(book(),/team_booking_create_denied/);
  assert.equal((await exportRows('bookings','none')).bookings.length,2);
  await login(owner);
  await assign('null',noTeam);
  const timeline=(await view()).events;
  assert.equal(timeline.length,5);
  assert.ok(timeline.every(e=>"'"+e.actor+"'"===owner));
  assert.equal("'"+timeline[0].previous_id+"'",noTeam);
  assert.equal(timeline[0].next_id,null);
  await assign(preset,'null',staff,'specialist');
  await login(staff);
  await assert.rejects(exportRows('imported_history','none'),/named_role_denied/);
  await assert.rejects(book(),/team_booking_create_denied/);
  await login(owner);
  await assign('null',preset,staff,'specialist');
  await login(admin);
  assert.ok((await book()).booking_id);
  await run('reset role');
  assert.deepEqual(await membership(),original);
  await assert.rejects(run(undo),/named_role_history_exists/);
  await run('rollback');
  console.log('PASS v102/v191/v210 direct RPC, roles, cross-org, history, rollback and drift');
}catch(e){console.error(e.message,e.where?.slice(0,250));process.exitCode=1}
finally{await pg.close()}
