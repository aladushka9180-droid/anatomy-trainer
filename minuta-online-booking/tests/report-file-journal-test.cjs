// An in-memory database only. No shared URL, live records or output file.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const { PGlite }=require('@electric-sql/pglite');
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
const candidate=read('../recovery/candidates/report-access/candidate.sql');
const rollback=read('../recovery/candidates/report-access/rollback.sql');
const v110=read('../supabase-migration-v110.sql');
const tables=v110.slice(v110.indexOf('create table if not exists public.organization_data_governance'),v110.indexOf('create or replace function public.require_minuta_governance_role_v110'));
const governance=v110.match(/create or replace function public\.require_minuta_governance_role_v110[\s\S]*?end \$\$;/)[0]+
  v110.match(/create or replace function public\.get_minuta_data_governance_workspace_v110[\s\S]*?end \$\$;/)[0];
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=uid(1), other=uid(2), owner=uid(11), admin=uid(12), specialist=uid(13), outsider=uid(14);
const db=new PGlite();
const sql=text=>db.exec(text);
async function first(text, args=[]){return (await db.query(text,args)).rows[0];}
const count=async()=>Number((await first("select count(*) n from public.minuta_personal_data_access_log where subject_type='booking_report_file'")).n);
let checks=0;
function eq(a,b){assert.deepEqual(a,b);checks++;}
async function deny(promise,code){await assert.rejects(promise,e=>e.code===code);checks++;}
async function as(actor,fn,role='authenticated'){
  await sql('set role '+role);
  try{
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor||'']);
    return await fn();
  }finally{await sql('reset role');}
}
const args={organization:org,request:uid(101),start:'2026-09-01',end:'2026-09-30',
  performer:null,location:null,segment:'all',phone:'masked',format:'csv',result:'requested'};
async function record(actor=owner, data={},role) {
  const values=Object.values({...args,attempt:uid(901),...data});
  return as(actor,async()=>(await first('select public.record_minuta_report_file($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) r',values)).r,role);
}
async function list(actor=owner,organization=org,before=null){
  return as(actor,async()=>(await first('select public.list_minuta_report_files($1,$2) r',[organization,before])).r.items);
}
async function run(){
  await sql(read('report-export-owner-scope-fixture.sql'));
  await sql(read('../supabase-migration-v191.sql'));
  await sql("create table auth.users(id uuid primary key);insert into auth.users select distinct user_id from organization_memberships;"+
    "create table public.performer_profiles(id uuid primary key,display_name text);insert into performer_profiles select id,'Owner test' from auth.users;"+
    tables+governance+"revoke all on public.minuta_personal_data_access_log from public,anon,authenticated;"+
    "revoke all on function public.require_minuta_governance_role_v110(uuid,boolean),public.get_minuta_data_governance_workspace_v110(uuid) from public,anon,authenticated;"+
    "grant execute on function public.get_minuta_data_governance_workspace_v110(uuid) to authenticated;"+
    "insert into public.minuta_personal_data_access_log(organization_id,action,subject_type) values('"+org+"','export','provider_transfer');");
  const prior=await first("select * from public.minuta_personal_data_access_log where subject_type='provider_transfer'");
  const original=()=>first("select pg_get_functiondef(oid) body,proacl from pg_proc where oid='public.get_minuta_data_governance_workspace_v110(uuid)'::regprocedure");
  const originalWorkspace=await original();
  const summary=actor=>as(actor,async()=>(await first('select public.get_minuta_data_governance_workspace_v110($1) w',[org])).w.recent_access);
  const oldFeed=await summary(admin);
  await sql(candidate);
  eq(await list(),[]);
  await sql(rollback);
  eq(await original(),originalWorkspace);
  eq((await first("select count(*) n from pg_proc where proname in ('list_minuta_report_files','record_minuta_report_file')")).n,0);
  eq(await first("select * from public.minuta_personal_data_access_log where subject_type='provider_transfer'"),prior);
  await sql(candidate);
  await deny(record(null),'42501');
  await deny(record(owner,{},'anon'),'42501');
  await deny(record(owner,{},'service_role'),'42501');
  await deny(record(outsider),'42501');
  await deny(record(owner,{organization:other}),'42501');
  await deny(record(specialist,{phone:'full'}),'42501');
  await deny(record(specialist,{performer:admin}),'42501');
  await deny(record(admin,{phone:'full'}),'42501');
  await deny(record(owner,{location:uid(23)}),'42501');
  await deny(record(owner,{performer:outsider}),'42501');
  await deny(record(owner,{format:'pdf'}),'22023');
  await deny(record(owner,{segment:'private'}),'22023');
  await deny(record(owner,{phone:null}),'22023');
  await deny(record(owner,{format:null}),'22023');
  await deny(record(owner,{result:'prepared'}),'22023');
  await deny(record(owner,{end:'2026-08-31'}),'22023');
  await deny(record(owner,{end:'2040-09-30'}),'22023');
  eq(await count(),0);
  const a=await record();
  eq(a.result,'requested');
  eq(a.owns_request,true);
  eq((await record(owner,{attempt:uid(902)})).owns_request,false);
  await deny(record(owner,{attempt:uid(902),result:'failed'}),'55006');
  await deny(record(owner,{attempt:uid(902),result:'prepared'}),'55006');
  eq(a.can_deliver,false);
  await deny(record(owner,{result:'prepared',attempt:null}),'22023');
  await deny(record(owner,{result:'prepared',attempt:args.request}),'22023');
  eq(await record(),a);
  await deny(record(owner,{format:'xlsx'}),'22023');
  await deny(record(admin),'22023');
  await deny(record(owner,{request:uid(102)}),'55006');
  for(const rpc of ['get_minuta_report_export_bookings','get_minuta_report_export_imported_history']){
    for(const offset of [0,1,2]){
      const got=await as(owner,()=>first('select public.'+rpc+'($1,$2,$3,null,null,$4,1,$5) data',[org,args.start,args.end,'masked',offset]));
      eq(got.data.organization_id,org);
    }
  }
  eq(await count(),1);
  const finish=await record(owner,{result:'prepared'});
  eq(finish.result,'prepared');eq(finish.id,a.id);
  eq(finish.can_deliver,true);
  eq(await record(),{...finish,can_deliver:false});
  eq(await record(owner,{result:'prepared'}),finish);
  await deny(record(owner,{result:'prepared',attempt:uid(902)}),'55006');
  await deny(record(owner,{result:'failed'}),'22023');
  eq(await count(),1);
  const b={request:uid(102),phone:'none',format:'pdf',location:uid(21),performer:specialist,segment:'new'};
  await record(specialist,b);
  await sql("update public.organization_memberships set active=false where user_id='"+specialist+"'");
  await deny(record(specialist,{...b,result:'prepared'}),'42501');
  await sql("update public.organization_memberships set active=true where user_id='"+specialist+"'");
  eq((await record(specialist,{...b,result:'failed'})).result,'failed');
  await deny(list(admin),'42501');await deny(list(specialist),'42501');await deny(list(outsider),'42501');
  await deny(as(owner,()=>first('select * from public.minuta_personal_data_access_log')),'42501');
  const history=await list();
  eq(history.map(row=>row.result),['failed','prepared']);
  eq(history[0].actor,specialist);eq(history[0].filters.location,uid(21));
  eq(history[1].author,'Owner test');
  eq(JSON.stringify(history).includes('79001112233'),false);
  eq(JSON.stringify(history).includes('provider_transfer'),false);
  const c={request:uid(103),phone:'full',format:'xlsx'};
  await record(owner,c);
  await sql("update public.minuta_personal_data_access_log set created_at=now()-interval '16 minutes' where subject_id='"+c.request+"'");
  await deny(record(owner,{...c,result:'prepared'}),'55000');
  eq((await list())[0].result,'unconfirmed');
  for(let n=104;n<=125;n++){
    const d={...c,request:uid(n)};
    await record(owner,d);await record(owner,{...d,result:'prepared'});
  }
  const page=await list(), tail=await list(owner,org,page[19].id);
  eq(page.length,21);eq(tail.length,5);eq(page[20].id,tail[0].id);
  eq(new Set([...page.slice(0,20),...tail].map(row=>row.id)).size,25);
  eq(await summary(owner),oldFeed);eq(await summary(admin),oldFeed);
  await sql("update public.organization_memberships set active=false where user_id in ('"+admin+"','"+specialist+"')");
  eq(await summary(admin),oldFeed);
  await deny(record(admin,{request:uid(401)}),'42501');
  eq((await record(owner,{request:uid(402),performer:specialist})).filters.performer,specialist);
  await sql("update public.organization_memberships set active=true where user_id='"+specialist+"'");
  eq((await record(specialist,{request:uid(403)})).filters.performer,specialist);
  const completedOnly=uid(89);
  await db.query("update public.booking_outcomes set completed_performer_id=$1 where booking_id=$2",[completedOnly,uid(42)]);
  const completed=await as(owner,()=>first("select public.get_minuta_report_export_bookings($1,$2,$3,$4,null,'masked',1000,0) data",[org,args.start,args.end,completedOnly]));
  eq(completed.data.bookings.length,1);
  eq((await record(owner,{request:uid(404),performer:completedOnly})).filters.performer,completedOnly);
  eq((await list()).some(item=>'attempt' in item),false);
  await deny(sql(rollback),'P0001');await sql('rollback');
  eq(await count(),28);
  await require('./report-file-tab-cases.cjs')({org,owner,as,first,count,eq});
  eq(await first("select * from public.minuta_personal_data_access_log where subject_type='provider_transfer'"),prior);
  console.log('PASS '+checks+' assertions in PGlite, v110 table and v191 readers, synthetic only');
}
run().catch(e=>{console.error(e.message,e.code||'',e.stack.split('\n').filter(l=>l.includes(__filename)).slice(0,3));process.exitCode=1;}).finally(()=>db.close());
