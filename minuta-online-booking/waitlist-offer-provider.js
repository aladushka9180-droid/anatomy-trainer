(async function () {
  'use strict';
  const api=window.MinutaWaitlistOffers, $=id=>document.getElementById(id);
  const request=new URLSearchParams(location.hash.slice(1)).get('request');
  let controller,loaded=null,loading=false,creating=false,disposed=false,actor='';
  const error=text=>{ $('employeeError').textContent=text; $('employeeError').hidden=!text; };
  const controls=()=>{ $('employeeCreateOffer').disabled=disposed||loading||creating||!loaded; $('employeeReload').disabled=disposed||loading||creating; $('employeeSlot').disabled=disposed||loading||creating; $('employeeDeadline').disabled=disposed||loading||creating; };
  function reset(text){
    disposed=true;loaded=null;controller=null;
    $('employeeContent').hidden=true;
    for(const id of ['employeeContext','employeeOfferState','employeeOfferDetails','employeeOfferReason','employeeCopyResult','employeeSlot'])$(id).replaceChildren();
    $('employeeOfferLink').value='';$('employeeDeadline').value='';
    controls();error(text);
  }
  let auth;
  try{auth=window.MinutaBookingBackground.page(window.MINUTA_CONFIG.supabaseUrl);}
  catch{return reset('Не удалось проверить вход. Обновите страницу.');}
  const db=window.supabase.createClient(window.MINUTA_CONFIG.supabaseUrl,window.MINUTA_CONFIG.supabaseKey,{auth:auth||{}});
  db.auth.onAuthStateChange?.((event,session)=>{
    const next=session?.user?.id;
    if(event==='SIGNED_OUT'||(actor&&actor!==next))reset('Сессия изменилась. Откройте заявку повторно.');
    else if(next)actor=next;
  });
  function renderOffer(offer,token) {
    $('employeeCopyResult').textContent='';
    $('employeeOfferLink').value='';
    $('employeeLastOffer').hidden=!offer;
    if(!offer) return;
    $('employeeOfferState').textContent=api.labels[offer.state]||'Не удалось проверить предложение';
    $('employeeOfferDetails').textContent=`${offer.bookingDate} · ${offer.bookingTime.slice(0,5)} · ${offer.priceRub} ₽ · ${offer.durationMinutes} мин. ${offer.state === 'accepted' ? '' : 'Срок ответа до ' + api.dateText(offer.expiresAt) + ' (Самара).'}`;
    $('employeeOfferReason').textContent=api.reasons[offer.reason]||'';
    $('employeeOfferLink').value=api.offerLink(location.href,offer.offerId,token);
  }
  async function load() {
    if(disposed||loading||creating) return;
    loading=true; loaded=null; controls(); error('');
    try {
      const {data,error:authError}=await db.auth.getUser();
      if(disposed)return;
      if(actor && data?.user && actor!==data.user.id)return reset('Сессия изменилась. Откройте заявку повторно.');
      actor=data?.user?.id;
      if(authError||!data?.user) throw new Error('auth_required');
      controller ||= api.employee({db,request,newUUID:()=>crypto.randomUUID()});
      const value=await controller.read();
      if(disposed)return;
      if(value.requestId!==request || !Array.isArray(value.slots)) throw new Error('response_invalid');
      loaded=value;
      const period = {any:'Любое время',morning:'Утро 10:00–12:00',day:'День 12:00–17:00',evening:'Вечер 17:00–20:00'}[value.timePeriod];
      const day = value.desiredDate && new Date(value.desiredDate+'T12:00:00').toLocaleDateString('ru-RU');
      const closed = !['waiting','contacted'].includes(value.requestStatus);
      const hint = closed ? 'Заявка закрыта.' : !value.slots.length && value.offer?.state !== 'offered'
        ? 'Сейчас нет подходящего времени для предложения. Обновите заявку позже.' : '';
      $('employeeContext').textContent=[value.clientName,value.serviceName,value.locationName,value.performerName,day,period,hint].filter(Boolean).join(' · ');
      $('employeeContent').hidden=false;
      renderOffer(value.offer,value.clientToken);
      const allowed=['waiting','contacted'].includes(value.requestStatus)&&value.offer?.state!=='offered'&&value.slots.length;
      $('employeeOfferForm').hidden=!allowed;
      $('employeeSlot').replaceChildren(...value.slots.map(slot=>{const option=document.createElement('option');option.value=JSON.stringify(slot);option.textContent=`${slot.date} · ${slot.time.slice(0,5)}`;return option;}));
      $('employeeDeadline').min=api.samaraInput(value.serverNow);
      updateMax();
    } catch (reason) {
      if(disposed)return;
      loaded=null;
      $('employeeContext').textContent='';
      $('employeeContent').hidden=true;
      error(['PGRST202','42883'].includes(reason?.code) ? 'Предложения времени сейчас недоступны. Вернитесь в кабинет и согласуйте время с клиентом вручную.' : 'Не удалось открыть заявку. Проверьте вход в кабинет и доступ к этой организации, затем обновите.');
    }
    finally {loading=false;controls();}
  }
  function updateMax(){ const raw=$('employeeSlot').value;if(!raw)return;const slot=JSON.parse(raw);$('employeeDeadline').max=api.samaraInput(`${slot.date}T${slot.time}+04:00`); }
  $('employeeSlot').addEventListener('change',updateMax);
  $('employeeOfferForm').addEventListener('submit',async event=>{
    event.preventDefault(); if(creating||loading||!loaded)return;
    creating=true;controls();error('');
    try {
      const slot=JSON.parse($('employeeSlot').value),expires=api.samaraInputToISO($('employeeDeadline').value);
      if(Date.parse(expires)<=Date.parse(loaded.serverNow)||Date.parse(expires)>=Date.parse(`${slot.date}T${slot.time}+04:00`)) throw new Error('invalid_deadline');
      const offer=await controller.create({date:slot.date,time:slot.time,expires});
      if(disposed)return;
      renderOffer(offer,offer.clientToken);$('employeeOfferForm').hidden=true;
    } catch {if(disposed)return;error('Предложение не подтверждено. Проверьте срок и обновите заявку; повтор с тем же временем и сроком сохранит номер предложения.');}
    finally {creating=false;controls();}
  });
  $('employeeCopyLink').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('employeeOfferLink').value);$('employeeCopyResult').textContent='Ссылка скопирована. Передайте её клиенту согласованным способом.';}catch{$('employeeOfferLink').select();$('employeeCopyResult').textContent='Выделите и скопируйте ссылку.';}});
  $('employeeReload').addEventListener('click',load);
  await load();
})();
