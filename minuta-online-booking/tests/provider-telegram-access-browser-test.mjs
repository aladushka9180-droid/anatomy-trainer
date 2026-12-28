// Real provider page and SDK, isolated local API. Never navigate to an OAuth provider.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {launch} from './commerce-recovery-fixture.mjs';
import {serveNativeCaptureFixture} from '../help/tools/native-capture-fixture.mjs';

const fixture = await serveNativeCaptureFixture({profileFixture:true});
const browser = await launch();
const errors = [];
const start = fixture.origin+'/minuta-online-booking/provider.html';
const telegram = '#loginForm [data-social-auth-provider=telegram]';
try {
  for (const width of [320,390,760,1440]) {
    const page = await browser.newPage({viewport:{width,height:820},locale:'ru-RU',serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);
    page.on('pageerror', e=>errors.push(e.message));
    const oauth = [], links = [];
    let wrong = false;
    await page.routeWebSocket('**/*',ws=>ws.close());
    await page.route('**/*',async r=>{
      const u = new URL(r.request().url());
      if (u.origin!==fixture.origin) { errors.push('external '+u.origin); return r.abort(); }
      if (u.pathname.endsWith('/config.js')) {
        const response = await r.fetch();
        return r.fulfill({response,body:(await response.text()).replace('telegram:false','telegram:true')});
      }
      if (u.pathname==='/auth/v1/authorize') {
        oauth.push(u.searchParams.get('provider'));
        return r.fulfill({status:204,body:''});
      }
      if (u.pathname==='/auth/v1/user/identities/authorize') {
        links.push(u.searchParams.get('provider'));
        return r.fulfill({status:422,json:{code:422,error_code:'identity_already_exists',msg:'identity already linked'}});
      }
      if (wrong && u.pathname==='/auth/v1/user') {
        return r.fulfill({json:{id:'another-user',identities:[]}});
      }
      return r.continue();
    });
    const shot = async label=>{
      if (process.env.TG_FOLDER) await page.screenshot({path:resolve(process.env.TG_FOLDER,label+'-'+width+'.png'),animations:'disabled'});
    };
    const dialog = page.locator('#telegramAccess[open]');
    const open = async()=>{
      await page.goto(start);
      await page.locator(telegram+':enabled').waitFor();
      await page.evaluate(()=>document.fonts.ready);
      await page.click(telegram);
      await dialog.waitFor();
    };
    const choose = label=>dialog.getByRole('button',{name:label,exact:true}).click();
    try {
      await open();
      assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
      for (const button of await dialog.getByRole('button').all()) {
        const box = await button.boundingBox();
        assert.ok(box && box.width>=44 && box.height>=44 && box.x>=0 && box.x+box.width<=width+1);
      }
      await shot('choice');
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(oauth,[]);
      assert.deepEqual(links,[]);
      await page.click(telegram);
      await Promise.all([page.waitForResponse(r=>r.url().includes('/auth/v1/authorize')),choose('Я новый пользователь')]);
      assert.deepEqual(oauth,['custom:telegram']);
      await open();
      await Promise.all([page.waitForResponse(r=>r.url().includes('/auth/v1/authorize')),choose('Войти через привязанный Telegram')]);
      assert.deepEqual(oauth,['custom:telegram','custom:telegram']);
      await open();
      await choose('У меня уже есть аккаунт');
      await page.locator('#telegramIntent').waitFor();
      await shot('existing');
      await page.click('#telegramIntent button');
      assert.equal(await page.locator('#telegramIntent').count(),0);
      await page.click(telegram);
      await choose('У меня уже есть аккаунт');
      await page.fill('#loginEmail',fixture.credentials.email);
      await page.fill('#loginPassword',fixture.credentials.password);
      await page.click('#loginForm button[type=submit]');
      await dialog.waitFor();
      assert.ok((await dialog.textContent()).includes(fixture.credentials.email));
      assert.equal(links.length,0);
      await shot('confirm');
      wrong = true;
      await choose('Привязать Telegram');
      await dialog.getByRole('alert').waitFor();
      assert.equal(links.length,0);
      wrong = false;
      await choose('Привязать Telegram');
      await dialog.getByText(/уже привязан к другому/).waitFor();
      assert.deepEqual(links,['custom:telegram']);
      assert.equal(oauth.length,2);
      await shot('conflict');
      await page.keyboard.press('Escape');
      await page.reload();
      await page.waitForFunction(()=>typeof bookingCreationReady!=='undefined' && bookingCreationReady && !synchronizationPromise);
      assert.equal(await dialog.count(),0);
      console.log(width,'PASS');
    } catch (error) {await shot('failure');throw error;}
    finally {await page.close();}
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(fixture.mutations,[]);
} finally { await browser.close(); await new Promise(resolve=>fixture.server.close(resolve)); }
