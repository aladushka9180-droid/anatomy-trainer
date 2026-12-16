// Explicit opt-in integration hook. Importing it has no network or activation effect.
import type {NotificationJob,NotificationChannel,DeliveryResult} from './adapters.ts';
type Dependencies={
 enabled:boolean;testMode:boolean;channels:NotificationChannel[];limit:number;
 rpc:<T>(name:string,parameters:Record<string,unknown>)=>Promise<T>;
 deliver:(job:NotificationJob)=>Promise<DeliveryResult>;
};
export async function runGroupNotificationCandidate({enabled,testMode,channels,limit,rpc,deliver}:Dependencies){
 const result={enabled:false,claimed:0,sent:0,failed:0,retried:0};
 if(enabled!==true||testMode||!channels.length)return result;
 result.enabled=true;
 await rpc('enqueue_due_group_reminders_candidate',{p_limit:500});
 const jobs=await rpc<NotificationJob[]>('claim_group_notifications_candidate',{p_channels:channels,p_limit:Math.min(100,Math.max(1,limit))});
 if(!Array.isArray(jobs)||jobs.some(j=>j.kind!=='group_reminder'||j.subject_kind!=='group_participant'||j.booking_id!==null||typeof j.group_participant_id!=='string'||!channels.includes(j.channel)||!j.lock_token||!j.outbox_id||!j.organization_id))throw Error('invalid_group_claim_scope');
 result.claimed=jobs.length;
 for(const job of jobs){
  const lease={p_outbox:job.outbox_id,p_lock_token:job.lock_token};
  let response:DeliveryResult;
  try{
   const allowed=await rpc<boolean>('authorize_group_notification_candidate',lease);
   response=allowed===true?await deliver(job):{ok:false,errorCode:'group_notification_stale',retryable:false};
  }catch{response={ok:false,errorCode:'group_delivery_unknown',errorMessage:'Результат попытки неизвестен',retryable:false};}
  // Gateway adapters may resolve a transport failure as a retryable object.
  // Without a qualified idempotent provider this is as ambiguous as a throw.
  const code=response.errorCode||'';
  const telegramUnconfirmed=/^telegram_(?:[0-9]+|NaN|-?Infinity|-[0-9]+)$/i.test(code) && !/^telegram_4[0-9]{2}$/i.test(code);
  if(!response.ok && (telegramUnconfirmed || /(?:network_error|delivery_unknown|timeout|_(?:408|5[0-9]{2})$)/i.test(code))){
   response={ok:false,errorCode:'group_delivery_unknown',errorMessage:'Результат попытки неизвестен',retryable:false};
  }
  if(response.ok){
   try{await rpc('ack_group_notification_candidate',{...lease,p_provider_message_id:response.providerMessageId||null,p_delivery_state:response.deliveryState||'sent',p_delivered_at:response.deliveredAt||null,p_receipt_source:response.receiptSource||null});result.sent++;}
   catch{
    // ACK may have committed before its response was lost. Mark a remaining
    // lease ambiguous; an already-sent job rejects this fail without resending.
    try{await rpc('fail_group_notification_candidate',{...lease,p_error_code:'group_delivery_unknown',p_error:'Подтверждение отправки не получено',p_retryable:false,p_retry_after_seconds:null});}catch{}
    result.failed++;
   }
  }else{
   try{const state=await rpc<string>('fail_group_notification_candidate',{...lease,p_error_code:response.errorCode||'delivery_failed',p_error:response.errorMessage||'Ошибка доставки',p_retryable:response.retryable===true,p_retry_after_seconds:response.retryAfterSeconds||null});if(state==='pending')result.retried++;else result.failed++;}
   catch{result.failed++;}
  }
 }
 return result;
}
