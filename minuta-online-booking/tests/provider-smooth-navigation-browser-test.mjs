import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {launch} from './commerce-recovery-fixture.mjs';
import {serveNativeCaptureFixture} from '../help/tools/native-capture-fixture.mjs';

const output=process.env.SMOOTH_SCREENS;
if(output) mkdirSync(output,{recursive:true});
const fixture=await serveNativeCaptureFixture();
const errors=[];
try {
  const browser=await launch();
  try {
    for(const width of [390,760,1440]){
      const page=await browser.newPage({viewport:{width,height:width===1440?900:844},isMobile:width<=760,
        hasTouch:true,serviceWorkers:'block',locale:'ru-RU',timezoneId:'Europe/Samara'});
      page.setDefaultTimeout(15000);
      const snap=async name=>{if(output) await page.screenshot({path:output+'/'+width+'-'+name+'.png'})};
      page.on('pageerror',e=>errors.push(e.message));
      await page.routeWebSocket('**/*',ws=>ws.close());
      let releaseFinance,releaseRole;
      const finance=new Promise(resolve=>{releaseFinance=resolve});
      const role=new Promise(resolve=>{releaseRole=resolve});
      let holdRole=false,reads=0;
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!==fixture.origin) return route.abort();
        if(url.pathname.endsWith('/list_minuta_provider_days_v192')) return route.fulfill({json:[]});
        if(url.pathname.endsWith('/auth/v1/user') && route.request().method()!=='GET') return route.fulfill({status:405,json:{}});
        if(url.pathname.endsWith('/get_minuta_finance_screen_v163')){reads++;await finance}
        if(holdRole && url.pathname.endsWith('/get_minuta_workspace')) await role;
        return route.continue();
      });
      try {
        await page.goto(fixture.origin+'/minuta-online-booking/provider.html?section=bookings');
        await page.fill('#loginEmail',fixture.credentials.email);
        await page.fill('#loginPassword',fixture.credentials.password);
        await page.click('#loginForm button[type=submit]');
        await page.waitForFunction(()=>typeof allBookings!=='undefined' && allBookings.length && scheduleRows.length && activeProviderRole()==='owner');
        const go=async view=>{
          const button=name=>page.locator('[data-provider-view="'+name+'"]:visible').last();
          if(!await button(view).count()) await button('more').tap();
          await button(view).tap();
        };
        await page.evaluate(()=>{
          window.paintLog=[];
          const panel=document.querySelector('#analyticsView');
          function sample(){
            if(!panel.hidden) {
              const pending=panel.classList.contains('report-start');
              const shown=q=>{const el=panel.querySelector(q);return el?.getBoundingClientRect().height>0 && getComputedStyle(el).visibility==='visible'};
              const state=[Math.round(panel.getBoundingClientRect().top),pending,shown('.finance-placeholder'),shown('[data-finance-detail="received"]'),!!window.MinutaStatisticsAuditProvider];
              if(String(window.paintLog.at(-1))!==String(state))window.paintLog.push(state);
            }
            requestAnimationFrame(sample);
          }
          sample();
        });
        await go('analytics');
        const waiting=page.locator('#reportFinanceOverview .finance-placeholder');
        await waiting.waitFor({state:'visible'});
        await page.waitForTimeout(350);
        assert.equal(await page.locator('#reportFinanceOverview [data-finance-detail="received"]:visible').count(),0);
        await snap('pending');
        releaseFinance();
        await waiting.waitFor({state:'detached'});
        const hero=page.locator('#reportFinanceOverview [data-finance-detail="visit-paid"]');
        await hero.waitFor({state:'visible'});
        await snap('ready');
        const coord=async()=>Math.round((await hero.boundingBox()).y);
        const top=await coord();
        await go('bookings');
        await go('analytics');
        await hero.waitFor({state:'visible'});
        await page.waitForTimeout(350);
        const log=await page.evaluate(()=>window.paintLog);
        console.log(width,JSON.stringify(log),reads,top,await coord());
        assert.ok(log.every(([,pending,,,ready])=>pending||ready));
        assert.equal(new Set(log.map(frame=>frame[0])).size,1,'report header moved');
        assert.ok(log.every(([,pending,skeleton,paid])=>pending||skeleton||paid),'intermediate report');
        assert.ok(Math.abs(top-await coord())<=1);
        assert.equal(reads,1);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await go('bookings');
        await page.evaluate(()=>{
          const prefs=structuredClone(displayPreferences);
          prefs.mobile_nav_by_role.owner=['bookings','clients','analytics','organization'];
          localStorage.setItem(providerDisplayStorageKey(),JSON.stringify({version:9,preferences:prefs,updated_at:Date.now()+1e7,pending:false}));
        });
        await page.addInitScript(()=>{
          window.barLog=[];
          function record(){
            const bar=document.querySelector('.provider-mobile-nav');
            if(bar?.getBoundingClientRect().height){
              const value=Array.from(bar.querySelectorAll('button'),b=>b.dataset.providerView).join(',');
              if(window.barLog.at(-1)!==value) window.barLog.push(value);
            }
            requestAnimationFrame(record);
          }
          record();
        });
        holdRole=true;
        await page.reload({waitUntil:'domcontentloaded'});
        await page.locator('#dashboard').waitFor({state:'visible'});
        await page.waitForTimeout(500);
        await snap('reload');
        releaseRole();
        await page.waitForFunction(()=>activeProviderRole()==='owner');
        const bar=await page.evaluate(()=>window.barLog);
        console.log(width,bar);
        if(width<=760) assert.deepEqual(bar,['bookings,clients,analytics,organization,more']);
        else assert.ok(await page.locator('[data-provider-view="analytics"]:visible').count());
        await go('analytics');
        await hero.waitFor({state:'visible'});
        if(width===390){
          await go('bookings');
          await page.evaluate(()=>localStorage.removeItem(providerDisplayStorageKey()+':nav'));
          await page.reload({waitUntil:'domcontentloaded'});
          await page.waitForFunction(()=>activeProviderRole()==='owner');
          await page.waitForTimeout(100);
          const cold=await page.evaluate(()=>window.barLog);
          console.log('cold',cold);
          assert.ok(cold.every(s=>!s.includes('messages')&&!s.includes('notifications')));
          assert.equal(cold.at(-1),'bookings,clients,analytics,organization,more');
        }
      } finally {releaseRole();releaseFinance();await page.close()}
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(fixture.mutations,[]);console.log('PASS');
  } finally {await browser.close()}
} finally {fixture.server.close()}
