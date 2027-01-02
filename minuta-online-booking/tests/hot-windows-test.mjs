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
