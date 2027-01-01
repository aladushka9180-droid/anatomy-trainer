import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../quick-visit.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('  function startStep('),source.indexOf('  function mount(form)'));
function fixture(mode='client'){
  const remembered=[];
  let box,select,current=true,step=30;
  const writes=[];
  const form={dataset:{bt:mode},contains:node=>node===box&&box.isConnected};
  function make(tag,cls,text){
    const node={tag,cls,text,children:[],isConnected:false,
      append(...items){this.children.push(...items)},
      setAttribute(k,v){this[k]=v},
      addEventListener(k,fn){this[k]=fn},
      removeEventListener(k,fn){if(this[k]===fn)delete this[k]},
      remove(){this.isConnected=false}};
    if(tag==='select')select=node;
    if(cls==='qv-step')box=node;
    return node;
  }
  const ctx={make,minutaBookingStep(target,value){
    assert.equal(target,form);
    if(value!==undefined){writes.push(value);step=value}
    return step;
  }};
  const mount=runInNewContext('('+code+')',ctx);
  const control=mount(form,mode,()=>current,{isConnected:true,after(node){
    assert.equal(node,box);assert.equal(box.isConnected,false);node.isConnected=true;
  }},n=>remembered.push(n));
  return {box,select,ctx,control,writes,remembered,setStep:n=>{step=n},retire:()=>{current=false},
    choose:n=>{select.value=String(n);select.change()}};
}
test('uses the controller value and exposes all four choices in order',()=>{
  const f=fixture();
  assert.equal(f.control.update(),true);
  assert.equal(f.select.value,'30');
  assert.equal(f.select['aria-describedby'],f.box.children[1].id);
  assert.deepEqual(f.select.children[0].children.map(o=>o.value),['5','10','15','30']);
  for(const n of [30,5,5,10,15,30,7,0])f.choose(n);
  assert.deepEqual(f.writes,[5,10,15,30]);
  assert.deepEqual(f.remembered,f.writes);
  assert.equal(f.select.value,'30');
});
test('block starts at the controller interval and can change it independently of the client',()=>{
  const b=fixture('block'),c=fixture('client');
  b.setStep(5);
  assert.ok(b.control.update()&&c.control.update());
  assert.equal(b.select.value,'5');
  for(const n of [10,15,30,5])b.choose(n);
  assert.deepEqual(b.writes,[10,15,30,5]);
  assert.equal(c.select.value,'30');
  assert.deepEqual(c.writes,[]);
  b.setStep(0);b.choose(30);
  assert.equal(b.box.isConnected,false);
  assert.equal(b.writes.length,4);
});
test('native form is unchanged for an unknown mode, no adapter, unsupported or unavailable values',()=>{
  assert.equal(fixture('other').control.update(),false);
  const f=fixture();
  for(const n of [0,null,'30',20,NaN]){f.setStep(n);assert.equal(f.control.update(),false)}
  delete f.ctx.minutaBookingStep;
  assert.equal(f.control.update(),false);
  assert.equal(f.box.isConnected,false);
});
test('no change or remount after teardown, loss of eligibility or a session change',()=>{
  const f=fixture();
  f.control.update();f.setStep(0);f.choose(5);
  assert.equal(f.box.isConnected,false);
  f.setStep(15);f.control.update();
  assert.equal(f.select.value,'15');
  f.retire();f.choose(10);
  assert.equal(f.box.isConnected,false);
  assert.deepEqual(f.writes,[]);
  const g=fixture();g.control.update();g.control.dispose();
  assert.equal(g.select.change,undefined);
  assert.equal(g.control.update(),false);
});
test('a rejected selection never sticks and a synchronous teardown cannot reinsert the box',()=>{
  const f=fixture();f.control.update();
  f.ctx.minutaBookingStep=(_,n)=>n===undefined?30:0;
  f.choose(5);assert.equal(f.select.value,'30');
  assert.deepEqual(f.remembered,[]);
  f.ctx.minutaBookingStep=(_,n)=>{if(n)f.control.dispose();return 10};
  f.choose(15);assert.equal(f.box.isConnected,false);
});
test('a different interval keeps the visible period and closest page without choosing a time',()=>{
  const start=source.indexOf('  function keepPeriod(');
  const keep=runInNewContext('('+source.slice(start,source.indexOf('  function startStep('))+')',{
    size:8,period:t=>t<'13:00'?0:t<'16:00'?1:2
  });
  const list=times=>times.map(newBookingTime=>Object.freeze({dataset:{newBookingTime}}));
  const data={groups:[list(['10:00']),[],list(['16:00','16:10','16:20','16:30','16:40','16:50','17:00','17:10','17:20'])],index:0,page:0};
  keep(data,'16:05');
  assert.deepEqual([data.index,data.page],[2,0]);
  keep(data,'17:00');
  assert.deepEqual([data.index,data.page],[2,0]);
  keep(data,'17:20');
  assert.deepEqual([data.index,data.page],[2,1]);
  keep(data,'18:15');
  assert.deepEqual([data.index,data.page],[2,1]);
  data.index=0;data.page=0;
  keep(data,'13:00');
  assert.deepEqual([data.index,data.page],[0,0]);
  assert.equal(data.groups.flat().length,10);
});
