import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const source=readFileSync(new URL('../provider.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const functions=['recentBookingContacts','bindNewBookingRecents','sessionIsCurrent','providerFourBookingIsCurrent',
  'normalizePhone','newBookingClientPhoneLabel','isScheduleBlock','hideNewBookingClientSuggestions',
  'renderNewBookingClientSuggestions','selectNewBookingClient','escapeHtml'].map(name=>{
  const start=source.indexOf('\nfunction '+name+'(');
  assert.ok(start>0,name);
  return source.slice(start,source.indexOf('\n}',start)+2).split(/\n(?=(?:async )?function )/)[1];
});
const booking=(id,phone,time,extra={})=>({id,organization_id:'org',client_name:'Name '+id,client_phone:phone,
  status:'confirmed',created_at:'2026-12-16T'+time+':00:00Z',...extra});
const first=booking('a','70000000001','12',{provider_note:'private',guest:'guest',payment_status:'paid',total_price_rub:8800});
function fixture(){
  const nodes={};
  for(const name of ['Name','Phone','Note','ClientSuggestions','RecentClients','Form']){
    nodes['#newBooking'+name]={value:'',dataset:{},isConnected:true,events:{},hidden:true,
      addEventListener(type,fn){this.events[type]=fn},setAttribute(){},replaceChildren(){this.innerHTML=''},
      querySelector:s=>nodes[s]||{focus(){}},dispatchEvent(){}};
  }
  nodes['#bookingSheet']={hidden:false};
  const form=nodes['#newBookingForm'],button=nodes['#newBookingRecentClients'],panel=nodes['#newBookingClientSuggestions'];
  const req={form,userId:'u',generation:3,organizationId:'org'};
  const org={id:'org',current_role:'specialist'};
  const applied=[];
  const ctx=vm.createContext({
    clearTimeout,Event,$:s=>nodes[s],notify(){},clientFramedAvatarMarkup:()=>'',newBookingClientSuggestionTimer:null,
    SCHEDULE_BLOCK_PHONE:'0000000000',allBookings:[first],providerFourBookingRequest:req,providerFourController:null,
    sessionGeneration:3,currentUser:{id:'u'},bookingMetadataRevision:2,activeClientOrganizationId:'org',
    organizationController:{getActiveOrganization:()=>org},newBookingMode:'client',newBookingRepeatVisit:null,
    editingOfflineBookingId:'',newBookingHistoricalMode:false,writesAllowed:true,bookingCreationReady:true,
    bookingsSnapshotSavedAt:'current',bookingsSnapshotFromCache:false,bookingDeferredMode:()=>false,bookingUsesDemoData:()=>false,
    applyNewBookingClient:contact=>applied.push(contact),newBookingClientSuggestionMap:new Map()
  });
  vm.runInContext(functions.join('\n'),ctx);
  ctx.bindNewBookingRecents(req);
  return {ctx,nodes,form,button,panel,org,applied};
}

test('recent list ranks creation time, normalizes duplicates and projects contacts only',()=>{
  const {ctx}=fixture();
  ctx.allBookings=[booking('old','8 (000) 000-00-01','09',{booking_date:'2030-01-01'}),first,
    booking('b','70000000002','11',{performer_id:'u'}),booking('c','70000000003','08'),
    booking('d','70000000004','07'),booking('e','70000000005','06'),booking('f','70000000006','10')];
  const recent=ctx.recentBookingContacts('u','org');
  assert.deepEqual(Array.from(recent,r=>r.id),['a','b','f','c','d']);
  assert.deepEqual(Object.keys(recent[0]).sort(),['displayPhone','id','name','phone','time']);
  assert.equal(recent[0].displayPhone,'+7 (000) 000-00-01');
  assert.equal(ctx.allBookings[0].id,'old');
});
test('foreign, cancelled, imported, malformed and block rows are not contacts',()=>{
  const {ctx}=fixture();
  ctx.allBookings=[{organization_id:'other'},{organization_id:null},{performer_id:'other'},{status:'cancelled'},
    {status:'unknown'},{is_imported_history:true},{client_name:' '},{client_phone:'1234'},{id:null},
    {client_phone:'0000000000'},{created_at:null}].map(extra=>({...first,...extra}));
  assert.equal(ctx.recentBookingContacts('u','org').length,0);
});
test('selection resolves the displayed contact after reordering',()=>{
  const {ctx,button,applied,panel}=fixture();
  button.events.click();assert.equal(panel.hidden,false);
  ctx.allBookings.unshift(booking('b','70000000002','13'));
  ctx.selectNewBookingClient('0');
  assert.equal(applied.length,1);assert.equal(applied[0].phone,first.client_phone);
  assert.equal(panel.innerHTML,'');assert.equal(ctx.newBookingClientSuggestionMap.size,0);
});
for(const [what,change] of Object.entries({
  session:x=>x.ctx.sessionGeneration++, user:x=>x.ctx.currentUser.id='other', role:x=>x.org.current_role='admin',
  organization:x=>x.org.id='other', revision:x=>x.ctx.bookingMetadataRevision++, request:x=>x.ctx.providerFourBookingRequest=null,
  form:x=>x.form.isConnected=false, sheet:x=>x.nodes['#bookingSheet'].hidden=true, cache:x=>x.ctx.bookingsSnapshotFromCache=true,
  offline:x=>x.ctx.bookingDeferredMode=()=>true, demo:x=>x.ctx.bookingUsesDemoData=()=>true,
  stale:x=>x.ctx.bookingsSnapshotSavedAt='', block:x=>x.ctx.newBookingMode='block', historical:x=>x.ctx.newBookingHistoricalMode=true,
  repeat:x=>x.ctx.newBookingRepeatVisit={}, edit:x=>x.ctx.editingOfflineBookingId='q', guest:x=>x.form.dataset.guestExpected='true',
  invalidGuest:x=>x.form.dataset.guestContextInvalid='true', guestSelection:x=>x.ctx.providerFourController={snapshot:()=>({})},
  nameDraft:x=>x.nodes['#newBookingName'].value='typed', phoneDraft:x=>x.nodes['#newBookingPhone'].value='700',
  note:x=>x.nodes['#newBookingNote'].value='existing', deleted:x=>x.ctx.allBookings=[],
  renamed:x=>x.ctx.allBookings=[{...first,client_name:'different'}], cancelled:x=>x.ctx.allBookings=[{...first,status:'cancelled'}]
})){
  test('refuses stale selection on change to '+what,()=>{
    const x=fixture();x.button.events.click();assert.equal(x.panel.hidden,false);
    change(x);x.ctx.selectNewBookingClient('0');
    assert.equal(x.applied.length,0);assert.equal(x.panel.hidden,true);assert.equal(x.panel.innerHTML,'');
  });
}
