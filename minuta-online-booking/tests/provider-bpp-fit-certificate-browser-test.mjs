import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {launch} from './commerce-recovery-fixture.mjs';
process.env.NATIVE_CAPTURE_TEAM_ENABLED='0';
const {serveNativeCaptureFixture,date}=await import('../help/tools/native-capture-fixture.mjs');
const output=process.env.BPP_SCREENSHOTS;
if(output)mkdirSync(output,{recursive:true});
const fixture=await serveNativeCaptureFixture();
const browser=await launch();
const errors=[];
try {
 for(const [width,height] of [[1700,880],[1440,900],[1366,768],[1024,900],[760,900],[390,844]]){
  const page=await browser.newPage({viewport:{width,height},locale:'ru-RU',timezoneId:'Europe/Samara',serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(10000);
  const snap=async label=>{
   await page.waitForTimeout(330);
   if(output)await page.screenshot({path:output+'/'+label+'-'+width+'.png'});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+' overflow at '+width);
  };
  page.on('pageerror',error=>errors.push(error.message));
  await page.routeWebSocket('**/*',ws=>ws.close());
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==fixture.origin)return route.abort();
   const rpc=url.pathname.split('/').pop();
   if(rpc==='provider_schedule' && request.method()==='GET'){
    const response=await route.fetch();
    const rows=await response.json();
    return route.fulfill({response,json:rows.map(row=>({...row,start_time:'10:00',end_time:'20:00'}))});
   }
   if(rpc==='get_minuta_certificate_design_workspace')return route.fulfill({json:{
    organization_id:request.postDataJSON().p_organization,current_role:'owner',today:date,next_number:'267',
    templates:[],services:[{id:'sample',name:'Массаж спины',duration_minutes:60}]
   }});
   if(['get_minuta_certificate_issue_history','get_minuta_certificate_drafts'].includes(rpc))return route.fulfill({json:{
    organization_id:request.postDataJSON().p_organization,today:date,records:[],drafts:[],expiring_count:0,next_cursor:null
   }});
   if(rpc.includes('certificate')&&request.method()==='POST'){errors.push(rpc);return route.abort();}
   return route.continue();
  });
  const show=async()=>{
   await page.waitForFunction(()=>typeof allBookings!=='undefined'&&allBookings.length&&scheduleRows.length&&synchronizationPromise===null);
   await page.evaluate(x=>{
    displayPreferences=normalizeDisplayPreferences({...displayPreferences,theme:'sage',color_mode:'light'});
    applyDisplayPreferences();
    selectScheduleDate(x);setCalendarView('day');renderBookings();window.scrollTo(0,0);
   },date);
   await page.waitForSelector('.timeline-booking');
   if(width>=1160)await page.waitForSelector('#bppFree .bpp-windows button');
  };
  const measure=()=>page.evaluate(()=>{
   const stage=document.querySelector('.timeline-stage');
   const end=document.querySelector('.timeline-hours .timeline-hour:last-child');
   return [stage.dataset.timelineNaturalHeight,Math.round(stage.getBoundingClientRect().top),end.textContent,Math.round(end.getBoundingClientRect().bottom)];
  });
  try {
   await page.goto(fixture.origin+'/minuta-online-booking/provider.html?section=bookings');
   await page.fill('#loginEmail',fixture.credentials.email);
   await page.fill('#loginPassword',fixture.credentials.password);
   await page.click('#loginForm button[type=submit]');
   await show();
   if(output&&width>=1160)await page.locator('#toast').waitFor({state:'hidden',timeout:14000});
   await snap('day');
   console.log(width,await measure());
   const fit=page.locator('#bppFitDay');
   const shortcut=page.locator('#bppCertificate');
   if(width<=760){
    assert.ok(!await fit.isVisible()&&!await shortcut.isVisible());
    continue;
   }
   assert.equal(await fit.getAttribute('aria-pressed'),'true');
   const [scaled,,last,bottom]=await measure();
   assert.equal(last,'20:00');
   assert.ok(bottom<height && +scaled<760,'working day should fit '+bottom);
   const state=()=>page.evaluate(()=>JSON.stringify([selectedDate,allBookings]));
   const initial=await state();
   await fit.click();
   await snap('standard');
   assert.equal((await measure())[0],'760');
   assert.equal(await state(),initial);
   if(width===1440){
    await page.reload();
    await show();
    assert.equal(await fit.getAttribute('aria-pressed'),'false');
    assert.equal((await measure())[0],'760');
   }
   await fit.click();
   await page.waitForFunction(()=>Number(document.querySelector('.timeline-stage')?.dataset.timelineNaturalHeight)<760);
   const stage=page.locator('.timeline-stage');
   const natural=+(await measure())[0];
   await stage.click({position:{x:50,y:natural*0.61}});
   await page.waitForSelector('#newBookingForm');
   assert.ok(await page.evaluate(()=>[newBookingTime,newBookingPreferredTime].includes('16:00')),'time selection after scale change');
   await page.click('#bookingSheet .booking-sheet-close');
   await page.locator('.timeline-booking[data-open-booking]').first().click();
   await page.waitForSelector('#bookingSheet:not([hidden])');
   await snap('visit');
   await page.click('#bookingSheet .booking-sheet-close');
   await page.click('#providerTopbarToolsButton');
   await page.click('#scheduleLookButton');
   await page.click('#scheduleLookChoices [data-booking-look="classic"]');
   await page.waitForFunction(()=>document.querySelector('.timeline-stage')?.dataset.timelineNaturalHeight==='760');
   assert.ok(!await fit.isVisible()&&!await shortcut.isVisible());
   await page.click('#scheduleLookButton');
   await page.click('#scheduleLookChoices [data-booking-look="soft"]');
   await page.waitForFunction(()=>Number(document.querySelector('.timeline-stage')?.dataset.timelineNaturalHeight)<760);
   const toggle=page.locator('#bppFold');
   await toggle.click();
   await snap('fold');
   assert.ok(await page.locator('.provider-sidebar').evaluate(node=>node.clientWidth<90));
   await toggle.click();
   await page.locator('.calendar-view-toggle [data-calendar-view="week"]').click();
   const week=page.locator('#providerBookings .calendar-week-timeline');
   await week.waitFor();
   await snap('week');
   const bounds=()=>week.evaluate(el=>{
    const dates=el.querySelectorAll('.calendar-week-date');
    const axis=el.querySelector('.calendar-week-axis').getBoundingClientRect();
    return [dates.length,el.scrollWidth-el.clientWidth,dates[6].getBoundingClientRect().right,axis.bottom,axis.height];
   });
   const [count,overflow,lastDay,end,fitted]=await bounds();
   assert.equal(count,7);
   assert.ok(overflow<=1 && lastDay<=width,'week clipped '+JSON.stringify(await bounds()));
   assert.ok(end<=height,'week needs scroll '+end);
   await fit.click();
   await page.waitForTimeout(300);
   assert.ok((await bounds())[4]>=fitted);
   await fit.click();
   await week.locator('.calendar-week-date.is-selected').click();
   await page.waitForSelector('.timeline-stage');
   assert.equal(await state(),initial);
   if(width===1440){
    await page.setViewportSize({width,height:795});
    await page.waitForTimeout(360);
    assert.ok((await measure())[3]<795);
    await page.setViewportSize({width,height});
    await page.evaluate(()=>{
     const rows=allBookings.filter(r=>r.booking_date===selectedDate);
     rows[0].duration_minutes=30;rows[1].booking_time='13:30';renderBookings();
    });
    await snap('dense');
    const cards=await page.locator('.timeline-booking').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect()));
    assert.ok(cards[0].bottom<=cards[1].top,'short back-to-back bookings cannot overlap');
    await page.evaluate(()=>{
     const rows=allBookings.filter(r=>r.booking_date===selectedDate);
     rows[0].duration_minutes=15;rows[1].booking_time='13:15';renderBookings();
    });
    for (const mode of ['fit','normal']){
     if(mode==='normal')await fit.click();
     await snap('quarter-'+mode);
     const visits=page.locator('.timeline-booking[data-open-booking]');
     const [a,b]=await visits.evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect()));
     assert.ok(a.bottom<=b.top,'15-minute overlap '+(a.bottom-b.top));
     if(mode==='fit'){
      assert.ok((await measure())[3]<=height,'short visits pushed the end of the shift offscreen');
      const result=await stage.evaluate(el=>{
       const y=el.axis;
       const first=el.querySelector('.timeline-booking');
       const rect=el.getBoundingClientRect();
       const samples=[600,655,780,785,795,810,840,960,1155];
       const clicks=samples.map(m=>timelineTimeFromClick(el,{clientY:rect.top+y(m)}));
       const drag=samples.map(m=>timelineMinuteFromPointer(el,rect.top+y(m)+8,8,15));
       const state={stage:el,card:first,pointerOffsetY:8,date:selectedDate,duration:15,
        item:allBookings.find(r=>r.id===first.dataset.openBooking),preview:document.createElement('div')};
       const style=first.style.cssText;
       updateTimelineBookingDrag(state,rect.top+y(960)+8);
       const moved=state.targetMinute===960&&Math.abs(parseFloat(state.preview.style.top)-y(960)-2)<.01;
       first.style.cssText=style;
       el.classList.remove('is-magnetic-target','is-magnetic-invalid');
       return {adaptive:y.adaptive,clicks,drag,samples,moved};
      });
      assert.equal(result.adaptive,true);
      assert.deepEqual(result.clicks,['10:00','10:30','13:00','13:00','13:00','13:30','14:00','16:00','19:00']);
      assert.deepEqual(result.drag,result.samples.map(m=>Math.round(m/30)*30));
      assert.ok(result.moved,'preview must follow the rescaled 16:00 line');
      const y=await page.locator('.timeline-hour').filter({hasText:/^16:00$/}).evaluate(el=>parseFloat(el.style.top));
      await stage.click({position:{x:60,y:y+1}});
      await page.waitForSelector('#newBookingForm');
      assert.ok(await page.evaluate(()=>[newBookingTime,newBookingPreferredTime].includes('16:00')));
      await page.click('#bookingSheet .booking-sheet-close');
     }
     await page.mouse.click(a.left+a.width*.3,a.top+a.height*.6);
     await page.waitForSelector('#bookingSheet:not([hidden])');
     assert.match(await page.locator('#bookingSheet .booking-detail-facts').innerText(),/13:00/);
     await page.keyboard.press('Escape');
     await page.waitForSelector('#bookingSheet',{state:'hidden'});
    }
    await fit.click();
    // Exercise the real pointer capture at a 5-minute step. Return to origin before pointerup.
    await page.setViewportSize({width,height:650});
    await page.evaluate(()=>{
     const rows=allBookings.filter(r=>r.booking_date===selectedDate);
     Object.assign(rows[0],{booking_time:'12:00',duration_minutes:90});
     Object.assign(rows[1],{booking_time:'15:00',duration_minutes:15});
     scheduleRows.forEach(row=>row.slot_interval_minutes=5);
     renderBookings();window.scrollTo(0,0);
    });
    await snap('five-minute');
    const more=page.locator('.timeline-booking + .bpp-more').first();
    for(const key of ['Enter','Space']){
     await more.press(key);
     await page.waitForSelector('.bpp-preview[role=group] button');
     assert.ok(!await page.locator('#bookingSheet').isVisible());
     await page.keyboard.press('Escape');
     assert.equal(await more.getAttribute('aria-expanded'),'false');
    }
    const pos=await stage.evaluate(el=>{
     const first=el.querySelector('[data-timeline-movable]');
     const r=first.getBoundingClientRect(),y=el.axis;
     const previous=writesAllowed;
     writesAllowed=true; // isolated fixture, no request or confirmation
     return {x:r.left+32,y:r.top+12,dy:y(960)-y(720),previous,step:scheduleStepForDate(selectedDate),hour:y(780)-y(720)};
    });
    try{
     assert.equal(pos.step,5);
     assert.equal(pos.hour,38);
     await page.mouse.move(pos.x,pos.y);
     await page.mouse.down();
     await page.mouse.move(pos.x+14,pos.y);
     assert.equal(await page.evaluate(()=>timelineBookingDrag?.targetMinute),720);
     await page.mouse.move(pos.x+14,pos.y+pos.dy);
     assert.equal(await page.evaluate(()=>timelineBookingDrag?.targetMinute),960);
     await page.mouse.move(pos.x+14,pos.y);
     assert.equal(await page.evaluate(()=>timelineBookingDrag?.targetMinute),720);
     await page.mouse.up();
     assert.equal(await page.evaluate(()=>!!timelineBookingDrag||timelineMoveConfirmationPending),false);
     assert.ok(!await page.locator('#bookingSheet').isVisible());
    }finally{
     await page.evaluate(previous=>{finishTimelineBookingDrag();writesAllowed=previous;},pos.previous);
    }
    await page.setViewportSize({width,height});
    await page.evaluate(()=>{
     const rows=allBookings.filter(r=>r.booking_date===selectedDate);
     Object.assign(rows[0],{booking_time:'13:00',duration_minutes:60});
     Object.assign(rows[1],{booking_time:'15:00',duration_minutes:60});
     scheduleRows.forEach(row=>row.slot_interval_minutes=30);
     renderBookings();
    });
   }
   if(width<1160){assert.ok(!await shortcut.isVisible());continue;}
   const prior=await state();
   await shortcut.click();
   const form=page.locator('#certificateDesignerPanel [data-form]');
   await form.waitFor();
   await page.locator('#certificateDesignerPanel [data-service] option[value=sample]').waitFor({state:'attached'});
   await snap('certificate');
   assert.ok(!await page.locator('#certificateDesignerPanel [data-error]').isVisible());
   assert.equal(await page.locator('#dashboard').getAttribute('data-active-view'),'organization');
   assert.equal(await state(),prior);
   assert.ok(await page.locator('#certificateDesignerPanel [data-issue]').isVisible());
   if(width===1440){
    await page.click('#certificateDesignerPanel [data-tab="history"]');
    await page.click('.provider-nav [data-provider-view="bookings"]');
    await shortcut.click();
    await form.waitFor();
    assert.equal(await page.locator('#certificateDesignerPanel [data-tab="create"]').getAttribute('aria-selected'),'true');
   }
   console.log('PASS day fit and certificate',width);
  }catch(error){
   if(output)await page.screenshot({path:output+'/error-'+width+'.png'});
   errors.push(width+' '+error.message.slice(0,250)+' '+error.stack.split('\n').find(s=>s.includes('browser-test.mjs:')));
  }finally{await page.close();}
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close();fixture.server.close();}
