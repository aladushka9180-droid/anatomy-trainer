import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {startFixture} from './client-profile-card-fixture.mjs';
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const {server,url}=await startFixture();const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());await page.goto(url);await page.waitForFunction(()=>window.fixtureReady);
 for(const theme of ['pink-porcelain','sage','noir-rose','midnight']){
  await page.locator('body').evaluate((el,t)=>el.dataset.providerTheme=t,theme);
  for(const width of [390,760,1440]){
   await page.setViewportSize({width,height:950});
   const geometry=await page.evaluate(()=>{const r=s=>document.querySelector(s).getBoundingClientRect().toJSON();return {avatar:r('#clientAvatar'),frame:r('#clientProfileOrbit .loyalty-frame-decoration'),action:r('#clientQuickRepeat'),tabs:r('.client-profile-tabs'),name:r('#clientName'),overflow:document.documentElement.scrollWidth-innerWidth};});
   assert.ok(geometry.overflow<=1,`${theme}/${width}: overflow`);
   assert.ok(geometry.avatar.right<geometry.name.left,`${theme}/${width}: avatar beside name`);
   assert.ok(geometry.name.left-geometry.avatar.right<115,`${theme}/${width}: identity stays next to avatar`);
   assert.equal(geometry.frame.width,0,'No decorative frames on a client');
   assert.ok(geometry.avatar.width>=48&&geometry.avatar.width<=80,'Compact photo without a ring');
   assert.ok(geometry.action.top<550&&geometry.action.height>=44,`${theme}/${width}: primary action prominent`);
   assert.ok(geometry.action.width>=80&&geometry.action.right<=width,'Booking action fits the header');
   assert.equal(await page.locator('.profile-card-totals article').count(),4);
   assert.ok(geometry.tabs.top>geometry.action.bottom);
   assert.equal(await page.locator('#clientRecords [data-cr-view=history]').isVisible(),false);
   assert.equal(await page.locator('#clientProfileCall').getAttribute('href'),'tel:79000000000');
   const contactStyles=await page.evaluate(()=>['clientContactButton','clientProfileCall'].map(id=>{const s=getComputedStyle(document.getElementById(id));return [s.backgroundColor,s.color,s.borderWidth];}));
   assert.deepEqual(contactStyles[0],contactStyles[1],`${theme}/${width}: both contact actions follow theme equally`);
   const history=await page.locator('#clientProfileVisitHistory').innerText();
   assert.match(history,/Предстоящие записи/);assert.match(history,/Прошлые записи/);assert.match(history,/Долг 1\s000 ₽/);assert.match(history,/Импортировано/);assert.match(history,/Не пришёл/);
   if(process.env.MINUTA_SCREENSHOT_DIR){mkdirSync(process.env.MINUTA_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:`${process.env.MINUTA_SCREENSHOT_DIR}/profile-${theme}-${width}.png`,fullPage:true});}
  }
 }
 await page.setViewportSize({width:390,height:950});
 for(const total of [0,3,6,9,10,20,30,40,50,60,70,80,90,100]){
  await page.evaluate(total=>{PrimeTimeLoyaltyFrames.render({client:{phone:'fixture-frame',bookings:[],imported:{visit_count:total}},outcome:item=>item.outcome,complete:true});},total);
  assert.equal(await page.locator('#clientProfileOrbit .loyalty-frame-count').innerText(),String(total));
 }
 await page.evaluate(()=>renderProfile());
 const [photoChooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('.client-profile-photo-open').click()]);
 assert.equal(await photoChooser.element().getAttribute('id'),'clientAvatarInput','Mobile avatar opens the existing photo picker');
 assert.equal(await page.locator('dialog[open]').count(),0);
 await page.locator('[data-client-profile-jump=profile]').click();
 assert.ok(await page.locator('#clientProfilePanelProfile').isVisible());
 await page.locator('#clientLoyaltyLevel').click();assert.equal(await page.getByRole('dialog').isVisible(),true);await page.keyboard.press('Escape');
 for(const id of ['clientQuickRepeat','clientContactButton','clientBirthdayEdit','clientLoyaltyOpenSettings','clientCopyPhone'])await page.locator('#'+id).click();
 for(const focus of ['.profile-card-menu summary','#clientMoreButton']){
  await page.locator('.profile-card-menu summary').click();
  await page.locator(focus).focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.profile-card-menu').evaluate(menu=>menu.open),false);
  assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('.profile-card-menu summary')),true);
 }
 await page.locator('.profile-card-menu summary').click();await page.locator('#clientMoreButton').click();
 await page.locator('[data-client-profile-jump=history]').click();
 await page.locator('[data-open-booking=future]').click();
 assert.deepEqual(await page.evaluate(()=>fixtureClicks),['clientQuickRepeat','clientContactButton','clientBirthdayEdit','clientLoyaltyOpenSettings','clientCopyPhone','clientMoreButton','future']);
 for(const key of ['notes','files','history']){await page.locator(`[data-client-profile-jump=${key}]`).click();assert.equal(await page.locator(`[data-client-profile-panel=${key}]`).isVisible(),true);if(key!=='history')assert.equal(await page.locator(`[data-cr-view=${key}]`).isVisible(),true);}
 await page.evaluate(()=>PrimeTimeClientProfileCard.setNote('<i>Тест</i>'));
 assert.equal(await page.locator('.client-note-pin span').textContent(),'<i>Тест</i>');
 await page.locator('.client-note-pin').click();
 assert.ok(await page.locator('#clientNote').isVisible());
 await page.locator('[data-client-profile-jump=history]').click();
 await page.locator('[data-history-filter]').selectOption('imported');
 assert.equal(await page.locator('.profile-card-visit').count(),1);
 await page.locator('[data-history-filter]').selectOption('all');
 await page.evaluate(()=>{fixtureClient.bookings.push(...Array.from({length:20},(_,i)=>({...fixtureClient.bookings[1],id:'extra-'+i})));renderProfile();renderProfile();});
 assert.equal(await page.locator('.profile-card-toolbar').count(),1);assert.equal(await page.locator('.profile-card-avatar-slot').count(),1);
 assert.equal(await page.locator('.profile-card-visit').count(),9);await page.locator('[data-profile-history-more]').click();assert.equal(await page.locator('.profile-card-visit').count(),21);
 const groups=await page.evaluate(()=>{
   const row=fixtureClient.bookings.find(x=>x.id==='done');
   fixtureClient.phone='79000000001';
   fixtureClient.bookings=['2099','2020'].flatMap(year=>Array.from({length:21},(_,i)=>({
     ...row,id:year+'-'+i,booking_date:year+'-01-'+String(i+1).padStart(2,'0'),
     outcome:{visit_status:year==='2099'?'scheduled':'completed',amount_rub:0}
   })));
   renderProfile();
   const list=()=>Array.from(document.querySelectorAll('.profile-card-visit-open'));
   const more=()=>document.querySelector('[data-profile-history-more]');
   const first=list()[0],sizes=[list().length];more().click();sizes.push(list().length);
   const kept=first===list()[0];
   fixtureClient.bookings.find(item=>item.id==='2020-20').outcome.amount_rub=222;
   more().click();sizes.push(list().length);
   const ordered=list().map(button=>button.dataset.openBooking);
   const updated=list()[21].closest('article').textContent.includes('222');
   return {sizes,kept,updated,last:!more(),ordered};
 });
 assert.deepEqual(groups.sizes,[16,40,42]);assert.ok(groups.kept&&groups.updated&&groups.last);
 assert.deepEqual(groups.ordered,[...Array.from({length:21},(_,i)=>'2099-'+i),...Array.from({length:21},(_,i)=>'2020-'+(20-i))]);
 for(const width of [390,760,1440]){
   await page.setViewportSize({width,height:900});
   const tail=page.locator('.profile-card-visit-open').last();
   await tail.focus();
   await page.keyboard.press('Enter');
   assert.equal(await page.evaluate(()=>fixtureClicks.at(-1)),'2020-0');
   await page.locator('.profile-card-visit-open').first().click();
   assert.equal(await page.evaluate(()=>fixtureClicks.at(-1)),'2099-0');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 }
 // Exercise the profile and the real batch controller against an in-memory RPC only.
 await page.addScriptTag({url:url+'batch-bookings.js'});
 await page.evaluate(async()=>{
   const $=s=>document.querySelector(s);
   const parsed=new DOMParser().parseFromString(await(await fetch('provider.html')).text(),'text/html');
   document.body.append(document.importNode(parsed.querySelector('#batchBookingSettingsCard'),true));
   const data={current_role:'owner',enabled:true,locations:[{id:'l',name:'L'}],services:[{id:'s',name:'S'}]};
   const test=window.batchFixture={writes:0};
   const controller=test.controller=MinutaBatchBookings.createController({
     $,notify:()=>{},escapeHtml:String,requireWrites:()=>true,
     getCurrentUser:()=>({id:'actor'}),getSessionGeneration:()=>1,
     sessionIsCurrent:(id,n)=>id==='actor'&&n===1,onCreated:()=>false,
     db:{async rpc(name,args){
       if(name==='get_minuta_batch_booking_workspace'){
         if(test.pause)await new Promise(resolve=>test.release=resolve);
         return test.deny?{error:{code:'42501'}}:{data};
       }
       if(name!=='create_minuta_batch_bookings')throw new Error(name);
       test.writes++;
       return {data:{batch_id:'batch',created_count:args.p_items.length,
         created:args.p_items.map((row,i)=>({...row,position:i+1,booking_id:'id'+i}))}};
     }}
   });
   controller.bind();
   controller.setOrganization({id:'org',current_role:'owner'});
   controller.setClient({phone:'A',name:'Demo'});
 });
 await page.waitForFunction(()=>!document.querySelector('#batchBookingComposer').hidden);
 await page.click('#clientQuickRepeat');
 await page.click('[data-many-dates]');
 await page.evaluate(()=>{
   batchFixture.pause=true;
   document.querySelector('#batchBookingForm').dispatchEvent(new Event('submit',{cancelable:true}));
 });
 await page.waitForFunction(()=>batchFixture.release&&document.querySelector('#clientDateChoices').hidden);
 await page.evaluate(()=>{batchFixture.pause=false;batchFixture.release();});
 await page.waitForFunction(()=>!document.querySelector('#batchBookingError').hidden);
 assert.ok(await page.isVisible('#batchBookingResult'));
 assert.ok(await page.isVisible('#batchBookingError'));
 assert.match(await page.innerText('#batchBookingError'),/не создавая пакет повторно/);
 assert.equal(await page.evaluate(()=>batchFixture.writes),1);
 await page.click('[data-close-dates]');
 await page.evaluate(()=>batchFixture.controller.load());
 assert.ok(!await page.isVisible('#clientDateChoices'));
 await page.click('#clientQuickRepeat');
 await page.evaluate(()=>batchFixture.controller.setClient({phone:'A',name:'Demo',clientAccountId:'other'}));
 assert.ok(!await page.isVisible('#clientDateChoices'));
 await page.click('#clientQuickRepeat');
 await page.click('[data-many-dates]');
 await page.evaluate(()=>{batchFixture.deny=true;return batchFixture.controller.load();});
 assert.ok(!await page.isVisible('#clientDateChoices'));
 await page.evaluate(()=>{fixtureClient.phone='';renderProfile();});assert.equal(await page.locator('#clientProfileCall').getAttribute('aria-disabled'),'true');
 await page.evaluate(()=>{fixtureClient.bookings=[];fixtureClient.imported={};renderProfile();});assert.match(await page.locator('#clientProfileVisitHistory').innerText(),/после первой записи/);
 assert.deepEqual(errors,[]);console.log('Compact profile: 4 themes × 390/760/1440, photo clearance, actions, history grouping/debt/import, tabs, pagination, empty phone/history PASS (isolated fixture)');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
