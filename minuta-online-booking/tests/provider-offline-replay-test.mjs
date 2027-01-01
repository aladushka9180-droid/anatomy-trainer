import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context={window:{}};
vm.runInNewContext(readFileSync(new URL('../provider-offline.js',import.meta.url),'utf8'),context);
const {replay}=context.window.MinutaOfflineWorkspace;
const scope={org:'team',user:'master',manage:true,role:'owner'};
const base={name:'Услуга',price_rub:100,active:true,duration_minutes:60};
const job={...scope,id:'service:abc',ref:'abc',type:'service',base,value:{name:'Услуга',price_rub:250,active:false}};
let live={...base}, updates=0, reads=0;
const db={from(table){
  assert.equal(table,'services');
  const filters={};
  let patch;
  return {
    update(data){patch=data;return this;},
    select(){return this;},
    eq(key,value){filters[key]=value;return this;},
    async maybeSingle(){
      assert.equal(filters.performer_id,scope.user);
      assert.equal(filters.id,job.ref);
      if(!patch){reads++;return {data:{...live}};}
      assert.equal(patch.active,undefined);
      for(const [key,value] of Object.entries(base))assert.equal(filters[key],value);
      updates++;Object.assign(live,patch);
      throw new Error('Lost response after commit');
    }
  };
}};
const run=(item=job,valid=()=>true)=>replay(db,item,scope,valid);
await assert.rejects(run(),/Lost response/);
assert.equal(await run(),'done');
assert.equal(updates,1);
live.price_rub=199;
assert.equal(await run(),'conflict');
let checks=0;
live={...base};
assert.equal(await run(job,()=>++checks===1),'pending');
assert.equal(updates,1);
const count=reads;
for (const other of [{user:'other'},{org:'other'},{role:'admin'},{manage:false}]) {
  assert.equal(await replay(db,job,{...scope,...other},()=>true),'blocked');
}
assert.equal(await run({...job,type:'payment'}),'blocked');
assert.equal(await run({...job,value:{...job.value,price_rub:-100}}),'blocked');
assert.equal(await run(job,()=>false),'blocked');
assert.equal(reads,count);
assert.equal(await replay({}, {type:'client',value:{name:'Пример',phone:'70000000000'}},{...scope,manage:false},()=>true),'blocked');
console.log('PASS lost acknowledgement, no duplicate, competing price, session change, role, unsupported action');
