import assert from 'node:assert/strict';
import { createFixture, launch } from './commerce-recovery-fixture.mjs';

const browser = await launch();
try {
  const { page, errors, rejected } = await createFixture(browser, { width:390, boot:false });
  page.setDefaultTimeout(5000);
  await page.evaluate(async () => {
    const { createCatalogAdapter } = await import('./commerce-catalog-adapter.js');
    const $ = selector => document.querySelector(selector);
    const { organization, owner, warehouse } = auditIds;
    $('#commerceWorkspace').hidden = false;
    $('#commerceSaleCreator').open = true;
    $('#commerceItemKind').value = 'inventory_item';
    const test = window.readTest = { mode:'ok', category:'Уход', catalogs:0, histories:0, unexpected:[], legacy:0 };
    const db = { async rpc(name) {
      if (name === 'get_minuta_sales_catalog_candidate') {
        test.catalogs++;
        if (test.mode === 'legacy') return { error:{code:'PGRST202'} };
        if (test.mode === 'catalog') return { error:{code:'FETCH_FAILED'} };
        return { data:{ organization_id:organization, items:[{
          ...auditData.inventory_items[0], category:test.category, active:true, purpose:'both',
          sale_unit:'ml', stock_per_sale_unit:1, sale_price_minor:100, catalog_ready:true
        }], warehouses:[{id:warehouse,active:true}],
          balances:[], bundles:[], capabilities:{atomic_cart:true,writes_enabled:true} } };
      }
      if (name === 'get_minuta_sales_history_candidate') {
        test.histories++;
        if (test.mode === 'history') throw new Error('test history failure');
        if (test.mode === 'hold') await new Promise(resolve => { test.release = resolve; });
        return { data:{ organization_id:organization, grouped:true, filter_client:false, grouped_count:0,
          gross_minor:0, refunded_minor:0, net_minor:0, purchases:[] } };
      }
      test.unexpected.push(name);
      throw new Error(name);
    } };
    test.adapter = createCatalogAdapter({
      $, db, getCurrentUser:() => ({id:owner}), getSessionGeneration:() => 1,
      sessionIsCurrent:() => true, requireWrites:() => false, notify:() => {},
      getContext:() => ({organization:auditOrganization, state:auditData}),
      renderLegacySales() { test.legacy++; $('#commerceSalesCount').textContent = '2'; }
    });
    await test.adapter.sync();
  });
  const count = page.locator('#commerceSalesCount');
  const retryHistory = page.getByRole('button', {name:'Обновить историю', exact:true});
  const retryCatalog = page.getByRole('button', {name:'Обновить каталог', exact:true});
  assert.equal(await count.textContent(), '0');
  const category = page.locator('.cc-tools select').first();
  await category.selectOption('Уход');
  await page.evaluate(async () => { readTest.category = 'Масла'; await readTest.adapter.sync(); });
  assert.equal(await category.inputValue(), 'Уход');
  assert.equal(await page.locator('.cc-product').count(), 0);
  await category.selectOption('');
  assert.equal(await category.locator('option[value="Уход"]').count(), 0);
  assert.equal(await page.locator('.cc-product').count(), 1);
  await page.evaluate(async () => { readTest.mode = 'catalog'; await readTest.adapter.sync(); });
  assert.equal(await count.textContent(), '—');
  await page.evaluate(() => { readTest.mode = 'history'; });
  await retryCatalog.click();
  await retryHistory.waitFor();
  assert.equal(await retryCatalog.count(), 0);
  await page.evaluate(() => { readTest.mode = 'hold'; });
  await retryHistory.click();
  await page.waitForFunction(() => !!readTest.release);
  assert.equal(await retryHistory.count(), 0);
  assert.deepEqual(await page.evaluate(() => [readTest.catalogs, readTest.histories]), [4, 4]);
  await page.evaluate(async () => { readTest.mode = 'legacy'; await readTest.adapter.sync(); readTest.release(); });
  await page.waitForFunction(() => readTest.legacy === 1);
  assert.equal(await count.textContent(), '2');
  assert.deepEqual(await page.evaluate(() => readTest.unexpected), []);
  assert.deepEqual(errors, []);
  assert.deepEqual(rejected, []);
  console.log('PASS category refresh, warm retry, single history request, legacy fallback and late response');
} finally {
  await browser.close();
}
