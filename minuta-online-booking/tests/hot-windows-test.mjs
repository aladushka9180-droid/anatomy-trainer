import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {runInNewContext} from 'node:vm';
const ctx={};
runInNewContext(readFileSync(new URL('../hot-windows.js',import.meta.url),'utf8'),ctx);
const {discounted,kopecks,quote,deadline}=ctx.MinutaHotWindows;
test('whole-ruble price converted to kopecks, never accepts partial, signed or exponent input',()=>{
  for(const [raw,want] of [['0',0],['2500',250000],['125',12500],[' 2 ',200]])assert.equal(kopecks(raw),want);
  for(const raw of ['','2,50','0.01','-1','1e3','1.','9999999999','2.001','+1','1 234'])assert.equal(kopecks(raw),null);
});
test('preset percentage always uses the catalog price and rounds only at the end',()=>{
  for(const [pct,result] of [[10,225000],[15,212500],[20,200000],[10,225000]])assert.equal(discounted(250000,pct),result);
  assert.equal(discounted(10500,10),9500);
  assert.equal(discounted(105,10),null);
  for(const n of [0,100,101,null,15.5])assert.equal(discounted(100,n),null);
});
test('crossing the configured floor blocks publication, missing cost does not become zero',()=>{
  assert.equal(quote(250000,150000,150000,null).balance,null);
  assert.equal(quote(250000,150000,150000,60000).issue,'');
  assert.equal(quote(250000,200000,150000,60000).balance,140000);
  assert.equal(quote(250000,50000,150000,60000).below,true);
  for(const price of [0,-1,149999,150001,250000,250001,NaN,null])assert.ok(quote(250000,price,150000,60000).issue);
  assert.ok(quote(250000,200000,null,null).issue);
});
test('absolute time including branch offset, previous day, stale snapshot, lead range',()=>{
  const slot={startsAt:'2031-02-02T00:05:00+04:00',endsAt:'2031-02-02T01:05:00+04:00',minLead:5,maxLead:30};
  const now=Date.parse('2031-02-01T18:00:00Z');
  assert.equal(deadline(slot,15,now),'2031-02-01T19:50:00.000Z');
  assert.equal(deadline(slot,5,now),'2031-02-01T20:00:00.000Z');
  assert.equal(deadline(slot,30,now),'2031-02-01T19:35:00.000Z');
  assert.equal(deadline(slot,15,Date.parse('2031-02-01T19:50:00Z')),null);
  for(const n of [0,4,31,5.5,null,NaN])assert.equal(deadline(slot,n,now),null);
  assert.equal(deadline({...slot,endsAt:'2031-02-02T01:05:00'},15,now),null);
  assert.equal(deadline({...slot,endsAt:slot.startsAt},15,now),null);
});

test('hourly balance is net of known direct costs only and scales by actual duration',()=>{
  const {hourlyBalance}=ctx.MinutaHotWindows;
  assert.equal(hourlyBalance(quote(250000,200000,150000,60000).balance,40),210000);
  assert.equal(hourlyBalance(quote(250000,200000,150000,null).balance,40),null);
  assert.equal(hourlyBalance(-10000,90),-6667);
  assert.equal(hourlyBalance(0,30),0);
  for(const minutes of [0,null,undefined,-1,NaN,1.2])assert.equal(hourlyBalance(10000,minutes),null);
});

function sheetFixture(){
  const events={},writes=[],reads=[],actions=[],fields={discount:{valueAsNumber:15},lead:{valueAsNumber:30},
    floor:{value:'1500'},transfer:{value:'reprice'},afterCancel:{checked:true}};
  const dialog={dataset:{},style:{setProperty(){}},addEventListener(k,f){events[k]=f;},
    setAttribute(){},removeAttribute(){},toggleAttribute(){},contains(){return false;},
    showModal(){this.open=true;},close(){this.open=false;},replaceChildren(){this.innerHTML='';},remove(){},
    querySelector(s){
      if(s==='h2')return {focus(){}};
      if(s==='.hw-body')return {};
      return fields[s.match(/data-hw-field="(\w+)"/)?.[1]]||null;
    }};
  const scope={URL,document:{body:{append(){}},createElement:()=>dialog},window:{innerHeight:666,addEventListener(){},removeEventListener(){}},
    crypto:{randomUUID:()=>String(writes.length+1)},setTimeout:()=>1,clearTimeout(){},navigator:{}};
  runInNewContext(readFileSync(new URL('../hot-windows.js',import.meta.url),'utf8'),scope);
  const state={owner:'owner',locationId:'office',capabilities:{read:true,settings:true,share:true,waitlist:true,stats:true},
    offers:[],settings:{revision:'r1',discount:15,minPrice:150000,lead:30,transfer:'reprice',bonuses:false},
    role:'owner',today:'2031-02-02',date:'2031-02-02',timeZone:'Europe/Samara',locations:[{id:'office',name:'Центр'}],slots:[],services:[]};
  const host={scope:()=>state.owner,read:async s=>{reads.push(s);return structuredClone(state);},
    write:cmd=>{writes.push(cmd);return Promise.reject(Error('offline'));},
    allowedUrl:()=>true,preview:()=>actions.push('preview'),waitlist:()=>actions.push('wait')};
  const api=scope.MinutaHotWindows.mount(host);
  const click=hw=>events.click({target:{closest:()=>({dataset:{hw}})}});
  return {api,click,state,writes,reads,host,dialog,actions,fields,scope};
}
test('suspend drops late replies, requires fresh permission and manual retry in the same office',async()=>{
  const {api,click,dialog,writes,host,state,reads}=sheetFixture();
  let resolve;
  host.write=c=>{writes.push(c);return new Promise(r=>{resolve=r;});};
  await api.open({view:'settings'});
  const request=click('commit');
  assert.equal(writes.length,1);
  state.owner=null;api.suspend();resolve(state);await request;
  assert.equal(dialog.innerHTML,'');
  state.owner='owner';
  await api.open({view:'list',locationId:'other'});
  assert.equal(reads[1].locationId,'office');
  assert.match(dialog.innerHTML,/Центр/);
  assert.equal(dialog.dataset.screen,'unknown');
  assert.equal(writes.length,1);
  host.write=async c=>{writes.push(c);return state;};
  await click('retry');
  assert.equal(writes.length,2);
  assert.deepEqual(writes[1],writes[0]);
  api.destroy();
});
test('revocation, changed owner, wrong office, explicit clear and destroy exclude replay',async()=>{
  for(const kind of ['rights','owner','location','clear','destroy']){
    const {api,state,click,writes,dialog}=sheetFixture();
    await api.open({view:'settings'});await click('commit');api.suspend();
    if(kind==='rights')state.capabilities.settings=false;
    if(kind==='owner')state.owner='other';
    if(kind==='location')state.locationId='other';
    if(kind==='clear')api.clear();
    if(kind==='destroy')api.destroy();
    await api.open();
    assert.doesNotMatch(dialog.innerHTML,/data-hw="retry"/);
    await click('retry');assert.equal(writes.length,1);
    api.destroy();
  }
});

test('network loss before the offline handler keeps a pending request only for a trusted interruption',async()=>{
  for(const trusted of [true,false]){
    const {api,click,dialog,writes,host,state}=sheetFixture();
    host.interrupted=owner=>trusted&&owner==='owner';
    host.write=async c=>{writes.push(c);state.owner=null;throw Error('offline');};
    await api.open({view:'settings'});await click('commit');
    assert.equal(dialog.innerHTML,'');
    state.owner='owner';await api.open();
    assert.equal(dialog.dataset.screen,trusted?'unknown':'list');
    assert.equal(writes.length,1);
    api.destroy();
  }
});
test('archive preserves indices and expired offers do not expose live actions',async()=>{
  const {api,click,dialog,state,actions,host}=sheetFixture();
  const offer={date:state.date,time:'17:00',state:'active',offerId:'one',expiresAt:'2099-01-02T03:04:00Z',
    price:200000,base:250000,duration:60,deadline:'06.01 16:45',name:'<Услуга>',url:'https://example.invalid/'};
  state.offers=[{...offer,offerId:'gone',expiresAt:'2000-01-02T03:04:00Z'},offer];
  await api.open();
  assert.match(dialog.innerHTML,/Активные · 1.*offer-1.*До 06.01 16:45.*Архив за месяц · 1.*offer-0.*Срок истёк/);
  assert.doesNotMatch(dialog.innerHTML,/<Услуга>/);
  await click('offer-0');
  assert.doesNotMatch(dialog.innerHTML,/data-hw="(?:share|preview|remove|edit)"/);
  await api.open({offerId:'one'});await click('preview');await click('share');await click('wait');
  assert.deepEqual(actions,['preview','wait']);
  host.allowedUrl=()=>false;
  await click('wait');await click('preview');
  assert.deepEqual(actions,['preview','wait']);
  api.destroy();
});
test('unavailable online bonuses and incomplete statistics do not promise benefits or zero revenue',async()=>{
  const {api,dialog,state}=sheetFixture();
  await api.open({view:'settings'});
  assert.match(dialog.innerHTML,/Списание бонусов онлайн недоступно/);
  assert.doesNotMatch(dialog.innerHTML,/data-hw-field="bonuses"/);
  state.stats={period:'Январь',booked:14,published:18,completed:13,perHour:604};
  await api.open({view:'stats'});
  assert.match(dialog.innerHTML,/Выручка.*Нет данных.*14 из 18 · 78%.*6,04 ₽/);
  api.destroy();
});
test('story wraps words and long tokens, skips oversized titles and drops late images after clear',async()=>{
  const {api,scope,click,state}=sheetFixture();
  const offer={date:state.date,time:'17:00',state:'active',offerId:'one',expiresAt:'2099-01-02T03:04:00Z',
    price:200000,base:250000,duration:60,name:'Массаж спины и шеи',url:'https://example.invalid/'};
  const rows=[];let downloads=0;
  const ctx2d={fillRect(){},measureText:s=>({width:s.length*90}),
    fillText(s,x,y){if(y>500&&y<1100)rows.push(s);}};
  const canvas={getContext:()=>ctx2d,toBlob:cb=>cb({})};
  scope.document.createElement=tag=>tag==='canvas'?canvas:{click(){downloads++;}};
  scope.URL=class extends URL{static createObjectURL(){return 'blob:test';}};
  state.offers=[offer];
  const open=async()=>{rows.length=0;await api.open({offerId:'one'});await click('share');};
  await open();await click('story');assert.equal(rows.join(' '),offer.name);
  offer.name='я'.repeat(35);await open();await click('story');assert.equal(rows.join(''),offer.name);
  assert.equal(downloads,2);
  offer.name='я'.repeat(80);await open();await click('story');assert.equal(downloads,2);
  offer.name='Стрижка';await open();const pending=click('story');api.clear();await pending;
  assert.equal(downloads,2);api.destroy();
});
