import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../provider.js', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('let providerFourController = null;'), source.indexOf('async function providerBookingFingerprint('));
function fixture(org = null) {
  const form = { isConnected:true, dataset:{} }, sheet = { hidden:false };
  const state = { org, form, mounts:[], recents:[], notices:[], loads:0, hold:null };
  const controller = { async organization() {}, async booking(form, draft) { state.mounts.push({form,draft}); } };
  const box = {
    currentUser:{id:'actor-a'}, sessionGeneration:1,
    bindNewBookingRecents:request=>state.recents.push(request.form),
    organizationController:{getActiveOrganization:()=>state.org},
    $:id=>id === '#newBookingForm' ? state.form : id === '#bookingSheet' ? sheet : null,
    sessionIsCurrent:(user,generation)=>box.currentUser?.id === user && box.sessionGeneration === generation,
    loadProviderFeatureScript:async()=>{state.loads++;if(state.hold)await state.hold;},
    window:{MinutaFourProviderTools:{create:()=>controller}},
    db:{}, requireWrites(){}, normalizePhone:value=>value, buildClients:()=>[],
    saveNewBookingDraft(){}, requestProviderConfirmation(){}, notify:text=>state.notices.push(text)
  };
  vm.createContext(box);vm.runInContext(code,box);
  return {state,box,form,sheet,call:(method,...args)=>box.providerFour(method,...args)};
}
const orgA = {id:'org-a',current_role:'owner'};
let passed = 0;
async function check(name, run) { await run();passed++;console.log('PASS '+name); }
await check('an early form receives its original guest draft once workspace becomes ready', async()=>{
  const f=fixture(), draft={id:'guest-a',name:'Saved guest'};
  await f.call('booking',f.form,draft);
  assert.equal(f.state.mounts.length,0);
  assert.equal(f.state.recents.length,0);
  f.state.org=orgA;await f.call('organization');
  assert.equal(f.state.mounts.length,1);
  assert.equal(f.state.mounts[0].form,f.form);assert.equal(f.state.mounts[0].draft,draft);
  await Promise.all([f.call('organization'),f.call('organization')]);
  assert.equal(f.state.mounts.length,1,'workspace refresh must preserve an edited guest');
  assert.deepEqual(f.state.recents,[f.form]);
});
await check('a ready workspace still mounts normally only once',async()=>{
  const f=fixture(orgA);await f.call('booking',f.form,null);await f.call('organization');
  assert.equal(f.state.mounts.length,1);
  assert.deepEqual(f.state.recents,[f.form]);
});
for(const change of ['closed','replaced','detached','logout','session'])await check('ignore pending form after '+change,async()=>{
  const f=fixture();await f.call('booking',f.form,{name:'old'});
  if(change==='closed')f.sheet.hidden=true;
  if(change==='replaced')f.state.form={isConnected:true};
  if(change==='detached')f.form.isConnected=false;
  if(change==='logout')f.box.currentUser={id:'actor-b'};
  if(change==='session')f.box.sessionGeneration++;
  f.state.org=orgA;await f.call('organization');assert.equal(f.state.mounts.length,0);
  assert.equal(f.state.recents.length,0);
});
for(const change of ['closed','replaced','organization','session'])await check('ignore in-flight load after '+change,async()=>{
  const f=fixture(orgA);let release;
  f.state.hold=new Promise(resolve=>{release=resolve;});
  const pending=f.call('booking',f.form,{name:'old'});
  if(change==='closed')f.sheet.hidden=true;
  if(change==='replaced')f.state.form={isConnected:true};
  if(change==='organization')f.state.org={id:'org-b',current_role:'owner'};
  if(change==='session')f.box.sessionGeneration++;
  release();await pending;await f.call('organization');assert.equal(f.state.mounts.length,0);
});
await check('replacement form keeps its own draft',async()=>{
  const f=fixture();await f.call('booking',f.form,{name:'old'});
  const form={isConnected:true,dataset:{}};f.state.form=form;
  const draft={name:'new'};await f.call('booking',form,draft);
  f.state.org=orgA;await f.call('organization');
  assert.equal(f.state.mounts.length,1);assert.equal(f.state.mounts[0].form,form);assert.equal(f.state.mounts[0].draft,draft);
  assert.deepEqual(f.state.recents,[form]);
});
console.log(`PASS ${passed} startup and lifecycle scenarios`);
