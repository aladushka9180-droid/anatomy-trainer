/* Mobile presentation only. Keep the native listbox, selection checks and submit path. */
(() => {
  'use strict';
  const by=id=>document.getElementById(id);
  const sheet=by('bookingSheet');
  if(!sheet||!window.MutationObserver||!CSS.supports('selector(:has(*))'))return;
  const mobile=matchMedia('(max-width:760px)');
  const viewport=window.visualViewport;
  const enabled=()=>mobile.matches&&getComputedStyle(sheet).getPropertyValue('--bt-ready').trim()==='1';
  // Only compare rendered text. Masked digits never enter the match.
  function matchRange(text,query,number){
    const q=query.trim();
    if(!q)return null;
    if(!number){
      const at=text.toLowerCase().indexOf(q.toLowerCase());
      return at<0?null:[at,at+q.length];
    }
    if(!/^[+()\d\s-]+$/.test(q))return null;
    const digits=q.replace(/\D/g,'');
    if(!digits)return null;
    const positions=[];
    for(let i=0;i<text.length;i++)if(/[0-9]/.test(text[i]))positions.push(i);
    const at=positions.map(i=>text[i]).join('').indexOf(digits);
    return at<0?null:[positions[at],positions[at+digits.length-1]+1];
  }
  function highlight(results,query){
    for(const label of results.querySelectorAll('button[data-new-booking-client] > span > :is(strong,small)')){
      if(label.childElementCount)continue;
      const text=label.textContent;
      const range=matchRange(text,query,label.tagName==='SMALL');
      if(!range)continue;
      const [from,to]=range,mark=document.createElement('mark');
      mark.textContent=text.slice(from,to);
      label.replaceChildren(text.slice(0,from),mark,text.slice(to));
    }
  }
  function phoneText(raw,paste){
    const digits=raw.replace(/\D/g,'');
    if(!/^\s*\+?[\d\s()-]+$/.test(raw)||digits.length>11||raw.trim().startsWith('+')&&!digits.startsWith('7'))return raw;
    let d=digits;
    if(paste&&d.length===10&&!raw.trim().startsWith('+'))d='7'+d;
    if(d.length===11&&d.startsWith('8'))d='7'+d.slice(1);
    if(!d.startsWith('7')||d.length<2)return raw;
    return '+7 ('+d.slice(1,4)+(d.length>4?') '+d.slice(4,7):'')+
      (d.length>7?'-'+d.slice(7,9):'')+(d.length>9?'-'+d.slice(9):'');
  }
  function format(input,event){
    if(event.isComposing||event.inputType?.startsWith('delete'))return;
    const raw=input.value,pos=input.selectionStart;
    const next=phoneText(raw,event.inputType==='insertFromPaste');
    if(raw===next)return;
    input.value=next;
    if(pos===raw.length||pos==null)return;
    const count=raw.slice(0,pos).replace(/\D/g,'').length;
    let i=0,left=count;
    while(i<next.length&&left)if(/\d/.test(next[i++]))left--;
    input.setSelectionRange(i,i);
  }
  function control(label,fn){
    const b=document.createElement('button');
    b.type='button';b.className='bt-button';b.textContent=label;b.onclick=fn;
    return b;
  }
  const retired=new WeakSet();
  let current;
  function initials(text){
    return Array.from(text.trim().split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]||'').join('').toLocaleUpperCase('ru')).slice(0,2).join('')||'К';
  }
  const visitForms=new Intl.PluralRules('ru');
  const visitDate=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  function recentVisit(row){
    if(row.querySelector('.bt-visits'))return;
    const raw=row.querySelector('.client-framed-count')?.textContent.trim();
    const label=row.querySelector(':scope > span > strong');
    if(!label||!raw||!/^\d+$/.test(raw)||!Number.isSafeInteger(+raw)||+raw===0)return;
    const info=document.createElement('span'),count=document.createElement('span');
    info.className='bt-visits';
    count.className='bt-visit-count';
    // The accessible avatar label already includes the completed visit count.
    count.setAttribute('aria-hidden','true');
    const unit={one:'визит',few:'визита',many:'визитов'}[visitForms.select(+raw)];
    count.textContent=raw+' '+unit;
    info.append(count);
    const iso=label.dataset.lastVisit;
    if(/^\d{4}-\d{2}-\d{2}$/.test(iso)){
      const date=new Date(iso+'T00:00:00Z');
      if(Number.isFinite(+date)&&date.toISOString().startsWith(iso)){
        const time=document.createElement('time');
        time.dateTime=iso;
        time.textContent=visitDate.format(date).replace(/\s+г\.$/,'');
        time.setAttribute('aria-label','Последний визит '+time.textContent);
        info.append(time);
      }
    }
    label.parentElement.after(info);
  }
  function showInitials(avatar){
    const row=avatar.closest('[data-new-booking-client]');
    const label=row?.querySelector(':scope > span > strong');
    if(label&&!avatar.querySelector('img')&&!avatar.childElementCount){
      const value=initials(label.textContent);
      if(avatar.textContent!==value)avatar.textContent=value;
    }
  }
  function durationAllowed(select,value){
    return !!select&&!select.matches(':disabled')&&
      [...select.options].some(o=>o.value===value&&!o.matches(':disabled')&&!o.hidden);
  }
  // Reuse the search hint so feedback cannot cover a field or the submit bar.
  globalThis.minutaBookingHint=(form,text,until)=>{
    if(!current||current.form!==form||sheet.hidden||form!==by('newBookingForm')||
       form.dataset.bt!=='client'||!form.hasAttribute('data-quick-visit'))return false;
    return current.hint(text,until);
  };
  function mount(form){
    const get=id=>form.querySelector('#newBooking'+id);
    const fields=get('ClientFields'),results=get('ClientSuggestions'),recent=get('RecentClients');
    const name=get('Name'),phone=get('Phone'),advanced=get('Advanced');
    if(!fields||!results||!name||!phone||!advanced)return;
    const events=new AbortController(),opts={signal:events.signal};
    const help=form.querySelector('.new-booking-search-hint');
    const original=help?.textContent;
    let hintTimer,guestHint;
    function clearHint(){
      guestHint=null;
      clearTimeout(hintTimer);
      if(!help?.hasAttribute('data-bt-message'))return;
      help.removeAttribute('data-bt-message');
      help.textContent=original;
    }
    function updateHint(){
      if(guestHint&&!guestHint.until()){
        if(help.textContent!==guestHint.text)help.textContent=guestHint.text;
        return;
      }
      clearHint();
    }
    function hint(text,until){
      if(!help?.isConnected||fields.hidden||get('ClientEntry').hidden||advanced.open||
          results.dataset.recent||!text)return false;
      clearTimeout(hintTimer);
      help.setAttribute('data-bt-message','');
      help.textContent=text;
      if(until)guestHint={text,until};
      else hintTimer=setTimeout(updateHint,6500);
      return true;
    }
    help?.setAttribute('role','status');
    form.addEventListener('input',updateHint,opts);
    form.addEventListener('reset',clearHint,opts);
    form.addEventListener('click',updateHint,{...opts,capture:true});
    const bar=document.createElement('div');
    bar.className='bt-bar';
    const title=document.createElement('strong');
    const done=control('Готово',()=>{
      const wasRecent=!!results.dataset.recent||!recent.hidden;
      clearTimeout(newBookingClientSuggestionTimer);
      hideNewBookingClientSuggestions();
      form.removeAttribute('data-bt-lookup');
      document.activeElement?.blur();
      refresh();
      if(wasRecent&&!recent.hidden)recent.focus({preventScroll:true});
      else get('ServiceOpen')?.focus({preventScroll:true});
    });
    const modes=document.createElement('div');
    modes.className='bt-search-modes';
    modes.setAttribute('role','group');
    modes.setAttribute('aria-label','Поиск клиента');
    let selected=name;
    const switches=[name,phone].map(input=>{
      const button=control(input===name?'Имя':'Телефон',()=>{
        if(input.disabled||!form.isConnected)return;
        if(selected!==input){
          clearTimeout(newBookingClientSuggestionTimer);
          hideNewBookingClientSuggestions();
        }
        selected=input;
        form.dataset.btField=input===name?'name':'phone';
        input.focus({preventScroll:true});
        refresh();
      });
      button.setAttribute('aria-controls',input.id);
      button.addEventListener('mousedown',e=>e.preventDefault());
      modes.append(button);
      return button;
    });
    bar.append(title,modes,done);
    fields.prepend(bar);
    const finish=control('Готово',()=>{
      advanced.open=false;advanced.querySelector('summary').focus({preventScroll:true});
    });
    let showNotes=false;
    const seriesSwitch=control('Заметка и цвет',()=>{
      showNotes=!showNotes;
      refresh();
      seriesSwitch.focus({preventScroll:true});
    });
    seriesSwitch.classList.add('bt-series-switch');
    seriesSwitch.hidden=true;
    advanced.append(seriesSwitch,finish);
    const presets=document.createElement('div');
    presets.className='bt-reasons';
    for(const text of ['Обед','Личное','Перерыв'])presets.append(control(text,()=>{
      const input=get('BlockTitle');
      if(input.disabled||input.readOnly)return;
      input.value=text;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }));
    get('BlockTitle')?.addEventListener('input',e=>{
      for(const button of presets.children)button.setAttribute('aria-pressed',String(button.textContent===e.target.value));
    },opts);
    get('BlockFields')?.append(presets);
    const end=document.createElement('output');
    end.className='bt-end';
    const durationField=get('BlockDurationField'),select=get('BlockDuration');
    durationField?.append(end);
    const shortcuts=document.createElement('div');
    shortcuts.className='bt-durations';shortcuts.hidden=true;
    shortcuts.setAttribute('role','group');shortcuts.setAttribute('aria-label','Быстрая длительность');
    for(const value of ['15','30','60','90']){
      const button=control(value+' мин',()=>{
        if(!form.isConnected||form!==current?.form||sheet.hidden||newBookingMode!=='block'||
          shortcuts.hidden||durationField.hidden||select!==get('BlockDuration')||
          !durationAllowed(select,value)||select.value===value)return;
        select.value=value;
        select.dispatchEvent(new Event('change',{bubbles:true}));
      });
      button.dataset.minutes=value;
      shortcuts.append(button);
    }

    const brokenPhoto=img=>{
      if(!img.matches('.client-framed-photo img,.client-list-avatar img')||!results.contains(img))return;
      const avatar=img.parentElement;
      img.remove();showInitials(avatar);
    };
    results.addEventListener('error',e=>brokenPhoto(e.target),{...opts,capture:true});
    let last,scrollTimer;
    const clearScroll=()=>{
      clearTimeout(scrollTimer);
      delete results.dataset.btScrolling;
    };
    results.addEventListener('scroll',()=>{
      clearTimeout(scrollTimer);
      results.dataset.btScrolling='1';
      scrollTimer=setTimeout(clearScroll,650);
    },{...opts,passive:true});
    function refresh(){
      if(newBookingMode!=='client'||fields.hidden||get('ClientEntry').hidden||results.dataset.recent)clearHint();
      else if(guestHint?.until())clearHint();
      const active=document.activeElement;
      const typing=active===name||active===phone;
      const show=!results.hidden&&!!results.querySelector('[data-new-booking-client]');
      const editing=typing||results.contains(active)||bar.contains(active)||fields.contains(active)&&show;
      const reduced=viewport&&viewport.scale===1&&(innerHeight-viewport.height>90||viewport.height<500);
      const lookup=!get('ClientEntry').hidden&&!fields.hidden&&!advanced.open&&get('Error')?.hidden&&
        (show||editing&&(reduced||form.hasAttribute('data-bt-lookup')));
      form.toggleAttribute('data-bt-lookup',lookup);
      if(typing)selected=active;
      if(lookup&&reduced&&!results.dataset.recent){
        form.dataset.btField=selected===phone?'phone':'name';
        switches.forEach(button=>button.setAttribute('aria-pressed',String(button.getAttribute('aria-controls')===selected.id)));
      }else delete form.dataset.btField;
      const plain=!advanced.hidden&&get('Error')?.hidden&&
        !form.querySelector('#newBookingDurationField:not([hidden]),#newBookingFlexibleEndField:not([hidden])');
      const count=Number(get('Occurrences')?.value);
      const series=plain&&count>1&&newBookingMode==='client'&&form.dataset.bookingLook==='soft'&&
        get('Recurrence')?.hidden===false&&form.querySelector('#seriesSummary:not([hidden])')&&form.querySelector('#seriesCountInput');
      if(!series||!advanced.open)showNotes=false;
      const phase=series?(advanced.open?(showNotes?'notes':'schedule'):'overview'):'';
      if(phase)form.dataset.btSeries=phase;
      else delete form.dataset.btSeries;
      const hideSwitch=!series||!advanced.open;
      if(seriesSwitch.hidden!==hideSwitch)seriesSwitch.hidden=hideSwitch;
      const caption=showNotes?'Интервал и даты':'Заметка и цвет';
      if(seriesSwitch.textContent!==caption)seriesSwitch.textContent=caption;
      form.toggleAttribute('data-bt-extra',plain&&advanced.open&&(count===1||showNotes));
      const label=results.dataset.recent?'Недавние клиенты':show?'Найденные клиенты':'Клиент';
      if(title.textContent!==label)title.textContent=label;
      const selectedBadge=get('SelectedClient')?.querySelector('.client-framed-count');
      if(selectedBadge)selectedBadge.toggleAttribute('data-bt-zero',selectedBadge.textContent.trim()==='0');
      if(last!==results.firstElementChild){
        last=results.firstElementChild;results.scrollTop=0;
        clearScroll();
        if(show&&!results.dataset.recent)highlight(results,selected.value);
        for(const avatar of results.querySelectorAll('.client-framed-photo,.client-list-avatar')){
          const img=avatar.querySelector('img');
          if(img?.complete&&!img.naturalWidth)brokenPhoto(img);
          else if(!img)showInitials(avatar);
        }
        for(const badge of results.querySelectorAll('.client-framed-count'))
          badge.toggleAttribute('data-bt-zero',badge.textContent.trim()==='0');
        if(results.dataset.recent)results.querySelectorAll('[data-new-booking-client]').forEach(recentVisit);
      }
      const slot=get('Times')?.querySelector('[data-new-booking-time][aria-pressed=true]');
      const hide=newBookingMode!=='block'||!select||!durationField||durationField.hidden||advanced.open||!form.hasAttribute('data-quick-visit');
      if(!hide&&durationField.nextElementSibling!==shortcuts)durationField.after(shortcuts);
      if(shortcuts.hidden!==hide)shortcuts.hidden=hide;
      if(!hide)for(const button of shortcuts.children){
        const value=button.dataset.minutes;
        const disabled=!durationAllowed(select,value);
        if(button.disabled!==disabled)button.disabled=disabled;
        button.setAttribute('aria-pressed',String(select.value===value));
      }
      const duration=Number(get('BlockDuration')?.value);
      const t=slot?.dataset.newBookingTime;
      const text=newBookingMode==='block'&&t&&duration?'До '+timeFromMinutes((minutesFromTime(t)+duration)%1440):'';
      if(end.textContent!==text)end.textContent=text;
      if(lookup&&typing&&reduced){
        const rect=active.getBoundingClientRect();
        if(rect.bottom>viewport.offsetTop+viewport.height||rect.top<viewport.offsetTop)
          active.scrollIntoView({block:'nearest',behavior:'instant'});
      }
    }
    form.addEventListener('input',e=>{if(e.target===phone)format(phone,e)}, {...opts,capture:true});
    // The recent list takes focus on its first option. Only explicit input
    // focus opens the keyboard, including when switching from the list.
    recent?.addEventListener('click',()=>{
      if(results.dataset.recent)results.scrollTop=0;
    },opts);
    form.addEventListener('click',e=>{
      // Keep an explicitly opened editor stable, but don't carry its state
      // from an anonymous draft into a newly selected client.
      if(e.target.closest('.qv-grid [data-new-booking-time]')&&!get('DateTimeEditor').hidden){
        form.dataset.whenExpanded=String(get('SelectedClient')?.hidden===false&&get('When')?.hidden===false);
      }
      if(e.target.closest('#newBookingSelectedClient button:not([data-open-selected-client])'))
        form.dataset.whenExpanded='false';
    },opts);
    form.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&!e.isComposing&&(e.target===name||e.target===phone)&&form.hasAttribute('data-bt-lookup')){
        e.preventDefault();done.click();return;
      }
      if(e.key==='Escape'&&form.hasAttribute('data-bt-lookup')&&!results.dataset.recent){
        e.preventDefault();e.stopPropagation();done.click();
      }
    },{...opts,capture:true});
    form.addEventListener('invalid',()=>{
      if(form.hasAttribute('data-bt-extra'))advanced.open=false;
      form.removeAttribute('data-bt-extra');
      if(!results.hidden)hideNewBookingClientSuggestions();
      form.removeAttribute('data-bt-lookup');
    },{...opts,capture:true});
    return {form,refresh,hint,dispose(){
      clearHint();help?.removeAttribute('role');
      events.abort();clearScroll();bar.remove();seriesSwitch.remove();finish.remove();presets.remove();shortcuts.remove();end.remove();
      for(const key of ['btLookup','btField','btExtra','btSeries','bt'])delete form.dataset[key];
    }};
  }
  function sync(){
    const form=by('newBookingForm');
    const eligible=form&&sheet.contains(form)&&!sheet.hidden&&!retired.has(form)&&enabled()&&currentUser?.id&&
      !newBookingHistoricalMode&&!newBookingRepeatVisit&&!editingOfflineBookingId&&!bookingDeferredMode()&&
      !form.dataset.creationUncertain&&!form.dataset.offlineSaving&&form.dataset.guestExpected!=='true'&&
      form.dataset.guestContextInvalid!=='true'&&!globalThis.providerDayRuntime?.exception(form);
    if(current&&(!eligible||form!==current.form)){current.dispose();current=null}
    if(eligible&&!current)current=mount(form);
    const active=document.activeElement;
    const lift=current&&viewport&&viewport.scale===1&&form.contains(active)&&active.matches('input,textarea');
    sheet.toggleAttribute('data-bt-lift',!!lift);
    if(lift){
      sheet.style.setProperty('--bt-top',viewport.offsetTop+'px');
      sheet.style.setProperty('--bt-height',viewport.height+'px');
    }else{
      sheet.style.removeProperty('--bt-top');sheet.style.removeProperty('--bt-height');
    }
    if(current){
      if(form.dataset.bt!==newBookingMode)form.dataset.bt=newBookingMode;
      current.refresh();
    }
  }
  function servicePageSize(space){
    return Math.max(1,Math.floor(space/56));
  }
  function swipeStep(dx,dy){
    return Math.abs(dx)>=44&&Math.abs(dx)>Math.abs(dy)*1.5?(dx<0?1:-1):0;
  }
  function serviceMarks(list,query){
    for(const mark of list.querySelectorAll('mark[data-bt-hit]'))mark.replaceWith(mark.textContent);
    if(!query.trim())return;
    for(const node of list.querySelectorAll('button:not([hidden]) > span > :is(strong,small)')){
      const text=node.textContent,range=matchRange(text,query,false);
      if(!range||node.childElementCount)continue;
      const [a,b]=range,mark=document.createElement('mark');
      mark.dataset.btHit='';
      mark.textContent=text.slice(a,b);
      node.replaceChildren(text.slice(0,a),mark,text.slice(b));
    }
  }
  function servicePageStarts(heights,space,limit){
    const starts=[];
    let used=0,count=0;
    for(let i=0;i<heights.length;i++){
      if(!count||count>=limit||used+heights[i]>space){
        starts.push(i);
        count=used=0;
      }
      used+=heights[i];
      count++;
    }
    return starts;
  }
  function sameServiceRows(before,after){
    return before.length===after.length&&before.every((row,i)=>row===after[i]);
  }
  function services(){
    const dialog=by('newBookingServiceDialog'),list=by('newBookingServiceList'),search=by('newBookingServiceSearch');
    if(!dialog||!list||!search)return;
    const nav=document.createElement('div'),label=document.createElement('span');
    nav.className='bt-nav';nav.hidden=true;
    label.setAttribute('role','status');
    let anchor=0,layout;
    const back=control('Назад',()=>draw(false,-1));
    const next=control('Далее',()=>draw(false,1));
    nav.append(back,label,next);list.after(nav);
    let start;
    list.addEventListener('touchstart',e=>{
      start=dialog.hasAttribute('data-bt-picker')&&e.touches.length===1?e.touches[0]:null;
    },{passive:true});
    list.addEventListener('touchcancel',()=>{start=null});
    list.addEventListener('touchend',e=>{
      const first=start,last=e.changedTouches[0];start=null;
      if(!first||!last||first.identifier!==last.identifier||e.touches.length||nav.hidden||!dialog.open||!enabled())return;
      const step=swipeStep(last.clientX-first.clientX,last.clientY-first.clientY);
      if(!step)return;
      if(e.cancelable)e.preventDefault();
      if(!(step>0?next:back).disabled)draw(false,step);
    },{passive:false});
    function position(){
      if(!current||!enabled()||!dialog.open||!viewport||viewport.scale!==1){
        dialog.removeAttribute('data-bt-picker');
        return;
      }
      dialog.dataset.btPicker=String(viewport.height<500);
      dialog.style.setProperty('--picker-height',viewport.height+'px');
      dialog.style.setProperty('--picker-top',viewport.offsetTop+'px');
    }
    function draw(reset=false,step=0){
      position();
      const rows=[...list.querySelectorAll('[data-pick-new-booking-service]')];
      const visible=rows.filter(row=>!row.hidden);
      const active=dialog.open&&enabled()&&current;
      // Use the partition already on screen for a turn. A new measurement
      // between the two pages can otherwise skip or duplicate a wrapped row.
      if(!active||!step||!layout||!sameServiceRows(layout.rows,visible)){
        layout=null;
        for(const row of rows)row.removeAttribute('data-bt-away');
        nav.hidden=true;
        serviceMarks(list,active?search.value:'');
        if(!active)return;
        nav.toggleAttribute('data-bt-empty',!visible.length);
        back.hidden=next.hidden=!visible.length;
        const heights=visible.map(row=>row.getBoundingClientRect().height);
        nav.hidden=visible.length===1||heights.reduce((sum,h)=>sum+h,0)<=list.clientHeight-1;
        const space=list.clientHeight-1,limit=servicePageSize(space);
        layout={rows:visible,starts:servicePageStarts(heights,space,limit)};
        step=0;
      }
      const {starts}=layout;
      const pages=starts.length;
      if(reset)anchor=Math.max(0,visible.findIndex(row=>row.getAttribute('aria-checked')==='true'));
      const prior=starts.findLastIndex(i=>i<=anchor);
      const page=Math.max(0,Math.min(prior+step,pages-1));
      anchor=starts[page]??0;
      const end=starts[page+1]??visible.length;
      visible.forEach((row,i)=>row.toggleAttribute('data-bt-away',i<anchor||i>=end));
      nav.hidden=pages===1||!rows.length;
      back.disabled=!page;next.disabled=page>=pages-1;
      label.textContent=pages?(page+1)+' из '+pages:'Нет совпадений';
      list.scrollTop=0;
    }
    new MutationObserver(()=>draw(true)).observe(dialog,{attributes:true,attributeFilter:['open']});
    search.addEventListener('input',()=>queueMicrotask(()=>{anchor=0;draw()}));
    mobile.addEventListener('change',()=>draw(true));
    viewport?.addEventListener('resize',()=>{if(dialog.open)draw()});
    viewport?.addEventListener('scroll',()=>{if(dialog.open)position()});
    // The IME and the dialog can resize in separate frames. Reflow only
    // when the available list area changes, never on a page turn alone.
    if(typeof ResizeObserver==='function'){
      let frame;
      const resize=new ResizeObserver(()=>{
        cancelAnimationFrame(frame);
        if(!dialog.open||!enabled()||!current)return;
        frame=requestAnimationFrame(()=>{
          if(dialog.open&&enabled()&&current)draw();
        });
      });
      resize.observe(list);
    }
  }
  services();
  new MutationObserver(sync).observe(sheet,{childList:true,subtree:true,attributes:true,
    attributeFilter:['hidden','open','data-quick-visit','data-recent','data-guest-expected','data-guest-context-invalid','data-offline-saving','data-creation-uncertain']});
  for(const event of ['focusin','focusout','change','input'])sheet.addEventListener(event,()=>queueMicrotask(sync));
  for(const event of ['resize','scroll'])viewport?.addEventListener(event,sync);
  for(const event of ['load','online','offline'])window.addEventListener(event,sync);
  mobile.addEventListener('change',sync);
  window.addEventListener('minuta:provider-session-reset',()=>{
    const form=by('newBookingForm');
    if(form)retired.add(form);
    sync();
  });
  sync();
})();

// A contact can return after the sheet, account or client has changed.
(() => {
  'use strict';
  let pending;
  const by = id => document.getElementById(id);
  const bridge = () => {
    try {
      const calls = globalThis.PrimeTimeAndroidCalls;
      if (typeof calls?.openContactPicker === 'function' && calls.isAvailable?.() === true) return calls;
    } catch {}
  };
  globalThis.minutaContactPending = id => !!(pending?.id && id === pending.id && pending.current());
  globalThis.minutaContactResult = (id,status,name,phone) => {
    if (!globalThis.minutaContactPending(id)) return;
    if (status === 'ok' && typeof name === 'string' && typeof phone === 'string') {
      pending.finish({name:[name],tel:[phone]});
    } else {
      pending.finish(null,status === 'cancel' ? 'Выбор отменён' : 'Контакты недоступны');
    }
  };

  async function pick(form,button,web,apply,hint) {
    if (pending?.current()) return;
    const calls = bridge(), events = new AbortController();
    const user = currentUser?.id, generation = sessionGeneration, org = activeClientOrganizationId;
    const revision = organizationFeatureContextRevision, editor = bookingEditorRevision;
    const fields = ['newBookingName','newBookingPhone','newBookingLocation'].map(by);
    const values = fields.map(e => e?.value);
    const request = {current,finish};
    let timer;
    function close() {
      if (pending !== request) return;
      pending = null;
      clearTimeout(timer);
      events.abort();
      button.disabled = false;
    }
    function current() {
      if (pending !== request) return false;
      if (user && sessionIsCurrent(user,generation) && activeClientOrganizationId === org &&
          organizationFeatureContextRevision === revision && bookingEditorRevision === editor &&
          newBookingMode === 'client' && form.isConnected && form.ownerDocument === document &&
          form === by('newBookingForm') && by('bookingSheet')?.hidden === false &&
          button === by('newBookingContactPicker') && fields[0] && fields[1] &&
          fields.every((e,i) => !e || (e === by(e.id) && e.value === values[i]))) return true;
      close();
      return false;
    }
    function finish(contact,error) {
      if (!current()) return;
      close();
      if (error) hint(error);
      else apply(contact);
    }
    pending = request;
    if (!current()) return;
    button.disabled = true;
    const options = {signal:events.signal,capture:true};
    for (const event of ['pagehide','minuta:provider-session-reset']) window.addEventListener(event,close,options);
    for (const event of ['input','change','reset','submit']) form.addEventListener(event,close,options);
    form.addEventListener('click',e => {
      if (e.target.closest('[data-new-booking-mode],[data-new-booking-client]')) close();
    },options);
    timer = setTimeout(close,120000);
    try {
      if (calls && window === window.top) {
        const words = crypto.getRandomValues(new Uint32Array(2));
        request.id = String(words[0]) + String(words[1]).padStart(10,'0');
        if (calls.openContactPicker(request.id) !== true) finish(null,'Контакты недоступны');
        return;
      }
      const result = await web();
      if (Array.isArray(result)) finish(result[0]);
      else finish(null,'Контакты недоступны');
    } catch (error) {
      finish(null,error?.name === 'AbortError' ? 'Выбор отменён' : 'Контакты недоступны');
    }
  }
  pick.available = () => !!bridge();
  globalThis.minutaPickContact = pick;
})();
