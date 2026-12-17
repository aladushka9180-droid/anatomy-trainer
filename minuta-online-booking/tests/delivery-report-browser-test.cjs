// Real provider screens. Only the test server is reachable. No retries, dispatch or settings writes.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const out = process.env.DELIVERY_TEST_OUT;
const org = '33333333-3333-4333-8333-333333333333';
const user = '11111111-1111-4111-8111-111111111111';
const moment = ['2026-12-11T19:59:59Z','2026-12-11T20:00:00Z','2026-12-12T19:59:59Z',
  '2026-12-12T20:00:00Z','2026-12-12T10:00:00Z','2026-12-12T09:00:00Z','2026-12-12T08:00:00Z'];
const rows = ['pending','sending','sent','sent','failed','cancelled','failed'].map((status,i) => ({
  id:'row-'+i, performer_id:user, channel:i===4?'sms':'telegram', audience:'client', status,
  created_at:moment[i], kind:i===5?'=PRIVATE':'booking_reminder', attempts:i===0?0:1,
  context:{client_name:'Пример '+i,client_phone:'PRIVATE',service_name:'Сеанс'},
  last_error_code:i===6?'telegram_delivery_unknown':null,last_error:i===4?'PRIVATE_ERROR':null,
  provider_message_id:'PRIVATE_ID', sent_at:status==='sent'?moment[i]:null, delivered_at:i===3?moment[i]:null
})).sort((a,b)=>b.created_at.localeCompare(a.created_at));
(async () => {
  process.env.NATIVE_CAPTURE_ADDITIONAL='1';
  const { serveNativeCaptureFixture } = await import(pathToFileURL(path.resolve(__dirname,'../help/tools/native-capture-fixture.mjs')));
  const f = await serveNativeCaptureFixture();
  const errors = [], forbidden = [], downloads = [], checks = [];
  let browser, mode='', role='owner', reads=0;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({locale:'ru-RU',timezoneId:'Europe/Samara',serviceWorkers:'block',
      viewport:{width:1440,height:950},acceptDownloads:true});
    await context.routeWebSocket('**/*',ws=>ws.close());
    await context.route('**/*',async r=>{
      const req=r.request(),url=new URL(req.url()),u=url.pathname;
      if(url.origin!==f.origin){forbidden.push(url.hostname);return r.abort()}
      if(u.endsWith('/rpc/get_minuta_message_capability_v162'))return r.fulfill({json:{client_chat_enabled:false,support_enabled:false,media_enabled:false,transcription_enabled:false}});
      if(u.endsWith('/rpc/get_minuta_workspace') && role==='specialist'){
        const data=await (await r.fetch()).json();
        const organization=data.organizations[0];
        organization.current_role=role;
        organization.can_manage=false;
        organization.members=organization.members.map(m=>({...m,role:m.user_id===user?'specialist':'owner'}));
        return r.fulfill({json:data});
      }
      if(u.endsWith('/rpc/get_minuta_notification_workspace')){
        reads++;
        assert.equal(req.postDataJSON().p_organization,org);
        const id=mode==='foreign'?'foreign':org;
        const outbox=structuredClone(rows);
        if(mode==='change')outbox[0].delivered_at=null;
        if(mode==='other')outbox[0].performer_id='other';
        if(mode==='slow')await new Promise(resolve=>setTimeout(resolve,700));
        return r.fulfill({json:{organization_id:id,current_role:mode==='role'?'admin':role,settings:{organization_id:id,enabled:false},channels:[],endpoints:[],outbox}});
      }
      if(u.match(/\/rpc\/(retry_|set_minuta_notification|send_|claim_|dispatch_)/) || (u.includes('dispatcher') && req.method()!=='GET')) {
        forbidden.push(u); return r.abort();
      }
      return r.continue();
    });
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('download',d=>downloads.push(d.suggestedFilename()));
    page.setDefaultTimeout(9500);
    const l=s=>page.locator(s).first();
    const url=f.origin+'/minuta-online-booking/provider.html';
    const button=l('#deliveryReportCsv'),channel=l('#deliveryReportChannel'),list=l('#unifiedNotificationDeliveries');
    const changeDate=async (id,value)=>{const el=l('#deliveryReport'+id);await el.fill(value);await el.press('Tab')};
    const changeChannel=async value=>{
      const trigger=l('#deliveryReportChannel + .pro-select-trigger');
      if(await trigger.isVisible()){
        await trigger.click();
        await page.locator('.pro-select-option:visible').filter({hasText:value==='sms'?'SMS':'Telegram'}).first().click();
      }else await channel.selectOption(value);
      assert.equal(await channel.inputValue(),value);
    };
    const tab=async()=>{
      await page.goto(url+'?section=notifications',{waitUntil:'networkidle'});
      await l('[data-unified-tab=deliveries]').click();await button.waitFor({state:'visible'});
    };
    const status=async key=>l('[data-unified-delivery-filter='+key+']').click();
    const expectRows=async expected=>{
      const txt=await list.innerText();
      assert.deepEqual([...txt.matchAll(/Пример (\d)/g)].map(x=>Number(x[1])).sort(),expected);
      assert.equal(await button.isDisabled(),expected.length===0);
    };
    const csv=async expected=>{
      const before=reads;
      const [d]=await Promise.all([page.waitForEvent('download'),button.click()]);
      const data=fs.readFileSync(await d.path(),'utf8');
      assert.match(d.suggestedFilename(),/^eldion-deliveries-.*\.csv$/);
      assert.ok(data.startsWith('\uFEFF"Создано"'));assert.equal(reads,before+1);
      assert.doesNotMatch(data,/Пример|Сеанс|PRIVATE|row-|@|11111111|33333333/);
      const lines=data.slice(1).split('\r\n').map(x=>x.slice(1,-1).split('";"'));
      assert.ok(lines.every(row=>row.length===8));
      assert.deepEqual(lines.slice(1).map(row=>row[4]),expected);
      return lines.slice(1);
    };
    await page.goto(url);await l('#loginEmail').fill(f.credentials.email);await l('#loginPassword').fill(f.credentials.password);
    await l('#loginForm button[type=submit]').click();await l('#dashboard').waitFor({state:'visible',timeout:17000});
    await tab();
    for(const [key,expected] of Object.entries({attention:[4,5,6],transit:[0,1,2],delivered:[3],all:[0,1,2,3,4,5,6]})){
      await status(key);await expectRows(expected);
    }
    assert.equal(await list.locator('[data-unified-retry]:visible').count(),1);
    const all=await csv(['доставлено','отправлено','ошибка','отменено','нужна проверка','передаётся каналу','в очереди']);
    assert.ok(all[0][7] && all[1][6] && !all[1][7]);
    for(const width of [1440,760,390]){
      await page.setViewportSize({width,height:950});
      await changeDate('From','2026-12-12');await changeDate('To','2026-12-12');await changeChannel('telegram');
      await expectRows([1,2,5,6]);await status('transit');await expectRows([1,2]);
      const info=await l('#deliveryReportInfo').innerText();assert.match(info,/2 из 7.*100/);
      const lines=await csv(['отправлено','передаётся каналу']);
      assert.ok(lines.every(x=>x[0].includes('12.12.') && x[1]==='Telegram'));
      assert.ok(lines[0][0].includes('23:59') && lines[1][0].includes('00:00'));
      await l('[data-unified-page="deliveries"]').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      await page.waitForTimeout(150);
      const bounds=await l('#deliveryReportTools').evaluate(el=>({page:document.documentElement.scrollWidth-innerWidth,
        clipped:[...el.querySelectorAll('input,button:not([hidden]),.pro-select-trigger')].filter(n=>n.getClientRects().length &&
          (n.getBoundingClientRect().right>innerWidth+1 || n.getBoundingClientRect().left< -1 || n.scrollWidth>n.clientWidth+1)).map(n=>n.id)}));
      if(out)await page.screenshot({path:path.join(out,'delivery-'+width+'.png')});
      assert.ok(bounds.page<=1);assert.deepEqual(bounds.clipped,[]);
      checks.push({width,bounds,selected:lines.length});
      await status('all');await changeChannel('sms');await expectRows([4]);await csv(['ошибка']);
      await changeDate('To','2026-12-11');await expectRows([]);assert.match(await l('#deliveryReportInfo').innerText(),/позже/);
      await l('#deliveryReportClear').click();await expectRows([0,1,2,3,4,5,6]);
    }
    role='specialist';await tab();await status('delivered');await expectRows([3]);await csv(['доставлено']);
    for(mode of ['foreign','other','role','change','slow']){
      const count=downloads.length, response=page.waitForResponse(r=>r.url().endsWith('/rpc/get_minuta_notification_workspace'));
      await button.click();
      if(mode==='slow')await status('all');
      await response;await page.waitForFunction(()=>!document.querySelector('#deliveryReportCsv').disabled);
      await page.waitForTimeout(100);assert.equal(downloads.length,count,mode);
    }
    assert.deepEqual(errors,[]);assert.deepEqual(forbidden,[]);
    const evidence={checks,downloads:downloads.length,filters:[3,3,1,7],refused:['foreign','other','role','change','slow'],errors,forbidden};
    if(out)fs.writeFileSync(path.join(out,'delivery-results.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence));
  }catch(e){
    const p=browser?.contexts()[0]?.pages()[0];
    if(out&&p)await p.screenshot({path:path.join(out,'delivery-failure.png')});
    console.error({mode,reads,role,checks,errors,forbidden});throw e;
  }finally{await browser?.close();f.server.closeAllConnections();f.server.close()}
})().catch(e=>{console.error(e.stack.slice(0,800));process.exitCode=1})
