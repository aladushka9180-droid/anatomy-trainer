// Local isolated SDK integration. No real email, external auth request or user mutation.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {launch} from './commerce-recovery-fixture.mjs';
import {serveNativeCaptureFixture} from '../help/tools/native-capture-fixture.mjs';

const fixture = await serveNativeCaptureFixture({profileFixture:true});
const browser = await launch(), errors = [];
try {
  for (const width of [390,1440,320,760]) {
    const page = await browser.newPage({viewport:{width,height:820},serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    const email = fixture.credentials.email;
    let mode = 'empty', removed = false, writes = [], passwords = 0, lastUser;
    function user(original) {
      const blank = mode==='empty';
      const identities = removed ? [] : [{identity_id:'tg-1',provider:'custom:telegram'}];
      if (!blank) identities.push({identity_id:'mail-2',provider:'email',identity_data:{email}});
      return {...original,identities,email:blank?'':email,email_confirmed_at:blank || mode==='pending'?null:original.email_confirmed_at};
    }
    await page.routeWebSocket('**/*',ws=>ws.close());
    await page.route('**/*',async r=>{
      const u = new URL(r.request().url()), method = r.request().method();
      if (u.origin!==fixture.origin) {errors.push('external '+u.origin);return r.abort();}
      if (u.pathname.endsWith('/config.js')) {
        const response = await r.fetch();
        return r.fulfill({response,body:(await response.text()).replace('telegram:false','telegram:true')});
      }
      if (u.pathname==='/auth/v1/user' && method==='GET') {
        const body = user(await (await r.fetch()).json());
        if (mode==='changed') body.id='different';
        return r.fulfill({json:body});
      }
      if (u.pathname==='/auth/v1/token') {
        const response = await r.fetch();
        if (u.searchParams.get('grant_type')==='password') passwords++;
        if (!response.ok()) return r.fulfill({response});
        const data = await response.json();
        data.user = lastUser = user(data.user);
        return r.fulfill({json:data});
      }
      if (u.pathname==='/auth/v1/user' && method==='PUT') {
        const body = r.request().postDataJSON();
        writes.push(body.email==='spare@example.invalid' && !body.password?'email':'invalid');
        return r.fulfill({json:lastUser});
      }
      if (u.pathname==='/auth/v1/recover' && method==='POST') {
        writes.push(r.request().postDataJSON().email===email?'reset':'invalid');
        return r.fulfill({json:{}});
      }
      if (u.pathname==='/auth/v1/user/identities/tg-1' && method==='DELETE') {
        writes.push('unlink');
        removed=true;
        return r.fulfill({json:{}});
      }
      return r.continue();
    });
    const panel = page.locator('#telegramAccess[open]');
    const link = page.locator('#providerSocialLinkList [data-social-auth-provider=telegram]');
    const click = name=>panel.getByRole('button',{name,exact:true}).click();
    const shot = async name=>{if(process.env.TG_FOLDER)await page.screenshot({path:resolve(process.env.TG_FOLDER,name+'-'+width+'.png')});};
    async function open(state) {
      mode = state;
      await page.goto(fixture.origin+'/minuta-online-booking/provider.html?view=settings');
      if (state==='empty') {
        await page.fill('#loginEmail',email);
        await page.fill('#loginPassword',fixture.credentials.password);
        await page.click('#loginForm button[type=submit]');
      }
      await page.waitForFunction(()=>typeof bookingCreationReady!=='undefined' && bookingCreationReady && providerSessionTrust==='verified' && !synchronizationPromise);
      await page.evaluate(()=>setProviderView('settings'));
      const item = page.locator('[data-provider-panel=settings] [data-section-target=accountSettingsCard]');
      if (await item.first().isVisible()) await item.first().click();
      else {
        const picker = page.locator('.settings-section-picker');
        if (await picker.getAttribute('open')===null) await picker.locator('summary').first().click();
        await page.locator('[data-settings-section-target=accountSettingsCard]').click();
      }
      for (const selector of ['.account-settings-card','.security-more-methods']) {
        const details = page.locator(selector);
        if (await details.getAttribute('open')===null) await details.locator('summary').first().click();
      }
      await link.scrollIntoViewIfNeeded();
      await shot('settings');
      assert.ok((await link.boundingBox()).height>=44);
      await link.click();
      await panel.waitFor();
      assert.equal(await panel.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    }
    try {
      await open('empty');
      await shot('email');
      assert.equal(await panel.locator('input[type=password]').count(),0);
      await panel.locator('input').fill('spare@example.invalid');
      await click('Отправить письмо');
      await click('Готово');
      assert.deepEqual(writes,['email']);
      await open('pending');
      assert.equal(await panel.locator('input').count(),0);
      await click('Отмена');
      await open('confirmed');
      await shot('password');
      await page.evaluate(()=>offlineBookingQueue.push({id:'local-only'}));
      await click('Задать пароль по письму');
      await panel.getByText(/Сначала синхронизируйте/).waitFor();
      assert.deepEqual(writes,['email']);
      await page.evaluate(()=>offlineBookingQueue.pop());
      await click('Задать пароль по письму');
      await click('Готово');
      assert.deepEqual(writes,['email','reset']);
      await link.click();
      await panel.locator('input').fill('wrong-password');
      await click('Проверить вход');
      await panel.getByText(/Вход по паролю не подтверждён/).waitFor();
      const prove = async()=>{
        await panel.locator('input').fill(fixture.credentials.password);
        await click('Проверить вход');
        await panel.getByRole('button',{name:'Отвязать Telegram',exact:true}).waitFor();
      };
      await prove();
      await shot('detach');
      await page.evaluate(()=>offlineBookingQueue.push({id:'local-only'}));
      await click('Отвязать Telegram');
      await panel.getByText(/Сначала синхронизируйте/).waitFor();
      assert.deepEqual(writes,['email','reset']);
      await page.evaluate(()=>offlineBookingQueue.pop());
      await click('Оставить привязку');
      await link.click();
      await prove();
      mode='changed';
      await click('Отвязать Telegram');
      await panel.getByText(/Не удалось подтвердить кабинет/).waitFor();
      assert.deepEqual(writes,['email','reset']);
      await click('Оставить привязку');
      mode='confirmed';
      await link.click();
      await prove();
      await click('Отвязать Telegram');
      await click('Готово');
      assert.deepEqual(writes,['email','reset','unlink']);
      assert.equal(passwords,5);
      assert.equal(await link.evaluate(b=>b.classList.contains('is-linked')),false);
      await page.reload();
      await page.waitForFunction(()=>typeof providerSessionTrust!=='undefined' && providerSessionTrust==='verified');
      assert.equal(await page.evaluate(()=>window.MinutaSocialAuth.isLinked(currentUser,'telegram')),false);
      console.log(width,'settings PASS');
    } catch (e) {await shot('settings-failure'); console.log(errors); throw e;}
    finally {await page.close();}
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(fixture.mutations,[]);
} finally {await browser.close();await new Promise(r=>fixture.server.close(r));}
