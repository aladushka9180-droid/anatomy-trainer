/* Presentation adapter over the personal journal. Booking actions stay with provider.js. */
(() => {
  'use strict';
  const one = (selector, root = document) => root.querySelector(selector);
  const dashboard = one('#dashboard');
  const panel = one('[data-provider-panel="bookings"]');
  const board = one('#providerBookings');
  const card = panel && one('.schedule-card', panel);
  const prefs = window.PrimeTimeNewBookingCard;
  if (!dashboard || !board || !card || !prefs?.installLookPicker || one('#scheduleLookButton')) return;
  const create = (tag, cls, content) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (content !== undefined) node.textContent = content;
    return node;
  };
  const button = (title, label, action) => {
    const el = create('button', '', title);
    el.type = 'button';
    if (label) el.setAttribute('aria-label', label);
    el.addEventListener('click', action);
    return el;
  };
  function offset(iso, days) {
    const cursor = parseLocalIsoDate(iso);
    cursor.setDate(cursor.getDate() + days);
    return localIsoDate(cursor);
  }
  function fmt(iso, options) {
    return parseLocalIsoDate(iso).toLocaleDateString('ru-RU', options);
  }
  const shortDate = iso => fmt(iso, {day:'numeric', month:'short'}).replace('.', '');
  const duration = n => [n >= 60 ? Math.floor(n / 60)+' ч' : '', n % 60 ? n % 60+' мин' : ''].filter(Boolean).join(' ') || '0 мин';

  const dialog = create('dialog');
  dialog.id = 'scheduleLookChoices';
  dialog.setAttribute('aria-labelledby', 'bppLookTitle');
  dialog.innerHTML = '<header><h2 id="bppLookTitle">Оформление</h2><button type="button" aria-label="Закрыть">×</button></header>';
  const tools=one('#providerTopbarTools');
  const opener = button('Оформление', 'Оформление расписания', () => {
    if(tools?.open){tools.open=false;one('summary',tools).focus();}
    dialog.showModal();
  });
  opener.id = 'scheduleLookButton';
  opener.setAttribute('aria-haspopup','dialog');
  opener.setAttribute('aria-controls',dialog.id);
  opener.insertAdjacentHTML('afterbegin',uiIcon('settings'));
  const mobile = matchMedia('(max-width:760px)');
  function placeButton(){
    opener.removeAttribute('role');
    if (mobile.matches) card.before(opener);
    else one('.view-title-actions',panel).prepend(opener);
  }
  placeButton();
  mobile.addEventListener('change',placeButton);
  document.body.append(dialog);
  prefs.installLookPicker(dialog, 'quickBookingLook');
  one('header button',dialog).onclick = () => dialog.close();
  dialog.addEventListener('click', event => {
    if (event.target.closest('button[data-booking-look]')) dialog.close();
  });
  const themes = button('Все темы и компоновки', '', () => { dialog.close(); openProviderAppearanceSettings(); });
  themes.className='bpp-link';
  dialog.append(themes);

  const side = create('aside');
  side.id='bppSide';
  side.hidden=true;
  side.setAttribute('aria-label','Выбранный день');
  side.innerHTML='<section id="bppSummary" aria-label="Итоги дня"></section><div id="bppMini"></div><section id="bppFree"></section>';
  card.append(side);
  const summary=one('#bppSummary'), mini=one('#bppMini'), free=one('#bppFree');
  const dateTitle=create('span','bpp-date-title');
  one('.schedule-date-picker',card).append(dateTitle);
  const dateInput=one('#scheduleDatePicker');
  dateInput.addEventListener('click',event=>{
    if(mobile.matches || !personalContext() || !dateInput.showPicker)return;
    try { dateInput.showPicker();event.preventDefault(); } catch { /* Leave the native date control available. */ }
  });
  const periodInfo=create('span','bpp-period-info');
  one('.schedule-toolbar>div',card).append(periodInfo);
  const compact = matchMedia('(min-width:1160px)');
  const sidebar=one('.provider-sidebar'), bar=one('.provider-topbar');
  const home=document.createComment('schedule header');
  bar.before(home);
  const actions=one('.view-title-actions',panel);
  const collapse=button('','Свернуть меню',()=>{
    folded=!dashboard.classList.contains('bpp-folded');
    try { localStorage.setItem('eldion-pro:fold-nav',String(folded)); } catch {}
    arrangeHeader(true);
    queueSize();
  });
  let folded;
  try {
    const saved=localStorage.getItem('eldion-pro:fold-nav');
    if(saved!==null)folded=saved==='true';
  } catch {}
  collapse.id='bppFold';
  collapse.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M9 4v16m6-11-3 3 3 3"/></svg>';
  one('.provider-brand',sidebar).append(collapse);
  const messageIcon=one('[data-provider-view="messages"] .nav-icon',sidebar);
  messageIcon?.insertAdjacentHTML('beforeend','<svg class="bpp-chat" aria-hidden="true" viewBox="0 0 24 24"><path d="M20 11.5a8 8 0 0 1-8 8 9 9 0 0 1-3.7-.8L4 20l1.2-4.1A8 8 0 1 1 20 11.5Z"/><path d="M8.5 10h7m-7 3.5h4"/></svg>');
  const chat=one('.bpp-chat',sidebar);
  const mobileNav=one('.provider-mobile-nav');
  if(chat&&mobileNav){
    const updateChat=()=>{
      const entry=one('[data-provider-view="messages"]',mobileNav);
      if(entry&&!one('.bpp-chat',entry))entry.prepend(chat.cloneNode(true));
    };
    updateChat();
    new MutationObserver(updateChat).observe(mobileNav,{childList:true});
  }
  const waitIcon=one('[data-provider-view="waitlist"] .nav-icon',sidebar);
  waitIcon?.insertAdjacentHTML('beforeend','<svg class="bpp-chat" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h14M5 21h14M7 3v3c0 3 3 4 5 6-2 2-5 3-5 6v3m10 0v-3c0-3-3-4-5-6 2-2 5-3 5-6V3M8 7h8"/></svg>');
  const clock=one('#currentTimeLabel');
  const minute=create('time','bpp-minute');
  clock.after(minute);
  function readMinute(){
    const text=clock.textContent.slice(0,5);
    if(minute.textContent!==text)minute.textContent=text;
  }
  readMinute();
  new MutationObserver(readMinute).observe(clock,{characterData:true,subtree:true,childList:true});
  const pinned=matchMedia('(min-width:981px)');
  function arrangeHeader(personal){
    const active=personal && !mobile.matches;
    const fold=active && (folded ?? !pinned.matches);
    dashboard.classList.toggle('bpp-folded',fold);
    collapse.title=fold?'Развернуть меню':'Свернуть меню';
    collapse.setAttribute('aria-label',collapse.title);
    collapse.setAttribute('aria-expanded',String(!fold));
    for(const entry of sidebar.querySelectorAll('.provider-nav button,.sidebar-bottom a,.provider-feedback-link')){
      if(fold && !entry.title){entry.title=entry.querySelector('span:last-of-type')?.textContent.trim()||entry.textContent.trim();entry.dataset.bppHint='';}
      else if(!fold && entry.hasAttribute('data-bpp-hint')){entry.removeAttribute('title');delete entry.dataset.bppHint;}
    }
    if(active){
      if(bar.parentElement!==actions)actions.prepend(bar);
    }else if(bar.parentElement===actions)home.after(bar);
    if(personal){
      if(!tools.contains(opener)){
        opener.setAttribute('role','menuitem');
        one('#providerTopbarToolsMenu').prepend(opener);
      }
    }else{
      if(tools.contains(opener)){opener.removeAttribute('role');placeButton();}
    }
  }
  pinned.addEventListener('change',()=>arrangeHeader(personalContext()));
  // Match the native Organization → Sales → Certificates entry and its permissions.
  const certificatePanel=one('#certificateDesignerPanel');
  const certificateNav=one('[data-section-target="certificateDesignerPanel"]');
  function canOpenCertificate(){
    return certificateNav && !certificateNav.disabled && !certificateNav.hidden &&
      certificateNav.getAttribute('aria-disabled')!=='true' &&
      organizationController?.getActiveOrganization()?.id && currentUser?.id;
  }
  const certificate=button('Оформить сертификат','',async()=>{
    if(!personalContext() || !canOpenCertificate() || certificate.disabled)return;
    const generation=sessionGeneration, user=currentUser.id, org=organizationController.getActiveOrganization().id;
    const current=()=>sessionIsCurrent(user,generation) && dashboard.dataset.activeView==='organization' &&
      organizationController?.getActiveOrganization()?.id===org && canOpenCertificate();
    certificate.disabled=true;
    try {
      await setProviderView('organization')?.updateCallbackDone;
      if(!current())return;
      scrollToProviderSection(certificateNav);
      await activateOrganizationSectionFeature(certificatePanel,{retry:true});
      if(!current() || certificatePanel.closest('[inert]') || certificatePanel.hidden)return;
      one('[data-tab="create"][aria-selected="false"]',certificatePanel)?.click();
      // Only a previously issued record needs the native "New" action. Keep editable drafts.
      const fresh=one('[data-new]',certificatePanel);
      if(fresh && !fresh.hidden && !fresh.disabled)fresh.click();
    } catch {
      if(current())notify('Не удалось открыть сертификаты. Попробуйте ещё раз.');
    } finally { certificate.disabled=false; }
  });
  certificate.id='bppCertificate';
  certificate.hidden=true;
  certificate.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="4" rx="1.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7M12 8v13M12 8C11 1 4 2 6 6c1 2 4 2 6 2Zm0 0c1-7 8-6 6-2-1 2-4 2-6 2Z"/></svg>');
  const arrow=create('span','','›');
  arrow.setAttribute('aria-hidden','true');
  certificate.append(arrow);
  side.append(certificate);
  function syncCertificate(){
    certificate.hidden=side.hidden || !compact.matches || calendarView!=='day' || !canOpenCertificate();
  }
  if(certificateNav)new MutationObserver(syncCertificate).observe(certificateNav,{attributes:true,attributeFilter:['hidden','disabled','aria-disabled']});

  // Scale at the renderer's source so hit testing, drag, keyboard and current time
  // all continue using the same minute-to-pixel conversion.
  const scaleKey='eldion-pro:fit-day:v1';
  let fit=true, fitFrame=0;
  try { fit=localStorage.getItem(scaleKey)!=='off'; } catch {}
  const fitDay=button('Весь день','',()=>{
    fit=!fit;
    try { localStorage.setItem(scaleKey,fit?'on':'off'); } catch {}
    sizeDay();
  });
  fitDay.id='bppFitDay';
  fitDay.hidden=true;
  fitDay.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h16M4 21h16M8 9l4-4 4 4M8 15l4 4 4-4M12 5v14"/></svg>');
  one('.journal-mode-toggle',card).before(fitDay);
  // The mobile layout returns the same button to the title when it exits.
  new MutationObserver(()=>{
    if(!mobile.matches && personalContext() && !tools.contains(opener))arrangeHeader(true);
  }).observe(actions,{childList:true});
  // One shared scale per hour. Short visits expand only the hours they touch.
  // The inverse is used by creation, drag and the weekly pointer guide.
  const daily={budget:Infinity}, weekly={budget:Infinity};
  function axis(start,end,base,rows){
    const week=rows instanceof Map, scale=week?weekly:daily;
    scale.axis=null;
    if(!personalContext() || (week?calendarView!=='week'||mobile.matches:calendarView!=='day'))return;
    const phone=mobile.matches;
    const step=phone?Math.max(0,parseFloat(getComputedStyle(document.body).getPropertyValue('--provider-text-step'))||0):0;
    const space=week?34:phone?40+3*step:40;
    const regular=week?66:76;
    // Fit weeks by actual occupied minutes. A lone short visit should
    // not magnify the rest of the hour in every column.
    const unit=week&&fit?1:60;
    const floor=Array(Math.ceil((end-start)/unit)).fill(unit===1?10:week?34:38);
    const spans=[];
    let mobileFloor=75;
    for(const group of week?rows.values():[rows]){
      const sorted=[...group].sort((a,b)=>minutesFromTime(a.booking_time)-minutesFromTime(b.booking_time));
      sorted.forEach((item,i)=>{
        const t=minutesFromTime(item.booking_time);
        const duration=Number(item.duration_minutes||item.services?.duration_minutes||60);
        if(phone&&duration>1&&duration<=30&&!item.automatic_break&&!isScheduleBlock(item))
          mobileFloor=Math.max(mobileFloor,(34+3*step)*60/duration);
        const gap=Math.min(duration,i+1<sorted.length?minutesFromTime(sorted[i+1].booking_time)-t:end-t);
        if(gap<=1)return; // the native renderer stacks minute notes separately
        if(unit===1){spans.push([t-start,gap]);return;}
        for(let h=Math.max(0,Math.floor((t-start)/unit));h<floor.length&&start+h*unit<t+gap;h++)
          floor[h]=Math.max(floor[h],Math.ceil(space*60/Math.max(5,gap)));
      });
    }
    if(unit===1){
      // Short visits across the week can already give a longer one enough
      // room. Share those pixels before adding any more to the same hour.
      const reserve=(from,length,pixels)=>{
        const a=Math.max(0,Math.floor(from)), b=Math.min(floor.length,Math.ceil(from+length));
        if(b<=a)return;
        let deficit=pixels*60;
        for(let i=a;i<b;i++)deficit-=floor[i];
        if(deficit>0)for(let i=a;i<b;i++)floor[i]+=deficit/(b-a);
      };
      spans.sort((a,b)=>a[1]-b[1]).forEach(([from,length])=>reserve(from,length,space));
      for(let i=0;i<floor.length;i+=60)reserve(i,60,28);
    }
    const zoom=phone?Math.max(1,base/mobileFloor):1;
    const total=level=>floor.reduce((n,min,i)=>n+Math.max(level,min)*Math.min(unit,end-start-i*unit)/60,0);
    function levelFor(budget){
      if(phone)return 75;
      if(!fit)return Math.max(regular,...floor);
      let level=regular;
      while(level>0&&total(level)>budget)level--;
      return level;
    }
    const level=levelFor(scale.budget);
    const stops=[0];
    for(const min of floor)stops.push(stops.at(-1)+Math.max(level,min)*zoom*unit/60);
    const y=t=>{
      const hour=(t-start)/unit, i=Math.min(floor.length-1,Math.max(0,Math.floor(hour)));
      return stops[i]+(hour-i)*(stops[i+1]-stops[i]);
    };
    y.minute=px=>{
      let i=0, hi=floor.length;
      while(hi-i>1){
        const mid=(i+hi)>>1;
        if(stops[mid]<=px)i=mid;
        else hi=mid;
      }
      return start+unit*(i+(px-stops[i])/(stops[i+1]-stops[i]))+1e-7;
    };
    y.adaptive=stops.some((v,i)=>i&&Math.abs(v-i*stops[1])>.01);
    scale.target=budget=>total(levelFor(budget));
    scale.axis=y;
    return y;
  }
  if(window.PrimeTimeScheduleGrid)window.PrimeTimeScheduleGrid.axis=axis;
  // Split only intersecting cards. Keep the time axis and existing minute offsets.
  if(window.PrimeTimeScheduleGrid)window.PrimeTimeScheduleGrid.splitOverlaps = entries => {
    const ends = [], group = [];
    function finish() {
      const count = ends.length;
      if (count > 1) for (const [entry, column] of group) {
        const left = 100 * column / count;
        const right = 100 * (count - column - 1) / count;
        entry.laneStyle = 'left:calc(' + left + '% + 4px)!important;right:calc(' + right + '% + 3px)!important;width:auto!important;';
      }
      group.length = ends.length = 0;
    }
    for (const entry of [...entries].sort((a,b) => a.visualTop - b.visualTop || a.index - b.index)) {
      if (ends.every(end => end <= entry.visualTop)) finish();
      const available = ends.findIndex(end => end <= entry.visualTop);
      const column = available < 0 ? ends.length : available;
      ends[column] = entry.visualTop + entry.height;
      group.push([entry, column]);
    }
    finish();
  };
  function sizeDay(){
    const week=calendarView==='week';
    const stage=week?one('.calendar-week-axis',three?threeGrid:board):one('.timeline-stage',board);
    const active=window.PrimeTimeScheduleGrid?.axis && !mobile.matches && personalContext() &&
      (week || calendarView==='day') && journalMode==='timeline' && stage;
    fitDay.hidden=!active;
    fitDay.setAttribute('aria-pressed',String(fit));
    fitDay.title=fit?'Вернуть равномерную шкалу':'Уместить рабочий день на экране';
    // Leaving the journal hides the day, it does not invalidate its time axis.
    if(!stage||dashboard.hidden||dashboard.dataset.activeView!=='bookings')return;
    if(mobile.matches&&!week&&calendarView==='day'&&window.PrimeTimeScheduleGrid?.axis&&Boolean(personalContext())!==Boolean(stage.axis)){renderBookings();return;}
    if(mobile.matches||teamCalendarController?.isTeamMode)return;
    const scale=week?weekly:daily;
    const natural=week?parseFloat(stage.parentElement.style.getPropertyValue('--calendar-week-height')):Number(stage.dataset.timelineNaturalHeight);
    if(!natural||!scale.axis&&!active)return;
    if(active){
      scale.budget=document.documentElement.clientHeight-stage.getBoundingClientRect().top-window.scrollY-24;
      const target=scale.target?.(scale.budget);
      const limited=fit&&target>scale.budget+1;
      fitDay.classList.toggle('bpp-limited',limited);
      fitDay.classList.toggle('bpp-adaptive',fit&&!!scale.axis?.adaptive);
      const caption=limited?'Обзор ↕':fit&&scale.axis?.adaptive?'Весь день · авто':'Весь день';
      if(fitDay.lastChild.nodeValue!==caption)fitDay.lastChild.nodeValue=caption;
      if(limited)fitDay.title='Коротким записям нужна прокрутка. Вернуть равномерную шкалу';
      else if(fit&&scale.axis?.adaptive)fitDay.title='Часы с короткими визитами расширены. Вернуть равномерную шкалу';
      if(scale.axis&&Math.abs(natural-target)<.1)return;
    }
    if(timelineBookingDrag || timelineMovePending || timelineMoveConfirmationPending || scheduleDaySwipe?.active)return;
    if(three)refresh();
    else renderBookings();
  }
  function queueSize(){
    if(!fitFrame)fitFrame=requestAnimationFrame(()=>{fitFrame=0;sizeDay();});
  }
  window.addEventListener('resize',queueSize);
  if(window.ResizeObserver){
    const resize=new ResizeObserver(queueSize);
    for(const node of dashboard.querySelectorAll('.provider-topbar,.schedule-view-title,.schedule-context,#teamCalendarToolbar'))resize.observe(node);
  }
  let three=false, cursor='', lastDate='', pending=0, revision=0, cacheKey='', timer;
  const threeGrid=create('div','provider-bookings calendar-overview calendar-overview-week');
  threeGrid.id='bppThreeGrid';
  threeGrid.hidden=true;
  board.after(threeGrid);
  const threeButton=button('3 дня', '3 дня', () => {
    three=true;
    setCalendarView('week');
    refresh();
  });
  threeButton.id='bppThree';
  one('.calendar-view-toggle [data-calendar-view="day"]',card).after(threeButton);
  card.addEventListener('click',event=>{
    if(!three)return;
    const shift=event.target.closest('[data-date-shift]');
    if(shift) {
      event.stopPropagation();
      selectScheduleDate(offset(selectedDate,3*Number(shift.dataset.dateShift)));
      return;
    }
    if(event.target.closest('[data-calendar-view],[data-calendar-open-date],[data-date-today]')){
      three=false;
      schedule();
    }
  },true);

  function renderMini(rows, selected) {
    const month = cursor || selected.slice(0,7)+'-01';
    const first = offset(month, -((parseLocalIsoDate(month).getDay()+6)%7));
    const today = businessTodayIso();
    const counts=new Map();
    for(const row of rows) if(!isScheduleBlock(row))counts.set(row.booking_date,(counts.get(row.booking_date)||0)+1);
    const head=create('div','bpp-row');
    const move = step => {
      const dt=parseLocalIsoDate(month);
      dt.setMonth(dt.getMonth()+step);
      cursor=localIsoDate(dt);
      renderMini(rows,selected);
      one(step<0?'button:first-child':'button:last-child',mini).focus({preventScroll:true});
    };
    head.append(button('‹','Предыдущий месяц',()=>move(-1)),create('strong','',fmt(month,{month:'long',year:'numeric'}).replace(/ г\.$/,'')),button('›','Следующий месяц',()=>move(1)));
    const grid=create('div','bpp-month');
    for(const wd of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'])grid.append(create('small','',wd));
    const dayName=new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long'});
    for(let i=0;i<42;i++){
      const iso=offset(first,i);
      if(i>=28&&i%7===0&&iso.slice(0,7)!==month.slice(0,7))break;
      const day=button(String(Number(iso.slice(-2))),dayName.format(parseLocalIsoDate(iso))+(counts.has(iso)?', записей '+counts.get(iso):''),()=>{
        three=false;
        cursor='';
        setCalendarView('day');
        selectScheduleDate(iso);
      });
      day.dataset.day=iso;
      day.classList.toggle('outside',iso.slice(0,7)!==month.slice(0,7));
      day.classList.toggle('marked',counts.has(iso));
      day.setAttribute('aria-pressed',String(iso===selected));
      if(iso===today)day.setAttribute('aria-current','date');
      grid.append(day);
    }
    mini.replaceChildren(head,grid);
  }

  function occupancy(iso,items) {
    const visits=items.filter(row=>!isScheduleBlock(row));
    const counted=visits.filter(row=>bookingStatusClass(row)!=='no-show');
    const shift=scheduleStateForDate(iso);
    const weekly=shift.weekly;
    let capacity=0, used=0;
    if(shift.working&&weekly){
      const start=minutesFromTime(weekly.start_time),end=minutesFromTime(weekly.end_time);
      const busy=counted.map(row=>{
        const a=minutesFromTime(row.booking_time);
        return [a,a+Number(row.duration_minutes||row.services?.duration_minutes||0)];
      });
      const closed=(globalThis.providerDayRuntime?.closures(iso,daysOff)||daysOff).filter(row=>row.off_date===iso&&!row.all_day).map(row=>[minutesFromTime(row.start_time),minutesFromTime(row.end_time)]);
      if(weekly.break_start&&weekly.break_end)closed.push([minutesFromTime(weekly.break_start),minutesFromTime(weekly.break_end)]);
      const inside=(n,intervals)=>intervals.some(([a,b])=>n>=a&&n<b);
      for(let m=start;m<end&&m<1440;m++)if(!inside(m,closed)){
        capacity++;
        if(inside(m,busy))used++;
      }
    }
    return {capacity,used,visits,counted,shift,weekly};
  }
  function renderSummary(iso,items) {
    const {capacity,used,visits,counted,shift,weekly}=occupancy(iso,items);
    const value=counted.reduce((sum,row)=>sum+Number(reportServiceValue(row)||0),0);
    const hours=shift.working&&weekly?[weekly.start_time,weekly.end_time].map(t=>String(t).slice(0,5)).join(' – '):'';
    if(calendarView==='day')periodInfo.textContent=hours;
    const head=create('div','bpp-row');
    head.append(create('strong','','Итоги дня'),create('small','',shortDate(iso)));
    const metrics=create('div','bpp-metrics');
    for(const [label,amount,tip] of [['Записи',visits.length,'Записи без отмен и перерывов'],['Загрузка',capacity?Math.round(used*100/capacity)+'%':'—','Доля рабочих минут с визитами'],['Прогноз',money(value),'Стоимость визитов без отмен и неявок. Оплаты учитываются в статистике.']]){
      const group=create('div');
      group.title=tip;
      group.append(create('b','',String(amount)),create('small','',label));
      metrics.append(group);
    }
    summary.replaceChildren(head,metrics);
    if(capacity){
      const track=create('div','bpp-load');
      track.setAttribute('aria-hidden','true');
      track.append(create('i'));
      track.firstChild.style.width=(100*used/capacity)+'%';
      summary.append(track);
    }
  }

  // Reuse a single same-scope read across quick section switches only.
  let recentWindows;
  function clearWindows() {
    clearTimeout(timer);
    revision++;
    cacheKey='';
    free.replaceChildren();
  }
  function windowsFor(iso,items) {
    if(!compact.matches||iso<businessTodayIso()||calendarView!=='day') {clearWindows();return;}
    const organization=organizationController?.getActiveOrganization();
    const org=organization?.id;
    const key=JSON.stringify([iso,sessionGeneration,currentUser?.id,org,bookingCreationReady,bookingsSnapshotFromCache,navigator.onLine,
      organization?.current_role,organization?.locations,typeof providerBookingRenderRevision==='number'?providerBookingRenderRevision:0,
      scheduleStateForDate(iso),items.map(i=>[i.id,i.booking_time,i.duration_minutes,i.status])]);
    if(cacheKey===key)return;
    const same = recentWindows?.key===key;
    const previous = same ? free.querySelector('.bpp-windows') : null;
    if(!same || performance.now()-recentWindows.at>15000)recentWindows=null;
    clearWindows();
    cacheKey=key;
    const ticket=revision;
    const header=create('div','bpp-row');
    const refreshButton=button('Обновить','Обновить свободное время',()=>{recentWindows=null;cacheKey='';refresh();});
    header.append(create('strong','','Свободное время'),refreshButton);
    const list=create('div','bpp-windows');
    const share=button('Поделиться окнами','',()=>one('#openFreeSlots').click());
    share.className='bpp-share';
    const wait=button('Лист ожидания','',()=>setProviderView('waitlist'));
    wait.className='bpp-link';
    wait.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>');
    wait.append(create('span','',one('#waitlistBadge:not([hidden])')?.textContent||'›'));
    free.replaceChildren(header,list,share,wait);
    const message=text=>list.replaceChildren(create('small','',text));
    if(!navigator.onLine||!bookingCreationReady||bookingsSnapshotFromCache){message('Доступно после синхронизации');return;}
    if(!scheduleStateForDate(iso).working){message('Выходной');return;}
    list.setAttribute('aria-busy','true');
    if(previous?.querySelector('button')){
      // Keep only the preview. Old handlers must never book a stale slot.
      for(const row of previous.querySelectorAll('button')){
        const preview=row.cloneNode(true);
        preview.disabled=true;
        list.append(preview);
      }
    }else message('Проверяем свободное время…');
    timer=setTimeout(async()=>{
      const read=recentWindows ??= {key,at:performance.now(),
        promise:Promise.resolve().then(()=>window.MinutaProviderAssistant.findGeneralAvailability({date:iso})).catch(()=>null)};
      const result=await read.promise;
      if(!result?.ok && recentWindows===read)recentWindows=null;
      if(ticket!==revision||!personalContext()||selectedDate!==iso||org!==organizationController?.getActiveOrganization()?.id)return;
      list.removeAttribute('aria-busy');
      if(!result?.ok){
        message(result?.reason==='location_required'?'Выберите филиал в разделе «Свободные окна».':'Не удалось проверить окна');
        share.textContent='Открыть свободные окна';
        return;
      }
      if(!result.windows.length){message('Свободных окон нет');return;}
      list.replaceChildren();
      const total=result.windows.reduce((sum,w)=>sum+Number(w.durationMinutes),0);
      if(total>0)header.firstChild.append(create('small','bpp-total',' · '+duration(total)));
      for(const win of result.windows){
        const title=win.startTime+' – '+win.endTime;
        const start=Math.ceil(minutesFromTime(win.startTime)/NEW_BOOKING_GRID_MINUTES)*NEW_BOOKING_GRID_MINUTES;
        const row=button('','Свободно '+title+'. Начать в '+timeFromMinutes(start),()=>{
          if(ticket!==revision||!personalContext()||selectedDate!==iso||org!==organizationController?.getActiveOrganization()?.id)return;
          if(start>=minutesFromTime(win.endTime)||bookingMoveTimeIsPast(iso,timeFromMinutes(start))){
            recentWindows=null;cacheKey='';refresh();notify('Уточните доступное время в расписании.');return;
          }
          openTimelineBookingAtTime(timeFromMinutes(start),iso);
        });
        row.append(create('span','',title),create('small','',duration(win.durationMinutes)),create('span','','+'));
        if(start!==minutesFromTime(win.startTime)&&start<minutesFromTime(win.endTime)){
          row.title='Начать в '+timeFromMinutes(start);
          row.firstChild.append(create('small','bpp-start',row.title));
        }
        if(start>=minutesFromTime(win.endTime)){
          row.disabled=true;row.title='В этом промежутке нет начала по сетке записи';row.lastChild.textContent='';
          row.setAttribute('aria-label',title+'. '+row.title);
        }
        list.append(row);
      }
    },recentWindows?0:80);
  }

  // Enhance native buttons, including filtered lists, without changing their actions.
  const glyphs={
    confirmed:'M6 12l4 4 8-8', visited:'M4 12l4 4 8-8m-4 8 6-6',
    'no-show':'M9 9l6 6m0-6-6 6', cancelled:'M8 12h8', 'needs-result':'M12 7v6m0 3v.1'
  };
  function compactName(label){
    if(!label||label.childElementCount||label.dataset.bppFull)return;
    const full=label.textContent.trim(), parts=full.split(/\s+/);
    if(parts.length<2||full.length<14||parts[1].length<2)return;
    label.dataset.bppFull=full;
    label.textContent=parts[0]+' '+Array.from(parts[1])[0]+'.';
    if(label.classList.contains('timeline-client-name'))label.title=full;
  }
  function decorateVisits(root,items){
    const map=new Map(items.map(row=>[String(row.id),row]));
    for(const el of root.querySelectorAll('.timeline-booking[data-open-booking],.provider-booking-open[data-open-booking]')){
      const row=map.get(el.dataset.openBooking);
      if(!row||row.is_imported_history||isScheduleBlock(row))continue;
      if(el.classList.contains('bpp-short'))compactName(one('.timeline-client-name',el));
      if(el.classList.contains('timeline-booking'))addActions(el,row);
      const visit=one('.booking-client-visit.is-new,.timeline-client-visit.is-new',el);
      if(visit?.textContent==='Новый · 1-й визит'){
        visit.dataset.bppVisit=visit.textContent;
        visit.textContent='1-й визит';
      }
      const status=one('.booking-status,.timeline-booking-status:not(.timeline-booking-status-icon)',el);
      if(status&&!one('.bpp-status',status)){
        const key=bookingStatusClass(row);
        const path=Object.hasOwn(glyphs,key)?glyphs[key]:'M12 7v5l3 2';
        status.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" class="bpp-status" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="'+path+'"/></svg>');
      }
      if(el.classList.contains('provider-booking-open')&&!one('.bpp-amount',el)){
        const amount=create('span','bpp-amount',money(reportServiceValue(row)));
        el.append(amount);
        if(status)el.append(status);
      }
    }
  }
  function decorateList(){
    const active=personalJournal()&&board.classList.contains('schedule-list');
    board.classList.toggle('bpp-list',active);
    if(active)decorateVisits(board,bookingSourceItems());
    else for(const amount of board.querySelectorAll('.bpp-amount')){
      const el=amount.parentElement;
      const status=one(':scope>.booking-status',el);
      if(status)one('.provider-booking-signals',el)?.prepend(status);
      amount.remove();
    }
  }

  const weekInfo=new WeakMap();
  function decorateWeek(root,rows){
    const grid=one('.calendar-week-timeline-grid',root);
    if(!grid)return;
    for(const label of grid.querySelectorAll('.calendar-week-time.is-half')){
      const top=parseFloat(label.style.top);
      label.hidden=top-parseFloat(label.previousElementSibling?.style.top)<14||
        parseFloat(label.nextElementSibling?.style.top)-top<14;
    }
    for(const label of grid.querySelectorAll('.calendar-week-booking.is-compact:not(.is-block):not(.is-imported-history) small'))
      compactName(label);
    const heads=[...grid.querySelectorAll('[data-calendar-open-date]')];
    const cols=grid.querySelectorAll('.calendar-week-day-stage');
    const days=heads.map(h=>h.dataset.calendarOpenDate);
    const byDate=new Map(days.map(d=>[d,rows.filter(r=>r.booking_date===d)]));
    const {start,end}=calendarWeekTimelineBounds(days.map(d=>parseLocalIsoDate(d)),byDate);
    heads.forEach((head,i)=>{
      const iso=days[i], col=cols[i], shift=scheduleStateForDate(iso), hours=shift.weekly;
      const on=shift.working&&hours;
      const label=on?[hours.start_time,hours.end_time].map(t=>t.slice(0,5)).join('–'):'Выходной';
      const count=col.querySelectorAll('.calendar-week-booking:not(.is-block)').length;
      if(!one('.bpp-shift',head)){
        head.dataset.bppLabel=head.getAttribute('aria-label');
        const sub=create('span','bpp-shift',label);
        head.append(sub);
        if(count)head.append(create('b','bpp-count',String(count)));
        head.setAttribute('aria-label',head.getAttribute('aria-label')+'. '+label+'. Записей '+count);
      }
      if(on&&!one('.bpp-day-load',head)){
        const {capacity,used}=occupancy(iso,byDate.get(iso));
        if(capacity){
          const load=Math.round(100*used/capacity)+'%';
          const meter=create('i','bpp-day-load');
          meter.style.setProperty('--busy',load);
          head.append(meter);
          head.setAttribute('aria-label',head.getAttribute('aria-label')+'. Загрузка '+load);
        }
      }
      col.axis=weekly.axis;
      if(weekly.axis&&!one('.bpp-rule',col)){
        for(let m=start+30;m<end;m+=30){
          const line=create('i','bpp-rule'+(m%60?' half':''));
          line.style.top=weekly.axis(m)+'px';
          col.append(line);
        }
        const marker=one('[data-schedule-now-marker]',col);
        if(marker&&!marker.hidden)marker.style.top=weekly.axis(businessClock().minutes)+'px';
      }
      head.classList.toggle('bpp-off',!on);
      col.classList.toggle('bpp-off',!on);
      weekInfo.set(col,{iso,start,end,hours:on?hours:null,rows:byDate.get(iso)});
    });
  }
  // Empty slots are a time selection, not a guarantee of service availability.
  function weekSlot(stage,y){
    const info=weekInfo.get(stage);
    if(!info?.hours||!personalContext()||mobile.matches)return;
    const {iso,start,end,hours,rows}=info, box=stage.getBoundingClientRect(), yAt=stage.axis;
    const step=NEW_BOOKING_GRID_MINUTES;
    const min=Math.floor((yAt?yAt.minute(y-box.top):start+(y-box.top)*(end-start)/box.height)/step)*step;
    const overlaps=(a,b)=>a<min+step&&b>min;
    if(min<minutesFromTime(hours.start_time)||min+step>minutesFromTime(hours.end_time)
      ||bookingMoveTimeIsPast(iso,timeFromMinutes(min))
      ||(hours.break_start&&hours.break_end&&overlaps(minutesFromTime(hours.break_start),minutesFromTime(hours.break_end)))
      ||(globalThis.providerDayRuntime?.closures(iso,daysOff)||daysOff).some(r=>r.off_date===iso&&(r.all_day||overlaps(minutesFromTime(r.start_time),minutesFromTime(r.end_time))))
      ||rows.some(r=>{const a=minutesFromTime(r.booking_time);return overlaps(a,a+Number(r.duration_minutes||r.services?.duration_minutes||60));}))return;
    const pct=m=>100*(yAt?yAt(m)/yAt(end):(m-start)/(end-start));
    return {iso,time:timeFromMinutes(min),top:pct(min),height:pct(min+step)-pct(min)};
  }
  let marked;
  function resetSlot(){marked?.removeAttribute('data-bpp-slot');marked=null;}
  card.addEventListener('pointermove',ev=>{
    if(ev.pointerType!=='mouse'||ev.buttons)return resetSlot();
    const stage=ev.target.closest('.calendar-week-day-stage');
    if(!stage||ev.target!==stage)return resetSlot();
    const slot=weekSlot(stage,ev.clientY);
    if(!slot)return resetSlot();
    if(marked===stage&&stage.dataset.bppSlot===slot.time)return;
    resetSlot();
    stage.style.setProperty('--slot-top',slot.top+'%');
    stage.style.setProperty('--slot-height',slot.height+'%');
    stage.dataset.bppSlot=slot.time;
    marked=stage;
  });
  card.addEventListener('pointerleave',resetSlot);
  card.addEventListener('click',ev=>{
    if(marked&&ev.target===marked){
      const slot=weekSlot(marked,ev.clientY);
      if(slot&&slot.time===marked.dataset.bppSlot)openTimelineBookingAtTime(slot.time,slot.iso);
      resetSlot();
    }
  });

  const preview=create('div','bpp-preview');
  preview.hidden=true;
  dashboard.append(preview);
  let anchor,delay,keyboardPreview=false;
  const previewFocused=()=>anchor&&(anchor.contains(document.activeElement)||preview.contains(document.activeElement));
  function hidePreview(){
    clearTimeout(delay);
    if(anchor?.visit)anchor.setAttribute('aria-expanded','false');
    anchor=null;
    keyboardPreview=false;
    preview.hidden=true;
    preview.replaceChildren();
    resetSlot();
  }
  function showPreview(el){
    if(!el.isConnected||el!==anchor||!personalContext()||mobile.matches||timelineBookingDrag)return;
    const visit=el.visit||el;
    const row=bookingSourceItems().find(r=>String(r.id)===visit.dataset.openBooking);
    if(!row||row.is_imported_history||isScheduleBlock(row))return;
    const time=String(row.booking_time).slice(0,5);
    const detail=serviceName(row.services?.name||'Услуга')+' · '+money(reportServiceValue(row))+' · '+bookingStatus(row);
    if(el.matches('.calendar-week-booking')){
      preview.setAttribute('role','tooltip');
      preview.append(create('strong','',time+' · '+row.client_name),create('span','',detail));
    }else{
      preview.setAttribute('role','group');
      const open=button('Открыть','Открыть запись',()=>visit.click());
      const copy=button('Копировать время','Копировать дату и время',async()=>{
        try{await navigator.clipboard.writeText(fmt(row.booking_date,{weekday:'long',day:'numeric',month:'long'})+', '+time);notify('Дата и время скопированы');}
        catch{notify('Не удалось скопировать дату и время');}
        if(anchor===el){hidePreview();el.focus({preventScroll:true});}
      });
      preview.append(open,copy);
    }
    preview.hidden=false;
    positionPreview(el);
  }
  function positionPreview(el){
    const r=el.getBoundingClientRect(),box=preview.getBoundingClientRect();
    if(r.bottom<=0||r.top>=innerHeight||r.right<=0||r.left>=innerWidth){hidePreview();return;}
    preview.style.left=Math.max(8,Math.min(innerWidth-box.width-8,r.right-box.width))+'px';
    preview.style.top=(r.top>=box.height+6?r.top-box.height+1:r.bottom-1)+'px';
  }
  function discover(ev){
    if(mobile.matches||ev.buttons||ev.pointerType&&ev.pointerType!=='mouse')return;
    const el=ev.target.closest('.calendar-week-booking[data-open-booking]');
    if(anchor?.visit||!el||!personalContext()||(ev.type!=='focusin'&&(el===anchor||keyboardPreview&&previewFocused())))return;
    hidePreview();
    anchor=el;
    keyboardPreview=ev.type==='focusin';
    delay=setTimeout(()=>showPreview(el),ev.type==='focusin'?80:330);
  }
  function leave(ev){
    if(ev.type==='pointerout'&&anchor?.visit)return;
    if(ev.type==='pointerout'&&keyboardPreview&&previewFocused())return;
    if(anchor&&!anchor.contains(ev.relatedTarget)&&!preview.contains(ev.relatedTarget))hidePreview();
  }
  card.addEventListener('pointerover',discover);
  card.addEventListener('focusin',discover);
  for(const area of [card,preview]){
    area.addEventListener('pointerout',leave);
    area.addEventListener('focusout',leave);
  }
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&anchor){if(preview.contains(document.activeElement))anchor.focus();hidePreview();}
    if(e.key==='Tab'&&!e.shiftKey&&anchor===document.activeElement&&!preview.hidden&&preview.querySelector('button')){
      e.preventDefault();preview.querySelector('button').focus();
    }
  });
  document.addEventListener('pointerdown',e=>{
    if(anchor&&!preview.contains(e.target)&&!anchor.contains(e.target))hidePreview();
  },true);
  card.addEventListener('click',e=>{if(anchor&&!anchor.contains(e.target))hidePreview();},true);
  function addActions(el,row){
    if(el.nextElementSibling?.visit===el||el.matches('.minute-only,.is-imported-history'))return;
    const more=button('…','Действия · '+row.client_name+' · '+row.booking_time.slice(0,5),ev=>{
      ev.stopPropagation();
      if(anchor===more){hidePreview();return;}
      hidePreview();
      anchor=more;
      keyboardPreview=!ev.detail;
      showPreview(more);
      if(!preview.hidden){
        more.setAttribute('aria-expanded','true');
        if(keyboardPreview)preview.firstChild.focus();
      }
    });
    more.className='bpp-more';
    more.visit=el;
    if (el.style.right) {
      more.style.right = el.style.right;
      el.style.setProperty('grid-template-columns','minmax(58px, 28%) minmax(0, 1fr) minmax(50px, 20%) minmax(16px, 8%)','important');
      el.style.setProperty('column-gap','4px','important');
    }
    more.style.top=(parseFloat(el.style.top)+parseFloat(el.style.height)/2)+'px';
    more.setAttribute('aria-expanded','false');
    el.after(more);
  }
  window.addEventListener('scroll',()=>{
    resetSlot();
    if(keyboardPreview&&previewFocused()){
      if(!preview.hidden)positionPreview(anchor);
      return;
    }
    hidePreview();
  },true);
  window.addEventListener('resize',hidePreview);

  function personalContext() {
    return personalJournal()&&currentFilter==='day';
  }
  function personalJournal() {
    return !dashboard.hidden&&dashboard.dataset.activeView==='bookings'&&dashboard.dataset.scheduleLook==='soft'&&
      !teamCalendarController?.isTeamMode&&!bookingAnalyticsScope&&!bookingUsesDemoData();
  }
  function refresh() {
    const personal=personalContext();
    hidePreview();
    arrangeHeader(personal);
    // Switching sections hides the native day. Invalidate outstanding callbacks
    // but keep the same-day DOM until the next context check.
    if(!dashboard.hidden && dashboard.dataset.activeView!=='bookings' &&
        dashboard.dataset.scheduleLook==='soft' && card.classList.contains('bpp-personal') &&
        calendarView==='day' && journalMode==='timeline' && !teamCalendarController?.isTeamMode &&
        !bookingAnalyticsScope && !bookingUsesDemoData()){
      clearTimeout(timer);
      revision++;
      cacheKey='';
      return;
    }
    decorateList();
    side.hidden=!personal;
    syncCertificate();
    queueSize();
    card.classList.toggle('bpp-personal',personal);
    card.dataset.bppPeriod=calendarView;
    if(!personal)lastDate='';
    if(!personal||calendarView!=='week'||mobile.matches)three=false;
    threeGrid.hidden=!three;
    threeButton.hidden=!personal;
    threeButton.setAttribute('aria-pressed',String(three));
    card.classList.toggle('bpp-three',three);
    periodInfo.textContent='';
    if (three || threeButton.dataset.wasActive) {
      one('[data-calendar-view="week"]',card).setAttribute('aria-pressed',String(!three&&calendarView==='week'));
      for (const arrow of card.querySelectorAll('.date-navigation [data-date-shift]')) {
        if(three)arrow.setAttribute('aria-label',Number(arrow.dataset.dateShift)<0?'Предыдущие три дня':'Следующие три дня');
        else if(calendarView==='week')arrow.setAttribute('aria-label',Number(arrow.dataset.dateShift)<0?'Показать предыдущую неделю':'Показать следующую неделю');
      }
      threeButton.dataset.wasActive=three?'1':'';
    }
    if(!personal||mobile.matches){
      board.querySelectorAll('[data-bpp-full]').forEach(label=>{
        label.textContent=label.dataset.bppFull;
        if(label.title===label.dataset.bppFull)label.removeAttribute('title');
        delete label.dataset.bppFull;
      });
      board.querySelectorAll('.calendar-week-time.is-half[hidden]').forEach(label=>label.hidden=false);
    }
    if(!personal||mobile.matches)board.querySelectorAll('.bpp-more').forEach(el=>el.remove());
    if(!personal){
      if(!board.classList.contains('bpp-list')){
        board.querySelectorAll('.bpp-status,.bpp-shift,.bpp-count,.bpp-rule,.bpp-day-load,.bpp-more').forEach(node=>node.remove());
        board.querySelectorAll('[data-bpp-label]').forEach(node=>{node.setAttribute('aria-label',node.dataset.bppLabel);delete node.dataset.bppLabel;});
        board.querySelectorAll('.bpp-off').forEach(node=>node.classList.remove('bpp-off'));
        board.querySelectorAll('[data-bpp-visit]').forEach(node=>{node.textContent=node.dataset.bppVisit;delete node.dataset.bppVisit;});
      }
      board.querySelectorAll('.timeline-booking .bpp-price').forEach(node=>node.remove());
      clearWindows();
      mini.replaceChildren();
      summary.replaceChildren();
      threeGrid.replaceChildren();
      dateTitle.textContent='';
      return;
    }
    const iso=selectedDate;
    if(lastDate!==iso){lastDate=iso;cursor='';}
    const rows=bookingSourceItems().filter(i=>i.status!=='cancelled');
    const items=rows.filter(i=>i.booking_date===iso);
    const range=calendarRange(calendarView,iso);
    const label=calendarView==='day'?fmt(iso,{weekday:'long',day:'numeric',month:'long',year:'numeric'}):
      calendarView==='month'?fmt(iso,{month:'long',year:'numeric'}):shortDate(three?iso:range.start)+' — '+shortDate(three?offset(iso,2):range.end);
    dateTitle.textContent=label.replace(/ г\.$/,'');
    if(three){
      const days=[iso,offset(iso,1),offset(iso,2)];
      const byDate=new Map(days.map(d=>[d,rows.filter(i=>i.booking_date===d)]));
      threeGrid.innerHTML=calendarWeekTimelineMarkup(days.map(d=>parseLocalIsoDate(d)),byDate,businessTodayIso());
      one('.calendar-week-timeline',threeGrid).setAttribute('aria-label','Расписание на три дня');
      periodInfo.textContent='Записей за три дня — '+rows.filter(i=>days.includes(i.booking_date)&&!isScheduleBlock(i)).length;
      updateScheduleNowMarkers();
    } else threeGrid.replaceChildren();
    // Add only values already available to this user's personal visit details.
    const byId=new Map(items.map(item=>[String(item.id),item]));
    for(const node of board.querySelectorAll('.timeline-booking[data-open-booking]')){
      const row=byId.get(node.dataset.openBooking);
      if(!row||isScheduleBlock(row)||row.is_imported_history||node.querySelector('.bpp-price'))continue;
      if(Number(row.duration_minutes||row.services?.duration_minutes||0)<=1)continue;
      node.classList.toggle('bpp-short',parseFloat(node.style.height)<48);
      node.append(create('span','bpp-price',money(reportServiceValue(row))));
    }
    const stage=one('.timeline-stage',board);
    if(stage?.axis){
      const y=stage.axis,start=Number(stage.dataset.timelineStart);
      stage.querySelectorAll('.timeline-grid-line').forEach((line,i)=>{
        const m=start+i*60;
        line.style.setProperty('--half-hour-offset',(y(m+30)-y(m))+'px');
      });
    }
    if(!mobile.matches && calendarView==='week')decorateWeek(three?threeGrid:board,rows);
    if(!mobile.matches&&board.classList.contains('timeline-view'))decorateVisits(board,items);
    renderSummary(iso,items);
    if(compact.matches&&calendarView==='day')renderMini(rows,iso);
    else mini.replaceChildren();
    windowsFor(iso,items);
  }

  function schedule() {
    if(pending)return;
    pending=requestAnimationFrame(()=>{pending=0;refresh();});
  }
  new MutationObserver(schedule).observe(board,{childList:true});
  new MutationObserver(()=>{
    const badge=one('#bppFree .bpp-link span');
    if(badge)badge.textContent=one('#waitlistBadge:not([hidden])')?.textContent||'›';
  }).observe(one('#waitlistBadge'),{childList:true,attributes:true,attributeFilter:['hidden']});
  function syncView(){
    // Return the shared bar before the next section paints, even inside a frame callback.
    if(personalContext()){
      cancelAnimationFrame(pending);
      pending=0;
      refresh();
      return;
    }
    if(dashboard.dataset.activeView!=='bookings' && bar.parentElement===actions)arrangeHeader(false);
    schedule();
  }
  const viewObserver=new MutationObserver(syncView);
  viewObserver.observe(dashboard,{attributes:true,attributeFilter:['hidden','data-active-view','data-schedule-look']});
  dashboard.addEventListener('bpp-return',()=>{
    // Fold the pending view update into the layout used by scroll restoration.
    if(personalContext()&&calendarView==='day'&&journalMode==='timeline'&&card.classList.contains('bpp-personal')&&viewObserver.takeRecords().length)syncView();
  });
  for(const media of [compact,mobile])media.addEventListener('change',schedule);
  for(const event of ['offline','online','minuta:provider-session-reset'])window.addEventListener(event,()=>{recentWindows=null;clearWindows();schedule();});
  schedule();
})();
