// Ended visit, native booking sheet, synthetic read-only summaries. No live account.
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {startFixture} from './booking-detail-card-fixture.mjs';

const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const source=readFileSync(new URL('../provider.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const declarations=['outcomeVisitLabel','paymentMethodLabel','quickVisitOutcomeMarkup','bookingStatus','bookingStatusClass'].map(name=>{
  const start=source.indexOf('function '+name+'(');
  assert.notEqual(start,-1);
  return source.slice(start,source.indexOf('\n}',start)+2);
}).join('\n');
const out=process.env.DETAIL_SHOTS;
if(out)mkdirSync(out,{recursive:true});
const {server,url}=await startFixture();
const browser=await chromium.launch();
const errors=[],layoutErrors=[];
try {
  const page=await browser.newPage();
  page.setDefaultTimeout(5500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async r=>{
    if(new URL(r.request().url()).origin!==url)return r.abort();
    if(new URL(r.request().url()).pathname.endsWith('.mjs'))return r.fulfill({response:await r.fetch(),contentType:'text/javascript'});
    return r.continue();
  });
  await page.goto(url);
  page.on('console',msg=>{ if(msg.type()==='error' && !msg.text().includes('Failed to load resource'))errors.push(msg.text()) });
  await page.addScriptTag({content:declarations});
  await page.addScriptTag({url:new URL('/batch-bookings.js',url).href});
  await page.evaluate(()=>{
    document.body.dataset.providerTheme='sage';
    const dashboard=document.createElement('div');
    dashboard.id='dashboard';dashboard.innerHTML='<div class="bpp-personal"></div>';document.body.append(dashboard);
    const org={id:'demo',current_role:'owner'};
    const id=fixtureBooking.id;
    const event={id:1,organization_id:org.id,booking_id:id,occurred_at:'2026-12-27T14:42:00Z',event_type:'booking_updated'};
    const items=[1,2,3].map(id=>({id,actual:1,norm:1,name:'Масло '+id,unit:'ml'}));
    const history=items.map(({id})=>({id:String(id),item:id,delta:-1,time:event.occurred_at}));
    history.push({id:'4',item:2,delta:0.5,time:event.occurred_at});
    items[1].actual=0.5;
    const calls=[],bad=[];
    const api={
      from(table){
        calls.push(table);
        const data=table==='booking_events'?[event]:table==='staff_schedule_audit_log'?[]:
          table==='inventory_movement_cost_snapshots'?history.map((m,i)=>({organization_id:org.id,movement_id:m.id,
            total_cost_kopecks:[10000,20000,20000,5000][i],cost_complete:mode!=='partial'})):null;
        if(!data)bad.push(table);
        return new Proxy({error:null,data:mode==='empty'?[]:data},{get:(target,key,proxy)=>key==='then'?undefined:key in target?target[key]:()=>proxy});
      },
      async rpc(name,args){
        calls.push(name);
        if(name==='get_minuta_batch_booking_workspace')return {data:{organization_id:org.id,current_role:org.current_role}};
        if(mode==='denied')return {error:{message:'unavailable'}};
        const empty=mode==='empty';
        if(name==='list_minuta_provider_conversations_v162'){
          if(args.p_organization!==org.id||args.p_query!=='MIN-12345678')bad.push(name);
          return {data:{items:empty?[]:[{kind:'client',booking_id:'other',unread_count:99},{kind:'client',booking_id:id,unread_count:2}]}};
        }
        if(name==='visit_material_state'){
          if(args.p_booking!==id)bad.push(name);
          return {data:{organization:org.id,booking:id,auto:true,items:empty?[]:items,history:empty?[]:history}};
        }
        if(name==='get_minuta_visit_links'){
          if(args.p_booking!==id||args.p_organization!==org.id)bad.push(name);
          if(mode==='late')await new Promise(resolve=>window.releaseLinks=resolve);
          return {data:{organization_id:org.id,booking_id:id,group_id:empty?null:'group',visits:[{id},{id:'other'}]}};
        }
        bad.push(name);throw Error('Unexpected request');
      }
    };
    Object.assign(window,{calls,bad,mode:'filled',db:api,org,writesAllowed:true,bookingsSnapshotFromCache:false,
      sessionGeneration:1,organizationFeatureContextRevision:1,sessionIsCurrent:()=>true,
      businessTodayIso:()=> '2026-12-27',parseLocalIsoDate:v=>new Date(v),localIsoDate:v=>v.toISOString().slice(0,10),
      bookingIsCompleted:()=>true,bookingSessionEnd:()=>new Date(0),payment:'transfer',
      completedOutcomeDraft:()=>({payment_method:payment,amount_rub:payment==='unpaid'?0:3000}),
      organizationController:{getActiveOrganization:()=>org},clientFieldsController:null});
    const nodes=new Map();
    window.batchBookingsController=MinutaBatchBookings.createController({db:api,$:selector=>{
      if(!['#batchBookingRecentList','#batchBookingLocation','#batchBookingService','#batchBookingClientName','#batchBookingComment','#batchBookingResult','#batchBookingError','#createBatchBookings'].includes(selector))return $(selector);
      if(!nodes.has(selector))nodes.set(selector,document.createElement('div'));
      return nodes.get(selector);
    },getCurrentUser:()=>currentUser,getSessionGeneration:()=>1,sessionIsCurrent:()=>true,requireWrites:()=>false});
    batchBookingsController.setOrganization(org);
    document.addEventListener('click',e=>{
      if(e.target.closest('[data-open-message-booking]'))fixtureEffects.push('chat');
      if(e.target.closest('[data-quick-complete-booking]'))fixtureEffects.push('quick');
    });
    renderFixture({item:{organization_id:org.id,booking_code:'MIN-12345678',booking_date:'2026-12-27',booking_time:'19:00',
      client_name:'Ольга',duration_minutes:60,total_price_rub:3000,services:{name:'Массаж спины + ШВЗ — углублённый',price_rub:3000,duration_minutes:60}},
      outcome:{visit_status:'scheduled',payment_method:'unpaid',amount_rub:0,_sync_pending:false,completion_source:null}});
  });
  const panel=page.locator('.booking-sheet-panel');
  const end=async()=>panel.evaluate(el=>el.scrollTop=el.scrollHeight);
  const shot=async label=>{if(out)await panel.screenshot({path:out+'/'+label+'.png'})};
  const text=async s=>page.locator(s).innerText();
  const wait=async s=>page.getByText(s,{exact:true}).first().waitFor().catch(async e=>{throw Error(e.message+' '+errors.join('; ')+' '+(await panel.innerText()).slice(-450))});
  assert.deepEqual(errors,[]);
  await wait('Визит не отмечен');
  assert.match(await text('#quickOutcomeDetail'),/3\s?000 ₽ · Перевод/);
  assert.equal(await text('[data-quick-complete-booking]'),'Подтвердить визит и оплату');
  for(const [width,theme,look] of [[390,'sage',''],[760,'sage',''],[1440,'sage',''],[320,'sage','soft'],[390,'midnight','soft'],[1440,'sage','soft'],[390,'pink-porcelain','']]){
    await page.setViewportSize({width,height:880});
    await page.evaluate(([t,l])=>{document.body.dataset.providerTheme=t;document.querySelector('#dashboard').dataset.scheduleLook=l},[theme,look]);
    await panel.evaluate(el=>el.scrollTop=0);
    const key=theme+'-'+width+(look?'-bpp':'');
    await shot(key);
    await page.locator('#quickOutcomeDetail').evaluate(el=>el.scrollIntoView({block:'center'}));
    await shot(key+'-middle');
    await end();
    await wait('3 материала · 450 ₽');
    await wait('2 непрочитанных сообщения');
    await wait('2 записи · Общий расчёт');
    assert.match(await text('.visit-history-panel summary'),/18:42/);
    await shot(key+'-end');
    const info=await panel.evaluate(el=>{
      const nodes=selector=>Array.from(el.querySelectorAll(selector));
      const rows=nodes('.detail-card-row>summary,.detail-card-chat');
      const style=s=>getComputedStyle(el.querySelector(s));
      return {
        aligned:new Set(rows.map(n=>Math.round(n.querySelector('.detail-card-row-copy').getBoundingClientRect().left))).size,
        arrows:rows.filter(n=>n.lastElementChild.tagName==='svg').length,
        overflow:el.scrollWidth-el.clientWidth,
        unread:style('.detail-card-chat .detail-card-row-value').color!==style('.visit-materials-panel .detail-card-row-value').color,
        clipped:nodes('.booking-repeat-actions>:is(a,button),.detail-card-chat,.detail-card-row>summary').filter(n=>n.scrollWidth>n.clientWidth+1||n.offsetHeight<44).map(n=>n.innerText),
        font:style('#quickOutcomeDetail').fontSize,weight:style('#quickOutcomeDetail').fontWeight,
        repeat:style('[data-repeat-booking]').backgroundColor,confirm:style('[data-quick-complete-booking]').backgroundColor
      };
    });
    if(!(info.overflow<=1&&info.aligned===1&&info.arrows===9&&info.unread&&!info.clipped.length&&info.font==='18px'&&Number(info.weight)>=600&&info.repeat!==info.confirm))layoutErrors.push({key,info});
  }
  await page.evaluate(()=>document.body.dataset.providerTheme='sage');
  for(const [s,child] of [['.visit-materials-panel','.visit-materials'],['.visit-history-panel','.action-history'],['.visit-links-panel','.visit-link-item'],['.booking-outcome-disclosure','#bookingOutcomeForm']]){
    await page.locator(s+'>summary').click();await page.locator(s+' '+child).first().waitFor();await page.locator(s+'>summary').click();
  }
  for(const s of ['[data-message-client]','[data-open-message-booking]','[data-quick-complete-booking]'])await page.locator(s).click();
  assert.ok(await page.evaluate(()=>['messageClient','chat','quick'].every(key=>fixtureEffects.includes(key))));
  // A user can scroll to the summaries while the initial sync is still read-only.
  const tick=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))));
  const sync=()=>page.evaluate(()=>PrimeTimeBookingDetailCard.refreshSync($('#bookingSheet'),fixtureOutcome));
  const reads=()=>page.evaluate(()=>calls.slice());
  await page.evaluate(()=>{writesAllowed=false;calls.length=0;renderFixture()});
  await end();await tick();await sync();await tick();
  assert.deepEqual(await reads(),[],'read-only intersection');
  await page.evaluate(()=>{writesAllowed=true;bookingsSnapshotFromCache=true});
  await sync();await tick();assert.deepEqual(await reads(),[],'cached snapshot');
  await page.evaluate(()=>{bookingsSnapshotFromCache=false;$('#bookingSheet').hidden=true});
  await sync();await tick();assert.deepEqual(await reads(),[],'hidden sheet');
  await page.evaluate(()=>{writesAllowed=false;$('#bookingSheet').hidden=false;$('.booking-sheet-panel').scrollTop=0});
  await tick();await page.evaluate(()=>{writesAllowed=true});await sync();await tick();
  assert.deepEqual(await reads(),[],'offscreen rows stay lazy');
  await page.evaluate(()=>{writesAllowed=false});await end();await tick();
  await page.context().setOffline(true);
  await page.evaluate(()=>{writesAllowed=true});await sync();await tick();
  assert.deepEqual(await reads(),[],'offline');
  await page.context().setOffline(false);
  await page.evaluate(()=>{
    PrimeTimeBookingDetailCard.refreshSync($('#bookingSheet'),fixtureOutcome);
    writesAllowed=false;
  });
  await tick();assert.deepEqual(await reads(),[],'recheck ready in observer callback');
  await page.evaluate(()=>{writesAllowed=true});await sync();await sync();
  await wait('3 материала · 450 ₽');await wait('2 непрочитанных сообщения');await wait('2 записи · Общий расчёт');
  await tick();const once=await reads();
  assert.equal(once.length,6);assert.equal(new Set(once).size,6);
  await sync();await tick();assert.deepEqual(await reads(),once,'no repeat after success');
  await shot('resumed');
  await page.evaluate(()=>{writesAllowed=false;calls.length=0;renderFixture()});await end();await tick();
  await page.evaluate(()=>{resetHistoryViews();writesAllowed=true});await sync();await tick();
  assert.deepEqual(await reads(),[],'no wake after reset');
  console.log('PASS delayed sync: false/cache/hidden/offscreen/offline, callback guard, resume once, reset');
  await page.evaluate(()=>{mode='empty';payment='unpaid';renderFixture()});
  assert.equal(await text('[data-quick-complete-booking]'),'Подтвердить визит');
  assert.equal(await text('#quickOutcomeDetail'),'Не оплачено');
  await end();
  for(const label of ['Не добавлены','Начать переписку','Изменений пока нет','Объединить для общего расчёта'])await wait(label);
  await shot('empty');
  await page.evaluate(()=>{mode='partial';renderFixture()});await end();await wait('3 материала');
  await page.evaluate(()=>{mode='late';renderFixture()});await end();await page.waitForFunction(()=>window.releaseLinks);
  await page.evaluate(()=>{mode='denied';renderFixture();releaseLinks()});await end();
  await wait('Проверить связи');
  assert.doesNotMatch(await text('.visit-links-panel summary'),/Общий расчёт/);
  await page.evaluate(()=>{mode='filled';org.current_role='specialist';batchBookingsController.setOrganization(org);calls.length=0;renderFixture()});
  await end();await wait('2 непрочитанных сообщения');
  assert.equal(await page.locator('.visit-links-panel,.visit-materials-panel').count(),0);
  assert.ok(await page.evaluate(()=>!calls.some(r=>/inventory|visit_links|material|audit_log/.test(r))));
  await page.evaluate(()=>resetHistoryViews());
  assert.doesNotMatch(await text('.detail-card-chat'),/непрочитан/);
  assert.deepEqual(await page.evaluate(()=>bad),[]);
  assert.deepEqual(layoutErrors,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS detail card: 320/390/760/1440, actions, real disclosures, read-only states, returns, delayed responses, role reset');
}finally{await browser.close();server.closeAllConnections();server.close()}
