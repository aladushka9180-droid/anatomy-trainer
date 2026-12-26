import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const token = '55555555-5555-4555-8555-555555555555';
const booking = {
  booking_code: 'MIN-2B78AB00', booking_date: '2026-12-18', booking_time: '10:00:00',
  service_name: 'Массаж спины, рук и головы', performer_name: 'Рамиль', duration_minutes: 60,
  price_rub: 3000, status: 'confirmed', reschedule_allowed: false, cancel_allowed: false,
  reschedules_remaining: 0, reschedule_deadline: null, cancel_deadline: null
};
const waitlist = {
  request_code: 'WAIT-1A2B', service_name: 'Массаж спины, рук и головы', performer_name: 'Рамиль',
  location_name: 'Основной филиал', organization_slug: 'org-a', location_id: 'loc-a', service_id: 'svc-a',
  desired_date: '2026-12-19', time_period: 'morning', status: 'waiting'
};
const json = (response, value, status = 200) => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
};
let origin;
const server = createServer(async (request, response) => {
  const url = new URL(request.url, origin);
  if (request.method === 'POST') {
    for await (const _ of request) { /* drain */ }
    const name = url.pathname.split('/').at(-1);
    if (name === 'get_booking_management_v2') return json(response, [booking]);
    if (name === 'get_yookassa_payment_capability') return json(response, { available: false });
    if (name === 'get_minuta_waitlist_request_v111' || name === 'get_waitlist_request') return json(response, [waitlist]);
    if (name === 'event') return json(response, { ok: true });
    return json(response, { message: `unexpected ${name}` }, 500);
  }
  if (url.pathname.endsWith('/auth-config')) return json(response, { ok: true, bot_id: '123456789', connected: true });
  const name = decodeURIComponent(url.pathname).slice(1) || 'index.html';
  if (name === 'config.js') {
    response.setHeader('content-type', 'text/javascript');
    return response.end('window.MINUTA_CONFIG=' + JSON.stringify({ supabaseUrl: origin, supabaseKey: 'synthetic-only' }) + ';');
  }
  try {
    const file = resolve(root, name);
    if (!file.startsWith(resolve(root))) throw new Error('outside');
    response.setHeader('content-type', name.endsWith('.html') ? 'text/html; charset=utf-8' : extname(name) === '.js' ? 'text/javascript; charset=utf-8' : extname(name) === '.css' ? 'text/css; charset=utf-8' : 'image/svg+xml');
    response.end(readFileSync(file));
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
origin = 'http://127.0.0.1:' + server.address().port;
const pw = await import(process.env.PLAYWRIGHT_MODULE || process.env.MINUTA_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE || process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const { chromium } = pw.default || pw;
const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}) });

try {
  for (const width of [390, 1440]) {
    async function open(path, storage = {}) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'Europe/Samara', serviceWorkers: 'block', locale: 'ru-RU' });
      await context.addInitScript(entries => { try { for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value); } catch {} }, storage);
      await context.route('**/*', route => {
        const url = route.request().url();
        if (url.startsWith(origin)) return route.continue();
        if (url.startsWith('https://telegram.org/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.Telegram={Login:{auth:(options)=>options.callback({})}};' });
        return route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.install({ time: new Date('2026-12-17T20:15:00Z') });
      await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
      return { context, page, errors };
    }
    const wait = async (page, selector) => { await page.locator(selector).waitFor({ state: 'visible' }); await page.waitForTimeout(300); };
    const snapshot = page => page.evaluate(() => {
      const style = selector => {
        const element = document.querySelector(selector);
        return element ? getComputedStyle(element) : null;
      };
      const appointment = style('.manage-appointment');
      const danger = style('.manage-danger');
      return {
        theme: document.body.dataset.clientTheme,
        bg: getComputedStyle(document.body).backgroundColor,
        accent: getComputedStyle(document.body).getPropertyValue('--client-accent').trim(),
        statusBg: style('.manage-status')?.backgroundColor,
        appointmentBg: appointment?.backgroundColor,
        dangerBg: danger?.backgroundColor,
        overflow: document.documentElement.scrollWidth > innerWidth
      };
    });

    {
      const { context, page, errors } = await open('/booking.html#token=' + token);
      await wait(page, '#manageContent');
      const info = await snapshot(page);
      assert.equal(info.theme, 'pink-porcelain', `booking ${width}: fresh personal area defaults to pink porcelain`);
      assert.equal(info.bg, 'rgb(255, 245, 248)', `booking ${width}: pink porcelain page background`);
      assert.equal(info.accent, '#c43372', `booking ${width}: pink porcelain accent`);
      assert.equal(info.statusBg, 'rgb(255, 225, 235)', `booking ${width}: confirmed status uses pink accent-soft`);
      assert.equal(info.overflow, false, `booking ${width}: no horizontal overflow`);
      assert.deepEqual(errors, [], `booking ${width}: no page errors`);
      await context.close();
    }
    {
      const { context, page, errors } = await open('/booking.html?theme=warm#token=' + token, {
        'minuta-client-active-presentation-v1': JSON.stringify({ theme: 'warm', savedAt: Date.now() }),
        'minuta-client-personal-presentation-v1': JSON.stringify({ theme_key: 'sage', headline_key: 'massage-time' })
      });
      await wait(page, '#manageContent');
      const info = await snapshot(page);
      assert.equal(info.theme, 'sage', `booking ${width}: explicit personal choice stays respected`);
      assert.equal(info.bg, 'rgb(246, 248, 246)', `booking ${width}: personal sage palette applied`);
      assert.equal(info.overflow, false, `booking ${width}: sage no overflow`);
      assert.deepEqual(errors, [], `booking ${width}: sage no page errors`);
      await context.close();
    }
    {
      const { context, page, errors } = await open('/booking.html?theme=warm#token=' + token, {
        'minuta-client-active-presentation-v1': JSON.stringify({ theme: 'warm', savedAt: Date.now() })
      });
      await wait(page, '#manageContent');
      const info = await snapshot(page);
      assert.equal(info.theme, 'pink-porcelain', `booking ${width}: theme query and legacy active theme do not override the personal pink style`);
      assert.equal(info.overflow, false, `booking ${width}: legacy override no overflow`);
      assert.deepEqual(errors, [], `booking ${width}: legacy override no page errors`);
      await context.close();
    }
    {
      const { context, page, errors } = await open('/waitlist.html?scope=organization#token=' + token);
      await wait(page, '#waitlistManageContent');
      const info = await snapshot(page);
      assert.equal(info.theme, 'pink-porcelain', `waitlist ${width}: fresh waitlist defaults to pink porcelain`);
      assert.equal(info.bg, 'rgb(255, 245, 248)', `waitlist ${width}: pink porcelain page background`);
      assert.equal(info.appointmentBg, 'rgb(255, 232, 240)', `waitlist ${width}: date card uses pink surface-alt`);
      assert.equal(info.dangerBg, 'rgb(255, 232, 240)', `waitlist ${width}: cancel action uses pink surface-alt`);
      assert.equal(info.statusBg, 'rgb(255, 225, 235)', `waitlist ${width}: waiting status uses pink accent-soft`);
      assert.equal(info.overflow, false, `waitlist ${width}: no horizontal overflow`);
      assert.deepEqual(errors, [], `waitlist ${width}: no page errors`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
console.log('Booking/waitlist personal pink theme browser checks passed.');
