import assert from 'node:assert/strict';
import {writeFileSync,mkdirSync} from 'node:fs';
import {launch} from './commerce-recovery-fixture.mjs';
process.env.NATIVE_CAPTURE_TEAM_ENABLED='0';
const {serveNativeCaptureFixture,date}=await import('../help/tools/native-capture-fixture.mjs');
const fixture=await serveNativeCaptureFixture({profileFixture:true}),browser=await launch(),results=[];
const out=process.env.BPP_FOCUS_SHOTS;
if(out)mkdirSync(out,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:1900,height:480},serviceWorkers:'block',reducedMotion:'reduce'});
 await page.routeWebSocket('**/*',ws=>ws.close());
 await page.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
 await page.goto(fixture.origin+'/minuta-online-booking/provider.html?section=bookings');
 await page.fill('#loginEmail',fixture.credentials.email);await page.fill('#loginPassword',fixture.credentials.password);await page.click('#loginForm button[type=submit]');
 await page.waitForFunction(()=>typeof allBookings!=='undefined'&&allBookings.length&&scheduleRows.length&&providerSessionTrust==='verified');
 await page.evaluate(async()=>{if(synchronizationPromise)await synchronizationPromise});
 await page.waitForFunction(()=>bookingCreationReady&&!synchronizationPromise);
 await page.evaluate(d=>{selectScheduleDate(d);setCalendarView('week');},date);
 await page.waitForSelector('.calendar-week-booking');
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 await page.evaluate(()=>{
  window.focusTrace=[];
  for(const type of ['scroll','focusin','focusout','pointerout'])addEventListener(type,e=>{
   if(focusTrace.length<70)focusTrace.push({type,target:e.target.id||e.target.className,active:document.activeElement.className,hidden:document.querySelector('.bpp-preview').hidden});
  },true);
 });
 const cards=page.locator('.calendar-week-booking');
 await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
 await cards.first().focus();
 let visible=await page.locator('.bpp-preview[role=tooltip]').waitFor({timeout:1500}).then(()=>true,()=>false);
 results.push({case:'focus-after-auto-scroll',visible,details:await page.evaluate(()=>({trace:focusTrace,active:document.activeElement.className,scrollY}))});
 if(out)await page.screenshot({path:out+'/scroll.png'});
 await page.keyboard.press('Escape');await page.setViewportSize({width:1900,height:900});
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 await cards.first().hover();
 await page.locator('.bpp-preview[role=tooltip]').waitFor({timeout:3000});
 await cards.nth(1).focus();
 await page.locator('.bpp-preview[role=tooltip]').waitFor({timeout:3000});
 await page.mouse.move(5,5);
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 visible=await page.locator('.bpp-preview[role=tooltip]').isVisible();
 results.push({case:'pointer-leave-with-keyboard-focus',visible,details:await page.evaluate(()=>({trace:focusTrace,active:document.activeElement.className}))});
 if(out)await page.screenshot({path:out+'/pointer.png'});
 await page.keyboard.press('Escape');assert.equal(await page.locator('.bpp-preview').isVisible(),false);
 await cards.first().focus();await page.locator('.bpp-preview[role=tooltip]').waitFor();
 await page.locator('[data-calendar-view=day]:visible').first().focus();assert.equal(await page.locator('.bpp-preview').isVisible(),false);
 await page.close();
}finally{await browser.close();await new Promise(r=>fixture.server.close(r));if(out)writeFileSync(out+'/result.json',JSON.stringify(results,null,2));}
assert.ok(results.every(r=>r.visible));assert.deepEqual(fixture.mutations,[]);console.log('PASS keyboard preview: auto-scroll, pointer exit, Escape and focus exit');
