import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const listeners = [];
const context = vm.createContext({window:{
  addEventListener(type,fn){ if(type==='message') listeners.push(fn); },
  removeEventListener(type,fn){ if(type==='message'){ const index=listeners.indexOf(fn); if(index>=0) listeners.splice(index,1); } }
},URL});
vm.runInContext(readFileSync(new URL('../journal-app-frames.js',import.meta.url),'utf8'),context);
const api = context.window.MinutaJournalApps;
const app = {id:'one',title:'Инструмент',url:'https://app.example.test/view',enabled:true,slots:['journal','booking']};
for (const slot of app.slots) {
  const config = api.descriptor(app,slot,['https://app.example.test']);
  assert.equal(config.src,app.url); assert.equal(config.sandbox,'allow-scripts');
  assert.equal(config.referrerPolicy,'no-referrer'); assert.ok(Object.isFrozen(config));
  assert.doesNotMatch(config.sandbox,/allow-same-origin|allow-forms|allow-popups|allow-top-navigation/);
}
assert.throws(()=>api.descriptor(app,'journal',[]),/app_origin_unapproved/);
assert.throws(()=>api.descriptor(app,'other',['https://app.example.test']),/app_slot_invalid/);
assert.throws(()=>api.descriptor({...app,enabled:false},'journal',[]),/app_unavailable/);
assert.throws(()=>api.descriptor({...app,slots:['journal']},'booking',[]),/app_unavailable/);
for(const url of ['javascript:alert(1)','http://app.example.test','https://user:password@app.example.test','https://app.example.test/?token=secret','https://app.example.test/#private','https://app.example.test.evil.test','https://app.example.test:8443']) {
  assert.throws(()=>api.descriptor({...app,url},'journal',['https://app.example.test']));
}
let requests = 0;
function node(tag) {
  return {tag,children:[],listeners:{},attributes:{},isConnected:true,
    append(...values){this.children.push(...values)},setAttribute(k,v){this.attributes[k]=v},
    addEventListener(k,v){this.listeners[k]=v},remove(){this.isConnected=false},
    set src(value){requests++;this.url=value}};
}
const container = node('container'); container.ownerDocument = {createElement:node};
const controller = api.mount(container,app,'journal',['https://app.example.test']);
assert.equal(requests,0,'No external load until the user opens the app');
const section=container.children[0],button=section.children[1]; button.listeners.click();
assert.equal(requests,1); button.listeners.click(); assert.equal(requests,1);
const frame=section.children.at(-1);
assert.equal(frame.attributes.sandbox,'allow-scripts');
assert.equal(frame.attributes.referrerpolicy,'no-referrer');
assert.equal(frame.url,app.url); assert.equal('postMessage' in frame,false);
assert.equal(listeners.length,0,'a card without a relay attaches no message listener');
controller.destroy(); assert.equal(section.isConnected,false); assert.equal(frame.isConnected,false);
button.listeners.click(); assert.equal(requests,1);

// Relay: only explicit in-app events from the mounted frame are forwarded, never the load.
const EVENT_1='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EVENT_2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const EVENT_3='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const EVENT_4='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const EVENT_5='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const fire=(data,source)=>{for(const fn of [...listeners])fn({data,source});};
{
  const received=[];
  const relayedContainer=node('container2'); relayedContainer.ownerDocument={createElement:node};
  const relayed=api.mount(relayedContainer,app,'journal',['https://app.example.test'],{onEvent:event=>{
    received.push(event);
    if(event.eventId===EVENT_3)throw new Error('relay failure');
  }});
  assert.equal(listeners.length,0,'listener waits until the user opens the app');
  const openButton=relayedContainer.children[0].children[1]; openButton.listeners.click();
  const child={tag:'child-window'};
  const relayedFrame=relayedContainer.children[0].children.at(-1);
  relayedFrame.contentWindow=child;
  relayedFrame.listeners.load?.();
  assert.equal(received.length,0,'click, iframe load and the load handler emit nothing');
  assert.equal(listeners.length,1);
  fire({type:'minuta-journal-app-event',eventId:EVENT_1,kind:'use'},{tag:'other-window'});
  fire({type:'minuta-journal-app-event',eventId:EVENT_1,kind:'use'},null);
  fire({type:'other-event',eventId:EVENT_1,kind:'use'},child);
  fire({type:'minuta-journal-app-event',eventId:EVENT_1,kind:'install'},child);
  fire({type:'minuta-journal-app-event',eventId:EVENT_1,kind:'use',appId:'two'},child);
  fire({type:'minuta-journal-app-event',eventId:EVENT_1.toUpperCase(),kind:'use'},child);
  fire({type:'minuta-journal-app-event',eventId:'not-a-uuid',kind:'error'},child);
  fire('minuta-journal-app-event',child);
  assert.equal(received.length,0,'foreign source, extra fields, install and malformed ids are ignored');
  fire({type:'minuta-journal-app-event',eventId:EVENT_1,kind:'use'},child);
  assert.equal(received.length,1); assert.deepEqual({...received[0]},{appId:'one',eventId:EVENT_1,kind:'use'});
  assert.ok(Object.isFrozen(received[0]));
  fire({type:'minuta-journal-app-event',eventId:EVENT_1,kind:'error'},child);
  assert.equal(received.length,1,'a repeated event id is delivered once per opened app');
  fire({type:'minuta-journal-app-event',eventId:EVENT_2,kind:'error'},child);
  assert.equal(received.length,2); assert.equal(received[1].eventId,EVENT_2); assert.equal(received[1].kind,'error');
  assert.doesNotThrow(()=>fire({type:'minuta-journal-app-event',eventId:EVENT_3,kind:'use'},child));
  assert.equal(received.length,3,'a throwing relay does not break the listener');
  fire({type:'minuta-journal-app-event',eventId:EVENT_4,kind:'use'},child);
  assert.equal(received.length,4,'the listener keeps working after a relay failure');
  relayed.destroy();
  assert.equal(listeners.length,0,'destroy removes the message listener');
  fire({type:'minuta-journal-app-event',eventId:EVENT_5,kind:'use'},child);
  assert.equal(received.length,4,'a destroyed card forwards nothing');
}
{
  let rejected=0;
  const rejectingContainer=node('container3'); rejectingContainer.ownerDocument={createElement:node};
  const rejecting=api.mount(rejectingContainer,app,'booking',['https://app.example.test'],{onEvent:()=>Promise.reject(new Error('transport'))});
  rejectingContainer.children[0].children[1].listeners.click();
  const child={}; rejectingContainer.children[0].children.at(-1).contentWindow=child;
  fire({type:'minuta-journal-app-event',eventId:EVENT_1,kind:'use'},child);
  await new Promise(resolve=>setImmediate(resolve));
  rejected++;
  assert.equal(rejected,1);
  rejecting.destroy();
  assert.equal(listeners.length,0);
}
console.log('Journal application frame approval, isolation, user-open, explicit event relay and teardown checks PASS');
