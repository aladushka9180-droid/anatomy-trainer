// The same views render verified data and bounded read copies. No cached role is installed as live authority.
(function(global){
  'use strict';
  // First visit: deferred scripts may have finished before the worker claimed this page.
  // Only replay actual same-origin script requests missed by the runtime cache.
  async function cacheLoadedModules(){
    if(!navigator.serviceWorker?.controller || !navigator.onLine || !global.caches)return;
    for(const script of document.querySelectorAll('script[defer][src]')){
      const url=new URL(script.src);
      if(url.origin!==location.origin || !/^\?v=\d+$/.test(url.search) ||
        !['provider-test-contour.js','integration-management.js','provider-feedback.js','primetime-handoff.js']
          .some(name=>url.href===new URL(name+url.search,location.href).href))continue;
      try {
        if(!await caches.match(url.href))await fetch(url.href,{mode:'same-origin',redirect:'error'});
      }catch{/* The next connected visit retries missing scripts through the worker. */}
    }
  }
  if(navigator.serviceWorker?.controller)void cacheLoadedModules();
  else navigator.serviceWorker?.addEventListener('controllerchange',cacheLoadedModules,{once:true});
  const local=()=>global.offlineWorkspace;
  let directoryAction,clientDialog,messageCopy,previous,copyScope;
  function sources(db,s,rpc,today,pick) {
    const select=(rows,fields,limit=200)=>Array.isArray(rows)?rows.slice(0,limit).map(row=>pick(row,fields)):null;
    return {
      organization:async()=>{
        const start=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Samara',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        const end=new Date(Date.parse(start+'T12:00:00Z')+13*86400000).toISOString().slice(0,10);
        const data=await rpc('get_minuta_shift_workspace',{p_organization:s.org,p_start:start,p_end:end});
        if (data?.organization_id!==s.org || !['shifts','absences','services'].every(k=>Array.isArray(data[k]) && data[k].length<=400))return null;
        return [{start,organization_id:s.org,current_role:data.current_role,can_manage_team:data.can_manage_team,
          shifts:select(data.shifts,'active shift_date location_id performer_id start_time end_time',400),
          absences:select(data.absences,'active performer_id starts_on ends_on',400),
          services:select(data.services,'active name performer_id duration_minutes',400)}];
      },
      portfolio:async()=>{
        const {data,error}=await db.from('portfolio_items').select('id,procedure_name,description,body_area,session_count,published')
          .eq('performer_id',s.user).order('sort_order').order('created_at').limit(100);
        return error?null:select(data,'id procedure_name description body_area session_count published');
      },
      waitlist:async()=>{
        const result=await Promise.all(['booking_waitlist_requests','organization_waitlist_requests'].map((name,i)=>
          db.from(name).select('id,desired_date,client_name,client_phone,time_period,status,services(name)'+(i?',organization_id,locations(name),performer_profiles(display_name)':''))
            .eq(i?'organization_id':'performer_id',i?s.org:s.user).in('status',['waiting','contacted']).order('desired_date').limit(200)));
        return result.some(r=>r.error || !Array.isArray(r.data))?null:result.flatMap(r=>r.data).sort((a,b)=>a.desired_date.localeCompare(b.desired_date));
      },
      messages:async()=>{
        const data=await rpc('list_minuta_provider_conversations_v162',{p_organization:s.org,p_limit:50,p_before_activity:null,p_before_id:null,p_query:''});
        if(!data)return null;
        const result=global.MinutaProviderMessages?.normalizeConversationEnvelope(data);
        return result?.items.map(row=>({...pick(row,'id kind title subtitle preview updated_at unread_count archived'),can_send:false}));
      },
      'feedback-inbox':async()=>{
        const data=await rpc('get_minuta_feedback_inbox_v146');
        return select(data?.items,'id request_number kind status created_at message expected_result has_screenshot');
      }
    };
  }
  function summary(){
    const panel=$('#analyticsView');
    panel?.querySelector('[data-local-finance]')?.remove();
    if(!panel || !local()?.offline() || reportDataSource==='demo' || panel.dataset.reportLoadState==='ready')return;
    const rows=local().panelData('analytics');
    if(!rows?.length)return;
    const section=document.createElement('section');
    section.dataset.localFinance='';
    section.className='finance-center';
    const period=document.createElement('small');
    period.textContent=rows[0][0];
    const hero=document.createElement('div');
    hero.className='finance-center__hero';
    for(const [label,value] of rows.slice(1)){
      const metric=document.createElement('div');
      metric.className='finance-center__metric';
      const title=document.createElement('span'),amount=document.createElement('strong');
      title.className='finance-center__metric-name';
      title.textContent=label;amount.textContent=value;
      metric.append(title,amount);hero.append(metric);
    }
    section.append(period,hero);
    panel.querySelector('.report-view-tabs')?.after(section);
  }
  function clearSections(){
    document.querySelector('[data-local-finance]')?.remove();
    document.querySelectorAll('[data-local-section]').forEach(panel=>{
      panel.querySelector('[data-local-note]')?.remove();
      delete panel.dataset.localSection;
      if(!panel.dataset.lazyOrganizationFeature && !organizationController.getActiveOrganization())panel.hidden=true;
    });
  }
  function showSections(s,data){
    for(const key of ['payroll',...(['owner','admin'].includes(s.role)?['commerce']:[])]){
      const panel=document.getElementById(key+'Panel');
      if(!panel?.hidden || panel.dataset.lazyOrganizationFeature || organizationController.getActiveOrganization())continue;
      panel.dataset.localSection='true';
      const note=document.createElement('p');
      note.dataset.localNote='';
      note.className='organization-invite-help';
      const rows=key==='payroll' && data('analytics');
      note.textContent=(rows?rows.map(row=>row.join(' · ')).join(' · ')+'. ':'')+
        (key==='payroll'?'Для расчёта зарплат':'Для загрузки продаж')+' нужен интернет.';
      panel.append(note);panel.hidden=false;
    }
    refreshSectionNavigation();
  }
  let messageShell;
  function clearMessages(){
    messageCopy?.destroy();
    messageCopy=null;
    // A late reset must not erase the next account's freshly mounted shell.
    if(messageShell?.parentElement===$('#providerMessagesRoot'))messageShell.remove();
    messageShell=null;
  }
  function reset() {
    clearSections();
    if(directoryAction)directoryAction.hidden=true;
    clientDialog?.remove();clientDialog=null;
    clearMessages();
    previous=null;copyScope=null;
    document.getElementById('syncState')?.removeAttribute('data-queued');
  }
  function show(view,s,data,editable){
    if(directoryAction)directoryAction.hidden=!(editable && s?.manage);
    const wasLocal=previous;
    previous=local()?.offline();
    if (!previous) {
      if(wasLocal){
        clearSections();
        clearMessages();
        if (view==='messages')void loadProviderMessagesCenter();
        if (view==='notifications')void loadImportantNotificationEvents({force:true});
        if (view==='feedback-inbox')void feedbackInboxController.load({force:true});
        if (view==='waitlist')void loadWaitlist();
        if (view==='portfolio')void synchronizePortfolio({force:true});
      }
      return;
    }
    if(!s){clearSections();clearMessages();}
    if(view==='analytics')summary();
    if(view==='organization'){
      if(!s){
        $('#organizationLoading').hidden=true;
        $('#organizationWorkspace').hidden=true;
        $('#organizationRoleBadge').textContent='Нет сети';
        $('#organizationUnavailable').hidden=false;
        $('#organizationUnavailable strong').textContent='Нет актуальной копии';
        $('#organizationUnavailableText').textContent='Подключитесь к сети для обновления организации.';
        return;
      }
      const org={id:s.org,name:s.name,public_slug:s.slug,current_role:s.role,can_manage:s.manage,
        public_booking_enabled:s.bookable,members:s.members,locations:s.locations};
      organizationController.showCopy(org);
      showSections(s,data);
      if(copyScope!==s){copyScope=s;organizationFlowController?.setOrganization(org);}
      else void organizationFlowController?.load();
    }
    if(view==='portfolio') {
      const items=data(view);
      if(items || !portfolioItems.length){
        portfolioItems=(items||[]).map(item=>({...item,photos:[]}));
        portfolioRemoteAvailable=!!items;renderPortfolio();
      }
    }
    if(view==='waitlist'){
      const items=data(view);
      waitlistRequests=items||[];waitlistRemoteAvailable=!!items;waitlistLoaded=true;
      renderWaitlist();
    }
    if(view==='feedback-inbox'){
      if(feedbackInboxController.showCopy)feedbackInboxController.showCopy(data(view));
      else notify('Обращения не загружены на устройство. Подключитесь к сети.');
    }
    if(view==='messages' && (!global.MinutaProviderMessages || !global.MinutaMessagesCore)){
      $('#providerMessagesRoot').textContent='Сообщения не загружены на устройство. Подключитесь к сети.';
      return;
    }
    if(view==='messages' && !providerMessagesController && !messageCopy && global.MinutaProviderMessages) {
      const root=$('#providerMessagesRoot');
      messageCopy=global.MinutaProviderMessages.createMessageCenter({root,bridge:{},actorKind:'provider',
        scope:'offline:'+currentUser.id+':'+s?.org,isCurrent:()=>!!local()?.offline(),storage:{getItem:()=>null,setItem(){},removeItem(){}}});
      messageShell=root.firstElementChild;
      messageCopy.showCopy(data(view));
    }
  }
  function service(){
    if(!local()?.editable())return;
    const form=$('#serviceEditForm');
    for(const control of form.elements) {
      if(!control.matches('#editServiceName,#editServicePrice,[type=submit],[data-close-booking-sheet]'))control.disabled=true;
    }
    form.dataset.localEdit='true';
  }
  function clientButton(){
    if(directoryAction)return directoryAction;
    const button=document.createElement('button');
    button.type='button';button.hidden=true;button.className='secondary-button';button.textContent='Добавить клиента';
    button.addEventListener('click',()=>{
      if(!local()?.editable())return;
      clientDialog?.remove();
      const dialog=clientDialog=$('#clientIdentityDialog').cloneNode(true);
      for(const node of [dialog,...dialog.querySelectorAll('[id]')])node.id=node.id.replace('clientIdentity','offlineContact');
      dialog.setAttribute('aria-labelledby','offlineContactTitle');
      dialog.querySelector('h3').textContent='Добавить клиента';
      dialog.querySelector('.client-identity-note').textContent='После подключения проверим номер и добавим клиента.';
      dialog.querySelectorAll('input').forEach(input=>{input.disabled=false;input.value='';});
      dialog.querySelectorAll('button').forEach(button=>button.disabled=false);
      dialog.querySelectorAll('[data-close-client-dialog]').forEach(button=>{button.removeAttribute('data-close-client-dialog');button.onclick=()=>dialog.close();});
      dialog.querySelector('.form-error').hidden=true;
      document.body.append(dialog);
      dialog.showModal();
    });
    return directoryAction=button;
  }
  async function schedule(){
    const button=$('#saveSchedule');
    if(button.disabled || button.dataset.operationDisabled==='true')return;
    const before=comparableSchedule(scheduleRows);
    const edits=comparableSchedule(scheduleRowsFromForm()).flatMap(day=>{
      const old=before.find(r=>r.weekday===day.weekday);
      return JSON.stringify(day)===JSON.stringify(old)?[]:[{ref:day.weekday,fields:{start:day.start_time,end:day.end_time,
        enabled:day.enabled?'on':'',break_start:day.break_start||null,break_end:day.break_end||null,slot_interval_minutes:day.slot_interval_minutes}}];
    });
    if(!edits.length)return setScheduleDirty(false);
    const gen=sessionGeneration;
    button.dataset.operationDisabled='true';
    const ok=await local().enqueue('schedule',edits);
    delete button.dataset.operationDisabled;
    if(gen!==sessionGeneration)return;
    if(ok){setScheduleDirty(false);notify('Часы сохранены на устройстве');}
    else showFormError('#scheduleError','Проверьте часы, перерыв и очередь изменений в журнале связи.');
    updateScheduleSaveState();
  }
  document.addEventListener('submit',async e=>{
    const form=e.target;
    const type=({serviceEditForm:'service',bookingEditForm:'booking',offlineContactForm:'client'})[form.id];
    if(!type || (!local()?.offline() && type!=='client' && !form.dataset.localEdit))return;
    e.preventDefault();e.stopImmediatePropagation();
    const gen=sessionGeneration;
    const fields=type==='booking'?{date:$('#editBookingDate').value,time:bookingEditTime}:
      type==='client'?{name:$('#offlineContactName').value,phone:$('#offlineContactPhone').value}:
      {name:$('#editServiceName').value,price:$('#editServicePrice').value};
    const ref=type==='booking'?form.dataset.bookingId:form.dataset.serviceId;
    const ok=await local().enqueue(type,[{ref,fields}]);
    if(gen!==sessionGeneration || !form.isConnected)return;
    if(!ok)return notify('Проверьте данные и очередь изменений в журнале связи.');
    if(type==='client')clientDialog?.close();else closeBookingSheet();
    notify('Сохранено на устройстве. Отправим при подключении.');
  },true);
  global.MinutaOfflineViews={show,summary,reset,sources,service,clientButton,schedule};
})(window);
