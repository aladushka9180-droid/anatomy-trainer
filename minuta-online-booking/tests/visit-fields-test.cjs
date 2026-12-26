'use strict';
const fs = require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID:uuid}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8').replace(/\r\n/g,'\n');
const src=read('supabase-migration-v89.sql');
const actual=name=>{
 const start=src.indexOf('create or replace function public.'+name+'(');
 const end=src.indexOf('$$;',src.indexOf('as $$',start)+5);
 assert.ok(start>=0&&end>start);
 return src.slice(start,end+3);
};
async function test(){
 const db=new PGlite();
 const org=uuid(),other=uuid(),owner=uuid(),admin=uuid(),specialist=uuid(),foreign=uuid(),a=uuid(),b=uuid(),c=uuid(),d=uuid();
 const up=read('recovery/candidates/visit-tools/fields.sql'),down=read('recovery/candidates/visit-tools/fields-rollback.sql');
 const sql=async(q,args=[])=> (await db.query(q,args)).rows[0]?.value;
 const signIn=async user=>{await db.exec('reset role;set role authenticated;');await sql("select set_config('qa.actor',$1,false)",[user]);};
 const get=(booking,organization=org)=>sql('select public.get_minuta_visit_fields($1,$2) value',[organization,booking]);
 const save=(booking,rev,payload,req=uuid(),organization=org)=>sql('select public.save_minuta_visit_fields($1,$2,$3,$4,$5) value',[organization,booking,rev,JSON.stringify(payload),req]);
 let denied=0;
 const refused=async(f,code)=>{await assert.rejects(f,e=>e.code===code);denied++;};
 try{
  await db.exec(`create role authenticated;create role anon;create role service_role;
   create schema auth;create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('qa.actor',true),'')::uuid $$;
   create table public.organizations(id uuid primary key,status text);
   create table public.organization_memberships(organization_id uuid,user_id uuid,role text,active boolean);
   create table public.bookings(id uuid primary key,organization_id uuid,performer_id uuid,client_phone text);
   insert into organizations values('${org}','active'),('${other}','active');
   insert into organization_memberships values('${org}','${owner}','owner',true),('${org}','${admin}','admin',true),('${org}','${specialist}','specialist',true),('${org}','${foreign}','admin',false);
   insert into bookings values('${a}','${org}','${specialist}','70000000001'),('${b}','${org}','${specialist}','70000000001'),('${c}','${org}','${admin}','70000000001'),('${d}','${other}','${admin}','70000000001');`);
  for(const name of ['get_minuta_client_field_role','validate_minuta_client_field_definition','validate_minuta_client_field_value'])await db.exec(actual(name));
  await db.exec(up);await db.exec(down);await db.exec(up);
  await signIn(owner);assert.equal((await get(a)).revision,0);
  await refused(()=>sql('select count(*) value from public.visit_field_values'),'42501');
  const ids={},values={},example={text:'Сеанс',textarea:'Комментарий',date:'2026-12-16',number:3.25,boolean:false,select:'Первый'};
  for(const [type,value]of Object.entries(example)){
   const key=uuid(),data={label:type,field_key:type,field_type:type,options:type==='select'?['Первый','Второй']:[],required:true};
   const receipt=await save(null,0,data,key);assert.deepEqual(await save(null,0,data,key),receipt);
   await refused(()=>save(null,0,{...data,label:'Ещё'},key),'22023');
   ids[type]=receipt.definition_id;values[ids[type]]=value;
  }
  assert.equal((await get(null)).definitions.length,6);
  await signIn(specialist);
  await refused(()=>get(null),'42501');await refused(()=>save(null,0,{}),'42501');
  await refused(()=>get(c),'42501');await refused(()=>get(d,other),'42501');await refused(()=>save(c,0,values),'42501');
  await refused(()=>save(a,0,{}),'22023');
  await refused(()=>save(a,0,{...values,[uuid()]:'extraneous'}),'22023');
  await refused(()=>save(a,0,{...values,[ids.date]:'2026-02-29'}),'22023');
  await refused(()=>save(a,0,{...values,[ids.select]:'Нет'}),'22023');
  const req=uuid(),first=await save(a,0,values,req);
  assert.equal(first.revision,1);assert.deepEqual(await save(a,0,values,req),first);
  await refused(()=>save(b,0,values,req),'22023');await refused(()=>save(a,0,values),'40001');
  const second={...values,[ids.number]:7,[ids.select]:'Второй'};
  assert.equal((await save(b,0,second)).revision,1);
  await signIn(foreign);await refused(()=>get(a),'42501');
  await signIn(admin);assert.deepEqual((await get(a)).values,values);
  assert.deepEqual((await get(b)).values,second);await refused(()=>get(d),'42501');
  await db.exec('reset role;set role anon;');await refused(()=>get(a),'42501');
  await db.exec('reset role;');
  await refused(()=>db.exec(down),'55000');await db.exec('rollback');
  assert.equal(await sql('select count(*)::int value from public.visit_field_values'),2);
  console.log('PASS six v89 field types, two independent visits, retries, CAS, ACL, empty rollback/reapply and retained history. Negative checks',denied);
 }finally{await db.close()}
}
test().catch(error=>{console.error(error.message.slice(0,240),error.code,error.stack?.split('\n').slice(1,4));process.exitCode=1});
