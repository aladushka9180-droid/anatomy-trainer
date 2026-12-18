import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('./', import.meta.url);
const migration = fs.readFileSync(new URL('supabase-migration-v91.sql', root), 'utf8');
const rollback = fs.readFileSync(new URL('recovery/rollback-social-auth-v91.sql', root), 'utf8');
const migrationV232 = fs.readFileSync(new URL('supabase-migration-v232.sql', root), 'utf8');
const rollbackV232 = fs.readFileSync(new URL('recovery/rollback-client-vk-v232.sql', root), 'utf8');
const vkFunction = fs.readFileSync(new URL('supabase/functions/vk-client-session/index.ts', root), 'utf8');
const supabaseConfig = fs.readFileSync(new URL('supabase/config.toml', root), 'utf8');
const helperSource = fs.readFileSync(new URL('social-auth.js', root), 'utf8');
const config = fs.readFileSync(new URL('config.js', root), 'utf8');
const provider = fs.readFileSync(new URL('provider.js', root), 'utf8');
const client = fs.readFileSync(new URL('my-bookings.js', root), 'utf8');
const providerHtml = fs.readFileSync(new URL('provider.html', root), 'utf8');
const clientHtml = fs.readFileSync(new URL('my-bookings.html', root), 'utf8');

assert.match(migration, /v91_requires_v54_and_v90/i);
assert.match(migration, /auth\.uid\(\)/i);
assert.match(migration, /pg_advisory_xact_lock[\s\S]*client-auth:/i);
assert.match(migration, /login_client_access\(p_phone,p_access_code,p_device_name\)/i);
assert.match(migration, /client_identity_not_linked/i);
assert.match(migration, /client_identity_conflict/i);
assert.match(migration, /grant execute on function public\.bootstrap_client_identity_session\(text,text,text\) to authenticated/i);
assert.match(migration, /revoke all on function public\.bootstrap_client_identity_session\(text,text,text\) from public, anon, authenticated, service_role/i);
assert.match(rollback, /drop function if exists public\.bootstrap_client_identity_session\(text,text,text\)/i);
assert.match(migrationV232, /v232_requires_v231/i);
assert.match(migrationV232, /add column if not exists vk_user_id text/i);
assert.match(migrationV232, /create unique index if not exists client_accounts_vk_user_id_uidx[\s\S]*on public\.client_accounts \(vk_user_id\)/i);
assert.match(migrationV232, /create or replace function public\.bootstrap_client_vk_session\(\s*p_vk_user_id text/i);
assert.match(migrationV232, /revoke all on function public\.bootstrap_client_vk_session\(text,uuid,text\) from public, anon, authenticated, service_role/i);
assert.match(migrationV232, /grant execute on function public\.bootstrap_client_vk_session\(text,uuid,text\) to service_role/i);
assert.doesNotMatch(migrationV232, /grant execute on function public\.bootstrap_client_vk_session\(text,uuid,text\) to (?:public|anon|authenticated)/i);
assert.match(migrationV232, /v_target_vk_user_id is not null then[\s\S]*client_identity_conflict/i);
assert.match(rollbackV232, /drop function if exists public\.bootstrap_client_vk_session\(text,uuid,text\)/i);
assert.match(rollbackV232, /drop column if exists vk_user_id/i);
assert.match(rollbackV232, /bootstrap_client_identity_session_from_booking/i);
assert.match(vkFunction, /https:\/\/id\.vk\.ru\/oauth2\/auth/);
assert.match(vkFunction, /https:\/\/id\.vk\.ru\/oauth2\/user_info/);
assert.match(vkFunction, /admin\.rpc\("bootstrap_client_vk_session"/);
assert.match(vkFunction, /code_verifier/);
assert.match(vkFunction, /device_id/);
assert.match(vkFunction, /SUPABASE_SERVICE_ROLE_KEY/);
assert.match(supabaseConfig, /\[functions\.vk-client-session\]\s*\nverify_jwt = false/);
assert.match(providerHtml, /data-social-auth-provider="telegram"/i);
assert.match(providerHtml, /data-social-auth-provider="yandex"/i);
assert.doesNotMatch(providerHtml, /data-social-auth-provider="(?:vk|google)"/i, 'Gmail and VK ID are not offered in the provider cabinet');
assert.match(clientHtml, /id="clientLinkHelp"/i);
assert.match(clientHtml, /data-social-auth-provider="google"/i, 'Gmail login must be offered to clients');
assert.match(clientHtml, /data-social-auth-provider="telegram"/i);
assert.doesNotMatch(clientHtml, /data-social-auth-provider="vk"/i, 'VK login button must be removed from client login');
assert.match(provider, /auth\.isLinked\(currentUser/i);
assert.match(client, /bootstrap_client_identity_session_from_booking/i);
assert.match(client, /vk-client-session/);
assert.match(client, /handleVkCallbackIfAny\(\);/);
assert.match(client, /render\(document, 'client'\)/);
assert.match(config, /socialAuthProviders: Object\.freeze\(\{ telegram:true, google:(?:true|false), vk:(?:true|false), yandex:false \}\)/i);
assert.match(helperSource, /CLIENT_ONLY = Object\.freeze\(\['vk', 'google'\]\)/);
assert.match(helperSource, /google: Object\.freeze\(\{ id:'google', label:'Gmail' \}\)/i, 'Gmail must use the Google OAuth provider');
assert.match(helperSource, /vk: Object\.freeze\(\{ id:'vk'/i);
assert.match(helperSource, /id\.vk\.ru\/authorize/);
assert.match(helperSource, /code_challenge_method:\s*'S256'/);

const storage = new Map();
const assigned = [];
const sandbox = {
  window:{ MINUTA_CONFIG:{ socialAuthProviders:{ telegram:true, google:true, vk:true, yandex:false } } },
  navigator:{ onLine:true },
  location:{ href:'https://example.test/minuta/my-bookings.html', assign:url => { assigned.push(url); } },
  sessionStorage:{
    getItem:key => storage.get(key) || null,
    setItem:(key,value) => storage.set(key,value),
    removeItem:key => storage.delete(key)
  },
  document:{ querySelectorAll:() => [] },
  URL, URLSearchParams, TextEncoder, btoa, crypto:globalThis.crypto
};
vm.createContext(sandbox);
vm.runInContext(helperSource, sandbox);
const auth = sandbox.window.MinutaSocialAuth;
assert.equal(auth.enabled('telegram'), true);
assert.equal(auth.enabled('telegram', 'client'), true);
assert.equal(auth.enabled('vk', 'client'), true);
assert.equal(auth.enabled('vk'), false);
assert.equal(auth.enabled('vk', 'provider'), false);
assert.equal(auth.enabled('google', 'client'), true);
assert.equal(auth.enabled('google'), false);
assert.equal(auth.enabled('google', 'provider'), false);
assert.equal(auth.enabled('yandex', 'client'), false);
assert.equal(auth.isLinked({ identities:[{ provider:'custom:telegram' }] }, 'telegram'), true);
assert.equal(auth.isLinked({ identities:[{ provider:'custom:telegram' }] }, 'vk'), false);
assert.equal(auth.isLinked({ identities:[{ provider:'google' }] }, 'google'), true);
assert.equal(auth.isLinked({ identities:[{ provider:'custom:telegram' }] }, 'google'), false);

const calls = [];
const db = { auth:{
  signInWithOAuth:async payload => { calls.push(['login',payload]); return { data:{},error:null }; },
  linkIdentity:async payload => { calls.push(['link',payload]); return { data:{},error:null }; }
} };
await auth.start(db,'telegram','client-login','my-bookings.html');
assert.equal(calls[0][1].provider,'custom:telegram');
assert.equal(auth.flow().mode,'client-login');
await auth.start(db,'telegram','provider-link','provider.html');
assert.equal(calls[1][0],'link');
assert.equal(auth.flow().mode,'provider-link');
await assert.rejects(() => auth.start(db,'vk','provider-link','provider.html'), /social_provider_disabled/);
await assert.rejects(() => auth.start(db,'vk','provider-login','provider.html'), /social_provider_disabled/);
assert.equal(calls.length, 2, 'VK ID must not go through Supabase Auth');
assert.equal(assigned.length, 0);

const vkResult = await auth.start(db,'vk','client-login','my-bookings.html');
assert.equal(calls.length, 2);
assert.equal(assigned.length, 1);
const vkUrl = new URL(assigned[0]);
assert.equal(`${vkUrl.origin}${vkUrl.pathname}`, 'https://id.vk.ru/authorize');
assert.equal(vkUrl.searchParams.get('response_type'), 'code');
assert.match(vkUrl.searchParams.get('client_id'), /^[0-9]{1,20}$/);
assert.equal(vkUrl.searchParams.get('redirect_uri'), 'https://example.test/minuta/my-bookings.html');
assert.equal(vkUrl.searchParams.get('code_challenge_method'), 'S256');
assert.equal(vkUrl.searchParams.has('scope'), false);
const vkFlow = auth.flow();
assert.equal(vkFlow.provider, 'vk');
assert.equal(vkFlow.mode, 'client-login');
assert.equal(vkFlow.state, vkUrl.searchParams.get('state'));
assert.match(vkFlow.state, /^[A-Za-z0-9_-]{32,128}$/);
assert.match(vkFlow.verifier, /^[A-Za-z0-9_-]{43,128}$/);
const expectedChallenge = createHash('sha256').update(vkFlow.verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
assert.equal(vkUrl.searchParams.get('code_challenge'), expectedChallenge);
assert.equal(vkResult.provider, 'vk');
assert.equal(vkResult.redirect, assigned[0]);

const payload = { code:'code-1', state:'state-1', type:'code_v2', device_id:'dev-1' };
assert.deepEqual({ ...auth.vkCallbackPayload(`?payload=${encodeURIComponent(JSON.stringify(payload))}`) }, { code:'code-1', state:'state-1', device_id:'dev-1', type:'code_v2' });
assert.deepEqual({ ...auth.vkCallbackPayload('?code=code-2&state=state-2&device_id=42&type=code_v2') }, { code:'code-2', state:'state-2', device_id:'42', type:'code_v2' });
assert.equal(auth.vkCallbackPayload('?payload=%7Bnot-json'), null);
assert.equal(auth.vkCallbackPayload(`?payload=${encodeURIComponent(JSON.stringify({ code:'c', state:'s' }))}`), null);
assert.equal(auth.vkCallbackPayload(`?payload=${encodeURIComponent(JSON.stringify({ code:'c', state:'s', device_id:'d', type:'code' }))}`), null);
assert.equal(auth.vkCallbackPayload('?social_auth=1'), null);
const googleResult = await auth.start(db,'google','client-login','my-bookings.html');
assert.equal(calls.length, 3, 'Gmail goes through Supabase OAuth');
assert.equal(calls[2][0], 'login');
assert.equal(calls[2][1].provider, 'google');
assert.equal(calls[2][1].options.redirectTo, 'https://example.test/minuta/my-bookings.html?social_auth=1');
assert.equal(auth.flow().provider, 'google');
assert.equal(auth.flow().mode, 'client-login');
assert.deepEqual({ ...googleResult }, {}, 'OAuth redirect is issued by Supabase signInWithOAuth');
await assert.rejects(() => auth.start(db,'google','provider-login','provider.html'), /social_provider_disabled/);
await assert.rejects(() => auth.start(db,'google','provider-link','provider.html'), /social_provider_disabled/);
assert.equal(calls.length, 3, 'Gmail is not wired into the provider cabinet');
storage.set('minuta-social-auth-flow-v1', JSON.stringify({ provider:'vk', mode:'client-login', startedAt:Date.now() }));
assert.equal(auth.flow(), null, 'VK flow without PKCE verifier must be rejected');

console.log('v91 social auth static and helper checks passed');
