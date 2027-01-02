import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const {adapter,publicLink}=createRequire(import.meta.url)('../hot-windows-provider.js');
const actor=randomUUID(),organizationId=randomUUID(),locationId=randomUUID(),serviceId=randomUUID(),offerId=randomUUID();
const role='owner', date='2031-02-20',ctx={actor,organizationId,role,locationId,serviceId,slug:'minuta-'+'a'.repeat(22),locations:[{id:locationId}],scope:'A',date,waitlist:true};
const offer={offerId,revision:randomUUID(),performerId:actor,locationId,serviceId,date,time:'17:00',state:'active',minLead:15,expiresAt:'2100-01-01T14:00:00Z'};
const raw={locationId,serviceId,date,today:date,role,locations:ctx.locations,offers:[offer],slots:[{minLead:15,maxLead:35}],
  settings:{lead:15,revision:randomUUID()},timeZone:'Europe/Samara',capabilities:{read:true,share:true,waitlist:true},services:[{id:serviceId,performerId:actor}]};
const profile={locationId,hotWindowsVersion:1,shortCode:'demo',url:'https://primetime-booking.primetime-booking-ru.workers.dev/r/demo'};
const result=profiles=>async()=>({ok:true,json:async()=>({connected:true,profiles})});
const write={action:'publish',date,serviceId,locationId,lead:15,requestId:randomUUID()};
function demo() {
 const state={who:ctx,reads:0,log:[],ok:()=>({data:raw}),save:()=>({data:{revision:offer.revision,savedId:offerId}})};
 const api=adapter({current:()=>state.who,get:result([profile]),rpc:(name,args)=>{
  assert.equal(args.p_organization,organizationId);
  assert.equal(args.p_location,locationId);
  if(name==='get_minuta_hot_workspace_v1'){++state.reads;return state.ok();}
  assert.equal(name,'write_minuta_hot_window_v1');state.log.push(args.p_command);return state.save();
 }});
 return {api,state};
}
test('exact public target only and no personal data',async()=>{
 const url=await publicLink(ctx,offer,async(u,opts)=>{
  assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');
  assert.equal(u.pathname,'/api/provider-public-link');
  assert.equal(u.searchParams.get('performerId'),actor);
  return result([profile])();
 });
 assert.equal(url,profile.url+'?hot='+offerId);
 for(const rows of [[],[profile,profile],[{...profile,hotWindowsVersion:undefined}],[{...profile,locationId:randomUUID()}],[{...profile,shortCode:'other'}],
  [{...profile,url:profile.url+'?fake'}],[{...profile,url:'https://other.invalid/r/demo'}]]){
  assert.equal(await publicLink(ctx,offer,result(rows)),'');
 }
});
test('single-service window follows Samara server day through day seven, including month and leap-day boundaries',async()=>{
 for(const [today,lastDay,beyond] of [['2031-12-29','2032-01-05','2032-01-06'],['2032-02-22','2032-02-29','2032-03-01']]){
  for(const d of [today,lastDay,beyond,'2031-01-01']){
   const {api,state}=demo();
   const open=d===today||d===lastDay;
   state.ok=()=>({data:{...raw,today,date:d,offers:[{...offer,date:d}]}});
   const view=await api.read({date:d,offerId});
   assert.equal(view.lastDay,lastDay);
   assert.equal(view.slots.length,open?1:0);
   assert.equal(view.capabilities.share,open);
   assert.equal(view.offers.length,1);
   if(d===beyond){
    await assert.rejects(api.write({...write,date:d}),{code:'stale'});
    assert.equal(state.log.length,0);
   }
  }
 }
});
test('menu does not resolve profiles en masse, reads the saved ID after successful commit',async()=>{
 const {api,state}=demo();
 assert.equal((await api.read({},false)).capabilities.share,false);
 await api.read({});
 const x=await api.write(write);
 assert.equal(state.reads,3);assert.equal(x.savedId,offerId);
 assert.equal(x.capabilities.share,true);assert(api.allowedUrl(x.offers[0].url));
 api.reset();assert(!api.allowedUrl(x.offers[0].url));
 await assert.rejects(api.write(write));assert.equal(state.log.length,1);
});
test('no UI admission for stale role, branch, unsafe time limits or invalid ownership',async()=>{
 for(const bad of [{role:'specialist'},{slots:[{minLead:14,maxLead:1440}]},{settings:{...raw.settings,lead:0}},
   {slots:[{minLead:15,maxLead:10081}]},{settings:{...raw.settings,lead:10081}},{services:[{id:serviceId}]},
   {locationId:randomUUID()},{offers:[{...offer,locationId:randomUUID()}]},{capabilities:{read:false}}]){
  const {api,state}=demo();state.ok=()=>({data:{...raw,...bad}});await assert.rejects(api.read({}),{code:'denied'});
 }
 const {api,state}=demo();
 await api.read({});
 for(const lead of [NaN,0,-1,14,15.1,10081,'15'])await assert.rejects(api.write({...write,lead}),{code:'invalid'});
 await assert.rejects(api.write({...write,serviceId:randomUUID()}),{code:'stale'});
 state.who={...ctx,scope:'B'};await assert.rejects(api.write(write),{code:'denied'});assert.equal(state.log.length,0);
});
test('late response on a new session is discarded and mapped errors exclude database details',async()=>{
 const {api,state}=demo();const promise=api.read({});state.who=null;
 await assert.rejects(promise);state.who=ctx;await api.read({});
 for(const [message,code] of Object.entries({hot_terms_changed:'price_changed',hot_expired:'expired',slot_unavailable:'occupied',request_conflict:'stale'})){
  state.save=()=>({error:{code:'P0001',message}});
  await assert.rejects(api.write(write),{code,message:'hot_window'});
 }
 state.save=()=>({error:{code:'503',message:'invalid'}});
 await assert.rejects(api.write(write),/unconfirmed/);
});
test('a lost refresh after saving is not treated as a rejected command',async()=>{
 const {api,state}=demo();await api.read({});
 state.ok=()=>({error:{code:'42501'}});await assert.rejects(api.write(write),/unconfirmed/);
 state.ok=()=>({data:raw});await api.write(write);
 assert.deepEqual(state.log,[write,write]);
});
