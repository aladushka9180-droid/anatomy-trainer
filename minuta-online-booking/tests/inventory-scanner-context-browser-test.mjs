import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Actual inventory markup/controller/scanner; synthetic read-only workspace.
// Neither a stock movement nor a real camera/network request is allowed.
const html = readFileSync(new URL('../provider.html', import.meta.url), 'utf8');
const inventory = readFileSync(new URL('../inventory-management.js', import.meta.url), 'utf8');
const scanner = readFileSync(new URL('../code-scanner.js', import.meta.url), 'utf8');
const { chromium } = await import(process.env.MINUTA_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await chromium.launch({ headless:true });
const fields = ['inventoryMovementKind', 'inventoryMovementQuantity', 'inventoryCountedQuantity',
  'inventoryMovementReason', 'inventoryMovementWarehouse', 'inventoryTransferDestination', 'inventoryMovementItem'];
let cases = 0;
try {
  for (const width of [390, 760, 1440]) {
    const context = await browser.newContext({ viewport:{ width, height:900 }, serviceWorkers:'block' });
    const page = await context.newPage(), errors = [], traffic = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      if (route.request().url() === 'https://inventory-scanner.test/') return route.fulfill({ contentType:'text/html', body:'<!doctype html><html lang="ru"><body></body></html>' });
      if (route.request().url() === 'https://inventory-scanner.test/ui-icons.svg') return route.fulfill({ contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg"/>' });
      traffic.push(route.request().url()); return route.abort();
    });
    await page.goto('https://inventory-scanner.test/');
    await page.evaluate(markup => {
      const doc = new DOMParser().parseFromString(markup, 'text/html');
      for (const id of ['inventoryPanel', 'codeScannerDialog']) {
        const element = doc.getElementById(id);
        if (!element) throw Error(`Missing actual ${id}`);
        document.body.append(document.importNode(element, true));
      }
      document.getElementById('inventoryPanel').hidden = false;
      document.querySelectorAll('[data-inventory-pane]').forEach(node => { node.hidden = node.dataset.inventoryPane !== 'operations'; });
      window.camera = { requested:0, stopped:0, code:null };
      Object.defineProperty(navigator, 'mediaDevices', { configurable:true, value:{ getUserMedia:async () => {
        camera.requested += 1;
        return { getTracks:() => [{ stop:() => { camera.stopped += 1; } }] };
      } } });
      window.BarcodeDetector = class {
        static async getSupportedFormats() { return ['qr_code', 'code_128']; }
        async detect() { const code = camera.code; camera.code = null; return code ? [{ rawValue:code }] : []; }
      };
      const video = document.getElementById('codeScannerVideo');
      Object.defineProperty(video, 'readyState', { configurable:true, value:2 });
      Object.defineProperty(video, 'srcObject', { configurable:true, writable:true, value:null });
      video.play = async () => {};
    }, html);
    await page.addStyleTag({ content:'[hidden]{display:none!important} body{font:16px sans-serif} label{display:block;margin:8px} dialog{max-width:90vw} video{width:160px;height:80px}' });
    await page.addScriptTag({ content:inventory });
    await page.addScriptTag({ content:scanner });
    await page.evaluate(async () => {
      const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      const payload = {
        organization_id:id(1), current_role:'owner', enabled:true, auto_deduct_completed_visits:false,
        transfer_version:130, transfers_enabled:true, transfers_initialized_at:'2026-12-01T00:00:00Z', transfers_suspended_at:null,
        locations:[{ id:id(2), name:'Учебный филиал', active:true }], services:[], usage:[], audit:[], movements:[], transfer_documents:[],
        items:[{ id:id(3), name:'Материал A', sku:'SCAN-A', unit:'piece', active:true, low_stock_threshold:0 },
          { id:id(4), name:'Материал B', sku:'SCAN-B', unit:'piece', active:true, low_stock_threshold:0 }],
        warehouses:[{ id:id(5), location_id:id(2), name:'Первый склад', active:true }, { id:id(6), location_id:id(2), name:'Второй склад', active:true }],
        balances:[{ warehouse_id:id(5), inventory_item_id:id(3), quantity:1000 }, { warehouse_id:id(5), inventory_item_id:id(4), quantity:1000 }]
      };
      window.rpcCalls = [];
      const controller = MinutaInventory.createController({
        db:{ rpc:async (name, args) => {
          rpcCalls.push({ name, args });
          if (name !== 'get_minuta_inventory_workspace_v130') throw Error(`Unexpected write/RPC: ${name}`);
          return { data:payload, error:null };
        } },
        escapeHtml:value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]),
        notify:message => { throw Error(`Unexpected notification: ${message}`); },
        requireWrites:() => { throw Error('Scanner must never submit a movement'); },
        getCurrentUser:() => ({ id:id(7) }), getSessionGeneration:() => 1, sessionIsCurrent:() => true, applyWriteAvailability:() => {}
      });
      controller.bind(); await controller.setOrganization({ id:id(1), current_role:'owner' });
    });
    const state = () => page.evaluate(ids => Object.fromEntries(ids.map(id => [id, document.getElementById(id).value])), fields);
    const prepare = async kind => {
      await page.locator('#inventoryMovementKind').selectOption(kind);
      await page.locator('#inventoryMovementItem').selectOption('10000000-0000-4000-8000-000000000004');
      // Prepare both visible and hidden draft values to detect silent resets.
      await page.evaluate(() => {
        document.getElementById('inventoryMovementQuantity').value = '7';
        document.getElementById('inventoryCountedQuantity').value = '990';
      });
      await page.locator('#inventoryMovementReason').fill('Учебная проверка');
      return state();
    };
    const open = async () => {
      const count = await page.evaluate(() => camera.requested);
      await page.locator('#inventoryMovementScan').click();
      await page.waitForFunction(count => camera.requested > count, count);
    };
    for (const kind of ['inventory', 'receipt', 'transfer', 'write_off']) {
      for (const mode of ['manual', 'camera', 'cancel', 'unknown']) {
        const before = await prepare(kind);
        await open();
        if (mode === 'camera') {
          await page.evaluate(() => { camera.code = 'SCAN-A'; });
          await page.waitForFunction(() => !document.getElementById('codeScannerDialog').open);
        } else if (mode === 'cancel') {
          await page.locator('#codeScannerDialog [data-close-code-scanner]').first().click();
        } else {
          await page.locator('#codeScannerManual').fill(mode === 'unknown' ? 'UNKNOWN' : 'SCAN-A');
          await page.locator('#codeScannerManualForm button[type=submit]').click();
          if (mode === 'unknown') {
            assert.match(await page.locator('#codeScannerStatus').textContent(), /такой позиции.*нет/);
            await page.locator('#codeScannerDialog [data-close-code-scanner]').first().click();
          }
        }
        const expected = { ...before, ...(mode === 'manual' || mode === 'camera' ? { inventoryMovementItem:'10000000-0000-4000-8000-000000000003' } : {}) };
        assert.deepEqual(await state(), expected, `${width}px ${kind} ${mode}: scanner must only select the item`);
        assert.equal(await page.locator('#inventoryCountedQuantity').isVisible(), kind === 'inventory');
        assert.equal(await page.locator('#inventoryTransferDestination').isVisible(), kind === 'transfer');
        assert.equal(await page.evaluate(() => camera.requested - camera.stopped), 0, 'camera track must be released');
        cases += 1;
      }
    }
    assert.deepEqual(await page.evaluate(() => rpcCalls.map(call => call.name)), ['get_minuta_inventory_workspace_v130']);
    assert.deepEqual(errors, []); assert.deepEqual(traffic, []);
    await context.close();
  }
  console.log(`Inventory scanner: ${cases} mode/input/cancel checks PASS; no stock writes.`);
} finally {
  await browser.close();
}
