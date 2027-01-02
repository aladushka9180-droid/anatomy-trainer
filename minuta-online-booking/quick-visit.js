/* Optional presentation of the native personal booking sheet. */
(() => {
  'use strict';
  const names = ['Утро','День','Вечер'];
  const period = t => t < '13:00' ? 0 : t < '16:00' ? 1 : 2;
  const size = 8;
  function inventory(entries, slots, chosen) {
    if (!entries.length || !Array.isArray(slots)) return null;
    const buttons = new Map();
    for (const el of entries) {
      const t = el.dataset.newBookingTime;
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t) || el.disabled || el.hidden ||
          el.getAttribute('aria-pressed') !== String(t === chosen)) return null;
      if (!buttons.has(t)) buttons.set(t,el);
    }
    if ((chosen && !buttons.has(chosen)) || buttons.size !== new Set(slots).size ||
        slots.some(t => !buttons.has(t))) return null;
    const groups = names.map(()=>[]);
    for (const t of [...buttons.keys()].sort()) groups[period(t)].push(buttons.get(t));
    const index = chosen ? period(chosen) : groups.findIndex(g=>g.length);
    const page = chosen ? Math.floor(groups[index].indexOf(buttons.get(chosen))/size) : 0;
    return {groups,index,page};
  }
  function caption(meta,time,summary='') {
    const price = meta.match(/^\d+ мин · (.+)$/u)?.[1];
    const match=summary.match(/ · (\d\d:\d\d)–(\d\d:\d\d)( \(\+1 день\))?$/u);
    const interval=match&&match[1]===time?match[0].slice(3):time;
    return price && time ? interval+' · '+price : '';
  }
  function swipe(dx,dy) {
    return Math.abs(dx)>44 && Math.abs(dx)>1.6*Math.abs(dy) ? Math.sign(-dx) : 0;
  }
  function ordinary(form) {
    const d=form.dataset;
    return d.bookingLook==='soft' && !d.offlineSaving && !d.historicalCreateState &&
      !d.creationUncertain && d.guestExpected!=='true' && d.guestContextInvalid!=='true' &&
      !newBookingHistoricalMode && !newBookingRepeatVisit && !editingOfflineBookingId &&
      (newBookingMode==='client'||(newBookingMode==='block'&&d.bt==='block')) && !bookingDeferredMode() &&
      form.querySelector('#newBookingOccurrences')?.value==='1' &&
      !form.querySelector('#repeatVisitPreview,#compactRepeatDetails,#newBookingGuest input:checked,#newBookingDurationField:not([hidden]),#newBookingHistoricalPayment:not([hidden]),#newBookingFlexibleEndField:not([hidden]),#newBookingClientServiceUnavailable:not([hidden])') &&
      !globalThis.providerDayRuntime?.exception(form);
  }
  const sheet=document.getElementById('bookingSheet');
  const installed=Symbol.for('eldion.quick-visit');
  if(!sheet || sheet[installed] || !window.MutationObserver || !CSS.supports('selector(:has(*))') || !CSS.supports('selector(&)'))return;
  sheet[installed]=true;
  const mobile=matchMedia('(max-width:760px)');
  const make=(tag,cls,text)=>{
    const el=document.createElement(tag);
    el.className=cls;
    if(text)el.textContent=text;
    return el;
  };
  function action(text,label,fn){
    const b=make('button','qv-action',text);
    b.type='button';
    b.setAttribute('aria-label',label);
    b.addEventListener('click',fn);
    return b;
  }
  function keepPeriod(data,anchor) {
    if(!anchor)return;
    const index=period(anchor),list=data.groups[index];
    if(!list.length)return;
    const offset=list.findIndex(button=>button.dataset.newBookingTime>=anchor);
    data.index=index;
    data.page=Math.floor((offset<0?list.length-1:offset)/size);
  }
  function startStep(form,mode,current,field,remember=()=>{}) {
    const allowed=[5,10,15,30];
    const box=make('div','qv-step');
    const select=make('select','qv-step-choice');
    select.id='newBookingStep';
    select.setAttribute('aria-label','Шаг записи');
    const help=make('span','sr-only','Только свободное время по графику. Если вариантов нет, уменьшите шаг.');
    help.id='newBookingStepHint';
    select.setAttribute('aria-describedby',help.id);
    const group=make('optgroup','');
    group.label='Только свободное время по графику';
    select.append(group);
    for(const value of allowed){
      const option=make('option','',value+' мин');
      option.value=String(value);
      group.append(option);
    }
    box.append(select,help);
    let disposed=false;
    function read(){
      if(disposed||!current()||!field.isConnected)return 0;
      if(mode!=='client'&&!(mode==='block'&&form.dataset.bt==='block'))return 0;
      const n=globalThis.minutaBookingStep?.(form);
      return allowed.includes(n)?n:0;
    }
    function update(){
      const n=read();
      if(!n){
        if(box.isConnected)box.remove();
        return false;
      }
      if(select.value!==String(n))select.value=String(n);
      if(!box.isConnected)field.after(box);
      return true;
    }
    function change(){
      const n=Number(select.value);
      const old=read();
      if(old&&box.isConnected&&form.contains(box)&&allowed.includes(n)&&n!==old){
        if(globalThis.minutaBookingStep(form,n)===n)remember(n);
      }
      // Only the active controller can confirm or reject a new step.
      update();
    }
    select.addEventListener('change',change);
    return {update,dispose(){disposed=true;select.removeEventListener('change',change);box.remove()}};
  }
  function mount(form) {
    const find=id=>form.querySelector('#newBooking'+id);
    const date=find('Date'), field=date.closest('.new-booking-date-field');
    const holder=find('Times'), submit=find('Submit'), extra=find('Advanced'), section=find('DateTimeSection');
    const day=make('span','qv-day');
    day.setAttribute('aria-hidden','true');
    const step=n=>{
      if(!current()||!date.isConnected||date.matches(':disabled')||date.readOnly||!date.value||!date.validity.valid)return;
      const before=date.value;
      if(n>0)date.stepUp();else date.stepDown();
      if(before!==date.value) date.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const prev=action('‹','Предыдущий день',()=>step(-1));
    const next=action('›','Следующий день',()=>step(1));
    const anchor=document.createComment('advanced');
    const identity=currentUser?.id, generation=sessionGeneration;
    const sameSession=()=>sessionIsCurrent(identity,generation);
    const current=()=>form.isConnected && date===find('Date') && holder===find('Times') && submit===find('Submit') && sheet.contains(form) && !sheet.hidden &&
      sameSession() && form===sheet.querySelector('#newBookingForm') &&
      mode===newBookingMode && mobile.matches && ordinary(form);
    const mode=newBookingMode;
    let view,focusTime,pending;
    function rememberPage(n){
      // The controller can replace the slot list synchronously. Read the
      // previous visible page, without writing any preferred or selected time.
      const time=view?.anchor()||pending?.time;
      pending=time?{time,day:date.value,step:n,service:find('Service')?.value,location:find('Location')?.value}:null;
    }
    const spacing=startStep(form,mode,current,field,rememberPage);
    function changingDuration(e){
      if(mode!=='block'||e.target!==find('BlockDuration')||!current())return;
      // Capture before the native change listener empties the grid.
      const n=globalThis.minutaBookingStep?.(form);
      if(n)rememberPage(n);
    }
    function watchKey(e){
      if(e.detail===0 && e.target.matches('button[data-new-booking-time]')) {
        focusTime=e.target.dataset.newBookingTime;
        setTimeout(()=>{focusTime=null},0);
      }
    }
    function init(){
      field.before(prev);field.after(next);field.append(day);
      if(mode==='client'){extra.before(anchor);section.after(extra)}
      holder.addEventListener('click',watchKey);
      form.addEventListener('change',changingDuration,true);
      if(typeof date.showPicker==='function')field.classList.add('qv-calendar');
      form.dataset.quickVisit='1';
    }
    function dispose(){
      view?.remove();
      holder.removeEventListener('click',watchKey);
      form.removeEventListener('change',changingDuration,true);
      spacing.dispose();
      prev.remove();next.remove();day.remove();field.classList.remove('qv-calendar');
      if(anchor.parentNode){
        if(extra.parentNode===section.parentNode)anchor.replaceWith(extra);
        else anchor.remove();
      }
      delete submit.dataset.qvTotal;
      delete form.dataset.quickVisit;
    }
    function build(data){
      const root=make('div','qv-picker');
      const tabs=make('div','qv-tabs'),grid=make('div','qv-grid booking-time-slots');
      const pages=make('div','qv-pages'),status=make('span','qv-status');
      tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Часть дня');
      status.setAttribute('role','status');
      let {groups,index,page}=data;
      const choices=names.map((name,i)=>{
        const b=action(name,name+' · '+groups[i].length,()=>select(i));
        b.disabled=!groups[i].length;
        tabs.append(b);
        return b;
      });
      const back=action('‹','Предыдущие варианты',()=>turn(-1));
      const more=action('›','Следующие варианты',()=>turn(1));
      pages.append(back,status,more);root.append(tabs,grid,pages);
      const homes=[];
      function remove(){
        for(const [el,place] of homes)if(holder.contains(place))place.replaceWith(el);
        root.remove();
        delete holder.dataset.qvPicker;
      }
      function select(i){
        if(!groups[i]?.length||!current()||!holder.contains(root))return;
        index=i;
        const active=groups[i].findIndex(el=>el.getAttribute('aria-pressed')==='true');
        page=Math.max(0,Math.floor(active/size));
        paint();
      }
      function turn(n){
        if(!current()||!holder.contains(root)||page+n<0||(page+n)*size>=groups[index].length)return;
        page+=n;
        paint();
        if((n>0?more:back).disabled)(n>0?back:more).focus({preventScroll:true});
      }
      function paint(){
        const list=groups[index],count=Math.ceil(list.length/size);
        choices.forEach((b,i)=>b.setAttribute('aria-pressed',String(index===i)));
        for(const [el,place] of homes)if(grid.contains(el))place.after(el);
        grid.replaceChildren(...list.slice(page*size,(page+1)*size));
        pages.hidden=count<=1;
        back.disabled=page===0;more.disabled=page===count-1;
        status.textContent=(page+1)+'/'+count;
        status.setAttribute('aria-label', names[index]+' · Страница '+(page+1)+' из '+count);
        const first=list[(page+1)*size]?.dataset.newBookingTime;
        more.setAttribute('aria-label',first?'Следующие варианты с '+first:'Следующие варианты');
      }
      let finger;
      root.addEventListener('touchstart',e=>{finger=e.touches.length===1?e.touches[0]:null},{passive:true});
      root.addEventListener('touchcancel',()=>{finger=null},{passive:true});
      root.addEventListener('touchend',e=>{
        const a=finger,b=e.changedTouches[0];finger=null;
        if(!a||!b||e.touches.length||a.identifier!==b.identifier)return;
        const n=swipe(b.clientX-a.clientX,b.clientY-a.clientY);
        if(!n)return;
        // Chromium can finish a horizontal pan with a non-cancelable touchend.
        if(e.cancelable)e.preventDefault();
        // Swiping the tabs changes period. The grid first traverses its own pages.
        if (!tabs.contains(e.target) && (n>0 ? !more.disabled : !back.disabled)) {
          turn(n);
          return;
        }
        let i=index+n;
        while(groups[i]&&!groups[i].length)i+=n;
        if(groups[i])select(i);
      },{passive:false});
      try {
        for(const el of groups.flat()){
          const place=document.createComment('slot');
          el.before(place);homes.push([el,place]);
        }
        holder.querySelector('.booking-time-slots-nearby').before(root);
        paint();
        holder.dataset.qvPicker='1';
      } catch(error){remove();throw error}
      const anchor=()=>groups[index][page*size]?.dataset.newBookingTime;
      return {root,remove,anchor,buttons:groups.flat(),chosen:newBookingTime,slots:newBookingSlots,times:newBookingSlots.join()};
    }
    function update(){
      const compact=spacing.update();
      if(pending&&(!compact||pending.day!==date.value||globalThis.minutaBookingStep(form)!==pending.step||
          pending.service!==find('Service')?.value||pending.location!==find('Location')?.value))pending=null;
      // The native layout restores Advanced to the service section on resize.
      if(mode==='client'&&section.nextElementSibling!==extra&&extra.isConnected&&section.isConnected){
        if(section.parentElement.moveBefore)section.parentElement.moveBefore(extra,section.nextSibling);
        else if(!extra.contains(document.activeElement))section.after(extra);
      }
      const value=date.valueAsDate;
      const formatted=value?value.toLocaleDateString('ru-RU',{weekday:'short',day:'numeric',month:compact?'short':'long',year:'numeric',timeZone:'UTC'}).replace(/ г\.$/,''):'';
      if(day.textContent!==formatted)day.textContent=formatted;
      const locked=!value||!date.validity.valid||date.matches(':disabled')||date.readOnly;
      prev.disabled=locked||Boolean(date.min&&date.value<=date.min);
      next.disabled=locked||Boolean(date.max&&date.value>=date.max);
      const ok=!holder.querySelector('input,select,textarea,.booking-time-warning,[data-new-booking-hour]') &&
        holder.querySelector('.booking-time-slots-nearby') &&
        !holder.querySelector(':is(.booking-more-times,.booking-time-guide,.booking-time-slots-nearby) :is(button:not([data-new-booking-time]),a,[role=button])');
      if(view&&(!ok||view.buttons.some(b=>!holder.contains(b)||b.disabled||b.hidden)||!holder.contains(view.root)||view.slots!==newBookingSlots||view.times!==newBookingSlots.join()||view.chosen!==newBookingTime)){
        view.remove();view=null;
      }
      if(ok&&!view){
        const data=inventory([...holder.querySelectorAll('.booking-time-slots button[data-new-booking-time]')],newBookingSlots,newBookingTime);
        if(data){
          if(!newBookingTime)keepPeriod(data,pending?.time);
          pending=null;
          view=build(data);
        }
      }
      const total=view&&!submit.disabled&&submit.textContent.trim()==='Создать запись' &&
        caption(find('ServiceMeta')?.textContent||'',newBookingTime,
          form.hasAttribute('data-bt')?find('SelectionSummary')?.querySelector('span')?.textContent:'');
      if(total)submit.dataset.qvTotal=total;
      else delete submit.dataset.qvTotal;
      if(focusTime&&document.activeElement===document.body&&focusTime===newBookingTime){
        const target=find('DateTimeEditor').hidden?find('When'):holder.querySelector('.qv-grid .active');
        target?.focus({preventScroll:true});
      }
      focusTime=null;
    }
    return {form,mode,sameSession,current,init,update,dispose};
  }
  let live;
  const retired=new WeakSet();
  const observer=new MutationObserver(sync);
  function drop(){const old=live;live=null;old?.dispose()}
  function sync(){
    observer.disconnect();
    try{
      const form=sheet.querySelector('#newBookingForm');
      if(live&&(live.form!==form||live.mode!==newBookingMode||!live.current())){if(live.form===form&&(sheet.hidden||!live.sameSession()))retired.add(form);drop()}
      if(!form||retired.has(form)||!mobile.matches||sheet.hidden||(!sheet.classList.contains('new-booking-card')&&form.dataset.bt!=='block')||
         !currentUser?.id||!getComputedStyle(sheet).getPropertyValue('--qv-ready').trim()||!ordinary(form)){
        drop();return;
      }
      if(!live){live=mount(form);live.init()}
      live.update();
    }catch{drop()}
    finally{
      observer.observe(sheet,{subtree:true,childList:true,characterData:true,attributes:true,
        attributeFilter:['hidden','disabled','data-bt','data-booking-look','data-offline-saving','data-creation-uncertain','data-historical-create-state','data-guest-expected','data-guest-context-invalid']});
    }
  }
  mobile.addEventListener('change',sync);
  sheet.addEventListener('change',()=>queueMicrotask(sync));
  for(const event of ['online','offline','load'])window.addEventListener(event,sync);
  window.addEventListener('minuta:provider-session-reset',()=>{const form=sheet.querySelector('#newBookingForm');if(form)retired.add(form);sync()});
  sync();
})();
