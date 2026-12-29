import assert from 'node:assert/strict';
import { createFixture, launch } from './commerce-recovery-fixture.mjs';

const browser = await launch();
try {
  const { page, errors, rejected } = await createFixture(browser, { boot: false });
  const result = await page.evaluate(async () => {
    const { createCatalogAdapter } = await import('./commerce-catalog-adapter.js');
    const $ = selector => document.querySelector(selector);
    const org = auditIds.organization;
    const purchases = Array.from({ length: 2 }, () => ({
      id: crypto.randomUUID(), organization_id: org, occurred_at: '2026-12-10T10:00:00Z',
      total_minor: 200, refunded_minor: 0,
      lines: [1, 2].map(n => ({
        sale_id: crypto.randomUUID(), item_name: 'Товар ' + n, sale_quantity: 1,
        sale_unit: 'piece', total_minor: 100, refunded_minor: 0, refunded_quantity: 0
      }))
    }));
    let fail = true;
    let empty = false;
    const db = { async rpc(name, args) {
      if (name === 'get_minuta_sales_catalog_candidate') return { data: {
        organization_id: org, capabilities: { atomic_cart: true },
        items: [], warehouses: [], balances: [], bundles: []
      } };
      if (name !== 'get_minuta_sales_history_candidate') throw Error(name);
      const more = Boolean(args.p_before_id);
      if (more && fail) {
        fail = false;
        return { error: { message: 'Temporary error' } };
      }
      return { data: {
        organization_id: org, grouped: true, filter_client: false, grouped_count: empty ? 0 : 2,
        gross_minor: empty ? 0 : 400, refunded_minor: 0, net_minor: empty ? 0 : 400,
        purchases: empty ? [] : [purchases[more ? 1 : 0]],
        next_cursor: more || empty ? null : { before: purchases[0].occurred_at, before_id: purchases[0].id }
      } };
    } };
    const adapter = createCatalogAdapter({
      db, $, notify() {}, getCurrentUser: () => ({ id: auditIds.owner }),
      getSessionGeneration: () => 1, sessionIsCurrent: () => true, requireWrites: () => false,
      getContext: () => ({ organization: auditOrganization, state: auditData })
    });
    await adapter.sync();
    const list = $('#commerceSalesList');
    const details = list.querySelector('details');
    details.open = true;
    const more = list.lastElementChild;
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));
    more.click();
    await tick();
    const retryEnabled = !more.disabled && more.textContent === 'Повторить загрузку';
    more.click();
    await tick();
    const ids = [...list.querySelectorAll('[data-commerce-refund]')].map(b => b.dataset.commerceRefund);
    const expected = purchases.flatMap(p => p.lines.map(l => l.sale_id));
    const preserved = details.isConnected && details.open && list.firstElementChild.contains(details);
    const finished = !more.isConnected && list.children.length === 2;
    empty = true;
    await adapter.sync();
    const cleared = !details.isConnected && list.textContent === 'Продаж пока нет.';
    adapter.destroy();
    return { retryEnabled, preserved, finished, cleared, ids, expected };
  });
  assert.deepEqual(result.ids, result.expected);
  for (const key of ['retryEnabled', 'preserved', 'finished', 'cleared']) assert.equal(result[key], true, key);
  assert.deepEqual(errors, []);
  assert.deepEqual(rejected, []);
  console.log('PASS grouped history preserves expanded rows on retry, retains refund IDs and clears on refresh');
} finally {
  await browser.close();
}
