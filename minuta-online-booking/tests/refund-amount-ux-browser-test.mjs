import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Native HTML/controller validation only. No real payment, API, or provider E2E.
const modulePath = process.env.MINUTA_PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const html = readFileSync(new URL('../provider.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../payment-management.js', import.meta.url), 'utf8');
const browser = await chromium.launch({ headless:true,
  ...(process.env.BROWSER_CHANNEL ? { channel:process.env.BROWSER_CHANNEL } : {}) });
const fixtureUrl = 'https://refund-amount.test/';
const pageErrors = [], unexpectedRequests = [];
async function fixture(captured = 1000, refunded = 0, existingPage = null) {
  const page = existingPage || await browser.newPage({ serviceWorkers:'block', viewport:{ width:390, height:844 } });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => pageErrors.push(error.message));
  if (!existingPage) page.on('dialog', dialog => dialog.accept());
  await page.route('**/*', route => {
    if (route.request().url() !== fixtureUrl) {
      unexpectedRequests.push(route.request().url());
      return route.abort();
    }
    return route.fulfill({ contentType:'text/html', body:'<!doctype html><html lang="ru"><meta charset="utf-8"><title>Isolated refund test</title><body></body></html>' });
  });
  await page.goto(fixtureUrl);
  await page.evaluate(html => {
    const panel = new DOMParser().parseFromString(html, 'text/html').getElementById('paymentProviderPanel');
    if (!panel) throw new Error('Missing real payment panel');
    document.body.append(document.importNode(panel, true));
  }, html);
  await page.addStyleTag({ content:'label{display:block;margin:6px}input,button,select{font:16px sans-serif}svg{width:20px;height:20px}' });
  await page.addScriptTag({ content:source });
  await page.evaluate(async ({ captured, refunded }) => {
    const state = window.testState = { calls:[], notices:[], loads:0, checks:[], order:[], checkRow:null, loseResponse:false };
    const payload = { organization_id:'org-a', current_role:'owner', settings:{ enabled:true, environment:'test' },
      recent_attempts:[{ environment:'test', id:'attempt-a', amount_minor:captured, captured_amount_minor:captured,
        refunded_amount_minor:refunded, status:'succeeded', created_at:'2026-09-01T12:00:00Z' }] };
    state.payload = payload;
    const db = {
      from(name) {
        if(name!=='payment_provider_refunds')throw Error('Unexpected table');
        const filters=[];const query={select:()=>query,eq:(key,value)=>{filters.push([key,value]);return query;},in:()=>query,limit:()=>query,
          maybeSingle:async()=>{state.checks.push(filters);state.order.push('check');return {data:state.checkRow,error:null};}};return query;
      },
      rpc:async name => {
        if (name !== 'get_minuta_payment_workspace') throw new Error('Unexpected RPC: ' + name);
        state.loads += 1;
        for (const attempt of payload.recent_attempts) Object.assign(attempt, {
          reserved_refund_amount_minor:0, refundable_amount_minor:attempt.captured_amount_minor-attempt.refunded_amount_minor, refund_in_progress:false
        });
        return { data:structuredClone(payload), error:null };
      },
      functions:{ invoke:async (name, args) => {
        state.order.push('invoke');
        state.calls.push({ name, body:structuredClone(args.body) });
        if(state.loseResponse)return {data:null,error:{message:'lost response'}};
        return { data:{ ok:true, status:'pending', refund_id:'refund-fixture', amount_minor:args.body.amount_minor }, error:null };
      } }
    };
    window.controller = window.MinutaPayments.createController({ db, $:s => document.querySelector(s),
      escapeHtml:v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])),
      notify:v => state.notices.push(v), requireWrites:() => true });
    controller.bind();
    await controller.setOrganization({ id:'org-a', current_role:'owner' });
  }, { captured, refunded });
  await page.locator('#paymentRefundReason').fill('Возврат по просьбе клиента');
  return page;
}
async function submit(page, amount) {
  await page.locator('#paymentRefundAmount').fill(amount);
  await page.locator('#paymentRefundForm button[type=submit]').click();
}
async function run(title, body, ...args) {
  const page = await fixture(...args);
  try { await body(page); console.log(`PASS: ${title}`); }
  finally { await page.close(); }
}
try {
  await run('native 9.50 of 10.00 shows exact alternatives and sends no refund', async page => {
    await submit(page, '9.50');
    assert.match(await page.evaluate(() => testState.notices.at(-1)), /9,00.*10,00/);
    assert.equal(await page.locator('#paymentRefundAmount').inputValue(), '9.50');
    assert.equal(await page.locator('#paymentRefundReason').inputValue(), 'Возврат по просьбе клиента');
    assert.deepEqual(await page.evaluate(() => ({ calls:testState.calls.length, loads:testState.loads })), { calls:0, loads:1 });
  });
  await run('corrected native amount submits exact cents once, only after explicit click', async page => {
    await submit(page, '9.50');
    await page.locator('#paymentRefundAmount').fill('9.00');
    assert.equal(await page.evaluate(() => testState.calls.length), 0);
    await page.locator('#paymentRefundForm button[type=submit]').click();
    await page.waitForFunction(() => testState.notices.includes('Возврат принят в обработку'));
    const calls = await page.evaluate(() => testState.calls);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, 'yookassa-refund');
    assert.equal(calls[0].body.amount_minor, 900);
    assert.equal(calls[0].body.attempt_id, 'attempt-a');
    assert.equal(calls[0].body.organization_id, 'org-a');
    assert.ok(calls[0].body.request_id);
    assert.equal(await page.evaluate(() => testState.notices.includes('Возврат выполнен')), false);
  });
  await run('native min/step/max validation blocks invalid amounts without rounding', async page => {
    for (const amount of ['0.99', '1.005', '10.01']) {
      await submit(page, amount);
      assert.equal(await page.locator('#paymentRefundAmount').evaluate(input => input.checkValidity()), false);
      assert.equal(await page.evaluate(() => testState.calls.length), 0);
      assert.equal(await page.locator('#paymentRefundAmount').inputValue(), amount);
    }
  });
  await run('remaining 1.50 explains full remainder; 1.50 submits exactly 150 cents', async page => {
    await submit(page, '1.00');
    assert.match(await page.evaluate(() => testState.notices.at(-1)), /весь остаток.*1,50/);
    assert.equal(await page.evaluate(() => testState.calls.length), 0);
    await submit(page, '1.50');
    await page.waitForFunction(() => testState.calls.length === 1);
    assert.equal(await page.evaluate(() => testState.calls[0].body.amount_minor), 150);
  }, 1000, 850);
  await run('native reload preserves selected payment and its entered draft', async page => {
    await page.evaluate(async () => {
      testState.payload.recent_attempts.push({ ...testState.payload.recent_attempts[0], id:'attempt-b', amount_minor:2000, captured_amount_minor:2000 });
      await controller.load();
    });
    await page.locator('#paymentRefundAttempt').selectOption('attempt-b');
    await page.locator('#paymentRefundAmount').fill('9.00');
    await page.evaluate(() => controller.load());
    assert.equal(await page.locator('#paymentRefundAttempt').inputValue(), 'attempt-b');
    assert.equal(await page.locator('#paymentRefundAmount').inputValue(), '9.00');
    assert.equal(await page.locator('#paymentRefundAmount').getAttribute('max'), '20.00');
    assert.equal(await page.locator('#paymentRefundReason').inputValue(), 'Возврат по просьбе клиента');
    assert.equal(await page.evaluate(() => testState.calls.length), 0);
  });
  await run('removed payment stays unselected across reloads until explicit selection', async page => {
    await page.evaluate(async () => {
      testState.payload.recent_attempts.push({ ...testState.payload.recent_attempts[0], id:'attempt-b', amount_minor:2000, captured_amount_minor:2000 });
      await controller.load();
    });
    await page.locator('#paymentRefundAttempt').selectOption('attempt-b');
    await page.locator('#paymentRefundAmount').fill('9.00');
    await page.evaluate(async () => {
      testState.payload.recent_attempts = testState.payload.recent_attempts.filter(row => row.id !== 'attempt-b');
      await controller.load();
    });
    for (let i = 0; i < 2; i += 1) {
      assert.equal(await page.locator('#paymentRefundAttempt').inputValue(), '');
      assert.equal(await page.locator('#paymentRefundAmount').inputValue(), '9.00');
      await page.locator('#paymentRefundForm button[type=submit]').click();
      assert.equal(await page.evaluate(() => testState.calls.length), 0);
      await page.evaluate(() => controller.load());
    }
    await page.locator('#paymentRefundAttempt').selectOption('attempt-a');
    await page.locator('#paymentRefundForm button[type=submit]').click();
    await page.waitForFunction(() => testState.calls.length === 1);
    assert.equal(await page.evaluate(() => testState.calls[0].body.attempt_id), 'attempt-a');
    assert.equal(await page.evaluate(() => testState.calls[0].body.amount_minor), 900);
  });
  await run('lost success is checked exactly, then only explicit New refund starts another operation', async page => {
    await page.evaluate(()=>{testState.loseResponse=true;});
    await submit(page,'1.00');
    await page.waitForFunction(()=>testState.notices.some(text=>text.includes('не подтверждён')));
    const original=await page.evaluate(()=>testState.calls[0].body);
    await page.evaluate(async original=>{
      testState.checkRow={...original,id:'refund-exact',status:'succeeded'};
      testState.payload.recent_attempts[0].refunded_amount_minor=100;
      await controller.load();
    },original);
    await page.locator('#paymentRefundReason').fill('');
    await page.locator('#paymentRefundForm button[type=submit]').click();
    await page.waitForFunction(()=>testState.notices.includes('Возврат выполнен'));
    assert.equal(await page.evaluate(()=>testState.calls.length),1);
    assert.deepEqual(await page.evaluate(()=>testState.checks[0]),[['organization_id','org-a'],['request_id',original.request_id]]);
    await page.locator('#paymentRefundNew').click();
    await page.locator('#paymentRefundReason').fill('Второй отдельный возврат');
    await submit(page,'1.00');
    await page.waitForFunction(()=>testState.calls.length===2);
    assert.notEqual(await page.evaluate(()=>testState.calls[1].body.request_id),original.request_id);
  });
  await run('real reload retains the same refund identity and performs journal lookup before retry', async page => {
    await page.evaluate(()=>{testState.loseResponse=true;});await submit(page,'1.00');
    await page.waitForFunction(()=>testState.notices.some(text=>text.includes('не подтверждён')));
    const original=await page.evaluate(()=>testState.calls[0].body);
    await fixture(1000,0,page);
    assert.equal(await page.locator('#paymentRefundAmount').inputValue(),'1.00');
    await page.locator('#paymentRefundForm button[type=submit]').click();
    await page.waitForFunction(()=>testState.calls.length===1);
    assert.equal(await page.evaluate(()=>testState.calls[0].body.request_id),original.request_id);
    assert.deepEqual(await page.evaluate(()=>testState.order),['check','check','invoke']);
  });
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(unexpectedRequests, []);
  console.log('Refund amount native DOM: 8/8 PASS; mocked Edge only, real payments 0');
} finally {
  await browser.close();
}
