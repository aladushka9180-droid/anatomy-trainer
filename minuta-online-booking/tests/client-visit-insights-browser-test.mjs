import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {startFixture} from './client-profile-card-fixture.mjs';

const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const {server,url}=await startFixture();
let browser;
try {
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:390,height:900},timezoneId:'Europe/Samara',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.clock.setFixedTime(new Date('2026-12-30T10:00:00+04:00'));
  await page.goto(url);
  await page.waitForFunction(()=>window.fixtureReady);
  const panel=page.locator('#clientVisitInsights');
  const repeat=page.locator('.visit-repeat[data-repeat-booking]');
  assert.equal(await repeat.count(),0);
  assert.match(await panel.innerText(),/Следующая запись/);
  await page.evaluate(()=>{
    const row=fixtureClient.bookings[1];
    const visits=['2026-07-31','2026-08-24','2026-09-18','2026-10-11','2026-11-05','2026-11-29'].map((booking_date,i)=>({
      ...row,id:'done'+i,booking_date,outcome:{visit_status:'completed',amount_rub:2500,payment_method:'cash'}
    }));
    fixtureClient.imported={};
    fixtureClient.bookings=[...visits,visits[0],{...row,id:'cancel',booking_date:'2026-12-28',status:'cancelled'},
      {...row,id:'miss',booking_date:'2026-12-29',outcome:{visit_status:'no_show'}}];
    profileOptions.visits=6;
    renderProfile();
  });
  assert.equal(await repeat.getAttribute('data-repeat-booking'),'done5');
  assert.match(await panel.innerText(),/31 день после визита/);
  assert.match(await panel.innerText(),/обычно через 24 дня/);
  assert.equal(await panel.locator('.visit-chart').isVisible(),false);
  await panel.locator('summary').click();
  assert.deepEqual(await panel.locator('.visit-chart span').allTextContents(),['24','25','23','25','24']);
  assert.equal(await panel.locator('.visit-chart').isVisible(),true);
  assert.match(await panel.innerText(),/15\s000 ₽ ÷ 6 = 2\s500 ₽/);
  await panel.locator('[data-insight-history]').click();
  await page.evaluate(()=>{
    fixtureClient.bookings=fixtureClient.bookings.slice(0,3);
    fixtureClient.bookings[0].outcome.amount_rub=0;
    fixtureClient.bookings[1].outcome.amount_rub=1200;
    fixtureClient.bookings[2].is_imported_history=true;
    fixtureClient.bookings[2].outcome.payment_method='imported';
    profileOptions.visits=3;
    renderProfile();
  });
  assert.equal(await repeat.count(),0);
  assert.doesNotMatch(await panel.innerText(),/Обычно через/);
  assert.match(await panel.textContent(),/1\s200 ₽ ÷ 1/);
  await page.evaluate(()=>{
    fixtureClient.clientAccountId='client1';
    window.clientProfileDetailsState={available:true,phone:fixtureClient.phone,birthday:'1990-01-02'};
    window.clientBenefitLifecycleController={payload:{client_account_id:'client1',organization_id:'org1',instruments:[{kind:'visit_pass',status:'active',remaining_visits:2}]}};
    profileOptions.scope='test:org1';
    document.querySelector('#clientBirthdayInfo').hidden=false;
    document.querySelector('#clientBenefitLifecycle').hidden=false;
    renderProfile();
  });
  assert.match(await panel.innerText(),/День рождения через 3 дня/);
  assert.match(await panel.innerText(),/осталось 2 посещения/);
  await page.evaluate(()=>{
    fixtureClient.bookings=[];fixtureClient.phone='second';fixtureClient.clientAccountId='client2';
    profileOptions.visits=0;renderProfile();
  });
  assert.doesNotMatch(await panel.innerText(),/рождения|осталось|30\s000|Массаж/);
  assert.deepEqual(await panel.locator('summary b').allTextContents(),['0','—','—']);
  assert.equal(await repeat.count(),0);
  await page.evaluate(()=>window.dispatchEvent(new Event('minuta:provider-session-reset')));
  assert.equal(await panel.textContent(),'');
  assert.deepEqual(errors,[]);
  console.log('Client visit insights PASS');
} finally {
  try {await browser?.close();}
  finally {await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
}
