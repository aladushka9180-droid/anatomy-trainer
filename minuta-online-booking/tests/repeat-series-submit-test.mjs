import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const sandbox={window:{}};vm.runInNewContext(readFileSync(new URL('../repeat-series-submit.js',import.meta.url),'utf8'),sandbox);
const writer=sandbox.window.PrimeTimeSeriesSubmit;
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const payload={p_plan:[{date:'2026-10-06',time:'10:00'},{date:'2026-10-20',time:'14:00'}],p_duration:40};
let stored=null,received=[],ids=0,committed=null,first=true;
const options={payload,read:()=>stored,save:a=>{stored=JSON.parse(JSON.stringify(a));return true;},clear:()=>{stored=null;return true;},createId:()=>id(++ids),fingerprint:async p=>JSON.stringify(p),isCurrent:()=>true,
 rpc:async(name,params)=>{assert.equal(name,'create_provider_series_plan');received.push(params);if(!committed)committed={request_id:params.p_request_id,series_id:id(20),created:params.p_plan.map((visit,index)=>({...visit,booking_id:id(index+30),booking_code:'MIN-ABCDEF123'+index,occurrence:index+1,duration_minutes:params.p_duration}))};if(first){first=false;throw new Error('Connection lost after commit');}return {data:committed};}};
assert.equal((await writer.submit(options)).uncertain,true);assert.ok(stored);
assert.equal((await writer.submit({...options,payload:{...payload,p_duration:60}})).conflict,true);assert.equal(received.length,1);
// A tab reload restores the stored identity/payload, without availability checks
// that would mistake the request's already-created visits for somebody else's.
const reloaded={window:{}};vm.runInNewContext(readFileSync(new URL('../repeat-series-submit.js',import.meta.url),'utf8'),reloaded);
const result=await reloaded.window.PrimeTimeSeriesSubmit.submit({...options,payload:stored.seriesPayload});
assert.equal(result.ok,true);assert.equal(received[0].p_request_id,received[1].p_request_id);assert.equal(JSON.stringify(received[1].p_plan),JSON.stringify(payload.p_plan));assert.equal(stored,null);assert.equal(ids,1);
let release;const slow={...options,rpc:()=>new Promise(resolve=>{release=resolve;})};const pending=writer.submit(slow);await new Promise(resolve=>setTimeout(resolve,0));assert.equal((await writer.submit(slow)).busy,true);release({error:{code:'23P01',message:'series_slot_unavailable'}});assert.equal((await pending).definite,true);assert.equal(stored,null);
const malformed=await writer.submit({...options,rpc:async()=>({data:{...committed,created:[]}})});assert.equal(malformed.uncertain,true);assert.ok(stored);
assert.equal((await writer.submit({...options,payload:stored.seriesPayload,rpc:async()=>({error:{code:'PGRST202',message:'missing'}})})).uncertain,true);assert.ok(stored,'rollback cannot clear an uncertain identity');
const slots=received.length;assert.equal((await writer.submit({...options,isCurrent:()=>false})).stale,true);assert.equal(received.length,slots);
console.log('Series transport: PASS (lost reply/reload, exact recovery, changed payload, concurrent clicks, invalid reply, rollback and account switch).');
