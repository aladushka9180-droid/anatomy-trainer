const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.MINUTA_PLAYWRIGHT_PACKAGE || 'playwright');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root,name),'utf8');
const provider = fs.readFileSync(process.env.CARDS_PROVIDER || path.join(root,'provider.js'),'utf8');
const source = provider.slice(provider.indexOf('function renderOwnServices()'),provider.indexOf('let priceListImageUrls'));
const html = read('provider.html');
const head = html.split('</head>')[0].replace('requires-top-level provider-booting','requires-top-level top-level')
  .replace(/<script[\s\S]*?<\/script>/g,'').replace(/<template[\s\S]*?<\/template>/g,'');
const panel = html.match(/<section class="provider-view" data-provider-panel="services" hidden>[\s\S]*?<\/section>\s*<\/div>\s*<\/section>/)[0]
  .replace(' hidden','').replace('provider-view','provider-view active');
const setup = `
const $ = selector => document.querySelector(selector);
const currentUser={id:'owner'}, serviceOffersController=null;
let servicePublicDetails=new Map(), servicePublicDetailsReady=false, sessionGeneration=1;
const saveProviderCache=async()=>{}, SCHEDULE_BLOCK_SERVICE_NAME='blocked';
const $$=s=>[...document.querySelectorAll(s)],bookingCreationReady=false,bookingFormLauncherSelector='#newBookingButton';
const canQueueOfflineBooking=()=>false,canQueueOfflineOutcome=()=>false,updateScheduleSaveState=()=>{};
${provider.slice(provider.indexOf('const writeSelectors ='),provider.indexOf('function setBookingCreationReady('))}
${provider.slice(provider.indexOf('function requireWrites()'),provider.indexOf('function canQueueOfflineOutcome()'))}
${provider.slice(provider.indexOf('function sessionIsCurrent('),provider.indexOf('\n',provider.indexOf('function sessionIsCurrent(')))}
const refreshSettingsQuickStart=()=>{}, serviceName=String, escapeHtml=String, serviceDefaultDuration=()=>60;
const uiIcon=n=>'<svg class="ui-icon"><use href="ui-icons.svg#icon-'+n+'"></use></svg>';
const money=n=>n.toLocaleString('ru-RU')+' ₽';
let writesAllowed=true;
let ownServices=['Массаж спины','Классический массаж всего тела','Массаж лица','Лимфодренажный массаж']
  .map((name,i)=>({id:String(i+1),name,duration_minutes:[40,60,30,90][i],price_rub:[2500,3800,1900,4500][i],active:i!==3}));
${source}
const notify=()=>{}, refreshAfterWrite=()=>loadOwnServices({silent:true});
let updates=0, hold=false, release, readFails=false;
const db={rpc:async()=>({data:[]}),from(table){
  if(table!=='services')throw Error('Unexpected table');
  const filters={};
  return {select(){return {eq(){return this},async order(){
    if(readFails)throw Error('offline');
    return {data:structuredClone(ownServices)};
  }}},update({active}){updates++;return {
    eq(k,v){filters[k]=v;return this},select(){return this},
    async maybeSingle(){
      if(filters.performer_id!==currentUser.id)throw Error('Unexpected owner');
      if(hold)await new Promise((_,reject)=>{release=()=>reject(Error('lost ACK'))});
      const data=ownServices.find(s=>s.id===filters.id);
      data.active=active;
      return {data};
    }
  }}};
}};
${provider.slice(provider.indexOf('async function toggleServiceVisibility('),provider.indexOf('function refreshSettingsQuickStart()'))}
${provider.slice(provider.indexOf('async function loadOwnServices('),provider.indexOf('async function queryAllProviderRows('))}
document.addEventListener('click',e=>{
  const toggle=e.target.closest('[data-toggle-service]');
  if(toggle)window.lastToggle=toggleServiceVisibility(toggle);
});
renderOwnServices();
`;
(async()=>{
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage();
    const errors=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const {origin,pathname}=new URL(route.request().url());
      if(origin!=='https://cards.invalid') return route.abort();
      if(pathname==='/') return route.fulfill({contentType:'text/html',body:head+`</head><body class="provider-body" data-provider-theme="warm" data-provider-layout="capsule" data-provider-text-scale="default">
        <main class="provider-main"><div class="provider-app" id="dashboard" data-active-view="services"><aside class="provider-sidebar"></aside>
        <div class="provider-workspace">${panel}</div></div></main>
        <script src="/provider-service-actions.js"></script><script src="/fixture.js"></script></body></html>`});
      if(pathname==='/fixture.js')return route.fulfill({contentType:'application/javascript',body:setup});
      if(!/^\/[\w.-]+\.(css|svg|woff2|js)$/.test(pathname))return route.abort();
      const file=path.join(root,pathname.slice(1));
      return fs.existsSync(file)?route.fulfill({path:file}):route.abort();
    });
    await page.goto('https://cards.invalid/');
    const order=()=>page.locator('[data-edit-service]').evaluateAll(els=>els.map(el=>el.dataset.editService).join(''));
    const screenshot=async name=>{
      if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,name+'.png'),animations:'disabled',fullPage:true});
    };
    assert.deepEqual(errors,[]);
    for(const [width,theme] of [[390,'warm'],[320,'warm'],[760,'pink-porcelain'],[1440,'midnight']]){
      await page.setViewportSize({width,height:900});
      await page.evaluate(t=>document.body.dataset.providerTheme=t,theme);
      await screenshot('cards-'+width);
      const sizes=await page.locator('.service-card').evaluateAll(els=>els.map(el=>[el.offsetHeight,el.scrollWidth-el.clientWidth]));
      console.log(width,sizes);
      assert.equal(sizes.length,4);
      assert.ok(sizes.every(([,overflow])=>overflow<=1));
      assert.equal(await page.locator('.service-sort').isVisible(),true);
      assert.equal(await page.locator('[role=switch][aria-checked=false] span').innerText(),'Скрыта');
      const tracks=await page.locator('[role=switch] i').evaluateAll(els=>els.map(el=>getComputedStyle(el).backgroundColor));
      assert.notEqual(tracks[0],tracks[3]);
      const right=await page.locator('.service-card summary').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().right));
      assert.ok(Math.max(...right)-Math.min(...right)<2,JSON.stringify(right));
    }
    await page.setViewportSize({width:390,height:900});
    await page.evaluate(()=>document.body.dataset.providerTheme='warm');
    const firstSwitch=page.locator('[data-toggle-service="1"]');
    await firstSwitch.click();
    assert.equal(await firstSwitch.getAttribute('aria-checked'),'false');
    await firstSwitch.click();
    assert.equal(await firstSwitch.getAttribute('aria-checked'),'true');
    await page.evaluate(()=>{hold=true});
    await firstSwitch.click();
    await page.evaluate(()=>loadOwnServices({silent:true}));
    assert.equal(await firstSwitch.isDisabled(),true);
    await firstSwitch.evaluate(el=>el.click());
    assert.equal(await page.evaluate(()=>updates),3);
    await page.evaluate(async()=>{readFails=true;release();await window.lastToggle;renderOwnServices()});
    assert.equal(await firstSwitch.isDisabled(),true);
    await page.evaluate(async()=>{readFails=false;hold=false;setWritesAllowed(false);await loadOwnServices({silent:true})});
    assert.equal(await firstSwitch.isDisabled(),true);
    await page.evaluate(()=>setWritesAllowed(true));
    assert.equal(await firstSwitch.isEnabled(),true);
    assert.equal(await page.evaluate(()=>updates),3);
    const menu=page.locator('.service-actions-layer .service-actions-menu');
    await page.locator('.service-more summary').first().click();
    await menu.waitFor({state:'visible'});
    await screenshot('menu');
    assert.equal(await menu.getByText('Выше').isDisabled(),true);
    await menu.getByText('Ниже').click();
    assert.equal(await order(),'2134');
    await page.reload();
    assert.equal(await order(),'2134');
    await page.evaluate(()=>{currentUser.id='second';renderOwnServices()});
    assert.equal(await order(),'1234');
    await page.evaluate(()=>{currentUser.id='owner';renderOwnServices()});
    assert.equal(await order(),'2134');
    await page.locator('.service-sort').click();
    await screenshot('sorting');
    const grips=page.locator('.service-grip');
    await grips.first().dragTo(grips.nth(2));
    assert.equal(await order(),'1324');
    await grips.nth(2).press('ArrowUp');
    assert.equal(await order(),'1234');
    await page.locator('.service-sort').click();
    await page.evaluate(()=>{ownServices[0].duration_minutes=1;servicePublicDetails.set('1',{short_description:'Test'});renderOwnServices()});
    // The row uses content-visibility:auto and its mobile metadata uses display:contents.
    // Wait for all three visible child boxes, not a box on the metadata wrapper.
    const minute = page.locator('.service-card [data-edit-service="1"] small');
    await minute.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const el = document.querySelector('.service-card [data-edit-service="1"] small');
      const parts = el && [...el.children];
      return parts?.length === 3 && parts.every(part =>
        part.getClientRects().length && part.checkVisibility({ contentVisibilityAuto:true, visibilityProperty:true }) &&
        part.innerText.trim().length > 0);
    });
    assert.match(await minute.innerText(),/\/мин[\s\S]*60 мин[\s\S]*Карточка заполнена/);
    await screenshot('minute');
    await page.evaluate(()=>{ownServices.length=0;renderOwnServices()});
    assert.equal(await page.locator('.service-sort').isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('service cards PASS');
  } finally {await browser.close()}
})();
