/* Optional online feature. No credentials, scheduled sends or write queue of its own. */
(() => {
  'use strict';
  const clientOrigin='https://primetime-booking.primetime-booking-ru.workers.dev';
  const uuid=v=>typeof v==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
  const refusal=code=>Object.assign(new Error('hot_window'),{code});
  const validDay=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  // Match the eight dates exposed by the connected calendar, using the server's Samara day.
  const within=(x,day)=>day>=x.today&&day<=x.lastDay;
  function checked(data,ctx,date,service) {
    if(data?.role!==ctx.role || data.capabilities?.read!==true || data.locationId!==ctx.locationId ||
      data.timeZone!=='Europe/Samara'||!validDay(data.today)||data.date!==date ||
      !Array.isArray(data.locations)||!data.locations.some(l=>l.id===ctx.locationId) ||
      !Array.isArray(data.services)||!Array.isArray(data.offers)||!Array.isArray(data.slots)||
      !uuid(data.settings?.revision)||data.settings.lead<15||data.settings.lead>10080||!Number.isInteger(data.settings.lead)||
      data.services.some(s=>!uuid(s.performerId)||ctx.role==='specialist'&&s.performerId!==ctx.actor)||
      (service&&service!==data.serviceId) || (data.serviceId&&!data.services.some(s=>s.id===data.serviceId)) ||
      data.slots.some(s=>!Number.isInteger(s.minLead)||s.minLead<15||!Number.isInteger(s.maxLead)||s.maxLead<s.minLead||s.maxLead>10080) ||
      data.offers.some(o=>o.locationId!==ctx.locationId||!uuid(o.offerId)||!uuid(o.revision)||
        (ctx.role==='specialist'&&o.performerId!==ctx.actor)||o.minLead!==15||!validDay(o.date)))
      throw refusal('denied');
    const capabilities={...data.capabilities,settings:data.capabilities.settings===true&&ctx.role==='owner',
      bonuses:false,share:false,waitlist:false};
    const stats=data.stats&&{...data.stats};
    if(stats&&/^\d{4}-(0[1-9]|1[0-2])$/.test(stats.period)){
      const month=new Intl.DateTimeFormat('ru-RU',{month:'long',timeZone:'UTC'}).format(new Date(stats.period+'-01T00:00:00Z'));
      stats.period=month[0].toUpperCase()+month.slice(1)+' '+stats.period.slice(0,4);
    }
    const lastDay=new Date(Date.parse(data.today)+7*86400000).toISOString().slice(0,10);
    const slots=within({today:data.today,lastDay},date)?[...data.slots].sort((a,b)=>a.time.localeCompare(b.time)):[];
    return {...data,lastDay,stats,locations:ctx.locations,capabilities,slots,
      offers:data.offers.map(o=>({...o,url:undefined}))};
  }
  async function publicLink(ctx,offer,get) {
    if(!/^minuta-[a-z0-9-]{16,100}$/.test(ctx.slug)||!uuid(offer.performerId)||!uuid(offer.serviceId)||
       offer.locationId!==ctx.locationId||offer.state!=='active'||!(Date.parse(offer.expiresAt)>Date.now()))return '';
    const lookup=new URL('/api/provider-public-link',clientOrigin);
    lookup.searchParams.set('organizationSlug',ctx.slug);
    lookup.searchParams.set('performerId',offer.performerId);
    const res=await get(lookup,{credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(4000)});
    if(!res.ok)return '';
    const data=await res.json();
    if(data?.connected!==true||!Array.isArray(data.profiles))return '';
    const matches=data.profiles.filter(p=>p.locationId===offer.locationId);
    if(matches.length!==1||matches[0].hotWindowsVersion!==1)return '';
    const {url,shortCode}=matches[0];
    if(!/^[a-z0-9][a-z0-9-]{2,31}$/i.test(shortCode)||url!==clientOrigin+'/r/'+shortCode)return '';
    const target=new URL(url);
    target.search=new URLSearchParams({hot:offer.offerId});
    return target.href;
  }
  function adapter({current,rpc,get}) {
    let selection,link='',seq=0;
    const context=loc=>{
      const c=current(loc);
      if(!c||!c.scope||loc&&loc!==c.locationId)throw refusal('denied');
      return c;
    };
    function verify(c,n) {
      if(n!==seq||c.scope!==context(c.locationId).scope)throw refusal('stale');
    }
    async function read(params={},forDialog=true) {
      const n=forDialog?++seq:seq;
      if(forDialog)link='';
      const ctx=context(params.locationId);
      const date=params.date||ctx.date,service=params.serviceId||null;
      if(!validDay(date)||service&&!uuid(service))throw refusal('invalid');
      const args={p_organization:ctx.organizationId,p_location:ctx.locationId,p_date:date,p_service:service};
      const {data,error}=await rpc('get_minuta_hot_workspace_v1',args);
      if(error)throw refusal('denied');
      if(!forDialog){
        if(ctx.scope!==context(ctx.locationId).scope)throw refusal('stale');
        return checked(data,ctx,date,service);
      }
      verify(ctx,n);
      const x=checked(data,ctx,date,service);
      const offer=x.offers.find(o=>o.offerId===params.offerId);
      if(offer&&within(x,offer.date)&&data.capabilities.share===true){
        const url=await publicLink(ctx,offer,get).catch(()=>'');
        verify(ctx,n);
        if(url){
          link=offer.url=url;
          x.capabilities.share=true;
          x.capabilities.waitlist=data.capabilities.waitlist===true&&ctx.waitlist===true;
        }
      }
      selection={scope:ctx.scope,locationId:ctx.locationId,date,serviceId:x.serviceId,lastDay:x.lastDay};
      return x;
    }
    async function write(cmd) {
      const s=selection;
      if(!s||!uuid(cmd?.requestId))throw refusal('invalid');
      const ctx=context(s.locationId);
      if(ctx.scope!==s.scope)throw refusal('denied');
      if(cmd.action==='publish'&&(cmd.date!==s.date||cmd.date>s.lastDay||cmd.serviceId!==s.serviceId||cmd.locationId!==s.locationId))throw refusal('stale');
      if(['publish','edit','settings'].includes(cmd.action)){
        const lead=cmd.action==='settings'?cmd.settings?.lead:cmd.lead;
        if(!Number.isInteger(lead)||lead<15||lead>10080)throw refusal('invalid');
      }
      const n=seq;
      const {data,error}=await rpc('write_minuta_hot_window_v1',{
        p_organization:ctx.organizationId,p_location:ctx.locationId,p_command:cmd
      });
      if(error){
        const codes={invalid:'invalid',denied:'denied',slot_unavailable:'occupied',hot_expired:'expired',
          hot_terms_changed:'price_changed',service_unavailable:'stale',hot_removed:'stale',request_conflict:'stale',stale:'stale'};
        if(error.code==='42501')throw refusal('denied');
        if(error.code==='P0001'&&Object.hasOwn(codes,error.message))throw refusal(codes[error.message]);
        throw Error('unconfirmed');
      }
      if(!uuid(data?.revision)||cmd.action!=='settings'&&!uuid(data.savedId))throw Error('unconfirmed');
      try {
        verify(ctx,n);
        const x=await read({...s,offerId:data.savedId});
        return {...x,savedId:data.savedId};
      }catch{throw Error('unconfirmed');} // Re-read via the same idempotent command only.
    }
    return {read,write,allowedUrl:url=>!!link&&url===link,scope:()=>current()?.scope||null,
      reset(){++seq;selection=null;link='';}};
  }
  function attach() {
    const opener=document.getElementById('openFreeSlots'),board=document.getElementById('providerBookings');
    if(!opener||!board||!globalThis.MinutaHotWindows)return;
    const menu=document.createElement('button');
    menu.type='button';menu.role='menuitem';menu.id='openHotWindows';menu.hidden=true;
    menu.className='free-slots-open-button';menu.dataset.compactLabel='Горящие окна';
    menu.setAttribute('aria-haspopup','dialog');
    menu.innerHTML='<svg class="ui-icon" aria-hidden="true"><use href="ui-icons.svg#icon-clock"></use></svg><span>Горящие окна</span>';
    opener.after(menu);
    const badges=document.createElement('div');
    badges.id='scheduleHotWindows';badges.hidden=true;badges.setAttribute('role','group');
    badges.setAttribute('aria-label','Горящие окна на выбранную дату');board.before(badges);
    const choice=document.createElement('dialog');
    choice.className='hw-choice';
    choice.setAttribute('aria-labelledby','hw-choice-title');
    choice.innerHTML='<h2 id="hw-choice-title"></h2><button type="button" class="primary">Новая запись</button><button type="button">Горящее окно</button><button type="button">Закрыть</button>';
    document.body.append(choice);
    const [normal,hot,close]=choice.querySelectorAll('button');
    close.onclick=()=>choice.close();
    let ui,identity,day,at=0,timer,turn=0,key='',loading=false;
    // Identity can outlive a network interruption, never a new login or a rights change.
    function sessionContext(loc) {
      const org=organizationController?.getActiveOrganization?.(),actor=currentUser?.id,role=org?.current_role;
      if(!uuid(actor)||!uuid(org?.id)||!['owner','admin','specialist'].includes(role)||
        !org.public_booking_enabled||!org.public_slug||providerSessionTrust!=='verified'||
        bookingUsesDemoData()||teamCalendarController?.isTeamMode)return null;
      const {locationId,locations}=activeProviderBlockContext(loc);
      if(!uuid(locationId)||loc&&loc!==locationId)return null;
      return {actor,role,locationId,locations:locations.map(l=>({id:l.id,name:l.name})),
        organizationId:org.id,slug:org.public_slug,date:selectedDate,
        scope:JSON.stringify([sessionGeneration,actor,org.id,role,org.public_slug,locations.map(l=>l.id)]),
        waitlist:!!document.querySelector('[data-provider-view="waitlist"]:not([hidden])')};
    }
    const unavailable=()=>!navigator.onLine||!writesAllowed||bookingsSnapshotFromCache||bookingDeferredMode();
    const current=loc=>unavailable()?null:sessionContext(loc);
    const interrupted=scope=>!!scope&&scope===identity&&unavailable()&&scope===sessionContext()?.scope;
    const host=adapter({current,get:fetch.bind(window),rpc:(name,args)=>db.rpc(name,args).abortSignal(AbortSignal.timeout(12000))});
    function clearBadges(){
      board.querySelectorAll('.hw34-slot').forEach(el=>el.remove());
      badges.hidden=true;badges.replaceChildren();
    }
    function hide(){
      ++turn;loading=false;key='';at=0;day=null;clearTimeout(timer);
      menu.hidden=true;clearBadges();choice.close();host.reset();
    }
    function reset(){
      identity=null;hide();ui?.clear();
    }
    function disconnect(){
      if(!interrupted(identity)||!ui?.suspend)return reset();
      hide();ui.suspend();
    }
    function mark(stage,o,b) {
      if(!stage||stage.dataset.timelineDate!==o.date)return false;
      const start=+stage.dataset.timelineStart,end=+stage.dataset.timelineEnd;
      const m=minutesFromTime(o.time),y=stage.axis||(n=>(n-start)*Number(stage.dataset.timelineNaturalHeight)/(end-start));
      const top=y(m),bottom=y(m+o.duration);
      if(m<start||m+o.duration>end||!Number.isFinite(top)||!(bottom-top>=46))return false;
      const box=stage.getBoundingClientRect();
      if(box.width<205||Array.from(stage.querySelectorAll('.timeline-booking,.hw34-slot')).some(el=>{
        const rect=el.getBoundingClientRect();
        return rect.bottom>box.top+top+1&&rect.top<box.top+top+45;
      }))return false;
      b.classList.add('hw34-slot');b.style.top=(top+1)+'px';
      b.querySelector('span').textContent=b.querySelector('span').textContent.split(' · ')[0];
      b.title='До '+o.deadline;
      stage.append(b);
      if(b.offsetHeight+1<=bottom-top&&b.scrollWidth<=b.clientWidth+1)return true;
      b.remove();b.classList.remove('hw34-slot');b.style.removeProperty('top');
      return false;
    }
    function place(x,ctx) {
      if(day!==x||identity!==ctx.scope||selectedDate!==ctx.date)return;
      clearTimeout(timer);clearBadges();
      if(calendarView!=='day'||currentFilter!=='day')return;
      const stage=board.querySelector('.timeline-stage[data-create-booking-at]');
      let next=Infinity;
      for(const o of x.offers){
        if(o.date!==ctx.date||o.performerId!==ctx.actor)continue;
        const b=ui.badge(o);
        if(!b)continue;
        b.prepend(o.time+' ');
        if(!mark(stage,o,b))badges.append(b);
        next=Math.min(next,Date.parse(o.expiresAt));
      }
      badges.hidden=!badges.childElementCount;
      if(Number.isFinite(next))timer=setTimeout(()=>place(x,ctx),Math.min(2147483647,Math.max(1,next-Date.now()+10)));
    }
    async function refresh(force=false){
      const ctx=current();
      if(!ctx){disconnect();return;}
      if(identity!==ctx.scope){reset();identity=ctx.scope;}
      const k=[ctx.scope,ctx.date,ctx.locationId].join('|');
      if(!force&&key===k&&(loading||Date.now()-at<15000)){
        if(day){const data=day;queueMicrotask(()=>place(data,ctx));}
        return;
      }
      if(k!==key||force){day=null;clearBadges();}
      const id=++turn;
      key=k;loading=true;
      try{
        const data=await host.read({date:ctx.date},false);
        if(turn!==id||current()?.scope!==ctx.scope||ctx.date!==selectedDate)return;
        day=data;at=Date.now();menu.hidden=false;place(data,ctx);
      }catch{
        if(turn===id){at=Date.now();day=null;menu.hidden=true;clearBadges();}
      }finally{if(turn===id)loading=false;}
    }
    ui=MinutaHotWindows.mount({...host,interrupted,onChange:()=>refresh(true),
      waitlist:o=>{if(host.allowedUrl(o.url)&&current(o.locationId)?.waitlist){ui.clear();setProviderView('waitlist');}},
      preview:o=>{if(host.allowedUrl(o.url))window.open(o.url,'_blank','noopener,noreferrer');}});
    menu.onclick=()=>{
      document.getElementById('providerTopbarTools').open=false;
      if(identity===host.scope()&&identity)ui.open({date:selectedDate});
    };
    function choose(time,date,book) {
      const ctx=current();
      if(!ctx||identity!==ctx.scope||!day?.capabilities.publish||date!==day.date||ctx.date!==date||
        date<day.today||!day.services.some(s=>s.id===day.serviceId&&s.performerId===ctx.actor)||
        !day.slots.some(s=>s.time===time&&Date.parse(s.startsAt)>Date.now()+900000))return false;
      const offer=day.offers.find(o=>o.date===date&&o.time===time&&o.performerId===ctx.actor&&o.state==='active'&&Date.parse(o.expiresAt)>Date.now());
      choice.querySelector('h2').textContent='Свободное время · '+time;
      hot.textContent=offer?'Открыть предложение':'Горящее окно';
      const valid=()=>ctx.scope===host.scope()&&ctx.date===selectedDate;
      normal.onclick=()=>{choice.close();if(valid()&&requireBookingWrites())book();};
      const serviceId=day.serviceId;
      hot.onclick=()=>{choice.close();if(valid())ui.open(offer?{date,offerId:offer.offerId}:{date,time,serviceId,view:'create'});};
      choice.showModal();return true;
    }
    function afterCancellation(previous,next) {
      if(!day?.settings.afterCancel||!previous.length||!next.length)return;
      const ctx=current(day.locationId);
      if(!ctx||ctx.scope!==identity)return;
      const key=b=>[b.id,b.booking_date,b.booking_time,b.service_id,b.location_id,b.organization_id,b.performer_id].join('|');
      const matches=b=>b.booking_date===ctx.date&&b.location_id===ctx.locationId&&b.organization_id===ctx.organizationId&&
        b.performer_id===ctx.actor&&uuid(b.service_id)&&!isScheduleBlock(b);
      const prior=new Set(previous.filter(b=>['new','confirmed'].includes(b.status)).map(b=>b.id));
      const changed=next.filter(b=>b.status==='cancelled'&&prior.has(b.id));
      if(changed.length!==1||!matches(changed[0])||!previous.some(b=>b.id===changed[0].id&&matches(b)&&key(b)===key(changed[0])))return;
      const [booking]=changed;
      const {scope}=ctx;
      return ()=>{
        if(scope!==host.scope()||selectedDate!==ctx.date||document.hidden||
          document.getElementById('dashboard').dataset.activeView!=='bookings'||
          document.querySelector('dialog[open],#bookingSheet:not([hidden]),input:focus,textarea:focus,[contenteditable]:focus'))return;
        ui.open({view:'cancel',date:booking.booking_date,time:booking.booking_time.slice(0,5),
          serviceId:booking.service_id,locationId:booking.location_id});
      };
    }
    function cancelled(previous,next){
      const prompt=afterCancellation(previous,next);
      // The confirmed calendar just changed. Its next render must not reuse cached offers.
      ++turn;loading=false;key='';day=null;clearTimeout(timer);clearBadges();
      return prompt;
    }
    window.addEventListener('minuta:provider-session-reset',reset);
    window.addEventListener('offline',disconnect);
    window.addEventListener('online',()=>refresh(true));
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
    globalThis.minutaHotSchedule=Object.freeze({reset,refresh,choose,cancelled});
    refresh();
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={adapter,publicLink};
  else if(globalThis.MINUTA_CONFIG?.hotWindowsVersion===1)attach();
})();
