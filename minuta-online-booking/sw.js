const CACHE_PREFIX = 'massage-izhevsk-';
const CACHE = `${CACHE_PREFIX}v1229`;
const CACHE_READY = './.precache-ready-v1229';

const ASSETS = [
  './provider.html',
  './offline.html',
  './offline.js',
  './provider.webmanifest?v=1022',
  './provider-icon-192.png?v=1022',
  './provider-icon-512.png?v=1022',
  './provider-icon-maskable-512.png?v=1022',
  './provider-icon.svg?v=1022',
  './icon.svg',
  './ui-icons.svg',
  './styles.css?v=1229',
  './provider-connection-guidance.css?v=1007',
  './provider-reference-screens.css?v=1102',
  './onboarding.css?v=811',
  './visitor-presence.css?v=811',
  './provider-theme-loft-modern.css?v=811',
  './provider-themes-signature.css?v=885',
  './provider-themes-calm.css?v=811',
  './provider-layout-responsive.css?v=811',
  './provider-ux.css?v=1229',
  './provider-price-list.css?v=871',
  './provider-service-actions.css?v=1229',
  './provider-header.css?v=865',
  './provider-themes-wildlife.css?v=811',
  './client-directory.css?v=811',
  './provider-ui-refinements.css?v=811',
  './provider-schedule-minimal.css?v=1229',
  './provider-themes-distinct.css?v=821',
  './provider-theme-families.css?v=885',
  './provider-theme-backgrounds-tema1.css?v=865',
  './vendor/supabase-2.112.4.min.js',
  './config.js?v=1115',
  './pwa-install.js?v=811',
  './site-update.js?v=1229',
  './provider-porcelain-preview-guard.js?v=893',
  './reliability.js?v=1229',
  './phone-auth.js?v=811',
  './social-auth.js?v=1229',
  './organization.js?v=1229',
  './payment-management.js?v=1229',
  './commerce-management.js?v=1229',
  './client-fields.js?v=1229',
  './client-import.js?v=1229',
  './batch-bookings.js?v=1229',
  './booking-policy-management.js?v=1229',
  './team-calendar.js?v=1140',
  './free-slots-share.js?v=1229',
  './group-bookings.js?v=1229',
  './booking-widgets.js?v=811',
  './onboarding.js?v=811',
  './provider-read-fetch.js?v=1229',
  './data-governance.js?v=1229',
  './report-reconciliation.js?v=811',
  './theme-catalog.js?v=886',
  './provider-color-mode.js?v=811',
  './client-directory.js?v=1229',
  './client-results.js?v=1229',
  './provider-service-actions.js?v=1229',
  './provider-price-list.js?v=1229',
  './provider-connection-guidance.js?v=1036',
  './provider-offline.css?v=1229',
  './provider-bg-auth.js?v=1229',
  './provider-offline.js?v=1229',
  './provider.js?v=1229',
  './provider-feature-assets.js?v=1085',
];

const OPTIONAL_ASSETS = [
  './provider-offline-views.js?v=1229',
  './messages-center.css?v=1229',
  './messages-core.js?v=1229',
  './provider-messages-center.js?v=1229',
  './organization-group-navigation.css?v=1229',
  './organization-group-navigation.js?v=1229',
  './provider-feedback-inbox.js?v=1229',
  './client-relationship.js?v=865',
  './family-bookings.js?v=1229',
  './quick-visit.js?v=1229',
  './booking-twelve.js?v=1229',
  './provider-telegram-access.js?v=1229',
  './repeat-series-provider.js?v=1229',
  './repeat-series-plan.js?v=1229',
  './repeat-series-submit.js?v=1229',
  './repeat-series-plan.css?v=1229',
  './commerce-catalog-adapter.js?v=1229',
  './commerce-catalog-data.js?v=1229',
  './commerce-catalog-draft.js?v=1229',
  './commerce-catalog-import.js?v=1229',
  './commerce-catalog.js?v=1229',
  './commerce-catalog.css?v=1229',
  './provider-service-offers.css?v=2',
  './provider-service-offers.js?v=2',
  './action-history-ui.mjs?v=1140',
  './action-history.mjs?v=1140',
  './action-history.css?v=1140',
  './visit-materials.mjs?v=1140',
  './visit-materials.css?v=1140',
  './organization-named-roles.mjs?v=1140',
  './organization-named-roles.css?v=1140',
  './portfolio-reviews.js?v=1140',
  './portfolio-reviews.css?v=1140',
  './group-management.css?v=1140',
  './group-management.js?v=1140',
  './notification-center.js?v=1140',
  './voice-wake.js?v=1229',
  './client-guests.js?v=1229',
  './four-provider-tools.js?v=1229',
  './four-provider-tools.css?v=1229',
  './referral-program-v208.js?v=1229',
  './journal-app-frames.js?v=1229',
  './journal-apps-ui.js?v=1229',
  './org-plan-license-ui.js?v=1229',
  './journal-app-developer-ui.js?v=1229',
  './product-price-labels.js?v=1229',
  './product-price-labels-ui.js?v=1229',
  './telegram-account-qr.js?v=1229',
  './certificate-designer.js?v=1229',
  './certificate-studio.js?v=1229',
  './certificate-studio.css?v=1229',
  './certificate-designer.css?v=1229',
  './certificate-renderer.js?v=1229',
  './certificate-client-card.js?v=1229',
  './certificate-layout-detector.js?v=1229',
  './provider-day-actions.js?v=1112',
  './provider-day-runtime.js?v=1229',
  './provider-day-actions.css?v=1229',
  './pro-settings-soft.css?v=1229',
  './pro-settings-soft.js?v=1112',
  './provider-notifications-soft.css?v=1140',
  './provider-notifications-soft.js?v=1229',
  './organization-people.js?v=1085',
  './organization-people.css?v=1085',
  './organization-flow.css?v=1229',
  './organization-flow.js?v=1229',
  './work-hours-soft.css?v=1229',
  './work-hours-soft.js?v=1085',
  './retention-soft-ui.css?v=1088',
  './retention-mobile-ui.js?v=1229',
  './retention-mobile-ui.css?v=1229',
  './benefits-soft-polish.css?v=1085',
  './payment-soft-ui.css?v=1229',
  './loyalty-soft-ui.css?v=1229',
  './resources-soft-minimalism.css?v=1',
  './resource-icons.svg?v=1',
  './payroll-management.js?v=1229',
  './inventory-soft-ui.css?v=1113',
  './inventory-soft-ui.css?v=1112',
  './inventory-soft-ui.js?v=1229',
  './inventory-management.js?v=1229',
  './provider-selects.css?v=1112',
  './provider-selects.js?v=1140',
  './commerce-soft-ui.css?v=1053',
  './commerce-soft-ui.js?v=1088',
  './payroll-soft-minimalism.css?v=1229',
  './payroll-soft-minimalism.js?v=1229',
  './benefit-management.js?v=1229',
  './retention-management.js?v=1229',
  './retention-personal-data.js?v=1229',
  './retention-personal.js?v=1229',
  './retention-personal.css?v=1229',
  './payment-review.js?v=1229',
  './organization-overview.css?v=1044',
  './resource-management.js?v=1229',
  './shift-management.js?v=1229',
  './team-schedule-ui.js?v=1229',
  './team-schedule-ui.css?v=1229',
  './schedule-flat.css?v=1112',
  './schedule-break-icons.js?v=1229',
  './provider-clients-premium.css?v=1112',
  './client-directory-soft.js?v=1229',
  './client-loyalty-frames.css?v=1229',
  './client-loyalty-frames.js?v=1229',
  './client-profile-card.css?v=1229',
  './client-profile-card.js?v=1229',
  './provider-status-theme.css?v=1112',
  './new-booking-card.css?v=1229',
  './quick-visit.css?v=1229',
  './booking-twelve.css?v=1229',
  './new-booking-card.js?v=1229',
  './provider-schedule-bpp.css?v=1229',
  './provider-schedule-bpp.js?v=1229',
  './provider-schedule-bpp-mobile.css?v=1229',
  './provider-schedule-bpp-mobile.js?v=1229',
  './assets/loyalty/frames-v1.png',
  './assets/loyalty/frame-100-v1.png',
  './booking-detail-card.css?v=1229',
  './booking-detail-card.js?v=1229',
  './utm-funnel.css?v=811',
  './subscription-pricing.css?v=1229',
  './statistics-audit-ui.css?v=1229',
  './statistics-audit-ui.js?v=1112',
  './report-export-provider.js?v=1229',
  './statistics-audit-provider.js?v=1229',
  './statistics-branch-scope.js?v=1229',
  './statistics-branch-provider.js?v=1140',
  './waitlist-offers.js?v=1229',
  './waitlist-offers.css?v=1112',
  './waitlist.js?v=1229',
  './waitlist-offer-provider.js?v=1229',
  './waitlist-offer-provider.html',
  './waitlist.html',
  './client-results.css?v=876',
  './provider-porcelain-detail.css?v=1229',
  './provider-schedule-type.css?v=1229',
  './manrope-cyrillic-v20.woff2',
  './manrope-latin-v20.woff2',
  './certificate-fonts/bad-script-cyrillic.woff2',
  './certificate-fonts/bad-script-latin.woff2',
  './certificate-fonts/caveat-cyrillic.woff2',
  './certificate-fonts/caveat-latin.woff2',
  './certificate-fonts/comfortaa-cyrillic.woff2',
  './certificate-fonts/comfortaa-latin.woff2',
  './certificate-fonts/cormorant-garamond-cyrillic.woff2',
  './certificate-fonts/cormorant-garamond-latin.woff2',
  './certificate-fonts/eb-garamond-cyrillic.woff2',
  './certificate-fonts/eb-garamond-latin.woff2',
  './certificate-fonts/great-vibes-cyrillic.woff2',
  './certificate-fonts/great-vibes-latin.woff2',
  './certificate-fonts/lora-cyrillic.woff2',
  './certificate-fonts/lora-latin.woff2',
  './certificate-fonts/marck-script-cyrillic.woff2',
  './certificate-fonts/marck-script-latin.woff2',
  './certificate-fonts/montserrat-cyrillic.woff2',
  './certificate-fonts/montserrat-latin.woff2',
  './certificate-fonts/nunito-cyrillic.woff2',
  './certificate-fonts/nunito-latin.woff2',
  './certificate-fonts/playfair-display-cyrillic.woff2',
  './certificate-fonts/playfair-display-latin.woff2',
  './provider-porcelain-matrix.js?v=942',
  './provider-porcelain-detail.js?v=946',
  './porcelain-character-pearl-v2.webp',
  './porcelain-character-petal-v2.webp',
  './porcelain-character-silk-v2.webp',
  './client-themes.css?v=886',
  './client-themes.css?v=1112',
  './client-rose-surfaces.css?v=20261218-rose',
  './report-demo-live.js?v=811',
  './loyalty-program-v166.js?v=1229',
  './provider-schedule-desktop-reference.css?v=1229',
  './settings-nav-scroll.js?v=1229',
  './help/help-data.js?v=1229',
  './contextual-help.js?v=1229',
  './settings-smart-search.js?v=1229',
  './provider-theme-noir-safari.css?v=811',
  './index.html',
  './redirect.js?v=826',
  './privacy.js?v=811',
  './settings-nav-scroll.css?v=1229',
  './settings-smart-search.css?v=811',
  './provider-help-workspace.js?v=1229',
  './provider-help-workspace.css?v=1229',
  './contextual-help.css?v=811',
  './settings-mobile-minimalism.css?v=1229',
  './provider-integrations.css?v=1229',
  './finance-center.css?v=1229',
  './finance-center.js?v=1229',
  './finance-center-provider.js?v=1229',
  './client-records.css?v=1229',
  './client-records.js?v=1229',
  './messages.html',
  './support.html',
  './support-console.js?v=1229',
  './client-messages.js?v=1229',
  './provider-portfolio-responsive.css?v=811',
  './portfolio-soft-ui.css?v=1085',
  './portfolio-soft-ui.js?v=1085',
  './service-presets-catalog.js?v=1044',
  './app.js?v=1229',
  './client-offline-flexible.js?v=946',
  './service-presets.css?v=1229',
  './provider-service-studio.css?v=1229',
  './provider-service-studio.js?v=1229',
  './provider-list-scroll.css?v=1229',
  './provider-list-scroll.js?v=1229',
  './hot-windows.css?v=1',
  './hot-windows-provider.css?v=1',
  './hot-windows.js?v=1',
  './hot-windows-provider.js?v=1',
  './service-presets.js?v=1229',
  './report-worker.js?v=811',
  './benefit-lifecycle.css?v=1140',
  './benefit-lifecycle.js?v=1140',
  './client-messaging.js?v=811',
  './free-slots-compact.css?v=931',
  './vendor/qrcodegen.js?v=811',
  './code-scanner.css?v=811',
  './code-scanner.js?v=1229',
  './portfolio-camera.js?v=811',
];
let optionalWarmup = null;
let clientFlexibleWarmup = null;
const CLIENT_FLEXIBLE_ASSETS = ['./index.html', './app.js?v=1229', './client-offline-flexible.js?v=946', './client-rose-surfaces.css?v=20261218-rose'];

async function populateCore() {
  const cache = await caches.open(CACHE);
  await cache.addAll(ASSETS.map(asset => new Request(asset, { cache:'reload' })));
  // Both install and repair must match the shell to this worker before readiness.
  const shell = await cache.match('./provider.html');
  const script = (await shell?.text())?.match(/<script\s+src=["'](?:\.\/)?(provider\.js\?v=\d+)["']/i)?.[1];
  if (!script || !ASSETS.includes('./' + script)) throw new Error('provider_version_mismatch');
  const icons = await cache.match('./ui-icons.svg');
  if (!icons) throw new Error('icons_not_cached');
  await cache.put('./ui-icons.svg?v=1023', icons);
  await cache.put(CACHE_READY, new Response('ready'));
}

async function removeOlderCoreCaches() {
  const version = Number(CACHE.match(/v(\d+)$/)?.[1]);
  try {
    for (const key of await caches.keys()) {
      if (!key.startsWith(CACHE_PREFIX)) continue;
      const suffix = key.slice(CACHE_PREFIX.length);
      if (/^v\d+$/.test(suffix) && Number(suffix.slice(1)) < version) await caches.delete(key);
    }
  } catch { /* Cleanup cannot invalidate a completed installation. */ }
}

// An unchanged script does not fire install again after a failed addAll.
let repairingCore;
let nextRepairAt = 0;
let repairDelay = 1500;
async function coreReady() {
  if (await safeCacheMatch(CACHE_READY, { cacheName:CACHE })) return true;
  if (repairingCore) return repairingCore;
  if (self.navigator?.onLine === false || Date.now() < nextRepairAt) return false;
  repairingCore = populateCore().then(async () => {
    await removeOlderCoreCaches();
    return true;
  }).catch(() => false).finally(() => {
    nextRepairAt = Date.now() + repairDelay;
    repairDelay = Math.min(60000, repairDelay * 2);
    repairingCore = null;
  });
  return repairingCore;
}

self.addEventListener('message', event => {
  if (event.data?.type === 'site-update-version') {
    event.waitUntil(coreReady().then(ready => {
      event.ports?.[0]?.postMessage({ version:Number(CACHE.match(/v(\d+)$/)?.[1]), ready:Boolean(ready) });
    }));
    return;
  }
  if (event.data?.type === 'warm-client-flexible') {
    if (!clientFlexibleWarmup) {
      clientFlexibleWarmup = (async () => {
        if (!await safeCacheMatch(CACHE_READY, { cacheName:CACHE })) throw new Error('precache_incomplete');
        const cache = await caches.open(CACHE);
        for (const asset of CLIENT_FLEXIBLE_ASSETS) {
          if (await cache.match(asset)) continue;
          await cache.add(asset);
        }
      })().finally(() => { clientFlexibleWarmup = null; });
    }
    event.waitUntil(clientFlexibleWarmup.then(() => {
      event.ports?.[0]?.postMessage({ ready:true, cache:CACHE });
    }).catch(() => {
      event.ports?.[0]?.postMessage({ ready:false, cache:CACHE });
    }));
    return;
  }
  if (event.data?.type !== 'warm-provider-features') return;
  if (!optionalWarmup) {
    optionalWarmup = (async () => {
      await coreReady();
      const cache = await caches.open(CACHE);
      for (const asset of OPTIONAL_ASSETS) {
        if (self.navigator?.onLine === false) break;
        if (await cache.match(asset)) continue;
        try { await cache.add(asset); } catch { /* Retry missing features on the next warmup. */ }
      }
    })().finally(() => { optionalWarmup = null; });
  }
  event.waitUntil(optionalWarmup.then(() => event.ports?.[0]?.postMessage({finished:true}),
    () => event.ports?.[0]?.postMessage({finished:false})));
});

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // An already complete installation of this version must survive a stale response.
    if (!await safeCacheMatch(CACHE_READY, { cacheName:CACHE })) {
      try {
        await populateCore();
      } catch {
        // Let the network-safe worker replace a broken one, but retain older offline caches.
        try { await caches.delete(CACHE); } catch {}
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    if (await safeCacheMatch(CACHE_READY, { cacheName:CACHE })) {
      await removeOlderCoreCaches();
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;
  if (/^\/(?:rest|auth|functions|storage)\//.test(requestUrl.pathname)) return;
  if (event.request.mode === 'navigate') event.respondWith(navigationResponse(event));
  else event.respondWith(assetResponse(event.request));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const requestedView = event.notification.data?.view;
  const view = ['bookings', 'clients', 'messages', 'notifications', 'waitlist', 'analytics', 'schedule', 'services', 'organization', 'portfolio', 'settings', 'more'].includes(requestedView) ? requestedView : 'notifications';
  const targetUrl = new URL(event.notification.data?.url || `./provider.html?view=${view}`, self.location.href).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type:'window', includeUncontrolled:true });
    const providerWindow = windows.find(client => new URL(client.url).pathname.endsWith('/provider.html'));
    if (providerWindow) {
      await providerWindow.focus();
      providerWindow.postMessage({ type:'open-provider-view', view });
      return;
    }
    await self.clients.openWindow(targetUrl);
  })());
});

function navigationShell(request) {
  const path = new URL(request.url).pathname;
  if (path.endsWith('/help/article.html')) return './help/article.html';
  if (path.endsWith('/help/category.html')) return './help/category.html';
  if (path.endsWith('/help/') || path.endsWith('/help/index.html')) return './help/index.html';
  if (path.endsWith('/booking.html')) return './booking.html';
  if (path.endsWith('/my-bookings.html')) return './my-bookings.html';
  if (path.endsWith('/messages.html')) return './messages.html';
  if (path.endsWith('/support.html')) return './support.html';
  if (path.endsWith('/waitlist-offer-provider.html')) return './waitlist-offer-provider.html';
  if (path.endsWith('/waitlist.html')) return './waitlist.html';
  if (path.endsWith('/provider.html')) return './provider.html';
  if (path.endsWith('/privacy.html')) return './privacy.html';
  if (path.endsWith('/terms.html')) return './terms.html';
  return './index.html';
}

async function navigationResponse(event) {
  const request = event.request;
  const shell = navigationShell(request);
  const cacheReady = Boolean(await safeCacheMatch(CACHE_READY, { cacheName:CACHE }));
  const cached = cacheReady ? await safeCacheMatch(shell, { cacheName:CACHE }) : undefined;
  const cachedNetworkFirst = cached && (shell.startsWith('./help/') || request.cache === 'reload' || request.cache === 'no-cache');
  const networkController = cachedNetworkFirst ? new AbortController() : null;
  if (networkController && request.signal) {
    if (request.signal.aborted) networkController.abort();
    else request.signal.addEventListener('abort', () => networkController.abort(), { once:true });
  }
  const update = (networkController ? fetch(request, { signal:networkController.signal }) : fetch(request)).then(async response => {
    if (response.ok) await safeCachePut(shell, response.clone());
    return response;
  });
  // Help pages and explicit reloads must deliver the fresh shell in this navigation, not the next one.
  if (cachedNetworkFirst) {
    let deadline;
    try {
      const fresh = await Promise.race([update, new Promise(resolve => { deadline = setTimeout(() => { networkController.abort(); resolve(null); }, 4000); })]);
      if (fresh?.ok) return fresh;
    } catch { /* Preserve the complete offline shell when the network is unavailable. */ }
    finally { clearTimeout(deadline); }
    event.waitUntil(update.catch(() => {}));
    return cached;
  }
  if (cached) {
    event.waitUntil(update.catch(() => {}));
    return cached;
  }
  try { return await update; }
  catch {
    return (await safeCacheMatch(shell))
      || (await safeCacheMatch('./offline.html'))
      || (await safeCacheMatch('./provider.html'))
      || new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Нет соединения</title><h1>Нет соединения</h1><p>Проверьте интернет и попробуйте открыть страницу ещё раз.</p><a href="">Повторить</a>', { status:503, headers:{ 'Content-Type':'text/html; charset=utf-8' } });
  }
}

async function assetResponse(request) {
  const cached = await safeCacheMatch(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') await safeCachePut(request, response.clone());
  return response;
}

async function safeCacheMatch(request, options) {
  try { return await caches.match(request, options); }
  catch { return undefined; }
}

async function safeCachePut(request, response) {
  try { await (await caches.open(CACHE)).put(request, response); }
  catch { /* A working network response must not depend on cache writes. */ }
}

// A one-shot sync never opens a window. Older browsers retain the foreground queue.
if(typeof importScripts==='function' && self.registration?.sync){
  const version=CACHE.split('-v').pop();
  importScripts('./vendor/supabase-2.112.4.min.js','./provider-bg-auth.js?v='+version,'./provider-bg-worker.js?v='+version);
  // The public configuration uses a classic window export.
  try{
    self.window=self;
    importScripts(ASSETS.find(path=>path.startsWith('./config.js?')));
  }finally{delete self.window;}
  importScripts(ASSETS.find(path=>path.startsWith('./reliability.js?')));
  self.addEventListener('sync',event=>{
    if(event.tag!==self.MinutaBookingBackground.tag)return;
    event.waitUntil(syncProBookings());
  });
}
async function syncProBookings(){
  const openPage=async()=> (await self.clients.matchAll({type:'window',includeUncontrolled:true})).some(client=>{
    const url=new URL(client.url);
    return ['provider.html','waitlist-offer-provider.html','support.html'].some(file=>url.pathname===new URL(file,self.registration.scope).pathname);
  });
  if(!navigator.locks || await openPage())return;
  const {supabaseUrl,supabaseKey}=self.MINUTA_CONFIG;
  const auth=self.MinutaBookingBackground.adapter(supabaseUrl,true);
  const db=self.supabase.createClient(supabaseUrl,supabaseKey,{
    auth:{...auth,autoRefreshToken:false,detectSessionInUrl:false,persistSession:true},
    db:{retry:false},
    global:{fetch:(input,options)=>fetch(input,{...options,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)})}
  });
  try{await self.MinutaBookingWorker.run({db,store:self.MinutaReliability,storage:auth.storage,locks:navigator.locks,openPage});}
  finally{await db.auth.dispose?.();}
}
