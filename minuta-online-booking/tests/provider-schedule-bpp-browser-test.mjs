import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {launch} from './commerce-recovery-fixture.mjs';
import {serveNativeCaptureFixture,date} from '../help/tools/native-capture-fixture.mjs';

const output=process.env.BPP_SCREENSHOTS;
if(output)mkdirSync(output,{recursive:true});
const fixture=await serveNativeCaptureFixture();
const browser=await launch();
const errors=[];
try {
 for(const width of [1440,390,760,1024,1900]){
  const page=await browser.newPage({viewport:{width,height:900},locale:'ru-RU',timezoneId:'Europe/Samara',serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(12000);
  const snap=async label=>{
   await page.waitForTimeout(300);
   if(output)await page.screenshot({path:output+'/'+label+'-'+width+'.png'});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+' overflow at '+width);
  };
  page.on('pageerror',error=>errors.push(error.message));
  await page.routeWebSocket('**/*',ws=>ws.close());
  await page.route('**/*',route=>new URL(route.request().url()).origin===fixture.origin?route.continue():route.abort());
  try {
   await page.goto(fixture.origin+'/minuta-online-booking/provider.html?section=bookings');
   await page.fill('#loginEmail',fixture.credentials.email);
   await page.fill('#loginPassword',fixture.credentials.password);
   await page.click('#loginForm button[type=submit]');
   await page.waitForFunction(()=>typeof allBookings!=='undefined'&&allBookings.length&&scheduleRows.length);
   await page.evaluate(x=>{selectScheduleDate(x);setCalendarView('day');},date);
   await page.waitForSelector('.timeline-booking');
   const dash=page.locator('#dashboard');
   const view=()=>dash.getAttribute('data-schedule-look');
   const snapshot=()=>page.evaluate(()=>JSON.stringify([selectedDate,calendarView,journalMode,allBookings.map(i=>[i.id,i.status,i.booking_date,i.booking_time]),scheduleRows]));
   const switchTo=async look=>{
    if(await view()==='soft' && !await page.locator('#scheduleLookButton').isVisible())await page.click('#providerTopbarToolsButton');
    await page.click('#scheduleLookButton');
    if(output&&look==='classic')await page.screenshot({path:output+'/chooser-'+width+'.png'});
    await page.click('#scheduleLookChoices [data-booking-look="'+look+'"]');
    assert.equal(await view(),look);
   };
   if(width<=760){await page.waitForSelector('.md-title');await page.locator('#bppSummary .bpp-metrics').waitFor({state:'attached'});await page.waitForSelector('#mobileDayStats #scheduleMobileSummary:visible')}
   await page.locator('#bppSummary').waitFor({state:width<=760?'hidden':'visible'});
   assert.equal(await page.locator('#bppSummary .bpp-metrics').isVisible(),width>760);
   if(width===1900)await page.evaluate(()=>{
    displayPreferences=normalizeDisplayPreferences({...displayPreferences,theme:'sage',color_mode:'light'});
    applyDisplayPreferences();
   });
   await page.evaluate(()=>window.scrollTo(0,0));
   await snap('day');
   if(output)console.log(width,await page.evaluate(()=>['#scheduleLookButton','.schedule-toolbar','#providerBookings','#bppSide','.timeline-booking','#bppSummary'].map(s=>{
    const el=document.querySelector(s),r=el?.getBoundingClientRect();
    return el?[r.x,r.y,r.width,r.height].map(Math.round).join(','):'—';
   }).join(' ')));
   assert.equal(await page.locator('#bppSummary .bpp-metrics b').first().textContent(),'2');
   if(width>760){
    const data=await page.evaluate(()=>{
     const rect=s=>document.querySelector(s).getBoundingClientRect();
     const visit=document.querySelector('.timeline-booking');
     const style=getComputedStyle(visit);
     return [rect('#providerBookings').top-rect('.schedule-toolbar').bottom,style.borderLeftWidth,style.borderLeftColor,style.backgroundColor,visit.className];
    });
    if(output)console.log(width,data.join(' '));
    if(data[0]>28||data[1]!=='3px'||data[2]==='rgba(0, 0, 0, 0)')errors.push('Geometry '+width+' '+data.join(' '));
   }
   if(width===1440||width===1900){
    const windows=page.locator('#bppFree .bpp-windows button:enabled');
    await windows.first().waitFor();
    await snap('ready');
    assert.equal(await windows.count(),3);
    // The fixture shortens Tuesday and Wednesday by one hour. Both visits last an hour.
    const weekday=new Date(date+'T12:00:00Z').getUTCDay();
    const freeHours=weekday===2||weekday===3?5:6;
    assert.equal((await page.locator('#bppFree .bpp-total').textContent()).trim(),'· '+freeHours+' ч');
    assert.ok(await page.locator('#bppSummary .bpp-load').isVisible());
    assert.ok(!await page.locator('#upcomingBookingsLabel').isVisible());
    const visit=page.locator('.timeline-booking[data-open-booking]').first();
    await visit.hover();
    const more=page.locator('.timeline-booking + .bpp-more').first();
    await more.waitFor();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.bpp-preview').isVisible(),false);
    await more.click();
    await page.locator('.bpp-preview button').first().waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.bpp-preview').waitFor({state:'hidden'});
    await windows.first().click();
    await page.waitForSelector('#newBookingForm[data-booking-look="soft"]');
    assert.equal(await page.inputValue('#newBookingDate'),date);
    await page.click('#bookingSheet .booking-sheet-close');
    await page.locator('#bppMini button[data-day][aria-pressed=false]').last().click();
    await page.waitForFunction(d=>selectedDate!==d,date);
    await page.evaluate(x=>selectScheduleDate(x),date);
    await page.waitForSelector('.timeline-booking');
   }
   await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
   await snap('scroll');
   if(width>760)assert.ok(await page.locator('#bppSummary').evaluate(el=>el.getBoundingClientRect().top>=-1),'day summary left viewport at '+width);
   else assert.ok(await page.locator('#mobileDayStats #scheduleMobileSummary').isVisible());
   await page.evaluate(()=>window.scrollTo(0,0));
   const state=await snapshot();
   assert.equal(await view(),'soft');
   await switchTo('classic');
   assert.equal(await snapshot(),state);
   assert.ok(!await page.locator('#bppSummary').isVisible());
   await snap('classic');
   await page.reload();
   await page.waitForFunction(()=>typeof allBookings!=='undefined'&&allBookings.length&&scheduleRows.length);
   assert.equal(await view(),'classic');
   await page.evaluate(()=>openProviderAppearanceSettings());
   await page.locator('#bookingLookPicker [data-booking-look="soft"]').click();
   assert.equal(await view(),'soft');
   await page.evaluate(async x=>{await setProviderView('bookings');selectScheduleDate(x);setCalendarView('day');},date);
   await page.waitForSelector('.timeline-booking');
   await page.locator('.timeline-booking[data-open-booking]').first().click();
   await page.waitForSelector('#bookingSheet:not([hidden])');
   await page.click('#bookingSheet .booking-sheet-close');
   if(width>=1024){
    await page.click('#bppThree');
    await page.waitForSelector('#bppThreeGrid .calendar-week-booking');
    assert.equal(await page.locator('#bppThreeGrid .calendar-week-date').count(),3);
    await snap('three');
    assert.equal(await page.locator('#bppThreeGrid .bpp-shift').count(),3);
    await page.locator('#bppThreeGrid .calendar-week-booking').first().focus();
    await page.waitForSelector('.bpp-preview[role=tooltip]');
    assert.match(await page.locator('.bpp-preview').innerText(),/₽/);
    await page.keyboard.press('Escape');
    await page.locator('.date-navigation [data-date-shift="1"]').click();
    await page.waitForFunction(d=>selectedDate!==d,date);
    await page.locator('.date-navigation [data-date-shift="-1"]').click();
    await page.waitForFunction(d=>selectedDate===d,date);
   }
   for(const mode of ['week','month','day']){
    if(!await page.locator('.calendar-view-toggle [data-calendar-view="'+mode+'"]').first().isVisible())await page.click('#scheduleViewMenu>summary');
    await page.locator('[data-calendar-view="'+mode+'"]:visible').first().click();
    await page.waitForFunction(m=>calendarView===m,mode);
    await page.evaluate(()=>window.scrollTo(0,0));
    await snap(mode+'-view');
   }
   await page.evaluate(()=>setJournalMode('list'));
   await snap('list');
   assert.equal(await page.locator('#providerBookings .bpp-amount').count(),2);
   assert.equal(await page.locator('#providerBookings .booking-status .bpp-status').count(),2);
   await page.evaluate(()=>setJournalMode('timeline'));
   await page.waitForSelector('.timeline-booking');
   await page.evaluate(()=>openNewBookingSheet('11:00'));
   await page.waitForSelector('#newBookingForm[data-booking-look="soft"]');
   assert.ok(!await page.locator('#newBookingGuest').isVisible());
   await page.click('#bookingSheet .booking-sheet-close');
   await switchTo('classic');
   await page.evaluate(()=>openNewBookingSheet('11:00'));
   await page.waitForSelector('#newBookingForm[data-booking-look="classic"] #newBookingGuest');
   console.log('PASS',width);
  }catch(error){
   if(output)await page.screenshot({path:output+'/error-'+width+'.png'});
   errors.push(width+' '+error.message.slice(0,400)+' '+error.stack.split('\n').find(s=>s.includes('browser-test.mjs:')));
  }
  finally{await page.close();}
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close();fixture.server.close();}
