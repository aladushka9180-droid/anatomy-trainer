import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{PGlite}=require('@electric-sql/pglite');
const read=n=>readFileSync(new URL('../'+n,import.meta.url),'utf8').replaceAll('\r','').replace(/^\\set.*$/mg,'');
function def(file,name){const s=read(file),start=s.indexOf('create or replace function public.'+name+'('),next=s.indexOf('create or replace function ',start+1),f=s.slice(start,next<0?undefined:next),m=f.match(/\bas\s+\$([a-z0-9_]*)\$([\s\S]*?)\$\1\$/i);assert.ok(start>=0&&m);return f.slice(0,m.index+m[0].length)+';';}
const native=Boolean(process.env.GROUP_NATIVE_CONFIG),db=native?await(await import('./group-native-db.mjs')).connectNative():new PGlite(),organization='00000000-0000-4000-8000-000000000001',performer='00000000-0000-4000-8000-000000000002',service='00000000-0000-4000-8000-000000000003';
const id=n=>'70000000-0000-4000-8000-'+String(n).padStart(12,'0'),participant=id(1),event=id(2),location=id(3),other=id(4),booking=id(5);
let checks=0;
const scalar=async sql=>Object.values((await db.query(sql)).rows[0]||{})[0];
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const error=async(sql,name)=>{await assert.rejects(()=>db.exec(sql),e=>String(e.message).includes(name));checks++;};
const role=async name=>db.exec(`reset role;select set_config('request.jwt.claim.role','${name}',false);select set_config('request.jwt.claim.sub','${performer}',false);set role ${name};`);
const claim=()=>db.query(`select * from public.claim_group_notifications_candidate(array['sms','telegram'],20)`);
const enqueue=()=>scalar(`select public.enqueue_group_reminder_candidate('${participant}')`);
const prefix='recovery/candidates/group-participant/';
try{
 // Finite v126 fixture plus actual old functions/constraints. No dispatcher is started.
 const setup=read('notification-v126-integration-test.ts').match(/await database\.exec\(`([\s\S]*?)`\);/)[1]
  .replace(/\$\{(\w+)\}/g,(_,n)=>{assert.ok(['organization','performer','service'].includes(n));return {organization,performer,service}[n];});
 await db.exec(setup);await db.exec("set timezone='UTC'");await db.exec(read('supabase-migration-v126.sql'));
 await db.exec(`create table auth.users(id uuid primary key);insert into auth.users values('${performer}'),('${other}');
 alter table public.organization_memberships add primary key(organization_id,user_id),add column is_bookable boolean not null default true;
 insert into public.organization_memberships values('${organization}','${performer}','owner',true,true);
 create table public.locations(id uuid primary key,organization_id uuid not null references public.organizations(id),timezone text not null,active boolean not null default true,unique(id,organization_id));
 insert into public.locations values('${location}','${organization}','UTC',true);
 alter table public.bookings add column duration_minutes integer,add column created_at timestamptz default now();
 insert into public.bookings(id,booking_code,performer_id,service_id,client_name,client_phone,booking_date,booking_time,status,organization_id)
 values('${booking}','TEST','${performer}','${service}','Synthetic','79000000001',current_date+1,'12:00','confirmed','${organization}');`);
 const groups=read('supabase-migration-v80.sql');
 await db.exec(groups.slice(groups.indexOf('create table if not exists public.organization_group_booking_settings'),groups.indexOf('create index if not exists group_booking_events_schedule_idx')));
 await db.exec(def('supabase-migration-v65.sql','has_organization_role'));
 await db.exec(def('supabase-migration-v65.sql','is_organization_member'));
 await db.exec(groups.slice(groups.indexOf('alter table public.organization_group_booking_settings enable'),groups.indexOf('create or replace function public.get_minuta_group_booking_role')));
 await db.exec(`alter table public.notification_outbox add constraint notification_outbox_booking_id_fkey foreign key(booking_id) references public.bookings(id) on delete cascade;
 alter table public.notification_outbox add constraint notification_outbox_dispatcher_check check(dispatcher in('legacy_provider_telegram','unified'));
 alter table public.notification_outbox add column fallback_marker text;
 alter table public.notification_outbox alter column performer_id set not null,alter column booking_id set not null,alter column organization_id set not null,alter column kind set not null,alter column dispatcher set not null,alter column audience set not null,alter column recipient_key set not null,alter column payload set not null,alter column channel set not null,alter column status set not null,alter column attempts set not null,alter column next_attempt_at set not null,alter column event_key set not null;
 alter table public.notification_outbox enable row level security;
 create policy notification_outbox_organization_read on public.notification_outbox for select to authenticated using(public.has_organization_role(organization_id,array['owner','admin']) or performer_id=auth.uid() and public.has_organization_role(organization_id,array['specialist']));
 grant usage on schema public,auth,extensions to anon,authenticated,service_role;
 grant select on public.notification_outbox to authenticated;
 insert into public.organization_group_booking_settings(organization_id,enabled) values('${organization}',true);`);
 for(const [file,names] of [['supabase-migration-v88.sql',['claim_notification_outbox']],['supabase-migration-v114.sql',['retry_notification_outbox','ack_minuta_notification_outbox_v114','confirm_minuta_notification_delivery_v114','deactivate_minuta_notification_endpoint_v114']]])for(const name of names)await db.exec(def(file,name));
 for(const signature of ['retry_notification_outbox(uuid)','ack_minuta_notification_outbox_v114(uuid,uuid,text,text,timestamptz,text)','fail_notification_outbox(uuid,uuid,text,text,boolean,integer)','confirm_minuta_notification_delivery_v114(text,text,timestamptz,text)','confirm_minuta_notification_delivery_v126(uuid,text,uuid,text,text,timestamptz,text)','deactivate_minuta_notification_endpoint_v114(uuid,text)']){
  await db.exec(`revoke all on function public.${signature} from public,anon,authenticated,service_role;grant execute on function public.${signature} to ${signature.startsWith('retry')?'authenticated':'service_role'};`);
 }
 const oldFunctions=await scalar(`select jsonb_object_agg(proname,md5(prosrc)) from pg_proc where oid in('public.get_minuta_notification_workspace(uuid)'::regprocedure,'public.confirm_minuta_notification_delivery_v114(text,text,timestamptz,text)'::regprocedure)`);
 await db.exec(read(prefix+'reminder-candidate.sql'));await db.exec(read(prefix+'reminder-rollback.sql'));
 equal(await scalar(`select jsonb_object_agg(proname,md5(prosrc)) from pg_proc where oid in('public.get_minuta_notification_workspace(uuid)'::regprocedure,'public.confirm_minuta_notification_delivery_v114(text,text,timestamptz,text)'::regprocedure)`),oldFunctions);
 await db.exec(read(prefix+'reminder-candidate.sql'));
 const oldInsert=(bookingId,participantId,kind='booking_reminder',dispatcher='unified',key='old')=>`insert into public.notification_outbox(performer_id,booking_id,group_participant_id,organization_id,event_key,kind,dispatcher,audience,channel,recipient_key,payload)
 values('${performer}',${bookingId?"'"+bookingId+"'":'null'},${participantId?"'"+participantId+"'":'null'},'${organization}','${key}','${kind}','${dispatcher}','client','sms','79000000001',jsonb_build_object('booking_date',current_date+1,'booking_time','12:00:00'))`;
 await error(oldInsert(null,null),'group_outbox_subject_shape_candidate');
 await error(oldInsert(booking,id(99)),'group_outbox_subject_shape_candidate');
 await db.exec(oldInsert(booking,null));
 await db.exec(`insert into public.group_booking_events(id,organization_id,location_id,performer_id,title,event_date,start_time,duration_minutes,capacity,status)
 values('${event}','${organization}','${location}','${performer}','Synthetic group',(now()+interval '1 hour')::date,(now()+interval '1 hour')::time,60,8,'published');
 insert into public.group_booking_participants(id,organization_id,event_id,request_id,booking_code,client_name,client_phone,phone_digits,status)
 values('${participant}','${organization}','${event}','${id(9)}','GRP-0000000001','Example','79000000001','79000000001','confirmed');
 insert into public.notification_recipient_endpoints(organization_id,audience,subject_key,channel,destination,consent_source,consent_at,active)
 values('${organization}','client','79000000001','sms','{"number":"SYNTHETIC"}','synthetic',now(),true);`);
 await role('service_role');equal(Number(await enqueue()),0);equal((await claim()).rows.length,0);
 const ordinary=(await db.query(`select * from public.claim_minuta_notification_outbox(array['sms'],20)`)).rows;
 // Destination exists by this stage; the ordinary booking path is unchanged.
 equal(ordinary.length,1);equal(ordinary[0].booking_id,booking);
 equal(await scalar(`select public.ack_minuta_notification_outbox_v114('${ordinary[0].outbox_id}','${ordinary[0].lock_token}','ordinary-message')`),'sent');
 await db.exec('reset role');await db.exec(`insert into public.group_reminder_settings_candidate(organization_id) values('${organization}')`);
 await role('authenticated');await error(`update public.group_reminder_settings_candidate set enabled=true`,'permission denied');
 await error(`select public.enqueue_group_reminder_candidate('${participant}')`,'permission denied');
 await db.exec('reset role');await db.exec(`update public.group_reminder_settings_candidate set enabled=true,worker_ready=true`);
 await role('service_role');equal(Number(await enqueue()),1);equal(Number(await enqueue()),0);
 equal((await db.query(`select * from public.claim_minuta_notification_outbox(array['sms'],20)`)).rows.length,0);
 equal((await db.query(`select * from public.claim_notification_outbox('${performer}',20)`)).rows.length,0);
 const j=(await claim()).rows[0];assert.ok(j);checks++;equal(j.subject_kind,'group_participant');equal(j.group_participant_id,participant);equal(j.booking_id,null);equal(j.message_payload.service_name,'Synthetic group');equal((await claim()).rows.length,0);
 equal(await scalar(`select public.authorize_group_notification_candidate('${j.outbox_id}','${j.lock_token}')`),true);
 // Destination and consent changed AFTER claim: the old claimed job must not
 // authorize. Rollback restores the exact original endpoint snapshot.
 for(const change of ["destination='{\"number\":\"OTHER_SYNTHETIC\"}'","consent_source='renewed-consent'","consent_at=now()+interval '1 second'","consent_at=null","consent_source=' '","active=false"]){
  await db.exec(`begin;reset role;update public.notification_recipient_endpoints set ${change} where channel='sms';set role service_role`);
  equal(await scalar(`select public.authorize_group_notification_candidate('${j.outbox_id}','${j.lock_token}')`),false);
  await db.exec('rollback');
 }
 await db.exec('reset role');
 equal(await scalar(`select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='group_notification_leases_candidate'`),['outbox_id','lock_token','endpoint_digest']);
 equal(await scalar(`select bool_and(endpoint_digest~'^[a-f0-9]{64}$') from public.group_notification_leases_candidate`),true);
 await role('service_role');
 await error(`select public.ack_minuta_notification_outbox_v114('${j.outbox_id}','${j.lock_token}','message')`,'group_notification_private_writer_required');
 await error(`select public.fail_notification_outbox('${j.outbox_id}','${j.lock_token}','failed','synthetic',true,null)`,'group_notification_private_writer_required');
 await error(`select public.ack_group_notification_candidate('${j.outbox_id}','${id(99)}','message')`,'notification_lease_lost');
 equal(await scalar(`select public.fail_group_notification_candidate('${j.outbox_id}','${j.lock_token}','temporary','synthetic',false,null)`),'failed');
 await role('authenticated');await error(`select public.retry_notification_outbox('${j.outbox_id}')`,'group_notification_private_writer_required');
 equal(await scalar(`select public.retry_group_reminder_candidate('${j.outbox_id}')`),'pending');
 await role('service_role');const second=(await claim()).rows[0];assert.ok(second);checks++;
 const ack=`select public.ack_group_notification_candidate('${second.outbox_id}','${second.lock_token}','same-message')`;
 equal(await scalar(ack),'sent');equal(await scalar(ack),'sent');
 await error(`select public.ack_group_notification_candidate('${second.outbox_id}','${second.lock_token}','other-message')`,'group_ack_request_conflict');
 equal(await scalar(`select public.confirm_minuta_notification_delivery_v114('sms','same-message',now(),'synthetic')`),'not_found');
 const deliveredAt=await scalar(`select now()::text`),receiptCall=`select public.confirm_group_notification_delivery_candidate('${second.outbox_id}','sms','same-message','${deliveredAt}','synthetic')`;
 equal(await scalar(receiptCall),'delivered');equal(await scalar(receiptCall),'delivered');
 await error(`select public.confirm_group_notification_delivery_candidate('${second.outbox_id}','sms','same-message','${deliveredAt}','other-source')`,'group_delivery_receipt_conflict');
 equal(Number(await enqueue()),0);
 await role('authenticated');const workspace=await scalar(`select public.get_minuta_notification_workspace('${organization}')`);
 equal(workspace.outbox[0].subject_kind,'group_participant');equal(workspace.outbox[0].group_participant_id,participant);
 await db.exec('reset role');await db.exec(`update public.group_booking_events set event_date=(now()+interval '3 hours')::date,start_time=(now()+interval '3 hours')::time where id='${event}'`);
 await role('service_role');equal(Number(await enqueue()),1);
 await db.exec('reset role');await db.exec(`update public.notification_recipient_endpoints set active=false`);
 await role('service_role');equal((await claim()).rows.length,0);
 await role('authenticated');await error(`select public.retry_group_reminder_candidate('${second.outbox_id}')`,'group_notification_not_current');
 await db.exec('reset role');await db.exec(`update public.notification_recipient_endpoints set active=true`);
 await role('service_role');equal(Number(await enqueue()),1);const third=(await claim()).rows[0];assert.ok(third);checks++;
 await db.exec('reset role');await db.exec(`update public.group_booking_participants set status='cancelled' where id='${participant}'`);
 await role('service_role');equal(await scalar(`select public.authorize_group_notification_candidate('${third.outbox_id}','${third.lock_token}')`),false);
 await error(`select public.ack_group_notification_candidate('${third.outbox_id}','${third.lock_token}','cancelled')`,'group_notification_not_current');
 equal(await scalar(`select public.fail_group_notification_candidate('${third.outbox_id}','${third.lock_token}','cancelled','synthetic',true,null)`),'failed');
 equal(Number(await enqueue()),0);equal((await claim()).rows.length,0);
 await db.exec('reset role');await db.exec(`update public.group_booking_participants set status='confirmed' where id='${participant}'`);
 await role('service_role');equal(Number(await enqueue()),1);
 let fourth;
 if(native){
  const clients=await Promise.all([db.connect(),db.connect()]);
  try{
   for(const c of clients)await c.exec("select set_config('request.jwt.claim.role','service_role',false);set role service_role");
   const results=await Promise.all(clients.map(c=>c.query("select * from public.claim_group_notifications_candidate(array['sms'],20)")));
   equal(results.reduce((n,r)=>n+r.rows.length,0),1);fourth=results.flatMap(r=>r.rows)[0];
  }finally{await Promise.all(clients.map(c=>c.close()));}
 }else fourth=(await claim()).rows[0];
 assert.ok(fourth);checks++;
 await db.exec('reset role');await db.exec(`update public.group_reminder_settings_candidate set enabled=false`);
 await role('service_role');equal(await scalar(`select public.authorize_group_notification_candidate('${fourth.outbox_id}','${fourth.lock_token}')`),false);
 await error(`select public.ack_group_notification_candidate('${fourth.outbox_id}','${fourth.lock_token}','disabled')`,'group_notification_not_current');
 equal(await scalar(`select public.fail_group_notification_candidate('${fourth.outbox_id}','${fourth.lock_token}','group_delivery_unknown','synthetic',false,null)`),'failed');
 await db.exec('reset role');await db.exec(`update public.group_reminder_settings_candidate set enabled=true`);
 await role('authenticated');await error(`select public.retry_group_reminder_candidate('${fourth.outbox_id}')`,'notification_retry_blocked_ambiguous_delivery');
 await role('service_role');equal(Number(await enqueue()),0);equal((await claim()).rows.length,0);
 // Both enabled channels already have a primary job. BEFORE INSERT must not
 // reject the fallback duplicate and roll back the original failed attempt.
 await db.exec(`reset role;insert into public.organization_notification_channels(organization_id,audience,channel,enabled) values('${organization}','client','email',true);
 insert into public.notification_recipient_endpoints(organization_id,audience,subject_key,channel,destination,consent_source,consent_at,active)
 values('${organization}','client','79000000001','email','{"email":"synthetic@example.invalid"}','synthetic',now(),true);
 insert into public.organization_notification_fallbacks(organization_id,audience,primary_channel,fallback_channel,enabled,delay_seconds)
 values('${organization}','client','sms','email',true,0);`);
 for(const fallbackState of ['pending','sent']){
  await db.exec(`reset role;update public.group_booking_events set start_time=start_time+interval '1 minute' where id='${event}'`);
  await role('service_role');equal(Number(await enqueue()),2);
  if(fallbackState==='sent'){
   const email=(await db.query(`select * from public.claim_group_notifications_candidate(array['email'],20)`)).rows[0];assert.ok(email);checks++;
   equal(await scalar(`select public.ack_group_notification_candidate('${email.outbox_id}','${email.lock_token}','email-synthetic')`),'sent');
  }
  const sms=(await claim()).rows[0];assert.ok(sms);checks++;
  equal(await scalar(`select public.fail_group_notification_candidate('${sms.outbox_id}','${sms.lock_token}','permanent','synthetic',false,null)`),'failed');
  await db.exec('reset role');
  equal(await scalar(`select status from public.notification_outbox where id='${sms.outbox_id}'`),'failed');
  equal(Number(await scalar(`select count(*) from public.notification_delivery_attempts where outbox_id='${sms.outbox_id}' and outcome='failed'`)),1);
  equal(Number(await scalar(`select count(*) from public.notification_outbox where dispatcher='group_candidate' and channel='email' and payload->>'schedule_fingerprint'=(select payload->>'schedule_fingerprint' from public.notification_outbox where id='${sms.outbox_id}')`)),1);
 }
 // SMS/email timeout and cancellation after claim are terminal unknown, never
 // a second attempt. An unsafe caller cannot force retryable=true either.
 for(const channel of ['sms','email']){
  await db.exec(`reset role;update public.group_booking_events set start_time=start_time+interval '1 minute' where id='${event}'`);
  await role('service_role');await enqueue();const timed=(await db.query(`select * from public.claim_group_notifications_candidate(array['${channel}'],20)`)).rows[0];assert.ok(timed);checks++;
  await db.exec(`reset role;begin;alter table public.notification_outbox disable trigger group_outbox_subject_candidate;update public.notification_outbox set locked_at=now()-interval '16 minutes' where id='${timed.outbox_id}';alter table public.notification_outbox enable trigger group_outbox_subject_candidate;commit;
   update public.group_booking_participants set status='cancelled' where id='${participant}'`);
  await role('service_role');await claim();
  await db.exec('reset role');
  equal(await scalar(`select last_error_code from public.notification_outbox where id='${timed.outbox_id}'`),'group_delivery_unknown');
  equal(Number(await scalar(`select attempts from public.notification_outbox where id='${timed.outbox_id}'`)),1);
  await role('authenticated');await error(`select public.retry_group_reminder_candidate('${timed.outbox_id}')`,'notification_retry_blocked_ambiguous_delivery');
  await db.exec(`reset role;update public.group_booking_participants set status='confirmed' where id='${participant}'`);
 }
 // A fixed prefix of already-enqueued due subjects must not starve the next
 // eligible participant, even with a scheduler budget of one.
 await db.exec(`reset role;update public.organization_notification_channels set enabled=false where channel='email';
 update public.group_booking_events set event_date=(now()+interval '30 minutes')::date,start_time=(now()+interval '30 minutes')::time where id='${event}';
 insert into public.group_booking_participants(id,organization_id,event_id,request_id,booking_code,client_name,client_phone,phone_digits,status)
 select ('80000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${organization}','${event}',gen_random_uuid(),'GRP-'||lpad((n+100)::text,10,'0'),'Synthetic','79000000001','79000000001','confirmed' from generate_series(1,3) n;`);
 await role('service_role');await enqueue();
 equal(Number(await scalar(`select public.enqueue_due_group_reminders_candidate(1)`)),1);
 equal(Number(await scalar(`select public.enqueue_due_group_reminders_candidate(1)`)),1);
 equal(Number(await scalar(`select public.enqueue_due_group_reminders_candidate(1)`)),1);
 // A late 403 for destination A must not revoke B, even when the update to B
 // owns the endpoint lock while fail waits. Unchanged B may be deactivated.
 await db.exec(`reset role;insert into public.notification_recipient_endpoints(organization_id,audience,subject_key,channel,destination,consent_source,consent_at,active)
 values('${organization}','client','79000000001','telegram','{"chat_id":"A_SYNTHETIC"}','synthetic',now(),true);
 update public.group_booking_events set start_time=start_time+interval '1 minute' where id='${event}'`);
 await role('service_role');await enqueue();
 const tg=(await db.query(`select * from public.claim_group_notifications_candidate(array['telegram'],1)`)).rows[0];assert.ok(tg);checks++;
 equal(await scalar(`select public.authorize_group_notification_candidate('${tg.outbox_id}','${tg.lock_token}')`),true);
 if(native){
  const clients=await Promise.all([db.connect(),db.connect()]);
  try{
   await clients[0].exec(`begin;update public.notification_recipient_endpoints set destination='{"chat_id":"B_SYNTHETIC"}',updated_at=clock_timestamp() where channel='telegram'`);
   await clients[1].exec(`select set_config('request.jwt.claim.role','service_role',false);set role service_role`);
   const pid=Object.values((await clients[1].query('select pg_backend_pid()')).rows[0])[0];
   const pending=clients[1].query(`select public.fail_group_notification_candidate('${tg.outbox_id}','${tg.lock_token}','telegram_403','synthetic',false,null)`).then(r=>r,e=>{throw e;});
   await db.exec('reset role');let blocked=false;
   for(let i=0;i<100;i++){blocked=Boolean(await scalar(`select cardinality(pg_blocking_pids(${pid}))>0`));if(blocked)break;await new Promise(r=>setTimeout(r,10));}
   equal(blocked,true);await clients[0].exec('commit');equal(Object.values((await pending).rows[0])[0],'failed');
  }finally{await Promise.all(clients.map(c=>c.close()));}
 }else{
  await db.exec(`reset role;update public.notification_recipient_endpoints set destination='{"chat_id":"B_SYNTHETIC"}',updated_at=clock_timestamp() where channel='telegram'`);
  await role('service_role');equal(await scalar(`select public.fail_group_notification_candidate('${tg.outbox_id}','${tg.lock_token}','telegram_403','synthetic',false,null)`),'failed');
 }
 await db.exec('reset role');equal(await scalar(`select active from public.notification_recipient_endpoints where channel='telegram'`),true);
 await db.exec(`update public.group_booking_events set start_time=start_time+interval '1 minute' where id='${event}'`);
 await role('service_role');await enqueue();const tgB=(await db.query(`select * from public.claim_group_notifications_candidate(array['telegram'],1)`)).rows[0];assert.ok(tgB);checks++;
 equal(await scalar(`select public.fail_group_notification_candidate('${tgB.outbox_id}','${tgB.lock_token}','telegram_403','synthetic',false,null)`),'failed');
 await db.exec('reset role');equal(await scalar(`select active from public.notification_recipient_endpoints where channel='telegram'`),false);
 // Direct SQL callers cannot downgrade a transport-unknown error to retryable.
 for(const code of ['sms_network_error','sms_504','sms_500','telegram_200','telegram_204','telegram_299','telegram_NaN','telegram_Infinity','telegram_-1']){
  await db.exec(`reset role;update public.group_booking_events set start_time=start_time+interval '1 minute' where id='${event}'`);
  await role('service_role');await enqueue();const uncertain=(await claim()).rows[0];assert.ok(uncertain);checks++;
  equal(await scalar(`select public.fail_group_notification_candidate('${uncertain.outbox_id}','${uncertain.lock_token}','${code}','synthetic',true,null)`),'failed');
  await db.exec('reset role');equal(await scalar(`select last_error_code from public.notification_outbox where id='${uncertain.outbox_id}'`),'group_delivery_unknown');
  await role('authenticated');await error(`select public.retry_group_reminder_candidate('${uncertain.outbox_id}')`,'notification_retry_blocked_ambiguous_delivery');
  await role('service_role');equal(Number(await enqueue()),0);equal((await claim()).rows.length,0);
 }
 await db.exec('reset role');
 if(native){
  // 500 already-covered subjects plus a no-op failed row and a busy eligible
  // subject must not retain prefix locks or block the next eligible subject.
  await db.exec(`update public.group_booking_participants set status='cancelled';update public.group_booking_events set capacity=500 where id='${event}';
   insert into public.group_booking_participants(id,organization_id,event_id,request_id,booking_code,client_name,client_phone,phone_digits,status)
   select ('81000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${organization}','${event}',gen_random_uuid(),'GRP-'||lpad((n+1000)::text,10,'0'),'Prefix','79000000001','79000000001','confirmed' from generate_series(1,500) n;
   insert into public.group_booking_events(id,organization_id,location_id,performer_id,title,event_date,start_time,duration_minutes,capacity,status)
   select '${id(42)}',organization_id,location_id,performer_id,'Eligible after prefix',(event_date+start_time+interval '61 minutes')::date,(event_date+start_time+interval '61 minutes')::time,60,2,'published'
    from public.group_booking_events where id='${event}';
   insert into public.group_booking_participants(id,organization_id,event_id,request_id,booking_code,client_name,client_phone,phone_digits,status)
   select ('82000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${organization}','${id(42)}',gen_random_uuid(),'GRP-'||lpad((n+2000)::text,10,'0'),'Eligible','79000000001','79000000001','confirmed' from generate_series(1,2) n;`);
  await role('service_role');equal(Number(await scalar(`select public.enqueue_group_reminder_candidate('81000000-0000-4000-8000-000000000001')`)),1);
  const noOp=(await db.query(`select * from public.claim_group_notifications_candidate(array['sms'],1)`)).rows[0];assert.ok(noOp);checks++;
  equal(await scalar(`select public.fail_group_notification_candidate('${noOp.outbox_id}','${noOp.lock_token}','permanent','synthetic',false,null)`),'failed');
  // Fixture-only bulk preparation from the actual writer's first receipt.
  // Keep FK/unique/subject constraints; suspend only the private INSERT guard
  // inside this verified synthetic transaction, then restore before any RPC.
  await db.exec(`reset role;begin;alter table public.notification_outbox disable trigger group_outbox_subject_candidate;
   insert into public.notification_outbox(performer_id,booking_id,group_participant_id,organization_id,event_key,kind,channel,audience,recipient_key,payload,dispatcher,next_attempt_at)
   select q.performer_id,null,p.id,q.organization_id,'group:'||p.id::text||':reminder:'||(q.payload->>'event_revision')||':0:sms',q.kind,q.channel,q.audience,q.recipient_key,
    q.payload||jsonb_build_object('group_participant_id',p.id,'participant_revision',0),q.dispatcher,q.next_attempt_at
   from public.group_booking_participants p cross join public.notification_outbox q
   where q.id='${noOp.outbox_id}' and p.id::text like '81000000-%' and p.id<>'81000000-0000-4000-8000-000000000001';
   alter table public.notification_outbox enable trigger group_outbox_subject_candidate;commit;`);
  equal(Number(await scalar(`select count(*) from public.notification_outbox where group_participant_id::text like '81000000-%'`)),500);
  equal(await scalar(`select public.group_reminder_current_candidate(q) from public.notification_outbox q where group_participant_id='81000000-0000-4000-8000-000000000500'`),true);
  await role('service_role');
  const locker=await db.connect();
  try{
   await locker.exec(`begin;select pg_advisory_xact_lock(hashtextextended('group-notification:82000000-0000-4000-8000-000000000001',80))`);
   await db.exec(`begin;set local statement_timeout='2s'`);
   equal(Number(await scalar(`select public.enqueue_due_group_reminders_candidate(1)`)),1);
   equal(Number(await scalar(`select count(*) from pg_locks where pid=pg_backend_pid() and locktype='advisory' and granted`)),1);
   await db.exec('commit;reset role');
   equal(Number(await scalar(`select count(*) from public.notification_outbox where group_participant_id='82000000-0000-4000-8000-000000000001'`)),0);
   equal(Number(await scalar(`select count(*) from public.notification_outbox where group_participant_id='82000000-0000-4000-8000-000000000002' and status='pending'`)),1);
  }finally{await locker.exec('rollback');await locker.close();}
  await role('service_role');
 }
 await error(`select public.confirm_minuta_notification_delivery_v126('${second.outbox_id}','${second.event_key}','${organization}','sms','same-message',now(),'synthetic')`,'group_notification_private_writer_required');
 await db.exec('reset role');await error(read(prefix+'reminder-rollback.sql'),'group_reminder_rollback_requires_empty_sources');await db.exec('rollback');
 console.log('PASS '+checks+' group reminder SQL checks; '+(native?'native two-connection claim, synthetic cluster':'synthetic PGlite, no concurrency proof')+'; no delivery/restored proof');
}catch(e){console.error(String(e.message).slice(0,800));console.error(e.stack?.split('\n').filter(l=>l.includes('group-reminder-candidate-pglite-test')).slice(0,3).join('\n'));if(e.position)console.error(String(e.query||'').slice(Math.max(0,Number(e.position)-130),Number(e.position)+130));process.exitCode=1;}
finally{await db.close();}
