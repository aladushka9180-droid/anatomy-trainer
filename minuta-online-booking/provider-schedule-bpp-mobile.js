/* Personal mobile B++ timeline. Keep native booking buttons, permissions and grid geometry. */
(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const dashboard = get('dashboard'), board = get('providerBookings'), side = get('bppSide');
  const look = get('scheduleLookButton'), add = get('newBookingButton');
  // The optional pair may be absent from an offline cache during an update.
  if (!getComputedStyle(document.documentElement).getPropertyValue('--md-open-day')) return;
  if (!dashboard || !board || !side || !look || !add || !window.MutationObserver) return;
  const card = board.closest('.schedule-card'), toolbar = card.querySelector('.schedule-toolbar');
  const mobile = matchMedia('(max-width:760px)');
  const node = (type, cls, label) => {
    const el = document.createElement(type);
    el.className = cls;
    if (label != null) el.textContent = label;
    if (type === 'button') el.type = 'button';
    return el;
  };
  const panel=node('section','md-stats md-title');
  panel.id='mobileDayStats';
  const weekday=node('b','md-weekday');
  const guide=node('aside','md-day-guide');
  guide.append(node('b','','Нажмите на свободное время'),node('span','','Записать клиента или занять время'));
  const count = get('scheduleMobileSummary');
  const homes = [add, count, side].map(el => {
    const place = document.createComment('mobile day');
    el.before(place);
    return () => place.after(el);
  });
  let active = false, previousDate, anchor, detail;
  const dayFormat = new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long'});
  const duration = n => [n >= 60 && Math.floor(n/60)+' ч', n%60 && (n%60)+' мин'].filter(Boolean).join(' ');
  const initials = name => {
    const [first, ...rest] = name.trim().split(/\s+/);
    return rest.length ? first+' '+Array.from(rest[0])[0]+'.' : first;
  };
  const brief = value => {
    const short = value.replace(/^(?:(?:классический|восстановительный|расслабляющий)\s+)?массаж\s+/iu,'')
      .replace(/^шеи и плечевого пояса$/iu,'Шея и плечи').replace(/^рук и кистей$/iu,'Руки и кисти');
    return short ? short.charAt(0).toUpperCase()+short.slice(1) : value;
  };
  function payment(row) {
    const price = reportServiceValue(row);
    const outcome = bookingOutcome(row);
    const received = ['cash','card','transfer'].includes(outcome.payment_method) ? reportReceivedAmount(row) : 0;
    if (price > 0 && received >= price) return 'Оплачено';
    if (row.payment_status === 'paid' && Number(row.deposit_amount_rub)>0) {
      return price > 0 && Number(row.deposit_amount_rub) >= price ? 'Оплачено' : 'Предоплата';
    }
    return received > 0 ? 'Частично' : '';
  }
  function signals(row, small) {
    const box = node('span','md-signals');
    const status = bookingStatusClass(row);
    if (status === 'confirmed' || status === 'visited') {
      const check = node('span','md-check','✓');
      check.title = bookingStatus(row);
      box.append(check);
    }
    const label = payment(row);
    if (label) {
      const settled = label === 'Оплачено';
      const badge = node('span',settled ? 'md-paid' : 'md-part',small ? (settled ? '₽✓' : '₽…') : label);
      badge.title = label;
      box.append(badge);
    }
    return box;
  }
  function visit(row, mins) {
    const start = String(row.booking_time).slice(0,5);
    const end = timeFromMinutes(minutesFromTime(start)+mins);
    return {start,range:start+'–'+end, name:String(row.client_name||'Клиент'), service:serviceName(row.services?.name || 'Услуга')};
  }
  function decorate(el,row) {
    const mins = Number(el.dataset.bookingDuration);
    if (mins<=1 || !row || isScheduleBlock(row) || row.is_imported_history || el.querySelector('.md-visit')) return;
    const {start,range,name,service} = visit(row,mins);
    const split = Boolean(el.style.right);
    const tiny = mins < 30 && !(split && parseFloat(el.style.height) >= 60), small = mins <= 40;
    const spacious = small && !tiny && parseFloat(el.style.height) >= 51;
    const wrap = node('span','md-visit '+(tiny?'md-tiny':small?'md-short':'md-long'));
    if (spacious) wrap.classList.add('md-roomy');
    const time = node('span','md-time',tiny ? start : range);
    if (small) el.setAttribute('aria-haspopup','dialog');
    const phone = displayPreferences.show_phone && row.client_phone && !small ? ' · '+row.client_phone : '';
    const who = node('b','md-person',tiny ? initials(name) : name+phone);
    const what = node('span','md-service',tiny ? brief(service) : service);
    wrap.append(time,who,what,signals(row,small));
    wrap.setAttribute('aria-hidden','true');
    el.append(wrap);
    const paid = payment(row);
    if (paid) {
      el.dataset.mdLabel = el.getAttribute('aria-label') || '';
      el.setAttribute('aria-label',el.dataset.mdLabel+', '+paid);
    }
  }

  function close(restore = false) {
    if (!detail) return;
    detail.remove();
    anchor.removeAttribute('aria-expanded');
    if (restore) anchor.focus({preventScroll:true});
    anchor = detail = null;
  }
  function position() {
    if (!detail) return;
    const r = anchor.getBoundingClientRect();
    const bottom = dashboard.querySelector('.provider-mobile-nav')?.getBoundingClientRect().top || innerHeight;
    if (!anchor.isConnected || r.bottom < 0 || r.top > bottom) { close(); return; }
    detail.style.width = Math.min(innerWidth-20, Math.max(r.width,Math.min(270,innerWidth-r.left-10)))+'px';
    detail.style.left = Math.max(10,r.right-detail.offsetWidth)+'px';
    const h = detail.offsetHeight;
    const top = r.bottom+h+6 <= bottom ? r.bottom+3 : r.top-h-3;
    detail.style.top = Math.max(4,Math.min(top,bottom-h-4))+'px';
  }
  function show(el,row) {
    close();
    anchor = el;
    const mins = Number(el.dataset.bookingDuration);
    const {range,name,service} = visit(row,mins);
    detail = node('section','md-detail');
    detail.setAttribute('role','dialog');
    detail.setAttribute('aria-label','Кратко о записи');
    const dismiss = node('button','md-dismiss','×');
    dismiss.setAttribute('aria-label','Закрыть сведения');
    dismiss.onclick = () => close(true);
    const full = node('button','md-open','Открыть запись ›');
    full.onclick = () => {
      if (!active || !el.isConnected || previousDate !== selectedDate) return close();
      close(true);
      openBookingSheet(el.dataset.openBooking);
    };
    const footer = node('div','md-footer');
    footer.append(node('span','',bookingStatus(row)),signals(row,false),full);
    detail.append(dismiss,node('span','md-time',range+' · '+duration(mins)),node('b','',name),node('span','',service),footer);
    dashboard.append(detail);
    anchor.setAttribute('aria-expanded','true');
    position();
    full.focus({preventScroll:true});
  }
  function valid() {
    return mobile.matches && !dashboard.hidden && dashboard.dataset.activeView==='bookings' &&
      dashboard.dataset.scheduleLook==='soft' && card.classList.contains('bpp-personal') &&
      !teamCalendarController?.isTeamMode && !bookingAnalyticsScope && !bookingUsesDemoData() &&
      currentFilter==='day' && calendarView==='day' && journalMode==='timeline' && board.classList.contains('timeline-view');
  }
  board.addEventListener('click',event=>{
    const el = event.target.closest('.timeline-booking[data-open-booking]');
    if (!el || !active || !el.querySelector('.md-tiny,.md-short') || !valid()) return;
    if (event.defaultPrevented || Date.now()<gestureClickSuppressedUntil || timelineBookingDrag?.active) return;
    const row = allBookings.find(item=>String(item.id)===el.dataset.openBooking);
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    if (anchor===el) close(true);
    else show(el,row);
  });
  document.addEventListener('pointerdown',event=>{
    if (detail && !detail.contains(event.target) && !anchor.contains(event.target)) close();
  },true);
  document.addEventListener('keydown',event=>{
    if (event.key==='Escape' && detail) { event.stopPropagation(); close(true); }
  },true);
  document.addEventListener('focusin',event=>{
    if (detail && !detail.contains(event.target) && event.target!==anchor) close();
  });
  window.addEventListener('scroll',position,{capture:true,passive:true});
  window.addEventListener('resize',position);
  const clockObserver = new MutationObserver(clock);
  function clock() {
    const marker = board.querySelector('[data-schedule-now-marker]');
    if (!marker) return;
    const top = parseFloat(marker.style.top);
    const occupied = !marker.hidden && [...board.querySelectorAll('.timeline-booking')].some(el=>{
      const y = parseFloat(el.dataset.mobileTimelineTop)-2;
      return top>=y && top<y+parseFloat(el.style.height)+4;
    });
    marker.classList.toggle('md-busy',occupied);
    board.querySelectorAll('.timeline-hour').forEach(el=>{
      el.classList.toggle('md-covered',!marker.hidden && Math.abs(parseFloat(el.style.top)-top)<15);
    });
  }
  // Scroll the date strip away, keeping the native actions and totals together.
  const context=toolbar.closest('.schedule-context');
  const pin=()=>{
    if(!active||!context||dashboard.dataset.activeView!=='bookings')return;
    const inset=context.getBoundingClientRect().top-toolbar.getBoundingClientRect().top;
    context.style.setProperty('--md-pin',Math.min(0,inset)+'px');
  };
  const sizing=window.ResizeObserver&&new ResizeObserver(pin);
  // A single, short-lived return target. Never intercept opening or closing.
  let releaseTarget;
  function rememberTarget(stage,sheet){
    releaseTarget?.();
    const form=get('newBookingForm'),day=selectedDate,user=currentUser?.id,generation=sessionGeneration;
    const org=()=>organizationController?.getActiveOrganization?.();
    const owner=org()?.id,role=org()?.current_role,mode=newBookingMode;
    if(!user||!form||!sheet.contains(form)||sheet.dataset.assistantContext!=='new-booking')return;
    let entered=sheet.contains(document.activeElement);
    function leave(){
      watcher.disconnect();
      document.removeEventListener('focusin',track,true);
      if(releaseTarget===leave)releaseTarget=null;
    }
    function track(e){
      if(sheet.contains(e.target))entered=true;
      else leave();
    }
    const watcher=new MutationObserver(records=>{
      if(releaseTarget!==leave)return;
      if(!sheet.isConnected||get('bookingSheet')!==sheet||get('newBookingForm')!==form||
         !sheet.contains(form)||!sessionIsCurrent(user,generation)||org()?.id!==owner||
         org()?.current_role!==role||!active||!valid()||selectedDate!==day||
         !stage.isConnected||!board.contains(stage)||stage.dataset.timelineDate!==day||
         get('newBookingDate')?.value!==day){
        leave();
        return;
      }
      const changed=records.filter(r=>r.target===sheet&&r.attributeName==='hidden');
      if(!sheet.hidden){
        if(changed.length||sheet.dataset.assistantContext!=='new-booking')leave();
        return;
      }
      leave();
      const focus=document.activeElement;
      if(entered&&mode===newBookingMode&&changed.length===1&&document.hasFocus()&&
         (!focus||focus===document.body||sheet.contains(focus))&&stage.getClientRects().length)
        stage.focus({preventScroll:true});
    });
    releaseTarget=leave;
    watcher.observe(sheet,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-assistant-context']});
    document.addEventListener('focusin',track,true);
  }
  // Visual feedback only, after the existing document handler opened the form.
  const flash=node('span','md-chosen-time');
  flash.setAttribute('aria-hidden','true');
  let fade;
  function clearFlash(){
    clearTimeout(fade);
    flash.remove();
  }
  function mark(event){
    if(!active || !valid() || Date.now()<gestureClickSuppressedUntil || timelineBookingDrag?.active)return;
    const stage=event.target.closest?.('[data-create-booking-at]');
    if(!stage||!board.contains(stage)||stage.dataset.timelineDate!==selectedDate)return;
    if(event.type==='keydown'){
      if(event.target!==stage||!['Enter',' '].includes(event.key))return;
    }else if(event.defaultPrevented||event.target.closest('button,a,input,[data-open-booking],[data-open-automatic-break]'))return;
    const sheet=get('bookingSheet');
    if(!sheet||sheet.hidden||!get('newBookingForm')||get('newBookingDate')?.value!==selectedDate)return;
    rememberTarget(stage,sheet);
    const t=newBookingPreferredTime;
    if(!/^\d\d:\d\d$/.test(t))return;
    const minute=minutesFromTime(t),start=Number(stage.dataset.timelineStart),end=Number(stage.dataset.timelineEnd);
    if(!(minute>=start&&minute<end))return;
    const bottom=Math.min(end,minute+NEW_BOOKING_GRID_MINUTES);
    const y=stage.axis||((m)=>(m-start)*Number(stage.dataset.timelineNaturalHeight)/(end-start));
    const top=y(minute),height=y(bottom)-top;
    if(!Number.isFinite(top+height)||height<=0)return;
    clearFlash();
    flash.style.top=top+'px';
    flash.style.height=height+'px';
    flash.textContent=height>=22?t:'';
    stage.append(flash);
    fade=setTimeout(clearFlash,450);
  }
  window.addEventListener('click',mark,{passive:true});
  window.addEventListener('keydown',mark,{passive:true});
  function refresh() {
    releaseTarget?.();
    clearFlash();
    clockObserver.disconnect();
    close();
    if (!valid()) {
      if (!active) return;
      if (!dashboard.hidden && dashboard.dataset.activeView!=='bookings' && mobile.matches &&
          dashboard.dataset.scheduleLook==='soft' && card.classList.contains('bpp-personal')) {
        return;
      }
      active=false;
      sizing?.disconnect();
      context?.style.removeProperty('--md-pin');
      dashboard.classList.remove('md-active');
      homes.forEach(restore=>restore());
      guide.remove();
      panel.remove();
      board.querySelectorAll('.md-visit').forEach(el=>{
        const parent=el.parentElement;
        if (parent.dataset.mdLabel!==undefined) {
          parent.setAttribute('aria-label',parent.dataset.mdLabel);
          delete parent.dataset.mdLabel;
        }
        el.remove();
      });
      return;
    }
    if (!active) {
      active=true;
      dashboard.classList.add('md-active');
      toolbar.append(panel,add,side);
      panel.append(weekday,count);
      board.before(guide);
      if(context){
        sizing?.observe(context);
        sizing?.observe(toolbar);
        if (!sizing) pin();
      }
    }
    previousDate=selectedDate;
    const parts=dayFormat.formatToParts(parseLocalIsoDate(selectedDate));
    const day=parts.find(part=>part.type==='weekday').value;
    weekday.textContent=day.charAt(0).toUpperCase()+day.slice(1);
    panel.setAttribute('aria-label',parts.map(part=>part.value).join(''));
    const stage=board.querySelector('[data-create-booking-at]');
    guide.hidden=!(stage&&stage.dataset.timelineDate===selectedDate&&stage.querySelector('.timeline-empty-state')&&
      !stage.querySelector('.timeline-booking')&&Number(stage.dataset.timelineEnd)>Number(stage.dataset.timelineStart));
    if(!guide.hidden)guide.lastElementChild.textContent=ownServices.some(item=>item.active)?'Записать клиента или занять время':'Занять время';
    const rows = new Map(allBookings.filter(row=>row.booking_date===selectedDate).map(row=>[String(row.id),row]));
    for (const el of board.querySelectorAll('.timeline-booking[data-open-booking]')) {
      const row = rows.get(el.dataset.openBooking);
      if (!row || isScheduleBlock(row) || row.status==='cancelled') continue;
      decorate(el,row);
    }
    const marker = board.querySelector('[data-schedule-now-marker]');
    if (marker) {
      clock();
      clockObserver.observe(marker,{attributes:true,attributeFilter:['style','hidden']});
    }
  }
  const observer = new MutationObserver(refresh);
  observer.observe(board,{childList:true});
  observer.observe(card,{attributes:true,attributeFilter:['class','data-bpp-period']});
  observer.observe(dashboard,{attributes:true,attributeFilter:['hidden','data-active-view','data-schedule-look']});
  mobile.addEventListener('change',refresh);
  window.addEventListener('minuta:provider-session-reset',refresh);
  refresh();
})();
