import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const provider = readFileSync(new URL('./provider.js', import.meta.url), 'utf8');
const gridSource = provider.match(/const NEW_BOOKING_GRID_MINUTES = 30;[\s\S]*?function newBookingGridSlots\(slots, step = 30\) \{[\s\S]*?\n\}/)?.[0];
const functionSource = provider.match(/function bookingRemainingTimeSlots\([\s\S]*?\n\}/)?.[0];
const nearbySource = provider.match(/function bookingNearbyTimeSlots\([\s\S]*?\n\}/)?.[0];
assert.ok(gridSource, 'Не найдены правила получасовой сетки новой записи');
assert.ok(functionSource, 'Не найдена функция подготовки остальных вариантов времени');
assert.ok(nearbySource, 'Не найдена функция ближайших вариантов времени');

const helpers = Function(`${gridSource}; function minutesFromTime(value){const [hours,minutes]=String(value).split(':').map(Number);return hours*60+minutes;} ${nearbySource}; ${functionSource}; return { bookingNearbyTimeSlots, bookingRemainingTimeSlots, newBookingGridSlots };`)();
const slots = ['10:00', '10:01', '10:05', '13:00', '13:25', '13:30', '13:35', '14:00'];
assert.deepEqual(
  helpers.bookingRemainingTimeSlots(slots, ['13:00', '13:30', '14:00'], '13:30'),
  ['10:00', '13:30'],
  'Остальные варианты должны оставаться на сетке :00/:30 и сохранять выбранное время как якорь'
);
assert.deepEqual(helpers.newBookingGridSlots(['10:45', '10:30', '11:00', '11:15', '11:30']), ['10:30', '11:00', '11:30']);
assert.deepEqual(
  helpers.bookingNearbyTimeSlots(['10:30', '11:30', '12:00', '12:30'], '', '11:00'),
  ['10:30', '11:30', '12:00'],
  'Если выбранный получасовой блок занят, рядом остаются ближайшие подтверждённые окна, а не начало дня'
);
assert.ok(provider.includes('data-scroll-time="${scrollTime}"'), 'Список не хранит время, к которому нужно прокрутить');
assert.ok(provider.includes("details.addEventListener('toggle'"), 'Раскрытие списка не запускает прокрутку к выбранному времени');
assert.ok(provider.includes("target.style.gridColumnStart = '1'"), 'Выбранное время не выравнивается первым в строке');
const markup = provider.match(/function bookingRemainingTimeMarkup\([\s\S]*?\n\}/)?.[0];
const render = Function(`${gridSource}; ${functionSource}; const matchMedia=()=>({matches:true}); ${markup}; return bookingRemainingTimeMarkup`)();
assert.match(render(slots, [], ''), /Шаг 30 мин/, 'По умолчанию у раскрытого списка получасовой шаг');
for (const step of [5,10,15,30]) {
  const times = ['10:00','10:05','10:10','10:15','10:17','10:30','10:45','11:00'];
  const valid = times.filter(t => Number(t.slice(3)) % step === 0);
  assert.deepEqual(helpers.newBookingGridSlots(times, step), valid);
  const html = render(times, [], '', step);
  assert.ok(html.includes('Шаг '+step+' мин'));
  assert.deepEqual([...html.matchAll(/data-new-booking-time="([^"]+)"/g)].map(m=>m[1]), valid);
}
const control=provider.match(/const bookingSteps=new WeakMap\(\);[\s\S]*?function minutaBookingStep\(form,n\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(control);
const form={dataset:{}}, sheet={hidden:false}, count={value:'1'};
const fields={'#newBookingForm':form,'#bookingSheet':sheet,'#newBookingOccurrences':count};
const env={ $:s=>fields[s], currentUser:{},providerSessionTrust:'verified', newBookingMode:'client',
  newBookingHistoricalMode:false,newBookingRepeatVisit:null,editingOfflineBookingId:null,
  bookingDeferredMode:()=>false,selectedNewBookingService:()=>({duration_minutes:60}),
  providerBookingWritePromise:null,newBookingPreferredTime:'16:05',loads:0,
  loadNewBookingSlots:()=>{env.loads++},updateNewBookingSubmitCaption:()=>{} };
vm.runInNewContext(gridSource+'\n'+control,env);
const set=env.minutaBookingStep;
assert.equal(set(form),30);
for(const bad of [0,1,7,60,NaN,'5',null])assert.equal(set(form,bad),0);
assert.equal(set({},5),0);
assert.equal(set(form,5),5);
assert.equal(env.newBookingPreferredTime,'16:05');
assert.equal(set(form,5),5);
assert.equal(env.loads,1);
assert.equal(set(form,15),15);
assert.equal(env.newBookingPreferredTime,'');
for (const [obj,prop,value] of [
  [sheet,'hidden',true],[count,'value','2'],[env,'currentUser',null],[env,'providerSessionTrust','cached'],
  [env,'bookingDeferredMode',()=>true],[env,'newBookingMode','block'],[env,'newBookingHistoricalMode',true],
  [env,'newBookingRepeatVisit',{}],[env,'editingOfflineBookingId','draft'],[form.dataset,'dayException','1'],
  [env,'selectedNewBookingService',()=>null],[env,'selectedNewBookingService',()=>({duration_minutes:1})],
  [env,'providerBookingWritePromise',{}],[form.dataset,'creationUncertain','true']
]) {
  const saved=obj[prop];obj[prop]=value;assert.equal(set(form,10),0,prop);obj[prop]=saved;
}
assert.equal(env.loads,2);
env.newBookingMode=form.dataset.bt='block';
const service=env.selectedNewBookingService;
env.selectedNewBookingService=()=>null;
assert.equal(set(form),5);
assert.equal(set(form,10),10);
assert.equal(set(form,7),0);
assert.equal(set(form),10);
assert.deepEqual(Array.from(env.newBookingGridSlots(['16:05','16:10','16:10','16:20','16:37'],set(form))),['16:10','16:20']);
for(const [obj,key,value] of [[env,'newBookingHistoricalMode',true],[env,'providerSessionTrust','cached'],[count,'value','2'],[form.dataset,'dayException','1'],[env,'bookingDeferredMode',()=>true],[env,'providerBookingWritePromise',{}]]){
  const previous=obj[key];obj[key]=value;assert.equal(set(form,15),0,key);obj[key]=previous;
}
assert.equal(env.loads,3);
env.newBookingMode=form.dataset.bt='client';env.selectedNewBookingService=service;
assert.equal(set(form),15);
env.newBookingMode=form.dataset.bt='block';
assert.equal(set(form),10);
env.newBookingMode=form.dataset.bt='client';
fields['#newBookingForm']={dataset:{}};
assert.equal(set(form,10),0);
assert.equal(set(fields['#newBookingForm']),30);
const validate=provider.match(/!historical && !\(block \? isNewBookingFiveMinuteTime\(newBookingTime\)[\s\S]*?(?=\s+\? \(block \? 'Выберите начало)/)?.[0];
assert.ok(validate);
Object.assign(env,{submittedForm:fields['#newBookingForm'],historical:false,block:false,newBookingTime:'16:05',newBookingSlots:['16:05']});
const rejected=()=>vm.runInNewContext(validate,env);
assert.equal(rejected(),true);
set(env.submittedForm,5);
assert.equal(rejected(),false);
env.newBookingSlots=[];
assert.equal(rejected(),true);
env.newBookingSlots=['16:05'];env.providerSessionTrust='cached';
assert.equal(rejected(),true);
console.log('Booking start grid, form scope and slot membership checks passed.');
