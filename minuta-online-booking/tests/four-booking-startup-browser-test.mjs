import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {launch} from './commerce-recovery-fixture.mjs';
process.env.NATIVE_CAPTURE_DATE='2026-12-17';
const {serveNativeCaptureFixture}=await import('../help/tools/native-capture-fixture.mjs');
const out=process.env.FOUR_STARTUP_OUTPUT||'four-startup';mkdirSync(out,{recursive:true});
const fixture=await serveNativeCaptureFixture(),browser=await launch();
const evidence=[],errors=[];let page,releaseWorkspace;
try {
  for(const width of [390,760,1440]) {
    const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',locale:'ru-RU',timezoneId:'Europe/Samara'});
    const workspaceGate=new Promise(resolve=>{releaseWorkspace=resolve;});
    await context.routeWebSocket('**/*',ws=>ws.close());
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==fixture.origin)return route.abort();
      const method=url.pathname.split('/').pop();
      if(method==='get_minuta_workspace')await workspaceGate;
      if(method==='get_minuta_journal_apps_v209')return route.fulfill({json:{organization_id:request.postDataJSON().p_organization,can_manage:true,apps:[]}});
      if(method==='get_minuta_client_guests_v207')return route.fulfill({json:{organization_id:request.postDataJSON().p_organization,guests:[]}});
      return route.continue();
    });
    page=await context.newPage();page.setDefaultTimeout(20000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(fixture.origin+'/minuta-online-booking/provider.html?section=bookings');
    await page.locator('#loginEmail').fill(fixture.credentials.email);
    await page.locator('#loginPassword').fill(fixture.credentials.password);
    await page.locator('#loginForm').getByRole('button',{name:'Войти',exact:true}).click();
    await page.locator('#dashboard').waitFor({state:'visible'});
    const button=page.locator('#newBookingButton:visible,#mobileNewBookingButton:visible').first();
    if(await button.count())await button.click();
    else {
      const slot=page.locator('[data-create-booking-at]:visible').first();await slot.focus();
      for(let index=0;index<8;index++)await slot.press('ArrowDown');await slot.press('Enter');
    }
    assert.equal(await page.evaluate(()=>organizationController.getActiveOrganization()),null,'workspace must still be held when form opens');
    await page.locator('#newBookingPhone').fill('79000000001');
    releaseWorkspace();
    const guest=page.locator('#newBookingGuest');await guest.locator('summary').click();
    await guest.getByLabel('Гость придёт вместо контактного клиента').check();
    await guest.getByLabel('Имя гостя',{exact:true}).fill('Гость после загрузки');
    await page.evaluate(async()=>{await Promise.all([providerFour('organization'),providerFour('organization')]);});
    assert.equal(await guest.count(),1);assert.equal(await guest.locator('summary').count(),1);
    assert.equal(await guest.getByLabel('Имя гостя',{exact:true}).inputValue(),'Гость после загрузки');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.locator('#bookingSheet .booking-sheet-panel').screenshot({path:`${out}/guest-${width}.png`});
    await page.locator('#bookingSheet .booking-sheet-close').click();
    assert.equal(await page.evaluate(()=>providerFourBookingRequest),null,'closing clears the pending draft');
    evidence.push({width,earlyOpen:true,singleMount:true,guestPreserved:true,closed:true});
    await context.close();page=null;
  }
  assert.deepEqual(errors,[]);
  writeFileSync(out+'/report.json',JSON.stringify({evidence,errors,proof:'Original complete local app; synthetic HTTP data; workspace response held until the form is open. No external API.'},null,2));
  console.log('PASS early booking startup and guest preservation at 390/760/1440');
} catch(error) {
  if(page)await page.screenshot({path:out+'/failure.png',fullPage:true}).catch(()=>{});
  throw error;
} finally {
  releaseWorkspace?.();await browser.close();await new Promise(resolve=>fixture.server.close(resolve));
}
