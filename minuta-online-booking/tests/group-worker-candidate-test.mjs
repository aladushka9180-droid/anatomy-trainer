import assert from 'node:assert/strict';
import {runGroupNotificationCandidate as run} from '../../supabase/functions/notification-dispatcher/group-candidate.ts';
import {deliverNotification} from '../../supabase/functions/notification-dispatcher/adapters.ts';
let checks=0;
const job={outbox_id:'out',lock_token:'lease',event_key:'evt',organization_id:'org',performer_id:'actor',booking_id:null,group_participant_id:'person',subject_kind:'group_participant',kind:'group_reminder',channel:'sms',audience:'client',attempt_no:1,destination:{number:'SYNTHETIC'},message_payload:{}};
function fixture(){const calls=[];let delivered=0;return{calls,get delivered(){return delivered;},enabled:true,testMode:false,channels:['sms'],limit:20,rpc:async(name,p)=>{calls.push({name,p});if(name.startsWith('claim_'))return[job];if(name.startsWith('authorize_'))return true;return 'sent';},deliver:async()=>{delivered++;return{ok:true,providerMessageId:'synthetic'};}};}
for(const options of [{enabled:false},{testMode:true},{channels:[]}]){const f=fixture();await run({...f,...options});assert.equal(f.calls.length,0);assert.equal(f.delivered,0);checks++;}
{
 const f=fixture(),r=await run(f);assert.equal(r.sent,1);assert.equal(f.delivered,1);assert.equal(f.calls[2].name,'authorize_group_notification_candidate');assert.equal(f.calls[3].name,'ack_group_notification_candidate');checks+=4;
}
{
 const f=fixture(),rpc=f.rpc;await run({...f,rpc:(n,p)=>n.startsWith('authorize_')?false:rpc(n,p)});assert.equal(f.delivered,0);assert.equal(f.calls.at(-1).name,'fail_group_notification_candidate');checks+=2;
}
{
 const f=fixture(),rpc=f.rpc;await assert.rejects(()=>run({...f,rpc:(n,p)=>n.startsWith('claim_')?[{...job,booking_id:'fake'}]:rpc(n,p)}),/invalid_group_claim_scope/);assert.equal(f.delivered,0);checks+=2;
}
{
 const f=fixture(),rpc=f.rpc,r=await run({...f,rpc:(n,p)=>{if(n.startsWith('ack_'))throw Error('lost');return rpc(n,p);}});assert.equal(r.failed,1);assert.equal(f.calls.at(-1).name,'fail_group_notification_candidate');assert.equal(f.calls.at(-1).p.p_error_code,'group_delivery_unknown');assert.equal(f.calls.at(-1).p.p_retryable,false);assert.equal(f.delivered,1);checks+=5;
}
console.log('PASS '+checks+' group worker disabled/subject/pre-send scope/unknown ack checks; no network');

for(const delivery of [
 async()=>({ok:false,errorCode:'sms_network_error',retryable:true}),
 async()=>({ok:false,errorCode:'email_network_error',retryable:true,retryAfterSeconds:30}),
 async()=>({ok:false,errorCode:'push_timeout',retryable:true}),
 async()=>({ok:false,errorCode:'sms_408',retryable:true}),
 async()=>({ok:false,errorCode:'email_504',retryable:true}),
 async()=>({ok:false,errorCode:'max_500',retryable:true}),
 async()=>{throw Error('response lost');}
]){
 const f=fixture(),r=await run({...f,deliver:delivery});
 const failure=f.calls.find(c=>c.name==='fail_group_notification_candidate');
 assert.equal(failure.p.p_error_code,'group_delivery_unknown');assert.equal(failure.p.p_retryable,false);
 assert.equal(failure.p.p_retry_after_seconds,null);assert.equal(r.retried,0);assert.equal(r.failed,1);checks+=5;
}
console.log('PASS '+checks+' total group worker checks, including resolved network errors and thrown transport loss; no network');

// Invoke the actual gateway adapter with an injected fetch that throws before
// any network can run. Its resolved network_error object must be terminal too.
{
 const originalFetch=globalThis.fetch;let attempts=0;
 globalThis.fetch=async()=>{attempts++;throw Error('synthetic transport loss');};
 try{
  const f=fixture();await run({...f,deliver:j=>deliverNotification(j,{sms:{url:'https://synthetic.invalid',token:'SYNTHETIC'}})});
  const fail=f.calls.at(-1);assert.equal(attempts,1);assert.equal(fail.p.p_error_code,'group_delivery_unknown');assert.equal(fail.p.p_retryable,false);checks+=3;
 }finally{globalThis.fetch=originalFetch;}
}
console.log('PASS '+checks+' worker checks including actual adapter with no-network fetch');
