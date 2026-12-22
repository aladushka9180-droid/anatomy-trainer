import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Actual provider markup, styles, navigation and lazy bootstrap. Module transport
// and feature controllers are local fixtures: no authenticated/server writes.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(resolve(root, 'provider.js'), 'utf8');
const html = readFileSync(resolve(root, 'provider.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
const navigation = source.slice(source.indexOf('function providerSectionViewKey('), source.indexOf('function canUseIosTransitions('));
const features = source.slice(source.indexOf('const organizationFeatureDefinitions ='), source.indexOf('\nbatchBookingsController =', source.indexOf('const organizationFeatureDefinitions =')));
const { chromium } = await import(process.env.MINUTA_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await chromium.launch({ headless:true, ...(process.env.BROWSER_CHANNEL ? { channel:process.env.BROWSER_CHANNEL } : {}) });
let passed = 0;
async function fixture(width = 390, selected = 'loyaltyPanel', { visible = true, role = 'owner', failed = false, deferred = false } = {}) {
  const page = await browser.newPage({ viewport:{ width, height:900 }, serviceWorkers:'block', bypassCSP:true });
  const unexpected = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://lazy.test') { unexpected.push(url.href); return route.abort(); }
    const file = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) return route.abort();
    try { return route.fulfill({ body:file.endsWith('provider.html') ? html : readFileSync(file), contentType:({ '.html':'text/html', '.css':'text/css', '.svg':'image/svg+xml', '.woff2':'font/woff2' })[extname(file)] || 'application/octet-stream' }); }
    catch { return route.fulfill({ status:404, body:'' }); }
  });
  await page.goto('https://lazy.test/provider.html');
  await page.evaluate(({ selected, visible, role, failed, deferred }) => {
    document.documentElement.classList.remove('provider-booting', 'requires-top-level');
    document.querySelector('#providerBoot').remove();
    document.querySelector('#dashboard').hidden = false;
    document.body.dataset.providerTheme = 'loft'; document.body.dataset.providerLayout = 'bento';
    document.querySelectorAll('.provider-view').forEach(e => e.hidden = e.dataset.providerPanel !== 'organization' || !visible);
    document.querySelector('#organizationWorkspace').hidden = false;
    document.querySelector('#organizationLoading').hidden = true;
    localStorage.setItem('minuta-provider-subsection-v1:organization', selected);
    Object.assign(window, { activeOrg:{ id:'org-a', current_role:role }, failed, deferred, loads:0, loadedScripts:[], binds:0, sets:0, notices:[], selected });
  }, { selected, visible, role, failed, deferred });
  await page.addScriptTag({ content:`
    const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
    const providerSectionSelections=new Map(), providerSectionPresentation=new Map(), PROVIDER_SECTION_STORAGE_PREFIX='minuta-provider-subsection-v1', PROVIDER_SECTION_COMPANIONS={};
    let sectionNavigationFrame=0, currentUser={id:'user-a'}, sessionGeneration=1;
    let certificateController=null,clientCertificateController=null,resourceController=null,shiftController=null,payrollController=null,commerceController=null,benefitController=null,loyaltyController=null,inventoryController=null,retentionController=null,orgPlanLicenseController=null;
    const organizationFeatureRequests=new Map(); let organizationFeatureContext='',organizationFeatureContextRevision=0;
    const providerFourController=null,providerFour=async()=>{}; // Optional tools have their own integration fixture.
    const organizationController={getActiveOrganization:()=>window.activeOrg};
    const db={},escapeHtml=x=>x,requireWrites=()=>true,applyWriteAvailability=()=>{},notify=x=>window.notices.push(x);
    const requestProviderConfirmation=async()=>false;
    const sessionIsCurrent=(id,generation)=>currentUser?.id===id&&sessionGeneration===generation;
    async function loadProviderFeatureScript(path){window.loads++;window.loadedScripts.push(path);if(window.deferred)await new Promise(resolve=>window.release=resolve);if(window.failed)throw Error('fixture network');}
    ${navigation}
    ${source.slice(source.indexOf('const openHistoryViews ='),source.indexOf('function openBookingSheet(id)'))}
    ${features}
    for (const [id, definition] of organizationFeatureDefinitions) {
      const apiName=({'certificateDesignerPanel':'MinutaCertificateDesigner','resourcesPanel':'MinutaResources','shiftsPanel':'MinutaShifts','payrollPanel':'MinutaPayroll','commercePanel':'MinutaCommerce','benefitsPanel':'MinutaBenefits','loyaltyPanel':'MinutaLoyalty','inventoryPanel':'MinutaInventory','retentionPanel':'MinutaRetention'})[id];
      window[apiName]={createController:()=>({bind(){window.binds++;},async setOrganization(org){window.sets++;const panel=document.getElementById(id);panel.hidden=false;panel.querySelector('.loading-state').hidden=true;const workspace=panel.querySelector('[id$="Workspace"]');if(workspace)workspace.hidden=false;}})};
    }
    prepareOrganizationFeatures(window.activeOrg);
    new MutationObserver(refreshSectionNavigation).observe($('#dashboard'),{attributes:true,subtree:true,attributeFilter:['hidden']});
    refreshSectionNavigation();
  ` });
  return { page, check:() => { assert.deepEqual(errors, []); assert.deepEqual(unexpected, []); } };
}
async function test(name, fn) { await fn(); passed++; console.log(`PASS ${name}`); }
try {
  for (const width of [390, 760, 1440]) for (const section of ['certificateDesignerPanel','resourcesPanel','shiftsPanel','payrollPanel','benefitsPanel','loyaltyPanel','inventoryPanel','retentionPanel']) {
    await test(`${width}px remembered ${section} loads once without a second click or focus theft`, async () => {
      const f = await fixture(width, section); try {
        await f.page.waitForFunction(() => window.sets === 1);
        assert.equal(await f.page.locator('#' + section).isVisible(), true);
        await f.page.evaluate(() => { for(let i=0;i<8;i++)refreshSectionNavigation(); });
        const expectedLoads = await f.page.evaluate(id => 1+[organizationFeatureDefinitions.get(id).before].flat().filter(Boolean).length, section);
        assert.deepEqual(await f.page.evaluate(() => ({ loads, binds, sets, focus:document.activeElement.tagName, overflow:document.documentElement.scrollWidth>innerWidth+2 })), { loads:expectedLoads, binds:1, sets:1, focus:'BODY', overflow:false });
        if (section === 'certificateDesignerPanel') assert.deepEqual(await f.page.evaluate(() => loadedScripts), ['certificate-renderer.js','certificate-designer.js']);
        if (section === 'inventoryPanel') assert.deepEqual(await f.page.evaluate(() => loadedScripts), ['inventory-soft-ui.js','inventory-management.js']);
        f.check();
      } finally { await f.page.close(); }
    });
  }
  for (const width of [390, 760, 1440]) await test(`${width}px setup help opens People and branches`, async () => {
    const f = await fixture(width, 'organizationOverviewSection'); try {
      await f.page.addScriptTag({ path:resolve(root, 'help/help-data.js') });
      await f.page.addScriptTag({ path:resolve(root, 'contextual-help.js') });
      await f.page.evaluate(() => document.addEventListener('click', event => {
        const target = event.target.closest('[data-section-target]');
        if (target) { event.preventDefault(); scrollToProviderSection(target); }
      }));
      const help = f.page.locator('#organizationOverviewSection [data-help-slug="organization-structure"]');
      await help.getByRole('button', { name:'С чего начать?' }).click();
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false);
      if (process.env.MINUTA_SCREENSHOT_DIR) await f.page.screenshot({ path:resolve(process.env.MINUTA_SCREENSHOT_DIR, `a01-help-${width}.png`), animations:'disabled' });
      await help.getByRole('button', { name:'Люди и филиалы' }).click();
      assert.equal(await f.page.locator('#organizationPeopleSection').isVisible(), true);
      assert.equal(await f.page.locator('#organizationSectionNav [data-section-target="organizationPeopleSection"]').getAttribute('aria-current'), 'location');
      f.check();
    } finally { await f.page.close(); }
  });
  for (const width of [390, 760, 1440]) await test(`${width}px empty resources explain the sequence and link to branches`, async () => {
    const f = await fixture(width, 'resourcesPanel'); try {
      await f.page.waitForFunction(() => window.sets === 1);
      await f.page.evaluate(() => { document.body.dataset.providerTheme = 'pink-porcelain'; });
      await f.page.addScriptTag({ path:resolve(root, 'resource-management.js') });
      await f.page.evaluate(async () => {
        const controller = window.MinutaResources.createController({
          db:{ rpc:async () => ({ data:{ organization_id:'org-a', can_manage:true, locations:[], services:[], groups:[], resources:[], requirements:[], audit:[] }, error:null }) },
          $:selector => document.querySelector(selector), escapeHtml:value => String(value), notify() {}, requireWrites:() => true,
          getCurrentUser:() => ({ id:'user-a' }), getSessionGeneration:() => 1, sessionIsCurrent:() => true, applyWriteAvailability() {}
        });
        await controller.setOrganization({ id:'org-a', can_manage:true });
        document.addEventListener('click', event => {
          const target = event.target.closest('[data-section-target]');
          if (target) { event.preventDefault(); scrollToProviderSection(target); }
        });
      });
      assert.equal(await f.page.locator('#resourceSetupGuide').isVisible(), true);
      assert.match(await f.page.locator('#resourceSetupGuide').innerText(), /Сначала добавьте активный филиал/);
      assert.equal(await f.page.locator('#resourceLocationLink').isVisible(), true);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false);
      if (process.env.MINUTA_SCREENSHOT_DIR) await f.page.locator('#resourcesPanel').screenshot({ path:resolve(process.env.MINUTA_SCREENSHOT_DIR, `o05-resources-${width}.png`) });
      await f.page.locator('#resourceLocationLink').click();
      assert.equal(await f.page.locator('[data-section-target="organizationPeopleSection"]').first().getAttribute('aria-current'), 'location');
      f.check();
    } finally { await f.page.close(); }
  });
  for (const width of [390, 760, 1440]) await test(`${width}px 21 resources keep branch and group visible`, async () => {
    const f = await fixture(width, 'resourcesPanel'); try {
      await f.page.waitForFunction(() => window.sets === 1);
      await f.page.addScriptTag({ path:resolve(root, 'resource-management.js') });
      await f.page.evaluate(async () => {
        const locations = Array.from({ length:3 }, (_, index) => ({ id:`branch-${index + 1}`, name:`Филиал ${index + 1}`, active:true }));
        const groups = [{ id:'group-a', name:'Кабинеты', kind:'room', active:true }];
        const resources = Array.from({ length:21 }, (_, index) => ({
          id:`resource-${index + 1}`, name:`Кабинет ${String(index + 1).padStart(2, '0')}`,
          location_id:locations[index % 3].id, location_name:locations[index % 3].name,
          group_id:'group-a', group_name:'Кабинеты', kind:'room', active:true
        }));
        const controller = window.MinutaResources.createController({
          db:{ rpc:async () => ({ data:{ organization_id:'org-a', can_manage:true, locations, services:[], groups, resources, requirements:[], audit:[] }, error:null }) },
          $:selector => document.querySelector(selector), escapeHtml:value => String(value), notify() {}, requireWrites:() => true,
          getCurrentUser:() => ({ id:'user-a' }), getSessionGeneration:() => 1, sessionIsCurrent:() => true, applyWriteAvailability() {}
        });
        controller.bind();
        await controller.setOrganization({ id:'org-a', can_manage:true });
      });
      await f.page.addStyleTag({ path:resolve(root, 'resources-soft-minimalism.css') });
      const rows = f.page.locator('#resourcesList [data-resource-card]');
      assert.equal(await rows.count(), 12);
      assert.equal(await f.page.locator('#resourceListMatchCount').textContent(), 'Найдено: 21 из 21');
      await f.page.locator('#resourceListMore').click();
      assert.equal(await rows.count(), 21);
      for (let index = 0; index < 21; index++) {
        assert.match(await rows.nth(index).locator('summary').innerText(), new RegExp(`Кабинет ${String(index + 1).padStart(2, '0')}[\\s\\S]*Филиал ${(index % 3) + 1} · Кабинеты`));
      }
      await f.page.locator('#resourceListCollapse').click();
      assert.equal(await f.page.locator('#resourcesList [data-resource-card]:visible').count(), 12);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false);
      if (process.env.MINUTA_SCREENSHOT_DIR) await f.page.locator('#resourceObjectsSection').screenshot({ path:resolve(process.env.MINUTA_SCREENSHOT_DIR, `o06-resources-${width}.png`) });
      f.check();
    } finally { await f.page.close(); }
  });
  await test('hidden organization defers loading until entry even when selected target did not change', async () => {
    const f = await fixture(390, 'loyaltyPanel', { visible:false }); try {
      assert.equal(await f.page.evaluate(() => loads), 0);
      await f.page.evaluate(() => { document.querySelector('[data-provider-panel="organization"]').hidden=false;refreshSectionNavigation(); });
      await f.page.waitForFunction(() => window.sets===1); f.check();
    } finally { await f.page.close(); }
  });
  await test('specialist cannot restore an admin feature', async () => {
    const f = await fixture(390, 'loyaltyPanel', { role:'specialist' }); try {
      assert.equal(await f.page.evaluate(() => loads), 0);
      assert.equal(await f.page.locator('#loyaltyPanel').isVisible(), false); f.check();
    } finally { await f.page.close(); }
  });
  await test('script failure does not loop through hidden observers and explicit selection retries', async () => {
    const f = await fixture(390, 'loyaltyPanel', { failed:true }); try {
      await f.page.waitForFunction(() => window.notices.length===1);
      await f.page.evaluate(() => { for(let i=0;i<8;i++)refreshSectionNavigation(); });
      assert.equal(await f.page.evaluate(() => loads), 1);
      await f.page.evaluate(() => { window.failed=false;scrollToProviderSection(document.querySelector('[data-section-target="loyaltyPanel"]')); });
      await f.page.waitForFunction(() => window.sets===1);
      assert.equal(await f.page.evaluate(() => loads), await f.page.evaluate(()=>2+[organizationFeatureDefinitions.get('loyaltyPanel').before].flat().filter(Boolean).length)); f.check();
    } finally { await f.page.close(); }
  });
  for(const transition of ['role','organization','logout']) await test(`pending loader ignores stale ${transition} and repeated clicks stay single-flight`, async () => {
    const f = await fixture(390, 'loyaltyPanel', { deferred:true }); try {
      await f.page.waitForFunction(() => !!window.release);
      await f.page.evaluate(() => { const button=document.querySelector('[data-section-target="loyaltyPanel"]');scrollToProviderSection(button);scrollToProviderSection(button); });
      assert.equal(await f.page.evaluate(() => loads), 1);
      await f.page.evaluate(transition => {
        if(transition==='role')window.activeOrg={id:'org-a',current_role:'specialist'};
        else if(transition==='organization')window.activeOrg=null;
        else {currentUser=null;sessionGeneration++;window.activeOrg=null;}
        prepareOrganizationFeatures(window.activeOrg);refreshSectionNavigation();window.deferred=false;window.release();
      }, transition);
      await f.page.waitForFunction(() => ![...organizationFeatureRequests.values()].some(r=>r.pending));
      assert.equal(await f.page.evaluate(() => binds), 0);
      assert.equal(await f.page.locator('#loyaltyPanel').isVisible(), false); f.check();
    } finally { await f.page.close(); }
  });
} finally { await browser.close(); }
console.log(`${passed}/${passed} lazy restore browser checks passed; real Auth/RPC not exercised`);
