/* Atomic-series transport. An uncertain request is retained until an exact reply. */
(function () {
 'use strict';
 let inFlight=null;
 const uuid=value=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(value||''));
 function validReply(data,requestId,payload) {
  return data?.request_id===requestId && uuid(data.series_id) && Array.isArray(data.created)
   && data.created.length===payload.p_plan.length
   && new Set(data.created.map(v=>v.booking_id)).size===data.created.length
   && data.created.every((entry,index)=>uuid(entry.booking_id) && /^MIN-[0-9A-F]{8,12}$/.test(entry.booking_code||'')
    && entry.occurrence===index+1 && entry.date===payload.p_plan[index].date && entry.time===payload.p_plan[index].time
    && entry.duration_minutes===payload.p_duration);
 }
 async function submit(options) {
  if(inFlight)return {ok:false,busy:true};
  const run=(async()=>{
   const payload=JSON.parse(JSON.stringify(options.payload));
   const fingerprint=await options.fingerprint(payload);
   if(!options.isCurrent())return {ok:false,stale:true};
   const previous=options.read();
   if(previous && (previous.surface!=='booking-series'||previous.fingerprint!==fingerprint))return {ok:false,conflict:true};
   const attempt=previous||{surface:'booking-series',fingerprint,requestId:options.createId(),savedAt:Date.now(),seriesPayload:payload};
   if(!options.save(attempt))return {ok:false,storageUnavailable:true};
   let reply;
   try {reply=await options.rpc('create_provider_series_plan',{...payload,p_request_id:attempt.requestId});}
   catch(error){reply={error};}
   if(!options.isCurrent())return {ok:false,stale:true};
   const error=reply?.error;
   if(error) {
    const missing=['PGRST202','42883'].includes(error.code);
    const definite=error.message!=='series_request_conflict'
      && (/^(22|23|42)/.test(error.code||'')||error.code==='P0001'||missing);
    // A removed endpoint after an uncertain call cannot prove it never committed.
    if(definite && !(previous&&missing)) {
     if(!options.clear(attempt.requestId))return {ok:false,uncertain:true,error};
     return {ok:false,definite:true,missing,error};
    }
    return {ok:false,uncertain:true,error};
   }
   if(!validReply(reply?.data,attempt.requestId,payload))return {ok:false,uncertain:true};
   // Failure to clear is safe: the retained identity can only recover this series.
   const cleared=options.clear(attempt.requestId);
   return {ok:true,data:reply.data,receiptRetained:!cleared};
  })();
  inFlight=run;
  try{return await run;}finally{if(inFlight===run)inFlight=null;}
 }
 window.PrimeTimeSeriesSubmit=Object.freeze({submit,validReply});
})();
