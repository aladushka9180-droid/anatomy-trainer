(function(){
  'use strict';
  if(typeof document!=='undefined'&&document.head?.append&&!document.getElementById('minutaFourToolStyles')){
    const sheet=document.createElement('link'),source=new URL(document.currentScript?.src||'four-provider-tools.js',document.baseURI);sheet.id='minutaFourToolStyles';sheet.rel='stylesheet';source.pathname=source.pathname.replace(/[^/]+$/,'four-provider-tools.css');sheet.href=source.href;document.head.append(sheet);
  }
  function create(options){
    const {db,$,getScope,requireWrites,normalizePhone,getClients,loadScript,saveDraft,requestConfirmation}=options;
    let active='',epoch=0,bookingRevision=0,visitRevision=0,guest=null,guestForm=null,manager=null,journal=null,report=null,assignment=null,visit=null,clientHolder=null;
    const scopeKey=()=>{const s=getScope();return s?.organizationId&&s?.userId?JSON.stringify([s.organizationId,s.userId,s.generation,s.role]):'';};
    const frames=async()=>{await loadScript('journal-app-frames.js');await loadScript('journal-apps-ui.js');};
    const holder=(id,parent)=>{let el=document.getElementById(id);if(!el){el=document.createElement('div');el.id=id;parent.append(el);}return el;};
    function reset(){epoch++;active='';if(guestForm?.isConnected&&guest?.snapshot())guestForm.dataset.guestContextInvalid='true';guest?.destroy();guest=null;guestForm=null;manager?.destroy();manager=null;journal?.destroy();journal=null;report?.destroy();report=null;assignment?.destroy();assignment=null;visit?.destroy();visit=null;clientHolder?.remove();clientHolder=null;}
    function context(){const next=scopeKey();if(active!==next){reset();active=next;}return next;}
    function valid(key,version){return active===key&&scopeKey()===key&&epoch===version;}
    async function organization(){
      const key=context(),version=epoch;if(!key)return;
      await frames();if(!valid(key,version))return;
      if(!journal&&$('#providerBookings'))journal=window.MinutaJournalAppsUI.createSlot({db,container:$('#providerBookings').parentElement,getScope,slot:'journal'});
      journal?.setContext();
      const disclosure=$('#providerIntegrationsDisclosure');
      if(!manager&&disclosure&&['owner','admin'].includes(getScope().role)){
        const container=holder('journalAppsManager',disclosure.parentElement);
        manager=window.MinutaJournalAppsUI.createManager({db,container,getScope,requireWrites,requestConfirmation});
      }
      manager?.setContext();
      let developer=false;try{await loadScript('journal-app-developer-ui.js');developer=Boolean(window.MinutaJournalAppsDeveloperUI);}catch{}
      if(!valid(key,version)||!developer)return;
      const journalHost=$('#providerBookings')?.parentElement;
      if(!report&&journalHost)report=window.MinutaJournalAppsDeveloperUI.createReport({db,container:holder('journalAppsDeveloperReport',journalHost),getScope});
      report?.setContext();
      if(!assignment&&disclosure&&['owner','admin'].includes(getScope().role)){
        const container=holder('journalAppsDeveloperManager',disclosure.parentElement);
        assignment=window.MinutaJournalAppsDeveloperUI.createAssignments({db,container,getScope,requireWrites,requestConfirmation});
      }
      assignment?.setContext();
    }
    async function booking(form,draft){
      const key=context(),version=epoch;if(!key||!form?.isConnected)return;
      const currentBooking=++bookingRevision;
      guest?.destroy();guest=null;guestForm=form;
      await loadScript('client-guests.js');if(!valid(key,version)||currentBooking!==bookingRevision||guestForm!==form||!form.isConnected)return;
      const container=document.createElement('div');container.id='newBookingGuest';
      const fields=form.querySelector('#newBookingClientFields');if(!fields)return;fields.after(container);
      let restoring=Boolean(draft);
      guest=window.MinutaClientGuests.createController({db,container,getScope,normalizePhone,onChange(){form.dataset.guestExpected=guest.snapshot()?'true':'';saveDraft();}});
      const sync=()=>{if(guestForm!==form||!valid(key,version))return;const phone=form.querySelector('#newBookingPhone')?.value||'';guest.setContact(phone,getClients().some(c=>c.phone===normalizePhone(phone)));if(!restoring)form.dataset.guestExpected=guest.snapshot()?'true':'';};
      form.addEventListener('input',sync);form.addEventListener('change',sync);sync();await guest.restore(draft);restoring=false;if(valid(key,version)&&currentBooking===bookingRevision){if(draft&&!guest.snapshot())form.dataset.guestContextInvalid='true';saveDraft();}
    }
    async function client(phone){
      const key=context(),version=epoch;if(!key||!$('#clientProfileContent'))return;
      clientHolder?.remove();clientHolder=holder('clientGuestHistories',$('#clientProfileContent'));
      const container=clientHolder;container.replaceChildren();
      const panel=document.createElement('details'),title=document.createElement('summary'),status=document.createElement('p'),list=document.createElement('div');
      title.textContent='Гости этого клиента';status.setAttribute('role','status');panel.append(title,status,list);container.append(panel);
      let loading=false,loaded=false;
      panel.addEventListener('toggle',async()=>{
        if(!panel.open||loading||loaded)return;loading=true;status.textContent='Загружаем истории гостей…';
        try{
          await loadScript('client-guests.js');if(!valid(key,version)||container!==clientHolder||!container.isConnected)return;
          const r=await db.rpc('get_minuta_client_guests_v207',{p_organization:getScope().organizationId,p_phone:normalizePhone(phone)});
          if(!valid(key,version)||container!==clientHolder||!container.isConnected)return;
          if(r.error||r.data?.organization_id!==getScope().organizationId)throw Error('guest_read_failed');
          window.MinutaClientGuests.history(list,r.data.guests);loaded=true;status.textContent=r.data.guests?.length?'':'Гостей пока нет.';
        }catch{if(valid(key,version)&&container===clientHolder)status.textContent='Истории не загрузились. Закройте и снова откройте список, чтобы повторить.';}
        finally{loading=false;}
      });
    }
    async function bookingView(booking){
      const key=context(),version=epoch;visit?.destroy();visit=null;
      const currentVisit=++visitRevision;
      const sheet=$('#bookingSheet'),body=$('#bookingSheetContent');if(!key||!body||sheet.hidden||booking.organization_id!==getScope().organizationId)return;
      await frames();if(!valid(key,version)||currentVisit!==visitRevision||sheet.hidden||sheet.dataset.bookingId!==String(booking.id))return;
      visit=window.MinutaJournalAppsUI.createSlot({db,container:body,getScope,slot:'booking'});visit.setContext();
      const recipient=document.createElement('p');recipient.setAttribute('role','status');recipient.textContent='Проверяем получателя визита…';body.prepend(recipient);
      try{
        const r=await db.rpc('get_minuta_booking_guest_v207',{p_organization:getScope().organizationId,p_booking:booking.id});
        if(!valid(key,version)||currentVisit!==visitRevision||!recipient.isConnected||sheet.hidden||sheet.dataset.bookingId!==String(booking.id))return;
        if(r.error||r.data?.booking_id!==booking.id||r.data?.organization_id!==getScope().organizationId)throw Error('guest_read_failed');
        if(r.data.guest)recipient.textContent=`Гость: ${r.data.guest.name}. Контактный клиент: ${booking.client_name}.`;else recipient.remove();
      }catch{if(valid(key,version)&&recipient.isConnected)recipient.textContent='Не удалось проверить получателя. Откройте запись ещё раз.';}
    }
    return Object.freeze({organization,booking,client,bookingView,reset,
      selection(phone){const form=$('#newBookingForm');if(form?.dataset.guestContextInvalid==='true'||form?.dataset.guestExpected==='true'&&(!guest||!guest.snapshot()))throw Error('guest_context_unavailable');return guestForm?.isConnected?guest?.selection(phone)||null:null;},
      snapshot(){return guestForm?.isConnected&&active===scopeKey()?guest?.snapshot()||null:null;},
      close(){bookingRevision++;visitRevision++;guest?.destroy();guest=null;guestForm=null;visit?.destroy();visit=null;}
    });
  }
  window.MinutaFourProviderTools=Object.freeze({create});
})();
