import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(4500);
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>route.abort());
 await page.setContent(`<html lang="ru"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="bookingSheetContent">
 <form id="newBookingForm"><div id="newBookingClientFields"></div>
 <input id="newBookingName" value="Demo"><input id="newBookingPhone" value="70000000001">
 <input id="newBookingService" value="s"><input id="newBookingLocation" value="loc"><input id="newBookingDate" value="2099-01-01">
 </form></div></html>`);
 await page.evaluate(()=>{
   Object.assign(window,{
     organizationController:{getActiveOrganization:()=>({id:'org',locations:[{id:'loc',active:true,timezone:'Europe/Samara'}]})},
     currentUser:{id:'demo'},sessionGeneration:1,newBookingTime:'10:00',editingOfflineBookingId:null,newBookingRepeatVisit:null,
     newBookingMode:'client',newBookingHistoricalMode:false,requireBookingWrites:()=>true,sessionIsCurrent:()=>true,bookingDeferredMode:()=>false,
     ownServices:[{id:'s',name:'Стрижка',duration_minutes:30,active:true,price_rub:800}],
     normalizePhone:x=>x,money:x=>x+' ₽',bookingMoveTimeIsPast:()=>false,
     minutesFromTime:t=>Number(t.slice(0,2))*60+Number(t.slice(3)),
     timeFromMinutes:m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'),
     getProviderAvailableSlots:async()=>({data:['10:00','10:30','11:00'].map(booking_time=>({booking_time}))}),
     clearNewBookingDraft(){},closeBookingSheet(){},notify(){},refreshAfterWrite(){},
     calls:[],db:{rpc:async(name,a)=>{
       calls.push(JSON.stringify(a));
       if(calls.length===1)throw Error('lost reply');
       return {data:{request_id:a.p_request_id,bookings:a.p_items.map((i,k)=>({booking_id:String(k+1),request_id:i.request_id}))}};
     }}
   });
   if(!crypto.randomUUID)Object.defineProperty(crypto,'randomUUID',{value:()=>String(Math.random())});
 });
 await page.addScriptTag({path:fileURLToPath(new URL('../family-bookings.js',import.meta.url))});
 await page.locator('[data-family-open]').click();
 const dialog=page.locator('dialog');
 await dialog.getByText('＋ Добавить ещё человека').click();
 for(let i=0;i<3;i++)await dialog.locator('[aria-label="Имя гостя"]').nth(i).fill('Demo '+i);
 assert.equal(await dialog.locator('input[type=time]').last().inputValue(),'11:00');
 for(const width of [319,360,390,760,1440]){
   await page.setViewportSize({width,height:800});
   assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 }
 await dialog.getByText('Проверить время').click();
 await dialog.getByText('Подтвердить все визиты').click();
 await dialog.getByText('Проверить результат').click();
 const calls=await page.evaluate(()=>window.calls);
 assert.equal(calls.length,2);
 assert.equal(calls[0],calls[1]);
 assert.equal(JSON.parse(calls[0]).p_items.length,3);
 // A fresh editor on the same form has no submitted guests.
 const reopen=async()=>{
   await dialog.getByRole('button',{name:'Назад',exact:true}).click();
   await dialog.waitFor({state:'detached'});
   await page.locator('[data-family-open]').click();
 };
 await page.evaluate(()=>{
   document.getElementById('newBookingForm').dataset.bt='client';
   ownServices.push({id:'s2',name:'Уход',duration_minutes:45,active:true,price_rub:950});
 });
 await page.setViewportSize({width:360,height:722});
 await page.locator('[data-family-open]').click();
 const guest=dialog.locator('.bt-guest');
 const snapshot=()=>dialog.locator('input[type=time]').evaluateAll(inputs=>inputs.map(el=>[
   el.previousElementSibling.value,el.value,el.nextElementSibling.value
 ]));
 assert.deepEqual(await snapshot(),[['','10:00','s'],['','10:30','s']]);
 await guest.first().click();
 await dialog.locator('input[aria-label="Имя гостя"]').first().fill('Гость 1');
 await dialog.locator('select').first().selectOption('s2');
 await reopen();
 assert.deepEqual(await snapshot(),[['Гость 1','10:00','s2'],['','10:45','s']]);
 await dialog.locator('input[type=checkbox]').uncheck();
 await guest.nth(1).click();
 await dialog.locator('input[aria-label="Имя гостя"]').nth(1).fill('Гость 2');
 await dialog.locator('input[type=time]').nth(1).fill('11:15');
 await dialog.getByText('К списку гостей').click();
 await dialog.getByText('＋ Добавить ещё человека').click();
 await dialog.locator('input[aria-label="Имя гостя"]').last().fill('Гость 3');
 await dialog.locator('input[type=time]').last().fill('13:00');
 await reopen();
 assert.equal(await dialog.locator('input[type=checkbox]').isChecked(),false);
 assert.deepEqual(await snapshot(),[['Гость 1','10:00','s2'],['Гость 2','11:15','s'],['Гость 3','13:00','s']]);
 assert.equal(await guest.last().isVisible(),true);
 await page.evaluate(()=>{document.getElementById('newBookingPhone').value='70000000002'});
 await reopen();
 assert.deepEqual(await snapshot(),[['','10:00','s'],['','10:30','s']]);
 assert.equal(await page.evaluate(()=>window.calls.length),2);
 assert.deepEqual(errors,[]);
 console.log('Pro: same phone, 3 guests, time, 5 widths and identical retry PASS');
}finally{await browser.close()}
