import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startServer, showOptions } from './certificate-designer-fixture-server.mjs';
const { chromium } = await import(
  process.env.MINUTA_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright'
);
const output = process.env.MINUTA_CERTIFICATE_OUTPUT;
if (output) mkdirSync(output, { recursive: true });
const browser = await chromium.launch();
const { server, url } = await startServer();
let errors = [];
try {
  for (const [width, height] of [
    [390, 844],
    [760, 920],
    [1440, 940],
    [360, 740],
    [412, 915],
    [844, 390],
    [320, 640],
    [1280, 720],
  ]) {
    const mobile = width <= 844;
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: mobile,
      isMobile: mobile,
      acceptDownloads: true,
    });
    const press = async (sel) => {
      const target = page.locator(sel);
      if (mobile) await target.tap();
      else await target.click();
    };
    const shot = async (label) => {
      if (output) await page.screenshot({ path: resolve(output, 'pro-studio-' + width + label + '.png') });
    };
    const studio = '[data-certificate-studio]';
    const open = async () => {
      await page.locator(studio + ' #fields').waitFor({ state: 'visible' });
      assert.equal(await page.locator('dialog[open]').count(),0);
      assert.equal(page.context().pages().length,1);
    };
    const settle = () =>
      page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push([width, e.message.slice(0, 160)]));
    await page.route('**/*', (r) =>
      r
        .request()
        .url()
        .startsWith(url + '/') || r.request().url().startsWith('blob:')
        ? r.continue()
        : r.abort(),
    );
    try {
      await page.goto(url + '/fixture.html?automatic&store=test-studio-' + width);
      await page.locator('[data-canvas]').waitFor({ state: 'visible' });
      await page.locator('[data-service]').selectOption({index:1});
      await page.locator('[data-date]').fill('2026-10-03');
      await showOptions(page);await page.locator('[data-number-mode]').selectOption('auto');
      const before = await page.locator('[data-canvas]').evaluate((c) => c.toDataURL());
      await open();
      await settle();
      await shot('');
      assert.ok(await page.locator('[data-download]').isDisabled());
      assert.ok(await page.locator('[data-number]').evaluate((i) => i.readOnly));
      const artwork = () => page.locator('[data-canvas]').evaluate(c => c.toDataURL());
      assert.ok(await artwork() === before, 'opening must not change existing artwork');
      assert.ok(await page.locator(studio).evaluate(el =>
        document.documentElement.scrollWidth <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1));
      if (width <= 600) {
        const paper = page.locator('[data-paper-view]');
        const bounds = await paper.boundingBox();
        const ratio = await paper.locator('canvas').evaluate(c => c.width / c.height);
        const available = await paper.evaluate(el => el.parentElement.clientWidth);
        const expected = Math.min(available, Math.max(180, Math.min(310, height * .29)) * ratio);
        assert.ok(Math.abs(bounds.width - expected) <= 2 && bounds.x >= 0 && bounds.x + bounds.width <= width);
        assert.ok(Math.abs(bounds.height - bounds.width / ratio) <= 2);
        assert.ok(await paper.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1));
        await press(studio+' summary');
        await press('#plus');
        assert.ok(await paper.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth > el.clientWidth));
        await press('#zoom');
        await press(studio+' summary');
        assert.ok(await artwork() === before);
      }
      await press('#fields button:nth-child(2)');
      await press(studio+' summary');
      await page.locator('#y').fill('72');
      await page.locator('#y').press('Enter');
      await shot('-position');
      await press('#undo');
      await press('#fields button:first-child');
      await settle();
      const hit = page.locator('[data-marks] button[aria-pressed=true]');
      await hit.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
      await settle();
      await shot('-field');
      const y = await page.inputValue('#y'), r = await hit.boundingBox();
      const x0 = r.x + r.width / 2, y0 = r.y + r.height / 2;
      if (mobile) {
        const c = await page.context().newCDPSession(page);
        const touch = (type, n) =>
          c.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: type === 'touchEnd' ? [] : [{ x: x0, y: y0 - n, id: 1 }],
          });
        await touch('touchStart', 0);
        for (const n of [4, 8, 12, 16]) await touch('touchMove', n);
        await touch('touchEnd', 16);
        await c.detach();
      } else {
        await page.mouse.move(x0, y0);
        await page.mouse.down();
        await page.mouse.move(x0, y0 - 16, { steps: 4 });
        await page.mouse.up();
      }
      await settle();
      assert.ok(+(await page.inputValue('#y')) < +y, 'drag');
      await press('#undo');
      await settle();
      assert.equal(await page.inputValue('#y'), y, 'undo');
      await press('#redo');
      assert.ok(+(await page.inputValue('#y')) < +y, 'redo');
      await press('#bold');
      await press('#font');
      await press('[data-font-choice="Manrope"]');
      await press('[data-font-apply]');
      assert.equal(await page.locator('#font span').textContent(), 'Manrope');
      await press('#larger');
      await page.locator('#color').fill('#543111');
      await page.locator('[data-mode=custom]').click();
      await page.fill('[data-custom-text]', 'Массаж спины · 60 минут');
      await press('#frames');
      await settle();
      assert.ok(await page.locator('[data-marks] button').first().isHidden());
      await shot('-preview');
      const result = await artwork();
      assert.ok(result !== before);
      await press('#frames');
      assert.ok(await artwork() === result, 'overlay never affects export');
      assert.equal(await page.inputValue('[data-content-mode]'), 'custom');
      assert.equal(await page.inputValue('[data-custom-text]'), 'Массаж спины · 60 минут');
      assert.ok(await page.locator('[data-issue]').isDisabled());
      const same = async () => {
        await page.locator('[data-canvas]').waitFor({ state: 'visible' });
        assert.ok(
          await page.locator('[data-canvas]').evaluate((c, img) => c.toDataURL() === img, result),
          'canvas changed',
        );
      };
      await same();
      await open();
      await press('#italic');
      assert.ok(await artwork() !== result);
      await press('#undo');
      await same();
      await press('[data-save-draft]');
      await page.locator('[data-message]').filter({ hasText: 'Черновик сохранён' }).waitFor();
      await page.reload();
      await press('[data-tab="drafts"]');
      await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
      await page.locator('[data-message]').filter({hasText:'Черновик открыт'}).waitFor();
      await same();
      await press('[data-studio-save]');
      await page.locator('[data-message]').filter({ hasText: 'Макет сохранён' }).waitFor();
      assert.equal(await page.locator('[data-issue]').isDisabled(), false);
      await open();
      await page.evaluate(() => window.certificateFixture.controller.setOrganization(null));
      assert.equal(await page.locator(studio).count(), 0);
      if (width === 390 || width === 1440) {
        await page.goto(url + '/fixture.html?store=manual-' + width);
        await page.locator('[data-canvas]').waitFor({ state: 'visible' });
        await open();
        await page.locator('[data-mode=custom]').click();
        await page.fill('[data-custom-text]','Подарочная процедура');
        await page.locator('[data-custom-text]').blur();
        await settle();
        await press(studio+' summary');
        const beforeArrow = await page.inputValue('#x');
        await page.locator('[data-custom-text]').press('ArrowLeft');
        assert.equal(await page.inputValue('#x'), beforeArrow);
        await press('#bold');
        const cache = await page.evaluate(() =>
          Object.keys(sessionStorage)
            .filter((k) => k.startsWith('eldion:certificate:layout:'))
            .map((k) => sessionStorage.getItem(k)),
        );
        assert.equal(cache.length, 1);
        assert.ok(!cache[0].includes('Подарочная процедура') && !cache[0].includes('data:image'));
        await page.reload();
        await page.locator('[data-canvas]').waitFor({ state: 'visible' });
        await page.locator('[data-date]').fill('2026-10-03');
        await page.locator('[data-number]').fill('267');
        await page.locator('[data-number]').blur();
        await settle();
        await open();
        await press('#recover');
        assert.equal(await page.getAttribute('#bold', 'aria-pressed'), 'true');
        await press('#undo');
        assert.equal(await page.getAttribute('#bold', 'aria-pressed'), 'false');
        await page.locator('[data-mode=custom]').click();
        await page.fill('[data-custom-text]','Подарочная процедура');
        const pending = page.waitForEvent('download');
        await press('[data-download]');
        assert.match((await pending).suggestedFilename(), /\.png$/);
        assert.equal(await page.locator('[data-studio-save]').isVisible(),false);
        await press('[data-issue]');
        await press('[data-confirm-issue]');
        await page.locator('[data-new]').waitFor({ state: 'visible' });
        assert.equal(await page.locator('[data-studio]').isVisible(), false);
      }
      console.log(width, 'PASS');
    } catch (e) {
      errors.push([
        width,
        e.message.slice(0, 240),
        e.stack
          ?.split('\n')
          .filter((l) => l.includes('.mjs:'))
          .at(0)
          ?.slice(-65),
        await page
          .locator('[data-error]')
          .textContent()
          .catch(() => null),
      ]);
      await shot('-error');
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (errors.length) {
  console.error(JSON.stringify(errors));
  process.exitCode = 1;
}
