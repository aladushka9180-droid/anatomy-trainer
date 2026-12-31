/* Presentation of the existing profile. Original controls and permissions stay intact. */
(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const paths = {copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',message:'<path d="M21 11.5a9 9 0 0 1-9 9 10 10 0 0 1-4-.8L3 21l1.4-4.7A9 9 0 1 1 21 11.5Z"/>',phone:'<path d="m8 3 3 5-3 2a15 15 0 0 0 6 6l2-3 5 3c-1 5-4 6-9 3S3 11 3 7c0-3 2-4 5-4Z"/>',gift:'<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8C5 8 5 2 8 2c3 0 4 6 4 6Zm0 0s1-6 4-6c3 0 3 6-4 6Z"/>'};
  const icon = name => paths[name] ? `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>` : `<svg class="ui-icon" aria-hidden="true"><use href="ui-icons.svg#icon-${name}"></use></svg>`;
  const visitTime = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
  const date = (value, time = false) => {
    const day = new Date(value);
    return time && !Number.isNaN(day.getTime()) ? visitTime.format(day)
      : day.toLocaleString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
  };
  let current = null, limit = 8, clientKey = '', previousPage = null;
  // Move the existing form once. Its controller owns availability, validation and drafts.
  let closeDateChoices;
  function mountDateChoices(head,quick) {
    const batch=$('#batchBookingComposer');
    if(!batch)return;
    const panel=document.createElement('div');
    panel.id='clientDateChoices';
    panel.hidden=true;
    panel.innerHTML=`<div role="group" aria-label="Записать клиента">
      <button type="button" data-one-date>Одна дата</button>
      <button type="button" data-many-dates aria-controls="batchBookingComposer" aria-expanded="false">Несколько дат</button>
      <button type="button" aria-label="Закрыть выбор дат" data-close-dates>${icon('close')}</button>
    </div>`;
    quick.querySelector('svg')?.querySelector('use')?.setAttribute('href','ui-icons.svg#icon-calendar');
    head.after(panel);
    panel.append(batch);
    batch.querySelector('summary').hidden=true;
    const one=panel.querySelector('[data-one-date]'), many=panel.querySelector('[data-many-dates]');
    let resume=false;
    const close=focus=>{
      resume=false;
      panel.hidden=true;
      quick.setAttribute('aria-expanded','false');
      if(focus)quick.focus();
    };
    closeDateChoices=()=>{close(false);batch.open=false;many.setAttribute('aria-expanded','false');};
    const availability=()=>{
      // The controller clears open on reset or denial, but keeps it during a refresh.
      if(!batch.open && many.getAttribute('aria-expanded')==='true')closeDateChoices();
      if(batch.hidden){
        if(batch.open){
          resume=resume||!panel.hidden;
          panel.hidden=true;
        }else closeDateChoices();
        quick.removeAttribute('aria-expanded');
        quick.removeAttribute('aria-controls');
      }else{
        if(resume && batch.open)panel.hidden=false;
        resume=false;
        quick.setAttribute('aria-controls',panel.id);
        quick.setAttribute('aria-expanded',String(!panel.hidden));
      }
    };
    new MutationObserver(availability).observe(batch,{attributes:true,attributeFilter:['hidden','open']});
    availability();
    let single=false;
    quick.addEventListener('click',event=>{
      if(batch.hidden || single){resume=false;return;}
      event.stopPropagation();
      if(!panel.hidden){close(true);return;}
      panel.hidden=false;
      quick.setAttribute('aria-expanded','true');
      (batch.open?many:one).focus({preventScroll:true});
      panel.querySelector('[role=group]').scrollIntoView({block:'nearest'});
    });
    one.onclick=()=>{
      if(quick.disabled)return;
      close(true);
      single=true;
      try{quick.click();}finally{single=false;}
    };
    many.onclick=()=>{
      batch.open=!batch.open;
      many.setAttribute('aria-expanded',String(batch.open));
    };
    panel.querySelector('[data-close-dates]').onclick=()=>close(true);
    panel.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!event.defaultPrevented){
        event.preventDefault();event.stopPropagation();close(true);
      }
    });
  }
  function mount() {
    const profile = $('#clientProfileContent')?.closest('.client-profile');
    if (!profile || profile.classList.contains('client-profile-card')) return;
    profile.classList.add('client-profile-card');
    const head = profile.querySelector('.client-profile-head');
    const toolbar = document.createElement('div'); toolbar.className = 'profile-card-toolbar';
    const back = $('#clientProfileBack'); profile.prepend(toolbar); toolbar.append(back);
    // Keep the original return label for assistive technology and the booking controller.
    const shortBack = document.createElement('b');
    shortBack.className = 'client-back-short';
    shortBack.setAttribute('aria-hidden','true');
    shortBack.textContent = 'Клиенты';
    back.append(shortBack);
    const menu = document.createElement('details'); menu.className = 'profile-card-menu';
    menu.innerHTML = `<summary aria-label="Дополнительно">${icon('more')}</summary><div></div>`;
    toolbar.append(menu);
    const menuBody = menu.querySelector('div');
    for (const id of ['clientCommerceSale','clientMoreButton']) { const button = $(`#${id}`); if (button) menuBody.append(button); }
    const help=profile.querySelector('[data-contextual-help]');if(help)menuBody.append(help);
    menuBody.addEventListener('click', event => { if (event.target.closest('button')) menu.open = false; });
    menu.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !menu.open || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      menu.open = false;
      menu.querySelector('summary').focus({preventScroll:true});
    });
    const avatar = $('#clientProfileOrbit');
    const avatarSlot = document.createElement('div'); avatarSlot.className = 'profile-card-avatar-slot'; avatar.before(avatarSlot); avatarSlot.append(avatar);
    const identity = profile.querySelector('.client-profile-identity');
    const contact = profile.querySelector('.client-profile-contact'); identity.append(contact);
    $('#clientCopyPhone').innerHTML = icon('copy');
    const actions = profile.querySelector('.client-profile-primary-actions');
    const quick = $('#clientQuickRepeat'); quick.querySelector('span').textContent='Записать';
    mountDateChoices(head,quick);
    const automatic=$('#clientAutomaticLabel');
    if(automatic)identity.insertBefore(automatic,contact);
    const write = $('#clientContactButton'); write.innerHTML = `${icon('message')}<span>Написать</span>`;
    write.setAttribute('aria-label','Выбрать способ связи с клиентом');
    mountMessage(write);
    const call = document.createElement('a');call.id='clientProfileCall';call.setAttribute('aria-label','Позвонить');call.title='Позвонить';write.title='Написать';call.innerHTML=`${icon('phone')}<span>Позвонить</span>`;actions.append(call);
    call.addEventListener('click',event=>{if(call.getAttribute('aria-disabled')==='true')event.preventDefault();});
    const summary = profile.querySelector('.client-summary');
    const totals = document.createElement('div');totals.className='profile-card-totals';
    const visit = $('#clientVisits').closest('article'), spent = $('#clientSpent').closest('article');
    const insights=document.createElement('section');
    insights.id='clientVisitInsights';
    insights.setAttribute('aria-label','Сводка по визитам');
    insights.addEventListener('click',event=>{
      const upcoming=event.target.closest('[data-insight-next]');
      if(upcoming){
        const next=historyGroups(current.client.bookings,current.outcome).upcoming[0];
        if(next && String(next.id)===upcoming.dataset.insightNext)openBookingSheet(next.id);
        return;
      }
      if(!event.target.closest('[data-insight-history]'))return;
      const tab=$('#clientProfileTabHistory');
      $('[data-history-filter]').value='all';renderHistory();
      tab.click();tab.focus();tab.scrollIntoView({block:'nearest'});
    });
    summary.before(insights,totals);
    // Birthday and benefits arrive after the initial render, under their own permissions.
    const reminders=new MutationObserver(updateReminders);
    for(const source of [$('#clientBirthdayInfo'),$('#clientBenefitLifecycle')]){
      if(source)reminders.observe(source,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden']});
    }
    const last = $('#clientLastVisit').closest('article'), next = $('#clientNext').closest('article');
    for (const [row,label,name] of [[last,'Последний визит','calendar'],[next,'Следующая запись','clock']]) {
      row.querySelector('.client-summary-icon').innerHTML=icon(name);
      const small=row.querySelector('small');small.textContent=label;row.querySelector('div').prepend(small);
    }
    totals.append(visit,spent,last,next);
    summary.remove();
    const loyalty=$('#clientMilestoneCard');
    const loyaltyIcon=document.createElement('span');loyaltyIcon.className='profile-card-row-icon';loyaltyIcon.innerHTML=icon('gift');loyalty.prepend(loyaltyIcon);
    const birthday=$('#clientBirthdayInfo');if(birthday)loyalty.after(birthday);
    const level=$('#clientLoyaltyLevel');if(level)loyalty.after(level);
    const tabs=profile.querySelector('.client-profile-tabs');
    tabs.insertAdjacentHTML('beforeend','<button id="clientProfileTabProfile" type="button" role="tab" data-client-profile-jump="profile" aria-selected="false" aria-controls="clientProfilePanelProfile" tabindex="-1">Профиль</button>');
    const extra=document.createElement('section');
    extra.id='clientProfilePanelProfile';
    extra.className='client-profile-tabpanel';
    extra.setAttribute('role','tabpanel');
    extra.setAttribute('aria-labelledby','clientProfileTabProfile');
    extra.dataset.clientProfilePanel='profile';
    extra.hidden=true;
    profile.querySelector('.client-profile-tabpanels').append(extra);
    const identityInfo=document.createElement('div');
    identityInfo.className='profile-card-info';
    extra.append(identityInfo);
    for(const element of [birthday,loyalty,level]) if(element) extra.append(element);
    // Guest history is mounted asynchronously by four-provider-tools.
    const content=$('#clientProfileContent');
    const attachGuests=()=>{
      const block=content.querySelector(':scope > #clientGuestHistories');
      if(block)extra.append(block);
    };
    new MutationObserver(attachGuests).observe(content,{childList:true});
    attachGuests();
    const pin=document.createElement('button');
    pin.type='button';
    pin.className='client-note-pin';
    pin.hidden=true;
    pin.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 3 6 6-4 1-4 5-1 5-8-8 5-1 5-4zM3 21l5-5"/></svg><span></span><b aria-hidden="true">›</b>';
    pin.addEventListener('click',()=>$('#clientProfileTabNotes').click());
    tabs.before(pin);
    mountPreferences(pin);
    totals.hidden=true;
    const columns=document.createElement('div');
    columns.className='visit-columns';
    columns.innerHTML='<div class="visit-sidebar"></div><div class="visit-journal"></div>';
    insights.before(columns);
    const side=columns.firstElementChild;
    while(columns.nextElementSibling && columns.nextElementSibling!==tabs)side.append(columns.nextElementSibling);
    columns.lastElementChild.append(tabs,profile.querySelector('.client-profile-tabpanels'));
    const history=document.createElement('section');
    history.id='clientProfileVisitHistory';
    history.className='profile-card-history';
    history.innerHTML='<div class="profile-card-period"><h4></h4><select aria-label="Отбор визитов" data-history-filter><option value="all">Все визиты</option><option value="pending">Ждут отправки</option><option value="imported">Из импорта</option></select></div><div class="profile-card-rows"></div>';
    $('#clientProfilePanelHistory').prepend(history);
    history.querySelector('select').addEventListener('change',()=>{limit=8;renderHistory();});
    history.addEventListener('click',event=>{if(event.target.closest('[data-profile-history-more]')){limit+=12;renderHistory(true);}});
  }
  // Keep the original inputs, draft ownership and provider save listeners.
  function mountPreferences(pin) {
    const disclosure=$('#clientPreferencesDisclosure'), input=$('#clientNote'), save=$('#saveClientNote');
    if(!disclosure || !input || !save)return;
    const summary=disclosure.querySelector('summary');
    summary.querySelector('span').textContent='Метки клиента';
    summary.insertAdjacentHTML('beforeend',`<span class="cr-private">${icon('lock')} Только для вас</span>`);
    const paper=document.createElement('section');
    paper.className='cr-paper';
    paper.innerHTML=`<div class="cr-paper-head"><h3>${pin.querySelector('svg').outerHTML} Постоянная заметка</h3>
      <button type="button" class="cr-edit-pin" aria-label="Изменить постоянную заметку">${icon('edit')}<span>Изменить</span></button></div>
      <div class="cr-writebox"><span class="cr-write-head" hidden>Предпочтения клиента<small></small></span></div>
      <p class="cr-pin-saved" hidden></p>
      <div class="cr-note-actions" hidden><button type="button" class="cr-cancel-pin">Отмена</button></div>`;
    disclosure.after(paper);
    const actions=paper.querySelector('.cr-note-actions'), edit=paper.querySelector('.cr-edit-pin');
    input.setAttribute('aria-label','Постоянная заметка');
    const label=input.closest('label');
    const box=paper.querySelector('.cr-writebox'), preview=paper.querySelector('.cr-pin-saved');
    box.append(input);
    // A readonly text area is still selectable and keyboard reachable.
    label?.remove();
    actions.append(save);
    const count=()=>{box.querySelector('small').textContent=input.value.length+' / '+input.maxLength;};
    const saveLabel=()=>{save.innerHTML=icon('check')+'Сохранить';};
    saveLabel();
    // Only the matching operation may release this editor. Identity and network
    // locks still belong to the provider, so never re-enable its controls here.
    let saving;
    function release() {
      saving=null;
      actions.inert=false;
      paper.removeAttribute('aria-busy');
      saveLabel();
      input.readOnly=actions.hidden;
    }
    input.beginNoteSave=()=>{
      const operation=saving={draft:input.unsavedDraft};
      input.readOnly=true;
      actions.inert=true;
      paper.setAttribute('aria-busy','true');
      save.textContent='Сохраняем…';
      return ()=>{if(saving===operation)release();};
    };
    function editing(on) {
      input.readOnly=!on || Boolean(saving);
      input.rows=on?3:1;
      const paused=!on && !!input.unsavedDraft;
      box.hidden=paused;
      box.classList.toggle('cr-writing',on);
      box.firstElementChild.hidden=!on;
      preview.hidden=!paused;
      preview.textContent=paused?input.defaultValue:'';
      edit.querySelector('span').textContent=paused?'Продолжить':input.defaultValue?'Изменить':'Добавить';
      edit.setAttribute('aria-label',paused?'Продолжить редактирование постоянной заметки':'Изменить постоянную заметку');
      edit.hidden=on;
      actions.hidden=!on;
      count();
    }
    edit.onclick=()=>{
      if(saving || input.disabled)return;
      const journal=$('#clientRecords [data-cr-panel="note"]');
      if(journal)journal.open=false;
      editing(true);
      input.focus({preventScroll:true});
      paper.scrollIntoView({block:'nearest'});
    };
    input.addEventListener('keydown',event=>{
      if(input.readOnly || event.isComposing)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();editing(false);edit.focus();}
      if(event.key==='Enter' && (event.ctrlKey || event.metaKey)){event.preventDefault();save.click();}
    });
    document.addEventListener('minuta:journal-open',()=>{if(!saving)editing(false);});
    // The software keyboard can resize only the visual viewport. Keep the
    // focused text and its actions together, without scrolling other tabs.
    const viewport=window.visualViewport;
    const panel=disclosure.closest('#clientProfilePanelNotes');
    if(viewport && panel){
      let frame;
      const fitEditor=()=>{
        cancelAnimationFrame(frame);
        frame=requestAnimationFrame(()=>{
          const field=document.activeElement;
          if(!panel.contains(field) || !field.matches('#clientNote:not([readonly]),[data-cr-note] textarea') || viewport.scale!==1)return;
          const form=field.closest('.cr-paper,form');
          const inset=Math.max(0,innerHeight-viewport.height-viewport.offsetTop);
          if(form.getBoundingClientRect().bottom>innerHeight-inset-12){
            form.style.scrollMarginBottom=Math.max(80,inset+12)+'px';
            form.scrollIntoView({block:'nearest',behavior:'instant'});
            form.style.removeProperty('scroll-margin-bottom');
          }
        });
      };
      viewport.addEventListener('resize',fitEditor);
      panel.addEventListener('focusin',fitEditor);
    }
    input.addEventListener('click',()=>{if(input.readOnly)edit.click();});
    input.addEventListener('input',count);
    paper.querySelector('.cr-cancel-pin').onclick=()=>{
      if(saving)return;
      input.value=input.defaultValue;
      input.unsavedDraft=null;
      setNote(input.value);
      editing(false);
      edit.focus();
    };
    syncPaper=value=>{
      if(saving && (!input.unsavedDraft || saving.draft!==input.unsavedDraft))release();
      if(input.unsavedDraft){editing(!box.hidden);return false;}
      const changed=input.defaultValue!==value;
      if(changed)input.defaultValue=value;
      if(input.value!==value)input.value=value;
      if(changed || document.activeElement!==input)editing(false);
    };
    editing(false);
  }
  let syncPaper;
  function setNote(value) {
    if(syncPaper?.(String(value??''))===false)return;
    const pin=$('.client-note-pin');
    if(!pin)return;
    const text=String(value||'').trim();
    pin.querySelector('span').textContent=text;
    pin.hidden=!text;
  }
  const shortDay=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const monthTitle=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
  const shortMonth=new Intl.DateTimeFormat('ru-RU',{month:'short',timeZone:'UTC'});
  const dayOf=value=>new Date(value+'T12:00:00Z');
  const monthOf=item=>monthTitle.format(dayOf(item.booking_date)).replace(/\s*г\.$/,'');

  // Format stored civil fields without interpreting them in the device zone.
  const civil=item=>new Date(item.booking_date+'T'+String(item.booking_time).slice(0,5)+':00Z');
  function historyGroups(bookings, outcome, now = new Date(), startOf=current?.bookingStart) {
    const unique=[...new Map((bookings||[]).map(item=>[item.id,item])).values()];
    // Standalone preview has no provider controller. Compare in local wall time there.
    const stamp=new Map(unique.map(item=>[item,Number(startOf ? startOf(item) : civil(item))]));
    const localNow=item=>{
      let zone=item.location_timezone || item.locations?.timezone || 'Europe/Samara';
      let parts;
      try { parts=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short',timeStyle:'medium'}).format(now); }
      catch { return NaN; }
      return Date.parse(parts.replace(' ','T')+'Z');
    };
    const future = item => !item.is_imported_history && item.status !== 'cancelled' && outcome(item).visit_status === 'scheduled'
      && stamp.get(item) >= (startOf ? now : localNow(item));
    const order=(a,b)=>stamp.get(a)-stamp.get(b);
    return {upcoming:unique.filter(future).sort(order),past:unique.filter(item=>!future(item)).sort((a,b)=>order(b,a))};
  }
  function historyItem(item) {
    const { outcome, status, money, serviceName } = current;
    const result=outcome(item), imported=Boolean(item.is_imported_history), cancelled=item.status==='cancelled';
    const label=cancelled?status(item):imported?'Импортировано':result.visit_status==='completed'?'Состоялся':status(item);
    const tone=cancelled||result.visit_status==='no_show'?'muted':imported?'imported':result.visit_status==='completed'?'success':item.status==='confirmed'?'confirmed':'pending';
    const received=Math.max(0,Number(result.amount_rub)||0);
    const unknown = window.MinutaReportReconciliation?.paymentUnknown(item, result)
      ?? (result.payment_method === 'imported' || (imported && !result.payment_method));
    const payment=unknown ? 'Оплата неизвестна' : received ? `Получено ${money(received)}` : 'Оплата пока не получена';
    const debt=!unknown&&!cancelled&&result.visit_status==='completed'&&current.value ? Math.max(0,current.value(item)-received) : 0;
    const duration=Number(item.duration_minutes || item.services?.duration_minutes || 0);
    const title=serviceName(item.services?.name || 'Услуга');
    const durationText=duration && !/\d+\s*мин/.test(title) ? `${duration} мин` : '';
    const at=date(civil(item),true);
    const day=dayOf(item.booking_date);
    const sync=result._sync_pending?'<span class="profile-card-sync"><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m3 3 18 18M6 6a8 8 0 0 0 4 14h7M10 4a8 8 0 0 1 8 6 5 5 0 0 1 3 8"/></svg><span>Ждёт отправки</span></span>':'';
    const amount=!unknown && received
      ? `<strong>${escape(money(received))}</strong><small>${debt?'Частично':result.visit_status==='completed'&&!cancelled?'Оплачено':'Получено'}</small>`
      : `<small>${escape(payment)}</small>`;
    return `<article class="profile-card-visit">
      <button type="button" class="profile-card-visit-open" data-open-booking="${escape(item.id)}" aria-label="${escape([at,title,durationText,label,payment,debt?'Долг '+money(debt):'',imported?'Из импортированной истории':'',result._sync_pending?'Сохранено на устройстве · ожидает синхронизации':''].filter(Boolean).join(' · '))}">
        <time datetime="${escape(item.booking_date)}">${day.getUTCDate()}<small>${escape(shortMonth.format(day).replace('.',''))}</small></time>
        <span class="profile-card-service"><strong>${escape(title)}</strong>
          <span class="profile-card-visit-details">${escape(String(item.booking_time).slice(0,5))}${durationText?' · '+escape(durationText):''}
            <span class="profile-card-status is-${tone}">${escape(label)}</span>${sync}
          </span>
        </span>
        <span class="profile-card-amount">${amount}${debt?`<small class="profile-card-debt">Долг ${escape(money(debt))}</small>`:''}</span>
        <span class="profile-card-arrow" aria-hidden="true">›</span>
      </button></article>`;
  }
  let journal;
  function updateVisitNotes(phone, scope, notes) {
    journal = notes.size ? { phone, scope, notes } : null;
    paintVisitNotes();
  }
  function paintVisitNotes() {
    const history = $('#clientProfileVisitHistory');
    if (!history || !current) return;
    const allowed = journal && journal.phone === current.client.phone
      && current.scope && current.scope === journal.scope;
    for (const button of history.querySelectorAll('.profile-card-visit-open')) {
      const note = allowed && journal.notes.get(button.dataset.openBooking);
      let preview = button.nextElementSibling;
      if (!note) {
        if (preview?.matches('.profile-visit-note')) preview.remove();
        continue;
      }
      if (!preview?.matches('.profile-visit-note')) {
        preview = document.createElement('details');
        preview.className = 'profile-visit-note';
        preview.append(document.createElement('summary'), document.createElement('p'));
        button.after(preview);
      }
      const [summary, body] = preview.children;
      if (body.textContent !== note) preview.open = false;
      summary.setAttribute('aria-label', 'Заметка к визиту');
      summary.textContent = note;
      body.textContent = note;
    }
  }
  let materialsRevision = 0;
  function clearVisitMaterials(root=$('#clientProfileVisitHistory')) {
    ++materialsRevision;
    root?.querySelectorAll('.profile-visit-used').forEach(el=>el.remove());
  }
  async function showMaterials(root, past) {
    clearVisitMaterials(root);
    const seq=materialsRevision, scope=current.scope, key=clientKey;
    const org=scope?.split(':')[1];
    const allowed=()=>seq===materialsRevision && key===clientKey && current?.scope===scope
      && typeof currentUser!=='undefined' && scope===currentUser?.id+':'+activeClientOrganizationId
      && (typeof activeProviderRole==='undefined'||['owner','admin'].includes(activeProviderRole()));
    if(!org || typeof db==='undefined' || !allowed())return;
    const ids=past.slice(0,limit).filter(v=>!v.is_imported_history && v.status!=='cancelled' && current.outcome(v).visit_status==='completed').map(v=>v.id);
    const buttons=new Map([...root.querySelectorAll('.profile-card-visit-open')].map(el=>[el.dataset.openBooking,el]));
    for(let page=0; page<ids.length; page+=48){
      try {
        const part=ids.slice(page,page+48);
        const {data,error}=await db.rpc('history_materials_v236',{p_org:org,p_ids:part});
        if(error||!data||!allowed())return;
        for(const id of part){
          const button=buttons.get(id);
          if(!button?.isConnected || !Array.isArray(data[id]))continue;
          const labels=data[id].filter(m=>m.name&&Number(m.quantity)>0).map(m=>m.name+' · '+Number(m.quantity).toLocaleString('ru-RU',{maximumFractionDigits:6})+' '+m.unit);
          if(!labels.length)continue;
          const line=document.createElement(labels.length>2?'details':'div');
          line.className='profile-visit-used';
          const title=document.createElement(labels.length>2?'summary':'span');
          title.textContent='Расходники · '+labels.slice(0,2).join(', ')+(labels.length>2?' · ещё '+(labels.length-2):'');
          line.append(title);
          if(labels.length>2){
            const more=document.createElement('div');more.textContent=labels.slice(2).join(', ');line.append(more);
          }
          button.parentElement.append(line);
        }
      }catch{return}
    }
  }
  function renderHistory(extend = false) {
    if(!current)return;
    const history=$('#clientProfileVisitHistory');
    const filter=history.querySelector('select').value;
    const root=history.querySelector('.profile-card-rows');
    const groups=historyGroups(current.client.bookings,current.outcome);
    const matches=item=>filter==='all'||(filter==='pending'?current.outcome(item)._sync_pending:item.is_imported_history);
    const upcoming=groups.upcoming.filter(matches),past=groups.past.filter(matches);
    const heading=history.querySelector('h4');
    const pastTitle=past.every(item=>current.outcome(item).visit_status==='completed'&&item.status!=='cancelled')?'Прошлые визиты':'Прошлые записи';
    heading.textContent=upcoming.length?'Предстоящие записи':past.length?monthOf(past[0]):'История';
    const rows=(items,withMonth=false)=>items.slice(0,limit).map((item,i)=>{
      const month=i ? items[i-1].booking_date.slice(0,7)!==item.booking_date.slice(0,7) : withMonth;
      const prefix=month
        ? `<h5>${escape(monthOf(item))}</h5>`:'';
      return prefix+historyItem(item);
    });
    const head=rows(upcoming,true),tail=rows(past,upcoming.length>0);
    const more=upcoming.length>limit || past.length>limit;
    const previous=previousPage;
    previousPage={head,tail,pastTitle};
    const unchanged=(old,items)=>Boolean(old.length)===Boolean(items.length)&&old.every((html,i)=>html===items[i]);
    const button=extend && root.querySelector('[data-profile-history-more]');
    if(button && previous && previous.pastTitle===pastTitle && unchanged(previous.head,head) && unchanged(previous.tail,tail)){
      const boundary=root.querySelector('[data-past-heading]')||button;
      if(head.length>previous.head.length)boundary.insertAdjacentHTML('beforebegin',head.slice(previous.head.length).join(''));
      if(tail.length>previous.tail.length)button.insertAdjacentHTML('beforebegin',tail.slice(previous.tail.length).join(''));
      if(!more)button.remove();
      paintVisitNotes();void showMaterials(root,past);
      return;
    }
    root.innerHTML=`${head.join('')}
      ${tail.length&&head.length?`<h4 data-past-heading>${pastTitle}</h4>`:''}${tail.join('')}
      ${!head.length&&!tail.length?`<p class="profile-card-empty">${filter==='all'?'История появится после первой записи.':'Нет подходящих визитов.'}</p>`:''}
      ${more?'<button type="button" class="profile-card-history-more" data-profile-history-more>Показать ещё</button>':''}`;
    paintVisitNotes();void showMaterials(root,past);
  }

  const civilDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Samara'});
  const dayNumber = iso => Date.parse(iso+'T00:00:00Z') / 86400000;
  const pluralDays = new Intl.PluralRules('ru');
  const days = n => n+' '+({one:'день',few:'дня'}[pluralDays.select(n)] || 'дней');

  function visitInsights(options,completed,lastDate,now=new Date()) {
    const today=dayNumber(options.businessTodayIso ? options.businessTodayIso(now) : civilDay.format(now));
    const elapsed=today-dayNumber(lastDate);
    const dates=new Set(), frequencies=new Map();
    let received=0, paid=0, unknown=0;
    for(const item of completed){
      const result=options.outcome(item);
      const n=dayNumber(item.booking_date);
      if(n<=today)dates.add(n);
      const raw=item.services?.name?.trim();
      if(raw && raw!=='Услуга'){
        const name=options.serviceName(raw);
        const key=item.service_id || name.toLocaleLowerCase('ru');
        const entry=frequencies.get(key)||{name,count:0};
        entry.count++;frequencies.set(key,entry);
      }
      const missing=window.MinutaReportReconciliation?.paymentUnknown(item,result)
        ?? (result.payment_method==='imported'||(item.is_imported_history&&!result.payment_method));
      const amount=Number(result.amount_rub);
      if(missing||result.amount_rub==null||!Number.isFinite(amount)){unknown++;continue;}
      if(amount>0){received+=amount;paid++;}
    }
    const ranked=[...frequencies.values()].sort((a,b)=>b.count-a.count);
    const favorite=ranked[0]?.count>1 && ranked[0].count!==ranked[1]?.count ? ranked[0] : null;
    const ordered=[...dates].sort((a,b)=>b-a);
    const timeline=ordered.slice(1).map((d,i)=>ordered[i]-d).reverse();
    const gaps=[...timeline].sort((a,b)=>a-b);
    const mid=Math.floor(gaps.length/2);
    // Three observed gaps. An aggregate import alone cannot establish a cadence.
    const interval=gaps.length>=3 && ordered[0]===dayNumber(lastDate)
      ? Math.round((gaps[mid]+gaps[Math.floor((gaps.length-1)/2)])/2) : null;
    return {elapsed,interval,favorite,received,paid,unknown,gaps:timeline};
  }

  function updateReminders(){
    const hints=$('#clientVisitReminders');
    if(!current||!hints)return;
    const notices=[];
    const state=typeof clientProfileDetailsState==='undefined'?null:clientProfileDetailsState;
    if(state?.available && state.phone===current.client.phone && state.birthday && !$('#clientBirthdayInfo')?.hidden){
      const today=civilDay.format(new Date());
      const year=Number(today.slice(0,4));
      for(const y of [year,year+1]){
        const birthday=y+state.birthday.slice(4);
        const delta=dayNumber(birthday)-dayNumber(today);
        if(delta>=0&&delta<=7&&civilDay.format(dayOf(birthday))===birthday)
          notices.push(delta?'День рождения через '+days(delta):'Сегодня день рождения');
      }
    }
    const benefits=$('#clientBenefitLifecycle');
    const data=typeof clientBenefitLifecycleController==='undefined'?null:clientBenefitLifecycleController?.payload;
    if(benefits && !benefits.hidden && data?.client_account_id && data.client_account_id===current.client.clientAccountId
      && current.scope?.endsWith(':'+data.organization_id)){
      for(const pass of data.instruments||[]){
        const left=Number(pass.remaining_visits);
        if(pass.kind==='visit_pass' && pass.status==='active' && (left===1||left===2))
          notices.push((pass.name||'Абонемент')+' · '+(left===1?'осталось 1 посещение':'осталось 2 посещения'));
      }
    }
    hints.textContent=notices.join(' · ');
    hints.hidden=!notices.length;
  }

  function visitChart(gaps){
    const recent=gaps.slice(-8);
    if(recent.length<3)return '';
    const max=Math.max(...recent,1);
    return `<div class="visit-chart" role="img" aria-label="Интервалы по порядку, в днях: ${recent.join(', ')}">
      ${recent.map(n=>`<span>${n}<i style="height:${Math.round(48*n/max)}px"></i></span>`).join('')}
    </div><small>Дней между визитами · последние ${recent.length} интервалов</small>`;
  }

  function mountMessage(write){
    const dialog=$('#clientContactDialog');
    if(!dialog)return;
    const draft=document.createElement('div');
    draft.className='visit-draft';
    draft.hidden=true;
    draft.innerHTML='<label>Черновик сообщения<textarea rows="3" maxlength="1000"></textarea></label><button type="button">Скопировать текст</button><small role="status"></small>';
    dialog.querySelector('.client-contact-options')?.before(draft);
    const input=draft.querySelector('textarea'), status=draft.querySelector('small');
    function clear(){draft.hidden=true;input.value='';status.textContent='';}
    dialog.addEventListener('close',clear);
    window.addEventListener('minuta:provider-session-reset',clear);
    new MutationObserver(()=>{
      if(!dialog.open||dialog.dataset.clientPhone!==current?.client.phone)clear();
    }).observe(dialog,{attributes:true,attributeFilter:['open','data-client-phone']});
    write.addEventListener('click',()=>{
      const snapshot=current;
      setTimeout(()=>{
        if(!snapshot||current!==snapshot||!dialog.open||dialog.dataset.clientPhone!==snapshot.client.phone)return;
        const name=String(snapshot.client.name||'').trim().split(/\s+/)[0];
        const next=historyGroups(snapshot.client.bookings,snapshot.outcome).upcoming[0];
        const text=next?'Подтвердите, пожалуйста, запись на '+$('#clientNext').textContent+'.':
          snapshot.visits?'Хотите записаться снова? Могу предложить удобное время.':'Какая услуга вас интересует и когда удобно прийти?';
        input.value=(name?name+', здравствуйте! ':'Здравствуйте! ')+text;
        draft.hidden=false;
      });
    });
    input.oninput=()=>{status.textContent='';};
    draft.querySelector('button').onclick=async()=>{
      const value=input.value;
      try{
        await navigator.clipboard.writeText(value);
        if(!draft.hidden&&input.value===value)status.textContent='Текст скопирован';
      }catch{
        if(!draft.hidden&&input.value===value){input.select();status.textContent='Скопируйте выделенный текст';}
      }
    };
  }

  function renderInsights(options,completed,lastDate,next){
    const panel=$('#clientVisitInsights');
    const {elapsed,interval,favorite,received,paid,unknown,gaps}=visitInsights(options,completed,lastDate);
    const last=completed[0];
    const valid=Number.isFinite(elapsed)&&elapsed>=0;
    const repeat=!next && valid && last && last.booking_date===lastDate && last.id && !last.is_imported_history
      && options.outcome(last).completion_source!=='imported' && !options.outcome(last)._sync_pending;
    const average=paid?options.money(Math.round(received/paid)):'—';
    const quick=$('#clientQuickRepeat');
    const actions=quick.parentElement;
    const usable=repeat&&!quick.hidden;
    actions.querySelector('[data-repeat-booking]')?.remove();
    actions.classList.toggle('has-repeat',Boolean(usable));
    quick.title=usable?'Другая запись или несколько дат':'Записать';
    quick.setAttribute('aria-label',quick.title);
    if(usable){
      const repeatButton=document.createElement('button');
      repeatButton.type='button';
      repeatButton.className='primary visit-repeat';
      repeatButton.dataset.repeatBooking=last.id;
      repeatButton.innerHTML=icon('calendar')+' Записать снова';
      actions.prepend(repeatButton);
    }
    const headline=next?'Следующая запись':interval&&elapsed>=interval?'Пора пригласить на повторный визит':
      valid?'Последний визит · '+$('#clientLastVisit').textContent:options.visits?'История визитов':'Новый клиент';
    const detail=next?[$('#clientNext').textContent,$('#clientNextDetails').textContent].filter(Boolean).join(' · '):
      valid?(elapsed?days(elapsed)+' после визита':'Визит сегодня')+(interval?' · обычно через '+days(interval):''):
      options.visits?'Нет точной даты последнего визита':'Уточните услугу и удобное время';
    const keepOpen=panel.querySelector('details')?.open && panel.clientKey===clientKey;
    panel.clientKey=clientKey;
    const receivedLabel=unknown?'Подтверждено':'Получено';
    const paidTotal=unknown===completed.length?'—':options.money(received);
    panel.innerHTML=`
      <details ${keepOpen?'open':''}><summary aria-label="Статистика визитов и расчёт среднего чека">
        <span><b>${escape(options.visits)}</b>Визитов</span>
        <span><b>${escape(paidTotal)}</b>${escape(receivedLabel)}</span>
        <span><b>${escape(average)}</b>Средний чек</span>${icon('chart')}
      </summary>
        ${visitChart(gaps)}
        <p>Последний визит · ${escape($('#clientLastVisit').textContent)}</p>
        <p>${paid?escape(options.money(received))+' ÷ '+paid+' = '+escape(average)+'. ':''}Берём только визиты с известной оплатой выше нуля. При частичной оплате берём полученную сумму. Отдельные возвраты вне журнала здесь не видны.${unknown?' Неизвестных оплат — '+unknown+'.':''}</p>
        <p>${favorite?'Услуга встречается в '+favorite.count+' из '+completed.length+' завершённых записей. ':''}${interval?'Обычный интервал — медиана промежутков между разными днями визитов ('+gaps.length+').':'Для интервала нужны визиты минимум в четыре разных дня с известными датами.'} Импорт без отдельных записей в расчёт не входит.</p>
        <button type="button" data-insight-history>Открыть историю</button>
      </details>
      <div class="visit-insight-lead">
        <strong>${icon('clock')} ${escape(headline)}</strong>
        <span>${escape(detail)}</span>
        ${next?'<button type="button" data-insight-next="'+escape(next.id)+'">Открыть запись</button>':''}
        <span id="clientVisitReminders" hidden></span>
      </div>
      ${favorite?'<div class="visit-favorite">Чаще всего <strong>'+escape(favorite.name)+'</strong></div>':''}`;
    updateReminders();
    const action=actions.querySelector('[data-repeat-booking]');
    if(action && (quick.disabled || (typeof writesAllowed!=='undefined' && !writesAllowed && !bookingCreationReady))){
      action.disabled=true;action.dataset.reliabilityDisabled='true';
    }
  }

  function render(options) {
    if (!$('#clientProfileContent') || !options?.client) return;
    mount();current=options;
    const relationshipTitle = $('#clientRelationshipTitle');
    const relationshipStatus = relationshipTitle?.closest('.client-relationship-status');
    if (relationshipStatus) relationshipStatus.hidden = /^(Вернулся|Вернулась)$/.test(relationshipTitle.textContent.trim());
    if(relationshipStatus && relationshipTitle.textContent.trim()==='Новый' && $('#clientAutomaticLabel')?.textContent)relationshipStatus.hidden=true;
    const key=`${options.scope || ''}:${options.client.phone}`;
    if(key!==clientKey){
      closeDateChoices?.();
      clientKey=key;limit=8;previousPage=null;
      $('[data-history-filter]').value='all';
      $('#clientProfileContent').closest('.client-profile').scrollTop=0;
    }
    window.MinutaClientDirectory?.initials?.($('#clientAvatar'),options.client.name);
    const info=$('.profile-card-info');
    info.replaceChildren();
    for(const field of ['clientName','clientPhone']){
      const line=document.createElement(field==='clientName'?'strong':'span');
      line.textContent=$('#'+field).textContent;
      info.append(line);
    }
    setNote($('#clientNote')?.value);
    const digits=String(options.client.phone||'').replace(/\D/g,'');
    const call=$('#clientProfileCall');call.href=digits?`tel:${digits}`:'#';call.setAttribute('aria-disabled',String(!digits));
    $('#clientVisits').closest('article').querySelector('small').textContent='Визитов';
    const groups=historyGroups(options.client.bookings,options.outcome);
    const completed=groups.past.filter(item=>item.status!=='cancelled'&&options.outcome(item).visit_status==='completed');
    const last=completed[0];
    const lastDate=[last?.booking_date, options.client.imported?.last_visit_on].filter(Boolean).sort().at(-1);
    $('#clientLastVisit').textContent=lastDate?shortDay.format(dayOf(lastDate)).replace(/\s*г\.$/,''):'Пока нет';
    const next=groups.upcoming[0];
    $('#clientNext').textContent=next?civil(next).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'UTC'}):'Нет записи';
    $('#clientNextDetails').textContent=next?options.serviceName(next.services?.name||'Услуга'):'';
    renderInsights(options,completed,lastDate,next);
    renderHistory();
  }
  window.addEventListener('minuta:provider-session-reset',()=>{closeDateChoices?.();const panel=$('#clientVisitInsights');if(panel){panel.replaceChildren();panel.clientKey='';$('#clientProfileContent .visit-repeat')?.remove();}current=null;previousPage=null;clientKey='';limit=8;const input=$('#clientNote');if(input)input.unsavedDraft=null;setNote('');$('.profile-card-rows')?.replaceChildren();$('.profile-card-info')?.replaceChildren();});
  window.PrimeTimeClientProfileCard=Object.freeze({render,historyGroups,setNote,updateVisitNotes,clearVisitMaterials});
})();
