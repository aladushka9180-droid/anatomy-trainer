import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {mkdirSync} from 'node:fs';
import {startFixture} from './new-booking-card-fixture.mjs';
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const {server,url}=await startFixture();const browser=await chromium.launch();
const out=process.env.MINUTA_SCREENSHOT_DIR;if(out)mkdirSync(out,{recursive:true});
try {
 for(const theme of ['pink-porcelain','noir-rose','midnight','sage'])for(const width of [390,760,1440]){
  const page=await browser.newPage({viewport:{width,height:850}});const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
  await page.goto(url);await page.waitForFunction(()=>window.fixtureReady&&window.PrimeTimeRepeatSeries?.current(document.querySelector('#newBookingForm')));
  await page.evaluate(theme=>document.body.dataset.providerTheme=theme,theme);
  await page.locator('#newBookingName').fill('Ан');await page.locator('[data-new-booking-client]').click();await page.locator('[data-new-booking-time="10:00"]').click();
  await page.locator('#newBookingAdvanced>summary').click();
  await page.locator('#seriesCountInput').fill('5');await page.locator('#seriesCountInput').press('Tab');await page.locator('[data-series-interval="2"]').click();
  await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).ready());
  assert.match(await page.locator('#seriesSummaryText').innerText(),/Всего 5 визитов/);
  assert.match(await page.locator('#newBookingWhen').innerText(),/Первый визит/);
  if(out&&width===390)await page.screenshot({path:resolve(out,`series-form-${theme}.png`)});
  await page.locator('#seriesShowDates').click();assert.equal(await page.locator('.series-visit').count(),5);
  await page.locator('[data-series-edit="2"]').click();
  await page.locator('#seriesEditDate').fill('2026-10-30');await page.locator('#seriesEditDate').press('Tab');
  await page.locator('[data-series-open-times]').click();await page.locator('[data-series-time="14:00"]').click();
  await page.locator('[data-series-apply]').click();await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).ready());
  let plan=await page.evaluate(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).payload());
  assert.equal(plan[2].date,'2026-10-30');assert.equal(plan[2].time,'14:00');assert.equal(plan[1].date,'2026-10-13');assert.equal(plan[3].date,'2026-11-10');
  await page.locator('#seriesClose').click();
  await page.locator('#seriesCountInput').fill('20');await page.locator('#seriesCountInput').press('Tab');
  await page.waitForFunction(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).ready());
  assert.equal(await page.evaluate(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).plan()[2].changed),true);
  await page.locator('#seriesShowDates').click();await page.locator('[data-series-edit="19"]').scrollIntoViewIfNeeded();
  const scroll=await page.locator('#seriesOverlayBody').evaluate(e=>e.scrollTop);assert.ok(scroll>0);
  await page.evaluate(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).preflight());
  assert.ok(Math.abs(await page.locator('#seriesOverlayBody').evaluate(e=>e.scrollTop)-scroll)<2);
  const layout=await page.locator('#seriesOverlay').evaluate(e=>({overflow:e.scrollWidth-e.clientWidth,footer:document.querySelector('#seriesOverlayFooter').getBoundingClientRect().bottom,height:innerHeight}));
  assert.ok(layout.overflow<=1,JSON.stringify(layout));assert.ok(layout.footer<=layout.height+1);
  if(out)await page.screenshot({path:resolve(out,`series-20-${theme}-${width}.png`)});
  await page.locator('#seriesClose').press('Escape');assert.equal(await page.locator('#seriesOverlay').isVisible(),false);assert.equal(await page.locator('#bookingSheet').isVisible(),true);
  // Two simultaneous checks must not allow an older response to win.
  await page.evaluate(async()=>{
    const editor=PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm'));let release;const original=editor.options.getSlots;
    editor.options.getSlots=()=>new Promise(resolve=>{release=resolve;});editor.setValue(document.querySelector('#newBookingOccurrences'),2,24);
    await new Promise(resolve=>setTimeout(resolve,0));
    editor.options.getSlots=async()=>[];await editor.preflight();release(['10:00']);editor.options.getSlots=original;
  });
  assert.equal(await page.evaluate(()=>PrimeTimeRepeatSeries.current(document.querySelector('#newBookingForm')).ready()),false);
  assert.match(await page.locator('#seriesSummaryStatus').innerText(),/занятые/);
  await page.locator('#seriesShowDates').click();assert.equal(await page.locator('.series-visit.busy').count(),2);
  await page.locator('[data-series-edit="0"]').click();await page.locator('[data-series-open-times]').click();assert.equal(await page.locator('[data-series-time="10:00"]').isVisible(),true);
  await page.locator('[data-series-time="14:00"]').click();await page.locator('[data-series-apply]').click();
  await page.locator('#seriesClose').click();
  assert.match(await page.locator('#newBookingWhen').innerText(),/14:00/);
  await page.locator('#newBookingWhen').click();
  assert.equal(await page.locator('#seriesOverlayTitle').innerText(),'1-й визит');
  assert.match(await page.locator('[data-series-open-times]').innerText(),/14:00/);
  assert.deepEqual(errors,[]);await page.close();
 }
 console.log('Series browser: PASS (4 themes × 390/760/1440, count/cadence, independent move, 20-date scroll, focus/Escape, stale checks, occupied windows and full-day times).');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
