import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {startServer,showOptions,chooseFont} from './certificate-designer-fixture-server.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.MINUTA_PLAYWRIGHT_MODULE || 'playwright');
const R=require('../certificate-renderer.js');
assert.equal(R.procedureLabel('Массаж спины+швз — углубленный',1,60),'Массаж спины+швз — углубленный (1 час/1 сеанс)');
assert.equal(R.addMonths('2026-08-31',6),'2027-02-28');assert.equal(R.addMonths('2023-08-31',6),'2024-02-29');
assert.throws(()=>R.day('2026-02-30'),/invalid_date/);assert.equal(R.status({expires_on:'2026-10-02'},'2026-10-02').code,'expiring');
assert.equal(R.status({expires_on:'2026-10-01'},'2026-10-02').code,'expired');
const {server,url}=await startServer();const browser=await chromium.launch({headless:true});const context=await browser.newContext({acceptDownloads:true});
const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
const output=process.env.MINUTA_CERTIFICATE_OUTPUT || fileURLToPath(new URL('../../outputs/certificate-designer/',import.meta.url));mkdirSync(output,{recursive:true});
let checks=6;
async function fillCertificate(target) {
  await target.locator('[data-service]').selectOption({index:1});
  await target.locator('[data-date]').fill('2026-10-03');
  await target.locator('[data-number]').fill('267');
}
async function assertBlank(target) {
  for (const key of ['service','date','expiry','number']) assert.equal(await target.locator(`[data-${key}]`).inputValue(),'');
  assert.equal(await target.locator('[data-number-mode]').inputValue(),'manual');
  assert.equal(await target.locator('[data-canvas]').getAttribute('aria-label'),'Пустой бланк сертификата');
  for(const key of ['download','share','print']) assert.equal(await target.locator(`[data-${key}]`).isDisabled(),true);
  checks++;
}
try{
  const store='check-'+Date.now();await page.goto(url+'/fixture.html?store='+store);await page.locator('[data-canvas]').waitFor({state:'visible'});
  assert.equal(await page.locator('[data-open-library], [data-library], [data-preset]').count(),0);assert.equal((await page.request.get(url+'/certificate-template-library.js')).status(),404);checks++;
  await assertBlank(page);
  const blank = await page.locator('[data-canvas]').evaluate(canvas=>canvas.toDataURL());
  assert.equal(blank,await page.evaluate(()=>window.certificateFixture.getState().templates[0].image_data));
  await page.locator('[data-issue]').click();
  assert.equal(await page.evaluate(()=>window.certificateFixture.getState().records.length),0);
  await page.locator('[data-service]').selectOption({index:1});
  const label=await page.locator('[data-canvas]').getAttribute('aria-label');
  assert.match(label,/Массаж спины/);assert.doesNotMatch(label,/Дата|Номер/);
  assert.notEqual(await page.locator('[data-canvas]').evaluate(canvas=>canvas.toDataURL()),blank);
  await page.locator('[data-service]').selectOption('');
  await page.locator('[data-date]').fill('2026-10-03');
  assert.equal(await page.locator('[data-canvas]').getAttribute('aria-label'),'Дата 03.10.2026.');
  await page.locator('[data-date]').fill('');
  await page.locator('[data-number]').fill('A-45');
  assert.equal(await page.locator('[data-canvas]').getAttribute('aria-label'),'Номер A-45.');
  await page.locator('[data-number]').fill('');
  await assertBlank(page);
  assert.equal(await page.locator('[data-canvas]').evaluate(canvas=>canvas.toDataURL()),blank);
  await fillCertificate(page);
  assert.equal(await page.locator('[data-number]').inputValue(),'267');assert.equal(await page.locator('[data-date]').inputValue(),'2026-10-03');checks++;
  for(const width of [390,760,1440]){
    await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.screenshot({path:output+`/create-${width}.png`,fullPage:true});checks++;
  }
  const downloadPromise=page.waitForEvent('download');await page.locator('[data-download]').click();const downloaded=await downloadPromise;await downloaded.saveAs(output+'/certificate-267.png');
  const png=readFileSync(output+'/certificate-267.png');assert.equal(png.subarray(1,4).toString(),'PNG');assert.equal(downloaded.suggestedFilename(),'certificate-267.png');checks++;
  const original=await page.locator('[data-canvas]').evaluate(canvas=>canvas.toDataURL());
  await page.locator('[data-sessions]').fill('3');await page.waitForFunction(old=>document.querySelector('[data-canvas]').toDataURL()!==old,original);checks++;
  await showOptions(page);await chooseFont(page,'Caveat');
  assert.equal(await page.locator('[data-font-file]').count(),0);
  assert.equal(await page.locator('[data-sessions]').inputValue(),'3');
  assert.equal(await page.locator('[data-canvas]').isVisible(),true);checks++;
  await chooseFont(page,'Lora');await page.locator('[data-sessions]').fill('1');
  await page.locator('[data-issue]').click();await page.locator('[data-confirm-issue]').click();await page.getByRole('status').filter({hasText:'267'}).waitFor();assert.equal(await page.locator('[data-new]').isVisible(),true);checks++;
  await page.getByRole('tab',{name:'Выданные',exact:true}).click();await page.locator('.certificate-row').waitFor();assert.equal(await page.locator('.certificate-row').count(),1);checks++;
  await page.getByRole('searchbox').fill('спины+швз');await page.locator('[data-history-state]').waitFor({state:'hidden'});assert.equal(await page.locator('.certificate-row').count(),1);
  await page.getByRole('searchbox').fill('не найдено');await page.getByText('Сертификаты не найдены.',{exact:true}).waitFor();checks++;
  await page.getByRole('searchbox').fill('267');await page.locator('.certificate-row').waitFor();await page.locator('[data-period=expired]').click();await page.getByText('Сертификаты не найдены.',{exact:true}).waitFor();checks++;
  await page.locator('[data-period=all]').click();await page.locator('.certificate-row').waitFor();await page.getByRole('button',{name:'Открыть',exact:true}).click();
  assert.equal(await page.locator('[data-number]').inputValue(),'267');assert.equal(await page.locator('[data-number]').isDisabled(),true);checks++;
  await page.reload();await page.locator('[data-canvas]').waitFor({state:'visible'});await page.getByRole('tab',{name:'Выданные',exact:true}).click();await page.locator('.certificate-row').waitFor();assert.equal(await page.locator('.certificate-row').count(),1);checks++;
  await page.getByRole('button',{name:'Открыть',exact:true}).click();await page.locator('[data-new]').click();await assertBlank(page);await fillCertificate(page);await page.locator('[data-number]').fill('267');await page.locator('[data-issue]').click();await page.locator('[data-confirm-issue]').click();await page.getByRole('alert').filter({hasText:'уже есть'}).waitFor();assert.equal(await page.locator('[data-number]').isDisabled(),false);checks++;
  await page.locator('[data-number]').fill('268');await page.locator('[data-date]').fill('2025-10-03');await showOptions(page);await page.locator('[data-expiry]').fill('2026-04-03');await page.locator('[data-issue]').click();await page.locator('[data-confirm-issue]').click();await page.getByRole('status').filter({hasText:'268'}).waitFor();
  await page.getByRole('tab',{name:'Выданные',exact:true}).click();await page.locator('[data-period=expired]').click();await page.locator('.certificate-status-expired').waitFor();assert.equal(await page.locator('.certificate-row').count(),1);checks++;
  for(const width of [390,760,1440]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:output+`/history-${width}.png`,fullPage:true});checks++;}
  await page.getByRole('tab',{name:'Создать',exact:true}).click();await page.locator('[data-issue]').waitFor();await assertBlank(page);await fillCertificate(page);await page.locator('[data-number]').fill('269');
  const today=await page.evaluate(()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Samara'}).format(new Date()));
  await page.locator('[data-date]').fill(today);await showOptions(page);await page.locator('[data-expiry]').fill(today);await page.locator('[data-issue]').click();await page.locator('[data-confirm-issue]').click();await page.getByRole('status').filter({hasText:'269'}).waitFor();
  await page.getByRole('tab',{name:'Выданные',exact:true}).click();await page.getByRole('searchbox').fill('');await page.locator('[data-period=expiring]').click();await page.locator('.certificate-status-expiring').waitFor();
  assert.equal(await page.locator('[data-reminders]').isVisible(),true);assert.equal(await page.locator('.certificate-row').count(),1);checks++;
  await page.getByRole('tab',{name:'Создать',exact:true}).click();await page.locator('[data-issue]').waitFor();await assertBlank(page);await fillCertificate(page);await page.locator('[data-number]').fill('270');
  await showOptions(page);await page.getByText('Загрузить и настроить макет',{exact:true}).click();await page.locator('[data-field]').selectOption('date');await page.locator('[data-x]').fill('22');
  assert.equal(await page.locator('[data-issue]').isDisabled(),true);await page.locator('[data-save-template]').click();await page.getByRole('status').filter({hasText:'Макет сохранён'}).waitFor();checks++;
  await page.locator('[data-issue]').click();await page.locator('[data-confirm-issue]').click();await page.getByRole('status').filter({hasText:'270'}).waitFor();
  await page.getByRole('tab',{name:'Выданные',exact:true}).click();await page.locator('[data-period=all]').click();await page.getByRole('searchbox').fill('267');await page.locator('.certificate-row').filter({hasText:'267'}).getByRole('button',{name:'Открыть'}).click();
  assert.equal(await page.locator('[data-canvas]').evaluate(canvas=>canvas.toDataURL()),original);checks++;
  await page.locator('[data-new]').click();await assertBlank(page);await fillCertificate(page);await page.locator('[data-number]').fill('271');
  await page.evaluate(()=>{const repo=window.certificateFixture.repository,old=repo.issue;let once=true;repo.issue=async(...args)=>{const result=await old(...args);if(once){once=false;throw new Error('network timeout after accepted issue')}return result}});
  await page.locator('[data-issue]').click();await page.locator('[data-confirm-issue]').click();await page.getByRole('alert').waitFor();assert.equal(await page.locator('[data-number]').isDisabled(),true);checks++;
  await page.reload();await page.locator('[data-canvas]').waitFor({state:'visible'});assert.equal(await page.locator('[data-number]').inputValue(),'271');
  await page.evaluate(async()=>{const repo=window.certificateFixture.repository,original=repo.workspace;repo.workspace=async(...args)=>({...await original(...args),services:[]});await window.certificateFixture.controller.reload()});
  await page.locator('[data-canvas]').waitFor({state:'visible'});assert.equal(await page.locator('[data-service]').inputValue(),'00000000-0000-4000-8000-000000000007');checks++;
  await page.locator('[data-issue]').click();await page.getByRole('status').filter({hasText:'271'}).waitFor();
  assert.equal(await page.evaluate(()=>window.certificateFixture.getState().records.filter(r=>r.number==='271').length),1);checks++;
  // Real, existing test font binaries exercise version switching; they are not the named commercial fonts.
  const fontPage=await context.newPage();fontPage.on('pageerror',e=>errors.push(e.message));
  await fontPage.goto(url+'/fixture.html?store='+store+'-fonts');await fontPage.locator('[data-canvas]').waitFor({state:'visible'});await fillCertificate(fontPage);
  // Seed the two legacy attachments directly. New designs do not expose file inputs.
  async function legacyTemplate(subset) {
    const binary = readFileSync(new URL('../manrope-'+subset+'-v20.woff2',import.meta.url)).toString('base64');
    const id = await fontPage.evaluate(async bytes=>{
      const f=certificateFixture, source=f.getState().templates[0];
      const embedded='data:font/woff2;base64,'+bytes;
      const item={...source,id:crypto.randomUUID(),font_files:{'History Pro 02':embedded,Gabriola:embedded}};
      await f.repository.saveTemplate(null,item);
      await f.controller.reload();
      return item.id;
    },binary);
    await fontPage.locator('[data-pick]').click();
    await fontPage.locator('[data-choices] button[value="'+id+'"]').click();
    await fontPage.waitForFunction(()=>!document.querySelector('[data-font-open]').disabled);
    await fillCertificate(fontPage);await showOptions(fontPage);
    await chooseFont(fontPage,'History Pro 02');
    await fontPage.locator('[data-download]').waitFor({state:'visible'});
  }
  await legacyTemplate('cyrillic');
  assert.match(await fontPage.locator('[data-font-open] span').evaluate(e=>getComputedStyle(e).fontFamily),/History Pro 02/);
  assert.equal(await fontPage.locator('[data-font-sample]').textContent(),'Массаж на сумму 5000 рублей');
  await fontPage.locator('[data-font-open]').click();
  await fontPage.locator('[data-font-close]').click();
  assert.equal(await fontPage.locator('[data-font]').inputValue(),'History Pro 02');
  const fontSnapshot=await fontPage.locator('[data-canvas]').evaluate(canvas=>canvas.toDataURL());
  await chooseFont(fontPage,'Gabriola');
  await fontPage.locator('[data-download]').waitFor({state:'visible'});
  assert.equal(await fontPage.locator('[data-canvas]').evaluate(canvas=>canvas.toDataURL())===fontSnapshot,true,'the same binary registers under the selected family, without system fallback');checks++;
  await showOptions(fontPage);await chooseFont(fontPage,'History Pro 02');await fontPage.locator('[data-download]').waitFor({state:'visible'});
  await fontPage.locator('[data-issue]').click();await fontPage.locator('[data-confirm-issue]').click();await fontPage.getByRole('status').filter({hasText:'267'}).waitFor();
  await fontPage.locator('[data-new]').click();await assertBlank(fontPage);await fillCertificate(fontPage);await fontPage.locator('[data-number]').fill('font-version-B');
  await legacyTemplate('latin');
  await fontPage.locator('[data-number]').fill('font-version-B');
  await fontPage.locator('[data-issue]').click();await fontPage.locator('[data-confirm-issue]').click();await fontPage.getByRole('status').filter({hasText:'font-version-B'}).waitFor();
  await fontPage.getByRole('tab',{name:'Выданные',exact:true}).click();await fontPage.getByRole('searchbox').fill('267');
  await fontPage.locator('.certificate-row').filter({hasText:'267'}).getByRole('button',{name:'Открыть'}).click();
  assert.equal(await fontPage.locator('[data-canvas]').evaluate(canvas=>canvas.toDataURL())===fontSnapshot,true,'old issue keeps its exact font file after another version was loaded');checks++;
  await fontPage.locator('[data-similar]').click();await fontPage.locator('[data-date]').fill('2026-10-03');assert.equal(await fontPage.locator('[data-font]').inputValue(),'History Pro 02');
  await fontPage.locator('[data-number]').fill('font-copy');await fontPage.locator('[data-issue]').click();await fontPage.locator('[data-confirm-issue]').click();await fontPage.getByRole('status').filter({hasText:'font-copy'}).waitFor();checks++;
  await fontPage.evaluate(async()=>{await window.certificateFixture.controller.setOrganization(null)});
  assert.equal(await fontPage.evaluate(()=>[...document.fonts].filter(face=>['History Pro 02','Gabriola'].includes(face.family)).length),0);checks++;await fontPage.close();
  const devices = await browser.newContext();
  const key = 'minuta_certificate_fonts_v1', accounts = {alice:{other:'keep'}, bob:{}};
  await devices.exposeFunction('accountMetadata', (id, patch) => {
    if (patch) {
      assert.deepEqual(Object.keys(patch),[key]);
      Object.assign(accounts[id], patch);
    }
    return {data:{user:{id,user_metadata:accounts[id]}}};
  });
  await devices.addInitScript(() => {
    const id = new URLSearchParams(location.search).get('account');
    window.testAccount = {id,auth:{
      getUser:()=>accountMetadata(id),
      updateUser:({data})=>accountMetadata(id,data)
    }};
  });
  const device = async (id,width) => {
    const p = await devices.newPage();
    p.on('pageerror', e=>errors.push(e.message));
    await p.setViewportSize({width,height:840});
    await p.goto(url+'/fixture.html?account='+id+'&store='+id+width);
    await p.locator('[data-canvas]').waitFor();await showOptions(p);
    return p;
  };
  const pref=await device('bob',390);
  assert.equal(await pref.locator('[data-tab]').count(),6);
  await pref.locator('[data-tab=settings]').click();
  await pref.locator('[data-default-lead]').fill('11');
  await pref.locator('[data-defaults] [type=submit]').click();
  assert.match(await pref.locator('[data-default-state]').textContent(),/Сохранено/);
  await pref.locator('[data-tab=create]').click();
  assert.equal(await pref.locator('[data-remind]').inputValue(),'7');
  await pref.reload();
  await pref.locator('[data-canvas]').waitFor();
  assert.equal(await pref.locator('[data-remind]').inputValue(),'11');
  await pref.locator('[data-tab=templates]').click();
  assert.equal(await pref.locator('[data-starter-cards] button').count(),4);
  await pref.locator('[data-starter-cards] button').first().click();
  await pref.locator('[data-save-template]').waitFor();
  assert.equal(await pref.locator('[data-font]').inputValue(),'Marck Script');
  await pref.close();checks+=6;
  const phone=await device('alice',390);
  assert.equal(await phone.locator('[data-remind]').inputValue(),'7');checks++;
  for (const name of ['Caveat','Lora','Nunito','EB Garamond','Manrope','Marck Script','Nunito']) await chooseFont(phone,name);
  const five=['Nunito','Marck Script','Manrope','EB Garamond','Lora'];
  await phone.waitForFunction(async key=>(await accountMetadata('alice')).data.user.user_metadata[key]?.[0]==='Nunito',key);
  assert.deepEqual(accounts.alice,{other:'keep',[key]:five});checks++;
  const pc=await device('alice',1440);
  assert.equal(await pc.locator('[data-font]').inputValue(),'Nunito');checks++;
  await pc.locator('[data-font-open]').click();
  const choices = await pc.locator('[data-font-choice]').evaluateAll(nodes=>nodes.map(n=>n.dataset.fontChoice));
  assert.deepEqual(await pc.locator('[data-recent-font]').evaluateAll(nodes=>nodes.map(n=>n.dataset.recentFont)),five);
  await pc.locator('[data-font-tabs] button').nth(1).click();
  assert.equal(await pc.locator('[data-font-choice]:visible').count(),4);
  await pc.locator('[data-font-choice="Caveat"]').click();
  await pc.locator('[data-font-cancel]').click();
  assert.equal(await pc.locator('[data-font]').inputValue(),'Nunito');
  assert.deepEqual(accounts.alice[key],five);
  await pc.locator('[data-font-open]').click();
  assert.equal(new Set(choices).size,12);assert.equal(choices.length,12);checks++;
  await pc.locator('[data-font-choice="Comfortaa"]').click();
  await pc.locator('[data-font-apply]').click();
  await pc.waitForFunction(async key=>(await accountMetadata('alice')).data.user.user_metadata[key][0]==='Comfortaa',key);
  await phone.locator('[data-font-open]').click();
  await phone.waitForFunction(()=>document.querySelector('[data-recent-font]')?.dataset.recentFont==='Comfortaa');
  assert.equal(await phone.locator('[data-font]').inputValue(),'Nunito');checks++;
  const other=await device('bob',390);
  await other.locator('[data-font-open]').click();
  assert.equal(await other.locator('[data-recent-font]').count(),0);checks++;
  await devices.close();
  const linkedPage=await context.newPage();linkedPage.on('pageerror',e=>errors.push(e.message));
  await linkedPage.goto(url+'/fixture.html?store='+store+'-clients');await linkedPage.locator('[data-canvas]').waitFor({state:'visible'});await fillCertificate(linkedPage);
  await linkedPage.locator('[data-sessions]').fill('3');await showOptions(linkedPage);await linkedPage.locator('[data-client-settings] summary').click();
  await linkedPage.locator('[data-client-query]').fill('Анна');await linkedPage.locator('[data-client] option[value="79990000001"]').waitFor({state:'attached'});
  await linkedPage.locator('[data-client]').selectOption('79990000001');await linkedPage.locator('[data-benefit-wrapper]').waitFor({state:'visible'});
  await linkedPage.locator('[data-benefit]').selectOption('00000000-0000-4000-8000-000000000023');await linkedPage.locator('[data-number]').fill('CL-1');
  await linkedPage.locator('[data-issue]').click();await linkedPage.locator('[data-confirm-issue]').click();await linkedPage.getByRole('status').filter({hasText:'CL-1'}).waitFor();
  assert.equal(await linkedPage.evaluate(()=>window.certificateFixture.getState().records[0].client_name),'Анна');checks++;
  const card=linkedPage.locator('#clientCertificateDesigns');await linkedPage.locator('[data-fixture-client]').selectOption('79990000001');
  await card.getByText('Остаток абонемента: 2 из 3 сеансов',{exact:true}).waitFor();assert.equal(await card.locator('.certificate-row').count(),1);checks++;
  await card.getByRole('button',{name:'Открыть сертификат',exact:true}).click();assert.equal(await linkedPage.locator('[data-number]').isDisabled(),true);checks++;
  const savedTemplate=await linkedPage.locator('[data-template]').inputValue();
  await linkedPage.locator('[data-similar]').click();await linkedPage.locator('[data-canvas]').waitFor({state:'visible'});
  assert.equal(await linkedPage.locator('[data-sessions]').inputValue(),'3');assert.equal(await linkedPage.locator('[data-template]').inputValue(),savedTemplate);
  assert.equal(await linkedPage.locator('[data-number]').inputValue(),'');assert.equal(await linkedPage.locator('[data-client]').inputValue(),'');assert.equal(await linkedPage.locator('[data-benefit]').inputValue(),'');
  assert.equal(await linkedPage.locator('[data-date]').inputValue(),'');assert.equal(await linkedPage.locator('[data-expiry]').inputValue(),'');
  await linkedPage.locator('[data-date]').fill(today);assert.equal(await linkedPage.locator('[data-date]').inputValue(),today);assert.equal(await linkedPage.locator('[data-expiry]').inputValue(),R.addMonths(today,6));
  assert.equal(await linkedPage.locator('[data-download]').isDisabled(),true);assert.equal(await linkedPage.locator('[data-share]').isDisabled(),true);
  assert.equal(await linkedPage.evaluate(()=>window.certificateFixture.getState().records.length),1);checks++;
  await showOptions(linkedPage);
  await linkedPage.locator('[data-client-query]').fill('Борис');await linkedPage.locator('[data-client] option[value="79990000002"]').waitFor({state:'attached'});
  await linkedPage.locator('[data-client]').selectOption('79990000002');await linkedPage.locator('[data-number]').fill('CL-2');
  const customExpiry=new Date(R.day(today)+45*86400000).toISOString().slice(0,10);await linkedPage.locator('[data-expiry]').fill(customExpiry);
  await linkedPage.locator('[data-issue]').click();await linkedPage.locator('[data-confirm-issue]').click();await linkedPage.getByRole('status').filter({hasText:'CL-2'}).waitFor();
  assert.equal(await linkedPage.evaluate(()=>window.certificateFixture.getState().records.find(r=>r.number==='CL-1').client_phone),'79990000001');checks++;
  await linkedPage.locator('[data-fixture-client]').selectOption('79990000002');await card.getByText('Всего 3 сеанса · учёт остатка не подключён',{exact:true}).waitFor();
  assert.equal(await card.locator('.certificate-row').count(),1);assert.equal(await card.getByText(/CL-1/).count(),0);checks++;
  await card.getByRole('button',{name:'Открыть сертификат',exact:true}).click();await linkedPage.locator('[data-similar]').click();
  await linkedPage.locator('[data-date]').fill('2026-10-03');assert.equal(await linkedPage.locator('[data-expiry]').inputValue(),new Date(R.day('2026-10-03')+45*86400000).toISOString().slice(0,10));
  assert.equal(await linkedPage.evaluate(()=>window.certificateFixture.getState().records.find(r=>r.number==='CL-2').expires_on),customExpiry);checks++;
  await linkedPage.evaluate(async()=>{const {repository,card}=window.certificateFixture,original=repository.clientRecords;let release;const hold=new Promise(resolve=>release=resolve);repository.clientRecords=async(...args)=>{const result=await original(...args);if(args[1]==='79990000001')await hold;return result};const stale=card.setClient({phone:'79990000001'},{id:'00000000-0000-4000-8000-000000000004'});await card.setClient({phone:'79990000002'},{id:'00000000-0000-4000-8000-000000000004'});release();await stale;repository.clientRecords=original});
  assert.equal(await card.getByText(/CL-1/).count(),0);assert.equal(await card.getByText(/CL-2/).count(),1);checks++;
  await linkedPage.locator('[data-fixture-client]').selectOption('79990000001');await card.getByText(/CL-1/).waitFor();
  await card.getByRole('button',{name:'Открыть сертификат',exact:true}).click();
  for(const width of [390,760,1440]){await linkedPage.setViewportSize({width,height:1000});assert.equal(await linkedPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await linkedPage.screenshot({path:output+`/client-card-${width}.png`,fullPage:true});checks++;}
  await linkedPage.evaluate(()=>window.certificateFixture.card.reset());assert.equal(await card.isVisible(),false);checks++;await linkedPage.close();
  const customPage=await context.newPage();customPage.on('pageerror',e=>errors.push(e.message));
  await customPage.goto(url+'/fixture.html?store=custom-'+Date.now());await customPage.locator('[data-canvas]').waitFor({state:'visible'});await fillCertificate(customPage);
  const serviceCount=await customPage.locator('[data-service] option:not([value=""])').count();
  assert.ok(serviceCount>100);assert.equal(serviceCount,await customPage.evaluate(()=>window.certificateFixture.repository.workspace().then(w=>w.services.length)));checks++;
  await customPage.locator('[data-service]').selectOption({label:'Генеральная уборка'});
  await customPage.waitForFunction(()=>document.querySelector('[data-canvas]').getAttribute('aria-label').includes('Генеральная уборка (4 часа/1 сеанс)'));checks++;
  await customPage.locator('[data-mode=custom]').click();
  assert.equal(await customPage.locator('[data-service]').isDisabled(),true);assert.equal(await customPage.locator('[data-sessions]').isVisible(),false);
  assert.equal(await customPage.locator('[data-download]').isDisabled(),true);await customPage.locator('[data-issue]').click();assert.equal(await customPage.evaluate(()=>window.certificateFixture.getState().records.length),0);checks++;
  const customText='Подарок для тебя\nЛюбая услуга на ваш выбор';
  await customPage.locator('[data-custom-text]').fill(customText);await customPage.locator('[data-number]').fill('CUSTOM-1');await customPage.locator('[data-canvas]').waitFor({state:'visible'});
  assert.ok((await customPage.locator('[data-canvas]').getAttribute('aria-label')).startsWith(customText+'.'));
  const multiline=await customPage.evaluate(async()=>{const source=window.certificateFixture.getState().templates[0],canvas=document.createElement('canvas'),R=MinutaCertificateRenderer;return R.render(canvas,await R.loadImage(source.image_data),{procedure:document.querySelector('[data-custom-text]').value,number:'CUSTOM-1',issued_on:'2026-10-03',expires_on:'2027-04-03'},source.layout).procedure});
  assert.equal(multiline.lines.length,2);assert.ok(multiline.size<=(await customPage.locator('[data-canvas]').evaluate(canvas=>canvas.height))*.0315*.65);checks++;
  const lines=await customPage.evaluate(()=>{const canvas=document.querySelector('[data-canvas]'),ctx=canvas.getContext('2d');return {width:canvas.width,height:canvas.height,opaque:ctx.getImageData(0,0,1,1).data[3]}});checks++;
  assert.equal(R.printSize({width:1748,height:2480},'a5').dpi,300);assert.equal(R.printSize({width:1748,height:2480},'a4').dpi,212);checks++;
  const policy=readFileSync(new URL('../provider.html',import.meta.url),'utf8').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  await customPage.evaluate(policy=>{const meta=document.createElement('meta');meta.httpEquiv='Content-Security-Policy';meta.content=policy;document.head.append(meta)},policy);
  const popupPromise=customPage.waitForEvent('popup');await customPage.locator('[data-print]').click();const printPopup=await popupPromise;await printPopup.waitForLoadState();
  await printPopup.locator('img').waitFor();assert.deepEqual(await printPopup.locator('img').evaluate(image=>[image.naturalWidth,image.naturalHeight]),[lines.width,lines.height]);
  assert.equal(await printPopup.locator('style').textContent().then(text=>text.includes('size:148mm 210mm')),true);await printPopup.close();checks++;
  await showOptions(customPage);await customPage.locator('[data-paper]').selectOption('a4');assert.ok((await customPage.locator('[data-print-quality]').textContent()).includes('A4'));await customPage.locator('[data-paper]').selectOption('a5');checks++;
  for(const format of ['png','jpg','webp','pdf']){
    await customPage.locator('[data-format]').selectOption(format);const promise=customPage.waitForEvent('download');await customPage.locator('[data-download]').click();
    const download=await promise;assert.equal(download.suggestedFilename(),`certificate-CUSTOM-1.${format}`);const file=output+`/certificate-custom.${format}`;await download.saveAs(file);const bytes=readFileSync(file);
    if(format==='png')assert.equal(bytes.subarray(1,4).toString(),'PNG');
    if(format==='jpg')assert.deepEqual([...bytes.subarray(0,3)],[255,216,255]);
    if(format==='webp'){assert.equal(bytes.subarray(0,4).toString(),'RIFF');assert.equal(bytes.subarray(8,12).toString(),'WEBP');}
    if(format==='pdf'){
      const text=bytes.toString('latin1');assert.ok(text.startsWith('%PDF-1.4'));assert.match(text,/\/Count 1/);
      const xref=Number(/startxref\n(\d+)/.exec(text)[1]);assert.equal(bytes.subarray(xref,xref+4).toString(),'xref');
      for(const offset of text.slice(xref).split('\n').filter(line=>/^\d{10} 00000 n/.test(line)).map(line=>Number(line.slice(0,10))))assert.match(bytes.subarray(offset,offset+15).toString(),/^\d 0 obj/);
    }else{
      const dimensions=await customPage.evaluate(async({format,buffer})=>{const blob=new Blob([Uint8Array.from(buffer)],{type:MinutaCertificateRenderer.exportFormats[format]}),image=await createImageBitmap(blob);return[image.width,image.height]}, {format,buffer:[...bytes]});assert.deepEqual(dimensions,[lines.width,lines.height]);
    }checks++;
  }
  // Alpha must become white in JPG/PDF, while PNG/WebP retain the uploaded template's transparency.
  const pixels=await customPage.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=2;const results={};for(const format of ['png','jpg','webp']){const image=await createImageBitmap(await MinutaCertificateRenderer.exportBlob(canvas,format)),out=document.createElement('canvas');out.width=out.height=2;const ctx=out.getContext('2d');ctx.drawImage(image,0,0);results[format]=[...ctx.getImageData(0,0,1,1).data]}return results});
  assert.deepEqual(pixels.jpg,[255,255,255,255]);assert.equal(pixels.png[3],0);assert.equal(pixels.webp[3],0);checks++;
  await customPage.evaluate(()=>{Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.sharedCertificate={name:data.files[0].name,type:data.files[0].type}}})});
  await customPage.locator('[data-format]').selectOption('pdf');await customPage.locator('[data-share]').click();await customPage.waitForFunction(()=>window.sharedCertificate);
  assert.deepEqual(await customPage.evaluate(()=>window.sharedCertificate),{name:'certificate-CUSTOM-1.pdf',type:'application/pdf'});checks++;
  await customPage.locator('[data-client-settings] summary').click();await customPage.locator('[data-client-query]').fill('Анна');await customPage.locator('[data-client] option[value="79990000001"]').waitFor({state:'attached'});await customPage.locator('[data-client]').selectOption('79990000001');
  assert.equal(await customPage.locator('[data-benefit-wrapper]').isVisible(),false);
  for(const width of [390,760,1440]){await customPage.setViewportSize({width,height:1000});assert.equal(await customPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await customPage.screenshot({path:output+`/custom-${width}.png`,fullPage:true});checks++;}
  await customPage.evaluate(()=>{const repo=window.certificateFixture.repository,issue=repo.issue;let once=true;repo.issue=async(...args)=>{const result=await issue(...args);if(once){once=false;throw new Error('unknown acknowledgement')}return result}});
  await customPage.locator('[data-issue]').click();await customPage.locator('[data-confirm-issue]').click();await customPage.getByRole('alert').waitFor();assert.equal(await customPage.locator('[data-custom-text]').isDisabled(),true);
  await customPage.reload();await customPage.locator('[data-canvas]').waitFor({state:'visible'});assert.equal(await customPage.locator('[data-content-mode]').inputValue(),'custom');assert.equal(await customPage.locator('[data-custom-text]').inputValue(),customText);
  await customPage.evaluate(()=>{const repo=window.certificateFixture.repository,workspace=repo.workspace;repo.workspace=async()=>({...await workspace(),services:[]})});
  await customPage.locator('[data-issue]').click();await customPage.getByRole('status').filter({hasText:'CUSTOM-1'}).waitFor();const saved=await customPage.evaluate(()=>window.certificateFixture.getState().records[0]);
  assert.equal(saved.procedure,customText);assert.equal(saved.content_mode,'custom');for(const key of ['sessions','service_id','service_name','duration_minutes','benefit_instrument_id'])assert.equal(saved[key],null);
  assert.equal(await customPage.evaluate(()=>window.certificateFixture.getState().records.length),1);checks++;
  await customPage.locator('[data-fixture-client]').selectOption('79990000001');const customCard=customPage.locator('#clientCertificateDesigns');await customCard.getByText(/CUSTOM-1/).waitFor();assert.equal(await customCard.getByText(/сеанс|Остаток/).count(),0);checks++;
  await customCard.getByRole('button',{name:'Открыть сертификат'}).click();assert.equal(await customPage.locator('[data-custom-text]').isDisabled(),true);assert.equal(await customPage.locator('[data-format]').isDisabled(),false);
  await customPage.locator('[data-similar]').click();await customPage.locator('[data-date]').fill('2026-10-03');assert.equal(await customPage.locator('[data-custom-text]').inputValue(),customText);assert.equal(await customPage.locator('[data-client]').inputValue(),'');assert.equal(await customPage.locator('[data-number]').inputValue(),'');
  await customPage.locator('[data-number]').fill('CUSTOM-2');await customPage.locator('[data-issue]').click();await customPage.locator('[data-confirm-issue]').click();await customPage.getByRole('status').filter({hasText:'CUSTOM-2'}).waitFor();
  assert.equal(await customPage.evaluate(()=>window.certificateFixture.getState().records.find(r=>r.number==='CUSTOM-1').procedure),customText);checks++;await customPage.close();
  for(const scenario of [{mode:'catalog',error:'authentication_required'},{mode:'custom',error:'authentication_required'},{mode:'catalog',error:'certificate_access_denied'},{mode:'custom',error:'certificate_access_denied',legacy:true}]){
    const recovery=await context.newPage();recovery.on('pageerror',e=>errors.push(e.message));await recovery.goto(url+'/fixture.html?store=recovery-'+crypto.randomUUID());await recovery.locator('[data-canvas]').waitFor({state:'visible'});await fillCertificate(recovery);
    if(scenario.mode==='custom'){await recovery.locator('[data-mode=custom]').click();await recovery.locator('[data-custom-text]').fill('Подарок — любая услуга');}
    await recovery.evaluate(error=>{const repo=window.certificateFixture.repository,original=repo.issue;let count=0;repo.issue=async(...args)=>{count++;if(count===2)throw new Error(error);const result=await original(...args);if(count===1)throw new Error('unknown acknowledgement after commit');return result}},scenario.error);
    await recovery.locator('[data-issue]').click();await recovery.locator('[data-confirm-issue]').click();await recovery.getByRole('alert').waitFor();
    const before=await recovery.evaluate(()=>{const key=Object.keys(localStorage).find(key=>key.startsWith('minuta_certificate_intent:'));return JSON.parse(localStorage.getItem(key))});assert.equal(before.may_have_dispatched,true);
    if(scenario.legacy)await recovery.evaluate(()=>{const key=Object.keys(localStorage).find(key=>key.startsWith('minuta_certificate_intent:')),intent=JSON.parse(localStorage.getItem(key));delete intent.may_have_dispatched;localStorage.setItem(key,JSON.stringify(intent))});
    await recovery.evaluate(async()=>{const controller=window.certificateFixture.controller;await controller.setOrganization(null);await controller.setOrganization({id:'00000000-0000-4000-8000-000000000004'})});await recovery.locator('[data-canvas]').waitFor({state:'visible'});
    await recovery.locator('[data-issue]').click();await recovery.getByRole('alert').waitFor();
    const deniedIntent=await recovery.evaluate(()=>{const key=Object.keys(localStorage).find(key=>key.startsWith('minuta_certificate_intent:'));return JSON.parse(localStorage.getItem(key))});
    assert.equal(deniedIntent.id,before.id);assert.equal(deniedIntent.snapshot,before.snapshot);assert.equal(deniedIntent.may_have_dispatched,true);
    assert.equal(await recovery.locator('[data-number]').isDisabled(),true);assert.equal(await recovery.locator('[data-content-mode]').isDisabled(),true);
    await recovery.reload();await recovery.locator('[data-canvas]').waitFor({state:'visible'});
    await recovery.evaluate(()=>{const repo=window.certificateFixture.repository,original=repo.issue;repo.issue=async(...args)=>{window.restoredRequest={record:args[1],id:args[2]};return original(...args)}});
    await recovery.locator('[data-issue]').click();await recovery.getByRole('status').filter({hasText:'267'}).waitFor();
    const restored=await recovery.evaluate(()=>window.restoredRequest);assert.equal(restored.id,before.id);assert.deepEqual(restored.record,JSON.parse(before.snapshot));
    assert.equal(await recovery.evaluate(()=>window.certificateFixture.getState().records.length),1);assert.equal(await recovery.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith('minuta_certificate_intent:'))),false);checks++;await recovery.close();
  }
  for(const failure of ['write','read','mismatch']){
    const storagePage=await context.newPage();storagePage.on('pageerror',e=>errors.push(e.message));await storagePage.goto(url+'/fixture.html?store=storage-'+crypto.randomUUID());await storagePage.locator('[data-canvas]').waitFor({state:'visible'});await fillCertificate(storagePage);
    await storagePage.evaluate(failure=>{const set=Storage.prototype.setItem,get=Storage.prototype.getItem;window.restoreCertificateStorage=()=>{Storage.prototype.setItem=set;Storage.prototype.getItem=get};
      Storage.prototype.setItem=function(key,value){if(failure==='write'&&key.startsWith('minuta_certificate_intent:'))throw new Error('blocked storage');return set.call(this,key,value)};
      Storage.prototype.getItem=function(key){if(key.startsWith('minuta_certificate_intent:')){if(failure==='read')throw new Error('unreadable storage');if(failure==='mismatch')return null}return get.call(this,key)};
      const repo=window.certificateFixture.repository,original=repo.issue;window.certificateDispatches=[];repo.issue=async(...args)=>{const key=Object.keys(localStorage).find(key=>key.startsWith('minuta_certificate_intent:'));window.certificateDispatches.push({id:args[2],marker:JSON.parse(get.call(localStorage,key))});return original(...args)};
    },failure);
    await storagePage.locator('[data-issue]').click();await storagePage.locator('[data-confirm-issue]').click();await storagePage.getByRole('alert').filter({hasText:'защиту'}).waitFor();assert.equal(await storagePage.evaluate(()=>window.certificateDispatches.length),0);
    await storagePage.evaluate(()=>window.restoreCertificateStorage());await storagePage.locator('[data-issue]').click();await storagePage.getByRole('status').filter({hasText:'267'}).waitFor();
    const dispatches=await storagePage.evaluate(()=>window.certificateDispatches);assert.equal(dispatches.length,1);assert.equal(dispatches[0].marker.may_have_dispatched,true);assert.equal(dispatches[0].marker.id,dispatches[0].id);checks++;await storagePage.close();
  }
  const queued=await context.newPage();queued.on('pageerror',e=>errors.push(e.message));await queued.goto(url+'/fixture.html?store=queued-'+crypto.randomUUID());await queued.locator('[data-canvas]').waitFor({state:'visible'});await fillCertificate(queued);
  await queued.evaluate(()=>{
    const repo=window.certificateFixture.repository,original=repo.issue;window.queuedDispatches=[];
    repo.issue=(...args)=>{window.queuedDispatches.push({id:args[2],snapshot:JSON.stringify(args[1])});if(window.queuedDispatches.length===1)return new Promise((resolve,reject)=>{window.rejectQueuedIssue=()=>reject(new Error('unknown response'))});return original(...args)};
    const form=document.querySelector('[data-form]');form.dispatchEvent(new Event('submit',{cancelable:true}));form.dispatchEvent(new Event('submit',{cancelable:true}));
  });
  await queued.locator('[data-confirm-issue]').click();
  await queued.waitForFunction(()=>window.queuedDispatches.length===1);assert.equal(await queued.locator('[data-issue]').isDisabled(),true);assert.equal(await queued.locator('[data-number]').isDisabled(),true);checks++;
  await queued.evaluate(()=>document.querySelector('[data-form]').dispatchEvent(new Event('submit',{cancelable:true})));assert.equal(await queued.evaluate(()=>window.queuedDispatches.length),1);checks++;
  await queued.evaluate(()=>window.rejectQueuedIssue());await queued.getByRole('alert').waitFor();assert.equal(await queued.locator('[data-issue]').isDisabled(),false);assert.equal(await queued.locator('[data-template]').isDisabled(),true);
  await queued.locator('[data-issue]').click();await queued.locator('[data-new]').waitFor({state:'visible'});
  const queuedCalls=await queued.evaluate(()=>window.queuedDispatches);assert.equal(queuedCalls.length,2);assert.deepEqual(queuedCalls[1],queuedCalls[0]);assert.equal(await queued.evaluate(()=>window.certificateFixture.getState().records.length),1);checks++;await queued.close();
  await page.evaluate(async()=>{await window.certificateFixture.controller.setOrganization(null)});assert.equal(await page.locator('#certificateDesignerPanel').isVisible(),false);checks++;
  assert.deepEqual(errors,[]);checks++;
  writeFileSync(output+'/checks.json',JSON.stringify({checks,widths:[390,760,1440],pageErrors:errors,environment:'isolated fixture',fonts:'named font files not provided',nativeShare:'File MIME/name API contract tested with stub; OS share sheet not exercised',exports:['PNG','JPG','PDF','WebP']},null,2));
  console.log(`Certificate browser and renderer checks: ${checks} PASS; isolated fixture, not live acceptance.`);
}catch(error){
  await page.screenshot({path:output+'/failure.png',fullPage:true});
  console.error(await page.locator('[data-error]').textContent());
  console.error(await page.locator('input:invalid').evaluateAll(nodes=>nodes.map(n=>({field:n.outerHTML.slice(0,180),message:n.validationMessage}))));
  throw error;
}finally{await browser.close();server.close();}
