// Only authenticated booking creation. Client notices, colors and notes remain page work.
(function(global){
  'use strict';
  const unavailable=()=>{throw Error('retry background booking');};
  const day=86400000;
  const fresh=time=>Number.isFinite(time)&&time<=Date.now()+300000&&Date.now()-time<7*day;
  const pending=item=>item.status==='pending' && !item.step && !item.attempts && !item.serverBookingId && !item.notificationDispatchStarted;
  const unresolved=item=>item.status==='server_check_pending' && item.backgroundState==='sent';
  const conflicts=['booking_buffer_conflict','slot_unavailable','service_unavailable','invalid_client_data','no_slot_in_range','booking_deleted','service_terms_changed'];
  async function check(result){
    const {data,error,status}=await result;
    if(error && (!status || status===429 || status>=500))unavailable();
    return error?null:data;
  }
  async function run({db,store,storage,locks,openPage}){
    if(await openPage())return;
    const user=(await check(db.auth.getUser()))?.user?.id;
    const epoch=storage.epoch();
    if(!user || !epoch)return;
    const key='minuta-offline-bookings-v1:'+user;
    await locks.request(key,async()=>{
      if(await openPage())return;
      const rows=(await store.get(key))?.data;
      if(!Array.isArray(rows))return;
      for(const row of rows){
        const scope=row.background;
        if(!scope?.org || !scope.role || row.userId!==user || !row.id || !fresh(row.createdAt) ||
           scope.epoch!==epoch || (!pending(row)&&!unresolved(row)))continue;
        const valid=async()=>{
          if(await openPage() || !await storage.current(user,epoch))return false;
          const copy=(await store.get('provider:'+user+':workspace-read-v2'))?.data;
          return copy?.user===user && copy.org===scope.org && copy.role===scope.role &&
            copy.manage===scope.manage && fresh(copy.time);
        };
        if(!await valid())continue;
        if(await check(db.rpc('has_minuta_provider_access'))!==true)return;
        const workspace=await check(db.rpc('get_minuta_workspace'));
        const org=(workspace?.workspace||workspace)?.organizations?.find(o=>o.id===scope.org);
        if(!org || org.current_role!==scope.role ||
          (org.can_manage===true && ['owner','admin'].includes(org.current_role))!==scope.manage)continue;
        let item=row;
        const commit=async changes=>{
          const next={...item,...changes};
          if(!await store.changeQueue(key,[item],[next]))return false;
          item=next;
          return true;
        };
        const reconcile=async expected=>{
          const booking=await check(db.from('bookings').select('id,request_id,performer_id,organization_id,service_id,booking_date,booking_time,status')
            .eq('request_id',item.id).eq('performer_id',user).eq('organization_id',scope.org).maybeSingle());
          const time=String(booking?.booking_time||'').slice(0,5);
          if(!booking?.id || (expected && booking.id!==expected) || booking.request_id!==item.id ||
            booking.performer_id!==user || booking.organization_id!==scope.org || booking.status==='cancelled' ||
            booking.service_id!==item.serviceId || booking.booking_date!==item.date ||
            time<item.time || time>(item.latestTime||item.time) || !await storage.current(user,epoch))return;
          await commit({backgroundState:'created',serverBookingId:booking.id,step:'данные записи'});
        };
        if(unresolved(item)){await reconcile();continue;}
        const service=await check(db.from('services').select('id,performer_id,organization_id,active,duration_minutes,price_rub')
          .eq('id',item.serviceId).eq('performer_id',user).eq('organization_id',scope.org).maybeSingle());
        if(!service || !service.active || service.id!==item.serviceId || service.performer_id!==user ||
          service.organization_id!==scope.org || service.duration_minutes!==scope.duration ||
          service.price_rub!==scope.price || (service.duration_minutes===1 && item.durationMinutes>1))continue;
        const zone=org.locations?.find(l=>l.is_primary)?.timezone||scope.zone;
        const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        if(!/^\d{4}-\d{2}-\d{2}$/.test(item.date) || item.date<parts || !await valid())continue;
        const params={p_request_id:item.id,p_service:item.serviceId,p_date:item.date,p_client_name:item.clientName,p_client_phone:item.clientPhone};
        // Compare and swap before network I/O. A lost response can only trigger a lookup.
        if(!await commit({status:'server_check_pending',backgroundState:'sent',step:'создание записи',attempts:1,lastAttemptAt:Date.now()}))continue;
        if(!await valid()){
          await store.changeQueue(key,[item],[row]);continue;
        }
        let reply;
        try{
          reply=await (item.latestTime
            ?db.rpc('book_flexible_appointment_v180',{...params,p_earliest:item.time+':00',p_latest:item.latestTime+':00',p_kind:'provider'})
            :db.rpc('provider_book_appointment',{...params,p_time:item.time+':00'}));
        }catch{unavailable();}
        if(!await storage.current(user,epoch))return;
        const {data,error}=reply;
        const reason=error?.message||data?.result_code;
        if(conflicts.includes(reason)){
          await commit({status:'conflict',backgroundState:null,step:'',reason});
          continue;
        }
        if(error && (!reply.status||reply.status>=500))unavailable();
        if(!error && data?.request_id===item.id && data.booking_id && (!item.latestTime||data.result_code==='ok')){
          await reconcile(data.booking_id);
        }
      }
    });
  }
  global.MinutaBookingWorker={run};
})(globalThis);
