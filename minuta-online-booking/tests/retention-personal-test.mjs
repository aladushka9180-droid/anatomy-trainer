import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const api = {};
runInNewContext(readFileSync(new URL('../retention-personal.js',import.meta.url),'utf8'),{window:api});
const {plan,postpone,totals,validSlots} = api.MinutaPersonalRetention;
const scope={organization:'shop',userId:'owner',session:1,role:'admin',revision:4};
function make(){
  const visits=['2026-09-01','2026-10-01','2026-10-31','2026-07-01','2026-09-20','2026-11-25'].map((date,i)=>({
    id:'v'+i,date,client:'a',organization:'shop',status:'completed',service:i<3?'Спина':'Ноги',serviceId:i<3?'s':'n',locationId:'l'
  }));
  const c={client_name:'Анна',client_account_id:'a',last_visit_on:'2026-11-25',completed_visits:6,eligible:true,consent_status:'granted'};
  const f={id:'a',visits,complete:true,until:null,previewOnly:false};
  const snapshot={scope,clients:[c]},facts={scope:{...scope},today:'2027-01-15',clients:[f],complete:true};
  return {c,f,facts,snapshot,run:()=>plan(snapshot,facts)};
}
test('one recipient, two independent cycles, calendar forecast across year',()=>{
  const {rows}=make().run();
  assert.equal(rows.length,1);
  assert.equal(rows[0].interval,30);
  assert.equal(rows[0].due,'2026-11-30');
  assert.equal(rows[0].other.due,'2027-02-07');
  assert.ok(rows[0].other.late<0);
});
test('scope mismatch or duplicate identities invalidate the projection',()=>{
  for(const key of Object.keys(scope)){
    const a=make();a.facts.scope[key]='changed';assert.equal(a.run(),null);
  }
  for(const key of ['facts','snapshot']){
    const a=make();a[key].clients.push(a[key].clients[0]);assert.equal(a.run(),null);
  }
});
test('eligibility and consent are authoritative',()=>{
  for(const patch of [{eligible:false},{eligible:'yes'},{consent_status:'unknown'},{consent_status:'revoked'}]){
    const a=make();Object.assign(a.c,patch);assert.equal(a.run().rows.length,0);
  }
});
test('new appointment, pending invitation, duplicate recipient, unknown cooldown',()=>{
  for(const patch of [{upcoming:true},{pending:true},{uniqueRecipient:false},{contactAllowed:false},{until:undefined},{until:'2027-02-01'}]){
    const a=make();Object.assign(a.f,patch);assert.equal(a.run().rows.length,0);
  }
  const a=make(); delete a.f.previewOnly;assert.equal(a.run().rows[0].previewOnly,true);
});
test('reject incomplete, foreign, invalid or unconfirmed visits',()=>{
  for(const patch of [{organization:'b'},{client:'b'},{date:'2026-02-29'},{id:'v1'},{status:'scheduled'},{cached:true},{imported:true},{blocked:true},{_sync_pending:true}]){
    const a=make();Object.assign(a.f.visits[0],patch);assert.equal(a.run().rows.length,0);
  }
  const a=make();a.c.completed_visits++;assert.equal(a.run().rows.length,0);
  const b=make();b.c.last_visit_on='2026-11-26';assert.equal(b.run().rows.length,0);
});
test('calendar month clamps, custom dates must be future',()=>{
  assert.equal(postpone('2028-01-31','month'),'2028-02-29');
  assert.equal(postpone('2026-12-29',3),'2027-01-01');
  assert.equal(postpone('2027-01-06',7),'2027-01-13');
  assert.equal(postpone('2027-01-06','2027-01-06'),null);
  assert.equal(postpone('2027-01-06','2027-01-19'),'2027-01-19');
});
test('two available slots for selected service, no duplicate dates and times',()=>{
  const s={serviceId:'s',date:'2027-01-06',time:'11:00',available:true,id:'1'};
  const slots=validSlots([s,s,{...s,serviceId:'t',time:'09:00'},{...s,available:false,time:'12:00'},{...s,id:'2',time:'10:00'}],'s','2027-01-06');
  assert.equal(slots.length,2);assert.equal(slots[0].time,'10:00');
});
test('unknown results stay unknown, confirmed zero remains zero',()=>{
  const d={period:'Май',marked:12,returned:4,booked:0,clicks:null};
  assert.equal(totals(d).amount,'Нет данных');assert.equal(totals(d).clicks,'Нет данных');
  assert.equal(totals(d).booked,0);assert.equal(totals({...d,completedKopecks:25000}).amount,'250 ₽');
  assert.equal(totals({...d,returned:13}),null);
});
