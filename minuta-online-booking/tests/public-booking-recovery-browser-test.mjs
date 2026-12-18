import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Full, unmodified app.js, real index DOM, browser storage and Supabase SDK.
// Only transport/catalog data are fixtures. No production, SQL concurrency or
// installed-PWA claim: optional group/Telegram/SW bootstraps are out of scope.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = process.env.MINUTA_PUBLIC_BOOKING_SOURCE || resolve(root, 'app.js');
const source = readFileSync(sourcePath);
const originalHtml = readFileSync(resolve(root, 'index.html'), 'utf8');
const html = originalHtml.replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>[\s\S]*?<\/script>/gi,
  (tag, src) => /^(?:vendor\/supabase[^/]*\.js|theme-catalog\.js|config\.js|app\.js)(?:\?|$)/.test(src) ? tag : '');
assert.ok(html.includes('id="bookingForm"') && html.includes('src="app.js'), 'Real form and app must remain');
const { chromium } = await import(process.env.MINUTA_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const ids = {
  org:'11111111-1111-4111-8111-111111111111', service:'22222222-2222-4222-8222-222222222222',
  a:'33333333-3333-4333-8333-333333333333', b:'44444444-4444-4444-8444-444444444444',
  token:'55555555-5555-4555-8555-555555555555', performer:'66666666-6666-4666-8666-666666666666'
};
const businessParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
  timeZone:'Europe/Samara', year:'numeric', month:'2-digit', day:'2-digit'
}).formatToParts(new Date()).map(part => [part.type, part.value]));
const day = new Date(Date.UTC(Number(businessParts.year), Number(businessParts.month) - 1, Number(businessParts.day) + 1))
  .toISOString().slice(0, 10);
const attemptKey = 'minuta-booking-attempt-v1';
const canonical = value => JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
let scenario;
let origin;
const unexpected = [];
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.webp':'image/webp', '.png':'image/png', '.woff2':'font/woff2', '.webmanifest':'application/manifest+json' };
function json(res, value, status = 200) {
  res.writeHead(status, { 'content-type':'application/json', 'cache-control':'no-store' });
  res.end(JSON.stringify(value));
}
function rpc(name, args, res) {
  scenario.calls.push({ name, args });
  if (name === 'get_public_minuta_catalog_v5' || name === 'get_public_minuta_catalog_v4') return json(res, {
    organization:{ id:ids.org, name:'Изолированная студия' }, resource_scheduling:true,
    branch_shift_scheduling:true,
    locations:[{ id:ids.a, name:'Филиал A', is_primary:true }, { id:ids.b, name:'Филиал B' }],
    services:[{ id:ids.service, performer_id:ids.performer, name:'Тестовая услуга', duration_minutes:60,
      price_rub:1000, location_ids:[ids.a, ids.b], performer_profiles:{ display_name:'Тестовый мастер' } }]
  });
  if (name === 'get_public_service_cards_v159') return json(res, [{
    service_id:ids.service,
    short_description:'Короткое описание тестовой услуги',
    important_note:'Тестовая памятка перед визитом',
    highlights:['Проверенный сценарий'],
    total_reviews:0
  }]);
  if (name === 'get_public_minuta_available_slots_v101') return json(res,
    scenario.busy ? [] : scenario.todaySlots ? [...['10:00','15:00','16:00','16:15','19:00'].map(time=>({booking_date:'2026-09-08',booking_time:time+':00'})),{booking_date:'2026-09-09',booking_time:'10:00:00'}] : [{ booking_date:day, booking_time:'10:00:00' }]);
  if (name === 'book_minuta_appointment') {
    scenario.creates.push(args);
    const previous = scenario.ledger.get(args.p_request_id);
    if (previous) {
      if (previous.payload !== canonical(args)) return json(res, { code:'P0001', message:'request_conflict' }, 400);
      if (scenario.outage) { res.destroy(); return; }
      return json(res, previous.result);
    }
    // Do not hide accidental new nonces behind a permissive dedupe mock.
    if (scenario.busy) return json(res, { code:'P0001', message:'slot_unavailable' }, 400);
    assert.equal(args.p_location, ids.b, 'The first visit must belong to non-primary B');
    const result = [{ booking_code:'NATIVE-BOOKING', manage_token:ids.token }];
    scenario.ledger.set(args.p_request_id, { payload:canonical(args), result });
    scenario.busy = true;
    // Commit is durable in this process; only the HTTP response is lost.
    res.destroy();
    return;
  }
  if (name === 'get_booking_management') return json(res, [{ booking_code:'NATIVE-BOOKING',
    status:'confirmed', booking_date:day, booking_time:'10:00:00', service_name:'Тестовая услуга',
    performer_name:'Тестовый мастер', duration_minutes:60 }]);
  if (name === 'get_public_booking_reviews' || name === 'bootstrap_client_access') return json(res, []);
  if (name === 'restore_client_session') return json(res, scenario.sessionActive ? [{ normalized_phone:'+79990000000', session_expires_at:'2027-01-01T00:00:00Z' }] : []);
  if (name === 'bootstrap_client_identity_session') return json(res, scenario.initialBootstrap || [{ session_token:null, session_expires_at:null, error_code:'client_identity_not_linked' }]);
  if (name === 'bootstrap_client_identity_session_from_booking') return json(res, scenario.linkBootstrap || [{ session_token:'c'.repeat(64), session_expires_at:'2099-01-01T00:00:00Z', error_code:null }]);
  if (name === 'get_client_bookings_v3' || name === 'get_client_bookings_v2' || name === 'get_client_bookings') return json(res, []);
  if (name === 'get_yookassa_payment_capability') return json(res, { available:false });
  if (['track_public_booking_funnel_event', 'upsert_public_booking_presence', 'record_minuta_booking_legal_acceptance_v110', 'set_minuta_booking_client_timezone'].includes(name)) return json(res, true);
  unexpected.push(`RPC ${name}`);
  return json(res, { message:`Unexpected fixture RPC ${name}` }, 500);
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin);
    if (url.pathname === '/auth/v1/settings') return json(res,{external:{phone:false}});
    if (req.method === 'POST' && url.pathname === '/auth/v1/logout') {
      for await (const part of req) {}
      scenario.logoutCalls++;
      res.writeHead(204); res.end(); return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/rest/v1/rpc/')) {
      const parts = []; for await (const part of req) parts.push(part);
      return rpc(url.pathname.split('/').at(-1), JSON.parse(Buffer.concat(parts).toString()), res);
    }
    if (url.pathname === '/functions/v1/telegram-client-notify/event') return json(res, { ok:true });
    if (req.method === 'POST' && url.pathname === '/functions/v1/vk-client-session') {
      const parts = []; for await (const part of req) parts.push(part);
      const body = JSON.parse(Buffer.concat(parts).toString());
      scenario.vkCalls.push({ body, apikey:String(req.headers.apikey || '') });
      const reply = typeof scenario.vkResponse === 'function' ? scenario.vkResponse(body) : scenario.vkResponse;
      return json(res, reply || { error_code:'invalid_request' }, scenario.vkStatus || 200);
    }
    if (req.method !== 'GET') throw new Error(`Unexpected method ${req.method}`);
    const pathname = decodeURIComponent(url.pathname);
    if (!pathname.startsWith('/minuta-online-booking/') || pathname.includes('\\') || pathname.split('/').includes('..')) throw new Error('Disallowed URL');
    const relative = pathname.slice('/minuta-online-booking/'.length) || 'index.html';
    const target = resolve(root, relative);
    if (!target.startsWith(root + sep)) throw new Error('Path escapes fixture root');
    if (relative === 'config.js') {
      res.writeHead(200, { 'content-type':'text/javascript' });
      return res.end(`window.MINUTA_CONFIG=${JSON.stringify({ supabaseUrl:origin, supabaseKey:'fixture-anon-key', defaultOrganizationSlug:'studio', socialAuthProviders:{ telegram:true, google:true, vk:false, yandex:false } })};`);
    }
    const body = relative === 'index.html' ? html : relative === 'app.js' ? source : readFileSync(target);
    res.writeHead(200, { 'content-type':relative === 'index.html' ? 'text/html; charset=utf-8' : mime[extname(target)] || 'application/octet-stream', 'cache-control':'no-store' });
    res.end(body);
  } catch (error) {
    unexpected.push(`${req.method} ${req.url}: ${error.message}`);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const failures = [];
async function fixture({ busy = false } = {}) {
  scenario = { busy, outage:true, calls:[], creates:[], ledger:new Map(), vkCalls:[], vkResponse:null, vkStatus:200, sessionActive:false, initialBootstrap:null, linkBootstrap:null, logoutCalls:0 };
  const context = await browser.newContext({ serviceWorkers:'block', viewport:{ width:1100, height:900 }, reducedMotion:'reduce' });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    unexpected.push(`External ${route.request().url()}`);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/minuta-online-booking/index.html?org=studio`);
  await page.locator(`[data-service="${ids.service}"]`).waitFor();
  return { page, context, errors, model:scenario };
}
async function chooseSlot(page) {
  await page.locator('#locationSelect').selectOption(ids.b);
  await page.locator(`[data-service="${ids.service}"]`).click();
  await page.locator(`[data-date="${day}"]`).click();
  await page.locator('[data-time="10:00"]').click();
}
async function contacts(page, name = 'Ирина') {
  await page.locator('#clientName').fill(name);
  await page.locator('#clientPhone').fill('+79990000000');
  await page.locator('#dataConsent').check();
}
async function loseReply(page, model) {
  await chooseSlot(page); await contacts(page);
  await page.locator('#submitBooking').click();
  await page.waitForFunction(() => !document.querySelector('#submitBooking').disabled && !document.querySelector('#formError').hidden);
  assert.equal(model.ledger.size, 1);
  // The shipped SDK retries transport failures itself. Preserve that behavior:
  // every automatic wire retry must keep the very same immutable request.
  assert.ok(model.creates.length >= 1);
  for (const request of model.creates) assert.deepEqual(request, model.creates[0]);
  model.initialWireCount = model.creates.length;
  assert.equal(await page.locator('#success').evaluate(el => el.hidden), true);
  assert.equal(await page.locator('#clientName').evaluate(el => el.readOnly), true);
  const saved = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), attemptKey);
  assert.deepEqual(Object.keys(saved).sort(), ['fingerprint', 'requestId', 'scope']);
  assert.ok(!JSON.stringify(saved).includes('Ирина') && !JSON.stringify(saved).includes('79990000000') && !JSON.stringify(saved).includes(ids.token));
  return saved;
}
async function reload(page) {
  scenario.outage = false;
  await page.reload();
  await page.locator('#bookingForm.active').waitFor();
  assert.equal(await page.locator('#clientName').inputValue(), '');
  assert.equal(await page.locator('#clientPhone').inputValue(), '');
  assert.match(await page.locator('#summary').innerText(), /Филиал B/);
  assert.match(await page.locator('#summary').innerText(), /10:00/);
}
const VK_FLOW_KEY = 'minuta-social-auth-flow-v1';
const VK_LINK_KEY = 'minuta-client-link-token-v1';
const VK_SESSION_KEY = 'minuta-client-session-v1';
const VK_VERIFIER = 'VKverifier_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh';
const VK_STATE = 'vkstate_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const VK_LINK = '77777777-7777-4777-8777-777777777777';
const vkPayloadQuery = payload => `?payload=${encodeURIComponent(JSON.stringify(payload))}`;
async function openVkCallback(page, { query, link = '' } = {}) {
  await page.evaluate(({ flowKey, linkKey, flow, link }) => {
    sessionStorage.setItem(flowKey, JSON.stringify(flow));
    if (link) sessionStorage.setItem(linkKey, link);
  }, { flowKey:VK_FLOW_KEY, linkKey:VK_LINK_KEY, link, flow:{ provider:'vk', mode:'client-login', startedAt:Date.now(), verifier:VK_VERIFIER, state:VK_STATE } });
  await page.goto(`${origin}/minuta-online-booking/my-bookings.html${query}`);
}
const SOCIAL_LINK = '88888888-8888-4888-8888-888888888888';
const STALE_SOCIAL_LINK = '99999999-9999-4999-8999-999999999999';
async function seedSocialUser(page, identityProvider = 'custom:telegram') {
  await page.evaluate(({ flowKey, identityProvider }) => {
    const key = `sb-${location.hostname.split('.')[0]}-auth-token`;
    localStorage.setItem(key, JSON.stringify({
      access_token:'fixture-access-token', token_type:'bearer', expires_in:31536000,
      expires_at:Math.floor(Date.now() / 1000) + 31536000, refresh_token:'fixture-refresh-token',
      user:{ id:'fixture-social-user', aud:'authenticated', role:'authenticated', email:'client@example.test', identities:[{ provider:identityProvider, id:'fixture-identity' }] }
    }));
    sessionStorage.setItem(flowKey, JSON.stringify({ provider:'telegram', mode:'client-login', startedAt:Date.now() }));
  }, { flowKey:VK_FLOW_KEY, identityProvider });
}
const cases = [
  ...[390,760,1440].map(width => [`past-hour visibility at ${width}px`, async ({page, model}) => {
    model.todaySlots = true;
    await page.setViewportSize({width,height:900});
    await page.clock.setFixedTime(new Date('2026-09-08T11:30:00Z'));
    await page.reload();
    await page.locator(`[data-service="${ids.service}"]`).click();
    await page.locator('#timeHours [data-time="16:00"]').waitFor();
    assert.equal(await page.locator('#timeHours button').filter({hasText:'15:00'}).count(),process.env.MINUTA_EXPECT_PAST_HOURS ? 1 : 0);
    assert.equal(await page.locator('#timeHours [data-time="16:00"]').isEnabled(),true);
    assert.equal(await page.locator('#times [data-time="16:15"]').count(),1,'Non-round future time remains available');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    if(process.env.MINUTA_AUDIT_SCREENSHOTS)await page.screenshot({path:resolve(process.env.MINUTA_AUDIT_SCREENSHOTS,`past-hours-${process.env.MINUTA_EXPECT_PAST_HOURS?'before':'after'}-${width}.png`),fullPage:true});
    await page.locator('[data-date="2026-09-09"]').click();
    assert.equal(await page.locator('#timeHours [data-time="10:00"]').isEnabled(),true,'Future day morning must not be filtered');
    assert.equal(model.creates.length,0);
  }]),
  ...[390,760,1440].map(width => [`public route clarity at ${width}px`, async ({page, model}) => {
    await page.setViewportSize({width,height:900});
    const capture = async name => { if(process.env.MINUTA_AUDIT_SCREENSHOTS) await page.screenshot({path:resolve(process.env.MINUTA_AUDIT_SCREENSHOTS,`public-after-${width}-${name}.png`),fullPage:true}); };
    await capture('services');
    await page.locator('[data-service-info]').click();
    await page.locator('#serviceDetailsDialog').waitFor({state:'visible'});
    assert.equal(await page.locator('.step.active').getAttribute('data-step'),'1','Reading details must not select a service');
    await capture('details');
    await page.locator('[data-choose-service-details]').click();
    await page.locator('#availabilityHint').waitFor({state:'visible'});
    assert.equal(await page.locator('.client-hero').isVisible(),false);
    assert.match(await page.locator('[data-suggested-date]').innerText(),/Выбрать/);
    assert.match(await page.locator('body').innerText(),/по Самаре/);
    await capture('times');
    await page.locator('[data-suggested-date]').click();
    await page.locator('#bookingForm.active').waitFor();
    assert.equal(await page.locator('.client-hero').isVisible(),false);
    await capture('contacts');
    assert.equal(model.creates.length,0,'Read-only route must not submit');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.goto(`${origin}/minuta-online-booking/my-bookings.html`);
    await page.locator('#clientLoginCard').waitFor();
    assert.equal(await page.locator('#clientSmsLoginForm').count(),0,'SMS login form must be removed');
    assert.equal(await page.locator('#legacyClientLogin').count(),0,'Personal-code login must be removed');
    assert.equal(await page.locator('#clientLoginForm').count(),0,'Personal-code form must be removed');
    const socialMethods = page.locator('.client-social-auth-buttons');
    assert.equal(await socialMethods.isVisible(),true,'Configured social methods must be available');
    assert.equal(await socialMethods.locator('[data-social-auth-provider="telegram"]').isVisible(),true,'Telegram login must be offered');
    assert.equal(await socialMethods.locator('[data-social-auth-provider="google"]').isVisible(),true,'Gmail login must be offered');
    assert.equal(await socialMethods.locator('[data-social-auth-provider="vk"]').count(),0,'VK login button must be removed');
    assert.doesNotMatch(await page.locator('#clientLoginCard').innerText(),/SMS|личный код/i,'Code wording must not appear on the login screen');
    await page.locator('.client-access-help summary').click();
    assert.match(await page.locator('.client-access-help').innerText(),/Не создавайте повторную запись/);
    await capture('lost-code');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }]),
  ['lost committed reply → native reload → occupied slot → same nonce', async ({ page, model }) => {
    const original = await loseReply(page, model);
    await reload(page);
    const restoredLocation = await page.locator('#locationSelect').inputValue();
    await contacts(page);
    assert.equal(await page.locator('#submitBooking').isDisabled(), false, 'Own occupied slot must not block resolution');
    await page.locator('#submitBooking').click();
    await page.locator('#success').waitFor({ state:'visible' });
    assert.equal(model.creates.length, model.initialWireCount + 1);
    assert.equal(model.ledger.size, 1);
    assert.deepEqual(model.creates.at(-1), model.creates[0]);
    assert.equal(model.creates.at(-1).p_request_id, original.requestId);
    assert.equal(new Set(model.creates.map(item => item.p_request_id)).size, 1);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), attemptKey), null);
    assert.match(await page.locator('#successDetails').innerText(), /Тестовая услуга/);
    // Keep this real-DOM assertion even if a legacy render order makes it RED.
    assert.equal(restoredLocation, ids.b, 'Visible branch selector must agree with restored B scope and summary');
  }],
  ['changed contacts after reload cannot allocate a replacement nonce', async ({ page, model }) => {
    const original = await loseReply(page, model);
    await reload(page); await contacts(page, 'Другое имя');
    await page.locator('#submitBooking').click();
    await page.waitForFunction(() => document.querySelector('#formError').textContent.includes('исходную запись') && !document.querySelector('#submitBooking').disabled);
    assert.equal(model.creates.length, model.initialWireCount);
    assert.equal(model.ledger.size, 1);
    assert.equal(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).requestId, attemptKey), original.requestId);
    assert.equal(await page.locator('#success').evaluate(el => el.hidden), true);
  }],
  ['fresh visitor cannot submit an occupied slot without an unresolved attempt', async ({ page, model }) => {
    await page.locator('#locationSelect').selectOption(ids.b);
    await page.locator(`[data-service="${ids.service}"]`).click();
    await page.locator('#noTimes').waitFor({ state:'visible' });
    assert.equal(await page.locator('[data-time]:not(:disabled)').count(), 0);
    assert.equal(await page.locator('#submitBooking').isDisabled(), true);
    assert.equal(model.creates.length, 0);
    assert.equal(model.ledger.size, 0);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), attemptKey), null);
  }, { busy:true }],
  ['VK callback payload exchanges code and opens linked bookings', async ({ page, model }) => {
    model.sessionActive = true;
    model.vkResponse = { session_token:'a'.repeat(64), session_expires_at:'2027-01-01T00:00:00Z', error_code:null };
    await openVkCallback(page, { query:vkPayloadQuery({ code:'vk-code-1', state:VK_STATE, type:'code_v2', device_id:'vk-device-1' }), link:VK_LINK });
    await page.locator('#clientBookingsCard').waitFor({ state:'visible' });
    assert.equal(model.vkCalls.length, 1);
    assert.equal(model.vkCalls[0].apikey, 'fixture-anon-key');
    assert.equal(model.vkCalls[0].body.code, 'vk-code-1');
    assert.equal(model.vkCalls[0].body.device_id, 'vk-device-1');
    assert.equal(model.vkCalls[0].body.code_verifier, VK_VERIFIER);
    assert.equal(model.vkCalls[0].body.manage_token, VK_LINK);
    assert.ok(model.vkCalls[0].body.device_name.length > 0 && model.vkCalls[0].body.device_name.length <= 120);
    const state = await page.evaluate(({ flowKey, linkKey, sessionKey }) => ({
      flow:sessionStorage.getItem(flowKey), link:sessionStorage.getItem(linkKey), session:sessionStorage.getItem(sessionKey), search:location.search, hash:location.hash
    }), { flowKey:VK_FLOW_KEY, linkKey:VK_LINK_KEY, sessionKey:VK_SESSION_KEY });
    assert.equal(state.flow, null);
    assert.equal(state.link, null);
    assert.equal(state.session, 'a'.repeat(64));
    assert.equal(state.search, '');
    assert.equal(state.hash, '');
    assert.equal(await page.locator('#clientLoginCard').isVisible(), false);
    assert.equal(await page.locator('#clientLinkHelp').evaluate(el => el.hidden), true);
    assert.match(await page.locator('#clientAccountPhone').innerText(), /\+7 \(999\) 000-00-00/);
  }],
  ['VK callback direct params also complete login', async ({ page, model }) => {
    model.sessionActive = true;
    model.vkResponse = { session_token:'b'.repeat(64), session_expires_at:'2027-01-01T00:00:00Z', error_code:null };
    await openVkCallback(page, { query:`?code=vk-code-2&state=${VK_STATE}&device_id=555&type=code_v2` });
    await page.locator('#clientBookingsCard').waitFor({ state:'visible' });
    assert.equal(model.vkCalls.length, 1);
    assert.equal(model.vkCalls[0].body.code, 'vk-code-2');
    assert.equal(model.vkCalls[0].body.device_id, '555');
    assert.equal(model.vkCalls[0].body.manage_token, null);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_SESSION_KEY), 'b'.repeat(64));
    assert.equal(await page.evaluate(() => location.search), '');
  }],
  ['VK callback with foreign state is rejected without a server exchange', async ({ page, model }) => {
    await openVkCallback(page, { query:vkPayloadQuery({ code:'vk-code-3', state:'vkstate_FOREIGN_0123456789ABCDEFGHIJKLMNOPQRSTUV', type:'code_v2', device_id:'dev-3' }) });
    await page.locator('#clientSocialAuthError').waitFor({ state:'visible' });
    assert.equal(model.vkCalls.length, 0);
    assert.match(await page.locator('#clientSocialAuthError').innerText(), /Не удалось войти через VK/);
    assert.equal(await page.locator('#clientLoginCard').isVisible(), true);
    const state = await page.evaluate(({ flowKey, sessionKey }) => ({ flow:sessionStorage.getItem(flowKey), session:sessionStorage.getItem(sessionKey), search:location.search }), { flowKey:VK_FLOW_KEY, sessionKey:VK_SESSION_KEY });
    assert.equal(state.flow, null);
    assert.equal(state.session, null);
    assert.equal(state.search, '');
  }],
  ['VK login without a booking link shows link help instead of a session', async ({ page, model }) => {
    model.vkResponse = { session_token:null, session_expires_at:null, error_code:'client_identity_not_linked' };
    await openVkCallback(page, { query:vkPayloadQuery({ code:'vk-code-4', state:VK_STATE, type:'code_v2', device_id:'dev-4' }) });
    await page.locator('#clientLinkHelp').waitFor({ state:'visible' });
    assert.equal(model.vkCalls.length, 1);
    assert.equal(model.vkCalls[0].body.manage_token, null);
    assert.equal(await page.locator('#clientSocialAuthError').evaluate(el => el.hidden), true);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_SESSION_KEY), null);
    assert.match(await page.locator('#clientLinkHelp').innerText(), /ещё не связан с записями/);
  }],
  ['VK login conflict with another linked profile is reported', async ({ page, model }) => {
    model.vkResponse = { session_token:null, session_expires_at:null, error_code:'client_identity_conflict' };
    await openVkCallback(page, { query:vkPayloadQuery({ code:'vk-code-5', state:VK_STATE, type:'code_v2', device_id:'dev-5' }), link:VK_LINK });
    await page.locator('#clientSocialAuthError').waitFor({ state:'visible' });
    assert.match(await page.locator('#clientSocialAuthError').innerText(), /уже связан с другим/);
    assert.equal(model.vkCalls.length, 1);
    assert.equal(model.vkCalls[0].body.manage_token, VK_LINK);
    assert.equal(await page.locator('#clientLinkHelp').evaluate(el => el.hidden), true);
    assert.equal(await page.locator('#clientBookingsCard').evaluate(el => el.hidden), true);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_SESSION_KEY), null);
  }],
  ['VK exchange outage shows a retry message without saving a session', async ({ page, model }) => {
    model.vkStatus = 500;
    model.vkResponse = { error_code:'server_error' };
    await openVkCallback(page, { query:vkPayloadQuery({ code:'vk-code-6', state:VK_STATE, type:'code_v2', device_id:'dev-6' }) });
    await page.locator('#clientSocialAuthError').waitFor({ state:'visible' });
    assert.match(await page.locator('#clientSocialAuthError').innerText(), /Не удалось войти через VK/);
    assert.equal(model.vkCalls.length, 1);
    assert.equal(await page.locator('#clientLoginCard').isVisible(), true);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_SESSION_KEY), null);
  }],
  ['signed-in Telegram client links bookings inline without leaving the page', async ({ page, model }) => {
    await seedSocialUser(page);
    model.sessionActive = true;
    await page.setViewportSize({ width:390, height:900 });
    await page.goto(`${origin}/minuta-online-booking/my-bookings.html?social_auth=1`);
    await page.locator('#clientLinkHelp').waitFor({ state:'visible' });
    assert.match(await page.locator('#clientLinkHelp').innerText(), /ещё не связан с записями/);
    assert.match(await page.locator('#clientLoginIntro').innerText(), /Вы вошли/);
    assert.equal(await page.locator('.client-social-auth-buttons').isVisible(), false, 'Already signed-in client must not be sent through OAuth again');
    assert.equal(await page.locator('#clientSocialSwitch').isVisible(), true);
    assert.equal(await page.locator('#clientLinkInput').isVisible(), true);
    assert.equal(model.calls.filter(call => call.name === 'bootstrap_client_identity_session').length, 1);
    assert.equal(model.calls.filter(call => call.name === 'bootstrap_client_identity_session_from_booking').length, 0);
    for (const width of [390, 760, 1440]) {
      await page.setViewportSize({ width, height:900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `inline link form must fit ${width}px`);
    }
    await page.setViewportSize({ width:390, height:900 });
    if (process.env.MINUTA_AUDIT_SCREENSHOTS) await page.screenshot({ path:resolve(process.env.MINUTA_AUDIT_SCREENSHOTS, 'client-link-form-390.png'), fullPage:true });
    await page.locator('#clientLinkInput').fill(`https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/booking.html#token=${SOCIAL_LINK.toUpperCase()}`);
    await page.locator('#clientBookingsCard').waitFor({ state:'visible' });
    const linkCalls = model.calls.filter(call => call.name === 'bootstrap_client_identity_session_from_booking');
    assert.equal(linkCalls.length, 1, 'Pasting one valid link links once');
    assert.equal(linkCalls[0].args.p_manage_token, SOCIAL_LINK);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_SESSION_KEY), 'c'.repeat(64));
    assert.equal(await page.locator('#clientLoginCard').isVisible(), false);
    assert.equal(await page.locator('#clientLinkHelp').isVisible(), false);
    assert.match(await page.locator('#clientAccountPhone').innerText(), /\+7 \(999\) 000-00-00/);
    assert.equal(new URL(page.url()).pathname.endsWith('/my-bookings.html'), true, 'Link happens inline without navigation');
    if (process.env.MINUTA_AUDIT_SCREENSHOTS) await page.screenshot({ path:resolve(process.env.MINUTA_AUDIT_SCREENSHOTS, 'client-link-form-linked-390.png'), fullPage:true });
  }],
  ['signed-in client gets inline guidance for invalid, conflicting and stale links', async ({ page, model }) => {
    await seedSocialUser(page);
    await page.goto(`${origin}/minuta-online-booking/my-bookings.html?social_auth=1`);
    await page.locator('#clientLinkHelp').waitFor({ state:'visible' });
    await page.locator('#clientLinkInput').fill('просто текст без ссылки');
    await page.locator('#clientLinkSubmit').click();
    await page.locator('#clientLinkError').waitFor({ state:'visible' });
    assert.match(await page.locator('#clientLinkError').innerText(), /Не похоже на ссылку/);
    assert.equal(await page.locator('#clientLinkInput').evaluate(el => el === document.activeElement), true);
    assert.equal(model.calls.filter(call => call.name === 'bootstrap_client_identity_session_from_booking').length, 0);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_SESSION_KEY), null);
    model.linkBootstrap = [{ session_token:null, session_expires_at:null, error_code:'client_identity_conflict' }];
    await page.locator('#clientLinkInput').fill(`https://example.test/booking.html#token=${SOCIAL_LINK}`);
    await page.waitForFunction(() => /уже связан с другим/.test(document.querySelector('#clientLinkError').textContent));
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_SESSION_KEY), null);
    assert.equal(await page.locator('#clientLinkHelp').isVisible(), true);
    assert.equal(await page.locator('#clientSocialSwitch').isVisible(), true);
  }],
  ['stale personal link is replaced inline by a fresh pasted link', async ({ page, model }) => {
    await seedSocialUser(page);
    model.sessionActive = true;
    model.linkBootstrap = [{ session_token:null, session_expires_at:null, error_code:'booking_unavailable' }];
    await page.goto(`${origin}/minuta-online-booking/my-bookings.html?link=${STALE_SOCIAL_LINK}`);
    await page.locator('#clientLinkHelp').waitFor({ state:'visible' });
    await page.waitForFunction(() => /больше не действует/.test(document.querySelector('#clientLinkError').textContent));
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_LINK_KEY), null, 'Stale link must not stick in the tab');
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).has('link')), false, 'Stale link must be removed from the address');
    model.linkBootstrap = null;
    await page.locator('#clientLinkInput').fill(`https://example.test/booking.html?token=${SOCIAL_LINK}`);
    await page.locator('#clientBookingsCard').waitFor({ state:'visible' });
    const linkCalls = model.calls.filter(call => call.name === 'bootstrap_client_identity_session_from_booking');
    assert.equal(linkCalls.length, 2);
    assert.equal(linkCalls[0].args.p_manage_token, STALE_SOCIAL_LINK);
    assert.equal(linkCalls[1].args.p_manage_token, SOCIAL_LINK);
  }],
  ['valid personal link signs in a linked social client without extra clicks', async ({ page, model }) => {
    await seedSocialUser(page);
    model.sessionActive = true;
    await page.goto(`${origin}/minuta-online-booking/my-bookings.html?link=${SOCIAL_LINK}`);
    await page.locator('#clientBookingsCard').waitFor({ state:'visible' });
    assert.equal(model.calls.filter(call => call.name === 'bootstrap_client_identity_session_from_booking').length, 1);
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).has('link')), false);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), VK_LINK_KEY), null);
  }],
  ['signed-in client can switch social account and return to login methods', async ({ page, model }) => {
    await seedSocialUser(page);
    await page.goto(`${origin}/minuta-online-booking/my-bookings.html?social_auth=1`);
    await page.locator('#clientLinkHelp').waitFor({ state:'visible' });
    await page.locator('#clientSocialSwitch').click();
    await page.locator('.client-social-auth-buttons').waitFor({ state:'visible' });
    assert.equal(await page.locator('#clientSocialSwitch').isVisible(), false);
    assert.equal(await page.locator('#clientLinkHelp').isVisible(), false);
    assert.equal(await page.locator('#clientLoginCard').isVisible(), true);
    assert.match(await page.locator('#clientLoginIntro').innerText(), /Войдите через Telegram или Gmail/);
    assert.equal(model.logoutCalls, 1);
    assert.equal(await page.evaluate(() => localStorage.getItem(`sb-${location.hostname.split('.')[0]}-auth-token`)), null);
    assert.equal(await page.locator('.client-social-auth-buttons [data-social-auth-provider="telegram"]').isVisible(), true);
  }]
];
try {
  browser = await chromium.launch({ headless:true, ...(process.env.MINUTA_CHROME_PATH ? {executablePath:process.env.MINUTA_CHROME_PATH} : process.env.BROWSER_CHANNEL ? { channel:process.env.BROWSER_CHANNEL } : {}) });
  for (const [name, run, options] of cases) {
    let f;
    try {
      f = await fixture(options);
      await run(f);
      assert.deepEqual(f.errors, [], 'No unhandled app errors');
      assert.deepEqual(unexpected, [], 'No unmocked or external traffic');
      console.log(`PASS ${name}`);
    } catch (error) {
      failures.push(name);
      console.error(`FAIL ${name}\n${error.stack}`);
      if (f) console.error('Fixture diagnostic:', JSON.stringify({ creates:f.model.creates.length, ledger:f.model.ledger.size,
        rpc:f.model.calls.map(call => call.name), dom:await f.page.evaluate(() => ({
          error:document.querySelector('#formError')?.textContent, disabled:document.querySelector('#submitBooking')?.disabled,
          success:document.querySelector('#success')?.hidden===false, name:document.querySelector('#clientName')?.value,
          phone:document.querySelector('#clientPhone')?.value, consent:document.querySelector('#dataConsent')?.checked
        })) }));
      if (f?.errors.length) console.error('Page errors:', f.errors);
      if (unexpected.length) console.error('Unexpected requests:', unexpected);
    } finally { await f?.context.close(); }
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
console.log(`${cases.length - failures.length}/${cases.length} native cases passed`);
if (failures.length) process.exitCode = 1;
