import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {startFixture} from './client-profile-card-fixture.mjs';
const {server,url:pro}=await startFixture();
const proBrowser=await chromium.launch();
try{
 const p=await proBrowser.newPage({serviceWorkers:'block',locale:'ru-RU',viewport:{width:390,height:844}});
 p.setDefaultTimeout(8500);
 await p.route('**/*',r=>r.request().method()==='GET'&&r.request().url().startsWith(pro)?r.continue():r.abort());
 await p.goto(pro+'support.html',{waitUntil:'domcontentloaded'});
 await p.getByText('Войти в кабинет',{exact:true}).waitFor();
 await p.evaluate(async()=>{
  const threads=['aaaaaaaa-aaaa-4aaa-baaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'];
  const img=document.createElement('canvas');img.width=240;img.height=140;
  const ctx=img.getContext('2d');ctx.fillStyle='#f1f4f6';ctx.fillRect(0,0,240,140);ctx.fillStyle='#233445';ctx.font='16px sans-serif';ctx.fillText('Тестовое вложение',23,69);
  const db={rpc:async(name,arg)=>{
   if(name==='get_minuta_support_capability_v1')return {data:{enabled:true,support_enabled:true}};
   if(name==='list_minuta_support_conversations_v1')return {data:{items:threads.map((conversation_id,i)=>({conversation_id,kind:'support',title:'Обращение '+(i+1),support_state:'waiting_for_human',updated_at:new Date(Date.now()-i*60000).toISOString()}))}};
   if(name==='support_image_read_v236')return {data:arg.p_thread===threads[0]?img.toDataURL('image/jpeg').split(',')[1]:null};
   return {data:{items:[]}};
  }};
  await window.EldionSupportConsole.mount({db,userId:'99999999-1111-4111-b111-111111111111'});
 });
 const thread=p.locator('[data-message-conversation^="aaaa"]');
 await thread.click();
 await p.getByText('Скриншот клиента',{exact:true}).waitFor();
 await p.setViewportSize({width:319,height:800});
 console.log('THREAD319:'+(await p.screenshot({type:'jpeg',quality:70})).toString('base64'));
 await p.getByText('Скриншот клиента',{exact:true}).click();
 const picture=p.locator('[data-private-photo] img');await picture.waitFor();await picture.evaluate(el=>el.decode());
 for(const width of [319,360,390,1280]){
  await p.setViewportSize({width,height:820});
  if(width===319||width===390)console.log('SUPPORT'+width+':'+(await p.screenshot({type:'jpeg',quality:74})).toString('base64'));
  console.log('Attachment bounds',width,await picture.boundingBox());
  assert.ok(await picture.evaluate(el=>el.naturalWidth===240&&el.getBoundingClientRect().right<=innerWidth+1&&el.getBoundingClientRect().bottom<=innerHeight+1&&el.getBoundingClientRect().left>=0),'support image exceeds '+width);
 }
 await p.getByRole('button',{name:'Увеличить',exact:true}).click();
 assert.ok(await picture.evaluate(el=>el.parentElement.scrollWidth>el.parentElement.clientWidth));
 await p.getByRole('button',{name:'Уместить',exact:true}).click();
 await p.getByRole('button',{name:'Закрыть',exact:true}).click();
 await p.locator('[data-message-conversation^="bbbb"]').click();
 await p.locator('[data-private-photo]').waitFor({state:'detached'});
 console.log('PASS support screen attachment on four widths and conversation switch');
 await p.route('**/provider.js?*',r=>r.abort());
 await p.goto(pro+'provider.html',{waitUntil:'domcontentloaded'});
 await p.waitForFunction(()=>!!window.PrimeTimeClientProfileCard);
 await p.evaluate(()=>{
  const profile=document.querySelector('.client-profile');
  // This isolated profile has no provider session or bootstrap script.
  document.documentElement.classList.remove('provider-booting','requires-top-level');
  const main=document.createElement('main');main.append(profile);
  document.body.replaceChildren(main);document.body.className='provider-body client-profile-detail-open';
  document.body.dataset.providerLayout='standard';document.body.dataset.providerTheme='pink-porcelain';
  document.querySelector('#clientRecords').hidden=false;
  document.querySelector('#clientRecords').innerHTML='<div data-cr-view="history"></div>';
  document.querySelector('#clientProfileContent').hidden=false;
  document.querySelector('#clientProfileEmpty').hidden=true;
  profile.hidden=false;
  const row={id:'done',booking_date:'2026-08-19',booking_time:'15:00:00',status:'confirmed',services:{name:'Массаж спины',duration_minutes:60,price_rub:3000},outcome:{visit_status:'completed',amount_rub:3000}};
  window.testOptions={client:{phone:'79000000000',bookings:[row]},visits:1,scope:'actor:office',outcome:item=>item.outcome,status:item=>'Подтверждена',value:item=>item.services.price_rub,money:value=>value+' ₽',serviceName:value=>value};
  window.currentUser={id:'actor'};window.activeClientOrganizationId='office';
  window.db={rpc:async(m,args)=>m==='history_materials_v236'&&args.p_ids.join()==='done'?{data:{done:[{name:'Масло',quantity:4.5,unit:'мл'},{name:'Крем',quantity:2,unit:'г'},{name:'Салфетки',quantity:1,unit:'шт'}]}}:{}};
  window.PrimeTimeLoyaltyFrames.render({...window.testOptions,complete:true});
  window.PrimeTimeClientProfileCard.render(window.testOptions);
 });
 const used=p.locator('.profile-visit-used');
 await used.locator('summary').click();
 assert.match(await used.innerText(),/Масло · 4,5 мл/);
 assert.match(await used.innerText(),/Салфетки/);
 console.log('PASS profile history and expanded materials with synthetic visit');
}finally{await proBrowser.close();server.close()}
