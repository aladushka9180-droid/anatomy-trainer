import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, '.tmp-provider-integrations-v144');
mkdirSync(output, { recursive:true });
const html = readFileSync(resolve(root, 'provider.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace('</head>', '<link rel="stylesheet" href="payment-soft-ui.css"></head>');
const integrationSource = readFileSync(resolve(root, 'integration-management.js'), 'utf8');
const contourSource = readFileSync(resolve(root, 'provider-test-contour.js'), 'utf8');
const playwright = await import(process.env.MINUTA_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const chromium = playwright.chromium || playwright.default?.chromium;
const browser = await chromium.launch({ headless:true, ...(process.env.BROWSER_CHANNEL ? { channel:process.env.BROWSER_CHANNEL } : {}) });
const errors = [];
const unexpected = [];
const served = [];
const mime = { '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.woff2':'font/woff2' };
const FORBIDDEN_TEXT = /\+7|7999|@example|Ирина|Сергей|bad<script>/i;

async function openPage(width) {
  const page = await browser.newPage({ bypassCSP:true, serviceWorkers:'block', viewport:{ width, height:900 } });
  page.on('pageerror', error => errors.push(`${width}: ${error.message}`));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://provider-integrations.test' || route.request().method() !== 'GET') {
      unexpected.push(`${route.request().method()} ${url.href}`);
      return route.abort();
    }
    if (url.pathname.endsWith('/provider.html')) {
      served.push('/provider.html');
      return route.fulfill({ contentType:'text/html', body:html });
    }
    const relative = decodeURIComponent(url.pathname.replace('/minuta-online-booking/', ''));
    if (relative.includes('..')) return route.abort();
    try {
      const body = readFileSync(resolve(root, relative));
      served.push(relative);
      return route.fulfill({ contentType:mime[extname(relative)] || 'application/octet-stream', body });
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
  await page.addScriptTag({ content:contourSource });
  await page.addScriptTag({ content:integrationSource });
  await page.evaluate(async () => {
    window.integrationCalls = [];
    window.integrationNotices = [];
    window.orgA = '10000000-0000-4000-8000-000000000001';
    window.orgB = '10000000-0000-4000-8000-000000000002';
    window.integrationIds = {
      a:'11111111-1111-4111-8111-111111111111',
      b:'11111111-1111-4111-8111-222222222222',
      c:'11111111-1111-4111-8111-333333333333',
      production:'11111111-1111-4111-8111-444444444444',
      yclients:'22222222-2222-4222-8222-222222222222',
      other:'33333333-3333-4333-8333-333333333333'
    };
    const ids = window.integrationIds;
    const orgA = window.orgA;
    const orgB = window.orgB;
    let eventCounter = 0;
    const event = (connectionId, provider, eventType, state, receivedAt, processedAt = null, errorCode = null) => {
      eventCounter += 1;
      return {
        eventId:`aaaaaaaa-aaaa-4aaa-8aaa-${String(eventCounter).padStart(12, '0')}`,
        connectionId, provider, eventType, state, receivedAt,
        ...(processedAt ? { processedAt } : {}),
        ...(errorCode ? { errorCode } : {})
      };
    };
    const states = {
      [orgA]: {
        role:'owner',
        connections:[
          { connectionId:ids.a, provider:'dikidi', environment:'testing', externalAccountId:'studio-1', status:'disabled', enabled:false, updatedAt:'2026-09-11T10:00:00+00:00' },
          { connectionId:ids.b, provider:'dikidi', environment:'testing', externalAccountId:'studio-2', status:'disabled', enabled:false, updatedAt:'2026-09-11T10:00:00+00:00' },
          { connectionId:ids.c, provider:'dikidi', environment:'testing', externalAccountId:'studio-3', status:'active', enabled:true, updatedAt:'2026-09-11T10:00:00+00:00' },
          { connectionId:ids.production, provider:'dikidi', environment:'production', externalAccountId:'studio-1', status:'active', enabled:true, updatedAt:'2026-09-11T10:00:00+00:00' },
          { connectionId:ids.yclients, provider:'yclients', environment:'testing', externalAccountId:'salon-42', status:'disabled', enabled:false, updatedAt:'2026-09-11T10:00:00+00:00' }
        ],
        events:[
          event(ids.yclients, 'yclients', 'booking.created', 'processed', '2026-09-11T10:16:00+00:00', '2026-09-11T10:16:01+00:00'),
          event(ids.production, 'dikidi', 'booking.cancelled', 'failed', '2026-09-11T10:15:00+00:00', '2026-09-11T10:15:01+00:00', 'prod_failure'),
          event(ids.production, 'dikidi', 'booking.created', 'processed', '2026-09-11T10:14:00+00:00', '2026-09-11T13:00:00+00:00'),
          event(ids.c, 'dikidi', 'booking.updated', 'processed', '2026-09-11T10:13:00+00:00', '2026-09-11T12:00:00+00:00'),
          event(ids.b, 'dikidi', 'booking.created', 'processed', '2026-09-11T10:12:00+00:00', '2026-09-11T11:00:00+00:00'),
          event(ids.b, 'dikidi', 'booking.updated', 'failed', '2026-09-11T10:11:00+00:00', '2026-09-11T10:11:01+00:00', 'other_error'),
          event(ids.a, 'dikidi', 'booking.created', 'processed', '2026-09-11T10:10:00+00:00', '2026-09-11T10:02:00+00:00'),
          event(ids.a, 'dikidi', 'booking.cancelled', 'failed', '2026-09-11T10:09:00+00:00', '2026-09-11T10:09:01+00:00', 'token_expired'),
          event(ids.a, 'dikidi', 'booking.cancelled', 'processed', '2026-09-11T10:08:00+00:00', '2026-09-11T10:12:00+00:00'),
          event(ids.a, 'dikidi', 'booking.updated', 'processed', '2026-09-11T10:07:00+00:00', '2026-09-11T10:07:30+00:00'),
          event(ids.a, 'dikidi', 'booking.created', 'failed', '2026-09-11T10:06:00+00:00', '2026-09-11T10:06:01+00:00', 'provider_timeout'),
          event(ids.a, 'dikidi', 'booking.created', 'accepted', '2026-09-11T10:05:00+00:00')
        ]
      },
      [orgB]: {
        role:'owner',
        connections:[
          { connectionId:ids.other, provider:'yclients', environment:'testing', externalAccountId:'other-salon', status:'disabled', enabled:false, updatedAt:'2026-09-11T10:00:00+00:00' }
        ],
        events:[
          event(ids.other, 'yclients', 'booking.updated', 'failed', '2026-09-11T11:00:00+00:00', '2026-09-11T11:00:01+00:00', 'network_down')
        ]
      }
    };
    let failNextRead = 0;
    let badMode = null;
    const lostAccounts = new Set(['studio-lost', 'studio-lost-readback']);
    window.integrationServer = {
      states,
      armFailNextRead: () => { failNextRead = 1; },
      setBadMode: value => { badMode = value; },
      setRole: (organizationId, role) => { states[organizationId].role = role; }
    };
    const clone = value => JSON.parse(JSON.stringify(value));
    const db = { rpc:async (name, args) => {
      const safeArgs = clone(args);
      window.integrationCalls.push({ name, args:safeArgs });
      if (name === 'get_minuta_provider_connector_read_model_v144') {
        if (failNextRead > 0) {
          failNextRead -= 1;
          return { data:null, error:{ code:'provider_unavailable', message:'synthetic read failure' } };
        }
        const state = states[args.p_organization];
        if (!state) return { data:null, error:{ code:'42501' } };
        const connections = clone(state.connections);
        const recentEvents = clone(state.events);
        if (badMode && args.p_organization === orgA) {
          recentEvents.unshift({
            eventId:'bbbbbbbb-bbbb-4bbb-8bbb-000000000001',
            connectionId:ids.a, provider:'dikidi', eventType:'booking.updated', state:'failed',
            receivedAt:badMode === 'timestamp' ? '2026-09-11T10:20:00' : '2026-09-11T10:20:00+00:00',
            processedAt:'2026-09-11T10:20:01+00:00',
            errorCode:badMode === 'contact' ? '+79990000001' : badMode === 'script' ? 'bad<script>' : 'provider_timeout'
          });
        }
        return { data:{ organizationId:args.p_organization, currentRole:state.role, connections, recentEvents }, error:null };
      }
      if (name === 'configure_minuta_integration_connection_v142') {
        if (args.p_external_account_id === 'studio-delayed') await new Promise(resolve=>{window.resumeSave=resolve;});
        const state = states[args.p_organization];
        if (!state || args.p_environment !== 'testing' || args.p_enabled !== false
          || !['dikidi', 'yclients'].includes(args.p_provider)
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(args.p_connection)
          || state.connections.some(item => item.connectionId === args.p_connection)) {
          return { data:null, error:{ code:'22023' } };
        }
        state.connections.push({
          connectionId:args.p_connection, provider:args.p_provider, environment:'testing',
          externalAccountId:args.p_external_account_id, status:'disabled', enabled:false,
          updatedAt:'2026-09-11T10:30:00+00:00'
        });
        if (lostAccounts.has(args.p_external_account_id)) throw new Error('synthetic response lost');
        return { data:{ ok:true, connectionId:args.p_connection, provider:args.p_provider, environment:'testing', enabled:false }, error:null };
      }
      return { data:null, error:{ code:'PGRST202' } };
    } };
    window.integrationController = MinutaIntegrations.createController({
      db,
      $:selector => document.querySelector(selector),
      escapeHtml:value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]),
      notify:value => window.integrationNotices.push(value),
      requireWrites:() => true
    });
    window.integrationController.bind();
    await window.integrationController.setOrganization({ id:orgA, current_role:'owner' });
  });
  return page;
}

async function noticeAction(page, trigger, expected) {
  const baseline = await page.evaluate(() => window.integrationNotices.length);
  await trigger();
  await page.waitForFunction(({ baseline, text }) => window.integrationNotices.length > baseline
    && window.integrationNotices.at(-1).includes(text), { baseline, text:expected });
  return page.evaluate(() => window.integrationNotices.at(-1));
}

async function configureCount(page) {
  return page.evaluate(() => window.integrationCalls.filter(item => item.name === 'configure_minuta_integration_connection_v142').length);
}

async function cardSnapshot(page, provider) {
  return page.evaluate(selected => {
    const card = document.querySelector(`[data-provider-integration="${selected}"]`);
    const select = card.querySelector('[data-provider-integration-select]');
    return {
      cardConnectionId:card.dataset.connectionId,
      connectionHidden:card.querySelector('[data-provider-integration-connection]').hidden,
      options:[...select.options].map(option => ({ value:option.value, text:option.textContent })),
      binding:card.querySelector('[data-provider-integration-binding]').textContent,
      account:card.querySelector('[data-provider-integration-account]').value,
      state:card.querySelector('[data-provider-integration-state]').textContent,
      note:card.querySelector('[data-provider-integration-note]').textContent,
      caveat:card.querySelector('[data-provider-integration-caveat]').textContent,
      errorCount:card.querySelector('[data-provider-integration-error-count]').textContent,
      errorList:card.querySelector('[data-provider-integration-error-list]').textContent,
      historyList:card.querySelector('[data-provider-integration-events]').textContent,
      contourStatus:card.querySelector('[data-provider-contour-status]').textContent,
      contourSummary:card.querySelector('[data-provider-contour-summary]').textContent,
      contourErrors:card.querySelector('[data-provider-contour-errors]').textContent,
      contourToggle:card.querySelector('[data-provider-contour-toggle]').textContent,
      contourToggleDisabled:card.querySelector('[data-provider-contour-toggle]').disabled,
      contourSubmitDisabled:card.querySelector('[data-provider-contour-form] button[type="submit"]').disabled,
      contourHistory:card.querySelector('[data-provider-contour-events]').textContent
    };
  }, provider);
}

async function layoutSnapshot(page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll('.provider-integration-card')].map(card => card.getBoundingClientRect());
    const card = document.querySelector('[data-provider-integration="dikidi"]');
    const dikidiButton = card.querySelector('[data-provider-integration-form] button');
    const toggle = card.querySelector('[data-provider-contour-toggle]');
    const contourSubmit = card.querySelector('[data-provider-contour-form] button');
    const select = card.querySelector('[data-provider-integration-select]');
    return {
      overflow:document.documentElement.scrollWidth - document.documentElement.clientWidth,
      cardOverflows:[...document.querySelectorAll('.provider-integration-card')].map(item => item.scrollWidth - item.clientWidth),
      firstTop:cards[0]?.top,
      secondTop:cards[1]?.top,
      formButtonHeight:dikidiButton?.getBoundingClientRect().height,
      toggleHeight:toggle?.getBoundingClientRect().height,
      contourSubmitHeight:contourSubmit?.getBoundingClientRect().height,
      selectHeight:select && !select.closest('[data-provider-integration-connection]').hidden ? select.getBoundingClientRect().height : null
    };
  });
}

const CAVEAT = 'Журнал показывает ограниченную выборку: последние 24 события организации по времени получения, общие для всех соединений и окружений. По выбранному соединению история может быть неполной, ошибки учтены только в этой выборке.';
const BASE = '2026-01-15T09:00:00.000Z';
const MOVED = '2026-01-16T11:00:00.000Z';

try {
  for (const width of [390, 760, 1440]) {
    const page = await openPage(width);
    const ids = await page.evaluate(() => window.integrationIds);
    await page.locator('#providerIntegrationsWorkspace').waitFor({ state:'visible' });
    assert.equal(await page.locator('#providerIntegrationsDisclosure').isVisible(), true,
      `${width}: test-contour settings must be visible to owner/admin`);
    assert.equal(await page.locator('#providerIntegrationsState').innerText(), 'Тестовых настроек: 2 из 2');
    assert.doesNotMatch(await page.locator('#paymentProviderPanel').innerText(), /DIKIDI|YCLIENTS|ДИКИДИ|ЮКЛИЕНТС/i);

    const format = await page.evaluate(stamps => Object.fromEntries(Object.entries(stamps).map(([key, value]) => [key,
      new Date(value).toLocaleString('ru-RU', { dateStyle:'short', timeStyle:'short' })])), {
      a:'2026-09-11T10:12:00+00:00', b:'2026-09-11T11:00:00+00:00', c:'2026-09-11T12:00:00+00:00',
      yclients:'2026-09-11T10:16:01+00:00', bLatest:'2026-09-11T10:12:00+00:00'
    });

    let dikidi = await cardSnapshot(page, 'dikidi');
    assert.deepEqual(dikidi.options, [
      { value:ids.a, text:'studio-1 — черновик' },
      { value:ids.b, text:'studio-2 — черновик' },
      { value:ids.c, text:'studio-3 — включено вне стенда' }
    ], 'Production and non-testing connections must not be selectable; two testing accounts are shown');
    assert.equal(dikidi.cardConnectionId, ids.a);
    assert.equal(dikidi.connectionHidden, false);
    assert.equal(dikidi.binding, `ID соединения: ${ids.a}`);
    assert.equal(dikidi.account, 'studio-1');
    assert.equal(dikidi.state, 'Черновик сохранён');
    assert.match(dikidi.note, /Черновик сохранён: серверное соединение выключено, обмен с внешним сервисом не идёт\./);
    assert.ok(dikidi.note.includes(`Последний успешный обмен: ${format.a}.`), 'Last success must be max processedAt for the exact connection');
    assert.match(dikidi.note, /Есть рабочее соединение с этим ID: оно не затрагивается\./);
    assert.equal(dikidi.caveat, CAVEAT);
    assert.equal(dikidi.errorCount, '2');
    assert.match(dikidi.errorList, /provider_timeout/);
    assert.match(dikidi.errorList, /token_expired/);
    assert.doesNotMatch(dikidi.errorList, /other_error|prod_failure/);
    assert.match(dikidi.historyList, /Запись обновлена/);
    assert.match(dikidi.historyList, /Запись создана/);
    assert.doesNotMatch(dikidi.historyList, /other_error|prod_failure/);
    assert.equal(dikidi.contourStatus, 'Не подключён');
    assert.match(dikidi.contourSummary, /Тестовый контур отключён — обмен отклоняется/);
    assert.match(dikidi.contourSummary, /Успешного синтетического обмена ещё не было\./);
    assert.equal(dikidi.contourSubmitDisabled, true);
    const initialText = await page.locator('#providerIntegrationsWorkspace').textContent();
    assert.doesNotMatch(initialText, FORBIDDEN_TEXT);

    await page.locator('[data-provider-integration="dikidi"] .provider-integration-errors summary').click();
    const errorVisibleText = await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-error-list]').innerText();
    assert.match(errorVisibleText, /Запись отменена/);
    assert.match(errorVisibleText, /Ошибка · provider_timeout/);
    assert.doesNotMatch(errorVisibleText, FORBIDDEN_TEXT);

    await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-select]').selectOption(ids.b);
    dikidi = await cardSnapshot(page, 'dikidi');
    assert.equal(dikidi.binding, `ID соединения: ${ids.b}`);
    assert.equal(dikidi.account, 'studio-2');
    assert.equal(dikidi.state, 'Черновик сохранён');
    assert.ok(dikidi.note.includes(`Последний успешный обмен: ${format.b}.`));
    assert.match(dikidi.note, new RegExp(`Последнее событие в выборке: ${format.bLatest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`));
    assert.doesNotMatch(dikidi.note, /Есть рабочее соединение/);
    assert.equal(dikidi.errorCount, '1');
    assert.match(dikidi.errorList, /other_error/);
    assert.doesNotMatch(dikidi.errorList, /provider_timeout|token_expired|prod_failure/);
    assert.doesNotMatch(dikidi.historyList, /token_expired|prod_failure/);

    await page.locator('[data-provider-integration="dikidi"] [data-provider-integration-select]').selectOption(ids.c);
    dikidi = await cardSnapshot(page, 'dikidi');
    assert.equal(dikidi.binding, `ID соединения: ${ids.c}`);
    assert.equal(dikidi.account, 'studio-3');
    assert.equal(dikidi.state, 'Включено вне стенда');
    assert.match(dikidi.note, /Соединение включено вне этого интерфейса: обмен может идти по серверным правилам, здесь оно не изменяется и не выключается\./);
    assert.ok(dikidi.note.includes(`Последний успешный обмен: ${format.c}.`));
    assert.doesNotMatch(dikidi.note, /Есть рабочее соединение/);
    assert.equal(dikidi.errorCount, '0');
    assert.match(dikidi.errorList, /Ошибок пока нет\./);
    assert.doesNotMatch(dikidi.historyList, /token_expired|other_error|prod_failure/);

    const yclients = await cardSnapshot(page, 'yclients');
    assert.deepEqual(yclients.options, [{ value:ids.yclients, text:'salon-42 — черновик' }]);
    assert.equal(yclients.binding, `ID соединения: ${ids.yclients}`);
    assert.equal(yclients.account, 'salon-42');
    assert.equal(yclients.state, 'Черновик сохранён');
    assert.ok(yclients.note.includes(`Последний успешный обмен: ${format.yclients}.`));
    assert.equal(yclients.errorCount, '0');
    assert.equal(yclients.contourStatus, 'Не подключён');

    const layout = await layoutSnapshot(page);
    assert.ok(layout.overflow <= 1, `${width}: horizontal overflow ${layout.overflow}`);
    assert.ok(layout.cardOverflows.every(value => value <= 1), `${width}: card overflow ${layout.cardOverflows}`);
    if (width <= 760) {
      assert.ok(layout.secondTop > layout.firstTop, `${width}: cards must stack`);
      assert.ok(layout.formButtonHeight >= 44, `${width}: mobile draft button must be at least 44px`);
      assert.ok(layout.toggleHeight >= 44, `${width}: mobile contour toggle must be at least 44px`);
      assert.ok(layout.contourSubmitHeight >= 44, `${width}: mobile contour submit must be at least 44px`);
      assert.ok(layout.selectHeight >= 44, `${width}: mobile connection selector must be at least 44px`);
    } else {
      assert.ok(Math.abs(layout.secondTop - layout.firstTop) <= 1, 'desktop cards must share a row');
    }
    await page.screenshot({ path:resolve(output, `integrations-${width}.png`), fullPage:true });

    if (width === 390) {
      assert.equal(await configureCount(page), 0, 'Selection and rendering never write to the server');

      const servedBaseline = served.length;
      const selectDikidi = value => page.locator('[data-provider-integration="dikidi"] [data-provider-integration-select]').selectOption(value);
      const dikidiAccount = page.locator('[data-provider-integration="dikidi"] [data-provider-integration-account]');
      const dikidiDraftButton = page.locator('[data-provider-integration-form="dikidi"] button[type="submit"]');
      const contourToggle = page.locator('[data-provider-integration="dikidi"] [data-provider-contour-toggle]');
      const contourDirection = page.locator('[data-provider-integration="dikidi"] [data-provider-contour-direction]');
      const contourAction = page.locator('[data-provider-integration="dikidi"] [data-provider-contour-action]');
      const contourForm = page.locator('[data-provider-integration="dikidi"] [data-provider-contour-form]');

      await selectDikidi(ids.a);
      await noticeAction(page, () => dikidiDraftButton.click(), 'Черновик уже сохранён.');
      assert.equal(await configureCount(page), 0, 'Saving an existing account must not call configure');
      await selectDikidi(ids.c);
      await noticeAction(page, () => dikidiDraftButton.click(), 'Соединение включено вне стенда — не изменяется.');
      assert.equal(await configureCount(page), 0, 'Enabled server connections remain untouched');
      await selectDikidi(ids.a);

      await dikidiAccount.fill('studio-unsubmitted');
      const otherToggle = page.locator('[data-provider-integration="yclients"] [data-provider-contour-toggle]');
      await otherToggle.click();
      assert.equal(await dikidiAccount.inputValue(), 'studio-unsubmitted');
      await otherToggle.click();
      await dikidiAccount.fill('studio-lost');
      await noticeAction(page, () => dikidiDraftButton.click(), 'Черновик календаря 1 сохранён');
      assert.equal(await configureCount(page), 1);
      const lostCall = await page.evaluate(() => window.integrationCalls.find(item => item.name === 'configure_minuta_integration_connection_v142').args);
      assert.equal(lostCall.p_organization, await page.evaluate(() => window.orgA));
      assert.equal(lostCall.p_provider, 'dikidi');
      assert.equal(lostCall.p_environment, 'testing');
      assert.equal(lostCall.p_external_account_id, 'studio-lost');
      assert.equal(lostCall.p_enabled, false);
      assert.match(lostCall.p_connection, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.binding, `ID соединения: ${lostCall.p_connection}`);
      assert.equal(dikidi.state, 'Черновик сохранён');
      assert.match(dikidi.note, /Успешного обмена ещё не было\./);
      assert.equal(dikidi.errorCount, '0');
      assert.ok(dikidi.options.some(item => item.value === lostCall.p_connection && item.text === 'studio-lost — черновик'));
      const lostServerCount = await page.evaluate(() => window.integrationServer.states[window.orgA].connections
        .filter(item => item.externalAccountId === 'studio-lost').length);
      assert.equal(lostServerCount, 1, 'Lost response must leave exactly one disabled draft');

      await selectDikidi(ids.a);
      await dikidiAccount.fill('studio-lost-readback');
      await page.evaluate(() => window.integrationServer.armFailNextRead());
      const beforeReadback = await configureCount(page);
      const unreadableNotice = await noticeAction(page, () => dikidiDraftButton.click(), 'Не удалось подтвердить сохранение черновика.');
      assert.match(unreadableNotice, /Обновите статусы или повторите сохранение\./);
      assert.equal(await configureCount(page), beforeReadback + 1);
      const readbackCall = await page.evaluate(() => window.integrationCalls
        .filter(item => item.name === 'configure_minuta_integration_connection_v142').at(-1).args);
      assert.equal(readbackCall.p_enabled, false);
      assert.equal(readbackCall.p_environment, 'testing');
      assert.notEqual(readbackCall.p_connection, lostCall.p_connection);
      assert.equal(await page.locator('#providerIntegrationsUnavailable').isVisible(), true);
      assert.equal(await page.locator('#providerIntegrationsWorkspace').isVisible(), false);
      assert.equal(await page.locator('#providerIntegrationsState').textContent(), 'Статус не проверен');
      assert.equal(await dikidiDraftButton.isDisabled(), false, 'Failed verification must release the completed write');
      assert.equal(await dikidiAccount.isDisabled(), false);
      await page.locator('#reloadProviderIntegrations').click();
      await page.locator('#providerIntegrationsWorkspace').waitFor({ state:'visible' });
      assert.equal(await dikidiAccount.inputValue(),'studio-lost-readback');
      assert.equal((await cardSnapshot(page,'dikidi')).binding,'ID соединения: '+readbackCall.p_connection);
      assert.equal(await configureCount(page), beforeReadback + 1, 'Retry after lost response must not duplicate the draft');
      await dikidiAccount.fill('studio-lost-readback');
      await noticeAction(page, () => dikidiDraftButton.click(), 'Черновик уже сохранён.');
      assert.equal(await configureCount(page), beforeReadback + 1);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.binding, `ID соединения: ${readbackCall.p_connection}`);
      assert.equal(dikidi.account, 'studio-lost-readback');
      const readbackCount = await page.evaluate(() => window.integrationServer.states[window.orgA].connections
        .filter(item => item.externalAccountId === 'studio-lost-readback').length);
      assert.equal(readbackCount, 1, 'Retry must reuse the same connection instead of a duplicate');

      await selectDikidi(ids.a);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.contourStatus, 'Не подключён');
      assert.equal(dikidi.contourSubmitDisabled, true);
      const contourNotice = await noticeAction(page, () => contourToggle.click(), 'Тестовый контур подключён (изолированный стенд).');
      assert.match(contourNotice, /изолированный стенд/);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.contourStatus, 'Подключён (синтетика)');
      assert.equal(dikidi.contourToggle, 'Отключить тестовый контур');
      assert.equal(dikidi.contourSubmitDisabled, false);
      assert.equal(await configureCount(page), beforeReadback + 1, 'Contour toggle must not write to the server');
      let stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.connectionId, ids.a);
      assert.equal(stored.provider, 'dikidi');
      assert.equal(stored.accountId, 'studio-1');
      assert.equal(stored.connected, true);
      assert.equal(stored.exchanges.length, 0);

      const runContour = async (direction, action, notice) => {
        await contourDirection.selectOption(direction);
        await contourAction.selectOption(action);
        const text = await noticeAction(page, () => contourForm.locator('button[type="submit"]').click(), notice);
        assert.match(text, /Синтетический обмен выполнен/);
      };
      await runContour('outbound', 'create', 'Eldion → партнёр');
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.booking.status, 'active');
      assert.equal(stored.booking.startsAt, BASE);
      assert.equal(stored.exchanges.length, 1);
      assert.deepEqual(stored.exchanges[0], { ...stored.exchanges[0], direction:'outbound', action:'create', eventType:'booking.created', bookingStatus:'active', startsAt:BASE });
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.match(dikidi.contourSummary, /активна/);
      assert.match(dikidi.contourSummary, /Последний успешный синтетический обмен:/);
      assert.match(dikidi.contourHistory, /Eldion → партнёр · Создание записи/);
      assert.match(dikidi.contourHistory, /Передано/);

      await runContour('outbound', 'reschedule', 'Eldion → партнёр');
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.booking.startsAt, MOVED);
      assert.equal(stored.exchanges.at(-1).action, 'reschedule');
      assert.equal(stored.exchanges.at(-1).eventType, 'booking.updated');

      await runContour('outbound', 'cancel', 'Eldion → партнёр');
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.booking.status, 'cancelled');
      assert.equal(stored.exchanges.length, 3);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.match(dikidi.contourSummary, /отменена/);

      await runContour('inbound', 'create', 'Партнёр → Eldion');
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.booking.status, 'active');
      assert.equal(stored.booking.startsAt, BASE);
      assert.equal(stored.exchanges.at(-1).direction, 'inbound');
      assert.equal(stored.exchanges.at(-1).action, 'create');

      await runContour('inbound', 'reschedule', 'Партнёр → Eldion');
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.booking.startsAt, MOVED);
      assert.equal(stored.exchanges.at(-1).action, 'reschedule');

      await runContour('inbound', 'cancel', 'Партнёр → Eldion');
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.booking.status, 'cancelled');
      assert.equal(stored.exchanges.length, 6);
      assert.equal(stored.version, 6);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.match(dikidi.contourHistory, /Партнёр → Eldion · Отмена записи/);
      assert.match(dikidi.contourHistory, /Применено/);
      assert.match(dikidi.contourSummary, /отменена/);

      await contourDirection.selectOption('outbound');
      await contourAction.selectOption('cancel');
      const invalidNotice = await noticeAction(page, () => contourForm.locator('button[type="submit"]').click(), 'contour_invalid_transition');
      assert.match(invalidNotice, /Синтетический обмен отклонён: contour_invalid_transition\./);
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.exchanges.length, 6);
      assert.equal(stored.errors.length, 1);
      assert.equal(stored.errors.at(-1).code, 'contour_invalid_transition');
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.contourErrors, 'Отказы синтетического стенда: 1. Последний код: contour_invalid_transition.');

      await selectDikidi(ids.b);
      const secondAccount = await cardSnapshot(page, 'dikidi');
      assert.equal(secondAccount.contourStatus, 'Не подключён');
      assert.match(secondAccount.contourSummary, /Синтетическая запись: не создана/);
      assert.match(secondAccount.contourSummary, /Успешного синтетического обмена ещё не было\./);
      assert.equal(secondAccount.contourSubmitDisabled, true);
      const storedB = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.b);
      assert.equal(storedB.connectionId, ids.b);
      assert.equal(storedB.connected, false);
      assert.equal(storedB.exchanges.length, 0);
      await selectDikidi(ids.a);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.contourStatus, 'Подключён (синтетика)');
      assert.match(dikidi.contourSummary, /отменена/);
      assert.equal(dikidi.contourErrors, 'Отказы синтетического стенда: 1. Последний код: contour_invalid_transition.');

      await noticeAction(page, () => contourToggle.click(), 'Тестовый контур отключён.');
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.contourStatus, 'Не подключён');
      assert.equal(dikidi.contourSubmitDisabled, true);
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.connected, false);
      assert.equal(stored.exchanges.length, 6);
      const disconnectedNotice = await noticeAction(page, () => contourForm.evaluate(form => {
        form.dispatchEvent(new Event('submit', { bubbles:true, cancelable:true }));
      }), 'contour_disconnected');
      assert.match(disconnectedNotice, /Синтетический обмен отклонён: contour_disconnected\./);
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.exchanges.length, 6, 'Disconnected contour must not mutate the synthetic booking');
      assert.equal(stored.errors.length, 2);
      assert.equal(stored.errors.at(-1).code, 'contour_disconnected');
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.contourErrors, 'Отказы синтетического стенда: 2. Последний код: contour_disconnected.');

      await noticeAction(page, () => contourToggle.click(), 'Тестовый контур подключён (изолированный стенд).');
      await runContour('outbound', 'create', 'Eldion → партнёр');
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.match(dikidi.contourSummary, /активна/);
      stored = await page.evaluate(id => JSON.parse(localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`)), ids.a);
      assert.equal(stored.exchanges.length, 7);
      assert.equal(stored.connected, true);
      await page.screenshot({ path:resolve(output, 'connected-390.png'), fullPage:true });

      await page.evaluate(async () => {
        await window.integrationController.setOrganization({ id:window.orgB, current_role:'owner' });
      });
      await page.waitForFunction(() => document.querySelector('#providerIntegrationsState')?.textContent === 'Тестовых настроек: 1 из 2');
      const orgBText = await page.locator('#providerIntegrationsWorkspace').textContent();
      assert.doesNotMatch(orgBText, /studio-1|studio-2|studio-3|provider_timeout|token_expired/);
      const orgBDikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(orgBDikidi.connectionHidden, true);
      assert.equal(orgBDikidi.binding, 'Соединение не выбрано');
      assert.equal(orgBDikidi.state, 'Черновика нет');
      assert.equal(orgBDikidi.contourStatus, 'Нет соединения');
      assert.equal(orgBDikidi.contourToggleDisabled, true);
      assert.match(orgBDikidi.note, /Укажите ID филиала, чтобы сохранить выключенный черновик\. Серверное соединение не включается\./);
      const orgBYclients = await cardSnapshot(page, 'yclients');
      assert.equal(orgBYclients.binding, `ID соединения: ${ids.other}`);
      assert.equal(orgBYclients.errorCount, '1');
      assert.match(orgBYclients.errorList, /network_down/);

      await page.evaluate(async () => {
        await window.integrationController.setOrganization({ id:window.orgA, current_role:'owner' });
      });
      await page.waitForFunction(() => document.querySelector('#providerIntegrationsState')?.textContent === 'Тестовых настроек: 2 из 2');
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.binding, `ID соединения: ${ids.a}`);
      assert.equal(dikidi.contourStatus, 'Подключён (синтетика)');
      assert.match(dikidi.contourSummary, /активна/);
      assert.match(dikidi.contourHistory, /Создание записи/);

      const callsBeforeRole = await configureCount(page);
      await page.evaluate(async () => {
        window.integrationServer.setRole(window.orgA, 'specialist');
        await window.integrationController.setOrganization({ id:window.orgA, current_role:'specialist' });
      });
      assert.equal(await page.locator('#providerIntegrationsDisclosure').isVisible(), false, 'Role loss must hide the integration screen');
      assert.equal(await configureCount(page), callsBeforeRole, 'Role loss must not send writes');
      await page.evaluate(async () => {
        window.integrationServer.setRole(window.orgA, 'admin');
        await window.integrationController.setOrganization({ id:window.orgA, current_role:'admin' });
      });
      await page.locator('#providerIntegrationsWorkspace').waitFor({ state:'visible' });
      assert.equal(await page.locator('#providerIntegrationsDisclosure').isVisible(), true, 'Admin retains access');
      assert.equal(await configureCount(page), callsBeforeRole);
      await selectDikidi(ids.a);
      await page.evaluate(async () => {
        window.integrationServer.setRole(window.orgA, 'owner');
        await window.integrationController.setOrganization({ id:window.orgA, current_role:'owner' });
      });
      await page.waitForFunction(() => document.querySelector('#providerIntegrationsState')?.textContent === 'Тестовых настроек: 2 из 2');

      await selectDikidi(ids.b);
      await page.evaluate(async () => {
        window.integrationController.reset();
        localStorage.setItem(`minuta_provider_test_contour_v145:${window.orgA}:${window.integrationIds.b}`, '{broken');
        await window.integrationController.setOrganization({ id:window.orgA, current_role:'owner' });
      });
      await page.waitForFunction(() => document.querySelector('#providerIntegrationsState')?.textContent === 'Тестовых настроек: 2 из 2');
      const broken = await cardSnapshot(page, 'dikidi');
      assert.equal(broken.binding, `ID соединения: ${ids.b}`);
      assert.equal(broken.contourStatus, 'Стенд недоступен');
      assert.match(broken.contourSummary, /Локальное хранилище недоступно — синтетический обмен заблокирован/);
      assert.equal(broken.contourToggleDisabled, true);
      assert.equal(broken.contourSubmitDisabled, true);
      assert.equal(await page.evaluate(id => localStorage.getItem(`minuta_provider_test_contour_v145:${window.orgA}:${id}`), ids.b), '{broken',
        'Corrupt contour state must not be overwritten');
      await noticeAction(page, () => dikidiDraftButton.click(), 'Черновик уже сохранён.');
      assert.equal(await configureCount(page), callsBeforeRole);
      await selectDikidi(ids.a);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.contourStatus, 'Подключён (синтетика)');
      assert.match(dikidi.contourSummary, /активна/);
      assert.equal((await cardSnapshot(page, 'dikidi')).contourErrors, 'Отказы синтетического стенда: 2. Последний код: contour_disconnected.');

      for (const mode of ['contact', 'script', 'timestamp']) {
        await page.evaluate(modeValue => window.integrationServer.setBadMode(modeValue), mode);
        await page.evaluate(async () => { await window.integrationController.load(); });
        assert.equal(await page.locator('#providerIntegrationsWorkspace').isVisible(), false, `${mode}: unsafe workspace must be rejected`);
        assert.equal(await page.locator('#providerIntegrationsUnavailable').isVisible(), true, `${mode}: unavailable state must be shown`);
        const rejectedText = await page.locator('#paymentProviderPanel').textContent();
        assert.doesNotMatch(rejectedText, FORBIDDEN_TEXT, `${mode}: rejected payload must not be rendered`);
      }
      await page.evaluate(() => window.integrationServer.setBadMode(null));
      await page.evaluate(async () => { await window.integrationController.load(); });
      await page.locator('#providerIntegrationsWorkspace').waitFor({ state:'visible' });
      await selectDikidi(ids.a);
      dikidi = await cardSnapshot(page, 'dikidi');
      assert.equal(dikidi.contourStatus, 'Подключён (синтетика)');
      assert.equal(await configureCount(page), callsBeforeRole, 'Full local scenario must never activate server connections');
      await dikidiAccount.fill('studio-delayed');
      await dikidiDraftButton.click();
      await page.waitForFunction(()=>!!window.resumeSave);
      await page.evaluate(()=>integrationController.setOrganization({id:orgA,current_role:'owner'}));
      assert.equal(await dikidiDraftButton.isDisabled(),true);
      assert.equal(await otherToggle.isEnabled(),true);
      await page.evaluate(()=>{
        document.querySelector('[data-provider-integration-form="dikidi"]').requestSubmit();
        window.resumeSave();
      });
      await page.waitForFunction(()=>!document.querySelector('[data-provider-integration-form="dikidi"] button[type=submit]').disabled);
      assert.equal(await configureCount(page),callsBeforeRole+1);
      assert.equal(await dikidiAccount.inputValue(),'studio-delayed');
      assert.equal(served.length, servedBaseline, 'No external or additional network requests during local scenario');
    }
    console.log(`${width}: integration selection, exact binding, journal window, isolated contour and layout PASS`);
    await page.close();
  }
} finally {
  await browser.close();
}

assert.deepEqual(errors, []);
assert.deepEqual(unexpected, []);
console.log('PrimeTime Pro integrations browser checks passed at 390, 760 and 1440');
