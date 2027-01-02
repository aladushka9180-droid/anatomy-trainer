/* Optional online feature. No credentials, scheduled sends or write queue of its own. */
(() => {
  'use strict';
  const clientOrigin='https://primetime-booking.primetime-booking-ru.workers.dev';
  const uuid=v=>typeof v==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
  const refusal=code=>Object.assign(new Error('hot_window'),{code});
  const validDay=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v);
  function checked(data,ctx,date,service) {
    if(data?.role!==ctx.role || data.capabilities?.read!==true || data.locationId!==ctx.locationId ||
      data.timeZone!=='Europe/Samara'||!validDay(data.today)||data.date!==date ||
      !Array.isArray(data.locations)||!data.locations.some(l=>l.id===ctx.locationId) ||
      !Array.isArray(data.services)||!Array.isArray(data.offers)||!Array.isArray(data.slots)||
      !uuid(data.settings?.revision)||data.settings.lead<15||!Number.isInteger(data.settings.lead)||
      (service&&service!==data.serviceId) || (data.serviceId&&!data.services.some(s=>s.id===data.serviceId)) ||
      data.slots.some(s=>!Number.isInteger(s.minLead)||s.minLead<15||!Number.isInteger(s.maxLead)||s.maxLead<s.minLead) ||
      data.offers.some(o=>o.locationId!==ctx.locationId||!uuid(o.offerId)||!uuid(o.revision)||
        (ctx.role==='specialist'&&o.performerId!==ctx.actor)||o.minLead!==15||!validDay(o.date)))
      throw refusal('denied');
    const capabilities={...data.capabilities,settings:data.capabilities.settings===true&&ctx.role==='owner',
      bonuses:false,share:false,waitlist:false};
    return {...data,locations:ctx.locations,capabilities,offers:data.offers.map(o=>({...o,url:undefined}))};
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
    target.search=new URLSearchParams({hot:offer.offerId,service:offer.serviceId,location:offer.locationId,date:offer.date});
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
      if(offer&&data.capabilities.share===true){
        const url=await publicLink(ctx,offer,get).catch(()=>'');
        verify(ctx,n);
        if(url){
          link=offer.url=url;
          x.capabilities.share=true;
          x.capabilities.waitlist=data.capabilities.waitlist===true&&ctx.waitlist===true;
        }
      }
      selection={scope:ctx.scope,locationId:ctx.locationId,date,serviceId:x.serviceId};
      return x;
    }
    async function write(cmd) {
      const s=selection;
      if(!s||!uuid(cmd?.requestId))throw refusal('invalid');
      const ctx=context(s.locationId);
      if(ctx.scope!==s.scope)throw refusal('denied');
      if(cmd.action==='publish'&&(cmd.date!==s.date||cmd.serviceId!==s.serviceId||cmd.locationId!==s.locationId))throw refusal('stale');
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
    function current(loc) {
      const org=organizationController?.getActiveOrganization?.(),actor=currentUser?.id,role=org?.current_role;
      if(!uuid(actor)||!uuid(org?.id)||!['owner','admin','specialist'].includes(role)||
        !org.public_booking_enabled||!org.public_slug||providerSessionTrust!=='verified'||
        !writesAllowed||!navigator.onLine||bookingsSnapshotFromCache||bookingUsesDemoData()||
        bookingDeferredMode()||teamCalendarController?.isTeamMode)return null;
      const {locationId,locations}=activeProviderBlockContext(loc);
      if(!uuid(locationId)||loc&&loc!==locationId)return null;
      return {actor,role,locationId,locations:locations.map(l=>({id:l.id,name:l.name})),
        organizationId:org.id,slug:org.public_slug,date:selectedDate,
        scope:JSON.stringify([sessionGeneration,actor,org.id,role,org.public_slug,locations.map(l=>l.id)]),
        waitlist:!!document.querySelector('[data-provider-view="waitlist"]:not([hidden])')};
    }
    const host=adapter({current,get:fetch.bind(window),rpc:(name,args)=>db.rpc(name,args).abortSignal(AbortSignal.timeout(12000))});
    function reset(){
      ++turn;loading=false;key='';at=0;identity=null;day=null;clearTimeout(timer);
      menu.hidden=badges.hidden=true;badges.replaceChildren();choice.close();host.reset();ui?.clear();
    }
    function draw(x,ctx) {
      clearTimeout(timer);
      day=x;at=Date.now();menu.hidden=false;badges.replaceChildren();
      let next=Infinity;
      for(const o of x.offers){
        if(o.date!==ctx.date||o.performerId!==ctx.actor)continue;
        const b=ui.badge(o);
        if(!b)continue;
        b.prepend(o.time+' ');
        badges.append(b);next=Math.min(next,Date.parse(o.expiresAt));
      }
      badges.hidden=!badges.childElementCount||calendarView!=='day'||currentFilter!=='day';
      if(Number.isFinite(next))timer=setTimeout(()=>refresh(true),Math.min(2147483647,Math.max(1,next-Date.now()+10)));
    }
    async function refresh(force=false){
      const ctx=current();
      if(!ctx){reset();return;}
      if(identity!==ctx.scope){reset();identity=ctx.scope;}
      const k=[ctx.scope,ctx.date,ctx.locationId].join('|');
      if(!force&&key===k&&(loading||Date.now()-at<15000)){
        if(day)badges.hidden=!badges.childElementCount||calendarView!=='day'||currentFilter!=='day';
        return;
      }
      if(k!==key||force){day=null;badges.hidden=true;badges.replaceChildren();}
      const id=++turn;
      key=k;loading=true;
      try{
        const data=await host.read({date:ctx.date},false);
        if(turn!==id||current()?.scope!==ctx.scope||ctx.date!==selectedDate)return;
        draw(data,ctx);
      }catch{
        if(turn===id){at=Date.now();day=null;menu.hidden=badges.hidden=true;badges.replaceChildren();}
      }finally{if(turn===id)loading=false;}
    }
    ui=MinutaHotWindows.mount({...host,onChange:()=>refresh(true),
      waitlist:o=>{if(host.allowedUrl(o.url)&&current(o.locationId)?.waitlist){ui.clear();setProviderView('waitlist');}},
      preview:o=>{if(host.allowedUrl(o.url))window.open(o.url,'_blank','noopener,noreferrer');}});
    menu.onclick=()=>{
      document.getElementById('providerTopbarTools').open=false;
      if(identity===host.scope()&&identity)ui.open({date:selectedDate});
    };
    function choose(time,date,book) {
      const ctx=current();
      if(!ctx||identity!==ctx.scope||!day?.capabilities.publish||date!==day.date||ctx.date!==date||
        date<day.today||!day.services.length||!day.slots.some(s=>s.time===time&&Date.parse(s.startsAt)>Date.now()+900000))return false;
      const offer=day.offers.find(o=>o.date===date&&o.time===time&&o.performerId===ctx.actor&&o.state==='active'&&Date.parse(o.expiresAt)>Date.now());
      choice.querySelector('h2').textContent='Свободное время · '+time;
      hot.textContent=offer?'Открыть предложение':'Горящее окно';
      const valid=()=>ctx.scope===host.scope()&&ctx.date===selectedDate;
      normal.onclick=()=>{choice.close();if(valid()&&requireBookingWrites())book();};
      hot.onclick=()=>{choice.close();if(valid())ui.open(offer?{date,offerId:offer.offerId}:{date,time,view:'create'});};
      choice.showModal();return true;
    }
    function cancelled(previous,next) {
      if(!day?.settings.afterCancel||!previous.length||!next.length)return;
      const ctx=current(day.locationId);
      if(!ctx||ctx.scope!==identity)return;
      const key=b=>[b.id,b.booking_date,b.booking_time,b.service_id,b.location_id,b.organization_id,b.performer_id].join('|');
      const matches=b=>b.booking_date===ctx.date&&b.location_id===ctx.locationId&&b.organization_id===ctx.organizationId&&
        b.performer_id===ctx.actor&&uuid(b.service_id)&&!isScheduleBlock(b);
      const prior=new Set(previous.filter(b=>matches(b)&&['new','confirmed'].includes(b.status)).map(key));
      const changed=next.filter(b=>b.status==='cancelled'&&matches(b)&&prior.has(key(b)));
      if(changed.length!==1)return;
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
    window.addEventListener('minuta:provider-session-reset',reset);
    window.addEventListener('offline',()=>{menu.hidden=badges.hidden=true;choice.close();});
    window.addEventListener('online',()=>refresh(true));
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
    globalThis.minutaHotSchedule=Object.freeze({reset,refresh,choose,cancelled});
    refresh();
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={adapter,publicLink};
  else attach();
})();
