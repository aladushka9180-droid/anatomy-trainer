import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, '.tmp-provider-sandbox-v144');
mkdirSync(output, { recursive:true });
const html = readFileSync(resolve(root, 'provider.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace('</head>', '<link rel="stylesheet" href="payment-soft-ui.css"></head>');
const source = readFileSync(resolve(root, 'payment-management.js'), 'utf8');
const playwright = await import(process.env.MINUTA_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const chromium = playwright.chromium || playwright.default?.chromium;
const browser = await chromium.launch({ headless:true, ...(process.env.BROWSER_CHANNEL ? { channel:process.env.BROWSER_CHANNEL } : {}) });
const errors = [];
const unexpected = [];
const mime = { '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.woff2':'font/woff2' };
const organizationId = '11111111-1111-4111-8111-111111111111';
const bookingId = '22222222-2222-4222-8222-222222222222';
const contrast = (foreground, background) => {
  const luminance = color => {
    const channels = color.match(/[\d.]+/g)?.slice(0, 3).map(Number) || [];
    assert.equal(channels.length, 3, `Cannot measure color ${color}`);
    const linear = channels.map(value => {
      const channel = color.startsWith('color(srgb ') ? value : value / 255;
      return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
  };
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
};

try {
  for (const width of [390, 760, 1440]) {
    const page = await browser.newPage({ bypassCSP:true, serviceWorkers:'block', viewport:{ width, height:900 } });
    page.on('pageerror', error => errors.push(`${width}: ${error.message}`));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://provider-sandbox.test' || route.request().method() !== 'GET') {
        unexpected.push(`${route.request().method()} ${url.href}`);
        return route.abort();
      }
      if (url.pathname.endsWith('/provider.html')) return route.fulfill({ contentType:'text/html', body:html });
      const relative = decodeURIComponent(url.pathname.replace('/minuta-online-booking/', ''));
      if (relative.includes('..')) return route.abort();
      try {
        return route.fulfill({ contentType:mime[extname(relative)] || 'application/octet-stream', body:readFileSync(resolve(root, relative)) });
      } catch { return route.abort(); }
    });
    await page.goto('https://provider-sandbox.test/minuta-online-booking/provider.html', { waitUntil:'networkidle' });
    await page.evaluate(() => {
      localStorage.clear();
      document.documentElement.classList.remove('provider-booting');
      document.documentElement.classList.add('top-level');
      document.querySelector('#providerBoot')?.remove();
      document.body.dataset.providerTheme = 'midnight';
      document.body.dataset.providerLayout = 'bento';
      document.querySelector('#authCard').hidden = true;
      document.querySelector('#dashboard').hidden = false;
      document.querySelectorAll('[data-provider-panel]').forEach(panel => {
        panel.hidden = panel.dataset.providerPanel !== 'organization';
        panel.classList.toggle('active', !panel.hidden);
      });
      document.querySelector('#organizationWorkspace').hidden = false;
      document.querySelector('#organizationLoading').hidden = true;
      document.querySelector('#organizationSectionSelect').value = 'paymentProviderPanel';
      document.querySelectorAll('#organizationSectionNav button').forEach(button => {
        button.classList.toggle('active', button.dataset.sectionTarget === 'paymentProviderPanel');
      });
      document.querySelectorAll('[data-provider-panel="organization"] .organization-section').forEach(panel => {
        panel.hidden = panel.id !== 'paymentProviderPanel';
      });
      document.querySelector('#paymentSandboxDisclosure').open = true;
    });
    await page.addScriptTag({ content:source });
    await page.addScriptTag({ content:readFileSync(resolve(root, 'payment-review.js'), 'utf8') });
    await page.evaluate(async ({ organizationId, bookingId }) => {
      window.sandboxCalls = [];
      window.sandboxNotices = [];
      window.sandboxLedger = null;
      const paymentWorkspace = {
        organization_id:organizationId,
        current_role:'owner',
        settings:{ enabled:false, environment:'test', fiscalization_enabled:false },
        recent_attempts:[], recent_refunds:[], recent_reconciliations:[]
      };
      const db = {
        rpc:async (name, args) => {
          sandboxCalls.push({ name, args:structuredClone(args) });
          if (name === 'get_minuta_payment_workspace') return { data:paymentWorkspace, error:null };
          if (name === 'get_minuta_payment_sandbox_journal_v144') {
            if(window.holdJournal){
              window.holdJournal=false;
              return new Promise(resolve=>{window.rejectJournal=()=>resolve({error:{code:'57014'}});});
            }
            return sandboxLedger ? { data:{ ...sandboxLedger, journal:[] }, error:null }
              : { data:null, error:{ message:'sandbox_payment_not_found' } };
          }
          if (name !== 'apply_minuta_payment_sandbox_v144') return { data:null, error:{ code:'PGRST202' } };
          if (window.loseCreate && args.p_command === 'create') {
            window.loseCreate = false;
            return {data:null,error:{message:'synthetic connection loss'}};
          }
          const previous = sandboxLedger;
          if (args.p_command === 'create') sandboxLedger = {
            ok:true, sandbox:true, ledgerId:args.p_ledger, bookingId:args.p_booking,
            status:'created', purpose:args.p_purpose, currency:'RUB', amountMinor:args.p_amount_minor,
            authorizedMinor:0, capturedMinor:0, refundedMinor:0, version:1, replayed:false
          };
          else if (args.p_command === 'authorize') sandboxLedger = {
            ...previous, status:'authorized', authorizedMinor:previous.amountMinor, version:previous.version + 1
          };
          else if (args.p_command === 'capture') sandboxLedger = {
            ...previous, status:'captured', capturedMinor:previous.amountMinor, version:previous.version + 1
          };
          else if (args.p_command === 'refund') {
            if (window.rejectNext) {
              const failure = window.rejectNext;
              window.rejectNext = null;
              if (failure === 'transport') throw new Error('lost response');
              return {data:null,error:{code:'55000',message:'sandbox_payment_invalid_transition'}};
            }
            if (args.p_amount_minor > previous.capturedMinor - previous.refundedMinor) {
              throw new Error('over-refund');
            }
            const refundedMinor = previous.refundedMinor + args.p_amount_minor;
            sandboxLedger = { ...previous, refundedMinor,
              status:refundedMinor === previous.capturedMinor ? 'refunded' : 'partially_refunded',
              version:previous.version + 1 };
          } else sandboxLedger = { ...previous, status:'cancelled', version:previous.version + 1 };
          return { data:sandboxLedger, error:null };
        },
        from:() => { throw new Error('sandbox browser check must not query payment tables directly'); },
        functions:{ invoke:async () => { throw new Error('sandbox browser check must not call payment providers'); } }
      };
      window.paymentController = MinutaPayments.createController({
        db,
        $:selector => document.querySelector(selector),
        escapeHtml:value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]),
        notify:value => sandboxNotices.push(value),
        requireWrites:() => true,
        getSandboxBookings:() => [{ id:bookingId, clientName:'Тестовая запись', date:'2026-09-11', time:'15:30', totalPriceRub:1250 }]
      });
      paymentController.bind();
      await paymentController.setOrganization({ id:organizationId, current_role:'owner' });
    }, { organizationId, bookingId });

    await page.locator('#paymentSandboxWorkspace').waitFor({ state:'visible' });
    assert.equal(await page.locator('#paymentSandboxBooking').inputValue(), bookingId);
    assert.equal(await page.locator('#paymentSandboxAmount').inputValue(), '1250');
    await page.evaluate(() => {
      document.body.dataset.providerTheme = 'pink-porcelain';
      document.body.dataset.providerLayout = 'soft';
    });
    const submit = page.locator('#paymentSandboxForm button[type="submit"]');
    const normal = await submit.evaluate(button => {
      const style = getComputedStyle(button);
      return { fontSize:parseFloat(style.fontSize), height:button.getBoundingClientRect().height,
        background:style.backgroundColor, color:style.color };
    });
    assert.ok(normal.fontSize >= 13, `${width}: test-payment label must be readable`);
    assert.ok(normal.height >= 44, `${width}: test-payment target must be at least 44px`);
    assert.ok(contrast(normal.color, normal.background) >= 4.5, `${width}: normal test-payment label needs 4.5:1 contrast`);
    await submit.focus();
    const focus = await submit.evaluate(button => {
      const style = getComputedStyle(button);
      return { width:parseFloat(style.outlineWidth), style:style.outlineStyle };
    });
    assert.ok(focus.width >= 2 && focus.style !== 'none', `${width}: test-payment focus must be visible`);
    await submit.evaluate(button => { button.disabled = true; });
    const disabled = await submit.evaluate(button => {
      const style = getComputedStyle(button);
      return { opacity:parseFloat(style.opacity), cursor:style.cursor,
        background:style.backgroundColor, color:style.color };
    });
    assert.ok(disabled.opacity >= .95, `${width}: disabled test-payment label must remain legible`);
    assert.equal(disabled.cursor, 'not-allowed');
    assert.notEqual(disabled.background, normal.background, `${width}: disabled test-payment state must be visually distinct`);
    assert.ok(contrast(disabled.color, disabled.background) >= 4.5, `${width}: disabled test-payment label needs 4.5:1 contrast; ${JSON.stringify(disabled)}`);
    await submit.evaluate(button => { button.disabled = false; });
    await page.evaluate(() => {
      document.body.dataset.providerTheme = 'midnight';
      document.body.dataset.providerLayout = 'bento';
    });
    if (width === 1440) {
      await page.evaluate(()=>{window.loseCreate=true});
      await submit.click();
      await page.waitForFunction(()=>document.querySelector('#paymentSandboxAmount').readOnly);
      assert.equal(await page.locator('#paymentSandboxBooking').isDisabled(),true);
      assert.equal(await page.locator('#paymentSandboxAmount').inputValue(),'1250.00');
      assert.match(await submit.innerText(), /Повторить/);
    }
    await submit.click();
    await page.waitForFunction(() => window.sandboxLedger?.status === 'created');
    if (width === 1440) {
      const sent = await page.evaluate(()=>sandboxCalls.filter(x=>x.args.p_command==='create').map(x=>x.args));
      assert.equal(sent.length,2);
      assert.deepEqual(sent[0],sent[1]);
    }
    assert.equal(await page.locator('#paymentSandboxState').innerText(), 'Создан');
    if (width === 390) {
      await page.locator('[data-payment-sandbox-action="authorize"]').click();
      await page.waitForFunction(() => window.sandboxLedger?.status === 'authorized');
      await page.locator('[data-payment-sandbox-action="capture"]').click();
      await page.waitForFunction(() => window.sandboxLedger?.status === 'captured');
      assert.equal(await page.locator('#paymentSandboxRefundAmount').inputValue(), '1250.00');
      await page.locator('[data-payment-sandbox-action="refund"]').click();
      await page.waitForFunction(() => window.sandboxLedger?.status === 'refunded');
      assert.equal(await page.locator('#paymentSandboxState').innerText(), 'Полностью возвращён');
      assert.deepEqual(await page.evaluate(() => sandboxCalls
        .filter(item => item.name === 'apply_minuta_payment_sandbox_v144')
        .map(item => [item.args.p_command, item.args.p_expected_version, item.args.p_amount_minor])), [
        ['create', 0, 125000], ['authorize', 1, null], ['capture', 2, null], ['refund', 3, 125000]
      ]);
    }
    if (width === 760) {
      const action = name => page.locator('[data-payment-sandbox-action="'+name+'"]').click();
      const field = page.locator('#paymentSandboxRefundAmount');
      const sent = () => page.evaluate(()=>sandboxCalls.filter(x=>x.args.p_command==='refund').map(x=>x.args));
      await action('authorize');
      await action('capture');
      for (const invalid of ['1251','1249.50','0.01']) {
        await field.fill(invalid);
        await action('refund');
        assert.equal((await sent()).length,0);
      }
      await field.fill('10');
      await page.evaluate(()=>{ window.rejectNext='invalid' });
      await action('refund');
      assert.equal(await field.isEditable(),true);
      await field.fill('12');
      await page.evaluate(()=>{ window.rejectNext='transport' });
      await action('refund');
      assert.equal(await field.isEditable(),false);
      await action('refund');
      const requests = await sent();
      assert.deepEqual(requests.map(x=>x.p_amount_minor),[1000,1200,1200]);
      assert.notEqual(requests[0].p_idempotency_key,requests[1].p_idempotency_key);
      assert.deepEqual(requests[1],requests[2]);
      assert.equal(await field.inputValue(),'1238.00');
      // A pre-fix over-refund could already be saved in the browser.
      await page.evaluate(async id=>{
        const key='minuta_payment_sandbox_v144:'+id;
        const ref=JSON.parse(localStorage.getItem(key));
        ref.pending={action:'refund',expectedVersion:sandboxLedger.version,idempotencyKey:'sandbox:refund:legacy',amountMinor:125100,purpose:null};
        localStorage.setItem(key,JSON.stringify(ref));
        paymentController.reset();
        await paymentController.setOrganization({id,current_role:'owner'});
      },organizationId);
      assert.equal(await field.isEditable(),true);
      assert.equal(await field.inputValue(),'1238.00');
      assert.equal((await sent()).length,3);
      // A legacy partial refund can leave a balance smaller than one ruble.
      await page.evaluate(async()=>{
        sandboxLedger.refundedMinor=sandboxLedger.capturedMinor-50;
        await paymentController.load();
      });
      assert.equal(await field.inputValue(),'0.50');
      assert.equal(await field.evaluate(x=>x.checkValidity()),true);
      await action('refund');
      assert.equal((await sent()).at(-1).p_amount_minor,50);
      assert.equal(await page.locator('#paymentSandboxState').innerText(),'Полностью возвращён');
    }
    if(width===1440){
      await page.evaluate(async id=>{
        const key='minuta_payment_sandbox_v144:'+id;
        const ref=localStorage.getItem(key);
        localStorage.setItem(key,'bad');
        paymentController.reset();
        await paymentController.setOrganization({id,current_role:'owner'});
        localStorage.setItem(key,ref);
        window.holdJournal=true;
      },organizationId);
      const retry=page.locator('[data-payment-sandbox-action="reload"]');
      await retry.click();
      await page.waitForFunction(()=>!!window.rejectJournal);
      assert.equal(await retry.isDisabled(),true);
      await page.evaluate(()=>paymentController.load());
      await page.evaluate(()=>window.rejectJournal());
      assert.equal(await page.locator('#paymentSandboxState').innerText(),'Создан');
    }
    const layout = await page.evaluate(() => ({
      overflow:document.documentElement.scrollWidth - document.documentElement.clientWidth,
      buttonHeights:[...document.querySelectorAll('#paymentSandboxDisclosure button:not([hidden])')]
        .map(item => item.getBoundingClientRect()).filter(rect => rect.width > 0).map(rect => rect.height)
    }));
    assert.ok(layout.overflow <= 1, `${width}: horizontal overflow ${layout.overflow}`);
    if (width <= 760) assert.ok(layout.buttonHeights.every(height => height >= 44), `${width}: sandbox buttons must be at least 44px`);
    await page.screenshot({ path:resolve(output, `${width}.png`), fullPage:true });
    await page.close();
  }
} finally {
  await browser.close();
}

assert.deepEqual(errors, []);
assert.deepEqual(unexpected, []);
console.log('PrimeTime Pro sandbox payment browser checks passed at 390, 760 and 1440');
