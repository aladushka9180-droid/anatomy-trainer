// Run under the browser QA queue. Only the local, synthetic capture server is allowed.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const out = process.env.SHIFT_PDF_OUT;
const org = '33333333-3333-4333-8333-333333333333';
const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const location = '44444444-4444-4444-8444-444444444444';
const other = '55555555-5555-4555-8555-555555555555';
const add = (day, offset) => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
const start = '2026-12-21';
function schedule(params, mode) {
  const { p_organization, p_start, p_end } = params;
  assert.equal(p_organization, org);
  const shifts = [];
  for (let d = p_start; d <= p_end; d = add(d, 1)) {
    if (d === add(start, 2) || d === add(start, 3)) continue;
    const shift = { active:true, shift_date:d, start_time:'09:15:00', end_time:'17:45:00',
      break_start:'12:00:00', break_end:'12:30:00', note:'PRIVATE', performer_id:first, location_id:location };
    shifts.push({ ...shift, id:d+'a' }, { ...shift, id:d+'b', performer_id:second, location_id:other, start_time:'10:10:00' });
  }
  shifts.push({ ...shifts[0], id:'off', active:false, start_time:'01:11:00' });
  return { organization_id:mode === 'foreign' ? 'wrong' : org, current_role:mode === 'denied' ? 'specialist' : 'owner',
    enabled:true, can_manage_team:true, locations:[{id:location,name:'Центральный',active:true},{id:other,name:'Северный',active:true}],
    performers:[{ id:first, display_name:'Александра Константинопольская-Смирнова' }, {id:second, display_name:'Софья'}],
    shifts:mode === 'empty' ? [] : shifts, bookings:[], utilization:[], services:[], audit:[],
    absences:mode === 'empty' ? [] : [
      {id:'a',active:true,performer_id:first,starts_on:add(start,2),ends_on:add(start,3),kind:'vacation',note:'PRIVATE'},
      {id:'b',active:true,performer_id:second,starts_on:add(start,2),ends_on:add(start,3),kind:'sick'},
      {id:'c',active:false,performer_id:first,starts_on:start,ends_on:start,kind:'unavailable'}
    ].filter(x => x.starts_on <= p_end && x.ends_on >= p_start)
  };
}
(async () => {
  process.env.NATIVE_CAPTURE_ADDITIONAL = '1';
  const { serveNativeCaptureFixture } = await import(pathToFileURL(path.resolve(__dirname, '../help/tools/native-capture-fixture.mjs')));
  const f = await serveNativeCaptureFixture();
  const errors = [], results = [];
  let browser, mode = '', count = 0;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ locale:'ru-RU', timezoneId:'Europe/Samara', serviceWorkers:'block',
      viewport:{ width:1440, height:940 }, acceptDownloads:true });
    await context.routeWebSocket('**/*', s => new URL(s.url()).host === new URL(f.origin).host ? s.connectToServer() : s.close());
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== f.origin) { errors.push(url.hostname); return route.abort(); }
      if (url.pathname === '/rest/v1/rpc/get_minuta_shift_workspace') {
        count++;
        const json = schedule(route.request().postDataJSON(), mode);
        if (mode === 'slow') await new Promise(resolve => setTimeout(resolve, 600));
        return route.fulfill({ json });
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror', e => errors.push(e.message));
    const downloads = [];
    page.on('download', d => downloads.push(d.suggestedFilename()));
    const field = s => page.locator(s).first();
    const url = f.origin + '/minuta-online-booking/provider.html';
    await page.goto(url);
    await field('#loginEmail').fill(f.credentials.email);
    await field('#loginPassword').fill(f.credentials.password);
    await field('#loginForm button[type=submit]').click();
    await field('#dashboard').waitFor({ state:'visible', timeout:18000 });
    await page.goto(url + '?section=organization', { waitUntil:'networkidle' });
    await field('[data-organization-group="team"]:visible').click();
    await field('[data-section-target="shiftsPanel"]:visible').click();
    const button = field('[data-shift-pdf]');
    await button.waitFor({ state:'visible' });
    const change = async (id, value) => {
      const select = field('#'+id);
      if (await select.isVisible()) await select.selectOption(value);
      else {
        const name = await select.locator('option[value="'+value+'"]').textContent();
        await field('#'+id+' + .pro-select-trigger').click();
        await page.locator('.pro-select-option:visible').filter({ hasText:name.trim() }).first().click();
      }
      assert.equal(await select.inputValue(), value);
    };
    const ready = () => field('#shiftsPanel:not([inert]) #shiftWorkspace:not([hidden]) [data-shift-pdf]').waitFor({state:'visible'});
    await field('#shiftStartDate').fill(start);
    await field('#shiftStartDate').press('Tab');
    await ready();
    for (const [width, days] of [[1440,14],[760,62],[390,14]]) {
      await page.setViewportSize({width,height:940});
      await change('shiftPeriod', String(days));
      await ready();
      if (width === 390) {
        if (!await field('#teamScheduleFilters').evaluate(n => n.open)) await field('#teamScheduleFilters summary').click();
        await change('teamSchedulePerson',first);
        await change('teamScheduleLocation',location);
      }
      await button.scrollIntoViewIfNeeded();
      assert.equal(await button.evaluate(b => b.getBoundingClientRect().right <= innerWidth && b.scrollWidth <= b.clientWidth+1),true);
      if (out) await page.screenshot({path:path.join(out,'schedule-after-'+width+'.png')});
      const before = count;
      const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
      const file = 'eldion-schedule-'+start+'-'+add(start,days-1)+'.pdf';
      assert.equal(download.suggestedFilename(),file);
      assert.equal(count,before+1);
      const bytes = fs.readFileSync(await download.path());
      assert.equal(bytes.subarray(0,8).toString(),'%PDF-1.4');
      const pages = Number(bytes.toString('latin1',0,600).match(/\/Count (\d+)/)[1]);
      // Page breaks depend on font metrics. Compare page sizes with the unfiltered fortnight.
      assert.ok(width === 390 ? pages >= 1 && bytes.length < results[0].bytes : pages >= (days === 62 ? 6 : 2));
      if (out) fs.writeFileSync(path.join(out,'schedule-'+width+'.pdf'), bytes);
      results.push({width,days,pages,file,bytes:bytes.length});
    }
    for (mode of ['foreign','denied','empty','slow']) {
      const response = page.waitForResponse(r => r.url().endsWith('/rpc/get_minuta_shift_workspace'));
      await button.click();
      if (mode === 'slow') await change('teamSchedulePerson',second);
      await response;
      await page.waitForFunction(() => !document.querySelector('[data-shift-pdf]').disabled);
      await page.waitForTimeout(100);
      assert.equal(downloads.length,3,mode);
    }
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({results, blocked:['foreign','denied','empty','stale'], errors}));
  } catch (error) {
    const page = browser?.contexts()[0]?.pages()[0];
    if (out && page) await page.screenshot({path:path.join(out,'schedule-failure.png')});
    console.error({count,mode,errors});
    throw error;
  } finally {
    await browser?.close();
    f.server.closeAllConnections();
    f.server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
