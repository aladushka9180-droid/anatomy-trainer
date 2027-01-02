import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const src=readFileSync(new URL('../quick-visit.js',import.meta.url),'utf8');
const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
function fixture(mode='block'){
  const ctx={mode,active:true,step:30,day:'2027-01-10',location:'one',service:'two'};
  runInNewContext(`
    ${part('  const names','  function caption')}
    ${part('  function keepPeriod','  function startStep')}
    const form={},field={},duration={},date={get value(){return day}},current=()=>active;
    const find=id=>id==='BlockDuration'?duration:{value:id==='Location'?location:service};
    const minutaBookingStep=globalThis.minutaBookingStep=()=>step,startStep=()=>({});
    ${part('    let view,focusTime,pending;', '    function watchKey')}
    globalThis.change=(time,other=false)=>{
      view=time?{anchor:()=>time}:null;
      changingDuration({target:other?{}:duration});
      view=null;
    };
    globalThis.reload=(slots,newBookingTime='')=>{
      const compact=!!step;
      ${part('      if(pending&&','      // The native layout')}
      const data=inventory(slots.map(t=>({dataset:{newBookingTime:t},getAttribute:()=>String(t===newBookingTime)})),slots,newBookingTime);
      if(data){
        ${part('          if(!newBookingTime)keepPeriod','          view=build')}
        return data.groups[data.index][data.page*size].dataset.newBookingTime;
      }
    };
  `,ctx);
  return ctx;
}
const times=['10:00','13:00','16:00','19:00','19:30'];
test('60 to 30 and back without a selected start, including overlapping reloads',()=>{
  const f=fixture();
  f.change('16:00'); f.reload([]); f.change();
  assert.equal(f.reload(times),'16:00');
  f.change('16:00');
  assert.equal(f.reload(times.slice(0,-1)),'16:00');
  assert.equal(f.reload(times),'10:00');
  f.change('13:00');
  assert.equal(f.reload(times),'13:00');
});
test('existing selection wins, empty period falls back, missing start retains period',()=>{
  const f=fixture();
  f.change('16:00');assert.equal(f.reload(times,'13:00'),'13:00');
  f.change('16:00');assert.equal(f.reload(times.slice(0,2)),'10:00');
  f.change('19:30');assert.equal(f.reload(times.slice(0,-1)),'16:00');
  f.change('16:40');assert.equal(f.reload(['10:00',...Array.from({length:10},(_,i)=>'16:'+String(i*5).padStart(2,'0'))]),'16:40');
});
test('duration anchor is restricted to the active block and same context',()=>{
  for(const delta of [{day:'2027-01-11'},{location:'x'},{service:'z'},{step:5},{step:0}]){
    const f=fixture();f.change('16:00');Object.assign(f,delta);assert.equal(f.reload(times),'10:00');
  }
  for(const mode of ['client','block']){
    const f=fixture(mode);f.change('16:00',mode==='block');assert.equal(f.reload(times),'10:00');
    f.active=false;f.change('16:00');assert.equal(f.reload(times),'10:00');
  }
  assert.match(src,/addEventListener\('change',changingDuration,true\)/);
  assert.match(src,/removeEventListener\('change',changingDuration,true\)/);
});
