// Native PostgreSQL, empty localhost fixture only. Does not establish hosted Supabase Auth or full-schema compatibility.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const endpoint=new URL(process.env.MINUTA_TEST_DATABASE_URL);
assert.ok(['127.0.0.1','localhost'].includes(endpoint.hostname));
assert.equal(endpoint.pathname,'/eldion-message-fixture');
assert.equal(process.env.MINUTA_TEST_MIGRATION_CONFIRM,'MIGRATE_ONLY_ISOLATED_TEST_DATABASE');
const {default:pg}=await import(pathToFileURL(process.env.MINUTA_PG_MODULE));
const db=new pg.Client({connectionString:endpoint.href});await db.connect();
const read=name=>readFileSync(new URL(`../${name}`,import.meta.url),'utf8').replace(/^\\set.*$/gm,'');
const value=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const role=async(actor,kind='authenticated')=>db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",[actor,kind]);
const owner=randomUUID(),agent=randomUUID(),other=randomUUID(),org=randomUUID();
try{
 if(!await value("select to_regclass('public.message_center_settings_v162') is not null")){
  assert.equal(await value("select count(*)::int from pg_tables where schemaname='public'"),0,'fixture must start empty');
  await db.query(read('scripts/crm-snapshot-offline-bootstrap.sql'));
  await db.query(`
   create table public.organizations(id uuid primary key,status text default 'active');
   create table public.organization_memberships(organization_id uuid,user_id uuid,role text,active boolean);
   create table public.client_accounts(id uuid primary key);
   create table public.services(id uuid primary key,name text,price_rub integer,duration_minutes integer);
   create table public.bookings(id uuid primary key,organization_id uuid,location_id uuid,booking_code text,service_id uuid,
    performer_id uuid,client_account_id uuid,client_name text,client_phone text,booking_date date,booking_time time,
    duration_minutes integer,original_price_rub integer,total_price_rub integer,status text,reschedule_count integer);
   create table public.booking_events(id bigint generated always as identity primary key,booking_id uuid,event_type text,payload jsonb,created_at timestamptz);
   create table public.client_identity_sessions_v155(id uuid primary key,client_account_id uuid,organization_id uuid,claimed_booking_id uuid,session_scope text,token text);
   create function public.resolve_client_identity_session_v155(text) returns table(session_id uuid,client_account_id uuid,organization_id uuid,claimed_booking_id uuid,session_scope text)
    language sql as $$select id,client_account_id,organization_id,claimed_booking_id,session_scope from public.client_identity_sessions_v155 where token=$1$$;
   create function public.get_available_slots_v101(uuid,date,date,uuid) returns jsonb language sql as $$select '[]'::jsonb$$;
   create function public.has_organization_role(uuid,text[]) returns boolean language sql stable as $$select exists(select 1 from public.organization_memberships where organization_id=$1 and user_id=auth.uid() and active and role=any($2))$$;
  `);
  await db.query(read('supabase-migration-v162.sql'));
 }
 const originals=await value("select jsonb_object_agg(proname,md5(prosrc)) from pg_proc where proname like '%\\_v162' escape '\\'");
 await db.query(read('recovery/message-support-lifecycle-candidate.sql'));
 await db.query(read('recovery/message-support-lifecycle-candidate.sql'));
 const restoreDefinition=await value("select pg_get_functiondef('public.get_minuta_support_capability_v1()'::regprocedure)");
 await db.query("create or replace function public.get_minuta_support_capability_v1() returns jsonb language sql stable security definer set search_path to '' as $$select '{\"changed\":true}'::jsonb$$");
 for(const script of ['recovery/message-support-lifecycle-candidate.sql','recovery/message-support-lifecycle-rollback.sql']){
  await assert.rejects(db.query(read(script)),e=>e.code==='55000'&&e.message==='support_lifecycle_definition_changed');
  await db.query('rollback');
  assert.equal((await value('select public.get_minuta_support_capability_v1()')).changed,true);
 }
 await db.query(restoreDefinition);
 await db.query('begin');
 await db.query('insert into auth.users(id) values($1),($2),($3)',[owner,agent,other]);
 await db.query('insert into organizations(id) values($1)',[org]);
 await db.query("insert into organization_memberships values($1,$2,'owner',true)",[org,owner]);
 await role(owner);
 await value('select public.set_minuta_message_center_settings_v162($1,false,true)',[org]);
 const requestId=randomUUID();
 const opened=await value('select public.open_minuta_provider_support_v162($1,$2,$3)',[org,requestId,'Тестовое обращение']);
 assert.equal((await value('select public.open_minuta_provider_support_v162($1,$2,$3)',[org,requestId,'Тестовое обращение'])).conversation_id,opened.conversation_id);
 await role(agent,'service_role');await value("select public.set_minuta_support_agent_v162($1,'agent',true)",[agent]);
 await role(other);
 assert.equal((await value('select public.get_minuta_support_capability_v1()')).enabled,false);
 await db.query('savepoint denied');
 await assert.rejects(value('select public.list_minuta_support_conversations_v1()'),e=>e.code==='42501');
 await db.query('rollback to denied');
 await role(agent);
 const queue=await value('select public.list_minuta_support_conversations_v1(null,null,30,$1)',[opened.support_request_id]);
 assert.equal(queue.items.length,1);assert.equal(queue.items[0].can_send,false);
 const claim=randomUUID();await value('select public.claim_minuta_support_request_v1($1,$2)',[opened.support_request_id,claim]);
 assert.equal(await value("select has_function_privilege('anon','public.resolve_minuta_support_request_v1(uuid,uuid)','execute')"),false);
 assert.equal(await value("select has_table_privilege('authenticated','public.conversation_messages_v162','select')"),false);
 await db.query('savepoint no_reply');
 await assert.rejects(value('select public.resolve_minuta_support_request_v1($1,$2)',[opened.support_request_id,randomUUID()]),e=>e.message==='support_reply_required');
 await db.query('rollback to no_reply');
 const sendId=randomUUID();
 const sent=await value('select public.send_minuta_support_message_v162($1,$2,$3)',[opened.conversation_id,sendId,'Ответ оператора']);
 assert.equal((await value('select public.send_minuta_support_message_v162($1,$2,$3)',[opened.conversation_id,sendId,'Ответ оператора'])).message_id,sent.message_id);
 await value('select public.mark_minuta_support_message_read_v1($1,$2)',[opened.conversation_id,sent.sequence]);
 assert.equal((await value('select public.list_minuta_support_conversations_v1(null,null,30,$1)',[opened.support_request_id])).items[0].unread_count,0);
 await role(owner);
 assert.ok((await value('select public.get_minuta_provider_message_timeline_v162($1)',[opened.conversation_id])).items.some(x=>x.body==='Ответ оператора'));
 await role(agent);
 const resolveId=randomUUID();await value('select public.resolve_minuta_support_request_v1($1,$2)',[opened.support_request_id,resolveId]);
 await value('select public.resolve_minuta_support_request_v1($1,$2)',[opened.support_request_id,resolveId]);
 assert.equal((await value('select public.list_minuta_support_conversations_v1(null,null,30,$1)',[opened.support_request_id])).items[0].can_send,false);
 await db.query('savepoint closed');
 await assert.rejects(value('select public.claim_minuta_support_request_v1($1,$2)',[opened.support_request_id,randomUUID()]),e=>e.message==='support_request_unavailable');
 await db.query('rollback to closed');
 assert.equal(await value("select count(*)::int from conversation_messages_v162 where conversation_id=$1",[opened.conversation_id]),2);
 const account=randomUUID(),booking=randomUUID(),service=randomUUID(),session=randomUUID(),token=randomUUID();
 await db.query('insert into client_accounts(id) values($1)',[account]);
 await db.query("insert into services values($1,'Синтетическая услуга',1000,40)",[service]);
 await db.query("insert into bookings(id,organization_id,booking_code,service_id,performer_id,client_account_id,client_name,booking_date,booking_time,duration_minutes,status,reschedule_count) values($1,$2,'MESSAGE-TEST',$3,$4,$5,'Тестовый клиент',current_date,'10:00',40,'confirmed',0)",[booking,org,service,owner,account]);
 await db.query("insert into client_identity_sessions_v155 values($1,$2,null,null,'account',$3)",[session,account,token]);
 await role(owner);await value('select public.set_minuta_message_center_settings_v162($1,true,true)',[org]);
 const clientConversation=await value('select public.open_minuta_provider_conversation_v162($1,$2,$3)',[org,booking,randomUUID()]);
 const clientId=clientConversation.conversation_id;
 const clientNonce=randomUUID();
 await value('select public.send_minuta_client_message_v162($1,$2,$3,$4)',[token,clientId,clientNonce,'Вопрос клиента']);
 await value('select public.send_minuta_client_message_v162($1,$2,$3,$4)',[token,clientId,clientNonce,'Вопрос клиента']);
 assert.ok((await value('select public.get_minuta_provider_message_timeline_v162($1)',[clientId])).items.some(x=>x.body==='Вопрос клиента'));
 await value('select public.send_minuta_provider_message_v162($1,$2,$3)',[clientId,randomUUID(),'Ответ мастера']);
 assert.ok((await value('select public.get_minuta_client_message_timeline_v162($1,$2)',[token,clientId])).items.some(x=>x.body==='Ответ мастера'));
 await role(other);await db.query('savepoint foreign_denied');
 await assert.rejects(value('select public.get_minuta_provider_message_timeline_v162($1)',[clientId]),e=>e.code==='42501');
 await db.query('rollback to foreign_denied');
 assert.equal(await value('select count(*)::int from conversation_messages_v162 where conversation_id=$1',[clientId]),2);
 await db.query('rollback');
 const snapshotSql="select jsonb_build_object('messages', (select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'')) from public.conversation_messages_v162 m),'requests',(select md5(coalesce(jsonb_agg(to_jsonb(r) order by id)::text,'')) from public.message_support_requests_v162 r))";
 const rowSnapshot=await value(snapshotSql);
 await db.query(read('recovery/message-support-lifecycle-rollback.sql'));
 assert.deepEqual(await value(snapshotSql),rowSnapshot,'rollback must preserve business rows');
 assert.deepEqual(await value("select jsonb_object_agg(proname,md5(prosrc)) from pg_proc where proname like '%\\_v162' escape '\\'"),originals);
 await db.query(read('recovery/message-support-lifecycle-candidate.sql'));
 console.log('PASS: native client/provider exchange and support lifecycle, access denial, idempotency, read receipts, closed-request guard, rollback/reapply; original v162 definitions preserved. Synthetic auth/session baseline only.');
}finally{await db.query('rollback').catch(()=>{});await db.end();}
