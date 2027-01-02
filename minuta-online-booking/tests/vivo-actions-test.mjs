import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const mobile=read('booking-twelve.js'),family=read('family-bookings.js');
function run({time='',disabled=true,name='',phone='',offline=false,inline=true,observe=()=>{},normalize=x=>x}={}){
  const messages=[],errors=[],focus=[];
  const fields={Name:{value:name,focus:()=>focus.push('name')},Phone:{value:phone,focus:()=>focus.push('phone')},
    Date:{value:'2027-01-10'},Service:{value:'a'},Submit:{disabled},Occurrences:{value:'1'}};
  const env={context:()=>({org:'o',location:'l'}),requireBookingWrites:()=>true,currentUser:{id:'u'},
    sessionGeneration:1,newBookingHistoricalMode:false,newBookingMode:'client',bookingDeferredMode:()=>offline,
    newBookingRepeatVisit:false,editingOfflineBookingId:null,newBookingTime:time,normalizePhone:normalize,
    byId:key=>({...fields[key.slice(10)],getClientRects:()=>[1]}),form:{dataset:{}},issues:new WeakMap(),
    showFormError:(field,text)=>errors.push(text),minutaBookingHint:(f,text,until)=>{observe(until,fields,env);return inline&&!!messages.push(text)}};
  vm.runInNewContext('let panel;'+family.slice(family.indexOf('  function contactIssue'),family.indexOf('  const issues'))+
    family.slice(family.indexOf('  function start(form)'),family.indexOf('    const offers='))+'} start(form)',env);
  return {messages,errors,focus};
}
test('missing time and unavailable creation have distinct feedback',()=>{
  assert.deepEqual(run().messages,['Сначала выберите время']);
  assert.deepEqual(run({time:'10:00'}).messages,['Запись пока недоступна']);
  assert.match(run({offline:true}).messages[0],/интернет/);
  assert.deepEqual(run({inline:false}).errors,['Сначала выберите время']);
});
test('with time, guide focus to name then phone without covering the submit bar',()=>{
  const ready={time:'10:00',disabled:false};
  assert.deepEqual(run(ready),{messages:['Введите имя от двух букв'],errors:[],focus:['name']});
  assert.deepEqual(run({...ready,name:'Тест'}),{messages:['Введите полный номер с +7'],errors:[],focus:['phone']});
  assert.equal(run({...ready,name:'Тест',phone:'70000000001'}).messages.length,0);
});
test('one action follows the chosen contact, including manual edits',()=>{
  let selected=null;
  const container=()=>({append(button){button.parentNode=this}});
  const fields={...container(),querySelector:()=>selected};
  const open={},form={},values={Name:'',Phone:'',Occurrences:'1'};
  const env={newBookingMode:'client',newBookingHistoricalMode:false,newBookingRepeatVisit:false,
    editingOfflineBookingId:null,byId:id=>({value:values[id.slice(10)]})};
  const place=vm.runInNewContext('('+family.slice(family.indexOf('  function placeGuestAction'),family.indexOf('  function mount()'))+')',env);
  function check(hidden,parent=fields){place(form,fields,open);assert.equal(open.hidden,hidden);assert.equal(open.parentNode,parent)}
  check(true);values.Phone='+7 ';check(true);values.Phone='+7 (0';check(false);
  values.Phone='';values.Name='А';check(false);
  selected=container();check(false,selected);check(false,selected);
  selected=null;check(false);values.Occurrences='2';check(true);
  values.Occurrences='1';env.newBookingMode='block';check(true);
  env.newBookingMode='client';env.newBookingHistoricalMode=true;check(true);
  env.newBookingHistoricalMode=false;check(false);values.Name='';check(true);
});
test('guest hints clear only once the requested value is complete',()=>{
  let done,fields,form;
  const observe=(until,inputs,env)=>{done=until;fields=inputs;form=env};
  run({observe});
  fields.Name.value='Анна';assert.equal(done(),false);
  form.newBookingTime='10:00';assert.equal(done(),true);
  const ready={observe,time:'10:00',disabled:false};
  run(ready);fields.Name.value=' А ';assert.equal(done(),false);
  fields.Name.value='Ан';assert.equal(done(),true);
  const normalize=raw=>{const d=raw.replace(/\D/g,'');return d.length===10?'7'+d:d};
  const phone='+7 (000) 000-00-0';
  const client={...ready,normalize,name:'Ан',phone};
  assert.deepEqual(run(client).messages,['Введите полный номер с +7']);
  fields.Name.value='Анна';assert.equal(done(),false);
  fields.Phone.value=phone+'1';assert.equal(done(),true);
  assert.match(run({...client,inline:false}).errors[0],/номер/);
  assert.deepEqual(run({...client,phone:'0000000001'}).messages,[]);
  assert.deepEqual(run({...client,phone:phone+'1'}).messages,[]);
});
test('inline hint restores existing copy and cannot target stale or hidden forms',()=>{
  const help={textContent:'Можно последние 4 цифры',isConnected:true,hasAttribute:()=>help.mark,
    setAttribute:()=>{help.mark=true},removeAttribute:()=>{help.mark=false}};
  const form={dataset:{bt:'client'},hasAttribute:()=>true,querySelector:()=>help};
  const env={form,fields:{},results:{dataset:{}},get:()=>({}),advanced:{},sheet:{},by:()=>form,
    setTimeout:fn=>{env.done=fn},clearTimeout:()=>{}};
  vm.runInNewContext(mobile.slice(mobile.indexOf('  globalThis.minutaBookingHint='),mobile.indexOf('  function mount(form)'))+
    mobile.slice(mobile.indexOf('    const help=form.'),mobile.indexOf('    help?.setAttribute'))+'; const current={form,hint}',env);
  assert.equal(env.minutaBookingHint({},'нет'),false);
  assert.equal(env.minutaBookingHint(form,'Выбор отменён'),true);
  assert.equal(help.textContent,'Выбор отменён');env.done();assert.equal(help.textContent,'Можно последние 4 цифры');
  let ready=false;
  env.done=null;
  env.minutaBookingHint(form,'Введите имя от двух букв',()=>ready);
  assert.equal(env.done,null);
  vm.runInNewContext('updateHint()',env);
  assert.equal(help.textContent,'Введите имя от двух букв');
  env.minutaBookingHint(form,'Выбор отменён');env.done();
  assert.equal(help.textContent,'Введите имя от двух букв');
  ready=true;vm.runInNewContext('updateHint()',env);
  assert.equal(help.textContent,'Можно последние 4 цифры');
  env.fields.hidden=true;assert.equal(env.minutaBookingHint(form,'нет'),false);
});
