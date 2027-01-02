/* Separate entry point for a group of named guests on one CRM contact. */
(() => {
  'use strict';
  const byId=id=>document.getElementById(id);
  const host=byId('bookingSheetContent');
  if(!host)return;
  function contactIssue(name,phone,date){
    if(name.length<2)return ['Name','Укажите имя контактного лица (от двух знаков).'];
    if(!/^7\d{10}$/.test(phone))return ['Phone','Проверьте номер контактного лица. Нужен полный номер +7.'];
    if(!date)return ['Date','Выберите дату визита.'];
  }
  function guestPhone(){
    const raw=byId('newBookingPhone').value;
    // A partial +7 number is not a ten-digit local number.
    if(raw.trim().startsWith('+7')&&raw.replace(/\D/g,'').length!==11)return '';
    return normalizePhone(raw);
  }
  const issues=new WeakMap();
  // Only keep unsubmitted rows for the lifetime of the parent editor.
  let drafts=new WeakMap();
  function takeDraft(form,scope,find){
    const draft=drafts.get(form);
    drafts.delete(form);
    if(!draft||draft.scope!==scope)return;
    if(draft.rows.every(row=>find(row.service)))return draft;
  }
  function context(){
    const org=organizationController?.getActiveOrganization?.();
    const loc=org?.locations?.find(x=>x.id===byId('newBookingLocation')?.value && x.active!==false);
    return {org:org?.id,location:loc?.id,zone:loc?.timezone || loc?.time_zone};
  }
  function placeGuestAction(form,fields,open){
    const selected=fields.querySelector('#newBookingSelectedClient:not([hidden]) .new-booking-selected-actions');
    const target=selected||fields;
    if(open.parentNode!==target)target.append(open);
    const empty=!selected&&!byId('newBookingName').value.trim()&&!byId('newBookingPhone').value.replace(/^\s*\+7/,'').trim();
    const hidden=empty||newBookingMode!=='client'||newBookingHistoricalMode||
      Number(byId('newBookingOccurrences')?.value||1)>1||!!newBookingRepeatVisit||!!editingOfflineBookingId;
    if(open.hidden!==hidden)open.hidden=hidden;
  }
  function mount(){
    const form=byId('newBookingForm'),fields=byId('newBookingClientFields');
    if(!form||!fields||form.querySelector('[data-family-open]'))return;
    const ctx=context();
    if(!ctx.org||!ctx.location||(ctx.zone&&ctx.zone!=='Europe/Samara')||editingOfflineBookingId||newBookingRepeatVisit)return;
    const open=document.createElement('button');
    open.type='button';open.dataset.familyOpen='';open.className='secondary';
    open.style.cssText='min-height:44px;border-radius:99px;width:100%';
    const plus=document.createElement('span');
    plus.className='bt-plus';plus.textContent='＋ ';
    open.append(plus,'Добавить человека');
    open.setAttribute('aria-label','Добавить человека');
    open.title='Добавить гостя на этот номер';
    const place=()=>{
      if(form.isConnected&&form===byId('newBookingForm'))placeGuestAction(form,fields,open);
    };
    place();
    form.addEventListener('input',place);
    form.addEventListener('change',place);
    new MutationObserver(place).observe(fields,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-client-lookup-state']});
    const clear=()=>{
      const issue=issues.get(form),error=form.querySelector('#newBookingError');
      if(!issue||!error||!form.isConnected||form!==byId('newBookingForm'))return;
      if(error.hidden||error.textContent!==issue[1]){issues.delete(form);return}
      const next=contactIssue(byId('newBookingName').value.trim(),guestPhone(),byId('newBookingDate').value);
      if(next?.[0]!==issue[0]){issues.delete(form);clearFormError('#newBookingError')}
    };
    form.addEventListener('input',clear);
    form.addEventListener('change',clear);
    new MutationObserver(clear).observe(fields,{attributes:true,attributeFilter:['data-client-lookup-state']});
    const forget=e=>{
      if(/^newBooking(Name|Phone|Location|Date|Service)$/.test(e.target.id))drafts.delete(form);
    };
    form.addEventListener('input',forget);
    form.addEventListener('change',forget);
    form.addEventListener('reset',()=>drafts.delete(form));
    open.onclick=()=>start(form);
  }
  new MutationObserver(mount).observe(host,{childList:true});
  mount();
  let panel;
  let releaseViewport;
  function dispose(){releaseViewport?.();releaseViewport=null;panel?.remove();panel=null}
  window.addEventListener('minuta:provider-session-reset',()=>{drafts=new WeakMap();dispose()});
  function start(form){
    if(panel?.isConnected||!requireBookingWrites())return;
    const fail=(reason,until)=>{
      if(!globalThis.minutaBookingHint?.(form,reason,until))showFormError('#newBookingError',reason);
    };
    const ctx=context(),user=currentUser.id,generation=sessionGeneration;
    if(!ctx.org||!ctx.location||ctx.zone&&ctx.zone!=='Europe/Samara'||newBookingHistoricalMode||
       newBookingMode!=='client'||bookingDeferredMode()||newBookingRepeatVisit||editingOfflineBookingId||
       form.dataset.creationUncertain||form.dataset.offlineSaving||
       Number(byId('newBookingOccurrences')?.value||1)>1||globalThis.providerDayRuntime?.exception(form))
      return fail('Нужна обычная будущая запись с подключением к интернету.');
    if(byId('newBookingSubmit')?.disabled){
      if(typeof newBookingTime!=='undefined'&&!newBookingTime)return fail('Сначала выберите время',()=>!!newBookingTime);
      return fail('Запись пока недоступна');
    }
    const name=byId('newBookingName').value.trim(),phone=guestPhone();
    const date=byId('newBookingDate').value,first=byId('newBookingService').value;
    const issue=contactIssue(name,phone,date);
    if(issue){
      const until=issue[0]==='Name'?()=>byId('newBookingName').value.trim().length>=2:
        issue[0]==='Phone'?()=>/^7\d{10}$/.test(guestPhone()):()=>!!byId('newBookingDate').value;
      const explained=globalThis.minutaBookingHint?.(form,issue[0]==='Name'?'Введите имя от двух букв':issue[0]==='Phone'?'Введите полный номер с +7':issue[1],until);
      if(!explained){issues.set(form,issue);showFormError('#newBookingError',issue[1])}
      const target=byId('newBooking'+issue[0]);
      if(target.getClientRects().length)target.focus();
      else (issue[0]==='Date'?byId('newBookingWhen'):byId('newBookingSelectedClient')?.querySelector('button'))?.focus();
      return;
    }
    const offers=ownServices.filter(s=>s.active&&Number(s.duration_minutes)>1);
    const find=id=>offers.find(s=>s.id===id);
    if(!find(first))return fail('Выберите услугу фиксированной длительности.');
    const scope=JSON.stringify([user,generation,ctx.org,ctx.location,name,phone,date,first,newBookingTime]);
    const draft=takeDraft(form,scope,find);
    const dialog=document.createElement('dialog');panel=dialog;
    dialog.style.cssText='padding:18px;border:none;border-radius:22px;width:min(420px,94vw);max-height:90dvh;overflow:auto;background:var(--theme-card,#fff);color:var(--theme-ink,#222)';
    const add=(parent,tag,text,attrs={})=>{
      const el=document.createElement(tag);el.textContent=text;
      Object.assign(el,attrs);parent.append(el);return el;
    };
    const button=(parent,text,handler)=>{
      const el=add(parent,'button',text,{type:'button',className:'secondary',onclick:handler});
      el.style.cssText='min-height:44px;border-radius:99px;margin:4px 0';return el;
    };
    add(dialog,'h2','Запись на один номер',{id:'familyTitle'});
    dialog.setAttribute('aria-labelledby','familyTitle');
    add(dialog,'p',name+' · '+phone.replace(/^7(\d{3})(\d{3})(\d{2})(\d{2})$/,'+7 ($1) $2-$3-$4')+' · '+date.split('-').reverse().join('.'));
    const list=add(dialog,'fieldset','');list.style.cssText='display:grid;gap:8px;padding:0;border:none;min-width:0';
    const join=add(list,'label','Время подряд ');
    const auto=add(join,'input','',{type:'checkbox',checked:true});
    const shared=add(list,'p','',{className:'bt-shared',hidden:true});
    const rows=add(list,'div',''),guests=[];
    const compact=form.hasAttribute('data-bt');
    dialog.toggleAttribute('data-bt-family',compact);
    let page=0,editing=null;
    const nav=add(list,'div','',{className:'bt-nav'});
    const prev=button(nav,'Назад по списку',()=>{page--;display()});
    const count=add(nav,'span','');
    const next=button(nav,'Далее',()=>{page++;display()});
    const more=button(list,'＋ Добавить ещё человека',()=>{append(guests.at(-1).service.value);edit(guests.at(-1))});
    const done=button(list,'К списку гостей',()=>{const row=editing;editing=null;display();row?.summary.focus()});
    // List the common service once, keeping each individual choice editable.
    const sameService=()=>compact&&guests.length>1&&guests.every(row=>row.service.value===guests[0].service.value);
    const perPage=()=>compact&&!sameService()&&matchMedia('(max-height:730px)').matches?2:3;
    function edit(row){
      if(!compact)return;
      editing=row;display();row.name.focus();
    }
    const viewport=window.visualViewport;
    function positionGuest(){
      const lift=compact&&editing&&viewport&&viewport.scale===1&&viewport.height<innerHeight-90;
      dialog.toggleAttribute('data-guest-lift',Boolean(lift));
      if(lift){
        dialog.style.setProperty('--guest-top',viewport.offsetTop+'px');
        dialog.style.setProperty('--guest-height',viewport.height+'px');
      }
    }
    if(compact&&viewport){
      viewport.addEventListener('resize',positionGuest);
      viewport.addEventListener('scroll',positionGuest);
      releaseViewport=()=>{
        viewport.removeEventListener('resize',positionGuest);
        viewport.removeEventListener('scroll',positionGuest);
      };
    }
    function display(){
      dialog.toggleAttribute('data-guest-edit',Boolean(compact&&editing));
      positionGuest();
      const size=perPage(),pages=Math.ceil(guests.length/size);
      if(editing)page=Math.floor(guests.indexOf(editing)/size);
      shared.hidden=!!editing||!sameService();
      shared.textContent=shared.hidden?'':'Для всех · '+guests[0].service.selectedOptions[0].text;
      page=Math.max(0,Math.min(page,pages-1));
      nav.hidden=!compact||pages<2||!!editing;
      done.hidden=!editing;
      prev.disabled=page===0;next.disabled=page===pages-1;
      count.textContent=(page+1)+' из '+pages;
      more.hidden=!!editing||guests.length>=6;
      guests.forEach((row,i)=>{
        row.group.hidden=compact&&editing!==row;
        row.summary.hidden=!compact||!!editing||Math.floor(i/size)!==page;
        row.summary.textContent=(row.name.value.trim()||row.name.placeholder)+' · '+(row.time.value||'Выбрать время')+(shared.hidden?' — '+row.service.selectedOptions[0].text:'');
      });
    }
    const status=add(dialog,'p','');status.setAttribute('role','status');
    const save=button(dialog,'Проверить время',submit);save.className='primary';save.style.width='100%';
    const back=button(dialog,'Назад',()=>{remember();dialog.close()});back.style.width='100%';
    let attempt=null,confirmed=false,busy=false,version=0;
    const current=()=>sessionIsCurrent(user,generation)&&form.isConnected&&panel===dialog&&
      context().org===ctx.org&&context().location===ctx.location&&dialog.open;
    function remember(){
      if(busy||attempt||!current()||form!==byId('newBookingForm'))return;
      drafts.set(form,{scope,auto:auto.checked,page,rows:guests.map(row=>({
        name:row.name.value,service:row.service.value,time:row.time.value
      }))});
    }
    function recalc(){
      version++;confirmed=false;save.textContent='Проверить время';
      let total=0,finish=0;
      guests.forEach((row,i)=>{
        const s=find(row.service.value);total+=Number(s.price_rub);
        row.time.readOnly=auto.checked&&i>0;
        if(row.time.readOnly)row.time.value=finish>=0&&finish<1440?timeFromMinutes(finish):'';
        finish=row.time.value?minutesFromTime(row.time.value)+Number(s.duration_minutes):-1;
        row.remove.hidden=guests.length<=2;
        row.name.placeholder='Имя гостя '+(i+1);
      });
      display();
      status.textContent='Итого '+money(total);
    }
    function append(id,saved){
      const group=add(rows,'div','');group.style.cssText='display:grid;gap:8px;border-top:1px solid var(--theme-line,#ddd);padding:10px 0;grid-template-columns:minmax(0,1fr) 100px';
      const person=add(group,'input','',{maxLength:80,autocomplete:'off'});
      const time=add(group,'input','',{type:'time',value:guests.length?'':newBookingTime||''});
      const service=add(group,'select','');
      for(const s of offers)service.add(new Option(s.name+' · '+s.duration_minutes+' мин · '+money(s.price_rub),s.id));
      service.value=id;
      if(saved){person.value=saved.name;time.value=saved.time}
      const summary=button(rows,'',()=>edit(row));
      summary.setAttribute('aria-description','Изменить имя, время или услугу');
      summary.classList.add('bt-guest');
      const remove=button(group,'Убрать',()=>{guests.splice(guests.indexOf(row),1);editing=null;group.remove();summary.remove();recalc();more.focus()});
      for(const [input,label] of [[person,'Имя гостя'],[service,'Услуга'],[time,'Время']]){
        input.style.cssText='min-width:0;width:100%;min-height:44px;font-size:16px';input.setAttribute('aria-label',label);
      }
      const row={name:person,time,service,remove,summary,group};guests.push(row);recalc();
    }
    function lock(){list.disabled=busy||Boolean(attempt);save.disabled=busy;back.disabled=busy}
    async function submit(){
      if(busy||!current()||!requireBookingWrites())return;
      const revision=version;
      busy=true;lock();
      try{
        if(!attempt){
          let finish=-1;
          const items=[];
          for(const row of guests){
            const s=find(row.service.value),t=row.time.value,start=minutesFromTime(t);
            if(!row.name.value.trim()||!t||start<finish||start+Number(s.duration_minutes)>1440||
              (finish>=0&&start-finish>180)){
              if(compact){editing=row;display()}
              status.textContent='Гость '+(guests.indexOf(row)+1)+(!row.name.value.trim()?': укажите имя.':': проверьте время и порядок. Перерыв — до трёх часов.');return;
            }
            finish=start+Number(s.duration_minutes);
            items.push({request_id:crypto.randomUUID(),guest_name:row.name.value.trim(),service_id:s.id,
              booking_date:date,booking_time:t,expected_price_rub:Number(s.price_rub),expected_duration_minutes:Number(s.duration_minutes)});
          }
          if(!confirmed){
            const slots=new Map();
            for(const item of items){
              if(!slots.has(item.service_id)){
                const result=await getProviderAvailableSlots({p_service:item.service_id,p_start:date,p_end:date});
                if(result.error)throw Error();
                slots.set(item.service_id,new Set(result.data.map(x=>String(x.booking_time).slice(0,5))));
              }
              if(!slots.get(item.service_id).has(item.booking_time)||bookingMoveTimeIsPast(date,item.booking_time)){
                status.textContent='Время '+item.booking_time+' недоступно. Все имена сохранены в форме.';return;
              }
            }
            if(!current()||revision!==version)return;
            confirmed=true;save.textContent='Подтвердить все визиты';return;
          }
          attempt={p_provider_organization:ctx.org,p_location:ctx.location,p_slug:null,p_request_id:crypto.randomUUID(),
            p_client_name:name,p_client_phone:phone,p_items:items};
        }
        const {data,error}=await db.rpc('book_minuta_family_v233',attempt);
        if(!current())return;
        if(error&&['P0001','22023','42501','PGRST202'].includes(error.code)&&!attempt.retry){
          attempt=null;recalc();status.textContent=error.code==='PGRST202'?'Сервер семейной записи ещё не подключён.':'Записи не созданы. Проверьте время, филиал и условия услуг.';return;
        }
        if(error||data?.request_id!==attempt.p_request_id||data.bookings?.length!==attempt.p_items.length||
          data.bookings.some((b,i)=>!b.booking_id||b.request_id!==attempt.p_items[i].request_id))throw Error();
        dialog.close();clearNewBookingDraft(user);closeBookingSheet();
        notify('Записи созданы · '+data.bookings.length);await refreshAfterWrite();
      }catch{
        if(!current())return;
        if(attempt){
          Object.defineProperty(attempt,'retry',{value:true,enumerable:false});
          status.textContent='Ответ не получен. Проверьте результат с тем же номером запроса.';
          save.textContent='Проверить результат';
        }else status.textContent='Не удалось проверить время. Повторите позже.';
      }finally{busy=false;lock()}
    }
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();else remember()});
    dialog.addEventListener('close',()=>{if(panel===dialog)dispose()},{once:true});
    list.addEventListener('input',recalc);
    if(draft){
      auto.checked=draft.auto;
      for(const row of draft.rows)append(row.service,row);
      page=draft.page;display();
    }else{append(first);append(first)}
    document.body.append(dialog);dialog.showModal();(compact?guests.find(row=>!row.summary.hidden).summary:guests[0].name).focus();
  }
})();
