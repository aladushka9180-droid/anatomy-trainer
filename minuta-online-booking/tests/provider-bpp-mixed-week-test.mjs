import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';

// Exercise the runtime scale with the same mixed week used for the visual check.
const source=readFileSync(new URL('../provider-schedule-bpp.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('function axis('), source.indexOf('if(window.PrimeTimeScheduleGrid)'));
const minutesFromTime=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
const fixture={Map,minutesFromTime,personalContext:()=>true,calendarView:'week',
  mobile:{matches:false},weekly:{budget:448},fit:true};
const axis=runInNewContext(code+';axis',fixture);
const day=(...pairs)=>pairs.map(([booking_time,duration_minutes])=>({booking_time,duration_minutes}));
const rows=new Map([[0,day(['10:00',60],['11:00',15],['11:15',30],['11:45',15],
  ['12:00',60],['14:30',90],['16:00',45],['19:00',60])]]);
for(let h=13;h<=17;h++)rows.set(h,day(['10:00',60],[h+':00',15],['18:00',60]));
for(const fit of [true,false]){
  fixture.fit=fit;
  const y=axis(600,1200,66,rows);
  if(fit)assert.ok(y(1200)<=448.01,'week exceeds 1366x768 available height');
  else assert.equal(y.adaptive,false);
  for(let m=600;m<=1200;m++){
    assert.ok(Math.abs(y.minute(y(m))-m)<.0001);
    if(m<1200)assert.ok(y(m+1)>y(m));
  }
  for(const items of rows.values())for(const item of items){
    const t=minutesFromTime(item.booking_time);
    assert.ok(y(t+item.duration_minutes)-y(t)>=33.99,'short visit lost its hit area');
  }
}
fixture.mobile.matches=true;
assert.equal(axis(600,1200,66,rows),undefined);
console.log('Mixed week fits, all minute positions reversible, hit targets preserved');
