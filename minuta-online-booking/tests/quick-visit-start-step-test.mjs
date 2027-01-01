import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../quick-visit.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('  function startStep('),source.indexOf('  function mount(form)'));
function fixture(mode='client'){
  let box,select,current=true,step=30;
  const writes=[];
  const form={contains:node=>node===box&&box.isConnected};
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
  }});
  return {box,select,ctx,control,writes,setStep:n=>{step=n},retire:()=>{current=false},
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
  assert.equal(f.select.value,'30');
});
test('native form is unchanged for block, no adapter, unsupported or unavailable values',()=>{
  assert.equal(fixture('block').control.update(),false);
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
  f.ctx.minutaBookingStep=(_,n)=>{if(n)f.control.dispose();return 10};
  f.choose(15);assert.equal(f.box.isConnected,false);
});
