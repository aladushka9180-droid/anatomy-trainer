/* Lazy adapter to provider.js. Loaded only when the booking form is opened. */
(function () {
 'use strict';
 const formCurrent=form=>form===$('#newBookingForm')&&!$('#bookingSheet').hidden;
 let mounted=null,uiWork=null,recoveryView=null;
 const current=(form,entry=mounted)=>Boolean(entry&&entry===mounted&&entry.form===form&&formCurrent(form)
  && (entry.scope===undefined||entry.scope.isCurrent()));
 const scopeCurrent=entry=>entry.scope===undefined||entry.scope.isScopeCurrent();
 function editorFor(form,entry=mounted) {
  if(!current(form,entry))return null;
  const editor=window.PrimeTimeRepeatSeries?.current(form);
  return entry.scope===undefined||editor?.options.scopeToken===entry?editor:null;
 }
 function releaseUi(work) {
  if(uiWork!==work)return false;
  uiWork=null;
  delete work.form.dataset.seriesSubmitting;
  work.controls.forEach(([node,disabled])=>{if(work.form.contains(node))node.disabled=disabled;});
  return true;
 }
 function context() {
  const scope=activeProviderBlockContext($('#newBookingLocation')?.value||'');
  const today=businessTodayIso(),limit=parseLocalIsoDate(today);limit.setDate(limit.getDate()+730);
  return {service:$('#newBookingService')?.value||'',date:$('#newBookingDate')?.value||'',time:newBookingTime,
   duration:newBookingDurationMinutes(),count:Number($('#newBookingOccurrences')?.value||1),interval:Number($('#newBookingInterval')?.value||1),
   organization:scope.organizationId||null,location:scope.locationId||null,source:newBookingRepeatVisit?.source_booking_id||null,
   buffer:bookingPolicy.booking_buffer_enabled?Number(bookingPolicy.booking_buffer_minutes||60):0,
   minDate:today,maxDate:`${limit.getFullYear()}-${String(limit.getMonth()+1).padStart(2,'0')}-${String(limit.getDate()).padStart(2,'0')}`};
 }
 function pending(){return readProviderBookingAttempt(currentUser?.id);}
 function sync(form) {
  if(!current(form))return;
  const editor=editorFor(form);editor?.sync();
  if(!current(form))return;
  const submit=$('#newBookingSubmit');
  if(Number($('#newBookingOccurrences')?.value||1)>1 && !editor?.ready()){submit.disabled=true;submit.title='Проверьте даты серии и перенесите занятые окна';}
  if(form.dataset.seriesSubmitting){submit.disabled=true;submit.textContent='Проверяем и создаём…';}
  const attempt=pending();
  const recovery=recoveryView?.entry===mounted?recoveryView.node:null;
  if(recovery)recovery.hidden=attempt?.surface!=='booking-series';
  if(attempt?.surface==='booking-series'){submit.disabled=true;submit.title='Сначала проверьте результат предыдущей серии';}
 }
 async function mount(form,draft,scope) {
  if(scope!==undefined&&(!scope||typeof scope.isCurrent!=='function'||typeof scope.isScopeCurrent!=='function'))throw new Error('series_scope_invalid');
  if(!formCurrent(form)||(scope!==undefined&&!scope.isCurrent()))return;
  const entry=mounted?.form===form&&mounted.scope===scope?mounted:Object.freeze({form,scope});
  if(entry!==mounted&&uiWork)releaseUi(uiWork);
  mounted=entry;
  let editor=null;
  const alive=()=>{
   const valid=current(form,entry);
   if(!valid&&editor&&window.PrimeTimeRepeatSeries?.current(form)===editor)editor.destroy();
   return valid;
  };
  await Promise.all(['repeat-series-plan.js','repeat-series-submit.js'].map(loadProviderFeatureScript));
  if(!alive())return;
  let style=document.querySelector('link[data-repeat-series-style]');
  if(!style){style=document.createElement('link');style.rel='stylesheet';style.dataset.repeatSeriesStyle='';style.href=`repeat-series-plan.css?v=${encodeURIComponent(providerAssetVersion)}`;document.head.append(style);}
  const inactiveContext={...context(),count:1,date:'',time:''};
  editor=window.PrimeTimeRepeatSeries.mount({form,scopeToken:scope===undefined?undefined:entry,
   getContext:()=>alive()?context():inactiveContext,
   getSlots:async(date,snapshot)=>{
    if(!alive())throw new Error('series_context_stale');
    const {data,error}=await db.rpc('get_provider_series_slots',{
     p_service:snapshot.service,p_date:date,p_duration:snapshot.duration,p_organization:snapshot.organization,
     p_location:snapshot.location,p_source_booking:snapshot.source});
    if(!alive())throw new Error('series_context_stale');
    if(error)throw error;
    return (data||[]).map(slot=>String(slot.booking_time).slice(0,5));},
   onChange:()=>{if(alive())updateNewBookingSubmitCaption();},
   onPlanChange:()=>{if(alive())saveNewBookingDraft();}});
  if(!alive())return;
  if(draft?.occurrences && !$('#newBookingOccurrences').disabled)$('#newBookingOccurrences').value=String(draft.occurrences);
  if(draft?.interval)$('#newBookingInterval').value=String(draft.interval);
  if(draft?.seriesPlan)editor.restore(draft.seriesPlan);
  if(!alive())return;
  if(recoveryView?.entry!==entry||!form.contains(recoveryView.node)){
   recoveryView?.node.remove();
   const box=document.createElement('div');box.id='seriesRecovery';box.className='series-summary';
   box.innerHTML='<p>Ответ по предыдущей серии не подтверждён. Проверим её создание с теми же данными.</p><button type="button">Проверить результат серии</button>';
   $('#newBookingSubmit').before(box);box.querySelector('button').addEventListener('click',()=>{if(current(form,entry))void create(form,true);});
   recoveryView={entry,node:box};
  }
  sync(form);
 }
 async function fingerprint(payload) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
  return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
 }
 async function create(form,recover=false) {
  const entry=mounted;
  if(!current(form,entry)||form.dataset.seriesSubmitting||providerBookingWritePromise)return;
  const editor=editorFor(form,entry);
  if(!requireBookingWrites())return;
  if(bookingDeferredMode()){showFormError('#newBookingError','Для серии нужно подключение к интернету.');return;}
  const userId=currentUser.id,generation=sessionGeneration;
  const session=()=>sessionIsCurrent(userId,generation)&&scopeCurrent(entry),isCurrent=()=>session()&&current(form,entry);
  const fail=message=>{if(isCurrent())showFormError('#newBookingError',message);};
  let payload;
  const attempt=pending();
  if(recover){
   if(attempt?.surface!=='booking-series'||!attempt.seriesPayload){fail('Не удалось восстановить план. Проверьте серию в расписании перед новой записью.');return;}
   payload=attempt.seriesPayload;
   const ctx=context();
   if(payload.p_organization!==ctx.organization||payload.p_location!==ctx.location){fail('Для проверки серии вернитесь в исходную организацию и локацию.');return;}
  }
  else {
   if(attempt){fail('Сначала восстановите результат предыдущей записи.');return;}
   if(newBookingMode!=='client'||newBookingHistoricalMode){fail('Серия доступна для будущих визитов клиента.');return;}
   const ctx=context();
   const name=$('#newBookingName').value.trim(),phone=$('#newBookingPhone').value.trim();
   if(name.length<2||name.length>80||normalizePhone(phone).length<10){fail('Проверьте имя и полный номер телефона.');return;}
   if(!editor||ctx.count<2||ctx.count>24||!ctx.time){fail('Выберите количество, дату и время серии.');return;}
   const repeat=newBookingRepeatVisit;
   payload={p_service:ctx.service,p_client_name:name,p_client_phone:phone,p_interval_weeks:ctx.interval,
    p_plan:editor.payload(),p_duration:ctx.duration,p_organization:ctx.organization,p_location:ctx.location,
    p_source_booking:repeat?.source_booking_id||null,p_source_signature:repeat?.source_signature||null,
    p_total_price_rub:repeat?Math.round(Number($('#repeatVisitTotalPrice')?.value)):null,
    p_comment:repeat?String($('#repeatVisitComment')?.value||'').trim():'',
    p_client_note:$('#newBookingNote').value.trim(),p_color:$('[name="newBookingColor"]:checked')?.value||BOOKING_COLOR_DEFAULT};
  }
  const controls=[...form.querySelectorAll('input,select,textarea,button')].map(node=>[node,node.disabled]);
  const work={entry,form,controls};uiWork=work;
  form.dataset.seriesSubmitting='true';controls.forEach(([node])=>node.disabled=true);sync(form);
  try {
   if(!recover){
    // Count select disabled above must not be interpreted as offline by preflight.
    const count=form.querySelector('#newBookingOccurrences');count.disabled=false;
    const checked=await editor.preflight();
    if(!isCurrent())return;
    count.disabled=true;
    if(!checked){fail('Есть занятые или непроверенные окна. Откройте план и перенесите их.');return;}
    if(JSON.stringify(editor.payload())!==JSON.stringify(payload.p_plan)){fail('План изменился во время проверки. Проверьте его ещё раз.');return;}
   }
   const run=window.PrimeTimeSeriesSubmit.submit({payload,rpc:(name,args)=>db.rpc(name,args),fingerprint,
    read:()=>readProviderBookingAttempt(userId),save:value=>saveProviderBookingAttempt(value,userId),
    clear:id=>clearProviderBookingAttempt(id,userId),createId:createOfflineBookingId,isCurrent:session});
   providerBookingWritePromise=run;
   let result;try{result=await run;}finally{if(providerBookingWritePromise===run)providerBookingWritePromise=null;}
   if(!isCurrent()) {
    if(result.ok&&session()){await refreshAfterWrite();if(session())notify(`Серия из ${result.data.created.length} визитов создана`);}
    return;
   }
   if(!result.ok){
    if(result.definite && /slot|buffer|resource|conflict/.test(result.error?.message||'')) {
     const count=form.querySelector('#newBookingOccurrences');count.disabled=false;
     await editor.preflight();
     if(!isCurrent())return;
     count.disabled=true;
    }
    if(result.definite){fail(result.missing?'Создание серии пока недоступно на сервере. Данные сохранены в форме.':/slot|buffer|resource|conflict/.test(result.error?.message||'')?'Одно из окон уже занято. Перенесите его в плане.':'Серия не создана. Проверьте выбранные данные.');}
    else fail(result.storageUnavailable?'Не удалось сохранить защиту от повтора. Создание не отправлено.':result.conflict?'Сначала восстановите предыдущую серию.':'Ответ не подтверждён. Нажмите «Проверить результат серии» — дубликаты не создадутся.');
    return;
   }
   selectScheduleDate(payload.p_plan[0].date);clearNewBookingDraft(userId);closeBookingSheet();
   const refreshed=await refreshAfterWrite();if(!session())return;
   if(refreshed!==false)focusCreatedBooking(result.data.created[0].booking_id);
   notify(refreshed===false?'Серия создана. Обновление расписания пока не подтверждено.':`Серия из ${result.data.created.length} визитов создана`);
  } catch {fail('Не удалось завершить проверку. План сохранён; проверьте результат перед новой попыткой.');}
  finally {
   if(isCurrent()&&releaseUi(work))updateNewBookingSubmitCaption();
  }
 }
 window.PrimeTimeSeriesProvider=Object.freeze({mount,sync,create,context});
})();
