import assert from 'node:assert/strict';
import {runGroupNotificationCandidate} from '../../supabase/functions/notification-dispatcher/group-candidate.ts';
import {deliverNotification} from '../../supabase/functions/notification-dispatcher/adapters.ts';
const job={outbox_id:'synthetic-out',lock_token:'synthetic-lease',event_key:'synthetic-event',organization_id:'synthetic-org',performer_id:'synthetic-actor',booking_id:null,group_participant_id:'synthetic-participant',subject_kind:'group_participant',kind:'group_reminder',channel:'telegram',audience:'client',attempt_no:1,destination:{chat_id:'SYNTHETIC'},message_payload:{}};
const config={telegram:{token:'SYNTHETIC'}};
const cases=[
 ['200 truncated JSON',200,()=>{throw Error('truncated');}],
 ['204 empty response',204,()=>{throw Error('empty');}],
 ['200 null',200,()=>null],['200 scalar',200,()=>true],['200 array',200,()=>[]],
 ['200 missing ok',200,()=>({result:{message_id:123}})],
 ['200 invalid ok',200,()=>({ok:'true',result:{message_id:123}})],
 ['200 contradictory rejection',200,()=>({ok:false,error_code:403})],
 ['200 missing result',200,()=>({ok:true})],
 ['200 null result',200,()=>({ok:true,result:null})],
 ['200 missing id',200,()=>({ok:true,result:{}})],
 ['200 invalid id',200,()=>({ok:true,result:{message_id:'123'}})],
 ['200 non-finite id',200,()=>({ok:true,result:{message_id:NaN}})],
 ['200 fractional id',200,()=>({ok:true,result:{message_id:1.5}})],
 ['200 zero id',200,()=>({ok:true,result:{message_id:0}})],
 ['403 invalid rejection',403,()=>({})],
 ['403 contradictory acceptance',403,()=>({ok:true,result:{message_id:123}})],
 ['403 wrong error code',403,()=>({ok:false,error_code:429})],
];
let checks=0;
const savedFetch=globalThis.fetch;
try{
 for(const [name,status,json] of cases){
  let fetches=0;globalThis.fetch=async()=>{fetches++;return name==='200 truncated JSON'
   ? new Response('{"ok":',{status:200,headers:{'content-type':'application/json'}})
   : {ok:status>=200&&status<300,status,json:async()=>json(),headers:new Headers()};};
  const calls=[];
  const result=await runGroupNotificationCandidate({enabled:true,testMode:false,channels:['telegram'],limit:1,
   rpc:async(name,parameters)=>{calls.push({name,parameters});if(name.startsWith('claim_'))return[job];if(name.startsWith('authorize_'))return true;if(name.startsWith('fail_'))return'failed';return'sent';},
   deliver:j=>deliverNotification(j,config)});
  const fail=calls.find(c=>c.name==='fail_group_notification_candidate');
  assert.equal(fetches,1,name);assert.equal(fail?.parameters.p_error_code,'group_delivery_unknown',name);
  assert.equal(fail.parameters.p_retryable,false,name);assert.equal(result.retried,0,name);
  assert.equal(calls.some(c=>c.name==='ack_group_notification_candidate'),false,name);checks+=5;
 }
 for(const [status,body,ok,code] of [
  [200,{ok:true,result:{message_id:123}},true,undefined],
  [403,{ok:false,error_code:403},false,'telegram_403'],
  [429,{ok:false,error_code:429,parameters:{retry_after:30}},false,'telegram_429'],
 ]){
  globalThis.fetch=async()=>({ok:status===200,status,json:async()=>body,headers:new Headers()});
  const result=await deliverNotification(job,config);
  assert.equal(result.ok,ok);assert.equal(result.errorCode,code);checks+=2;
 }
 // The existing ordinary-booking adapter contract is deliberately retained.
 globalThis.fetch=async()=>({ok:true,status:200,json:async()=>{throw Error('truncated');},headers:new Headers()});
 const legacy=await deliverNotification({...job,booking_id:'synthetic-booking',group_participant_id:undefined,subject_kind:'booking',kind:'booking_reminder'},config);
 assert.equal(legacy.errorCode,'telegram_200');checks++;
 // Defensive worker normalization for an older adapter's ambiguous codes.
 for(const code of ['telegram_200','telegram_204','telegram_299','telegram_NaN','telegram_Infinity','telegram_-1']){
  const calls=[];
  const result=await runGroupNotificationCandidate({enabled:true,testMode:false,channels:['telegram'],limit:1,
   rpc:async(name,parameters)=>{calls.push({name,parameters});if(name.startsWith('claim_'))return[job];if(name.startsWith('authorize_'))return true;return'failed';},
   deliver:async()=>({ok:false,errorCode:code,retryable:true})});
  const failure=calls.find(c=>c.name==='fail_group_notification_candidate');
  assert.equal(failure.parameters.p_error_code,'group_delivery_unknown');assert.equal(failure.parameters.p_retryable,false);
  assert.equal(result.retried,0);assert.equal(calls.some(c=>c.name==='ack_group_notification_candidate'),false);checks+=4;
 }
}finally{globalThis.fetch=savedFetch;}
console.log(`PASS ${checks} Telegram acknowledgment checks through actual adapter/worker; injected fetch only, no network`);
