import assert from 'node:assert/strict';
import { resolve } from 'node:path';

// Use the unmodified provider entry point. The local fixture supplies every HTTP response,
// including auth. A fixed clock gives us the same 30 days when the test runs next month.
async function installLedger(page, fixture) {
  await page.route('**/config.js*', async (r) => {
    let src = await r.fetch();
    await r.fulfill({
      response: src,
      body: (await src.text()).replace(
        'supabaseUrl:location.origin',
        'statisticsBranchBackendAccepted:true,supabaseUrl:location.origin'
      ),
    });
  });
  await page.route('**/rest/v1/rpc/get_minuta_statistics_branch_candidate*', async (r) => {
    let p = r.request().postDataJSON();
    let x = {
      team: 'get_minuta_team_analytics',
      availability: 'get_minuta_staff_report_availability',
      bookings: 'get_minuta_staff_report_bookings_v97',
      finance: 'get_minuta_finance_screen_v163',
      retention: 'get_minuta_retention_workspace',
      utm: 'get_minuta_utm_funnel_v107',
    }[p.p_source];
    let data = x ? await (await r.fetch({ url: fixture.origin + '/rest/v1/rpc/' + x })).json() : { events: [] };
    if (p.p_source === 'bookings')
      data.bookings = (data.bookings || []).map((b, i) => ({
        ...b,
        status: 'confirmed',
        organization_id: p.p_organization,
        booking_outcomes: {
          visit_status: 'completed',
          payment_method: 'cash',
          amount_rub: 2500,
          completion_source: 'manual',
          actual_duration_minutes: 60,
        },
      }));
    await r.fulfill({
      json: {
        contract: 's10-branch-v1',
        source: p.p_source,
        available: true,
        data,
        next_cursor: null,
        scope: {
          actor_id: '11111111-1111-4111-8111-111111111111',
          role: 'owner',
          organization_id: p.p_organization,
          location_id: p.p_location,
          start: p.p_start,
          end: p.p_end,
          performer_id: p.p_performer,
        },
      },
    });
  });
  await page.route('**/rest/v1/rpc/get_minuta_unposted_visit_payments_v1*', (r) => {
    let a = r.request().postDataJSON();
    return r.fulfill({
      json: {
        schema: 'minuta-unposted-visit-payments-v1',
        organization_id: a.p_organization,
        period: { start: a.p_start, end: a.p_end },
        selected_performer_id: a.p_performer,
        total_count: 0,
        total_minor: 0,
        rows: [],
      },
    });
  });

  const id = (n) => '72727272-7272-4272-8272-' + String(n).padStart(12, '0');
  const cats = ['Аренда', 'Материалы', 'Зарплата', 'Прочее'].map((name, i) => ({
    id: id(i),
    name,
    active: true,
    system_key: ['rent', 'materials', 'salary', 'other'][i],
  }));
  const ledger = [],
    sources = [],
    sales = [];
  const date = (i) => new Date(Date.parse('2026-11-16T08:00:00Z') + 86400000 * i).toISOString();
  function tx(i, n, type, src) {
    const row = {
      id: id(101 + ledger.length),
      occurred_at: date(i),
      operation_type: type,
      source_id: src || id(300 + ledger.length),
      financial_postings: [
        {
          side: n < 0 ? 'credit' : 'debit',
          amount_minor: Math.abs(n) * 100,
          account_id: id(777),
          financial_accounts: { account_type: 'cash', account_class: 'asset' },
        },
      ],
    };
    ledger.push(row);
    return row;
  }
  const receipts = [
    800, 1250, 900, 1650, 1350, 1200, 2050, 2000, 1450, 1700, 2200, 2700, 1850, 1480, 1940, 1650, 2200, 2420, 2950,
    3200, 2780, 2140, 1660, 2510, 2050, 1770, 2090, 2660, 2470,
  ];
  receipts.push(60000 - receipts.reduce((a, b) => a + b, 0));
  for (let i = 0; i < 30; i++) {
    const good = [6, 10, 15, 17, 19, 21, 23, 27].includes(i),
      amount = receipts[i] - (good ? 1500 : 0);
    if (good) {
      const row = tx(i, 1500, 'commercial_sale');
      sales.push({
        id: row.source_id,
        occurred_at: date(i),
        commercial_sale_lines: [
          { item_kind: 'inventory_item', item_name: 'Шампунь', quantity: 1, total_minor: 150000 },
        ],
      });
    }
    if (amount > 0) tx(i, amount, 'visit_service');
  }
  for (let [n, i, amount] of [
    [0, 2, 20000],
    [1, 22, 12000],
    [2, 24, 6000],
    [3, 28, 2000],
    [0, -19, 18000],
    [1, -10, 18000],
  ]) {
    let row = tx(i, -amount, n === 2 ? 'payroll_payment' : 'supplier_expense_payment');
    if (n !== 2)
      sources.push({
        id: id(500 + sources.length),
        expense_source_id: row.source_id,
        payment_transaction_id: row.id,
        category_id: cats[n].id,
        category_name_snapshot: cats[n].name,
        title: cats[n].name + (n === 0 ? ': Кабинет 1' : ''),
        amount_minor: amount * 100,
        performer_id: null,
        location_id: null,
      });
  }
  tx(-10, 51000, 'visit_service');
  assert.equal(receipts[29], 2930);
  await page.route('**/rest/v1/rpc/get_minuta_finance_screen_v163*', async (r) => {
    let d = await (await r.fetch()).json();
    Object.assign(d.summary, {
      services_minor: 750000,
      received_minor: 6000000,
      expense_minor: 4000000,
      net_minor: 2000000,
    });
    Object.assign(d.confidence, {
      result_reliable: true,
      completed_visits: 3,
      payment_marked_visits: 3,
      ledger_posted_visits: 3,
      service_value_known_visits: 3,
    });
    d.categories = cats;
    d.accounts = [{ id: id(777), name: 'Касса', account_type: 'cash' }];
    await r.fulfill({ json: d });
  });
  await page.route('**/rest/v1/rpc/get_minuta_manual_expense_edit_capabilities_v1*', (r) =>
    r.fulfill({ json: { schema: 'minuta-manual-expense-edit-v1', can_edit: true } })
  );
  for (const [table, json] of Object.entries({
    financial_transactions: ledger,
    commercial_sales: sales,
    financial_manual_expenses_v163: sources,
  }))
    await page.route('**/rest/v1/' + table + '?*', (r) =>
      r.request().method() === 'GET' ? r.fulfill({ json }) : r.abort()
    );
}

export async function checkNativeStatistics(browser, output) {
  process.env.NATIVE_CAPTURE_DATE = '2026-12-14';
  const { serveNativeCaptureFixture } = await import('../help/tools/native-capture-fixture.mjs');
  const fixture = await serveNativeCaptureFixture();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    locale: 'ru-RU',
    timezoneId: 'Europe/Samara',
  });
  const errors = [];
  try {
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort()
    );
    await context.routeWebSocket('**/*', (socket) =>
      new URL(socket.url()).host === new URL(fixture.origin).host ? socket.connectToServer() : socket.close()
    );
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
    await installLedger(page, fixture);
    const url = fixture.origin + '/minuta-online-booking/provider.html';
    await page.goto(url);
    await page.locator('#loginEmail').fill(fixture.credentials.email);
    await page.locator('#loginPassword').fill(fixture.credentials.password);
    await page.locator('#loginForm button[type=submit]').click();
    await page.locator('#dashboard').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForLoadState('networkidle');
    await page.goto(url + '?section=analytics', { waitUntil: 'networkidle' });
    const overview = page.locator('#reportFinanceOverview');
    const capture = async (name, fullPage = false) => {
      if (output) await page.screenshot({ path: resolve(output, name + '.png'), fullPage, animations: 'disabled' });
    };
    // Opening the tab can refresh the ledger again after the first balance has painted.
    const ready = () =>
      page.waitForFunction(
        () => {
          const root = document.querySelector('#reportFinanceOverview[aria-busy="false"]');
          const amount = (name) =>
            root?.querySelector('[data-finance-' + name + ']')?.textContent.replace(/\s/g, '');
          return (
            root?.querySelector('.finance-dashboard__dates')?.offsetHeight &&
            amount('profit') === '20000₽' &&
            amount('received') === '60000₽' &&
            amount('expense') === '40000₽' &&
            amount('rent') === '20000₽' &&
            amount('goods') === '8шт.'
          );
        },
        null,
        { timeout: 10000 }
      );
    await ready();
    const visitCard = overview.locator('[data-finance-detail=visit-paid]');
    await visitCard.waitFor({state:'visible', timeout:5000});
    await visitCard.click();
    const paidDetail = page.locator('[data-finance-detail-dialog]');
    assert.match(await paidDetail.innerText(), /Оплачено по визитам/);
    await paidDetail.locator('[data-finance-detail-close]').click();
    for (const width of [390, 320, 760, 1440]) {
      const height = width === 390 ? 844 : width === 320 ? 720 : 1100;
      await page.setViewportSize({ width, height });
      if (!(await overview.isVisible())) await page.locator('#reportTabOverview').click();
      await ready();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.evaluate(() => document.fonts.ready);
      await capture('final-' + width + '-overview');
      if (width === 390 || width === 1440) await capture('full-' + width, true);
      await ready();
      const geometry = await overview.evaluate((node) => {
        const rect = (selector) => node.querySelector(selector).getBoundingClientRect();
        const nav = document.querySelector('.provider-mobile-nav')?.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          top: rect('.finance-dashboard__movement').top,
          balanceTop: rect('[data-finance-detail=visit-paid]').top,
          balanceBottom: rect('[data-finance-detail=profit]').bottom,
          receivedTop: rect('[data-finance-detail=received]').top,
          bottom: rect('.finance-dashboard__dates').bottom,
          nav: nav?.height ? nav.top : innerHeight,
          clipped: [...node.querySelectorAll('button,strong')]
            .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.textContent.slice(0, 40)),
        };
      });
      console.log(width, geometry);
      assert.ok(geometry.overflow <= 1, 'No horizontal overflow');
      assert.deepEqual(geometry.clipped, []);
      assert.equal(geometry.balanceTop === geometry.receivedTop, width >= 710, 'Responsive balance row');
      assert.ok(geometry.balanceBottom > geometry.balanceTop && (width >= 710 || geometry.balanceBottom <= geometry.receivedTop));
      if (width === 390) {
        assert.ok(geometry.bottom + 16 <= geometry.nav, 'Leave space between chart dates and phone navigation');
        await overview.locator('[data-finance-detail=rent]').first().click();
        const detail = page.locator('[data-finance-detail-dialog]');
        await detail.waitFor({ state: 'visible' });
        await capture('final-390-detail');
        await detail.locator('[data-finance-edit-expense]').first().click({ timeout: 5000 });
        await page.locator('#financeExpenseTitle').waitFor({ state: 'visible' });
        await capture('final-390-edit');
        await page.keyboard.press('Escape');
        if (await detail.isVisible()) await page.keyboard.press('Escape');
        await overview
          .locator('[data-finance-overview-categories]')
          .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await capture('final-390-costs');
      }
      if (width === 390 || width === 1440)
        for (const tab of ['Money', 'Clients', 'Team']) {
          await page.locator('#reportTab' + tab).click();
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
          await capture('final-' + width + '-' + tab.toLowerCase());
        }
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    fixture.server.closeAllConnections();
    await new Promise((resolve) => fixture.server.close(resolve));
  }
}
