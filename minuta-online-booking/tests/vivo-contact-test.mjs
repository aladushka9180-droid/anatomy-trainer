import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const source=readFileSync(new URL('../booking-twelve.js',import.meta.url),'utf8');
const start=source.indexOf('// A contact can return');
assert.ok(start>0);
function fixture(){
  const nodes={},document={getElementById:id=>nodes[id]};
  for(const id of ['newBookingName','newBookingPhone','newBookingContactPicker','newBookingLocation','newBookingForm','bookingSheet']){
    nodes[id]=Object.assign(new EventTarget(),{id,value:'',hidden:false,disabled:false,isConnected:true,ownerDocument:document});
  }
  const form=nodes.newBookingForm,button=nodes.newBookingContactPicker,win=new EventTarget();
  win.top=win;
  const ids=[],calls=[],apply=[],hints=[];
  let timeout;
  const c={window:win,document,crypto:webcrypto,AbortController,currentUser:{id:5},sessionGeneration:1,
    sessionIsCurrent:(user,g)=>c.currentUser?.id===user&&g===c.sessionGeneration,
    newBookingMode:'client',activeClientOrganizationId:'A',organizationFeatureContextRevision:0,bookingEditorRevision:0,
    PrimeTimeAndroidCalls:{isAvailable:()=>true,openContactPicker:id=>{ids.push(id);return true}},
    setTimeout:f=>{timeout=f;return 5},clearTimeout:()=>{timeout=null}};
  vm.runInNewContext(source.slice(start),c);
  const request=(web=()=>{calls.push('web');return []})=>c.minutaPickContact(form,button,web,x=>apply.push(x),x=>hints.push(x));
  const respond=(id,status='ok')=>c.minutaContactResult(id,status,'Учебный','+70000000123');
  return {c,form,button,request,respond,ids,calls,nodes,apply,hints,expire:()=>timeout()};
}

test('Native selection binds exactly one result to a string ID and never opens two pickers',async()=>{
  const {request,c,button,ids,respond,calls,apply}=fixture();
  await request();await request();
  assert.equal(ids.length,1);const id=ids[0];assert.match(id,/^\d{1,24}$/);
  assert.equal(c.minutaContactPending(id),true);
  for(const wrong of [null,undefined,+id,id+'1']){assert.equal(c.minutaContactPending(wrong),false);respond(wrong)}
  assert.equal(apply.length,0);respond(id);respond(id);
  assert.equal(apply.length,1);assert.equal(apply[0].name[0],'Учебный');
  assert.equal(c.minutaContactPending(id),false);assert.equal(button.disabled,false);
  await request();respond(id);assert.equal(apply.length,1);assert.equal(c.minutaContactPending(ids[1]),true);
  respond(ids[1],'cancel');assert.deepEqual(calls,[]);
});
const cases={
  'new account':({c})=>c.currentUser.id++,
  'sign in again':({c})=>c.sessionGeneration++,
  'organization':({c})=>c.activeClientOrganizationId='B',
  'organization revision':({c})=>c.organizationFeatureContextRevision++,
  'different editor':({c})=>c.bookingEditorRevision++,
  'block mode':({c})=>c.newBookingMode='block',
  'new form':({nodes})=>nodes.newBookingForm={},
  'other document':({form})=>form.ownerDocument={},
  'detached':({form})=>form.isConnected=false,
  'sheet closed':({nodes})=>nodes.bookingSheet.hidden=true,
  'new input':({nodes})=>nodes.newBookingPhone={},
  'typed and erased':({form})=>form.dispatchEvent(new Event('input')),
  'mode changed and restored':({form})=>{const e=new Event('click');form.closest=()=>true;form.dispatchEvent(e)},
  'new name':({nodes})=>nodes.newBookingName.value='A',
  'new phone':({nodes})=>nodes.newBookingPhone.value='0',
  'new location':({nodes})=>nodes.newBookingLocation.value='2',
  'page hidden':({c})=>c.window.dispatchEvent(new Event('pagehide')),
  'session reset':({c})=>c.window.dispatchEvent(new Event('minuta:provider-session-reset')),
  'timeout':({expire})=>expire()
};
for (const [label,invalidate] of Object.entries(cases)) test('Reject '+label,async()=>{
  const x=fixture();await x.request();invalidate(x);
  x.respond(x.ids[0]);assert.equal(x.c.minutaContactPending(x.ids[0]),false);
  assert.deepEqual(x.apply,[]);assert.deepEqual(x.hints,[]);assert.equal(x.button.disabled,false);
});
test('Native cancellation and failures do not fall through to a second selection',async()=>{
  const x=fixture();
  for(const s of ['cancel','error','invalid']){await x.request();x.respond(x.ids.at(-1),s)}
  x.c.PrimeTimeAndroidCalls.openContactPicker=()=>false;
  await x.request();assert.deepEqual(x.hints,['Выбор отменён',...Array(3).fill('Контакты недоступны')]);
  assert.deepEqual(x.apply,[]);assert.deepEqual(x.calls,[]);assert.equal(x.button.disabled,false);
});
test('Old Android uses browser and rejects late responses',async()=>{
  const x=fixture();delete x.c.PrimeTimeAndroidCalls.openContactPicker;
  let resolve;
  const done=x.request(()=>new Promise(r=>resolve=r));
  assert.equal(x.c.minutaContactPending(undefined),false);
  x.form.dispatchEvent(new Event('change'));
  resolve([{}]);await done;
  assert.equal(x.apply.length,0);
  await x.request(()=>[{}]);assert.equal(x.apply.length,1);
  await x.request(()=>{throw Error('not shown')});
  await x.request(()=>{throw Object.assign(Error(),{name:'AbortError'})});
  assert.deepEqual(x.hints,['Контакты недоступны','Выбор отменён']);
});
