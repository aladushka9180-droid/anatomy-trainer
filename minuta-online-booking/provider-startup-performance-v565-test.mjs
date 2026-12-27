import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = file => readFileSync(resolve(root, file), 'utf8');
const provider = read('provider.js');
const html = read('provider.html');
const worker = read('sw.js');
const updates = read('site-update.js');

assert.match(provider, /const cachedBookings = await hydrateCachedBookings\(userId\)/,
  'The verified user cache must render on online reloads too');
const offlineHydration = provider.match(/async function hydrateOfflineBookingInputs\([\s\S]*?\n\}/)?.[0] || '';
assert.match(offlineHydration, /readProviderOfflineSnapshot\(userId\)[\s\S]*if \(!cachedBookings\) return false;/,
  'The atomic offline snapshot and legacy cached inputs must hydrate before the network refresh');
assert.match(provider, /startLiveUpdates\(\{ catchUpOnSubscribe = true \} = \{\}\)/,
  'Realtime startup must distinguish initial subscription from reconnect');
assert.match(provider, /startLiveUpdates\(\{ catchUpOnSubscribe:false \}\);\s*await synchronizeProvider\(\);/,
  'The initial subscription must be armed before the single full synchronization');
assert.match(provider, /if \(catchUpOnSubscribe\) scheduleBookingsReload\(\);/,
  'Reconnects must retain their missed-event catch-up');
assert.match(provider, /const name = 'исполнитель';[\s\S]{0,500}void loadProviderDisplayName\(userId, generation\);/,
  'The display name request must not delay the provider shell');
assert.match(provider, /async function loadProviderDisplayName\(userId, generation\)[\s\S]{0,700}!sessionIsCurrent\(userId, generation\)/,
  'A late display name response must not overwrite a newer session');
const optionalFailureSource = provider.match(/function optionalSyncFailureIsDegraded\(result\) \{[\s\S]*?\n\}/)?.[0] || '';
assert.ok(optionalFailureSource, 'Optional sync status classifier must exist');
const optionalSyncFailureIsDegraded = Function(`${optionalFailureSource}; return optionalSyncFailureIsDegraded;`)();
assert.equal(optionalSyncFailureIsDegraded({ optional:true, ok:false }), true,
  'A real optional data failure must keep the partial sync warning');
for (const neutral of [{ optional:true, ok:false, forbidden:true }, { optional:true, ok:false, unsupported:true }, { optional:true, ok:false, stale:true }]) {
  assert.equal(optionalSyncFailureIsDegraded(neutral), false,
    'Unavailable or superseded optional data must not create a false global sync warning');
}
assert.match(provider, /\['PGRST205', '42P01'\][\s\S]{0,180}client_labels/,
  'A missing optional client-label table must be classified as unsupported');

const startupSecondary = provider.match(/const secondaryResults = \(await Promise\.allSettled\(\[([\s\S]*?)\]\)\)/)?.[1] || '';
for (const forbidden of ['loadClientAvatars()', 'synchronizePortfolio(', 'loadWaitlist()']) {
  assert.ok(!startupSecondary.includes(forbidden), `${forbidden} must not run during startup`);
}
assert.match(provider, /view === 'clients'[\s\S]{0,160}!clientAvatarsLoaded[\s\S]{0,80}loadClientAvatars\(\)/,
  'Client avatars must load when Clients opens');
assert.match(provider, /view === 'waitlist'[\s\S]{0,220}!waitlistLoaded[\s\S]{0,80}loadWaitlist\(\)/,
  'Waitlist data must load when Waitlist opens');
assert.match(provider, /organizationFeatureDefinitions/,
  'Heavy organization workspaces must have an on-demand registry');

const lazyScripts = [
  'telegram-account-qr.js', 'voice-assistant.js', 'help/help-data.js', 'contextual-help.js', 'settings-nav-scroll.js', 'settings-smart-search.js',
  'resource-management.js', 'shift-management.js', 'payroll-management.js', 'benefit-management.js',
  'loyalty-management.js', 'loyalty-program-v166.js', 'inventory-management.js', 'retention-management.js'
];
for (const script of lazyScripts) {
  assert.ok(!new RegExp(`<script[^>]+src=["']${script.replaceAll('.', '\\.')}(?:\\?[^"']*)?["']`).test(html),
    `${script} must not block the provider shell`);
}

const assetBlock = worker.match(/const ASSETS = \[([\s\S]*?)\];/)?.[1] || '';
const assets = [...assetBlock.matchAll(/'([^']+)'/g)].map(match => match[1]);
const onlineOnlyScripts = ['notification-center.js', 'telegram-auth.js', 'integration-management.js', 'provider-test-contour.js', 'provider-feedback.js'];
assert.ok(assets.length > 0 && assets.length <= 75, `Unexpected core precache size: ${assets.length}`);
for (const asset of assets) {
  assert.ok(!asset.startsWith('./help/images/'), 'Help screenshots must be runtime-cached');
  assert.ok(!lazyScripts.some(script => asset.split('?')[0] === `./${script}`), `${asset} must be runtime-cached`);
  assert.ok(!onlineOnlyScripts.some(script => asset.split('?')[0] === `./${script}`), `${asset} must be runtime-cached`);
  assert.ok(!asset.includes('xlsx-'), 'The XLSX exporter must not block service-worker installation');
}
const textAsset = /\.(?:css|html|js|json|svg|webmanifest)$/i;
const precacheBytes = assets.reduce((total, asset) => {
  const relative = asset.split('?')[0].replace(/^\.\//, '');
  const absolute = resolve(root, relative);
  if (!textAsset.test(relative)) return total + statSync(absolute).size;
  return total + Buffer.byteLength(readFileSync(absolute, 'utf8').replace(/\r\n/g, '\n'));
}, 0);
// Keep core interaction controllers available during a cold offline start.
// The v930 publication dialog and flexible offline booking add to the offline-critical shell.
// The mobile booking sheets add about 4.5 KiB of offline-critical CSS/JS.
// The v1006 connection guidance must also work from the cold offline shell.
// Loyalty integration adds 645 bytes to HTML/provider/import; artwork stays optional.
// The v1010 organization copy and shared avatar/new-booking hooks add to the offline shell.
// Reserve under 3.1 KiB for the new hooks and HTML asset links; artwork stays optional.
// v1029 adds 2,431 measured bytes for the approved mobile controls and offline hooks
// (3,788,986 -> 3,791,417 on aad905fb); reserve only 2.5 KB, keeping artwork optional.
// Manual client-card navigation adds 902 measured bytes; allow 512 more than the v1029 reserve.
// v1047 confirmed-preview cache adds 5,477 measured bytes (0.15%); no new assets.
// Keep this controller available offline; cap the exact integrated total without extra reserve.
// v1048 X01 adds 825 measured bytes (0.022%) for closed-day rendering and late-load refresh.
// These schedule rules must also work offline; no assets or unmeasured reserve are added.
// v1049 adds 417 measured CSS bytes for visible desktop closed-day labels; no reserve.
// Individual visit rates keep validation and retry handling in the booking controller.
// Cap the measured integrated shell size. The core asset list is unchanged.
// Certificate navigation and client hooks only. Editor, fonts and OCR stay out of the core.
// v1118 adds 482 bytes for the statistics shell. No change to core asset count.
// v1122 adds 2,209 bytes to v1119 for the account button and session checks. The QR module stays lazy.
// Reusing the existing price formatter adds exactly 13 bytes to its core export.
// Four approved functions add 3,449 measured shell bytes; their controllers stay lazy.
// v1130 group filters add 6,295 bytes and weak-device control batching adds 969; exact integrated total.
// v1131 archive navigation and recent contacts add 10235 measured bytes without adding a core file.
// v1132 calendar title reuse adds 402 measured bytes without adding a core file.
// v1133 owner report history adds 5872 measured bytes without adding a core file.
// v1134 team contact and visit-linked sale add 16193 measured bytes without adding a core file.
// v1135 on-demand history panels add 5303 measured bytes without adding a core file.
// v1136 benefit lifecycle URL adds one byte.
// v1138 visit controls and integration add 18835 measured bytes without adding a core file.
// Lazy service offers add 1,419 measured bytes to the shell without adding a core file.
// Telegram and Gmail client sign-in add 3,579 measured bytes to social-auth.js, styles, config and HTML
// (3,877,988 on 7c2e84c91 -> 3,881,567 integrated total); no core file is added.
// Same-workspace history refresh adds 1,111 LF bytes to client-import.js (62 assets, no new files).
// v1148 journal app developer and organization plan cabinet screens add 367 measured bytes
// (provider.html 46, provider.js 321; 62 assets, no new core files).
// v1149 isolated provider integration contour adds 7,729 measured bytes to provider.html
// (62 assets, no new core files; contour module stays runtime-cached).
// The initial hidden attribute on the integration disclosure adds 7 bytes (3,890,774 -> 3,890,781).
// Visit synchronization adds 3,386 LF bytes to provider.js. No extra core file.
// v1154 adds 2,946 LF bytes to payment-management and provider-read-fetch (62 assets).
// Payment draft, refund and pending-action feedback add 5,842 LF bytes (62 assets).
// v1160 service catalog adds 8,808 measured LF bytes (3,901,331 -> 3,910,139); the same 62 core files.
// v1161 audited UI adds 6,764 measured LF bytes (3,910,139 -> 3,916,903), same 62 core assets.
// v1162 clients and bookings add 44,465 measured LF bytes (3,916,903 -> 3,961,368), same 62 core assets.
// v1163 Clients and Messages: 19,933 measured LF bytes, 3,961,368 -> 3,981,301; same 62 core assets.
// v1164 T06/C58/C59: 3,981,301 -> 3,981,735 measured LF bytes; same 62 core assets.
// v1165 payment, service cards, rewards and statistics: 3,981,735 -> 4,001,011 measured LF bytes; same 62 core assets.
// v1166 client drafts and organization checks: 4,001,011 -> 4,007,594 LF bytes, same 62 assets.
// v1169 uses a plain service heading and keeps all 62 assets available offline.
// v1174 verified account hints and visible logout: +6435 LF bytes including the desktop fit correction; 62 files, no extra reserve.
assert.ok(precacheBytes <= 4_046_173, `Core precache is too large: ${precacheBytes} bytes`);
assert.match(worker, /event\.waitUntil\(update\.catch\(\(\) => \{\}\)\);\s*return cached;/,
  'Cached navigation must render while the network refresh continues in the background');
assert.match(worker, /try \{ await caches\.delete\(CACHE\); \} catch \{\}/,
  'A failed install must remove only its incomplete cache when storage permits');
assert.match(worker, /if \(await safeCacheMatch\(CACHE_READY, \{ cacheName:CACHE \}\)\)/,
  'Old offline caches must be retained until the replacement precache is complete');

assert.match(updates, /let checkPromise = null;/, 'Update checks must be coalesced');
assert.match(updates, /const CHECK_INTERVAL_MS = 15 \* 60 \* 1000;/, 'Update interval must be 15 minutes');
assert.ok(!updates.includes("addEventListener('focus'"), 'Focus must not trigger update storms');
assert.ok(!updates.includes("addEventListener('pageshow'"), 'Pageshow must not trigger update storms');

console.log(`Provider startup performance v878: PASS (${assets.length} core files, ${precacheBytes} bytes)`);
