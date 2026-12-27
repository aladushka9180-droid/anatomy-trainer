import assert from 'node:assert/strict';
import { createFixture, launch } from './commerce-recovery-fixture.mjs';

const browser = await launch();
try {
  const { page, errors, rejected } = await createFixture(browser, { width: 390 });
  await page.addStyleTag({ url: new URL('commerce-catalog.css', page.url()).href });
  await page.evaluate(async () => {
    const { attachCommerceCatalog } = await import('./commerce-catalog.js');
    const panel = document.querySelector('#commercePanel');
    panel.replaceChildren();
    const { organization: orgId, owner: actorId } = window.auditIds;
    const state = { orgId, actorId, sessionKey: 'test', revision: 1, role: 'owner',
      canManage: true, canWrite: true, capabilities: { writes_enabled: true, atomic_cart: true },
      items: [], warehouses: [], options: {} };
    const catalog = attachCommerceCatalog(panel, { state, onPreviewImport: ({ rows }) =>
      new Promise(resolve => {
        window.checkedRows = rows;
        window.finishPreview = () => resolve({ rows, errors: [], preview_hash: 'synthetic' });
      }) });
    window.refreshImport = (canWrite = true, version = 0) => {
      if (version) state.items = [{ id: 'current', name: 'Повтор', sku: 'S1', unit: 'piece',
        sale_unit: 'piece', stock_per_sale_unit: 1, metadata_version: version }];
      catalog.update({ ...state, revision: ++state.revision, canWrite });
    };
    window.selectImport = async (name, delayed = false) => {
      const input = panel.querySelector('dialog input[type=file]');
      const files = new DataTransfer();
      files.items.add(new File(['Название;Артикул;Цена\n' + name + ';S1;10'], 'sales.csv'));
      input.files = files.files;
      if (delayed) {
        const bytes = await input.files[0].arrayBuffer();
        Object.defineProperty(input.files[0], 'arrayBuffer', { value: () =>
          new Promise(resolve => { window.finishRead = () => resolve(bytes); }) });
      }
      input.dispatchEvent(new Event('change'));
    };
  });
  const panel = page.locator('.commerce-catalog');
  await panel.getByRole('button', { name: 'Импорт', exact: true }).click();
  const row = panel.locator('.cc-import-row');
  await page.evaluate(async () => {
    await window.selectImport('Первый', true);
    await window.selectImport('Второй');
  });
  await row.filter({ hasText: 'Второй' }).waitFor();
  await page.evaluate(async () => {
    window.finishRead();
    await new Promise(requestAnimationFrame);
  });
  assert.match(await row.textContent(), /Второй/);
  const check = panel.getByRole('button', { name: 'Проверить импорт' });
  await check.click();
  await page.evaluate(() => window.selectImport('Третий'));
  await row.filter({ hasText: 'Третий' }).waitFor();
  await page.evaluate(async () => {
    window.finishPreview();
    await new Promise(requestAnimationFrame);
  });
  assert.equal(await panel.getByText('Проверка сервера пройдена.').count(), 0);
  await check.click();
  await page.evaluate(() => window.finishPreview());
  await panel.getByText('Проверка сервера пройдена.').waitFor();
  assert.match(await row.textContent(), /Третий/);
  const approved = panel.getByText('Проверка сервера пройдена.');
  const confirm = panel.locator('.cc-import input[type=checkbox]');
  const save = panel.getByRole('button', { name: 'Сохранить импорт' });
  const file = panel.locator('dialog input[type=file]');
  const snapshot = async name => {
    if (process.env.CATALOG_IMPORT_SCREENSHOTS) {
      await panel.locator('dialog').screenshot({ path: process.env.CATALOG_IMPORT_SCREENSHOTS + '/' + name + '.png' });
    }
  };
  await confirm.check();
  assert.equal(await save.isEnabled(), true);
  await page.evaluate(() => window.refreshImport());
  const approvalCleared = await approved.count() === 0 && await save.count() === 0;
  await snapshot('approved');

  await check.click();
  await page.evaluate(() => {
    window.refreshImport();
    window.finishPreview();
  });
  const checkReady = await check.isEnabled() && await approved.count() === 0;
  await snapshot('pending');
  await page.evaluate(async () => {
    await window.selectImport('Повтор', true);
    window.refreshImport();
    window.finishRead();
  });
  const canReselect = await file.inputValue() === '' && await panel.getByText('Читаем файл…').count() === 0;
  await snapshot('reading');
  console.log({ approvalCleared, checkReady, canReselect });
  assert.deepEqual({ approvalCleared, checkReady, canReselect },
    { approvalCleared: true, checkReady: true, canReselect: true });
  await page.evaluate(() => window.selectImport('Повтор'));
  await row.filter({ hasText: 'Повтор' }).waitFor();
  await check.click();
  await page.evaluate(() => window.finishPreview());
  await approved.waitFor();
  await confirm.check();
  await page.evaluate(() => window.refreshImport(false));
  assert.equal(await save.count(), 0);
  assert.equal(await check.isDisabled(), true);
  await page.evaluate(() => window.refreshImport(true, 7));
  assert.match(await row.textContent(), /Обновление/);
  assert.equal(await approved.count(), 0);
  await check.click();
  await page.evaluate(() => window.finishPreview());
  await approved.waitFor();
  assert.equal(await save.isDisabled(), true);
  assert.equal(await page.evaluate(() => window.checkedRows[0].metadata_version), 7);
  await confirm.check();
  assert.equal(await save.isEnabled(), true);
  await snapshot('retried');
  await page.evaluate(() => window.refreshImport(true, 8));
  assert.equal(await save.count(), 0);
  await check.click();
  await page.evaluate(() => {
    window.oldPreview = window.finishPreview;
    window.refreshImport(true, 9);
  });
  await check.click();
  await page.evaluate(() => window.oldPreview());
  assert.equal(await approved.count(), 0);
  assert.equal(await check.isDisabled(), true);
  await page.evaluate(() => window.finishPreview());
  await approved.waitFor();
  assert.equal(await page.evaluate(() => window.checkedRows[0].metadata_version), 9);
  assert.equal(await save.isDisabled(), true);
  assert.deepEqual(errors, []);
  assert.deepEqual(rejected, []);
  console.log('PASS: latest file, revision, retry and preview, no writes or external requests');
} finally {
  await browser.close();
}
