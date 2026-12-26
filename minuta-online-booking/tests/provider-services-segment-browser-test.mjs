import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.MINUTA_PLAYWRIGHT_PACKAGE || 'playwright');

const root = new URL('../', import.meta.url);
const styles = await readFile(new URL('styles.css', root), 'utf8');
const presetStyles = await readFile(new URL('service-presets.css', root), 'utf8');
const signatureStyles = await readFile(new URL('provider-themes-signature.css', root), 'utf8');
const layoutStyles = await readFile(new URL('provider-layout-responsive.css', root), 'utf8');
const uxStyles = await readFile(new URL('provider-ux.css', root), 'utf8');
const familyStyles = await readFile(new URL('provider-theme-families.css', root), 'utf8');
const actions = await readFile(new URL('provider-service-actions.css', root), 'utf8');
const provider = await readFile(new URL('provider.js', root), 'utf8');
const renderCatalog = provider.slice(provider.indexOf('function renderOwnServices()'), provider.indexOf('let priceListImageUrls'));
const setWrites = provider.slice(provider.indexOf('function setWritesAllowed('), provider.indexOf('function setBookingCreationReady('));
const presets = await readFile(new URL('service-presets.js', root), 'utf8');
const catalog = await readFile(new URL('service-presets-catalog.js', root), 'utf8');
const providerHtml = await readFile(new URL('provider.html', root), 'utf8');
assert.doesNotMatch(providerHtml, /data-service-catalog-tab/);
assert.match(providerHtml, /id="servicesCount"/);
const cards = ['Массаж спины + ШВЗ — базовый', 'Спортивный массаж', 'Очень длинное название услуги без специальных сокращений'].map((name, index) => `<article class="managed-service"><button class="edit-service-button"><strong>${name}</strong><small>${40 + index * 20} мин · 2 500 ₽</small></button><button class="service-visibility-button">Доступна</button></article>`).join('');
const header = providerHtml.match(/<section class="provider-view" data-provider-panel="services" hidden>[\s\S]*?<\/section>\s*<\/div>\s*<\/section>/)[0].replace(' hidden', '').replace('<div class="service-manage-list" id="serviceManageList"></div>', `<div class="service-manage-list" id="serviceManageList">${cards}</div>`).replace('id="servicesCount">0', 'id="servicesCount">128');
const screenshotDir = process.env.SCREENSHOT_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive:true });

const browser = await chromium.launch({ headless:true, channel:'chrome' });
try {
  const cases = ['pink-porcelain', 'midnight'].flatMap(theme =>
    [390, 760, 1440].map(width => ({ theme, width, height:900 })));
  // vivo V2324A: 1260 by 2800 at 560 dpi, excluding Android system bars.
  cases.push({ theme:'warm', width:360, height:722 });
  for (const {theme, width, height} of cases) {
    const page = await browser.newPage({ viewport:{ width, height } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    await page.setContent(`<!doctype html><html lang="ru"><meta charset="utf-8"><style>${styles}\n${presetStyles}\n${signatureStyles}\n${layoutStyles}\n${uxStyles}\n${familyStyles}\n${actions}</style><body class="provider-body" data-provider-theme="${theme}" data-provider-layout="capsule" data-provider-text-scale="default"><div id="dashboard">${header}</div><script>window.currentUser={id:'user',user_metadata:{minuta_profession_ids:['massage']}};window.db={rpc:async()=>({data:{catalog_version:'test',profession_ids:['massage']}})};</script><script>${catalog}</script><script>${presets}</script></body></html>`);

    const entry = page.locator('[data-open-service-creator]');
    assert.equal(await entry.count(), 1);
    assert.equal(await page.locator('#servicesCount').innerText(), '128');
    assert.equal(await page.locator('#openPriceList').isVisible(), true);
    const headerBox = width <= 760 ? '.view-title' : '.view-title-actions';
    assert.equal(await page.locator(headerBox).evaluate(element => element.clientWidth > 0 && element.scrollWidth <= element.clientWidth), true, `${width}: header overflow`);
    if (screenshotDir) await page.screenshot({ path:resolve(screenshotDir, `provider-services-${theme}-${width}.png`), fullPage:true });

    if (theme === 'warm' || (theme === 'midnight' && width === 1440)) {
      await page.addScriptTag({ content:`
        const $ = s => document.querySelector(s);
        const ownServices = [], serviceOffersController = null;
        const uiIcon = () => '', refreshSettingsQuickStart = () => {}, applyWriteAvailability = () => {};
        let writesAllowed = false;
        ${renderCatalog}
        ${setWrites}
        renderOwnServices();
      ` });
      assert.equal(await entry.count(), 2);
      for (const ready of [false, true, false, true]) {
        await page.evaluate(value => setWritesAllowed(value), ready);
        assert.deepEqual(await entry.evaluateAll(buttons => buttons.map(b => b.matches(':disabled'))), [!ready, !ready]);
        assert.equal(await page.locator('[data-open-service-creator]:visible').count(), width <= 760 ? 1 : 2);
        assert.equal(await page.locator('.catalog-wait').isVisible(), width <= 760 && !ready);
        assert.equal(await page.locator('.catalog-first').isVisible(), width <= 760 && ready);
        assert.equal(await page.locator('#openPriceList').isDisabled(), true);
        if (!ready) {
          for (const button of await page.locator('[data-open-service-creator]:visible').all()) {
            const child = button.locator(':scope > span, :scope > strong').last();
            const box = await child.boundingBox();
            assert.ok(box && box.width > 0 && box.height > 0);
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
            assert.equal(await page.locator('#servicePresetsDialog').isVisible(), false, 'disabled entry must not open from a child click');
          }
        }
      }
      if (screenshotDir) await page.screenshot({ path:resolve(screenshotDir, `catalog-ready-${width}.png`), animations:'disabled' });
    }
    const opener = width === 1440 ? entry.last() : entry.first();
    await opener.click();
    await page.locator('#servicePresetsDialog').waitFor({ state:'visible' });
    const footerVisible = () => page.locator('[data-service-presets-next]').evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === el;
    });
    assert.equal(await footerVisible(), true, `${width}: continue must be visible in the actual provider styles`);
    const picker = page.locator('.profession-picker');
    assert.equal(await picker.locator('.service-profession-chip svg').count(), 20);
    assert.equal(await picker.locator('[aria-current="step"]').innerText(), 'Профессия');
    const layout = await picker.evaluate(dialog => {
      const grid = dialog.querySelector('.service-profession-grid');
      const box = grid.getBoundingClientRect();
      const rows = [...grid.querySelectorAll('label')].map(el => el.getBoundingClientRect());
      return {
        widths:[dialog,grid,dialog.querySelector("main"),dialog.querySelector("footer")].map(el => [el.clientWidth,el.scrollWidth]),
        visible:rows.filter(r => r.top >= box.top-1 && r.bottom <= box.bottom+1).length,
        columns:rows.filter(r => r.top === rows[0].top).length,
        overflow:[dialog,grid,dialog.querySelector('main'),dialog.querySelector('footer')].some(el => el.scrollWidth > el.clientWidth+1)
      };
    });
    console.log(width,theme,layout);
    if (screenshotDir) await page.screenshot({ path:resolve(screenshotDir, `provider-services-presets-${theme}-${width}.png`), fullPage:true });
    await page.locator('.service-profession-chip').filter({ has:page.locator('[value="massage_therapist"]') }).click();
    assert.equal(layout.overflow, false);
    assert.equal(layout.columns, width <= 390 ? 1 : width === 760 ? 2 : 3);
    if (width !== 760) assert.equal(layout.visible, width <= 390 ? 10 : 20);
    if (width <= 390) {
      const search = await picker.locator('.profession-tools label').boundingBox();
      const own = await picker.locator('.profession-tools button').boundingBox();
      assert.ok(Math.abs(search.y - own.y) < 2 && search.x + search.width <= own.x);
      const chips = picker.locator('.service-profession-chip');
      assert.ok((await chips.first().boundingBox()).height >= 44);
      await chips.last().scrollIntoViewIfNeeded();
      assert.equal(await footerVisible(), true);
      await picker.locator('.service-profession-grid').evaluate(grid => { grid.scrollTop = 0; });
    }
    async function exerciseSearch(field) {
      await field.fill('мс');
      await field.press('ArrowLeft');
      await page.keyboard.insertText('а');
      assert.equal(await field.inputValue(), 'мас');
      assert.deepEqual(await field.evaluate(el => [el === document.activeElement, el.selectionStart, el.selectionEnd]), [true, 2, 2]);
      await field.press('End');
      for (const letter of 'саж') await page.keyboard.insertText(letter);
      assert.equal(await field.inputValue(), 'массаж');
      await field.fill('');
      assert.deepEqual(await field.evaluate(el => [el === document.activeElement, el.selectionStart]), [true, 0]);
      assert.deepEqual(errors, []);
    }
    const query = picker.getByRole('searchbox');
    await exerciseSearch(query);
    await query.fill('резина');
    assert.equal(await picker.locator('[data-profession-count]').innerText(), 'Выбрано: 1');
    assert.equal(await picker.locator('.profession-results span').innerText(), '1 из 20');
    await query.fill('');
    await page.locator('[data-service-presets-next]').click();
    assert.equal(await page.locator('#servicePresetsTitle').innerText(), 'Типичные услуги');
    const serviceSearch = page.locator('[data-service-presets-search]');
    await exerciseSearch(serviceSearch);
    await serviceSearch.fill('массаж');
    assert.ok(await page.locator('[data-service-preset]').count() > 0);
    await serviceSearch.fill('');
    await page.locator('[data-service-presets-back]').click();
    assert.equal(await picker.locator('[value="massage_therapist"]').isChecked(), true);
    assert.equal(await query.inputValue(), '');
    await page.locator('[data-service-presets-next]').click();
    await page.locator('[data-service-presets-more]').click();
    assert.equal(await footerVisible(), true, `${width}: expanded list must keep the action visible`);
    await page.locator('[data-close-service-presets]').click();
    await page.locator('#servicePresetsDialog').waitFor({ state:'hidden' });
    assert.equal(await opener.isVisible(), true);
    await page.close();
    assert.deepEqual(errors, []);
  }
} finally {
  await browser.close();
}

console.log('provider services single-entry browser test passed');
