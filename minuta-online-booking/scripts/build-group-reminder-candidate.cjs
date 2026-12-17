const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),base='f6c024f53fe5117646056cbe85bbb5217c9cb2a2',dir=path.join(root,'recovery/candidates/group-participant');
const read=n=>execFileSync('git',['cat-file','blob',base+':minuta-online-booking/'+n],{maxBuffer:20000000}).toString().replaceAll('\r','');
function def(file,name){const s=read(file),start=s.indexOf('create or replace function public.'+name+'('),next=s.indexOf('create or replace function ',start+1),f=s.slice(start,next<0?undefined:next),m=f.match(/\bas\s+\$([a-z0-9_]*)\$([\s\S]*?)\$\1\$/i);if(start<0||!m)throw Error('Unknown '+name);return {sql:f.slice(0,m.index+m[0].length)+';',body:m[2]};}
function once(s,a,b){if(s.split(a).length!==2)throw Error('Unknown source replacement '+a.slice(0,90));return s.replace(a,()=>b);}
const deps=[['supabase-migration-v65.sql','has_organization_role','uuid,text[]'],['supabase-migration-v88.sql','claim_notification_outbox','uuid,integer'],
 ['supabase-migration-v126.sql','claim_minuta_notification_outbox','text[],integer'],['supabase-migration-v126.sql','fail_notification_outbox','uuid,uuid,text,text,boolean,integer'],
 ['supabase-migration-v114.sql','ack_minuta_notification_outbox_v114','uuid,uuid,text,text,timestamptz,text'],['supabase-migration-v114.sql','retry_notification_outbox','uuid'],
 ['supabase-migration-v114.sql','confirm_minuta_notification_delivery_v114','text,text,timestamptz,text'],['supabase-migration-v126.sql','confirm_minuta_notification_delivery_v126','uuid,text,uuid,text,text,timestamptz,text'],
 ['supabase-migration-v114.sql','deactivate_minuta_notification_endpoint_v114','uuid,text'],['supabase-migration-v126.sql','minuta_notification_next_allowed_at_v126','uuid,timestamptz'],
 ['supabase-migration-v126.sql','get_minuta_notification_workspace','uuid']];
const guards=deps.map(([file,name,args])=>{const f=def(file,name),hash=crypto.createHash('md5').update(f.body).digest('hex'),config=['claim_minuta_notification_outbox','claim_notification_outbox'].includes(name)?'search_path=pg_catalog, extensions':'search_path=""';return `if not exists(select 1 from pg_proc where oid=to_regprocedure('public.${name}(${args})') and pg_get_userbyid(proowner)='postgres' and prosecdef=${/security\s+definer/i.test(f.sql)} and proconfig=array['${config}']::text[] and md5(replace(prosrc,chr(13),''))='${hash}') then raise exception 'group_reminder_unknown_${name}';end if;`;}).join('\n');
let claim=def('supabase-migration-v126.sql','claim_minuta_notification_outbox').sql;
claim=once(claim,'function public.claim_minuta_notification_outbox(', 'function public.claim_group_notifications_candidate(');
claim=once(claim,'performer_id uuid,booking_id uuid,kind text,channel text,audience text,','performer_id uuid,booking_id uuid,group_participant_id uuid,subject_kind text,kind text,channel text,audience text,');
claim=once(claim,'as $$\nbegin',`as $$
declare v_context text:=coalesce(current_setting('minuta.group_notification_context_candidate',true),'');
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='service_role_required';end if;
 perform set_config('minuta.group_notification_context_candidate','claim',true);
 update public.notification_outbox q set status='cancelled',lock_token=null,locked_at=null,last_error_code='group_notification_stale'
  where q.dispatcher='group_candidate' and q.status='pending' and not public.group_reminder_current_candidate(q);`);
// Every literal replacement is pinned to the original known function body.
if((claim.match(/'unified'/g)||[]).length!==4)throw Error('Unknown unified claim scope');
claim=claim.replaceAll("'unified'","'group_candidate'");
// Every channel is non-idempotent until its adapter proves otherwise. Never
// reclaim a timed-out send, even after cancellation or endpoint replacement.
claim=once(claim,"and queue.channel='telegram' and queue.status='sending'","and queue.status='sending'");
claim=once(claim,"where queue.dispatcher='group_candidate' and queue.channel='telegram'","where queue.dispatcher='group_candidate'");
claim=claim.replaceAll("'telegram_delivery_unknown'","'group_delivery_unknown'").replaceAll('Результат отправки Telegram неизвестен','Результат отправки неизвестен');
claim=once(claim,"and((queue.status='pending' and queue.next_attempt_at<=now())\n        or(queue.status='sending' and queue.channel<>'telegram'\n          and queue.locked_at<now()-interval '15 minutes'))","and queue.status='pending' and queue.next_attempt_at<=now()");
claim=once(claim,'  select claimed.id,claimed.lock_token,claimed.event_key,claimed.organization_id,',`  ,bound as(
    insert into public.group_notification_leases_candidate(outbox_id,lock_token,endpoint_digest)
    select claimed.id,claimed.lock_token,encode(sha256(convert_to(to_jsonb(endpoint)::text,'UTF8')),'hex') from claimed
    join public.notification_recipient_endpoints endpoint on endpoint.organization_id=claimed.organization_id
      and endpoint.audience=claimed.audience and endpoint.subject_key=claimed.recipient_key and endpoint.channel=claimed.channel
      and endpoint.active and endpoint.consent_at is not null and length(trim(endpoint.consent_source))>0
    returning *
  )
  select claimed.id,claimed.lock_token,claimed.event_key,claimed.organization_id,`);
claim=once(claim,"where queue.dispatcher='group_candidate'\n      and queue.channel", "where queue.dispatcher='group_candidate'\n      and public.group_reminder_current_candidate(queue)\n      and queue.channel");
claim=once(claim,'claimed.performer_id,claimed.booking_id,claimed.kind,claimed.channel,claimed.audience,','claimed.performer_id,claimed.booking_id,claimed.group_participant_id,\'group_participant\'::text,claimed.kind,claimed.channel,claimed.audience,');
claim=once(claim,'claimed.attempts,endpoint.destination,claimed.payload','claimed.attempts,endpoint.destination,public.group_reminder_payload_candidate(claimed)');
claim=once(claim,'  from claimed\n  join logged','  from claimed\n  join bound on bound.outbox_id=claimed.id and bound.lock_token=claimed.lock_token\n  join logged');
// The return destination and the stored digest are from the same statement
// snapshot. Persist no destination, contact or consent copy in the lease.
claim=once(claim,'select recipient.destination from public.notification_recipient_endpoints recipient\n    where recipient.organization_id=claimed.organization_id','select recipient.* from public.notification_recipient_endpoints recipient\n    where recipient.organization_id=claimed.organization_id');
claim=once(claim,'  order by claimed.created_at;',"  where bound.endpoint_digest=encode(sha256(convert_to(to_jsonb(endpoint)::text,'UTF8')),'hex')\n  order by claimed.created_at;");
claim=once(claim,'  order by claimed.created_at;','  order by claimed.created_at;\n  perform set_config(\'minuta.group_notification_context_candidate\',v_context,true);');
let fail=def('supabase-migration-v126.sql','fail_notification_outbox').sql;
fail=once(fail,'function public.fail_notification_outbox(','function public.fail_group_notification_candidate(');
fail=once(fail,'v_status text;','v_status text;v_context text;v_endpoint record;');
fail=once(fail,'begin\n  select queue.*',`begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='service_role_required';end if;
 if not exists(select 1 from public.notification_outbox q where q.id=p_outbox and q.dispatcher='group_candidate' and q.status='sending' and q.lock_token=p_lock_token) then raise exception 'notification_lease_lost';end if;
 perform pg_advisory_xact_lock(hashtextextended('group-notification:'||(select group_participant_id::text from public.notification_outbox where id=p_outbox and dispatcher='group_candidate'),80));
 v_context:=coalesce(current_setting('minuta.group_notification_context_candidate',true),'');
 perform set_config('minuta.group_notification_context_candidate','fail:'||p_outbox::text||':'||p_lock_token::text,true);
 select queue.*`);
fail=once(fail,'  v_retry:=coalesce(p_retryable,true)',`  if v_error_code ~* '(network_error|delivery_unknown|timeout|_(408|5[0-9]{2})$)'
   or (v_error_code ~* '^telegram_([0-9]+|NaN|-?Infinity|-[0-9]+)$' and v_error_code !~* '^telegram_4[0-9]{2}$') then
   v_error_code:='group_delivery_unknown';p_retryable:=false;
  end if;
  if v_error_code='telegram_403' then
   -- Lock the scoped endpoint, then compare the version read after waiting.
   -- A late response for A must never deactivate a newly bound endpoint B.
   select endpoint.* into v_endpoint from public.notification_recipient_endpoints endpoint
    where endpoint.organization_id=v_job.organization_id and endpoint.audience=v_job.audience
     and endpoint.subject_key=v_job.recipient_key and endpoint.channel=v_job.channel and endpoint.active for update;
   if found and exists(select 1 from public.group_notification_leases_candidate lease where lease.outbox_id=v_job.id
      and lease.lock_token=p_lock_token and lease.endpoint_digest=encode(sha256(convert_to(to_jsonb(v_endpoint)::text,'UTF8')),'hex')) then
    update public.notification_recipient_endpoints endpoint
     set active=false,revoked_at=coalesce(endpoint.revoked_at,now()),updated_at=now()
     where endpoint.id=v_endpoint.id and endpoint.organization_id=v_job.organization_id;
   end if;
   p_retryable:=false;
  end if;
  v_retry:=v_error_code not like '%delivery_unknown%' and public.group_reminder_current_candidate(v_job) and coalesce(p_retryable,true)`);
if((fail.match(/'unified'/g)||[]).length!==2)throw Error('Unknown unified failure scope');
fail=fail.replaceAll("'unified'","'group_candidate'");
fail=once(fail,"v_job.fallback_depth=0\n", "v_job.fallback_depth=0 and public.group_reminder_current_candidate(v_job)\n");
fail=once(fail,'performer_id,booking_id,organization_id,event_key,kind,channel,status,attempts,','performer_id,booking_id,group_participant_id,organization_id,event_key,kind,channel,status,attempts,');
fail=once(fail,'select v_job.performer_id,v_job.booking_id,v_job.organization_id,','select v_job.performer_id,v_job.booking_id,v_job.group_participant_id,v_job.organization_id,');
fail=once(fail,"and policy.primary_channel=v_job.channel and policy.enabled", "and policy.primary_channel=v_job.channel and policy.enabled\n      and now()+make_interval(secs=>policy.delay_seconds)<(v_job.payload->>'event_start_at')::timestamptz");
fail=once(fail,'and endpoint.active)','and endpoint.active and endpoint.consent_at is not null and length(trim(endpoint.consent_source))>0)');
fail=once(fail,'    on conflict(event_key) do nothing',`      and not exists(select 1 from public.notification_outbox other where other.dispatcher='group_candidate'
       and other.organization_id=v_job.organization_id and other.group_participant_id=v_job.group_participant_id
       and other.recipient_key=v_job.recipient_key and other.channel=policy.fallback_channel
       and other.payload->>'schedule_fingerprint'=v_job.payload->>'schedule_fingerprint'
       and (other.status in('pending','sending','sent') or other.status='failed' and other.last_error_code like '%delivery_unknown%'))
    on conflict(event_key) do nothing`);
fail=once(fail,'on conflict(event_key) do nothing','on conflict do nothing');
fail=once(fail,'  return v_status;',"  perform set_config('minuta.group_notification_context_candidate',v_context,true);\n  return v_status;");
const constraint=(file,name)=>{const s=read(file),m=new RegExp('add\\s+constraint\\s+'+name+'\\s+check\\b','i').exec(s);if(!m)throw Error('Missing check '+name);const end=s.indexOf(';',m.index);return s.slice(m.index,end+1);};
const kind=constraint('supabase-migration-v126.sql','notification_outbox_kind_check'),dispatcher=constraint('supabase-migration-v88.sql','notification_outbox_dispatcher_check');
let receipt=def('supabase-migration-v114.sql','confirm_minuta_notification_delivery_v114').sql;
receipt=once(receipt,"and queue.status='sent'", "and queue.status='sent' and queue.dispatcher<>'group_candidate'");
let workspace=def('supabase-migration-v126.sql','get_minuta_notification_workspace').sql;
workspace=once(workspace,'jsonb_agg(to_jsonb(item) order by item.created_at desc)',"jsonb_agg(case when item.dispatcher='group_candidate' then to_jsonb(item) else to_jsonb(item)-'dispatcher'-'subject_kind'-'group_participant_id' end order by item.created_at desc)");
workspace=once(workspace,'queue.id,queue.performer_id,queue.booking_id,queue.event_key,queue.kind,',"queue.id,queue.performer_id,queue.booking_id,queue.group_participant_id,queue.dispatcher,case when queue.dispatcher='group_candidate' then 'group_participant' else 'booking' end as subject_kind,queue.event_key,queue.kind,");
workspace=once(workspace,"'booking_date',queue.payload->>'booking_date','booking_time',queue.payload->>'booking_time') as context,", "'booking_date',queue.payload->>'booking_date','booking_time',queue.payload->>'booking_time')||case when queue.dispatcher='group_candidate' then jsonb_build_object('group_event_id',queue.payload->>'group_event_id','group_participant_id',queue.group_participant_id) else '{}'::jsonb end as context,");
workspace=once(workspace,"where queue.organization_id=p_organization\n          and(v_role",`where queue.organization_id=p_organization
          and(queue.dispatcher<>'group_candidate' or v_role in('owner','admin') or v_role='specialist' and exists(
           select 1 from public.group_booking_participants participant join public.group_booking_events event on event.id=participant.event_id and event.organization_id=participant.organization_id
            where participant.id=queue.group_participant_id and participant.organization_id=p_organization and event.performer_id=auth.uid()))
          and(v_role`);
const prefix=`begin;
set local lock_timeout='10s';set local statement_timeout='2min';
do $guard$ begin ${guards}
 if (select count(*) from pg_attribute where attrelid='public.notification_outbox'::regclass and attname=any(array['booking_id','performer_id','organization_id','kind','dispatcher','audience','recipient_key','payload','channel','status','attempts','next_attempt_at','event_key']) and attnotnull and not attisdropped)<>13
  or not exists(select 1 from pg_class where oid='public.notification_outbox'::regclass and relrowsecurity) then raise exception 'group_reminder_unknown_legacy_shape';end if;
 if not exists(select 1 from pg_constraint where conrelid='public.notification_outbox'::regclass and contype='f' and confrelid='public.bookings'::regclass and confdeltype='c' and convalidated
  and conkey=array[(select attnum from pg_attribute where attrelid='public.notification_outbox'::regclass and attname='booking_id')]
  and confkey=array[(select attnum from pg_attribute where attrelid='public.bookings'::regclass and attname='id')]) then raise exception 'group_reminder_unknown_booking_fk';end if;
 if(select count(*) from pg_constraint where conrelid='public.notification_outbox'::regclass and contype='c' and (pg_get_constraintdef(oid) like '%kind%' or pg_get_constraintdef(oid) like '%dispatcher%'))<>2 then raise exception 'group_reminder_unknown_outbox_checks';end if;
end $guard$;
create temporary table group_expected_outbox(kind text,dispatcher text) on commit drop;
alter table group_expected_outbox ${kind}
alter table group_expected_outbox ${dispatcher}
create table public.group_reminder_original_checks_candidate(name text primary key,definition text not null,applied_definition text);
alter table public.group_reminder_original_checks_candidate enable row level security;
revoke all on public.group_reminder_original_checks_candidate from public,anon,authenticated,service_role;
create table public.group_reminder_original_functions_candidate(identity text primary key,definition text not null,applied_md5 text);
alter table public.group_reminder_original_functions_candidate enable row level security;
revoke all on public.group_reminder_original_functions_candidate from public,anon,authenticated,service_role;
insert into public.group_reminder_original_functions_candidate(identity,definition)
 select format('public.%I(%s)',proname,oidvectortypes(proargtypes)),pg_get_functiondef(oid) from pg_proc where oid in(
 'public.confirm_minuta_notification_delivery_v114(text,text,timestamptz,text)'::regprocedure,'public.get_minuta_notification_workspace(uuid)'::regprocedure);
alter table public.notification_outbox add column group_participant_id uuid;
alter table public.notification_outbox add constraint group_outbox_participant_fk_candidate foreign key(group_participant_id,organization_id) references public.group_booking_participants(id,organization_id) on delete restrict;
do $checks$ declare item record;begin
 for item in select expected.conname,pg_get_constraintdef(expected.oid) definition,actual.oid actual_oid from pg_constraint expected
  left join pg_constraint actual on actual.conrelid='public.notification_outbox'::regclass and actual.conname=expected.conname
  where expected.conrelid='group_expected_outbox'::regclass loop
  if item.actual_oid is null or pg_get_constraintdef(item.actual_oid)<>item.definition or not(select convalidated from pg_constraint where oid=item.actual_oid) then raise exception 'group_reminder_unknown_check:%',item.conname;end if;
  insert into public.group_reminder_original_checks_candidate(name,definition) values(item.conname,item.definition);
  execute format('alter table public.notification_outbox drop constraint %I',item.conname);
  execute format('alter table public.notification_outbox add constraint %I check ((%s) or (kind=''group_reminder'' and dispatcher=''group_candidate'' and booking_id is null and group_participant_id is not null))',item.conname,substring(item.definition from 7));
  update public.group_reminder_original_checks_candidate set applied_definition=(select pg_get_constraintdef(oid) from pg_constraint where conrelid='public.notification_outbox'::regclass and conname=item.conname) where name=item.conname;
 end loop;
end $checks$;
alter table public.notification_outbox add constraint group_outbox_subject_shape_candidate check(
 (dispatcher='group_candidate' and kind='group_reminder' and booking_id is null and group_participant_id is not null and audience='client')
 or (dispatcher in('legacy_provider_telegram','unified') and kind in('booking_created','booking_confirmed','booking_confirmation_request','booking_rescheduled','booking_cancelled','booking_reminder') and booking_id is not null and group_participant_id is null));
alter table public.notification_outbox alter column booking_id drop not null;
create index group_outbox_due_candidate on public.notification_outbox(next_attempt_at,created_at,id) where dispatcher='group_candidate' and status in('pending','sending');
create index group_outbox_subject_candidate on public.notification_outbox(organization_id,group_participant_id,created_at desc) where dispatcher='group_candidate';
create unique index group_outbox_delivery_target_candidate on public.notification_outbox(organization_id,group_participant_id,recipient_key,channel,(payload->>'schedule_fingerprint'))
 where dispatcher='group_candidate' and status in('pending','sending','sent');
`;
const body=fs.readFileSync(path.join(dir,'reminder-body.sql'),'utf8');
const sql=prefix+body+'\n'+claim+'\n'+fail+'\n';
const functions=[...sql.matchAll(/create (?:or replace )?function public\.([a-z0-9_]+)\(/gi)].map(m=>m[1]);
let grants='';for(const name of functions)grants+=`do $$ declare sig text;begin for sig in select oid::regprocedure::text from pg_proc where pronamespace='public'::regnamespace and proname='${name}' loop execute 'revoke all on function '||sig||' from public,anon,authenticated,service_role';end loop;end $$;\n`;
const service=['enqueue_group_reminder_candidate(uuid)','enqueue_due_group_reminders_candidate(integer)','claim_group_notifications_candidate(text[],integer)','authorize_group_notification_candidate(uuid,uuid)','ack_group_notification_candidate(uuid,uuid,text,text,timestamptz,text)','fail_group_notification_candidate(uuid,uuid,text,text,boolean,integer)','confirm_group_notification_delivery_candidate(uuid,text,text,timestamptz,text)'];
for(const sig of service)grants+=`grant execute on function public.${sig} to service_role;\n`;
grants+='grant execute on function public.retry_group_reminder_candidate(uuid) to authenticated;\n';
const modified=receipt+'\n'+workspace+`\nupdate public.group_reminder_original_functions_candidate original set applied_md5=(select md5(prosrc) from pg_proc where oid=to_regprocedure(original.identity));\n`;
fs.writeFileSync(path.join(dir,'reminder-candidate.sql'),sql+grants+modified+'commit;\n');
fs.writeFileSync(path.join(dir,'reminder-functions.json'),JSON.stringify(functions,null,2)+'\n');
console.log('Generated guarded unnumbered group reminder candidate; disabled by default, not applied.');
