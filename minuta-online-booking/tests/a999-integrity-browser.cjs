// Run only through Invoke-BrowserCheck.ps1. No persistent browser profile or external network.
const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname,'..'), output=path.resolve(process.argv[2]), overlay=process.argv[3];
const base='https://integrity.fixture.invalid/', log={errors:[],blocked:[],tests:{},metrics:[],runs:[]};
fs.mkdirSync(output,{recursive:true});
const save=()=>fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(log,null,2));
const source = n=>fs.readFileSync(overlay && fs.existsSync(path.join(overlay,n))?path.join(overlay,n):path.join(root,n));
const mock=String.raw`
window.MINUTA_CONFIG={supabaseUrl:location.origin,supabaseKey:'synthetic'};
const mockQuery=new Proxy(function(){},{get(t,k){
 if(window.mockDb?.[k])return window.mockDb[k];
 if(k==='then')return ok=>ok({data:[],error:null});
 return mockQuery
},apply(){return mockQuery}});
window.supabase={createClient:()=>mockQuery};
`;
async function boot(ctx,uid,width=390){
 const p=await ctx.newPage();
 p.setDefaultTimeout(4000);
 p.on('pageerror',e=>{if(log.errors.length<12)log.errors.push(e.stack?.slice(0,300))});
 p.on('dialog',d=>d.accept());
 await p.setViewportSize({width,height:900});
 const start=performance.now();
 await p.goto(base+'provider.html',{waitUntil:'domcontentloaded',timeout:30000});
 assert(await p.evaluate(()=>!!window.testReady),JSON.stringify(log.errors));
 await p.evaluate(async uid=>{
  applyDisplayPreferences();finishProviderBoot();currentUser={id:uid,email:uid+'@example.invalid'};
  document.body.dataset.providerTheme='pink-porcelain';
  document.querySelector('#dashboard').hidden=false;document.querySelector('#authCard').hidden=true;
  window.fx={calls:[],notes:[],db:new Map(),online:false,fail:'',date:businessTodayIso(),long:[]};
  new PerformanceObserver(l=>fx.long.push(...l.getEntries().map(e=>e.duration))).observe({type:'longtask',buffered:true});
  Object.defineProperty(navigator,'onLine',{get:()=>fx.online,configurable:true});
  providerSessionTrust='verified';providerVerifiedSessionExpiresAt=Date.now()+3600000;
  offlineBookingAccessReady=offlineBookingInputsReady=true;bookingsSnapshotSavedAt=new Date().toISOString();
  ownServices=fx.services=['Тест один','Тест два','Тест три'].map((name,i)=>({id:'s'+i,name,duration_minutes:30,price_rub:500,active:true}));
  scheduleRows=Array.from({length:7},(_,i)=>({weekday:i+1,start_time:'07:00',end_time:'22:00',enabled:true,slot_interval_minutes:5}));
  daysOff=[];bookingPolicy.booking_buffer_enabled=false;selectedDate=fx.date;
  setProviderViewImmediate('bookings');
  renderBookings();applyWriteAvailability();
  const later=new Date();later.setDate(later.getDate()+2);fx.day=localIsoDate(later);
  fx.add=(hour,edit='')=>{editingOfflineBookingId=edit;return queueOfflineBooking({clientName:'Тест '+hour,clientPhone:'700000000'+hour,serviceId:'s0',serviceName:'Тест один',date:fx.day,durationMinutes:30,time:hour+':00'})};
  fx.state=async()=>({memory:offlineBookingQueue.map(x=>[x.time,x.status]),stored:(await reliability.get(offlineBookingQueueKey()))?.data?.map(x=>[x.time,x.status])||[],calls:fx.calls,notes:fx.notes,rows:[...fx.db.values()].map(x=>x.booking_time),warning:document.querySelector('#offlineBookingQueueStatus')?.textContent});
  window.mockDb={rpc:async (name,args)=>{
    if(name!=='book_appointment')return {data:[],error:null};
    const id=args.p_request_id;fx.calls.push(args.p_time);
    if(fx.fail==='middle'&&args.p_time==='12:00:00')return {error:{message:'slot_unavailable'}};
    if(fx.fail!=='before')fx.db.set(id,{request_id:id,id,service_id:args.p_service,services:fx.services[0],booking_date:args.p_date,booking_time:args.p_time,client_name:args.p_client_name,client_phone:args.p_client_phone,duration_minutes:30,status:'confirmed'});
    if(['before','after'].includes(fx.fail))return {error:{message:'network'}};
    return {data:id}
  }};
  deliverTelegramClientNotification=async id=>{fx.notes.push(id);return {delivered:false,retryable:false,reason:'not_connected'}};
  stageOfflineBookingProviderNotice=()=>null;deliverOfflineBookingProviderNotice=()=>{};
  const realTerms=applyPerMinuteBookingTerms;
  saveBookingColor=async()=>true;applyPerMinuteBookingTerms=async()=>({ok:true});rollbackCreatedBookings=async()=>({ok:false});
  // Only the held-result probes instrument effects. Keep the production write-intent
  // checkpoint in the per-minute path, dropping its synthetic update response.
  fx.watch=()=>{
   fx.effects=[];fx.creates=[];
   const rpc=mockDb.rpc,finalize=finalizeQueuedBooking;
   mockDb.rpc=(name,args)=>{
    if(name==='book_appointment')fx.creates.push(args.p_request_id);
    else fx.effects.push(name);
    return rpc(name,args);
   };
   applyPerMinuteBookingTerms=(...args)=>{fx.effects.push('terms');return realTerms(...args)};
   mockDb.from=table=>table!=='bookings'?mockQuery():({update:changes=>{
    const where={},q={eq(k,v){where[k]=v;return q},async select(){
     const row=fx.db.get(where.id);
     if(table!=='bookings'||!row||where.performer_id!==uid)throw Error('unexpected terms target');
     fx.effects.push('update');Object.assign(row,changes);
     return {data:null,error:{message:'network'}};
    }};
    return q;
   }});
   finalizeQueuedBooking=(...args)=>{fx.effects.push('finalize');return finalize(...args)};
   saveClientNoteValue=async()=>{fx.effects.push('note');return true};
   saveBookingColor=async()=>{fx.effects.push('color');return true};
   rollbackCreatedBookings=async()=>{fx.effects.push('rollback');return {ok:false}};
   stageOfflineBookingProviderNotice=()=>{fx.effects.push('notice');return null};
   showOfflineBookingCompletion=()=>{fx.effects.push('completion')};
   fx.revise=()=>{
    const row=[...fx.db.values()][0];
    if(!row)throw Error('missing synthetic booking');
    Object.assign(row,{duration_minutes:45,original_price_rub:12,total_price_rub:540,primary:{duration:45,price:540},note:'new',color_key:'amber'});
    return structuredClone(row);
   };
   fx.inspect=async result=>{
    const saved=(await reliability.get(offlineBookingQueueKey()))?.data;
    const panel=document.querySelector('#offlineBookingQueuePanel');
    return {...result,saved,current:structuredClone(offlineBookingQueue),effects:fx.effects,creates:fx.creates,
     server:[...fx.db.values()],held:panel.querySelectorAll('.offline-booking-item [data-remove-offline-booking]:disabled').length,
     edit:panel.querySelectorAll('[data-edit-offline-booking]').length,retry:!panel.querySelector('#retryOfflineBookings').hidden,
     screen:panel.innerText,ok:fx.ok};
   };
  };
  fx.refresh=async()=>{allBookings=[...fx.db.values()];return {ok:true}};
  fx.connect=async(fail='',retry=false)=>{
   fx.online=true;writesAllowed=bookingCreationReady=true;fx.fail=fail;
   loadBookings=fx.refresh;await fx.refresh();
   fx.ok=await flushOfflineBookings({retryConflicts:retry});return fx.state()
  };
  await loadOfflineBookingQueue();
 },uid);
 log.runs.push({uid,width,ms:performance.now()-start});
 return p;
}
async function run(){
 const browser=await chromium.launch({headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 try{
 log.browser=browser.version();log.version=source('provider.html').toString().match(/src="provider\.js\?v=(\d+)/)?.[1];
 const ctx=await browser.newContext({serviceWorkers:'block',locale:'ru-RU',timezoneId:'Europe/Samara',reducedMotion:'reduce'});
 await ctx.routeWebSocket('**/*',s=>s.close());
 await ctx.route('**/*',async r=>{
  const req=r.request(),u=new URL(req.url()),n=decodeURIComponent(u.pathname.slice(1));
  if(u.origin+'/'===base&&n.startsWith('vendor/supabase-'))return r.fulfill({contentType:'application/javascript',body:'/* inert */'});
  if(u.origin+'/'!==base||req.method()!=='GET'||!/^[\w/-]+\.(js|html|css|svg|png|jpg|webp|woff2?|ico|webmanifest|json)$/.test(n)){
   if(log.blocked.length<10)log.blocked.push([u.hostname,req.method(),n]);return r.abort()
  }
  if(n==='config.js')return r.fulfill({contentType:'application/javascript',body:mock});
  if(n==='reliability.js')return r.fulfill({contentType:'application/javascript',body:source(n)});
  if(n==='provider.js')return r.fulfill({contentType:'application/javascript',body:source(n).toString().replace(/startProviderSession\(\);\s*initializePhoneAuth\(\);\s*initializeSocialAuth\(\);\s*$/,'window.testReady=true;')});
  if(!fs.existsSync(path.join(root,n)))return r.fulfill({status:404,body:''});
  return r.fulfill({path:path.join(root,n)})
 });
 const make=(id,w)=>boot(ctx,id,w),add=(p,h)=>p.evaluate(h=>fx.add(h),h),state=p=>p.evaluate(()=>fx.state());
 async function step(key,fn){
  try{log.tests[key]=await fn();console.log(key,JSON.stringify(log.tests[key]).slice(0,140))}
  catch(e){log.tests[key]={error:e.stack?.slice(0,550)};console.log(key,'ERROR',e.message.slice(0,150));process.exitCode=1}
  finally{save();for(const p of ctx.pages())await p.close()}
 }
 const snap=(p,key)=>p.screenshot({path:path.join(output,key+'.png'),animations:'disabled'});
 await step('two',async()=>{
  const a=await make('A'),b=await make('A');
  const x=await add(a,11),y=await add(b,12);
  const before=await state(b);await a.close();await b.close();
  const c=await make('A'),reopened=await state(c);
  await snap(c,'reopened');
  return {x,y,before,reopened,after:await c.evaluate(()=>fx.connect())}
 });
 if(log.tests.two?.error)throw Error('boot failed');
 await step('read',async()=>{
  const a=await make('R'),b=await make('R');await add(a,11);
  await b.evaluate(async()=>{const get=reliability.get;reliability.get=async()=>{throw Error('failed')};try{await loadOfflineBookingQueue()}finally{reliability.get=get}});
  const y=await add(b,12);return {y,state:await state(b)}
 });
 await step('remove',async()=>{
  const a=await make('D');await add(a,11);const b=await make('D');
  await a.locator('[data-remove-offline-booking]').first().click();
  await a.waitForFunction(async()=>!(await fx.state()).stored.length);
  return {removed:await state(a),after:await b.evaluate(()=>fx.connect())}
 });
 await step('edit',async()=>{
  const a=await make('E');await add(a,11);
  const id=await a.evaluate(async()=>{offlineBookingQueue[0].status='conflict';await saveOfflineBookingQueue();return offlineBookingQueue[0].id});
  const b=await make('E'),x=await a.evaluate(id=>fx.add(12,id),id),y=await b.evaluate(id=>fx.add(13,id),id);
  return {x,y,state:await state(b)}
 });
 await step('race',async()=>{
  const a=await make('S');await add(a,11);const b=await make('S');
  return Promise.all([a.evaluate(()=>fx.connect()),b.evaluate(()=>fx.connect())])
 });
 const probe=async(p,mode)=>p.evaluate(async mode=>{
  fx.watch();
  if(mode==='terms')fx.services[0].duration_minutes=1;
  const added=await queueOfflineBooking({clientName:'Тест 11',clientPhone:'70000000011',serviceId:'s0',serviceName:'Тест один',date:fx.day,durationMinutes:30,time:'11:00',note:'old',color:'sky'});
  if(!added.ok||added.duplicate)throw Error('draft missing');
  const [draft]=(await reliability.get(offlineBookingQueueKey())).data;
  if(mode==='found'){
   fx.db.set(draft.id,{id:'existing-id',request_id:draft.id,status:'confirmed',booking_date:draft.date,booking_time:'11:00:00',service_id:'s0',services:fx.services[0],client_name:draft.clientName,client_phone:draft.clientPhone});
   fx.revise();
  }
  return draft;
 },mode);
 const inspect=(p,fail='',retry=false)=>p.evaluate(async a=>fx.inspect(await fx.connect(...a)),[fail,retry]);
 for(const mode of ['before','after','terms','found','middle']){
  await step(mode,async()=>{
   const a=await make(mode);
   if(mode==='middle'){
    await add(a,11);await add(a,12);await add(a,13);
    const first=await a.evaluate(m=>fx.connect(m),mode);
    return {first,last:await a.evaluate(()=>fx.connect('',true))}
   }
   const draft=await probe(a,mode),first=await inspect(a,mode);
   const fresh=mode==='before'?null:await a.evaluate(()=>fx.revise());
   const automatic=await inspect(a),last=await inspect(a,'',true);
   await a.locator('#offlineBookingQueuePanel').waitFor({state:'visible'});
   await snap(a,'held-'+mode);
   return {draft,first,fresh,automatic,last}
  })
 }

 for(const width of [390,760,1440]){
  await step('screen'+width,async()=>{
   const p=await make('P'+width,width);
   await p.evaluate(()=>{
    fx.online=true;
    fx.tick=()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok())));
    fx.rows=n=>Array.from({length:n},(_,i)=>({id:'A'+(i+1),client_name:'Пример '+(i+1),client_phone:'7000000000'+i,booking_date:localIsoDate(new Date(Date.now()+Math.floor(i/4)*86400000)),booking_time:(10+i%8)+':00:00',service_id:'s0',services:fx.services[0],duration_minutes:30,status:'confirmed',provider_note:'private-'+i,location_id:i%2?'north':'south'}));
    fx.server=fx.rows(4);allBookings=fx.rows(2);
    fx.failed=true;
    const q={select:()=>q,eq:()=>q,order:async()=>fx.failed?{error:{message:'Failed to fetch'}}:{data:fx.services}};
    mockDb.from=name=>name==='services'?q:mockQuery();
    loadBookingSettings=loadClientNotes=loadClientLabels=loadBookingSessionItems=loadBookingOutcomes=async()=>({ok:true});loadRemoteBookingColors=async()=>true;
    organizationController.load=teamCalendarController.load=async()=>({ok:true});flushPendingMetadata=applyAutomaticVisitOutcomes=async()=>{};
    queryAllProviderBookings=async()=>({data:structuredClone(fx.server)});
    loadAutomaticBookingBreaks=async()=>({ok:true});
    loadSchedule=loadDaysOff=async()=>({ok:true});
    scheduleSynchronizationRetry=startLiveUpdates=()=>{};
    fx.take=async()=>{
     const s=performance.now(),pending=synchronizeProvider(),first=performance.now()-s;
     const ok=await pending,ready=performance.now()-s;await fx.tick();
     return {ok,first,ready,visible:performance.now()-s,source:bookingSourceItems().map(x=>x.id),saved:(await readProviderCache('bookings'))?.data?.map(x=>x.id),cache:bookingsSnapshotFromCache,services:ownServices.length,status:$('#syncState').title,summary:$('#selectedDateSummary').textContent,overflow:document.documentElement.scrollWidth-innerWidth,canWrite:writesAllowed,offline:canQueueOfflineBooking()}
    }
   });
   await p.evaluate(()=>saveProviderOfflineSnapshot());
   const partial=await p.evaluate(()=>fx.take());await snap(p,'partial'+width);
   const empty=await p.evaluate(()=>{fx.server=[];return fx.take()});
   const retry=await p.evaluate(()=>{fx.failed=false;fx.server=fx.rows(4);return fx.take()});
   const filters=await p.evaluate(async()=>{
     currentFilter='all';bookingSearchQuery='Пример 3';const query=applyBookingQuery(filteredBookings()).map(x=>x.id);
     bookingSearchQuery='';currentFilter='day';const orig=selectedDate;selectedDate=fx.day;const day=filteredBookings().length;selectedDate=orig;
     const reset=filteredBookings().map(x=>x.id);
     const normal=fx.services,checks=[];
     for(const count of [1,0,4]){fx.services=count===4?normal:[];fx.server=fx.rows(count).map(r=>({...r,id:(count===1?'B':'A')+r.id.slice(1)}));const r=await fx.take();checks.push([r.source,r.services,r.summary])}
     return {query,day,reset,checks}
   });
   const bad=await p.evaluate(async()=>{
    await reliability.put(providerCacheKey('bookings'),{bad:true});
    let err='';
    try{await hydrateCachedBookings();bookingSourceItems()}catch(e){err=e.name}
    allBookings=fx.server;
    return err
   });
   if(width===390)log.metrics=await p.evaluate(async()=>{
    const m=[],heap=()=>performance.memory?.usedJSHeapSize;
    fx.failed=true;
    for(const size of [4,500]){
     fx.server=fx.rows(size);const start=heap();
     for(let i=0;i<30;i++){const r=await fx.take();m.push({size,i,ready:r.ready,first:r.first,visible:r.visible,count:r.source.length,saved:r.saved?.length})}
     m.push({size,start,end:heap(),long:fx.long.splice(0)})
    }
    return m
   });
   return {partial,empty,retry,bad,filters}
  });
  await step('draft'+width,async()=>{
   const p=await make('F'+width,width);
   await p.evaluate(()=>{selectedDate=fx.day;openNewBookingSheet('11:00')});
   await p.locator('#newBookingName').fill('Пример Контроль');
   await p.locator('#newBookingPhone').fill('79990001122');
   await p.keyboard.press('Tab');
   const prior=await p.evaluate(()=>({name:readNewBookingDraft()?.name,focus:document.activeElement.id,overflow:document.documentElement.scrollWidth-innerWidth}));
   await p.evaluate(()=>{closeBookingSheet();setProviderViewImmediate('clients');setProviderViewImmediate('bookings');openNewBookingSheet('11:00')});
   await p.locator('#newBookingName').waitFor();
   const name=await p.locator('#newBookingName').inputValue();
   await snap(p,'form'+width);
   const quota=await p.evaluate(async()=>{const method=reliability.changeQueue?'changeQueue':'put',put=reliability[method];reliability[method]=async()=>{throw new DOMException('Quota','QuotaExceededError')};try{return await fx.add(15)}finally{reliability[method]=put}});
   const btn=p.locator('#newBookingSubmit');
   if(await btn.isEnabled())await btn.click();
   await p.waitForTimeout(180);
   return {prior,name,quota,stored:await state(p),form:await p.evaluate(()=>[!!$('#newBookingForm')&&!$('#bookingSheet').hidden,$('#newBookingError')?.innerText])}
  })
 }
 await step('metrics',async()=>{
  const p=await make('M');
  return p.evaluate(async()=>{
   const m=[];
   for(let i=0;i<30;i++){
    // Each lost ACK leaves its own durable hold. Never clear it to start another sample.
    currentUser={id:'M-'+i};sessionGeneration++;await loadOfflineBookingQueue();
    if(offlineBookingQueue.length)throw Error('sample not isolated');
    fx.online=false;offlineBookingCompletion=null;
    const t=performance.now(),pending=fx.add(11),first=performance.now()-t;
    const result=await pending,ready=performance.now()-t;
    await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
    const visible=performance.now()-t,s=performance.now();
    const lost=await fx.connect('after'),check=performance.now();
    const again=await fx.connect();
    m.push({i,ok:result.ok,first,ready,visible,lost:check-s,recovered:performance.now()-check,calls:again.calls.length,count:again.rows.length,queued:lost.stored[0]?.[1]});
    const entry=(await reliability.get(offlineBookingQueueKey())).data[0];
    if(!entry||!fx.db.has(entry.id)||again.stored.length!==1||again.stored[0][1]!=='server_check_pending')throw Error('sample lost its hold');
    m[i].requestId=entry.id;
    fx.db.clear();allBookings=[];
   }
   for(const x of m){
    const rows=(await reliability.get(offlineBookingQueueKey('M-'+x.i))).data;
    if(rows.length!==1||rows[0].id!==x.requestId||rows[0].attempts!==1||rows[0].step!=='создание записи'||rows[0].status!=='server_check_pending')throw Error('sample overwritten');
   }
   return m
  })
 });
 await step('isolation',async()=>{
  const a=await make('U');await add(a,11);
  const b=await make('V');const before=await state(b);
  const after=await b.evaluate(()=>fx.connect());
  return {before,after,original:await state(a)}
 });

 await step('storage',async()=>{
   const p=await make('A-cache'),q=await make('B-cache');
   await p.evaluate(async()=>{fx.online=true;await saveProviderOfflineSnapshot();fx.online=false});
   const self=await p.evaluate(async()=>[await hydrateOfflineBookingInputs(currentUser.id,sessionGeneration,null),canQueueOfflineBooking(),offlineBookingStatusText()]);
   const other=await q.evaluate(async()=>[await readProviderOfflineSnapshot(),await hydrateOfflineBookingInputs(currentUser.id,sessionGeneration,null),canQueueOfflineBooking()]);
   const stale=await p.evaluate(async()=>{
    fx.online=true;let finish;
    queryAllProviderBookings=()=>new Promise(done=>{finish=done});
    const pending=loadBookings({silent:true,deferPresentation:true});
    currentUser={id:'B-cache'};sessionGeneration++;allBookings=[{id:'B1'}];
    finish({data:[{id:'A1'}]});
    return [await pending,allBookings.map(r=>r.id)]
   });
   return {self,other,stale}
 });
 await step('duplicate',async()=>{
   const p=await make('duplicate');
   const both=await p.evaluate(()=>Promise.all([fx.add(11),fx.add(11)]));return {both,local:await state(p),server:await p.evaluate(()=>fx.connect())}
 });
 await step('restart',async()=>{
   const p=await make('restart'),draft=await probe(p,'after'),first=await inspect(p,'after');
   const fresh=await p.evaluate(()=>fx.revise());
   await p.close();const q=await make('restart');
   await q.evaluate(row=>{fx.watch();fx.db.set(row.request_id,row)},fresh);
   const automatic=await inspect(q),last=await inspect(q,'',true);
   return {draft,first,fresh,automatic,last,calls:last.calls}
 });
 await step('marker',async()=>{
  const p=await make('marker');
  return p.evaluate(()=>{providerRecentLogins('ab-a@example.invalid');providerRecentLogins('ab-b@example.invalid');renderProviderRecentLogins();return [...document.querySelectorAll('#providerRecentLogins button')].map(b=>[b.textContent,b.title,b.ariaLabel])})
 });

 await step('twoForms',async()=>{
  const a=await make('forms'),b=await make('forms');
  for(const [p,h] of [[a,11],[b,12]]){
   await p.evaluate(h=>{selectedDate=fx.day;openNewBookingSheet(h+':00')},h);
   await p.locator('#newBookingName').fill('Тест '+h);
   await p.locator('#newBookingPhone').fill('799900011'+h);
   await p.locator('#newBookingSubmit').click();
   await p.waitForFunction(()=>$('#bookingSheet').hidden||!$('#newBookingError')?.hidden)
  }
  const before=await state(b);await a.close();await b.close();
  const c=await make('forms');return {before,after:await c.evaluate(()=>fx.connect())}
 });
 await step('quotaForm',async()=>{
  const p=await make('Q');
  await p.evaluate(()=>{selectedDate=fx.day;openNewBookingSheet('11:00');reliability[reliability.changeQueue?'changeQueue':'put']=async()=>{throw new DOMException('quota','QuotaExceededError')}});
  await p.locator('#newBookingName').fill('Тест квоты');
  await p.locator('#newBookingPhone').fill('79990001122');
  await p.locator('#newBookingSubmit').click();
  await p.locator('#newBookingError').waitFor();
  return p.evaluate(()=>[$('#newBookingName').value,$('#newBookingError').innerText,offlineBookingQueue.length])
 });

 await step('readUnavailable',async()=>{
  const a=await make('noRead');await add(a,11);const b=await make('noRead');
  const result=await b.evaluate(async()=>{
   const get=IDBObjectStore.prototype.get;
   IDBObjectStore.prototype.get=function(k){if(k===offlineBookingQueueKey())throw new DOMException('unavailable','InvalidStateError');return get.call(this,k)};
   try{await loadOfflineBookingQueue();return await fx.add(12)}finally{IDBObjectStore.prototype.get=get}
  });
  const before=await state(b);
  await b.evaluate(()=>loadOfflineBookingQueue());await add(b,12);
  return {result,before,after:await b.evaluate(()=>fx.connect())}
 });
 await step('overlap',async()=>{
  const a=await make('overlap'),b=await make('overlap');
  const ok=await Promise.all([add(a,11),add(b,12)]);
  return {ok,before:await state(b),after:await b.evaluate(()=>fx.connect())}
 });

 await step('simultaneousAdds',async()=>{
   const a=await make('two-0'),b=await make('two-0');
   const r=[];
   for(let i=0;i<30;i++){
    const uid='two-'+i;
    for(const p of [a,b])await p.evaluate(async id=>{currentUser={id};sessionGeneration++;await loadOfflineBookingQueue()},uid);
    const ok=await Promise.all([add(a,11),add(b,12)]),s=await state(a);
    r.push({i,ok:ok.every(x=>x.ok),times:s.stored.map(x=>x[0]).sort()})
   }
   return r
 });
 {
  assert.equal(Object.keys(log.tests).length,27,'all scenarios required');
  for(const [key,value] of Object.entries(log.tests))assert(!value?.error,key);
  const t=log.tests,pair=['11:00:00','12:00:00'];
  assert.deepEqual(log.errors,[]);assert.deepEqual(log.blocked,[]);
  for(const k of ['two','twoForms','overlap','readUnavailable']){
   assert.deepEqual(t[k].after.calls.slice().sort(),pair,k);
   assert.deepEqual(t[k].after.stored,[],k)
  }
  assert(t.simultaneousAdds.every(x=>x.ok&&x.times.join()==='11:00,12:00'));
  assert(!t.readUnavailable.result.ok);assert.deepEqual(t.readUnavailable.before.stored,[['11:00','pending']]);
  assert.deepEqual(t.read.state.stored.map(x=>x[0]),['11:00','12:00']);
  assert.equal(t.remove.after.calls.length,0);assert.equal(t.race.flatMap(x=>x.calls).length,1);
  assert(t.edit.x.ok&&!t.edit.y.ok);assert.deepEqual(t.edit.state.stored,[['12:00','pending']]);
  assert.equal(t.restart.calls.length,0);assert.equal(t.duplicate.server.calls.length,1);
  for(const [key,step] of Object.entries({before:'создание записи',after:'создание записи',terms:'условия записи',found:'данные записи',restart:'создание записи'})){
   const {draft,first,fresh,automatic,last}=t[key];
   assert(draft.id&&draft.attempts===0&&draft.status==='pending');
   const attempted=key!=='found',serverId=key==='found'?'existing-id':key==='terms'?draft.id:undefined;
   const [held]=first.saved;
   assert.equal(held.id,draft.id);assert.equal(held.attempts,Number(attempted));
   assert.equal(held.step,step);assert.equal(held.status,'server_check_pending');assert.equal(held.serverBookingId,serverId);
   assert.equal(held.note,'old');assert.equal(held.color,'sky');
   if(key==='terms'){
    assert.equal(first.server[0].duration_minutes,30);
    assert.equal(first.server[0].total_price_rub,15000);
   }
   if(key==='found')assert.deepEqual(first.server,[fresh]);
   if(key==='before')assert.deepEqual(first.server,[]);
   else{
    assert.equal(first.server.length,1,key);assert.equal(first.server[0].request_id,draft.id);
    assert.equal(fresh.request_id,draft.id);assert.equal(fresh.id,key==='found'?'existing-id':draft.id);
    assert.equal(fresh.duration_minutes,45);assert.equal(fresh.original_price_rub,12);assert.equal(fresh.total_price_rub,540);
    assert.deepEqual(fresh.primary,{duration:45,price:540});assert.equal(fresh.note,'new');assert.equal(fresh.color_key,'amber');
   }
   for(const x of [first,automatic,last]){
    const prior=attempted&&(x===first||key!=='restart');
    assert.equal(x.ok,false,key);assert.deepEqual(x.calls,prior?['11:00:00']:[],key);
    assert.deepEqual(x.creates,prior?[draft.id]:[],key);
    assert.deepEqual(x.effects,key==='terms'?['terms','update']:[],key);
    assert.deepEqual(x.notes,[],key);assert.deepEqual(x.saved,[held],key);assert.deepEqual(x.current,[held],key);
    assert.deepEqual(x.stored,[['11:00','server_check_pending']],key);
    assert.equal(x.held,1);assert.equal(x.edit,0);assert.equal(x.retry,false);
    assert.match(x.warning,/Сверьте результат в расписании/i);assert(x.screen.toLowerCase().replace(/\s+/g,' ').includes('нужна сверка · '+step),key);
    if(x!==first)assert.deepEqual(x.server,fresh?[fresh]:[],key);
   }
  }
  assert.equal(t.terms.first.stored[0][1],'server_check_pending');
  assert.deepEqual(t.middle.first.stored,[['12:00','conflict']]);assert.equal(t.middle.last.rows.length,3);
  assert.deepEqual(t.storage.other,[null,false,false]);assert.equal(t.storage.stale[0].stale,true);
  assert.equal(t.isolation.after.calls.length,0);assert.equal(t.quotaForm[2],0);
  for(const width of [390,760,1440]){
   const x=t['screen'+width],y=t['draft'+width];
   for(const q of [x.partial,x.empty,x.retry])assert.deepEqual(q.source,q.saved);
   assert.equal(x.partial.source.length,4);assert.equal(x.empty.source.length,0);assert(!x.partial.canWrite&&x.retry.ok);
   assert(!x.bad);assert.deepEqual(x.filters.reset,['A1','A2','A3','A4']);
   assert.equal(y.name,'Пример Контроль');assert(!y.quota.ok);assert.equal(y.stored.stored.length,1)
  }
  assert(log.metrics.filter(x=>x.i>=0).every(x=>x.count===x.size&&x.saved===x.size));
  assert.equal(t.metrics.length,30);assert.equal(new Set(t.metrics.map(x=>x.requestId)).size,30);
  assert(t.metrics.every(x=>x.ok&&x.count===1&&x.calls===x.i+1&&x.queued==='server_check_pending'));
  log.verified=true;console.log('PASS integrity');
 }

 await ctx.close()
 }finally{save();await browser.close()}
}
run().catch(e=>{console.error(e.message.slice(0,300));process.exitCode=1});
