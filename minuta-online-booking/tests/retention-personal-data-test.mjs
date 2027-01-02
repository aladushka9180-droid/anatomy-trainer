import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

const read = name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const source = read('retention-personal-data.js');
const provider = read('provider.js');
const day = '2027-01-15';
const scope = {userId:'own',organization:'org',role:'owner',session:2,revision:3};
const args = {scope,client:'known',service:'s',location:'l'};
const turn = () => new Promise(resolve=>setImmediate(resolve));

test('settings and matching active local booking are projected without phone matching',async()=>{
  for(const [patch,expected] of [[{},true],[{status:'cancelled'},false],[{cached:true},false],
    [{organization_id:'other'},false],[{client_card_account_id:'other'},false],[{is_imported_history:true},false],
    [{_sync_pending:true},false],[{booking_time:'11:04'},false]]){
    const {api}=await setup((ctx,d)=>{
      ctx.bookingsSnapshotSavedAt=new Date().toISOString();
      d.inactivity_days=33;
      ctx.visitWall=()=>day+'T11:05:00';
      ctx.allBookings.push({...ctx.allBookings[0],id:'next',booking_date:day,booking_time:'12:00',status:'confirmed',...patch});
    });
    assert.equal(api.facts.inactivityDays,33);
    assert.equal(api.facts.clients[0].upcoming,expected);
  }
});
test('limited history is not a complete service history and never enables a slot',async()=>{
  const {api}=await setup((ctx,d)=>{d.clients[0].completed_visits=4;});
  assert.equal(api.facts.clients[0].summaryOnly,true);
  assert.equal(await api.availability(args),null);
});
async function setup(change=()=>{}) {
  const account = {client_account_id:'known',client_name:'Тест',client_phone:'70000000000',completed_visits:3,
    last_visit_on:'2026-11-18',consent_status:'granted',eligible:true,performer_id:'own',last_booking_id:'visit2',last_sent_at:'2026-11-01T11:00:00Z'};
  const data = {current_role:'owner',organization_id:'org',clients:[account],enabled:true,personalHistoryComplete:true,
    deliveries:[{id:'d',client_account_id:'known',status:'sent',sent_at:account.last_sent_at}]};
  const allBookings = ['2026-09-10','2026-10-10','2026-11-18'].map((booking_date,i)=>({
    id:'visit'+i,organization_id:'org',location_id:'l',service_id:'s',services:{name:'Стрижка'},
    client_card_account_id:'known',booking_date,booking_time:'10:00:00',original_price_rub:350
  }));
  const events = {}, listeners = new Set(), calls=[], screens=[], records=new Map();
  let destroyed = 0, host = null;
  const controller = {
    subscribePersonal(fn){ listeners.add(fn); return ()=>listeners.delete(fn); },
    readOnlySnapshot:()=>({scope:{...scope},clients:[account]}),payload:data
  };
  const ctx = {
    window:{addEventListener:(event,fn)=>events[event]=fn,
      MinutaPersonalRetention:{mount(node,options) {
        assert.equal(host,node);
        screens.push(options);
        return ()=>destroyed++;
      }}},
    document:{
      getElementById(id){assert.equal(id,'retentionWorkspace'); return {prepend(node){host=node;}};},
      createElement:()=>({remove(){host=null;}}),head:{append(link){assert.equal(link.href,'retention-personal.css?v=1226');link.onload();}}
    },
    loadProviderFeatureScript:async name=>assert.equal(name,'retention-personal.js'),
    providerAssetVersion:'1226',navigator:{onLine:true},providerSessionTrust:'verified',organizationFeatureContextRevision:5,
    organizationController:{getActiveOrganization:()=>({id:'org',current_role:'owner'})},
    sessionIsCurrent:(user,n)=>user==='own' && n===2,retentionController:controller,
    businessTodayIso:()=>day,visitZone:()=>'UTC',
    visitWall:d=>d.getUTCFullYear()===2026?d.toISOString().slice(0,19):day+'T11:05:00',
    isScheduleBlock:()=>false,bookingReadConnectionUnavailable:false,bookingsSnapshotSavedAt:'now',bookingsSnapshotFromCache:false,
    outcomesRemoteAvailable:true,outcomesIncomplete:false,sessionItemsIncomplete:false,
    isPerMinuteBooking:()=>false,bookingSessionItems:new Map(),bookingCalculatedValue:item=>item.original_price_rub,
    normalizePhone:v=>v,allBookings,bookingOutcomes:new Map(allBookings.map(b=>[b.id,{booking_id:b.id,visit_status:'completed'}])),
    reliability:{get:async k=>records.get(k)||null,changeQueue:async (key,base,next)=>{
      assert.equal(key,'return33:own:org:owner');
      records.set(key,{data:structuredClone(next)});return true;
    }},
    db:{async rpc(name,p){calls.push(name);assert.equal(name,'get_minuta_retention_workspace');
      assert.deepEqual(structuredClone(p),{p_organization:'org'});return {data:structuredClone(data)};}},
    getFreeSlotsServerContext:async()=>({organizationId:'org',performerId:'own',locations:[{id:'l'}],
      resourceScheduling:true,mode:'organization',services:[{id:'s',location_ids:['l']}]}),
    async getFreeSlotsServerAvailability(input){
      assert.equal(input.from,day);assert.equal(input.to,'2027-01-21');assert.equal(input.locationId,'l');
      calls.push('slots');
      return {data:['09:00','12:00','12:00','15:00:00','10:00','17:00','23:03:28'].map(booking_time=>({booking_time,booking_date:day}))};
    }
  };
  change(ctx,data);
  runInNewContext(source,ctx);
  const connect=()=>ctx.window.MinutaPersonalRetentionData.connect(controller);
  connect(); await turn();
  return {api:screens[0],screens,events,records,calls,ctx,controller,data,connect,
    destroyed:()=>destroyed,emit:event=>[...listeners].forEach(fn=>fn(event)),host:()=>host};
}

test('loader is conditional and optional, all dynamic files match their worker keys',()=>{
  assert.match(provider,/sectionId==='retentionPanel'&&controller\.subscribePersonal\)void loadProviderFeatureScript\('retention-personal-data.js'\)/);
  assert.doesNotMatch(source,/prepare_minuta|finish_minuta|\.insert\(|\.update\(|\.delete\(|\.upsert\(|\.send\(/);
  const sw = read('sw.js');
  const version = sw.match(/CACHE_PREFIX\}v(\d+)/)[1];
  for (const f of ['retention-management.js','retention-personal.js','retention-personal-data.js','retention-personal.css']) {
    assert.equal(sw.split('./'+f+'?v='+version+"'").length,2);
  }
});
test('exact visit identity, no contact in facts, no unsolicited requests, two offers and recheck',async()=>{
  const {api,calls}=await setup();
  assert.ok(api.facts.clients[0].complete);
  assert.equal(api.facts.clients[0].previewOnly,false);
  assert.doesNotMatch(JSON.stringify(api.facts),/70000000000|Тест|message_snapshot/);
  assert.deepEqual(calls,[]);
  const reply=await api.availability(args);
  assert.deepEqual(Array.from(reply.slots,s=>s.time),['12:00','15:00']);
  assert.equal(await api.check({...args,slot:'unseen'}),null);
  assert.equal(await api.check({...args,slot:null}),null);
  assert.equal((await api.check({...args,slot:reply.slots[0].id})).ok,true);
  assert.deepEqual(calls,['slots','get_minuta_retention_workspace','slots']);
});
test('fully elapsed calendar period, known visit value, missing price or delivery coverage is not zero',async()=>{
  const {api}=await setup((ctx,d)=>d.deliveries.push({...d.deliveries[0],id:'d2'}));
  const stats=api.facts.stats;
  assert.equal(stats.returned,1);assert.equal(stats.marked,1);assert.equal(stats.completedKopecks,35000);
  assert.equal(stats.booked,null);assert.equal(stats.clicks,null);
  assert.equal((await setup(ctx=>ctx.sessionItemsIncomplete=true)).api.facts.stats.completedKopecks,null);
  assert.equal((await setup(ctx=>ctx.allBookings[2].original_price_rub=null)).api.facts.stats.completedKopecks,null);
  assert.equal((await setup((ctx,d)=>d.personalHistoryComplete=false)).api.facts.stats,null);
});
for (const [label,change] of Object.entries({
  cached:c=>c.bookingsSnapshotFromCache=true,missing:c=>c.outcomesIncomplete=true,
  samePhoneOnly:c=>delete c.allBookings[0].client_card_account_id,duplicate:c=>c.allBookings[1].id='visit0',
  tenant:c=>c.allBookings[1].organization_id='foreign',cancelled:c=>c.allBookings[1].status='cancelled',
  pending:c=>c.bookingOutcomes.get('visit0')._sync_pending=true,legacy:c=>delete c.bookingOutcomes.get('visit0').booking_id,
  imported:c=>c.allBookings[0].imported=true,last:(c,d)=>d.clients[0].last_visit_on='2026-11-20',
  count:(c,d)=>d.clients[0].completed_visits=4
})) test('no incomplete history: '+label,async()=>{
  const {api,calls}=await setup(change);
  assert.equal(api.facts.clients[0].complete,false);
  assert.equal(api.facts.stats,null);
  assert.equal(await api.availability(args),null);assert.equal(calls.length,0);
});
for (const [label,change] of Object.entries({
  owner:d=>d.current_role='specialist',consent:d=>d.clients[0].consent_status='revoked',
  ineligible:d=>d.clients[0].eligible=false,scope:d=>d.organization_id='other',number:d=>d.clients[0].client_phone='70000000001',
  prepared:d=>d.deliveries[0].status='prepared',truncated:d=>d.deliveries=Array(100).fill(d.deliveries[0]),
  ambiguous:d=>d.clients.push({...d.clients[0],client_account_id:'other'}),stale:d=>d.clients[0].last_booking_id='changed',
  disabled:d=>d.enabled=false
})) test('no approval after change: '+label,async()=>{
  const {ctx,data,api}=await setup();
  const offer=await api.availability(args);
  const next=structuredClone(data);change(next);
  ctx.db.rpc=async()=>({data:next});
  assert.equal(await api.check({...args,slot:offer.slots[0].id}),null);
});
test('disappearing slot and late callbacks cannot confirm',async()=>{
  const {api,ctx,emit,destroyed,host}=await setup();
  const {slots}=await api.availability(args);
  ctx.getFreeSlotsServerAvailability=async()=>({data:[]});
  assert.equal(await api.check({...args,slot:slots[0].id}),null);
  ctx.db.rpc=async()=>{emit('clear');return {data:ctx.retentionController.payload};};
  assert.equal(await api.check({...args,slot:slots[0].id}),null);
  assert.equal(host(),null);assert.equal(destroyed(),1);assert.equal(api.snapshot(),null);
});
test('exact branch, account and service are mandatory',async()=>{
  const {api,ctx,calls}=await setup();
  for(const delta of [{client:'x'},{service:'x'},{location:'x'},{scope:{...scope,revision:4}}]) {
    assert.equal(await api.availability({...args,...delta}),null);
  }
  ctx.getFreeSlotsServerContext=async()=>({performerId:'own',organizationId:'org',mode:'organization',resourceScheduling:false,services:[{id:'s'}],locations:[{id:'l'},{id:'l2'}]});
  assert.equal(await api.availability(args),null);assert.equal(calls.length,0);
});
test('scoped postponement persists only id and date, refusal on concurrent edit',async()=>{
  const {api,records,emit,ctx,screens,connect}=await setup();
  connect();assert.equal(screens.length,1);
  const d={...args,until:'2027-02-15'};
  const reply=await api.defer(d);assert.ok(reply.ok && reply.persistent);
  assert.deepEqual([...records.values()][0].data,[{id:'known',until:d.until}]);
  assert.equal(await api.availability(args),null);
  emit('clear');emit('ready');await turn();
  assert.equal(screens[1].facts.clients[0].until,d.until);
  ctx.reliability.changeQueue=async()=>false;
  assert.equal(await api.defer(d),null);
  const other=await setup(c=>c.reliability.changeQueue=async()=>false);
  assert.equal(await other.api.defer(d),null);
});
test('a month survives snapshot cleanup, clearing a device removes only the signed-out account',async()=>{
  const {api,records}=await setup();
  await api.defer({...args,until:'2027-02-15'});
  const clear=provider.match(/async function clearProviderDeviceData\([^\n]*\) \{[\s\S]*?\n\}/)[0];
  const maintenance=provider.match(/const providerCacheMaintenance = [\s\S]*?\.catch\(\(\) => \{\}\);/)[0];
  const removePrefix=async prefix=>{for (const k of records.keys()) if (k.startsWith(prefix)) records.delete(k);};
  const box={reliability:{removeExpired:removePrefix,removePrefix},PROVIDER_CACHE_MAX_AGE:7*86400000};
  records.set('return33:other:org:owner',{});records.set('provider:own:bookings-v3',{});
  await runInNewContext(maintenance+'\nproviderCacheMaintenance',box);
  assert.deepEqual([...records.keys()],['return33:own:org:owner','return33:other:org:owner']);
  await runInNewContext(clear+"\nclearProviderDeviceData('own',{preserveOfflineBookings:true})",box);
  assert.deepEqual([...records.keys()],['return33:other:org:owner']);
});
test('session-only fallback is cleared on logout',async()=>{
  const {api,events,emit,screens}=await setup(c=>c.reliability.get=async()=>{throw new Error('unavailable');});
  assert.equal((await api.defer({...args,until:'2027-01-16'})).persistent,false);
  emit('ready');await turn();assert.equal(screens[1].facts.clients[0].until,'2027-01-16');
  events['minuta:provider-session-reset']();emit('ready');await turn();
  assert.equal(screens[2].facts.clients[0].until,null);
});
test('late data and missing assets leave the original panel alone',async()=>{
  for (const change of [c=>c.providerSessionTrust='cached',c=>c.navigator.onLine=false,
    c=>c.document.head.append=link=>link.onerror(),c=>c.loadProviderFeatureScript=async()=>{throw new Error('unavailable');},
    c=>c.reliability.get=async()=>{c.organizationFeatureContextRevision++;return null;}]){
    const t=await setup(change);assert.equal(t.host(),null);assert.equal(t.screens.length,0);
  }
});
