import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {serveNativeCaptureFixture,appRoot} from './native-capture-fixture.mjs';

assert.equal(process.env.NATIVE_CAPTURE_ADDITIONAL,'1');
const require=createRequire(import.meta.url);
const {chromium}=require('playwright'), sharp=require('sharp');
const browser=await chromium.launch({executablePath:process.env.MINUTA_BROWSER_EXECUTABLE});
const fixture=await serveNativeCaptureFixture({profileFixture:true});
const captures=[],errors=[];
const plan=JSON.parse(readFileSync(resolve(appRoot,'help/tools/additional-visual-plan.json')));
const origin='https://primetime-booking.primetime-booking-ru.workers.dev';
try {
  for(const width of [390,760,1440]){
    const ctx=await browser.newContext({viewport:{width,height:1050},timezoneId:'Europe/Samara',serviceWorkers:'block'});
    let connected=false;
    await ctx.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(u.origin===fixture.origin)return route.continue();
      if(u.origin===origin&&u.pathname==='/api/provider-public-link'&&route.request().method()==='GET'){
        return route.fulfill({headers:{'Access-Control-Allow-Origin':fixture.origin},json:{connected,profiles:connected?[{url:origin+'/r/example'}]:[]}});
      }
      return route.abort();
    });
    await ctx.routeWebSocket('**/*',ws=>new URL(ws.url()).host===new URL(fixture.origin).host?ws.connectToServer():ws.close());
    const page=await ctx.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
    const base=fixture.origin+'/minuta-online-booking/provider.html';
    await page.goto(base);
    await page.locator('#loginEmail').fill(fixture.credentials.email);
    await page.locator('#loginPassword').fill(fixture.credentials.password);
    await page.locator('#loginForm button[type=submit]').click();
    await page.locator('#dashboard').waitFor({timeout:22000});
    for(const state of ['connect','open']){
      connected=state==='open';
      await page.goto(base+'?view=settings');
      await page.locator('[data-provider-panel=settings]:visible').waitFor();
      await page.waitForTimeout(700);
      const target=page.locator('#clientAppearanceSettingsCard');
      if(!await target.isVisible()){
        const button=page.locator('[data-section-target=clientAppearanceSettingsCard]:visible,[data-settings-section-target=clientAppearanceSettingsCard]:visible').first();
        if(!await button.isVisible()&&await page.locator('.settings-section-picker:not([open])').isVisible())await page.locator('.settings-section-picker > summary').click();
        if(await button.isVisible())await button.click();
      }
      const text=connected?'Открыть свой профиль':'Подключить к Eldion';
      await target.getByText(text,{exact:true}).waitFor();
      await page.waitForTimeout(850);
      assert.equal(await page.locator('#bookingWidgetsDialog').count(),0);
      const visibleText=await target.innerText();
      console.log(width,state,visibleText.slice(0,180));
      assert(visibleText.includes(connected?'Подключено к Eldion':'Нет подтверждённого'));
      await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(250);
      const png=await target.screenshot({animations:'disabled'});
      const bytes=await sharp(png).webp({lossless:true}).toBuffer();
      const src='images/native-local/eldion-profile-'+state+'-'+width+'.webp';
      const size=await sharp(bytes).metadata();
      writeFileSync(resolve(appRoot,'help',src),bytes);
      const id='eldion-profile-'+state;
      const screen=plan.screens.find(s=>s.id===id);
      const horizontalOverflow=await target.evaluate(el=>el.scrollWidth>el.clientWidth+1);
      assert.equal(horizontalOverflow,false);
      captures.push({id,articleSteps:screen.articles,caption:screen.caption+'. Учебные данные.',coverageExact:true,horizontalOverflow,viewportWidth:width,src,width:size.width,height:size.height,sha256:createHash('sha256').update(bytes).digest('hex'),visibleText});
    }
    await ctx.close();
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(fixture.mutations,[]);
  assert.deepEqual(fixture.unsupported,[]);
  assert.equal(captures.length,6);
  writeFileSync(resolve(appRoot,'help/tools/eldion-profile-captures.json'),JSON.stringify({captures,deniedLocalRequests:fixture.mutations,unsupportedReads:[...new Set(fixture.unsupported)],sources:fixture.sourceHashes,environment:'isolated-local-native-fixture',theme:'pink-porcelain',domModified:false,rendererModified:false,productionRequests:0,liveVerified:false},null,2)+'\n');

} finally {await browser.close();fixture.server.close();}
