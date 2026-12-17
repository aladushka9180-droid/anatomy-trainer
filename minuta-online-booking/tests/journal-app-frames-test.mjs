import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const context = vm.createContext({window:{},URL});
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
controller.destroy(); assert.equal(section.isConnected,false); assert.equal(frame.isConnected,false);
button.listeners.click(); assert.equal(requests,1);
console.log('Journal application frame approval, isolation, user-open and teardown checks PASS');
