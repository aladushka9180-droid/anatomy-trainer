// Exercise the actual journal and metadata readers with controlled local promises.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
const src = readFileSync(new URL('../provider.js', import.meta.url), 'utf8');
const read = (start,end) => {
  const pos = src.indexOf(start), after = src.indexOf(end,pos);
  assert.ok(pos >= 0 && after > pos);
  return src.slice(pos, after);
};
const source = [
  read('function shouldTryCompatibleProviderRead(', 'function waitlistPeriodLabel('),
  read('async function loadRemoteBookingColors(', 'function isScheduleBlock('),
  read('function applyCachedBookings(', 'async function hydrateOfflineBookingInputs('),
  read('async function loadAutomaticBookingBreaks(', 'const SCHEDULE_CREATE_HINT_STORAGE_PREFIX')
].join('\n');
function journal() {
  const row = { id:'test', service_id:'svc', status:'confirmed', payment_status:'pending',
    deposit_amount_rub:100, total_price_rub:1000, booking_time:'11:00:00', duration_minutes:30,
    services:{ name:'Тест', price_rub:1000, duration_minutes:30 }, booking_series:{ occurrence_count:2 } };
  const date = '2026-12-15';
  const stats = { draws:0, local:0, writes:0, requests:0 };
  const holder = {};
  const b = vm.createContext({
    currentUser:{ id:'actor' }, sessionGeneration:1, bookingsRequestRevision:0, selectedDate:date,
    navigator:{ onLine:true }, $:() => holder, window:{ MinutaProviderReadFetch:{isConnectionError:() => true} },
    allBookings:[row], bookingColors:new Map([['test','auto']]), bookingNotes:new Map([['test','']]),
    pendingBookingColors:new Map(), pendingBookingNotes:new Map(), validBookingColor:v=>v,
    persistBookingColors(){},persistBookingNotes(){}, providerBookingRenderRevision:1,
    automaticBookingBreakSegments:new Map([[date,[]]]), automaticBookingBreaksRemoteAvailable:true,parseLocalIsoDate:x=>x,
    sessionIsCurrent:(user,n)=>user===b.currentUser.id&&n===b.sessionGeneration,
    queryAllProviderBookings:async()=>{stats.requests++;return { data:structuredClone([row]) };},
    readProviderCache:async()=>{stats.local++;return { data:structuredClone([row]), savedAt:'cached' };},
    saveProviderCache:async()=>{stats.writes++;return { savedAt:'fresh' };},
    renderBookingData(){ stats.draws++; }, colors:[{id:'test',color_key:'auto',provider_note:''}],
    db:{ rpc:async()=>({data:[]}), from:()=>({select:()=>({eq:async()=>({data:b.colors})})}) }
  });
  vm.runInContext(source,b);
  return { b, row, stats, load:(options={})=>b.loadBookings({ silent:true,skipTimelineMoveRecovery:true,...options }) };
}
test('same data with reordered JSON keys keeps the rendered day and does not read local storage', async()=>{
  const {b,row,stats,load}=journal();
  b.queryAllProviderBookings=async()=>({data:[Object.fromEntries(Object.entries(row).reverse())]});
  assert.equal((await load()).ok,true);
  assert.equal(stats.local,0);
  assert.equal(stats.draws,0);
  assert.equal(stats.writes,1);
  assert.equal(b.bookingsSnapshotSavedAt,'fresh');
  await load({silent:false});
  assert.equal(stats.draws,1,'replace explicit loading state even for identical rows');
});
for(const [field,value] of Object.entries({booking_time:'10:00:00',service_id:'other',organization_id:'branch',
  location_id:'next',duration_minutes:45,payment_status:'paid',deposit_amount_rub:200,total_price_rub:950,
  services:{name:'Тест',price_rub:1000,duration_minutes:60},booking_series:{occurrence_count:3},provider_note:'note'})){
  test('refresh visible journal when only '+field+' changes',async()=>{
    const {b,row,stats,load}=journal();
    b.queryAllProviderBookings=async()=>({data:[{...row,[field]:value}]});
    assert.equal((await load({deferPresentation:true})).ok,true);
    assert.equal(stats.draws,1);
    assert.equal(stats.local,0);
  });
}
test('changing only breaks, remote notes or colors refreshes the journal once per change',async()=>{
  const {b,stats,load}=journal();
  b.db.rpc=async()=>({data:[{start_time:'11:30:00',end_time:'12:00:00'}]});
  await load();await load();assert.equal(stats.draws,1);
  b.colors[0].color_key='orange';await load();await load();assert.equal(stats.draws,2);
  b.colors[0].provider_note='new';await load();await load();assert.equal(stats.draws,3);
  b.pendingBookingColors.set('test',true);b.pendingBookingNotes.set('test',true);
  b.colors[0].provider_note='old';b.colors[0].color_key='blue';
  await load();assert.equal(stats.draws,3);
  assert.equal(b.bookingNotes.get('test'),'new');assert.equal(b.bookingColors.get('test'),'orange');
});
test('offline path reads exactly one snapshot and performs no network request or local writes',async()=>{
  const {b,stats,load}=journal();
  b.navigator.onLine=false;b.allBookings=[];
  assert.equal((await load()).cached,true);
  assert.deepEqual(stats,{draws:1,local:1,writes:0,requests:0});
  assert.equal(b.bookingsSnapshotFromCache,true);
});
test('superseded journal request cannot overwrite newer breaks or payments',async()=>{
  const {b,row,stats,load}=journal();
  let resolveBreaks,entered;
  const waiting=new Promise(resolve=>{entered=resolve;});
  b.db.rpc=()=>new Promise(resolve=>{resolveBreaks=resolve;entered();});
  const first=load();
  await waiting;
  b.db.rpc=async()=>({data:[{start_time:'13:00'}]});
  b.queryAllProviderBookings=async()=>({data:[{...row,payment_status:'paid'}]});
  assert.equal((await load()).ok,true);
  resolveBreaks({data:[{start_time:'11:30'}]});
  assert.equal((await first).stale,true);
  assert.equal(b.allBookings[0].payment_status,'paid');
  assert.equal(b.automaticBookingBreakSegments.get(b.selectedDate)[0].start_time,'13:00');
  assert.equal(stats.writes,1);
  assert.equal(stats.draws,1);
});
