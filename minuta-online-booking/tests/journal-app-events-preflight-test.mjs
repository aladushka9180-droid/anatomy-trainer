import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Guards the confirmed browser preflight blocker: the bundled Supabase SDK sends
// apikey, authorization, content-type and x-client-info, and the function must grant
// exactly that set to the production Pro origin while refusing every other origin.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const handler = readFileSync(resolve(root, 'supabase/functions/journal-app-events/handler.ts'), 'utf8');
const html = readFileSync(resolve(root, 'provider.html'), 'utf8');

const ogImage = html.match(/property="og:image" content="(https:\/\/[^"]+)"/)?.[1];
assert.ok(ogImage, 'provider.html must declare its public URL');
const productionOrigin = new URL(ogImage).origin;
const originsBlock = handler.match(/export const DEFAULT_ALLOWED_ORIGINS = \[([^\]]*)\];/)?.[1] || '';
const trustedOrigins = [...originsBlock.matchAll(/"([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(trustedOrigins, [productionOrigin], 'function trusts exactly the production Pro origin without wildcard');
assert.ok(!trustedOrigins.some(origin => origin.includes('*')), 'CORS origin list has no wildcard');

const allowHeaders = (handler.match(/"access-control-allow-headers": "([^"]+)"/)?.[1] || '')
  .split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
const allowMethods = (handler.match(/"access-control-allow-methods": "([^"]+)"/)?.[1] || '')
  .split(',').map(name => name.trim().toUpperCase()).filter(Boolean);
assert.deepEqual(allowMethods, ['POST', 'OPTIONS'], 'preflight grants only POST and OPTIONS');

const captured = [];
const sdk = {
  console: { log() {}, warn() {}, error() {} },
  fetch: async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const headers = {};
    new Headers(init.headers || {}).forEach((value, key) => { headers[key] = value; });
    captured.push({ url, method: init.method || 'GET', headers, body: init.body });
    return new Response(JSON.stringify({ ok: true, recorded: true, kind: 'use', day: '2026-12-22' }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  },
  Headers, Request, Response, URL, AbortController, DOMException,
  setTimeout: (callback, _delay, ...args) => setTimeout(callback, 0, ...args), clearTimeout, setInterval, clearInterval,
  crypto: globalThis.crypto, atob, btoa, WebSocket: class {}, document: { visibilityState: 'visible', addEventListener() {} },
};
vm.createContext(sdk);
vm.runInContext(readFileSync(resolve(root, 'vendor/supabase-2.112.4.min.js'), 'utf8'), sdk);

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const actor = '11111111-1111-4111-8111-111111111111';
const accessToken = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: actor, exp: 9999999999, aud: 'authenticated' })}.fixture`;
const store = new Map([['sb-fixture-auth-token', JSON.stringify({
  access_token: accessToken, refresh_token: 'fixture', expires_at: 9999999999, token_type: 'bearer',
  user: { id: actor, aud: 'authenticated', role: 'authenticated' },
})]]);
const client = sdk.supabase.createClient('https://fixture.supabase.co', 'sb_publishable_fixture', {
  auth: {
    persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
    storage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) },
  },
});
const event = { appId: '22222222-2222-4222-8222-222222222222', eventId: '33333333-3333-4333-8333-333333333333', kind: 'use' };
const result = await client.functions.invoke('journal-app-events', { body: event });
assert.equal(result.error, null, 'synthetic invoke must resolve without transport error');
assert.deepEqual(result.data, { ok: true, recorded: true, kind: 'use', day: '2026-12-22' });
assert.equal(captured.length, 1, 'functions.invoke performs one request for the event');
const request = captured[0];
assert.equal(request.method, 'POST');
assert.equal(request.url, 'https://fixture.supabase.co/functions/v1/journal-app-events');
assert.deepEqual(JSON.parse(request.body), event, 'SDK forwards only the host-supplied event fields');
const sdkHeaders = Object.keys(request.headers).sort();
assert.deepEqual(sdkHeaders, ['apikey', 'authorization', 'content-type', 'x-client-info'], 'actual bundled SDK header set');
assert.ok(request.headers['x-client-info'].includes('supabase-js/2.112.4'), 'bundled SDK identifies itself');
assert.deepEqual(allowHeaders.slice().sort(), sdkHeaders, 'OPTIONS allow-headers must match the SDK request headers');
await client.auth.dispose();

console.log(`journal-app-events preflight guard: PASS (${trustedOrigins.join(', ')}; ${sdkHeaders.join(', ')})`);
