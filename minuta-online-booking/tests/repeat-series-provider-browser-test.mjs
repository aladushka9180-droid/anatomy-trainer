// Exercise the real createNewBooking adapter against a recording synthetic RPC.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {startFixture} from './new-booking-card-fixture.mjs';
if(!process.env.MINUTA_PROVIDER_SOURCE)throw Error('Build and select the isolated provider adapter first');
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const {server,url}=await startFixture({integration:true}),browser=await chromium.launch();
try {
 const page=await browser.newPage({viewport:{width:390,height:850}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
 await page.goto(url);await page.waitForFunction(()=>window.fixtureReady&&window.PrimeTimeRepeatSeries?.current(document.querySelector('#newBookingForm')));
 await page.evaluate(()=>{
  window.fixtureRequests=[];window.fixtureLostReply=true;
  window.fixtureRpc=async(name,args)=>{
   if(name==='get_provider_series_slots')return {data:(window.fixtureCreated?[]:['10:00','14:00','18:00']).map(booking_time=>({booking_time}))};
   if(name!=='create_provider_series_plan')throw Error('Unexpected RPC: '+name);
   fixtureRequests.push(args);
   const response={series_id:'00000000-0000-4000-8000-000000000099',request_id:args.p_request_id,
    created:args.p_plan.map((visit,index)=>({...visit,booking_id:'00000000-0000-4000-8000-'+String(index+20).padStart(12,'0'),booking_code:'MIN-AABBCCD'+index,occurrence:index+1,duration_minutes:args.p_duration}))};
   window.fixtureCreated=response;
   if(window.fixtureLostReply){window.fixtureLostReply=false;throw Error('Synthetic lost reply after commit');}
   return {data:response};
  };
 });
 await page.locator('#newBookingName').fill('Ан');await page.locator('[data-new-booking-client]').click();await page.locator('[data-new-booking-time="10:00"]').click();
 await page.locator('#newBookingAdvanced>summary').click();await page.locator('#seriesCountInput').fill('5');await page.locator('#seriesCountInput').press('Tab');await page.locator('[data-series-interval="2"]').click();
 await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).ready());
 await page.locator('#seriesShowDates').click();await page.locator('[data-series-edit="2"]').click();await page.locator('#seriesEditDate').fill('2026-10-30');await page.locator('#seriesEditDate').press('Tab');await page.locator('[data-series-open-times]').click();await page.locator('[data-series-time="14:00"]').click();await page.locator('[data-series-apply]').click();await page.locator('#seriesClose').click();
 await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).ready());
 await page.locator('#newBookingSubmit').click();await page.waitForFunction(()=>document.querySelector('#seriesRecovery')?.hidden===false);
 assert.equal(await page.evaluate(()=>fixtureRequests.length),1);
 const request=await page.evaluate(()=>fixtureRequests[0]);assert.equal(request.p_plan[2].date,'2026-10-30');assert.equal(request.p_plan[2].time,'14:00');assert.equal(request.p_plan[3].date,'2026-11-10');assert.equal(request.p_duration,60);
 assert.equal(await page.locator('#newBookingSubmit').isEnabled(),false);
 // Reopen the form: recovery is independent of the now-busy availability list.
 await page.evaluate(()=>fixtureOpen({clientName:'Анна',clientPhone:'79000000000'}));
 await page.locator('#seriesRecovery button').click();await page.waitForFunction(()=>document.querySelector('#bookingSheet').hidden);
 const requests=await page.evaluate(()=>fixtureRequests);assert.equal(requests.length,2);assert.deepEqual(requests[1],requests[0]);assert.equal(await page.evaluate(()=>sessionStorage.getItem('fixtureAttempt')),null);
 // Preserve the existing special single-visit workflows.
 await page.evaluate(()=>fixtureOpen({date:'2026-09-27',clientName:'Анна',clientPhone:'79000000000'}));
 await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')));
 await page.evaluate(()=>fixtureSelect());
 assert.equal(await page.locator('#newBookingRecurrence').isVisible(),false);
 assert.equal(await page.locator('#newBookingOccurrences').isDisabled(),true);
 assert.equal(await page.locator('#newBookingHistoricalPayment').isVisible(),true);
 assert.equal(await page.locator('#newBookingDateTimeEditor').isVisible(),true);
 await page.evaluate(()=>{window.fixtureOffline=true;fixtureOpen({date:'2026-09-29',clientName:'Анна',clientPhone:'79000000000'});fixtureSelect();});
 await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')));
 assert.equal(await page.locator('#newBookingOccurrences').inputValue(),'1');
 assert.equal(await page.locator('#seriesCountInput').isDisabled(),true);
 assert.equal(await page.locator('#newBookingFlexibleEndField').isVisible(),true);
 assert.equal(await page.locator('#newBookingWhen').isVisible(),false);
 assert.equal(await page.evaluate(()=>fixtureRequests.length),2);
 // Real repeat markup retains the source composition and editable price/comment.
 await page.evaluate(()=>{
  window.fixtureOffline=false;window.fixtureCreated=null;
  fixtureOpen({clientName:'Анна',clientPhone:'79000000000',serviceId:'s1',repeatVisit:{
   source_booking_id:'00000000-0000-4000-8000-000000000777',source_signature:'a'.repeat(64),
   client_name:'Анна',client_phone:'79000000000',duration_minutes:80,total_price_rub:3600,comment:'Без изменений',
   items:[{kind:'primary',service_id:'s1',title:'Массаж спины + ШВЗ — базовый',duration_minutes:60,price_rub:3000},
    {kind:'addon',service_id:'s2',title:'Дополнение',duration_minutes:20,price_rub:600,extends_duration:true}],
   materials:[{inventory_item_id:'00000000-0000-4000-8000-000000000888',name:'Материал',unit:'мл',quantity:10}]}});
  fixtureSelect();
 });
 await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')));
 assert.equal(await page.locator('#compactRepeatDetails').getAttribute('open'),null);
 assert.match(await page.locator('#compactRepeatDetails>summary').innerText(),/80 мин/);
 await page.locator('#compactRepeatDetails>summary').click();
 assert.equal(await page.locator('.repeat-visit-row').count(),2);
 assert.match(await page.locator('.repeat-visit-materials').innerText(),/Материал/);
 await page.locator('#repeatVisitTotalPrice').fill('3700');await page.locator('#repeatVisitComment').fill('Тестовый комментарий');
 await page.locator('#compactRepeatDetails>summary').click();
 await page.locator('[data-new-booking-time="10:00"]').click();
 assert.match(await page.locator('#newBookingWhen').innerText(),/10:00–11:20/);
 assert.equal(await page.locator('#newBookingSubmit').isEnabled(),true);
 assert.equal(await page.locator('#newBookingModeToggle').isVisible(),false);
 if(process.env.MINUTA_SCREENSHOT_DIR)await page.screenshot({path:resolve(process.env.MINUTA_SCREENSHOT_DIR,'repeat-source-compact.png')});
 await page.locator('#newBookingAdvanced>summary').click();await page.locator('#seriesCountInput').fill('2');await page.locator('#seriesCountInput').press('Tab');
 await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).ready());
 await page.locator('#newBookingSubmit').click();await page.waitForFunction(()=>document.querySelector('#bookingSheet').hidden);
 const repeated=await page.evaluate(()=>fixtureRequests[2]);
 assert.equal(repeated.p_source_booking,'00000000-0000-4000-8000-000000000777');assert.equal(repeated.p_source_signature,'a'.repeat(64));
 assert.equal(repeated.p_duration,80);assert.equal(repeated.p_total_price_rub,3700);assert.equal(repeated.p_comment,'Тестовый комментарий');
 assert.deepEqual(errors,[]);
 console.log('Series provider integration: PASS (real submit, independent move, lost reply/recovery, historical/offline singles, preserved repeat composition/price/comment).');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
