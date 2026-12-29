import assert from 'node:assert/strict';
import { launch } from './commerce-recovery-fixture.mjs';
import { date, serveNativeCaptureFixture } from '../help/tools/native-capture-fixture.mjs';

const fixture = await serveNativeCaptureFixture({ profileFixture:true });
let browser;
try {
  browser = await launch();
  const context = await browser.newContext({
    viewport:{ width:390, height:844 }, timezoneId:'Europe/Samara', locale:'ru-RU',
    isMobile:true, hasTouch:true, serviceWorkers:'block'
  });
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.goto(fixture.origin + '/minuta-online-booking/provider.html?section=bookings');
  await page.fill('#loginEmail', fixture.credentials.email);
  await page.fill('#loginPassword', fixture.credentials.password);
  await page.tap('#loginForm button[type=submit]');
  await page.waitForFunction(() => typeof allBookings !== 'undefined' && allBookings.length && scheduleRows.length);
  await page.evaluate(day => { selectScheduleDate(day); setCalendarView('day'); }, date);
  await page.waitForSelector('.md-title');
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const centered = day => {
    const strip = document.querySelector('#dateStrip');
    const active = strip.querySelector('[data-booking-date].active');
    if (!active || active.dataset.bookingDate !== day || !strip.offsetWidth) return false;
    const rect = strip.getBoundingClientRect(), tile = active.getBoundingClientRect();
    return Math.abs(rect.left + rect.right - tile.left - tile.right) <= 2;
  };
  await page.waitForFunction(centered, date);

  for (const method of ['Escape', 'Back']) {
    await page.evaluate(() => window.scrollTo({ top:180, behavior:'instant' }));
    await settled();
    const before = await page.evaluate(() => scrollY);
    assert.ok(before > 0, 'Return test requires a scrolled schedule');
    await page.tap('.provider-mobile-nav [data-provider-view="more"]');
    await page.waitForFunction(() => history.state?.providerMobileMore === true);
    if (method === 'Escape') await page.keyboard.press('Escape');
    else await page.goBack();
    await page.waitForFunction(() => !history.state?.providerMobileMore && !providerMobileMoreIsOpen());
    await settled();
    assert.ok(Math.abs((await page.evaluate(() => scrollY)) - before) <= 2, method + ': position lost');
  }
  await page.evaluate(() => window.scrollTo({ top:0, behavior:'instant' }));
  await settled();
  const create = page.locator('#newBookingButton');
  const sheet = page.locator('#bookingSheet');
  const add = await create.boundingBox();
  const tapAgain = () => page.touchscreen.tap(add.x + add.width / 2, add.y + add.height / 2);
  await tapAgain();
  await tapAgain();
  await settled();
  assert.equal(await page.locator('#newBookingForm:visible').count(), 1, 'Second touch must not dismiss the new form');
  await page.fill('#newBookingName', 'Черновик');
  await page.setViewportSize({ width:844, height:390 });
  await page.locator('#dateStrip').waitFor({ state:'hidden' });
  await settled();
  await page.setViewportSize({ width:390, height:844 });
  await page.waitForFunction(centered, date);
  assert.equal(await page.inputValue('#newBookingName'), 'Черновик');
  await page.tap('.booking-sheet-close');
  await sheet.waitFor({ state:'hidden' });
  await page.waitForFunction(() => document.activeElement.id === 'newBookingButton');
  await create.tap();
  await page.waitForSelector('#newBookingForm');
  await page.waitForTimeout(420); // Past the short touch guard, a deliberate backdrop tap still closes.
  const backdrop = await page.evaluate(() => {
    const button = document.querySelector('.booking-sheet-backdrop');
    for (let y = 8; y < innerHeight; y += 12) {
      if (document.elementFromPoint(20, y) === button) return { x:20, y };
    }
  });
  assert.ok(backdrop, 'Expected visible backdrop on a tall screen');
  await page.touchscreen.tap(backdrop.x, backdrop.y);
  await sheet.waitFor({ state:'hidden' });

  await page.evaluate(() => {
    const sample = allBookings[0];
    allBookings = [5, 25, 60].map((minutes, i) => ({
      ...sample, id:'70000000-0000-4000-8000-00000000000' + i,
      booking_date:selectedDate, booking_time:i === 0 ? '11:00' : '11:05',
      client_name:['Ольга', 'Виктор', 'Иван'][i], duration_minutes:minutes,
      services:{ ...sample.services, duration_minutes:minutes }
    }));
    renderBookings();
  });
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height:844 });
    await page.waitForFunction(w => innerWidth === w, width);
    await settled();
    const cards = page.locator('.timeline-booking[data-open-booking]');
    assert.equal(await cards.count(), 3);
    const [first, second, third] = await cards.evaluateAll(items => items.map(el => {
      const r = el.getBoundingClientRect();
      return { x:r.x, width:r.width, right:r.right, top:r.top, height:r.height };
    }));
    assert.ok(second.right <= third.x || third.right <= second.x, width + ': appointments overlap');
    assert.ok(first.width > second.width && second.width >= 44 && third.width >= 44);
    if (width > 760) {
      const actions = page.locator('.timeline-booking + .bpp-more');
      await actions.first().waitFor();
      for (const [i, box] of [second, third].entries()) {
        const menu = await page.locator('.timeline-booking').nth(i + 1).evaluate(el => {
          const rect = el.nextElementSibling.getBoundingClientRect();
          return rect.x + rect.width / 2;
        });
        assert.ok(menu >= box.x && menu <= box.right, width + ': menu misplaced');
      }
    }
    for (let i = 1; i <= 2; i++) {
      const box = await cards.nth(i).boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      if (width <= 760 && i === 1) await page.tap('.md-open');
      await sheet.waitFor();
      assert.equal(await sheet.getAttribute('data-booking-id'), '70000000-0000-4000-8000-00000000000' + i);
      const close = page.locator('.booking-sheet-close');
      assert.ok(await close.evaluate(el => el === document.activeElement));
      const panel = page.locator('.booking-sheet-panel');
      assert.equal(await panel.evaluate(el => el.scrollTop), 0);
      if (i === 1) await panel.evaluate(el => { el.scrollTop = 150; });
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state:'hidden' });
    }
  }
  await page.setViewportSize({ width:390, height:844 });
  await page.evaluate(() => setProviderView('services', { historyMode:'replace', focusHeading:false }));
  const edit = page.locator('[data-edit-service]').first();
  await edit.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('#editServiceName');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state:'hidden' });
  assert.ok(await edit.evaluate(el => el === document.activeElement));
  assert.deepEqual(errors, []);
  assert.deepEqual(fixture.mutations, []);
  console.log('Mobile schedule, touch, rotation and focus: PASS');
} finally {
  await browser?.close();
  fixture.server.close();
}
