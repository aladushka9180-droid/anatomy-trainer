import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, '.tmp-provider-integrations-v144');
mkdirSync(output, { recursive:true });
const html = readFileSync(resolve(root, 'provider.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace('</head>', '<link rel="stylesheet" href="payment-soft-ui.css"></head>');
const source = readFileSync(resolve(root, 'integration-management.js'), 'utf8');
const playwright = await import(process.env.MINUTA_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const chromium = playwright.chromium || playwright.default?.chromium;
const browser = await chromium.launch({ headless:true, ...(process.env.BROWSER_CHANNEL ? { channel:process.env.BROWSER_CHANNEL } : {}) });
const errors = [];
const unexpected = [];
const mime = { '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.woff2':'font/woff2' };

try {
  for (const width of [390, 760, 1440]) {
    const page = await browser.newPage({ bypassCSP:true, serviceWorkers:'block', viewport:{ width, height:900 } });
    page.on('pageerror', error => errors.push(`${width}: ${error.message}`));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://provider-integrations.test' || route.request().method() !== 'GET') {
        unexpected.push(`${route.request().method()} ${url.href}`);
        return route.abort();
      }
      if (url.pathname.endsWith('/provider.html')) return route.fulfill({ contentType:'text/html', body:html });
      const relative = decodeURIComponent(url.pathname.replace('/minuta-online-booking/', ''));
      if (relative.includes('..')) return route.abort();
      try {
        return route.fulfill({
          contentType:mime[extname(relative)] || 'application/octet-stream',
          body:readFileSync(resolve(root, relative))
        });
      } catch {
        return route.abort();
      }
    });
    await page.goto('https://provider-integrations.test/minuta-online-booking/provider.html', { waitUntil:'networkidle' });
    await page.evaluate(() => {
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
      document.querySelector('#paymentProviderWorkspace').hidden = false;
      document.querySelector('#providerIntegrationsDisclosure').open = true;
    });
    await page.addScriptTag({ content:source });
    await page.addScriptTag({ content:readFileSync(resolve(root, 'payment-review.js'), 'utf8') });
    await page.evaluate(async () => {
      window.integrationCalls = [];
      const accounts = { dikidi:'studio-1', yclients:'salon-42' };
      const connectionIds = {
        dikidi:'11111111-1111-4111-8111-111111111111',
        yclients:'22222222-2222-4222-8222-222222222222'
      };
      const enabled = { dikidi:false, yclients:false };
      const workspace = () => ({
        organizationId:'organization-a', currentRole:'owner',
        connections:[
          { connectionId:connectionIds.dikidi, provider:'dikidi', environment:'testing', externalAccountId:accounts.dikidi, status:enabled.dikidi ? 'active' : 'disabled', enabled:enabled.dikidi, updatedAt:'2026-09-11T10:00:00Z' },
          { connectionId:connectionIds.yclients, provider:'yclients', environment:'testing', externalAccountId:accounts.yclients, status:enabled.yclients ? 'active' : 'disabled', enabled:enabled.yclients, updatedAt:'2026-09-11T10:00:00Z' }
        ],
        recentEvents:[
          { eventId:'event-1', connectionId:connectionIds.dikidi, provider:'dikidi', eventType:'booking.updated', state:'processed', receivedAt:'2026-09-11T10:00:00Z', processedAt:'2026-09-11T10:00:01Z' },
          { eventId:'event-2', connectionId:connectionIds.yclients, provider:'yclients', eventType:'booking.created', state:'accepted', receivedAt:'2026-09-11T10:01:00Z' },
          { eventId:'event-3', connectionId:connectionIds.dikidi, provider:'dikidi', eventType:'booking.cancelled', state:'failed', errorCode:'provider_timeout', receivedAt:'2026-09-11T10:02:00Z', processedAt:'2026-09-11T10:02:01Z' }
        ]
      });
      window.integrationWorkspace = workspace;
      const db = { rpc:async (name, args) => {
        integrationCalls.push({ name, args });
        if (name === 'get_minuta_provider_connector_read_model_v144') return { data:workspace(), error:null };
        if (name === 'configure_minuta_integration_connection_v142') {
          if (args.p_environment !== 'testing' || args.p_connection !== connectionIds[args.p_provider]
            || args.p_external_account_id !== accounts[args.p_provider]) {
            return { data:null, error:{ code:'22023' } };
          }
          enabled[args.p_provider] = args.p_enabled === true;
          return { data:{ ok:true, provider:args.p_provider, environment:'testing', enabled:enabled[args.p_provider] }, error:null };
        }
        return { data:null, error:{ code:'PGRST202' } };
      } };
      window.integrationNotices = [];
      window.integrationController = MinutaIntegrations.createController({
        db,
        $:selector => document.querySelector(selector),
        escapeHtml:value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]),
        notify:value => integrationNotices.push(value),
        requireWrites:() => true
      });
      integrationController.bind();
      await integrationController.setOrganization({ id:'organization-a', current_role:'owner' });
    });

    await page.locator('#providerIntegrationsWorkspace').waitFor({ state:'visible' });
    assert.equal(await page.locator('#providerIntegrationsDisclosure').isVisible(), true,
      `${width}: test-contour settings must be visible to owner/admin`);
    assert.doesNotMatch(await page.locator('#paymentProviderPanel').innerText(), /DIKIDI|YCLIENTS|ДИКИДИ|ЮКЛИЕНТС/i);
    assert.equal(await page.locator('#providerIntegrationsState').innerText(), 'Тестовых настроек: 2 из 2');
    assert.equal(await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-account]').inputValue(), 'studio-1');
    assert.equal(await page.locator('[data-provider-integration="yclients"] [data-provider-integration-account]').inputValue(), 'salon-42');
    assert.equal(await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-toggle]').isVisible(), true);
    assert.equal(await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-toggle]').innerText(), 'Включить тестовый контур');
    assert.equal(await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-error-count]').textContent(), '1');
    assert.equal(await page.locator('[data-provider-integration="yclients"] [data-provider-integration-error-count]').textContent(), '0');
    const text = await page.locator('#providerIntegrationsWorkspace').textContent();
    assert.match(text, /Черновик сохранён/);
    assert.match(text, /Сохранить черновик/);
    assert.match(text, /обмен с внешним сервисом не выполняется/i);
    assert.match(text, /Последний успешный обмен:/);
    assert.match(text, /Успешного обмена ещё не было/);
    assert.match(text, /Запись обновлена/);
    assert.match(text, /provider_timeout/);
    assert.doesNotMatch(text, /\+7|7999|Ирина|Сергей/i);
    await page.locator('[data-provider-integration="dikidi"] .provider-integration-errors summary').click();
    assert.equal(await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-error-list]').isVisible(), true);
    const errorText = await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-error-list]').innerText();
    assert.match(errorText, /Запись отменена/);
    assert.match(errorText, /Ошибка · provider_timeout/);
    assert.doesNotMatch(errorText, /\+7|7999|Ирина|Сергей/i);
    const layout = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.provider-integration-card')].map(card => card.getBoundingClientRect());
      const button = document.querySelector('[data-provider-integration-form="dikidi"] button');
      const toggle = document.querySelector('[data-provider-integration="dikidi"] [data-provider-integration-toggle]');
      return {
        overflow:document.documentElement.scrollWidth - document.documentElement.clientWidth,
        firstTop:cards[0]?.top,
        secondTop:cards[1]?.top,
        formButtonHeight:button?.getBoundingClientRect().height,
        toggleHeight:toggle?.getBoundingClientRect().height
      };
    });
    assert.ok(layout.overflow <= 1, `${width}: horizontal overflow ${layout.overflow}`);
    if (width <= 760) {
      assert.ok(layout.secondTop > layout.firstTop, `${width}: cards must stack`);
      assert.ok(layout.formButtonHeight >= 44, `${width}: mobile form button must be at least 44px`);
      assert.ok(layout.toggleHeight >= 44, `${width}: mobile toggle button must be at least 44px`);
    } else {
      assert.ok(Math.abs(layout.secondTop - layout.firstTop) <= 1, 'desktop cards must share a row');
    }
    await page.screenshot({ path:resolve(output, `integrations-${width}.png`), fullPage:true });
    if (width === 390) {
      const formButton = page.locator('[data-provider-integration-form="dikidi"] button');
      await formButton.click();
      await page.waitForFunction(() => window.integrationCalls.filter(item => item.name === 'configure_minuta_integration_connection_v142').length === 1);
      assert.match((await page.evaluate(() => window.integrationNotices.at(-1))), /черновик.*сохранён/i);

      const toggle = page.locator('[data-provider-integration="dikidi"] [data-provider-integration-toggle]');
      await toggle.click();
      await page.waitForFunction(() => window.integrationCalls.filter(item => item.name === 'configure_minuta_integration_connection_v142').length === 2);
      await page.waitForFunction(() => document.querySelector('[data-provider-integration="dikidi"] [data-provider-integration-state]')?.textContent === 'Тестовый контур включён');
      assert.equal(await toggle.innerText(), 'Отключить тестовый контур');
      assert.equal(await toggle.getAttribute('data-enabled'), 'true');
      assert.match((await page.evaluate(() => window.integrationNotices.at(-1))), /Тестовый контур включён/);
      await page.screenshot({ path:resolve(output, 'connected-390.png'), fullPage:true });

      await formButton.click();
      await page.waitForFunction(() => /Сначала отключите тестовый контур/.test(window.integrationNotices.at(-1) || ''));
      assert.equal(await page.evaluate(() => window.integrationCalls.filter(item => item.name === 'configure_minuta_integration_connection_v142').length), 2,
        'draft save must not silently disable an active test connection');

      await toggle.click();
      await page.waitForFunction(() => window.integrationCalls.filter(item => item.name === 'configure_minuta_integration_connection_v142').length === 3);
      await page.waitForFunction(() => document.querySelector('[data-provider-integration="dikidi"] [data-provider-integration-state]')?.textContent === 'Черновик сохранён');
      assert.equal(await toggle.innerText(), 'Включить тестовый контур');
      assert.match((await page.evaluate(() => window.integrationNotices.at(-1))), /Тестовый контур отключён/);
      const calls = await page.evaluate(() => window.integrationCalls
        .filter(item => item.name === 'configure_minuta_integration_connection_v142')
        .map(item => ({ ...item.args })));
      assert.equal(calls.length, 3);
      assert.deepEqual(calls.map(call => ({
        p_connection:call.p_connection, p_provider:call.p_provider, p_environment:call.p_environment,
        p_external_account_id:call.p_external_account_id, p_enabled:call.p_enabled
      })), [
        { p_connection:'11111111-1111-4111-8111-111111111111', p_provider:'dikidi', p_environment:'testing', p_external_account_id:'studio-1', p_enabled:false },
        { p_connection:'11111111-1111-4111-8111-111111111111', p_provider:'dikidi', p_environment:'testing', p_external_account_id:'studio-1', p_enabled:true },
        { p_connection:'11111111-1111-4111-8111-111111111111', p_provider:'dikidi', p_environment:'testing', p_external_account_id:'studio-1', p_enabled:false }
      ]);
    }
    await page.close();
  }
} finally {
  await browser.close();
}

assert.deepEqual(errors, []);
assert.deepEqual(unexpected, []);
console.log('PrimeTime Pro integrations browser checks passed at 390, 760 and 1440');
