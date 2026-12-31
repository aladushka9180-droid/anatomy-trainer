// One repeat preview, one provider form. The calendar never creates a booking.
(function (host) {
  'use strict';
  const DAY=86400000;
  const short=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
  const iso=n=>new Date(n*DAY).toISOString().slice(0,10);
  const number=d=>{
    const n=Date.parse(d+'T00:00:00Z')/DAY;
    return Number.isInteger(n) && iso(n)===d ? n : NaN;
  };
  const format=(d,opts)=>new Date(number(d)*DAY).toLocaleDateString('ru-RU',{...opts,timeZone:'UTC'});
  const clock=t=>typeof t==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(t) ? t.slice(0,5) : '';
  function week(d) {
    const n=number(d), first=n-((n+3)%7+7)%7;
    return short.map((_,i)=>iso(first+i));
  }
  function suggest(history,today) {
    const byDay=new Map();
    for (const b of history) {
      const n=number(b.booking_date);
      if (!Number.isFinite(n) || n>number(today)) continue;
      if (!byDay.has(n)) byDay.set(n,new Set());
      const t=clock(b.booking_time);
      if (t) byDay.get(n).add(t);
    }
    const dates=[...byDay.keys()].sort((a,b)=>b-a);
    const gaps=dates.slice(1).map((n,i)=>dates[i]-n).sort((a,b)=>a-b);
    const interval=gaps.length<3 ? null : Math.round((gaps[Math.floor(gaps.length/2)]+gaps[Math.floor((gaps.length-1)/2)])/2);
    const counts=new Map();
    for (const set of byDay.values()) for (const t of set) counts.set(t,(counts.get(t)||0)+1);
    const ranked=[...counts].sort((a,b)=>b[1]-a[1]);
    const preferred=ranked[0]?.[1]>=2 && ranked[0][1]!==ranked[1]?.[1] ? ranked[0][0] : '';
    const due=interval ? iso(dates[0]+interval) : '';
    return {interval,preferred,due,date:due>today ? due : today};
  }
  function prices(preview,services) {
    let total=0,changedDuration=false,manual=false;
    for (const item of preview.items) {
      const service=services.find(s=>s.id===item.service_id && s.active);
      if (!service) return {unavailable:true};
      if (!Number.isSafeInteger(service.price_rub) || service.price_rub<0 || service.duration_minutes===1) {manual=true;continue;}
      total+=service.price_rub;
      if (service.duration_minutes!==item.duration_minutes) changedDuration=true;
    }
    return manual ? {manual:true} : {total,changedDuration,different:total!==preview.total_price_rub};
  }
  function plan(days,rows,ctx) {
    if (!Array.isArray(rows)) throw Error('availability');
    const times=new Map(days.map(d=>[d,new Set()]));
    for (const row of rows) {
      const t=clock(row?.booking_time);
      if (!t || !times.has(row.booking_date)) throw Error('availability');
      times.get(row.booking_date).add(t);
    }
    return days.map(date=>{
      if (date<ctx.today) return {date,label:'Прошло',times:[]};
      if (ctx.off(date)) return {date,label:'Выходной',times:[]};
      const free=ctx.filter(date,[...times.get(date)].sort());
      return {date,label:free.length?'Свободное время':'Нет свободных окон',times:free};
    });
  }
  function mount(root,ctx) {
    const hint=suggest(ctx.history,ctx.today);
    let selected=hint.date, days=[], picked='', seq=0, start=null, disposed=false, checking=false;
    let message='',waiting=false;
    const valid=token=>!disposed && token===seq && root.isConnected && ctx.current();
    function node(tag,text,parent,cls) {
      const e=document.createElement(tag);
      if (cls) e.className=cls;
      e.textContent=text;
      parent.append(e);
      return e;
    }
    const targets=new Map();
    function button(parent,text,fn,disabled=false) {
      const el=node('button',text,parent);
      targets.set(el,text);
      el.type='button'; el.disabled=disabled;
      const token=seq;
      el.onclick=()=>{if(valid(token) && !waiting && !el.disabled && root.contains(el)) fn();};
      return el;
    }
    function render(focus=false) {
      const key=targets.get(document.activeElement);
      targets.clear();
      root.replaceChildren();
      const restore=fallback=>{
        if ((!key && !focus) || !valid(seq)) return;
        const target=[...targets].find(([el,label])=>label===key && !el.disabled)?.[0] || fallback;
        if (target && !target.disabled) target.focus({preventScroll:true});
      };
      const next=ctx.next();
      if (next) {
        node('strong','Уже есть следующая запись',root);
        node('div',format(next.booking_date,{day:'numeric',month:'long',year:'numeric'})+' · '+clock(next.booking_time),root);
        restore(button(root,'Посмотреть запись',()=>ctx.openNext(next)));
        return;
      }
      const tariff=ctx.prices();
      if (tariff.unavailable) {
        const error=node('strong','Услуга недоступна. Проверьте состав визита.',root);
        error.tabIndex=-1;
        restore(error);
        return;
      }
      if (tariff.manual || tariff.changedDuration || tariff.different) {
        const note=node('div','',root,'rw-note');
        if (tariff.different) node('strong','По прайсу '+ctx.money(tariff.total)+' · было '+ctx.money(ctx.total),note);
        if (tariff.manual) node('span','Проверьте индивидуальную стоимость.',note);
        if (tariff.changedDuration) node('span','Длительность изменилась. Для повтора сохранено '+ctx.duration+' мин.',note);
        button(note,'Проверить состав и цену',ctx.editPrice);
      }
      const range=week(selected);
      const head=node('div','',root,'rw-head');
      button(head,'‹',()=>load(iso(number(selected)-7)),range[0]<=ctx.today).setAttribute('aria-label','Предыдущая неделя');
      const title=format(selected,{month:'long',year:'numeric'}).replace(/ г\.$/,'');
      const center=node('div','',head,'rw-month');
      node('strong',title[0].toUpperCase()+title.slice(1),center);
      button(head,'›',()=>load(iso(number(selected)+7))).setAttribute('aria-label','Следующая неделя');
      if (hint.interval) node('small','Обычно через '+hint.interval+' дн.'+(hint.due>=ctx.today?' · '+format(hint.due,{day:'numeric',month:'short'}):''),center);
      const strip=node('div','',root,'rw-days');
      const marks={free:'●',full:'–',off:'×'};
      const legend={free:'Есть окна',full:'Нет окон',off:'Выходной'};
      const visible=new Set();
      let active;
      range.forEach((d,i)=>{
        const day=days.find(x=>x.date===d);
        const el=button(strip,short[i],()=>choose(d),d<ctx.today || checking);
        node('b',String(Number(d.slice(-2))),el);
        if (d.slice(0,7)!==selected.slice(0,7)) node('small',format(d,{month:'short'}),el,'rw-other-month');
        el.setAttribute('aria-pressed',String(d===selected));
        el.setAttribute('aria-label',format(d,{day:'numeric',month:'long',year:'numeric'})+' · '+(day?.label||(checking?'Проверка':'Нет данных')));
        if (d===selected) active=el;
        const kind=!day?'unknown':d<ctx.today?'past':day.times.length?'free':day.label==='Выходной'?'off':'full';
        el.classList.add('rw-'+kind);
        if (marks[kind]) visible.add(kind);
        node('span',marks[kind]||' ',el,'rw-mark').setAttribute('aria-hidden','true');
      });
      if (visible.size) {
        const key=node('div','',root,'rw-legend');
        for (const k of Object.keys(marks)) if (visible.has(k)) {
          const entry=node('span','',key,'rw-'+k);
          node('span',marks[k],entry,'rw-mark').setAttribute('aria-hidden','true');
          node('span',legend[k],entry);
        }
      }
      const day=days.find(x=>x.date===selected);
      const status=node('div',message||format(selected,{day:'numeric',month:'long'})+' · '+(day?.label||'Проверяем…'),root,'rw-status');
      status.setAttribute('role','status');
      const retry=!day && !checking && button(root,'Повторить проверку',()=>load(selected));
      if (day?.times.length) {
        const grid=node('div','',root,'rw-times');
        for (const t of day.times) {
          const el=button(grid,t,()=>pick(t),checking);
          el.setAttribute('aria-pressed',String(t===picked));
          if (hint.preferred===t) {
            el.classList.add('rw-preferred');
            node('small','Привычное',el);
          }
        }
      }
      if (checking && key) {
        status.tabIndex=-1;
        targets.set(status,key);
      }
      restore(checking ? status : retry || active);
    }
    function choose(date) {
      ++seq; selected=date; picked=message=''; checking=false;
      ctx.clear(date);
      render(true);
    }
    async function load(date,initial=false) {
      if (date<ctx.today) date=ctx.today;
      const token=++seq;
      days=[]; selected=date; picked=''; checking=true; message='Проверяем расписание…';
      ctx.clear(date); render();
      if (ctx.next() || ctx.prices().unavailable) {checking=false;return;}
      const range=week(date);
      try {
        const rows=await ctx.available(range[0]<ctx.today?ctx.today:range[0],range[6]);
        if (!valid(token)) return;
        days=plan(range,rows,ctx);
        if (initial && !days.find(d=>d.date===date)?.times.length) {
          const distance=d=>Math.abs(number(d.date)-number(date));
          const nearest=days.filter(d=>d.times.length).sort((a,b)=>distance(a)-distance(b)||b.date.localeCompare(a.date))[0];
          if (nearest) {selected=nearest.date;ctx.clear(selected);}
        }
        message='';
      } catch {
        if (!valid(token)) return;
        message='Не удалось проверить расписание.';
      }
      checking=false; render();
    }
    async function pick(time) {
      const token=++seq;
      picked=''; checking=true; message='Проверяем время…'; render();
      try {
        const ok=await ctx.select(selected,time);
        if (!valid(token)) return;
        if (ok && !ctx.next()) {picked=time;message='Выбрано · '+format(selected,{day:'numeric',month:'long'})+' · '+time;}
        else {
          ctx.clear(selected);
          message='Время не подтверждено. Обновите расписание.';
          days=[];
        }
      } catch {
        if (!valid(token)) return;
        ctx.clear(selected); days=[]; message='Не удалось проверить время.';
      }
      checking=false; render();
    }
    root.ontouchstart=e=>{start=e.touches.length===1?e.touches[0]:null;};
    root.ontouchcancel=()=>{start=null;};
    root.ontouchend=e=>{
      const end=e.changedTouches[0],origin=start; start=null;
      if (!origin || !end || !valid(seq) || waiting || ctx.next()) return;
      const dx=end.clientX-origin.clientX;
      if (Math.abs(dx)<52 || Math.abs(dx)<2*Math.abs(end.clientY-origin.clientY)) return;
      if (dx<0 || week(selected)[0]>ctx.today) load(iso(number(selected)+(dx<0?7:-7)));
    };
    const ready=load(selected,true);
    return {ready,async submit(send) {
      if (waiting || !valid(seq)) return;
      if (ctx.next() || ctx.prices().unavailable) {render();return;}
      if (checking || !picked || !ctx.matches(selected,picked)) {
        message='Выберите доступное время заново.';render();return;
      }
      waiting=true;
      root.inert=true;
      try {await send();}
      finally {
        waiting=false;root.inert=false;
        if (valid(seq) && !ctx.matches(selected,picked)) {picked='';days=[];message='Проверьте время заново.';render();}
      }
    },dispose(){disposed=true;++seq;targets.clear();root.ontouchstart=root.ontouchend=root.ontouchcancel=null;root.replaceChildren();}};
  }
  host.EldionRepeatWeek=Object.freeze({week,suggest,prices,plan,mount});
})(globalThis);

(function(){
  'use strict';
function mountRepeatWeek(form,preview) {
  const api=globalThis.EldionRepeatWeek;
  if (!preview || !api || !form || !navigator.onLine || bookingDeferredMode()) return;
  const sheet=$('#bookingSheet');
  if (!sheet || sheet.hidden || getComputedStyle(sheet).getPropertyValue('--rw-ready').trim()!=='yes') return;
  const source=allBookings.find(b=>b.id===preview.source_booking_id);
  const scope=captureBookingMetadataContext(), editor=bookingEditorRevision;
  const revision=organizationFeatureContextRevision, org=activeClientOrganizationId;
  const owner=currentUser?.id, role=organizationController?.getActiveOrganization?.()?.current_role;
  const phone=normalizePhone(preview.client_phone || source?.client_phone);
  if (!source || !phone || !owner || !org || !PROVIDER_ROLE_KEYS.includes(role)
    || source.organization_id!==org || source.is_imported_history || !bookingCountsAsCompletedVisit(source)
    || normalizePhone(source.client_phone)!==phone || source.performer_id && source.performer_id!==owner) return;
  const today=businessTodayIso();
  const ownerCurrent=()=>scope() && revision===organizationFeatureContextRevision && editor===bookingEditorRevision
    && organizationController?.getActiveOrganization?.()?.id===org
    && organizationController.getActiveOrganization().current_role===role && owner===currentUser?.id;
  const editorCurrent=()=>ownerCurrent()
    && form.isConnected && form===$('#newBookingForm') && !$('#bookingSheet').hidden
    && preview===newBookingRepeatVisit && allBookings.includes(source) && !bookingUsesDemoData()
    && navigator.onLine && !bookingDeferredMode() && (writesAllowed || bookingCreationReady)
    && businessTodayIso()===today;
  const current=()=>editorCurrent() && normalizePhone($('#newBookingPhone').value)===phone;
  if (!current()) return;
  const client=()=>buildClients(false).find(c=>c.phone===phone);
  const next=()=>clientUpcoming(client() || {bookings:[]});
  const history=clientCompletedVisits(client()).filter(b=>b.organization_id===org && !isScheduleBlock(b));
  const root=document.createElement('section');
  root.className='repeat-week';
  root.setAttribute('aria-label','Следующий визит');
  const anchor=$('#newBookingDateTimeSection');
  anchor.before(root);
  let started=false,standard=false,pendingSlots;
  const clear=date=>{
    ++newBookingSlotsRequestId;
    $('#newBookingDate').value=date;
    newBookingTime=newBookingPreferredTime=newBookingHour='';
    newBookingSlots=[];
    newBookingHistoricalMode=false;
    $('#newBookingTimes').replaceChildren();
    updateNewBookingSubmitCaption();
    if (started) caption();
  };
  const matches=(date,t)=>current() && !next() && $('#newBookingDate').value===date && newBookingTime===t
    && newBookingSlots.includes(t) && $('#newBookingService').value===preview.primary_service_id
    && Number($('#newBookingOccurrences').value)===1 && !bookingMoveTimeIsPast(date,t);
  const info=document.createElement('small');
  const master=$('#sidebarName')?.textContent.trim();
  info.textContent=[master,preview.duration_minutes+' мин','Визит '+bookingDateLabel(source.booking_date,{year:true})].filter(Boolean).join(' · ');
  info.className='rw-visit-info';
  root.before(info);
  form.classList.add('has-repeat-week');
  const controller=api.mount(root,{
    current,today,history,next,money,duration:preview.duration_minutes,total:preview.total_price_rub,
    openNext:b=>{if(current() && next()?.id===b.id) openBookingSheet(b.id);},
    prices:()=>api.prices(preview,ownServices),
    editPrice:()=>{
      const details=$('#compactRepeatDetails');
      if (details) details.open=true;
      $('#repeatVisitTotalPrice').focus();
    },
    off:d=>{
      const state=scheduleStateForDate(d);
      return Boolean(state.fullDayOff) || state.weekly?.enabled===false;
    },
    async available(from,to) {
      if (!current()) throw Error('context');
      const result=await getProviderAvailableSlots({p_service:preview.primary_service_id,p_start:from,p_end:to});
      if (!current() || result.error) throw Error('availability');
      return result.data;
    },
    filter:(date,times)=>newBookingGridSlots(times).filter(t=>!bookingMoveTimeIsPast(date,t)
      && !bookingPlacementIssue({id:'new-booking-candidate',duration_minutes:preview.duration_minutes},
        date,minutesFromTime(t),{respectAutomaticBreakReleases:true})),
    clear,matches,
    async select(date,t) {
      if (!current() || next()) return false;
      clear(date);
      newBookingPreferredTime=t;
      const loading=loadNewBookingSlots();
      const id=pendingSlots=newBookingSlotsRequestId;
      try {await loading;} finally {if (pendingSlots===id) pendingSlots=undefined;}
      if (standard || closed || id!==newBookingSlotsRequestId || !current() || !matches(date,t)) return false;
      caption();
      $('#newBookingSheetTitle').textContent='Следующий визит';
      return true;
    }
  });
  $('#newBookingSheetTitle').textContent='Следующий визит';
  const restoreStandard=()=>{
    if (standard || closed || !editorCurrent()) return;
    standard=true;
    controller.dispose();
    form.classList.remove('has-repeat-week');
    root.remove();
    info.remove();
    $('#newBookingSheetTitle').textContent='Повторная запись';
    clear($('#newBookingDate').value);
    const loading=loadNewBookingSlots();
    pendingSlots=newBookingSlotsRequestId;
    loading.catch(()=>{
      if (!closed && editorCurrent() && pendingSlots===newBookingSlotsRequestId)
        showFormError('#newBookingError','Не удалось загрузить время. Проверьте дату и повторите попытку.');
    }).finally(()=>{
      pendingSlots=undefined;
      observer.disconnect();
      window.removeEventListener(resetEvent,reset);
    });
  };
  form.addEventListener('change',()=>{
    if (Number($('#newBookingOccurrences').value)>1 || normalizePhone($('#newBookingPhone').value)!==phone) restoreStandard();
  });
  form.removeEventListener('submit',createNewBooking);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if (closed || !ownerCurrent() || form!==$('#newBookingForm') || !form.isConnected || sheet.hidden) return;
    if (standard) return createNewBooking(event);
    if (!current()) {
      showFormError('#newBookingError','Проверьте подключение, клиента и доступ. Откройте повтор заново.');
      return;
    }
    void controller.submit(()=>createNewBooking(event));
  });
  const resetEvent='minuta:provider-session-reset';
  let closed=false;
  function reset(){
    if (closed) return;
    closed=true;
    if (pendingSlots===newBookingSlotsRequestId) ++newBookingSlotsRequestId;
    observer.disconnect();
    window.removeEventListener(resetEvent,reset);
    controller.dispose();
    if (form.isConnected && form===$('#newBookingForm')) {
      if (!sheet.hidden) closeBookingSheet();
      if (form===$('#newBookingForm')) form.remove();
    }
  }
  const observer=new MutationObserver(()=>{
    if (!form.isConnected || form!==$('#newBookingForm') || sheet.hidden || !ownerCurrent()) reset();
  });
  observer.observe(sheet,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
  window.addEventListener(resetEvent,reset);
  function caption(){
    if (!current() || standard || closed) return;
    const submit=$('#newBookingSubmit');
    if (!submit || form.dataset.creationUncertain || submit.getAttribute('aria-busy')==='true') return;
    submit.textContent=newBookingTime ? 'Записать · '+bookingDateLabel($('#newBookingDate').value)+' · '+newBookingTime : 'Выберите время';
  }
  started=true;
  caption();
  controller.ready.then(()=>{
    if (!current() || closed || standard) return;
    const focus=document.activeElement;
    if (focus===document.body || !focus?.isConnected)
      root.querySelector('button[aria-pressed=true],button:not(:disabled)')?.focus({preventScroll:true});
  });
  return controller;
}
self.proWeek=()=>newBookingRepeatVisit && mountRepeatWeek($('#newBookingForm'),newBookingRepeatVisit);
})();
