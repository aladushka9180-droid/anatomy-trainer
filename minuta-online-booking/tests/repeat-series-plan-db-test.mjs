// Isolated in-memory PostgreSQL: no credentials, network or production rows.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.env.MINUTA_PGLITE_MODULE?pathToFileURL(process.env.MINUTA_PGLITE_MODULE).href:'@electric-sql/pglite');
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8').replace(/^\uFEFF/,'');
const functionFrom=(file,name)=>{const text=read(file),start=text.indexOf(`create or replace function public.${name}(`);assert.ok(start>=0,name);const stop=text.indexOf('$$;',start);return text.slice(start,stop+3);};
process.on('uncaughtException',error=>{console.error(error.message, error.where||'');process.exit(1);});
const db=new PGlite();
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(1),foreign=id(2),org=id(3),location=id(4),service=id(5),source=id(6);
const value=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create table services(id uuid primary key,performer_id uuid,active boolean,duration_minutes integer,price_rub integer);
create table organizations(id uuid primary key,status text);
create table locations(id uuid primary key,organization_id uuid,active boolean,timezone text);
create table organization_memberships(organization_id uuid,user_id uuid,active boolean,is_bookable boolean);
create table booking_series(id uuid primary key default gen_random_uuid(),performer_id uuid,service_id uuid,client_name text,client_phone text,start_date date,booking_time time,interval_weeks int check(interval_weeks between 1 and 12),occurrence_count int check(occurrence_count between 2 and 24));
create table bookings(id uuid primary key default gen_random_uuid(),request_id uuid unique,performer_id uuid,service_id uuid,organization_id uuid,location_id uuid,booking_code text,booking_date date,booking_time time,duration_minutes int,original_price_rub int,total_price_rub int,status text default 'confirmed',client_phone text,series_id uuid references booking_series,series_occurrence integer,color_key text);
create unique index occurrence on bookings(series_id,series_occurrence);
create table booking_session_items(booking_id uuid,performer_id uuid,item_kind text,duration_minutes int,price_rub int,title text);
create table booking_resource_allocations(booking_id uuid,resource_id uuid,booking_status text,starts_at timestamp,ends_at timestamp);
create table client_notes(performer_id uuid,client_phone text,note text,updated_at timestamptz,primary key(performer_id,client_phone));
create table provider_schedule(performer_id uuid,weekday int,enabled boolean,start_time time,end_time time,break_start time,break_end time);
create table provider_days_off(performer_id uuid,off_date date,all_day boolean,start_time time,end_time time);
create table group_booking_events(organization_id uuid,location_id uuid,performer_id uuid,event_date date,status text,start_time time,duration_minutes int);
create table service_resource_requirements(organization_id uuid,service_id uuid,group_id uuid,active boolean,quantity int);
create table resource_groups(id uuid,organization_id uuid,active boolean);
create table resources(id uuid,organization_id uuid,location_id uuid,group_id uuid,active boolean);
create function minuta_booking_fits_active_shift(uuid,uuid,uuid,date,time,int) returns boolean language sql as $$select true$$;
create function minuta_slot_respects_booking_buffer(uuid,date,time,int,uuid) returns boolean language sql as $$select true$$;
-- Existing booking boundary is simulated; real v123 availability is used below.
create function provider_book_appointment(p_request uuid,p_service uuid,p_date date,p_time time,p_name text,p_phone text) returns jsonb language plpgsql set search_path=public as $$
declare b bookings%rowtype;
begin
 if p_date::text=current_setting('test.fail_date',true) then raise exception using errcode='23P01',message='slot_unavailable'; end if;
 insert into bookings(request_id,performer_id,service_id,organization_id,location_id,booking_date,booking_time,duration_minutes,total_price_rub,booking_code,client_phone)
 select p_request,auth.uid(),id,current_setting('minuta.booking_organization')::uuid,current_setting('minuta.booking_location')::uuid,p_date,p_time,duration_minutes,price_rub,'MIN-'||upper(substr(replace(p_request::text,'-',''),1,10)),p_phone from services where id=p_service returning * into b;
 insert into booking_session_items values(b.id,auth.uid(),'primary',b.duration_minutes,b.total_price_rub,'Услуга');
 return jsonb_build_object('booking_id',b.id,'booking_code',b.booking_code,'request_id',p_request);
end $$;
create function minuta_provider_repeat_visit_payload_v164(p_booking uuid,p_actor uuid) returns jsonb language plpgsql set search_path=public as $$
begin
 if not exists(select 1 from bookings where id=p_booking and performer_id=p_actor) then raise exception using errcode='42501',message='repeat_source_access_denied'; end if;
 return jsonb_build_object('items',jsonb_build_array(jsonb_build_object('service_id','${service}')),'duration_minutes',90);
end $$;
create function provider_repeat_appointment_v164(p_request uuid,p_source uuid,p_signature text,p_date date,p_time time,p_name text,p_phone text,p_price int,p_comment text) returns jsonb language plpgsql set search_path=public as $$
declare result jsonb;
begin
 if p_signature<>'approved' then raise exception using errcode='P0001',message='repeat_source_changed';end if;
 result:=provider_book_appointment(p_request,'${service}',p_date,p_time,p_name,p_phone);
 update bookings set duration_minutes=90,total_price_rub=p_price where id=(result->>'booking_id')::uuid;
 insert into booking_session_items values((result->>'booking_id')::uuid,auth.uid(),'addon',30,500,'Сохранённый состав');
 return result;
end $$;
`);
await db.exec(functionFrom('../supabase-migration-v123.sql','minuta_block_slot_valid_v123'));
await db.exec(read('../recovery/provider-series-plan-candidate.sql'));
await db.exec(`insert into services values('${service}','${actor}',true,40,2500);
insert into organizations values('${org}','active');insert into locations values('${location}','${org}',true,'Europe/Samara');
insert into organization_memberships values('${org}','${actor}',true,true);
insert into provider_schedule select '${actor}',n,true,'09:00','20:00',null,null from generate_series(1,7)n;
select set_config('test.actor','${actor}',false);`);
const date=async offset=>value(`select (current_date+$1::int)::text`,[offset]);
const days=await Promise.all([7,21,35,49,63].map(date));
const plan=days.map(date=>({date,time:'10:00'}));
const args=(request,overrides={})=>({request,service,name:'Тестовый клиент',phone:'79000000000',weeks:2,plan,duration:40,org,location,source:null,signature:null,price:null,comment:'',note:'',color:'auto',...overrides});
async function create(params){const a=Object.values(params);return value(`select create_provider_series_plan(${a.map((_,i)=>'$'+(i+1)).join(',')})`,a);}
const count=()=>value('select count(*)::int from bookings');
const snapshot=async()=>JSON.stringify((await db.query('select to_jsonb(s) from booking_series s order by id')).rows);
const move=plan.map(v=>({...v}));move[2]={date:await date(40),time:'14:00'};
const a=args(id(10),{plan:move,note:'Пожелания',color:'rose'});
const first=await create(a);assert.equal(first.created.length,5);assert.equal(first.created[2].date,move[2].date);assert.equal(first.created[2].time,'14:00');assert.equal(await count(),5);
assert.equal(await value("select count(*)::int from bookings where color_key='rose'"),5);
assert.equal(await value('select note from client_notes'),'Пожелания');
const retry=await create(a);assert.equal(retry.recovered,true);assert.equal(retry.series_id,first.series_id);assert.equal(await count(),5);
await assert.rejects(create({...a,color:'sky'}),/series_request_conflict/);
await db.query("select set_config('test.actor',$1,false)",[foreign]);await assert.rejects(create(a),/series_request_conflict/);
await db.query("select set_config('test.actor',$1,false)",[actor]);
await db.query("update bookings set status='cancelled',booking_time='12:00' where id=$1",[first.created[2].booking_id]);
assert.equal((await create(a)).created[2].time,'14:00','retry returns original receipt');assert.equal(await value('select booking_time::text from bookings where id=$1',[first.created[2].booking_id]),'12:00:00');
const before=await snapshot();
await db.query("select set_config('test.fail_date',$1,false)",[days[2]]);
await assert.rejects(create(args(id(11),{plan:plan.map(v=>({...v,time:'16:00'}))})),/slot_unavailable/);
assert.equal(await count(),5);assert.equal(await snapshot(),before,'no partial series survives failed occurrence');
await db.query("select set_config('test.fail_date','',false)");
await assert.rejects(create(args(id(12),{plan:[{date:days[0],time:'17:00'},{date:days[0],time:'17:30'}]})),/series_slot_unavailable/);assert.equal(await count(),5);
await assert.rejects(create(args(id(13),{duration:90})),/invalid_series_duration/);
await assert.rejects(create(args(id(14),{plan:[{date:'2026-02-30',time:'10:00'},plan[1]]})),/invalid_series_plan/);
await assert.rejects(create(args(id(15),{plan:[{date:await date(740),time:'10:00'},plan[1]]})),/series_slot_unavailable/);
const reordered=await create(args(id(16),{plan:[{date:days[4],time:'13:00'},{date:days[0],time:'13:00'}]}));assert.equal(reordered.created.length,2,'independent move may cross former neighbour');
await db.exec(`insert into bookings(id,performer_id,service_id,organization_id,location_id,booking_date,booking_time,duration_minutes,total_price_rub) values('${source}','${actor}','${service}','${org}','${location}',current_date-7,'10:00',90,3000)`);
const repeated=await create(args(id(17),{duration:90,source,signature:'approved',price:3200,plan:plan.slice(0,2).map(v=>({...v,time:'18:00'}))}));
assert.equal(await value('select count(*)::int from booking_session_items where title=$1',['Сохранённый состав']),2);
assert.equal(await value('select total_price_rub from bookings where id=$1',[repeated.created[0].booking_id]),3200);
await db.exec(`update services set duration_minutes=1,price_rub=50 where id='${service}'`);
const variable=await create(args(id(18),{duration:90,plan:plan.slice(0,2).map(v=>({...v,time:'14:00'}))}));
assert.equal(await value('select total_price_rub from bookings where id=$1',[variable.created[0].booking_id]),4500);
assert.equal(await value('select duration_minutes from bookings where id=$1',[variable.created[0].booking_id]),90);
const rows=await db.query('select * from get_provider_series_slots($1,$2,$3,$4,$5)',[service,days[0],90,org,location]);
assert.ok(rows.rows.some(r=>r.booking_time==='11:00:00'));assert.ok(!rows.rows.some(r=>r.booking_time==='14:00:00'));
// Exercise the full counter range against the same transaction and receipt.
const longPlan=await Promise.all(Array.from({length:24},async(_,i)=>({date:await date(84+14*i),time:'11:00'})));
const beforeLong=await count();
for(const invalid of [longPlan.slice(0,1),[...longPlan,longPlan[0]]]) {
  await assert.rejects(create(args(id(19),{plan:invalid,duration:90})),/invalid_series/);
}
assert.equal(await count(),beforeLong);
const longRequest=args(id(20),{plan:longPlan,duration:90});
const longSeries=await create(longRequest);
assert.equal(longSeries.created.length,24);
assert.deepEqual(longSeries.created.map(({date,time})=>({date,time})),longPlan);
assert.equal((await create(longRequest)).series_id,longSeries.series_id);
assert.equal(await count(),beforeLong+24);
const preserved=await snapshot(),total=await count();
await db.exec(read('../recovery/provider-series-plan-rollback.sql'));assert.equal(await count(),total);assert.equal(await snapshot(),preserved);
await db.exec(read('../recovery/provider-series-plan-candidate.sql'));assert.equal((await create(a)).recovered,true);assert.equal(await count(),total);
assert.equal(await value("select has_function_privilege('anon','public.create_provider_series_plan(uuid,uuid,text,text,integer,jsonb,integer,uuid,uuid,uuid,text,integer,text,text,text)','EXECUTE')"),false);
console.log('Series plan synthetic PostgreSQL: PASS (atomicity, retries, scope, moves, duration, rollback/reapply). Full production-schema/concurrency gate remains separate.');
await db.close();
