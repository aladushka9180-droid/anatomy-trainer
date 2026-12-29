import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const file = name => readFileSync(new URL('../'+name, import.meta.url),'utf8');
const src = file('client-profile-card.js');
const records = file('client-records.js');
const client = {phone:'demo',bookings:[{id:'target'}]};
const button = {dataset:{openBooking:'target'},after(node){this.nextElementSibling=node}};
const env = {current:{client,scope:'actor:org'}, client, organization:{id:'org'},
  getContext:()=>({userId:'actor'}), remote:{enabled:true}, rows:[],
  $:()=>({querySelectorAll:()=>[button]}),
  document:{createElement:()=>({children:[],append(...els){this.children=els},setAttribute(){},
    matches(){return true},remove(){delete button.nextElementSibling}})}};
const update=vm.runInNewContext(src.slice(src.indexOf('  let journal;'),src.indexOf('  function renderHistory('))+
  'const global={PrimeTimeClientProfileCard:{updateVisitNotes}};(()=>{'+
  records.slice(records.indexOf('    function updateVisitNotes()'),records.indexOf('    function clearMaterials()'))+
  ';return updateVisitNotes})()',env);
const row={booking_id:'target', kind:'note', created_at:'2026-01-02',body:'<b>текст</b>'};
env.rows=[row,{...row,body:'другая',created_at:'2026-01-01'},{...row,booking_id:null},{...row,kind:'file'}];
update();
assert.equal(button.nextElementSibling.children[1].textContent,row.body);
for (const scope of ['actor:other','other:org']){
  env.current.scope=scope;
  update();
  assert.equal(button.nextElementSibling,undefined);
}
env.current.scope='actor:org';
update();
assert.ok(button.nextElementSibling);
env.remote.enabled=false;
update();
assert.equal(button.nextElementSibling,undefined);
console.log('Visit-linked note isolation and revocation PASS');
