import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {launch,createFixture,ids} from './commerce-recovery-fixture.mjs';
import {startFixture} from './new-booking-card-fixture.mjs';
const out=process.env.FOUR_UI_OUTPUT||'four-ui-after';mkdirSync(out,{recursive:true});
const browser=await launch();let server;
async function add(page,name){await page.addScriptTag({url:'https://sales.audit.test/minuta-online-booking/'+name});}
async function noOverflow(page,width){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width+1,'Page must fit '+width);}
try{
 for(const width of [390,760,1440]){
  const f=await createFixture(browser,{width});const{page}=f;
  await page.evaluate(()=>document.body.dataset.providerTheme='luxury');
  for(const name of ['four-provider-tools.js','provider-price-list.js','product-price-labels.js','product-price-labels-ui.js'])await add(page,name);
  await page.evaluate(()=>auditController.load({force:true}));
  const labels=page.locator('details').filter({has:page.locator('summary',{hasText:'Ценники товаров'})});
  await labels.locator('summary').click();await labels.getByLabel('Цена, ₽',{exact:true}).fill('123.45');
  await labels.getByLabel('Количество ценников').fill('19');await labels.getByRole('button',{name:'Предпросмотр',exact:true}).click();
  const preview=labels.locator('iframe');await preview.waitFor();await labels.getByRole('button',{name:'Печать',exact:true}).waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Печать'&&!b.disabled));
  const frame=await preview.elementHandle().then(el=>el.contentFrame());assert.equal(await frame.locator('.sheet').count(),2);assert.equal(await frame.locator('.label').count(),19);assert.equal(await frame.locator('.price').first().textContent(),'123,45 ₽');
  await noOverflow(page,width);await labels.screenshot({path:`${out}/labels-${width}.png`});
  await labels.getByLabel('Цена, ₽',{exact:true}).fill('321');assert.equal(await labels.getByRole('button',{name:'Печать',exact:true}).isDisabled(),true);
  await labels.locator('summary').click();

  await add(page,'referral-program-v208.js');await add(page,'loyalty-program-v166.js');
  await page.evaluate(async()=>{
   const $=s=>document.querySelector(s);$('#commercePanel').hidden=true;$('#loyaltyPanel').hidden=false;
   window.fourScope={organizationId:auditIds.organization,userId:auditIds.owner,generation:1,role:'owner'};window.fourCalls=[];
   const clients=[{id:auditIds.client,client_name:'Пригласивший клиент'},{id:auditIds.secondClient,client_name:'Новый клиент'}];
   window.fourDb={async rpc(name,p){fourCalls.push({name,p});
    if(name==='get_minuta_loyalty_program_workspace_v166')return{data:{enabled:true,rule:null,clients,accounts:[],rewards:[],history:[],stats:{issued:0,redeemed:0}}};
    if(name==='get_minuta_referrals_v208')return{data:{organization_id:fourScope.organizationId,enabled:true,revision:1,referrals:[]}};
    if(name==='get_minuta_referral_code_v208')return{data:{organization_id:fourScope.organizationId,client_account_id:p.p_client_account,code:'ABCDEF123456'}};
    if(name==='bind_minuta_referral_v208')return{data:{id:'binding',recovered:false}};
    if(name==='get_minuta_journal_apps_v209')return{data:{organization_id:fourScope.organizationId,can_manage:true,apps:fourScope.organizationId===auditIds.organization?(window.fourApps||[]):[]}};
    if(name==='save_minuta_journal_app_v209'){
     const previous=window.fourApps?.find(a=>a.id===p.p_app);
     if(!previous){window.fourSavedIntent=JSON.stringify(p);window.fourApps=[{id:p.p_app,title:p.p_title,url:p.p_url,origin:new URL(p.p_url).origin,slots:p.p_slots,enabled:p.p_enabled,revision:1}];return{error:{message:'Synthetic response lost after commit'}};}
     if(JSON.stringify(p)!==window.fourSavedIntent)throw Error('Replay changed the frozen intent');
     return{data:{id:p.p_app,organization_id:p.p_organization,revision:previous.revision,recovered:true}};
    }
    throw Error('Unexpected synthetic RPC '+name);
   }};
   window.fourLoyalty=MinutaLoyalty.createController({db:fourDb,$,escapeHtml:v=>String(v),notify(){},requireWrites:()=>true,getCurrentUser:()=>({id:auditIds.owner}),getSessionGeneration:()=>1,sessionIsCurrent:()=>true,applyWriteAvailability(){}});
   fourLoyalty.bind();await fourLoyalty.setOrganization(auditOrganization);
  });
  const referrals=page.locator('.referral-program');await referrals.locator('summary').click();await referrals.getByRole('button',{name:'Получить код',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="Код приглашения"]').value==='ABCDEF123456');
  await referrals.getByLabel('Новый клиент',{exact:true}).selectOption(ids.secondClient);await referrals.getByLabel('Код пригласившего',{exact:true}).fill('ABCDEF123456');
  await referrals.getByRole('button',{name:'Применить код',exact:true}).click();await page.waitForFunction(()=>fourCalls.some(c=>c.name==='bind_minuta_referral_v208'));
  await noOverflow(page,width);await referrals.screenshot({path:`${out}/referrals-${width}.png`});

  for(const name of ['journal-app-frames.js','journal-apps-ui.js'])await add(page,name);
  await f.context.route('https://app.audit.test/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><p>Тестовое приложение</p><p id="access"></p><script>let state="blocked";try{top.document.body;state="exposed"}catch{}document.querySelector("#access").textContent=state;</script>'}));
  await page.evaluate(()=>{
   document.querySelector('#loyaltyPanel').hidden=true;
   const host=document.createElement('section');host.id='fourAppsHost';host.className='panel';document.querySelector('#organizationWorkspace').append(host);
   window.fourManager=MinutaJournalAppsUI.createManager({db:fourDb,container:host,getScope:()=>fourScope,requireWrites:()=>true,requestConfirmation:async()=>true});fourManager.setContext();
   window.fourJournal=MinutaJournalAppsUI.createSlot({db:fourDb,container:host,getScope:()=>fourScope,slot:'journal'});fourJournal.setContext();
  });
  const apps=page.locator('#fourAppsHost'),manager=apps.locator('.journal-apps');
  await page.waitForFunction(()=>fourCalls.some(c=>c.name==='get_minuta_journal_apps_v209'));
  assert.equal(await apps.locator('.journal-apps-slot').isVisible(),false,'Slot bar stays hidden while no app is connected');
  await manager.locator('summary').click();await manager.getByLabel('Название',{exact:true}).fill('Тестовый инструмент');await manager.getByLabel('Адрес HTTPS без параметров').fill('https://app.audit.test/view');await manager.getByLabel('Разрешить открытие приложения').check();await manager.getByRole('button',{name:'Сохранить приложение'}).click();await page.waitForFunction(()=>fourApps?.length===1);
  await manager.getByRole('button',{name:'Повторить сохранение'}).click();
  await page.waitForFunction(()=>fourCalls.filter(c=>c.name==='save_minuta_journal_app_v209').length===2&&document.querySelector('.journal-apps input[type="url"]').disabled===false);
  assert.equal(await manager.getByRole('button',{name:'Повторить сохранение'}).isHidden(),true,'Exact SQL receipt must clear the pending write');
  assert.equal(await manager.getByRole('button',{name:'Изменить',exact:true}).count(),1,'Replay must not create another application');
  const slot=apps.locator('.journal-apps-slot');await slot.locator('summary').waitFor();assert.equal(await slot.isVisible(),true,'Saving an enabled app reveals the slot bar');await slot.locator('summary').click();await slot.getByRole('button',{name:'Открыть приложение'}).click();
  const external=slot.locator('iframe');await external.waitFor();assert.equal(await external.getAttribute('sandbox'),'allow-scripts');assert.equal(await external.getAttribute('referrerpolicy'),'no-referrer');
  const child=await external.elementHandle().then(el=>el.contentFrame());await child.locator('#access').waitFor();assert.equal(await child.locator('#access').textContent(),'blocked');assert.equal(await child.evaluate(()=>document.referrer),'');
  await noOverflow(page,width);await apps.screenshot({path:`${out}/apps-${width}.png`});
  await page.evaluate(()=>{fourScope={...fourScope,organizationId:auditIds.secondOrganization};fourJournal.setContext();fourManager.setContext();});
  assert.equal(await apps.locator('iframe').count(),0,'Old organization frame must be removed');
  await page.waitForFunction(()=>{const p=document.querySelector('.journal-apps-slot');return p&&p.hidden===true;});
  assert.equal(await apps.locator('.journal-apps-slot').isVisible(),false,'Slot bar hides again for an organization without apps');await f.context.close();
 }
 const fixture=await startFixture();server=fixture.server;
 for(const width of [390,760,1440]){
  const page=await browser.newPage({viewport:{width,height:900}});
  await page.addInitScript(()=>localStorage.setItem('eldion-pro:booking-look:v1','classic'));
  await page.goto(fixture.url);await page.waitForFunction(()=>window.fixtureReady||window.fixtureError);assert.equal(await page.evaluate(()=>window.fixtureError||null),null);
  await page.addScriptTag({url:fixture.url+'four-provider-tools.js'});await page.addScriptTag({url:fixture.url+'client-guests.js'});
  await page.evaluate(async()=>{
   const form=document.querySelector('#newBookingForm');
   window.guestScope={organizationId:'org',userId:'owner',generation:1};
   window.guestController=MinutaFourProviderTools.create({db:{async rpc(){return{data:{organization_id:'org',guests:[]}};}},$:s=>document.querySelector(s),getScope:()=>guestScope,normalizePhone:v=>v.replace(/\D/g,''),getClients:()=>[{phone:'79000000001'}],loadScript:async()=>{},saveDraft(){},requireWrites:()=>true});
   form.querySelector('#newBookingPhone').value='79000000001';await guestController.booking(form,null);
  });
  const guest=page.locator('.client-guests');await guest.locator('summary').click();await guest.getByLabel('Гость придёт вместо контактного клиента').check();await guest.getByLabel('Имя гостя',{exact:true}).fill('Первый гость');
  const selected=await page.evaluate(()=>guestController.selection('79000000001'));assert.equal(selected.name,'Первый гость');
  await page.evaluate(async()=>{
   window.savedGuest=guestController.snapshot();
   const form=document.querySelector('#newBookingForm');
   form.dataset.bookingLook='soft';
   form.dataset.guestExpected='true';
   await guestController.booking(form,savedGuest);
  });
  assert.equal(await guest.isVisible(),true,'A guest draft must stay visible after switching to the new form');
  assert.equal((await page.evaluate(()=>guestController.selection('79000000001'))).id,selected.id,'Reload must preserve exact guest request identity');
  await noOverflow(page,width);await guest.screenshot({path:`${out}/guest-${width}.png`});
  await page.evaluate(()=>{guestScope={...guestScope,generation:2};guestController.reset();});assert.equal(await page.evaluate(()=>{try{guestController.selection('79000000001');return true}catch{return false}}),false);await page.close();
 }
 console.log('Four UI scenarios on 390/760/1440 PASS; synthetic RPCs only, no production data, payments or external application.');
}finally{await browser.close();if(server)await new Promise(r=>server.close(r));}
