// Check operation counts and results rather than machine-specific timings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n','\n');
const source = read('provider.js');
const fn = name => {
  const pos = source.search(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
  assert.ok(pos >= 0, name);
  const first = source.slice(pos, source.indexOf('\n',pos));
  return first.endsWith('}') ? first : source.slice(pos, source.indexOf('\n}',pos)+2);
};
{
  const window = {};
  vm.runInNewContext(read('client-directory.js'),{window});
  const catalog = [{id:1,name:'Массаж'},{id:2,name:'МАССАЖ'},{id:3,name:'Уход'}];
  const keys = [];
  const nameKey = x => { keys.push(x); return x.toLowerCase(); };
  const outcome = b => ({visit_status:b.outcome || 'completed'});
  const row = (service_id,name) => ({service_id,services:{name},booking_date:'2026-01-01'});
  const client = {phone:'a',name:'А',bookings:[row('2','Другое'),row(null,'массаж'),row(null,'УХОД')]};
  const get = () => window.MinutaClientDirectory.facts(client,outcome,catalog,nameKey,new Date());
  assert.deepEqual(structuredClone([...get().visited]),[['id:2','МАССАЖ'],['name:массаж','массаж'],['id:3','Уход']]);
  catalog[1].name = 'Стопы';
  assert.deepEqual(structuredClone([...get().visited]),[['id:2','Стопы'],['id:1','Массаж'],['id:3','Уход']]);
  const root = {querySelector(){return this},addEventListener(){},close(){}};
  const controller = window.MinutaClientDirectory.create({root,outcome,services:()=>catalog,nameKey,refresh(){},getLabels:()=>({}),today:()=>''});
  const clients = Array.from({length:350},(_,i)=>({...client,phone:String(i),bookings:[row(1,'Массаж')]}));
  keys.length=0;
  const result = controller.apply(clients,'','org1');
  assert.equal(result.length,350);
  // One key per catalog row, then one per distinct visited option, not per client.
  assert.deepEqual(keys,[...catalog.map(service=>service.name),'Массаж']);
  assert.equal(result[0].directoryVisitCount,1);
  clients[0].bookings[0].outcome = 'no_show';
  assert.equal(controller.apply(clients,'','org2').find(c=>c.phone==='0').directoryVisitCount,0);
}
{
  const row = (id,booking_date,phone='79001234567') => ({id,booking_date,booking_time:'09:00:00',client_phone:phone,status:'confirmed'});
  const list = [row('a','2026-11-01'),row('b','2026-11-03','8 900 123-45-67'),row('c','2026-12-01'),
    {...row('d','2026-11-05'),status:'cancelled'},row('e','2026-11-06','79001111111')];
  const context = {allBookings:list,SCHEDULE_BLOCK_PHONE:'0000000000',VISIT_WINDOW_MS:30*86400000,REGULAR_CLIENT_COMPLETED_VISITS:10,
    bookingOutcome:b=>({visit_status:b.status==='cancelled'?'scheduled':'completed'})};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('var visitOrganization;'),source.indexOf('function businessTodayIso('))+['classifyVisitHistory','isScheduleBlock','bookingStart','bookingVisitContext','bookingCountsAsCompletedVisit','normalizePhone'].map(fn).join('\n'),context);
  const visits={};
  assert.equal(context.bookingVisitContext(list[2],visits).visitNumber,3);
  assert.equal(context.bookingVisitContext(list[1],visits).visitNumber,2);
  assert.equal(context.bookingVisitContext(list[0],visits).visitNumber,1);
  list[0].status='cancelled';
  assert.equal(context.bookingVisitContext(list[2],{}).visitNumber,2);
}
{
  const pending=[], frames=[], writes=[], draws=[];
  const context = {
    currentUser:{id:'local'},sessionGeneration:1,calendarView:'day',currentFilter:'day',
    bookingPolicy:{booking_buffer_enabled:true},automaticBookingBreakSegments:new Map(),automaticBookingBreaksRemoteAvailable:true,
    db:{rpc:(name,{p_date})=>new Promise(resolve=>pending.push({resolve,p_date}))},
    sessionIsCurrent:(user,n)=>user==='local' && n===context.sessionGeneration,
    parseLocalIsoDate:x=>x,localIsoDate:x=>x,rememberSelectedDate(){},renderDateStrip(){},setFilter(){},renderSelectedDateTitle(){},
    renderBookings(){draws.push(context.selectedDate)},saveProviderOfflineSnapshot(){writes.push(context.selectedDate)},
    requestAnimationFrame:cb=>frames.push(cb)
  };
  vm.createContext(context);
  vm.runInContext('let dateSelectionRevision = 0;\n'+fn('selectScheduleDate')+'\n'+fn('loadAutomaticBookingBreaks'),context);
  const select=context.selectScheduleDate, flush=()=>frames.splice(0).forEach(f=>f());
  const settle=async (i,data)=>{pending[i].resolve({data});await new Promise(r=>setImmediate(r))};
  const a='2026-12-15',b='2026-12-16';
  select(a);select(b);select(a);flush();
  assert.deepEqual(draws,[a]);
  assert.equal(pending.length,1);
  select(b);flush();select(a);flush();
  const segments=[{start_time:'16:00',end_time:'16:30',segment_fingerprint:'new'}];
  await settle(2,segments);
  await settle(1,[]);await settle(0,[]);
  assert.deepEqual(context.automaticBookingBreakSegments.get(a),segments);
  assert.deepEqual(draws,[a,b,a,a]);
  assert.deepEqual(writes,[a]);
  select(a);flush();await settle(3,structuredClone(segments));
  assert.equal(draws.length,5);
  assert.equal(writes.length,1);
  select(a);flush();await settle(4,[]);
  assert.equal(draws.length,7);
  assert.equal(writes.length,2);
  select(b);flush();context.sessionGeneration++;await settle(5,segments);
  assert.equal(context.automaticBookingBreakSegments.has(b),false);
}
{
  const nearest=source.slice(source.indexOf('const nearestMobileDate ='),source.indexOf('const previewMobileDate ='));
  let reads=0, center=0;
  const children=Array.from({length:241},(_,i)=>({x:i*56,getBoundingClientRect(){reads++;return {left:this.x-25,right:this.x+25}}}));
  const pick=Function('dateStrip',nearest+'\nreturn nearestMobileDate;')({children,getBoundingClientRect:()=>({left:center-160,right:center+160})});
  for(center=-30;center<13560;center+=2){
    reads=0;
    const expected=children.reduce((best,c)=>Math.abs(c.x-center)<Math.abs(best.x-center)?c:best);
    assert.equal(pick(),expected);
    assert.ok(reads<=8);
  }
}
{
  const noop=()=>{};
  let requests=0;
  const context = {
    loadClientNotes:noop,loadClientLabels:noop,loadBookingOutcomes:noop,loadBookingSessionItems:noop,
    loadClientAvatars:noop,loadWaitlist:async()=>{requests++;return {ok:true}},
    navigator:{onLine:true},sessionIsCurrent:()=>true,writesAllowed:true,renderBookingData:noop,setSyncState:noop
  };
  vm.createContext(context);
  vm.runInContext(fn('synchronizeProviderTables'),context);
  const tables=['booking_waitlist_requests','organization_waitlist_requests'];
  assert.equal(await context.synchronizeProviderTables(tables,'local',1),true);
  assert.equal(requests,1);
  assert.equal(await context.synchronizeProviderTables(tables,'local',1),true);
  assert.equal(requests,2);
}
{
  const frames=[], painted=[];
  const dashboard={dataset:{activeView:'bookings'}};
  const context={metadataRenderFrame:0,providerBookingRenderFrame:0,providerBookingRenderRevision:3,
    providerBookingViewRevisions:new Map([['clients',3],['bookings',3]]),
    currentUser:{id:'local'},selectedClientPhone:null,$:()=>dashboard,
    requestAnimationFrame:cb=>frames.push(cb),
    renderClients:()=>painted.push('clients'),renderBookings:()=>painted.push('bookings')};
  vm.createContext(context);
  vm.runInContext(fn('refreshBookingMetadataViews')+'\n'+fn('renderProviderBookingView'),context);
  context.refreshBookingMetadataViews();
  context.refreshBookingMetadataViews(true);
  assert.equal(frames.length,1);
  frames.shift()();
  assert.deepEqual(painted,['bookings']);
  context.renderProviderBookingView('clients');
  context.renderProviderBookingView('clients');
  assert.deepEqual(painted,['bookings','clients']);
  dashboard.dataset.activeView='settings';
  context.refreshBookingMetadataViews(true);
  frames.shift()();
  assert.equal(painted.length,2);
  context.renderProviderBookingView('clients');
  assert.equal(painted.length,3);
}
{
  const timers=new Set();
  const arm=callback=>{timers.add(callback);return callback};
  const clear=callback=>timers.delete(callback);
  const context={
    document:{hidden:false},currentUser:{id:'local'},topbarClockTimer:null,notificationTimer:null,
    setInterval:arm,setTimeout:arm,clearInterval:clear,clearTimeout:clear,
    renderNotifications(){},renderTopbarDateTime(){}
  };
  vm.createContext(context);
  vm.runInContext(['stopTopbarClock','startTopbarClock','syncProviderDisplayTimers'].map(fn).join('\n'),context);
  for(let i=0;i<20;i++){
    context.document.hidden=false;context.syncProviderDisplayTimers();assert.equal(timers.size,2);
    context.document.hidden=true;context.syncProviderDisplayTimers();assert.equal(timers.size,0);
  }
  context.currentUser=null;context.document.hidden=false;context.syncProviderDisplayTimers();
  assert.equal(timers.size,0);
}
{
  const html=read('provider.html'), worker=read('sw.js');
  const version=html.match(/src="provider\.js\?v=(\d+)"/)[1];
  for(const name of ['client-directory.js','settings-nav-scroll.js','settings-smart-search.js','voice-wake.js']){
    assert.ok(worker.includes('./'+name+'?v='+version),name);
  }
  assert.ok(html.includes('src="client-directory.js?v='+version+'"'));
  for(const name of ['provider-day-runtime.js','schedule-break-icons.js']){
    assert.ok(html.includes('src="'+name+'?v='+version+'"'));
    assert.ok(worker.includes('./'+name+'?v='+version));
  }
}
{
  let reads=0,override='';
  const body={dataset:{providerTextScale:'default'},style:{getPropertyValue:()=>override}};
  const window={};
  vm.runInNewContext(read('schedule-break-icons.js'),{
    window,document:{readyState:'loading',body,addEventListener(){}},
    getComputedStyle:()=>{reads++;return {getPropertyValue:()=>override||(body.dataset.providerTextScale==='large'?'2px':'0px')}},
    isScheduleBlock:item=>item.block
  });
  const height=window.PrimeTimeScheduleGrid.height,items=[{duration_minutes:15},{block:true,duration_minutes:5}];
  for(let i=0;i<30;i++)assert.equal(height(items,true),136);
  assert.equal(reads,1);
  body.dataset.providerTextScale='large';assert.equal(height(items,true),160);
  override='4px';assert.equal(height(items,true),184);
  assert.equal(height(items,false),76);
  override='';assert.equal(height(items,true),160);
  assert.equal(reads,4);
}
{
  let now=Date.parse('2026-12-15T19:59:58Z'), replacements=0, minutes=0, days=0;
  const label=data=>({
    firstChild:{data,nodeType:3,nextSibling:null},
    get textContent(){return this.firstChild.data},
    set textContent(value){this.firstChild.data=value;replacements++}
  });
  const time=label('--:--'), date=label('Сегодня'), markerTime=label('');
  const marker={dataset:{start:'0',end:'1440',hourHeight:'60'},style:{},toggleAttribute(){},
    setAttribute(key,value){assert.equal(key,'aria-label');this.aria=value;minutes++},querySelector(){return markerTime}};
  const box=vm.createContext({
    Date:class extends Date { constructor(){super(now)} },
    $:key=>key==='#todayLabel'?date:time, $$:()=>[marker],
    refreshBusinessDay(){box.renderedBusinessToday=box.businessTodayIso();days++}
  });
  vm.runInContext(source.slice(source.indexOf('var visitOrganization;'),source.indexOf('function businessTodayIso('))+['businessTodayIso','businessClock','renderTopbarDateTime','updateScheduleNowMarkers'].map(fn).join('\n'),box);
  box.renderedBusinessToday=box.businessTodayIso();
  box.renderTopbarDateTime();
  replacements=0;
  for(const stamp of ['23:59:59','00:00:00','00:00:01']){
    now+=1000;
    box.renderTopbarDateTime();
    assert.equal(time.textContent,stamp);
    assert.equal(time.dateTime,new Date(now).toISOString());
    assert.equal(markerTime.textContent,stamp.slice(0,5));
    assert.equal(marker.aria,'Сейчас '+stamp.slice(0,5));
  }
  assert.equal(marker.style.top,'0px');
  assert.equal(minutes,2);
  assert.equal(days,1);
  assert.equal(replacements,1,'only the date changes child nodes across midnight');
}
{
  let assignments=0,refreshes=0,value='hours';
  const selector={options:[{value:'hours',hidden:false,disabled:false},{value:'team',hidden:false,disabled:false}],
    get value(){return value},set value(v){assignments++;value=v}};
  const buttons=selector.options.map(o=>({dataset:{sectionTarget:o.value},hidden:false}));
  const nav={querySelectorAll:()=>buttons};
  const box=vm.createContext({
    providerSectionSelector:()=>selector,refreshSectionNavigation(){refreshes++},$$:()=>buttons,
    providerSectionPresentation:new WeakMap()
  });
  vm.runInContext(['syncProviderSectionSelector','refreshChangedSectionNavigation','setProviderSectionElementVisible'].map(fn).join('\n'),box);
  for(let n=0;n<40;n++)box.syncProviderSectionSelector(nav,buttons[0]);
  assert.equal(assignments,0);
  buttons[0].hidden=true;
  box.syncProviderSectionSelector(nav,buttons[1]);
  assert.equal(assignments,1);
  assert.equal(selector.value,'team');
  assert.equal(selector.options[0].disabled,true);
  assert.equal(selector.options[0].hidden,true);
  const mutation=(id,oldValue,hidden,button=false)=>({target:{id,matches:()=>button,hasAttribute:()=>hidden},oldValue});
  box.refreshChangedSectionNavigation([mutation('dateStrip',null,true),mutation('hours','',true)]);
  assert.equal(refreshes,0,'calendar and identical hidden writes never update settings');
  box.refreshChangedSectionNavigation([mutation('hours',null,true),mutation('team','',false)]);
  box.refreshChangedSectionNavigation([mutation('',null,true,true)]);
  assert.equal(refreshes,2,'a batch of hidden target changes or direct navigation changes updates the menu');
  const attrs=new Map([['aria-hidden','false']]);
  let writes=0;
  const section={style:{display:'grid'},getAttribute:k=>attrs.get(k)??null,hasAttribute:k=>attrs.has(k),
    setAttribute(k,v){writes++;attrs.set(k,v)},removeAttribute(k){writes++;attrs.delete(k)},
    toggleAttribute(k,yes){if(yes)this.setAttribute(k,'');else this.removeAttribute(k)}};
  box.setProviderSectionElementVisible(section,false);
  box.setProviderSectionElementVisible(section,false);
  assert.equal(writes,2);
  assert.equal(section.style.display,'none');assert.ok(attrs.has('inert'));
  box.setProviderSectionElementVisible(section,true);
  assert.equal(section.style.display,'grid');assert.ok(!attrs.has('inert'));assert.equal(attrs.get('aria-hidden'),'false');
}
{
  const nodes={'#providerConnectionGuidance':{hidden:true}};
  const queue=[];
  const box={window:{},navigator:{onLine:true},currentUser:{id:'tester'},providerSessionTrust:'cached',
    connectionGuidanceActor:'',connectionGuidanceRecovery:null,offlineBookingAccessReady:false,
    bookingReadConnectionUnavailable:false,canQueueOfflineBooking:()=>false,requestAnimationFrame:cb=>queue.push(cb),
    $:id=>nodes[id]??={}};
  vm.runInNewContext(read('provider-connection-guidance.js'),box);
  vm.runInNewContext(fn('renderProviderConnectionGuidance'),box);
  const panel=nodes['#providerConnectionGuidance'];
  box.renderProviderConnectionGuidance();box.renderProviderConnectionGuidance();
  assert.equal(queue.length,1);assert.equal(panel.hidden,true);
  box.providerSessionTrust='verified';queue.shift()();
  assert.equal(panel.hidden,true,'no obsolete checking banner after fast verification');
  box.providerSessionTrust='cached';box.renderProviderConnectionGuidance();queue.shift()();
  assert.equal(panel.hidden,false,'a pending check is visible at paint');
  assert.equal(nodes['#providerConnectionGuidanceTitle'].textContent,'Проверяем доступ');
  box.providerSessionTrust='verified';box.renderProviderConnectionGuidance();assert.equal(panel.hidden,true);
  box.navigator.onLine=false;box.renderProviderConnectionGuidance();
  assert.equal(panel.hidden,false);assert.equal(nodes['#providerConnectionGuidanceTitle'].textContent,'Нет интернета');
  box.currentUser=null;box.renderProviderConnectionGuidance();assert.equal(panel.hidden,true);
}
{
  const handlers={};
  const dateStrip={
    dataset:{},children:[],scrollLeft:0,classList:{toggle(){},remove(){}},
    getBoundingClientRect:()=>({left:0,right:300}),querySelectorAll:()=>[],
    addEventListener:(name,fn)=>{handlers[name]=fn}
  };
  const window={matchMedia:()=>({matches:true}),setTimeout:()=>1,clearTimeout(){}};
  const render=fn('renderDateStrip');
  const start=render.indexOf('if (!dateStrip.dataset.scrollInteractionsBound)');
  assert.ok(start>0);
  vm.runInNewContext(render.slice(start,render.indexOf('  updateCalendarViewControls();',start)),{dateStrip,window});
  const startTouch=()=>handlers.touchstart({touches:[{clientX:240,clientY:100}]});
  const swipe=()=>{startTouch();handlers.touchmove({touches:[{clientX:65,clientY:101}]});handlers.touchend({})};
  const click=detail=>{
    let blocked=false;
    handlers.click({detail,target:{closest:()=>true},preventDefault(){blocked=true},stopImmediatePropagation(){}});
    return blocked;
  };
  swipe();assert.equal(click(1),true,'compatibility click belonging to the swipe stays suppressed');
  swipe();startTouch();handlers.touchend({});
  assert.equal(click(1),false,'a new tap after a swipe must not be eaten');
  swipe();assert.equal(click(0),false,'keyboard activation is independent of touch compatibility clicks');
}
{
  const strip = {hidden:false}, filters = {hidden:false};
  let pressedWrites = 0;
  const buttons = ['day','week','month','day','week','month'].map(calendarView => {
    const classes = new Set(), attrs = new Map();
    return {dataset:{calendarView}, classes,
      classList:{toggle:(key,flag)=>flag?classes.add(key):classes.delete(key)},
      getAttribute:k=>attrs.get(k), setAttribute(k,v){pressedWrites++;attrs.set(k,v)}};
  });
  const box = {$$:s=>s==='[data-calendar-view]'?buttons:[], $:s=>s==='#dateStrip'?strip:filters,
    currentFilter:'day',calendarView:'day',journalMode:'list',teamCalendarController:{isTeamMode:false},
    matchMedia:()=>({matches:true}),updateJournalModeButtons(){},updateBookingQueryTools(){}};
  vm.runInNewContext(fn('updateCalendarViewControls'),box);
  for (const mode of ['day','month','week','day']) {
    box.calendarView=mode;
    box.updateCalendarViewControls();
    for (const b of buttons) {
      const active=b.dataset.calendarView===mode;
      assert.equal(b.classes.has('is-calendar-period'),active);
      assert.equal(b.classes.has('active'),active);
      assert.equal(b.getAttribute('aria-pressed'),String(active));
    }
    assert.equal(strip.hidden,mode!=='day');
    assert.equal(filters.hidden,mode!=='day');
    const writes=pressedWrites;
    box.updateCalendarViewControls();
    assert.equal(pressedWrites,writes,'changing dates in the same period does not rewrite aria-pressed');
  }
  box.teamCalendarController.isTeamMode=true;
  box.updateCalendarViewControls();
  assert.equal(filters.hidden,true);
  const calendar=read('provider-schedule-minimal.css');
  assert.doesNotMatch(calendar,/:has\([^\n{}]*data-calendar-view[^\n{}]*\.active\)/);
  assert.match(calendar,/:has\(\.calendar-view-toggle \[data-calendar-view="day"\]\.is-calendar-period\)/);
  const report=read('statistics-audit-ui.css');
  for(const metric of ['revenue','efficiency'])assert.ok(report.includes(':has([data-report-team-metric="'+metric+'"].is-team-metric)'));
  for(const code of [source,read('statistics-audit-provider.js')])assert.match(code,/const active = button.dataset.reportTeamMetric === reportTeamMetric;\s*button.classList.toggle\('active', active\);\s*button.classList.toggle\('is-team-metric', active\);\s*button.setAttribute\('aria-pressed', String\(active\)\);/);
}
{
  const desktop = () => ({
    currentUser:{id:'u1'}, sessionGeneration:2, org:'org-1',
    providerSectionMobileQuery:{matches:false}, $:()=>({hidden:false}),
    selectedDate:'2026-12-17', currentFilter:'day', calendarView:'day', journalMode:'timeline',
    reportDataSource:'own', window:{innerWidth:1440,scrollY:463}
  });
  const setup = () => {
    const c=desktop();
    c.organizationController={getActiveOrganization:()=>({id:c.org})};
    vm.runInNewContext('let scheduleScroll = null;\n'+fn('scheduleReturnTop'),c);
    assert.equal(c.scheduleReturnTop('bookings','clients',true),0);
    c.window.scrollY=0;
    return c;
  };
  const c=setup();
  assert.equal(c.scheduleReturnTop('clients','services',true),0);
  assert.equal(c.scheduleReturnTop('services','bookings',true),463);
  assert.equal(c.scheduleReturnTop('clients','bookings',true),0);
  assert.equal(setup().scheduleReturnTop('clients','bookings',false),0);
  for(const delta of [{sessionGeneration:3},{currentUser:{id:'u2'}},{currentUser:null},{org:'org-2'},
    {selectedDate:'2026-12-18'},{currentFilter:'past'},{calendarView:'month'},{journalMode:'list'},
    {reportDataSource:'demo'},{providerSectionMobileQuery:{matches:true}},{window:{innerWidth:1280,scrollY:0}}]){
    const changed=Object.assign(setup(),delta);
    assert.equal(changed.scheduleReturnTop('clients','bookings',true),0);
  }
}
{
  let writes = 0;
  const holder = {
    children: [], get childElementCount(){return this.children.length;},
    get childNodes(){return this.children;},
    replaceChildren(...nodes){writes++; this.children = nodes;},
    set textContent(value){this.replaceChildren(); this.range = value;},
    get textContent(){return this.range;}
  };
  const context = {
    $:()=>holder, selectedDate:'2026-12-16', parseLocalIsoDate:d=>new Date(d+'T12:00:00'),
    calendarRangeTitle:view=>view === 'day' ? context.selectedDate : view,
    document:{createElement:()=>({
      childNodes:[], get firstChild(){return this.childNodes[0];},
      get textContent(){return this.firstChild?.data;},
      set textContent(data){writes++; this.childNodes=[{nodeType:3,data}];}
    })}
  };
  vm.runInNewContext(fn('renderSelectedDateTitle'),context);
  const render = context.renderSelectedDateTitle;
  render('day');
  const [normal,mobile] = holder.children;
  const dateNode = normal.firstChild;
  assert.equal(mobile.textContent,'Среда');
  render('day');
  assert.equal(writes,3);
  context.selectedDate='2026-12-17';
  render('day');
  assert.equal(holder.children[0].firstChild,dateNode);
  assert.equal(dateNode.data,context.selectedDate);
  assert.equal(mobile.textContent,'Четверг');
  for (const view of ['week','month']) {
    render(view);
    assert.equal(holder.children.length,0);
    assert.equal(holder.textContent,view);
  }
  render('day');
  assert.equal(holder.children[1].textContent,'Четверг');
}
console.log('PASS directory, visit history, rapid dates, stale replies, breaks, gestures, clock, section navigation, schedule scroll, calendar modes, team metrics and PWA keys');
