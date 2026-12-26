import assert from 'node:assert/strict';
import { createFixture, launch } from './commerce-recovery-fixture.mjs';

const browser = await launch();
try {
  const { page, errors, rejected } = await createFixture(browser, { width: 390 });
  await page.evaluate(async () => {
    const { attachCommerceCatalog } = await import('./commerce-catalog.js');
    const panel = document.querySelector('#commercePanel');
    panel.replaceChildren();
    const { organization: orgId, owner: actorId } = window.auditIds;
    const state = { orgId, actorId, sessionKey: 'test', revision: 1, role: 'owner',
      canManage: true, canWrite: true, capabilities: { writes_enabled: true, atomic_cart: true },
      items: [], warehouses: [], options: {} };
    attachCommerceCatalog(panel, { state, onPreviewImport: ({ rows }) =>
      new Promise(resolve => { window.finishPreview = () => resolve({ rows, errors: [], preview_hash: 'synthetic' }); }) });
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
  assert.deepEqual(errors, []);
  assert.deepEqual(rejected, []);
  console.log('PASS: latest file and preview, no writes or external requests');
} finally {
  await browser.close();
}
