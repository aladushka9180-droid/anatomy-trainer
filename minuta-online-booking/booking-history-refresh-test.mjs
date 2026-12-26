import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const window = {}, navigator = {onLine:true};
let clock=1000000, count=59, fail=false, pause, release;
runInNewContext(readFileSync(new URL('./client-import.js',import.meta.url),'utf8'), {
  window,navigator,Date:{now:()=>clock}
});
const rows = Array.from({length:613},(_,i)=>({id:String(i),organization_id:'A',
  booking_date:i>=610?'2026-12-08':'2026-10-01',booking_time:['13:00','15:00','17:15'][i-610]}));
let visible=[], calls=0;
const db={async rpc(name,p){
  if(name==='get_minuta_imported_booking_history'){
    calls++;
    if(pause && p.p_organization==='A') await pause;
    if(fail)return {error:{code:'timeout'}};
    const history=p.p_organization==='A'?rows.slice(0,count):[];
    return {data:{rows:history,summary:{visit_count:history.length},has_more:false}};
  }
  assert.ok(['get_minuta_imported_clients','get_minuta_provider_transfer_journal_v144'].includes(name));
  return {data:{clients:[],batches:[]}};
}};
const c=window.MinutaClientImport.createController({db,$:()=>null,onLoaded:(_,h)=>{visible=h}});
async function open(id='A'){c.setOrganization({id});await new Promise(r=>setImmediate(r));}
await open();
assert.equal(visible.length,59);
count=613;clock+=300000;
await open();
assert.equal(visible.length,613);
assert.deepEqual(Array.from(visible.filter(r=>r.booking_date==='2026-12-08'),r=>r.booking_time),['13:00','15:00','17:15']);
await open();assert.equal(calls,2);
clock+=300000;await open();assert.equal(new Set(visible.map(r=>r.id)).size,613);assert.equal(visible.length,613);
clock+=300000;fail=true;await open();assert.equal(visible.length,613);
fail=false;clock+=300000;pause=new Promise(r=>{release=r});await open();await open('B');release();await open('B');
assert.equal(visible.length,0);
navigator.onLine=false;await open();assert.equal(visible.length,0);
navigator.onLine=true;await open();assert.equal(visible.length,613);
console.log('PASS history refresh, no duplicates, retry, offline recovery, organization isolation');
