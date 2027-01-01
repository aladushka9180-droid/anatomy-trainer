import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r','');
function extract(file,key){
  const source=read(file);
  const start=source.indexOf('  function '+key+'(');
  assert.notEqual(start,-1);
  return source.slice(start,source.indexOf('\n  }',start)+4);
}
const phone=vm.runInNewContext('('+extract('booking-twelve.js','phoneText')+')');
const issue=vm.runInNewContext('('+extract('family-bookings.js','contactIssue')+')');
test('phone paste and progressive entry preserve digits without rewriting international numbers',()=>{
  for(const s of ['80000000001','0000000001','70000000001','+7 (000) 000-00-01'])
    assert.equal(phone(s,true),'+7 (000) 000-00-01');
  for(const s of ['+44 1234 567890','+49 12345678','00331111','1234','+7'])assert.equal(phone(s,true),s);
  let typed='';
  for(const digit of '70000000001')typed=phone(typed+digit,false);
  assert.equal(typed,'+7 (000) 000-00-01');
});
test('missing contact fields in order',()=>{
  assert.equal(issue('','','')[0],'Name');
  assert.equal(issue('Анна','','')[0],'Phone');
  assert.equal(issue('Анна','70000000001','')[0],'Date');
  assert.equal(issue('Анна','70000000001','2027-03-14'),undefined);
});
test('periods preserve all actual slots and selected page',()=>{
  const inventory=vm.runInNewContext('const names=[0,1,2],size=6,period=t=>t<"13:00"?0:t<"16:00"?1:2;('+extract('quick-visit.js','inventory')+')');
  const slots=['08:00','08:15','09:00','09:30','10:00','10:30','12:55','13:00','15:59','16:00','19:30'];
  for(const [i,t] of slots.entries()){
    const entries=slots.map(time=>({dataset:{newBookingTime:time},getAttribute:()=>String(time===t)}));
    const view=inventory(entries,slots,t);
    assert.equal(view.index,i<7?0:i<9?1:2);
    assert.equal(view.page,i===6?1:0);
    assert.equal(view.groups.flat().length,slots.length);
    assert.equal(inventory(entries.slice(1),slots,t),null);
  }
});
test('only the list scrolls by default in the client step, with accessible fallback',()=>{
  const css=read('booking-twelve.css');
  assert.match(css,/overscroll-behavior-y:contain/);
  assert.match(css,/repeat\(2,minmax\(44px,auto\)\)/);
  assert.doesNotMatch(css,/overflow-y:hidden/);
  assert.doesNotMatch(read('booking-twelve.js'),/\.submit\(|fetch\(|localStorage|\.rpc\(/);
});
test('compact search uses native fields, hides only zero counts and restores both fields',()=>{
  const js=read('booking-twelve.js'),css=read('booking-twelve.css');
  assert.match(js,/lookup&&reduced&&!results\.dataset\.recent/);
  assert.match(js,/button\.setAttribute\('aria-controls',input\.id\)/);
  assert.match(js,/else delete form\.dataset\.btField/);
  const apply=js.match(/badge\.toggleAttribute\('data-bt-zero'.*?\);/)[0];
  for(const count of ['0',' 0 ','1','10','100','']){
    let hidden;
    vm.runInNewContext(apply,{badge:{textContent:count,toggleAttribute:(_,value)=>{hidden=value}}});
    assert.equal(hidden,count.trim()==='0');
  }
  assert.match(css,/data-bt-field=name.*#newBookingPhone/);
  assert.match(css,/data-bt-field=phone.*\.new-booking-name-field/);
});
test('only explicit selected-client time editor stays expanded, edit resets it',()=>{
  const source=read('booking-twelve.js');
  const handler=source.split("form.addEventListener('click',e=>{")[1].split('},opts);')[0];
  for(const selected of [false,true]){
    const form={dataset:{}};
    const apply=kind=>vm.runInNewContext(handler,{form,String,
      get:id=>({hidden:id!=='DateTimeEditor'&&!selected}),
      e:{target:{closest:s=>s.startsWith(kind)}}});
    apply('.qv-grid');
    assert.equal(form.dataset.whenExpanded,String(selected));
    apply('#newBookingSelectedClient');
    assert.equal(form.dataset.whenExpanded,'false');
  }
});

test('mobile client matches use visible characters only, preserving original text',()=>{
  const match=vm.runInNewContext('('+extract('booking-twelve.js','matchRange')+')');
  const marked=(text,q,number=false)=>{
    const span=match(text,q,number);
    return span?text.slice(...span):null;
  };
  assert.equal(marked('Анна Миронова',' ан '),'Ан');
  assert.equal(marked('Антон Мельников','МЕЛЬ'),'Мель');
  assert.equal(marked('Анна',''),null);
  assert.equal(marked('••• 1234','70001234',true),null);
  assert.equal(marked('••• 1234','1234',true),'1234');
  assert.equal(marked('+7 (000) 000-12-30','1230',true),'12-30');
  assert.equal(marked('+7 (000) 000-12-30','+7 (000) 000-12',true),'7 (000) 000-12');
  assert.equal(marked('••• 1234','Ан',true),null);
});
test('markup stays literal and selection text is unchanged',()=>{
  const label={textContent:'Анна <img>',tagName:'STRONG',replaceChildren(a,b,c){
    assert.equal(b.textContent,'<img>');
    assert.equal(a+b.textContent+c,this.textContent);
  }};
  const highlight=vm.runInNewContext(extract('booking-twelve.js','matchRange')+'\n('+extract('booking-twelve.js','highlight')+')',
    {document:{createElement:tag=>{assert.equal(tag,'mark');return {};}}});
  highlight({querySelectorAll:()=>[label]},'<img>');
});
test('list preserves hit height and aligned controls with transient scroll indicator',()=>{
  const css=read('booking-twelve.css');
  assert.match(css,/\.new-booking-phone-control \{margin-top:0\}/);
  assert.match(css,/\.client-framed-photo \{inset:2px;width:32px;height:32px/);
  assert.match(css,/min-height:58px/);
  assert.match(css,/scrollbar-color:transparent transparent/);
  assert.match(css,/\[data-bt-scrolling\] \{scrollbar-color:/);
});
