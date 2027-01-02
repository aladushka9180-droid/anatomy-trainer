import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

// Isolated real service-worker update test, not installed-application or production E2E.
// MINUTA_BASELINE_REF (or first CLI argument) must identify the exact old release.
const baselineInput = process.env.MINUTA_BASELINE_REF || process.argv[2];
assert.ok(baselineInput, 'Specify a pinned baseline through MINUTA_BASELINE_REF or the first argument');
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(appRoot, '..');
const baseline = execFileSync('git', ['rev-parse', '--verify', `${baselineInput}^{commit}`],
  { cwd:repoRoot, encoding:'utf8' }).trim();
const oldFile = path => execFileSync('git', ['show', `${baseline}:minuta-online-booking/${path}`],
  { cwd:repoRoot, maxBuffer:32 * 1024 * 1024 });
const newFile = path => readFileSync(resolve(appRoot, path));
const prefix = '/minuta-online-booking/';
const cachePrefix = 'massage-izhevsk-';
const executableModules = ['group-bookings.js', 'benefit-management.js', 'retention-management.js'];
// Verify full application bytes without running authenticated/bootstrap code in the inert shell.
const modules = [...executableModules, 'app.js', 'free-slots-share.js', 'provider.js', 'payment-management.js',
  'payroll-management.js', 'inventory-management.js', 'loyalty-management.js'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function snapshot(read, requiredModules = modules) {
  const worker = read('sw.js');
  const source = worker.toString('utf8');
  const version = source.match(/const CACHE = `\$\{CACHE_PREFIX\}v(\d+)`;/)?.[1];
  assert.ok(version, 'Cannot identify the real worker cache version');
  const assetBlock = source.match(/const ASSETS = \[([\s\S]*?)\];/)?.[1];
  assert.ok(assetBlock, 'Cannot identify the real worker asset manifest');
  const assets = [...assetBlock.matchAll(/'([^']+)'/g)].map(match => match[1]);
  const files = new Map([['sw.js', worker]]);
  if (source.includes("'./provider-bg-worker.js?v='+version")) {
    files.set('provider-bg-worker.js', read('provider-bg-worker.js'));
  }
  for (const asset of assets) {
    const relative = asset.split('?')[0].replace(/^\.\//, '') || 'index.html';
    assert.ok(!relative.split('/').includes('..') && !relative.includes('\\'), 'Unexpected manifest traversal');
    if (!files.has(relative)) files.set(relative, read(relative));
  }
  for (const module of [...modules, 'report-reconciliation.js']) if (!files.has(module)) files.set(module, read(module));
  for(const page of ['index.html','booking.html','my-bookings.html','waitlist.html']) if(!files.has(page)) files.set(page,read(page));
  for (const module of requiredModules) assert.ok(assets.some(asset => asset.split('?')[0] === `./${module}`), `${module} missing from cache manifest`);
  return { version, files, assets, cache:`${cachePrefix}v${version}` };
}
const newModules = [...modules, 'report-reconciliation.js'];
const oldRelease = snapshot(oldFile, ['group-bookings.js', 'provider.js']);
const newCoreModules = ['group-bookings.js', 'provider.js', 'provider-bg-auth.js', 'report-reconciliation.js', 'provider-service-actions.js', 'provider-service-actions.css', 'booking-policy-management.js'];
const offlineModules = [...new Set([...newCoreModules, ...executableModules])];
const newRelease = snapshot(newFile, newCoreModules);
const organizationRequests = { ...providerOrganizationRequests(newRelease), ...providerStatusThemeRequests(newRelease) };
const salesVersion = newRelease.files.get('provider.html').toString('utf8').match(/commerce-management\.js\?v=(\d+)/)?.[1];
assert.equal(salesVersion, newRelease.version);
for (const name of ['adapter','data','draft','import','view','style']) {
  const file = name === 'view' ? 'commerce-catalog.js' : name === 'style' ? 'commerce-catalog.css' : `commerce-catalog-${name}.js`;
  assert.ok(!newRelease.assets.some(asset => asset.split('?')[0] === './'+file));
  organizationRequests[file] = `./${file}?v=${salesVersion}`;
}
// Pin real consumers independently of the warmup list. Keep the navigation shells inert.
const messageShells = ['messages.html', 'support.html'];
const messageCommon = ['messages-center.css', 'messages-core.js', 'provider-messages-center.js'];
const messageFiles = [...messageCommon, 'client-messages.js', 'support-console.js'];
const scheduleFiles = ['provider-schedule-bpp.js', 'provider-schedule-bpp.css', 'schedule-break-icons.js', 'provider-schedule-bpp-mobile.js', 'provider-schedule-bpp-mobile.css'];
const helpStatisticsFiles = ['provider-help-workspace.js', 'settings-smart-search.js', 'statistics-audit-provider.js', 'statistics-branch-scope.js'];
for (const [html, files] of [
  ['provider.html', messageCommon],
  ['provider.html', scheduleFiles],
  ['provider.html', helpStatisticsFiles.filter(file => file !== 'settings-smart-search.js')],
  ['provider.html', ['booking-policy-management.js', 'pro-settings-soft.css']],
  ['messages.html', [...messageCommon, 'client-messages.js']],
  ['support.html', [...messageCommon, 'support-console.js']]
]) {
  const refs = [...newFile(html).toString('utf8').matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)]
    .map(match => match[1].replace(/^\.\//, ''));
  for (const file of files) {
    const url = file + '?v=1226';
    assert.deepEqual(refs.filter(ref => ref.split('?')[0] === file), [url], html + ': ' + file);
    organizationRequests[file] = './' + url;
  }
}
assert.ok(newFile('provider.js').toString('utf8').includes("loadProviderFeatureScript('provider-telegram-access.js')"));
organizationRequests['provider-telegram-access.js'] = './provider-telegram-access.js?v=1226';
assert.ok(newFile('provider.js').toString('utf8').includes("loadProviderFeatureScript('telegram-account-qr.js')"));
organizationRequests['telegram-account-qr.js'] = './telegram-account-qr.js?v=1226';
assert.ok(newFile('provider.js').toString('utf8').includes("loadProviderFeatureScript('settings-smart-search.js')"));
organizationRequests['settings-smart-search.js'] = './settings-smart-search.js?v=1226';
const organizationModules = Object.keys(organizationRequests);
// Serve existing optional bytes for the real worker's warmup only. This list
// never chooses the request keys asserted by the regression below.
const providerOptionalBlock = newRelease.files.get('sw.js').toString('utf8')
  .match(/const OPTIONAL_ASSETS = \[([\s\S]*?)\];/)?.[1];
assert.ok(providerOptionalBlock, 'Provider optional warmup list must be present');
const providerOptionalAssets = [...providerOptionalBlock.matchAll(/'([^']+)'/g)].map(match => match[1]);
for (const file of ['retention-personal-data.js','retention-personal.js','retention-personal.css']) {
  const matches = asset => asset.split('?')[0] === './' + file;
  assert.ok(!newRelease.assets.some(matches));
  assert.deepEqual(providerOptionalAssets.filter(matches), [organizationRequests[file]]);
}
for (const file of [...messageFiles, ...messageShells, ...scheduleFiles, ...helpStatisticsFiles, 'pro-settings-soft.css', 'telegram-account-qr.js']) {
  const matches = asset => asset.split('?')[0] === './' + file;
  assert.ok(!newRelease.assets.some(matches), file + ' must stay out of the core precache');
  assert.deepEqual(providerOptionalAssets.filter(matches), [organizationRequests[file] ?? './' + file]);
}
for (const asset of providerOptionalAssets) {
  const file = asset.split('?')[0].replace(/^\.\//, '');
  assert.ok(!file.split('/').includes('..') && !file.includes('\\'), 'Unexpected optional manifest traversal');
  if (!newRelease.files.has(file)) newRelease.files.set(file, newFile(file));
}
newRelease.files.set('client-offline-flexible.js', newFile('client-offline-flexible.js'));
const clientFlexibleAssetBlock = newRelease.files.get('sw.js').toString('utf8')
  .match(/const CLIENT_FLEXIBLE_ASSETS = \[([^\]]+)\];/)?.[1];
assert.ok(clientFlexibleAssetBlock, 'Client flexible asset list must be present');
const clientFlexibleAssets = [...clientFlexibleAssetBlock.matchAll(/'([^']+)'/g)].map(match => match[1]);
for (const asset of clientFlexibleAssets) {
  const file = asset.split('?')[0].replace(/^\.\//, '');
  if (!newRelease.files.has(file)) newRelease.files.set(file, newFile(file));
}
const clientFlexibleRequest = clientFlexibleAssets.find(asset => asset.startsWith('./client-offline-flexible.js?v='));
assert.ok(clientFlexibleRequest, 'Client flexible script must be listed for offline warming');
const failedAsset = newRelease.assets.find(asset => {
  const file = asset.split('?')[0].replace(/^\.\//, '');
  return /\?v=\d+$/.test(asset) && oldRelease.files.has(file)
    && !oldRelease.files.get(file).equals(newRelease.files.get(file));
});
assert.ok(failedAsset, 'The update fixture needs a changed versioned core asset');
const failedAssetFile = failedAsset.split('?')[0].replace(/^\.\//, '');
const failedAssetVersion = failedAsset.match(/\?v=(\d+)$/)[1];
assert.ok(newRelease.assets.some(asset => asset.split('?')[0] === './report-reconciliation.js'), 'New report module must be cached');
assert.ok(!newRelease.assets.includes(`./benefit-management.js?v=${newRelease.version}`), 'Benefits must be cached on first use, not during install');
assert.ok(!newRelease.assets.includes(`./retention-management.js?v=${newRelease.version}`), 'Retention must be cached on first use, not during install');
assert.notEqual(newRelease.version, oldRelease.version, 'The candidate must have a new cache version');

const moduleRequest = (release, module) => release.assets.find(asset => asset.split('?')[0] === `./${module}`)
  || `./${module}?v=${release.version}`;

// Derive request keys from real provider SOURCE, never from the worker manifest.
// Only the version initializer, loader URL expression and three URL-only CSS
// snippets run in a VM. No provider body, controller, Auth or SDK is evaluated.
function providerOrganizationRequests(release) {
  const base = new URL(`https://pwa-source.invalid${prefix}`);
  const provider = release.files.get('provider.js').toString('utf8');
  const html = release.files.get('provider.html').toString('utf8');
  const providerRequest = html.match(/<script\b[^>]*\bsrc="(provider\.js\?[^"]+)"/)?.[1];
  const versionExpression = provider.match(/const providerAssetVersion = (\(\(\) => \{[\s\S]*?\}\)\(\));/)?.[1];
  const loaderExpression = provider.match(/function loadProviderFeatureScript\(path\) \{[\s\S]*?\n  const source = ([^\n]+);/)?.[1];
  const definitions = provider.match(/const organizationFeatureDefinitions = new Map\(\[([\s\S]*?)\n\]\);/)?.[1];
  assert.ok(providerRequest && versionExpression && loaderExpression && definitions, 'Real provider lazy URL SOURCE must be identifiable');
  const currentScript = new URL(providerRequest, base).href;
  const providerAssetVersion = runInNewContext(versionExpression, { URL, document:{ currentScript:{ src:currentScript } }, location:{ href:currentScript } });
  assert.ok(providerAssetVersion, 'Provider header must supply the lazy asset version');
  const paths = [...definitions.matchAll(/\b(?:before|script)\s*:\s*'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual([...paths].sort(), [
    'benefit-management.js', 'certificate-designer.js', 'certificate-renderer.js',
    'commerce-management.js', 'four-provider-tools.js', 'inventory-management.js', 'inventory-soft-ui.js',
    'loyalty-program-v166.js', 'org-plan-license-ui.js', 'payroll-management.js', 'resource-management.js',
    'retention-management.js', 'retention-mobile-ui.js', 'shift-management.js', 'team-schedule-ui.js'
  ], 'Organization features must retain every lazy script and dependency exactly once');
  assert.ok(paths.every(path => /^[a-z0-9][a-z0-9/-]*\.js$/.test(path)), 'Unexpected organization feature path');
  // Check the series loader independently of the worker's warmup manifest.
  const adapter = newFile('repeat-series-provider.js').toString('utf8');
  assert.ok(provider.includes("loadProviderFeatureScript('repeat-series-provider.js')"));
  assert.ok(adapter.includes("['repeat-series-plan.js','repeat-series-submit.js'].map(loadProviderFeatureScript)"));
  const seriesStyle = adapter.match(/style\.href=([^;]+);/)?.[1];
  assert.ok(seriesStyle, 'The series style URL must be identifiable');
  paths.push('repeat-series-provider.js', 'repeat-series-plan.js', 'repeat-series-submit.js');
  const personal = newFile('retention-personal-data.js').toString('utf8');
  assert.ok(provider.includes("loadProviderFeatureScript('retention-personal-data.js')"));
  assert.ok(personal.includes("loadProviderFeatureScript('retention-personal.js')"));
  paths.push('retention-personal-data.js','retention-personal.js');
  const requests = Object.fromEntries(paths.map(path => [path, `./${runInNewContext(loaderExpression, { path, providerAssetVersion, encodeURIComponent })}`]));
  const urlExpression = personal.match(/link\.href = ([^;]+);/)?.[1];
  assert.ok(urlExpression);
  const personalCSS = runInNewContext(urlExpression,{providerAssetVersion,encodeURIComponent});
  assert.equal(personalCSS, 'retention-personal.css?v=' + release.version);
  requests['retention-personal.css'] = './'+personalCSS;
  release.files.set('retention-personal.css',newFile('retention-personal.css'));
  const seriesCSS = runInNewContext(seriesStyle, { providerAssetVersion, encodeURIComponent });
  assert.equal(seriesCSS, 'repeat-series-plan.css?v=' + release.version);
  requests['repeat-series-plan.css'] = './' + seriesCSS;
  for (const path of paths) if (!release.files.has(path)) release.files.set(path, newFile(path));
  const team = release.files.get('team-schedule-ui.js').toString('utf8');
  const retention = release.files.get('retention-mobile-ui.js').toString('utf8');
  const loyalty = release.files.get('loyalty-program-v166.js').toString('utf8');
  const teamUrl = team.match(/const styleUrl = new URL\(source\);[\s\S]*?styleUrl\.pathname = [^\n;]+;/)?.[0];
  const retentionUrl = retention.match(/stylesheet\.href = ([^\n;]+);/)?.[1];
  const loyaltyUrl = loyalty.match(/const source = new URL\(moduleUrl[\s\S]*?sheet\.href = url\.href;/)?.[0];
  assert.ok(teamUrl && retentionUrl && loyaltyUrl, 'Real inherited stylesheet URL SOURCE must be identifiable');
  const styles = [
    ['team-schedule-ui.js', `${teamUrl}\nstyleUrl.href`, source => ({ source })],
    ['retention-mobile-ui.js', retentionUrl, scriptUrl => ({ scriptUrl })],
    ['loyalty-program-v166.js', `${loyaltyUrl}\nsheet.href`, moduleUrl => ({ moduleUrl, document:{ baseURI:base.href }, sheet:{} })]
  ];
  const stylePaths = [];
  for (const [module, expression, scope] of styles) {
    const parent = new URL(requests[module], base);
    const url = new URL(runInNewContext(expression, { URL, ...scope(parent.href) }), base);
    assert.equal(url.origin, base.origin); assert.ok(url.pathname.startsWith(base.pathname));
    assert.equal(url.search, parent.search, `${module} stylesheet must inherit the requested script query`);
    const path = url.pathname.slice(base.pathname.length);
    stylePaths.push(path); requests[path] = `./${path}${url.search}`;
    if (!release.files.has(path)) release.files.set(path, newFile(path));
  }
  assert.deepEqual(stylePaths.sort(), ['loyalty-soft-ui.css', 'retention-mobile-ui.css', 'team-schedule-ui.css']);
  return requests;
}

// Read presentation request keys from the actual HTML, independently of OPTIONAL_ASSETS.
function providerStatusThemeRequests(release) {
  const html = release.files.get('provider.html').toString('utf8');
  const refs = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map(match => match[1]);
  // Independent consumer contracts pin the reviewed presentation bytes/queries.
  // A worker release does not require every unchanged explicit consumer to change.
  const contracts = [
    {"file": "code-scanner.js", "request": "code-scanner.js?v=1226", "bytes": 8245, "sha256": "8b03dbb01852c523ef3d4b75483988098e57a89db1150d45ea7f0deb72eec3c4"},
    {"file": "statistics-audit-provider.js", "request": "statistics-audit-provider.js?v=1226", "bytes": 77085, "sha256": "32f4d278cbde7194b405a9c5bcd51a3f5bdbfc1bfa03784c37c85c59480e5548"},
    {"file": "statistics-audit-ui.css", "request": "statistics-audit-ui.css?v=1226", "bytes": 43057, "sha256": "7d98111e2fff5c1530c625b5ba56f2bda36e669684486022749db20edeaef263"},
    {"file": "report-export-provider.js", "request": "report-export-provider.js?v=1226", "bytes": 26894, "sha256": "aef5e5fdec494877ba61a367a4db5b5d0dba5bb2657b7a8e8a68379cb6110e91"},

    {"file": "finance-center.js", "request": "finance-center.js?v=1226", "bytes": 124498, "sha256": "15e07bb6fde1d498ea982ad39fc7c6a5e6ce4fd71215b2c4bf8ff3a905df610c"},
    {"file": "finance-center.css", "request": "finance-center.css?v=1226", "bytes": 63500, "sha256": "cedcb7178683892ddf9e429847183912944e3429ee1f06e4bf5fc97397116461"},
    {"file": "provider-schedule-type.css", "request": "provider-schedule-type.css?v=1226", "bytes": 32940, "sha256": "34421cea0e2f07cc47ee094428e906e96c406b7e8592aad7cbe179004470a41e"},
    {"file": "settings-mobile-minimalism.css", "request": "settings-mobile-minimalism.css?v=1226", "bytes": 18857, "sha256": "ba0c6438cd480c92a657433f4c54722bc6ee5ecb26ca6fe773b3eb0d7547a07f"},
    {"file": "subscription-pricing.css", "request": "subscription-pricing.css?v=1226", "bytes": 29651, "sha256": "141f531d673ef79632ef11e8a1f789aaf930e21d5b6f53df273067b75029ca8f"},
    {"core": true, "file": "batch-bookings.js", "request": "batch-bookings.js?v=1226", "bytes": 29333, "sha256": "9012b6750a948cf2ca791533d2f9dbe34579c7f644b99d45022c7b9d217cbeed"},
    {"file": "client-records.css", "request": "client-records.css?v=1226", "bytes": 38961, "sha256": "1d1160e39d317c8bdc9b9c23eb5dd22acc0090a807c0724c4c62b73fad26e9d2"},
    {"file": "client-records.js", "request": "client-records.js?v=1226", "bytes": 32125, "sha256": "056b98f0394ece1cc2d99e72c941f0b41dc489cc6ece0cf8a891b18f2850e321"},
    {"file": "certificate-designer.css", "request": "certificate-designer.css?v=1226", "bytes": 49954, "sha256": "8469c8f9eb56824df015300e124da41cd1188ce319d747f4e3016188b9993a83"},
    {"file": "provider-service-studio.js", "request": "provider-service-studio.js?v=1226", "bytes": 28942, "sha256": "e644fc87264c1be8d6c5796c50e49c4d11f8f831e55c1c94af7ce7763f63561c"},
    {"file": "provider-service-studio.css", "request": "provider-service-studio.css?v=1226", "bytes": 22669, "sha256": "984308df2959b27496d6a3143fa97c0389328a046b09d1771d09813e9556037a"},
    {"file": "service-presets.js", "request": "service-presets.js?v=1226", "bytes": 28002, "sha256": "fc1971992c0168e515989a5101fa1136a8a4eed8f1c477bb7ac9a7026c0a5f9c"},
    {"file": "client-loyalty-frames.css", "request": "client-loyalty-frames.css?v=1226", "bytes": 7342, "sha256": "b48011d16daf3e2e6c7063610d1440c68673e1ff1d686e65351200a1aee14bee"},
    {"file": "client-loyalty-frames.js", "request": "client-loyalty-frames.js?v=1226", "bytes": 7010, "sha256": "a0e5a0879c917f2cfde2dea2830e69797e573a41e85471a87140afdaa6929242"},
    { file:'provider-service-actions.css', request:'provider-service-actions.css?v=1226',
      bytes:28858, sha256:'20b4f048cbc770b5ca2dd6814454fdba0a3ac080dabdf528497b33c43862f2ad', core:true },
      {
        "file": "client-profile-card.js",
        "request": "client-profile-card.js?v=1226",
        "bytes": 31162,
        "sha256": "ae6b6aa912beb4730c646e040decee9d11920e74d48601adee9798623f08d5cb"
      },
      {
        "file": "client-profile-card.css",
        "request": "client-profile-card.css?v=1226",
        "bytes": 50087,
        "sha256": "eabd6c86f33d9d53d59bd824f406e91e5098a7797fc08fb8df0583d3f0dfbd71"
      },
      {
        "file": "client-directory-soft.js",
        "request": "client-directory-soft.js?v=1226",
        "bytes": 3798,
        "sha256": "aee06aa3d8a520f1793c4bbe79f084d6550e73aba1f7a4aea1ec94928ff817ae"
      },
    {
      "file": "provider-status-theme.css",
      "request": "provider-status-theme.css?v=1112",
      "bytes": 1438,
      "sha256": "69d00a3c79d5989bcfc8b62a0d353166a2c8c363e466f191eb4f26c32f4d8da7"
    },
    { file:'provider-day-actions.js', request:'provider-day-actions.js?v=1112' },
    { file:'provider-day-runtime.js', request:'provider-day-runtime.js?v=1226' },
    { file:'provider-day-actions.css', request:'provider-day-actions.css?v=1226' },
  ];
  const optionalBlock = release.files.get('sw.js').toString('utf8')
    .match(/const OPTIONAL_ASSETS = \[([\s\S]*?)\];/)?.[1];
  assert.ok(optionalBlock, 'Real worker optional request keys must be present');
  const optionalRefs = [...optionalBlock.matchAll(/'([^']+)'/g)].map(match => match[1]);
  const coreBlock = release.files.get('sw.js').toString('utf8').match(/const ASSETS = \[([\s\S]*?)\];/)?.[1];
  assert.ok(coreBlock, 'Real worker core request keys must be present');
  const coreRefs = [...coreBlock.matchAll(/'([^']+)'/g)].map(match => match[1]);
  const requests = {};
  // These modules inherit the provider script query, including the stylesheet.
  const [source, ...duplicates] = refs.filter(ref => ref.split('?')[0].replace(/^\.\//, '') === 'provider.js'); assert.ok(source && !duplicates.length, 'Expected one provider.js');
  const query = new URL(source, 'https://pwa-source.invalid').search;
  assert.equal(query, '?v=' + release.version);
  for (const name of ['client-guests.js', 'four-provider-tools.js', 'four-provider-tools.css', 'referral-program-v208.js', 'journal-app-frames.js', 'journal-apps-ui.js', 'product-price-labels.js', 'product-price-labels-ui.js', 'certificate-studio.js', 'certificate-studio.css']) {
    const request = './' + name + query;
    assert.deepEqual(optionalRefs.filter(ref => ref.split('?')[0] === './' + name), [request]);
    requests[name] = request;
  }
  for (const { file, request:expectedRequest, bytes, sha256, core } of contracts) {
    const matches = refs.filter(ref => ref.replace(/^\.\//, '').split('?')[0] === file);
    assert.equal(matches.length, 1, 'Exactly one actual presentation consumer for ' + file);
    const request = matches[0].replace(/^\.\//, '');
    assert.equal(request, expectedRequest, 'Exact independent presentation consumer query for ' + file);
    const workerMatches = (core ? coreRefs : optionalRefs).filter(ref => ref.replace(/^\.\//, '').split('?')[0] === file);
    assert.deepEqual(workerMatches, ['./' + request], 'Real worker must warm exactly the actual presentation request key for ' + file);
    if (!release.files.has(file)) release.files.set(file, newFile(file));
    const currentBytes = Buffer.from(release.files.get(file).toString('utf8').replace(/\r\n/g, '\n'));
    if (sha256) {
      assert.equal(currentBytes.length, bytes, 'Pinned presentation byte length for ' + file);
      assert.equal(sha(currentBytes), sha256, 'Pinned presentation SHA-256 for ' + file);
    }
    requests[file] = './' + request;
  }
  return requests;
}

function shell(release, route) {
  const providerSources = [...release.files.get('provider.html').toString('utf8')
    .matchAll(/<script\s+src=["']((?:\.\/)?provider\.js\?v=\d+)["']/gi)].map(match => match[1]);
  assert.equal(providerSources.length, 1, 'Expected one real provider script in the navigation shell');
  const [providerSource] = providerSources;
  assert.equal(providerSource.replace(/^\.\//, ''), 'provider.js?v=' + release.version, 'Wrong provider shell version');
  assert.ok(release.assets.includes('./' + providerSource.replace(/^\.\//, '')), 'Provider script missing from core');
  const modules = [...executableModules, ...(release === newRelease ? ['report-reconciliation.js'] : [])];
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Isolated PWA update</title><link rel="manifest" href="./provider.webmanifest?v=${release.version}">
    <body data-release="${release.version}" data-route="${route}"><h1>Isolated resource update</h1>
    <template><script src="${providerSource}"></script></template>
    ${modules.map(module => `<script src="${moduleRequest(release, module)}"></script>`).join('\n')}</body></html>`;
}
const mime = { '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.webmanifest':'application/manifest+json',
  '.html':'text/html', '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg' };
let phase = oldRelease;
let forceServerOffline = false;
let failNewAsset = false;
let failedAssetRequests = 0;
const serverErrors = [];
const server = createServer((request, response) => {
  try {
    // Browser offline emulation can still let service-worker fetches reach loopback.
    if (forceServerOffline) { request.socket.destroy(); return; }
    const rawPath = decodeURIComponent(String(request.url || '').split('?')[0]);
    if (!['GET', 'HEAD'].includes(request.method) || !rawPath.startsWith(prefix)
      || rawPath.includes('\\') || rawPath.includes('\0') || rawPath.split('/').includes('..')) {
      response.writeHead(400).end('Invalid request'); return;
    }
    const relative = rawPath.slice(prefix.length) || 'index.html';
    const absolute = resolve(appRoot, relative);
    if (!absolute.startsWith(appRoot + sep) || !phase.files.has(relative)) {
      response.writeHead(404).end('Not found'); return;
    }
    const url = new URL(request.url, 'http://localhost');
    if (failNewAsset && relative === failedAssetFile && url.searchParams.get('v') === failedAssetVersion) {
      failedAssetRequests += 1;
      response.writeHead(503, { 'Cache-Control':'no-store' }).end('Simulated incomplete release'); return;
    }
    // Inert navigation shells prevent auth/bootstrap and user-data requests. Worker/assets remain real bytes.
    const content = relative.endsWith('.html') && relative!=='offline.html' ? Buffer.from(shell(phase,relative)) : phase.files.get(relative);
    response.writeHead(200, { 'Content-Type':mime[extname(relative)] || 'application/octet-stream',
      'Cache-Control':'no-store', 'Service-Worker-Allowed':prefix,
      'Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; object-src 'none'; base-uri 'none'" });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch (error) {
    serverErrors.push(error.message);
    response.writeHead(500).end('Fixture failure');
  }
});
let browser;
try {
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const modulePath = process.env.MINUTA_PLAYWRIGHT_MODULE;
  const playwrightModule = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
  const { chromium, devices } = playwrightModule.default || playwrightModule;
  browser = await chromium.launch({ headless:true,
    ...(process.env.BROWSER_CHANNEL ? { channel:process.env.BROWSER_CHANNEL } : {}) });
  const target = `${origin}${prefix}provider.html`;
  const retryOnly = process.env.MINUTA_PWA_RETRY_ONLY === '1';
  if (!retryOnly) {
  const device = process.env.MINUTA_PWA_DEVICE ? devices[process.env.MINUTA_PWA_DEVICE] : {};
  assert.ok(device, 'Unknown Playwright device profile');
  const context = await browser.newContext({ ...device, serviceWorkers:'allow' });
  const externalRequests = [], pageErrors = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) {
      externalRequests.push(route.request().url()); return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(target);
  await page.evaluate(async ({ prefix, version }) => {
    await navigator.serviceWorker.register(`${prefix}sw.js?v=${version}`, { scope:prefix, updateViaCache:'none' });
    await navigator.serviceWorker.ready;
  }, { prefix, version:oldRelease.version });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.reload();

  // Recent baselines already lazy-cache secondary sections. Model a user who
  // opened these sections before upgrading, rather than requiring every module
  // to block installation. Bytes still come through the real worker and are hashed.
  await page.evaluate(async ({prefix,version,modules}) => {
    for(const module of modules) {
      const response=await fetch(`${prefix}${module}?v=${version}`);
      if(!response.ok) throw new Error(`Baseline warmup failed: ${module}`);
      await response.arrayBuffer();
    }
  }, {prefix,version:oldRelease.version,modules});

  async function cacheHashes(release, requestedModules = release === newRelease ? newCoreModules : modules,
    requests = Object.fromEntries(requestedModules.map(module => [module, moduleRequest(release, module)]))) {
    return page.evaluate(async ({ cacheName, prefix, requests }) => {
      const cache = await caches.open(cacheName);
      const result = {};
      for (const [module, request] of Object.entries(requests)) {
        const response = await cache.match(`${prefix}${request.replace(/^\.\//, '')}`);
        if (!response) throw new Error(`Missing cached module ${module}`);
        const bytes = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        result[module] = [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      }
      return result;
    }, { cacheName:release.cache, prefix, requests });
  }
  const expectedHashes = (release, requestedModules = release === newRelease ? newCoreModules : modules) =>
    Object.fromEntries(requestedModules.map(module => [module, sha(release.files.get(module))]));
  assert.deepEqual(await cacheHashes(oldRelease), expectedHashes(oldRelease));
  const originalController = await page.evaluate(() => navigator.serviceWorker.controller.scriptURL);
  await page.evaluate(async () => {
    const request = indexedDB.open('pwa-upgrade-preservation-check', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('records');
    const database = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction('records', 'readwrite');
    transaction.objectStore('records').put('preserved', 'offline-draft');
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
  });
  console.log(`PASS: pinned baseline ${baseline} cache v${oldRelease.version} controls the isolated page`);

  phase = newRelease;
  failNewAsset = true;
  const failedState = await page.evaluate(async ({ prefix, version }) => {
    const registration = await navigator.serviceWorker.register(`${prefix}sw.js?v=${version}`, { scope:prefix, updateViaCache:'none' });
    const candidate = registration.installing;
    if (!candidate) return 'no-installing-worker';
    if (candidate.state === 'redundant' || candidate.state === 'activated') return candidate.state;
    return new Promise(resolve => candidate.addEventListener('statechange', () => {
      if (candidate.state === 'redundant' || candidate.state === 'activated') resolve(candidate.state);
    }));
  }, { prefix, version:newRelease.version });
  assert.equal(failedState, 'activated', 'An incomplete precache must not keep a broken old worker active');
  assert.ok(failedAssetRequests > 0, 'The negative path must actually fail a required asset');
  await page.waitForFunction(version => navigator.serviceWorker.controller?.scriptURL.endsWith(`sw.js?v=${version}`), newRelease.version);
  assert.notEqual(await page.evaluate(() => navigator.serviceWorker.controller.scriptURL), originalController);
  assert.deepEqual(await cacheHashes(oldRelease), expectedHashes(oldRelease));
  const degradedCacheKeys = await page.evaluate(() => caches.keys());
  assert.ok(degradedCacheKeys.includes(oldRelease.cache), 'Failed precache must retain the older offline cache');
  await page.reload();
  assert.equal(await page.locator('body').getAttribute('data-release'), newRelease.version,
    'Normal F5 must reach the network under the replacement worker');
  const degradedWarmup = await page.evaluate(() => new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = event => resolve(event.data);
    navigator.serviceWorker.controller.postMessage({ type:'warm-client-flexible' }, [channel.port2]);
  }));
  assert.equal(degradedWarmup.ready, false, 'Incomplete precache must not unlock the client offline form');
  // The older shell remains available offline while the replacement precache is incomplete.
  forceServerOffline = true;
  await context.setOffline(true);
  await page.reload();
  assert.equal(await page.locator('body').getAttribute('data-release'), oldRelease.version);
  forceServerOffline = false;
  await context.setOffline(false);
  console.log('PASS: failed new precache replaces the broken worker and preserves old offline navigation');

  failNewAsset = false;
  await page.evaluate(async prefix => {
    const registration = await navigator.serviceWorker.getRegistration(prefix);
    await registration.unregister();
  }, prefix);
  await page.reload();
  await page.evaluate(async ({ prefix, version }) => {
    window.controllerChanges = 0;
    navigator.serviceWorker.addEventListener('controllerchange', () => { window.controllerChanges += 1; });
    await navigator.serviceWorker.register(`${prefix}sw.js?v=${version}`, { scope:prefix, updateViaCache:'none' });
  }, { prefix, version:newRelease.version });
  await page.waitForFunction(version => window.controllerChanges > 0
    && navigator.serviceWorker.controller?.scriptURL.endsWith(`sw.js?v=${version}`), newRelease.version);
  await page.waitForFunction(async ({ wanted, cachePrefix }) => {
    const keys = (await caches.keys()).filter(key => key.startsWith(cachePrefix));
    return keys.length === 1 && keys[0] === wanted;
  }, { wanted:newRelease.cache, cachePrefix });
  assert.deepEqual(await cacheHashes(newRelease), expectedHashes(newRelease));
  assert.equal(await page.evaluate(async () => {
    const request = indexedDB.open('pwa-upgrade-preservation-check');
    const database = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction('records', 'readonly');
    const value = await new Promise((resolve, reject) => {
      const lookup = transaction.objectStore('records').get('offline-draft');
      lookup.onsuccess = () => resolve(lookup.result);
      lookup.onerror = () => reject(lookup.error);
    });
    database.close();
    return value;
  }), 'preserved', 'SW recovery must not remove IndexedDB data');
  await page.reload();
  assert.equal(await page.locator('body').getAttribute('data-release'), newRelease.version);
  assert.equal(await page.evaluate(() => Boolean(window.MinutaGroupBookings && window.MinutaBenefits && window.MinutaRetention)), true);
  await page.evaluate(async ({ cacheName, assets }) => {
    navigator.serviceWorker.controller.postMessage({ type:'warm-client-flexible' });
    const cache = await caches.open(cacheName);
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if ((await Promise.all(assets.map(asset => cache.match(asset)))).every(Boolean)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Client offline assets were not warmed by the service worker: ${JSON.stringify({ assets, cached:(await cache.keys()).map(item => item.url).filter(url => /index\.html|app\.js|client-offline-flexible\.js/.test(url)) })}`);
  }, { cacheName:newRelease.cache, assets:clientFlexibleAssets });
  console.log(`PASS: v${newRelease.version} activates, removes old caches, and reloads the new module scripts`);

  // Do not fetch organizationRequests online: that would repair a stale-key
  // worker by demand-caching the very URLs this regression must distinguish.
  await page.evaluate(() => navigator.serviceWorker.controller.postMessage({ type:'warm-provider-features' }));
  await page.evaluate(async ({ cacheName, assets }) => {
    const cache = await caches.open(cacheName);
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if ((await Promise.all(assets.map(asset => cache.match(asset)))).every(Boolean)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Provider optional assets were not warmed by the service worker');
  }, { cacheName:newRelease.cache, assets:providerOptionalAssets });
  assert.deepEqual(await cacheHashes(newRelease, organizationModules, organizationRequests), expectedHashes(newRelease, organizationModules),
    'Real provider modules and stylesheets request keys must already exist exactly in the current warmed cache');

  forceServerOffline = true;
  await context.setOffline(true);
  const resourceResponses = [];
  const observedModules = [...new Set([...offlineModules, ...organizationModules])];
  page.on('response', response => {
    if (observedModules.some(module => new URL(response.url()).pathname.endsWith(`/${module}`))) {
      resourceResponses.push({ url:response.url(), serviceWorker:response.fromServiceWorker() });
    }
  });
  await page.reload();
  const offlineRequests = { ...Object.fromEntries(offlineModules.map(module => [module, moduleRequest(newRelease, module)])), ...organizationRequests };
  // First import in this page, offline after the normal optional warmup.
  assert.deepEqual(await page.evaluate(async version => {
    const adapter = await import('./commerce-catalog-adapter.js?v='+version);
    const view = await import(adapter.resourceUrl('./commerce-catalog.js'));
    return [typeof adapter.createCatalogAdapter, typeof view.attachCommerceCatalog];
  }, salesVersion), ['function','function']);
  const clientStylesheets = clientFlexibleAssets.filter(asset => asset.split('?')[0].endsWith('.css'));
  for (const asset of clientStylesheets) offlineRequests[asset.split('?')[0].replace(/^\.\//, '')] = asset;
  const iconUrl = newFile('provider.html').toString('utf8').match(/href="(ui-icons\.svg\?v=\d+)#icon-org"/)?.[1];
  assert.ok(iconUrl, 'The organization icon uses a versioned sprite URL');
  const offlineIcons = ['ui-icons.svg', iconUrl];
  for (const icon of offlineIcons) offlineRequests[icon] = `./${icon}`;
  const offlineHashes = await page.evaluate(async ({ prefix, requests }) => {
    const result = {};
    for (const [module, request] of Object.entries(requests)) {
      const response = await fetch(`${prefix}${request.replace(/^\.\//, '')}`);
      if (!response.ok) throw new Error(`Offline module HTTP ${response.status}`);
      const bytes = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
      result[module] = [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }
    return result;
  }, { prefix, requests:offlineRequests });
  assert.deepEqual(offlineHashes, {
    ...expectedHashes(newRelease, offlineModules),
    ...expectedHashes(newRelease, organizationModules),
    ...Object.fromEntries(clientStylesheets.map(asset => { const file = asset.split('?')[0].replace(/^\.\//, ''); return [file, sha(newRelease.files.get(file))]; })),
    ...Object.fromEntries(offlineIcons.map(icon => [icon, sha(newFile('ui-icons.svg'))]))
  }, 'Both legacy and versioned icon URLs must work offline with the released sprite');
  const clientFlexibleHash = await page.evaluate(async ({ prefix, request }) => {
    const response = await fetch(`${prefix}${request.replace(/^\.\//, '')}`);
    if (!response.ok) throw new Error('Offline client flexible script is unavailable');
    const bytes = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
    return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }, { prefix, request:clientFlexibleRequest });
  assert.equal(clientFlexibleHash, sha(newFile('client-offline-flexible.js')));
  assert.equal(await page.locator('body').getAttribute('data-release'), newRelease.version);
  assert.equal(await page.evaluate(() => Boolean(window.MinutaGroupBookings && window.MinutaBenefits)), true);
  assert.equal(await page.evaluate(() => typeof window.MinutaReportReconciliation?.amounts), 'function');
  assert.deepEqual(await cacheHashes(newRelease, offlineModules), expectedHashes(newRelease, offlineModules));
  assert.deepEqual(await cacheHashes(newRelease, organizationModules, organizationRequests), expectedHashes(newRelease, organizationModules));
  for (const module of observedModules) {
    const expected = offlineRequests[module].replace(/^\.\//, '');
    assert.ok(resourceResponses.some(response => response.url.endsWith(`/${expected}`) && response.serviceWorker),
      `${module} must be served by the real worker offline`);
  }
  // Both routes must select their own warmed shell, not the default, neutral or provider fallback.
  for (const route of messageShells) {
    const response = await page.goto(origin + prefix + route + '?audit=warm');
    assert.ok(response?.ok() && response.fromServiceWorker(), route + ' must navigate offline via the worker');
    assert.equal(await page.locator('body').getAttribute('data-route'), route);
    assert.equal(await page.locator('body').getAttribute('data-release'), newRelease.version);
  }
  assert.deepEqual(externalRequests, []);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(serverErrors, []);
  forceServerOffline = false;
  console.log('PASS: real provider modules and stylesheets URLs have exact warm-cache and offline SHA-256 hits');
  console.log('PASS: offline new resources match checkout SHA-256 and are served by the actual service worker');
  console.log('Isolated real-SW resource update: 4/4 passed; installed-PWA and production E2E not exercised');
  } else {
    phase = newRelease;
  }
  assert.ok(newRelease.assets.includes('./offline.html'),'Neutral offline page must be part of the atomic precache');
  const coldProfiles=[...[390,760,1440].map(width=>({name:String(width),viewport:{width,height:900}})),...['iPhone 13','Pixel 7'].map(name=>({...devices[name],name}))];
  const retryFailures=[];
  for(const {name,...profile} of coldProfiles) {
    const coldContext=await browser.newContext({...profile,serviceWorkers:'allow'});
    await coldContext.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const coldPage=await coldContext.newPage();await coldPage.goto(target);
    await coldPage.evaluate(async ({prefix,version})=>{await navigator.serviceWorker.register(`${prefix}sw.js?v=${version}`,{scope:prefix,updateViaCache:'none'});await navigator.serviceWorker.ready;},{prefix,version:newRelease.version});
    await coldPage.waitForFunction(()=>!!navigator.serviceWorker.controller);
    const cdp=await coldContext.newCDPSession(coldPage);const installability=await cdp.send('Page.getInstallabilityErrors');
    assert.deepEqual(installability.installabilityErrors.filter(error=>error.errorId!=='in-incognito'),[],'No candidate installability blockers other than isolated context');
    await coldContext.setOffline(true);
    forceServerOffline=true;
    for(const route of retryOnly ? ['booking.html'] : ['my-bookings.html','booking.html','index.html','waitlist.html']) {
      const requested=`${origin}${prefix}${route}?audit=cold#token=11111111-1111-4111-8111-111111111111`;
      const response=await coldPage.goto(requested);assert.equal(response.fromServiceWorker(),true);
      assert.equal(await coldPage.locator('h1').innerText(),'Нет соединения',`${name}: ${route} must use the neutral offline page`);
      assert.equal(await coldPage.locator('#authCard').count(),0,'Must not substitute provider login');
      assert.equal(await coldPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      const retry=coldPage.getByRole('button',{name:'Повторить'});assert.ok((await retry.boundingBox()).height>=44);
      if(route==='booking.html') {
        if(process.env.MINUTA_AUDIT_SCREENSHOTS){mkdirSync(process.env.MINUTA_AUDIT_SCREENSHOTS,{recursive:true});await coldPage.screenshot({path:resolve(process.env.MINUTA_AUDIT_SCREENSHOTS,`cold-offline-${name.replaceAll(' ','-')}.png`),scale:'css',fullPage:true});}
        await Promise.all([coldPage.waitForEvent('load'), retry.click()]);
        assert.equal(await coldPage.locator('h1').innerText(),'Нет соединения');
        if(coldPage.url()!==requested) retryFailures.push(`${name}: retry changed original URL fragment`);
      }
    }
    console.log(`PASS ${retryOnly ? 'offline Retry preserves original query and token' : 'cold offline neutral page and installability contract'}: ${name}`);
    await coldContext.close();
    forceServerOffline=false;
  }
  assert.deepEqual(retryFailures,[],'Retry must preserve private management fragments');
} finally {
  try { if (browser) await browser.close(); }
  finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
