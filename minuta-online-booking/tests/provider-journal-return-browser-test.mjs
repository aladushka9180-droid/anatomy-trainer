import assert from 'node:assert/strict';
import { launch } from './commerce-recovery-fixture.mjs';
import { serveNativeCaptureFixture, date } from '../help/tools/native-capture-fixture.mjs';

const fixture = await serveNativeCaptureFixture({ profileFixture:true });
let browser;
try {
  browser = await launch();
  const errors = [];
  const results = [];
  for (const width of [390,760,1440]) {
    const page = await browser.newPage({ viewport:{width,height:844}, locale:'ru-RU', timezoneId:'Europe/Samara',
      serviceWorkers:'block', reducedMotion:'reduce' });
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
    await page.goto(fixture.origin+'/minuta-online-booking/provider.html?section=bookings');
    await page.fill('#loginEmail',fixture.credentials.email);
    await page.fill('#loginPassword',fixture.credentials.password);
    await page.click('#loginForm button[type=submit]');
    await page.waitForFunction(() => typeof bookingCreationReady !== 'undefined' && bookingCreationReady
      && providerSessionTrust === 'verified' && !synchronizationPromise);
    await page.evaluate(d => { selectScheduleDate(d); setCalendarView('day'); }, date);
    await page.waitForSelector('.timeline-booking');
    const nav = width <= 760 ? '.provider-mobile-nav' : '.provider-nav';
    const button = key => nav+' [data-provider-view="'+key+'"]';
    await page.click(button('clients'));
    await page.click(button('bookings'));
    await page.waitForFunction(() => !!document.querySelector('.timeline-stage')?.axis);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    const result = await page.evaluate(async ({nav,count}) => {
      const board = document.querySelector('#providerBookings');
      const stage = () => board.querySelector('.timeline-stage');
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const first = stage();
      const snapshot = () => [selectedDate, board.querySelectorAll('.timeline-booking').length,
        stage()?.dataset.timelineNaturalHeight, Math.round(stage()?.axis?.(720) || 0)];
      const before = snapshot();
      const rows = [];
      for (let i=0; i<count; i++) {
        for (const key of ['clients','bookings']) {
          const start = performance.now();
          document.querySelector(nav+' [data-provider-view="'+key+'"]').click();
          const sync = performance.now()-start;
          await frame(); await frame();
          const paint = performance.now()-start;
          await frame(); await frame();
          rows.push({key, sync:Math.round(sync), paint:Math.round(paint), same:stage()===first,
            axis:!!stage()?.axis, active:document.querySelector('#dashboard').dataset.activeView,
            current:document.querySelectorAll(nav+' [aria-current=page]').length});
        }
      }
      return {before, after:snapshot(), rows};
    }, {nav, count:width===390 ? 10 : 2});
    results.push({width,...result});
    if (process.env.K24_SHOTS) await page.screenshot({path:process.env.K24_SHOTS+'/'+width+'.png'});
    if (width<=760) {
      const duration = await page.locator('#dateStrip [data-booking-date].active').evaluate(el => getComputedStyle(el).transitionDuration);
      assert.equal(duration, '0s', 'Reduced motion must not start transitions for the entire date strip');
      await page.click(button('clients'));
      const previous = await page.locator('.timeline-stage').elementHandle();
      await page.evaluate(() => { providerBookingViewRevisions.delete('bookings'); });
      await page.click(button('bookings'));
      await page.waitForFunction(() => !!document.querySelector('.timeline-stage')?.axis);
      await page.waitForSelector('.timeline-booking');
      assert.equal(await previous.evaluate(node => node.isConnected), false, 'Invalidated day must be redrawn');
      await previous.dispose();
      const strip = page.locator('#dateStrip');
      const target = strip.locator('[data-booking-date]').nth(134);
      const expected = await target.getAttribute('data-booking-date');
      await target.scrollIntoViewIfNeeded();
      await target.click();
      await page.waitForFunction(key => document.querySelector('#dateStrip .active')?.dataset.bookingDate === key, expected);
      assert.equal(await page.inputValue('#scheduleDatePicker'), expected);
      assert.ok(await target.locator('strong').isVisible());
      assert.ok(await target.evaluate(el => el.getBoundingClientRect().width > 0 && el.getAttribute('aria-label')?.length > 0));
    }
    await page.close();
  }
  console.log(JSON.stringify({results,errors}));
  assert.deepEqual(errors,[]);
  for (const {width,before,after,rows} of results) {
    assert.deepEqual(after,before);
    assert.ok(rows.every(r => r.active===r.key && r.current===1), 'Single active tab at '+width);
    if (width<=760) assert.ok(rows.every(r => r.same && r.axis), 'Unchanged day must retain its time axis at '+width);
  }
} finally {
  await browser?.close();
  fixture.server.closeAllConnections();
  fixture.server.close();
}
