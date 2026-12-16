import {createRequire} from 'node:module';
import {readFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const output=process.argv[2];
if(output)mkdirSync(output,{recursive:true});
const browser=await chromium.launch();
try {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const file=new URL(route.request().url()).pathname.split('/').pop();
    if(route.request().url()==='https://history.invalid/')return route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/action-history.css"><style>body{font:16px system-ui;color:#1b2032;margin:16px}main{max-width:900px;margin:auto}</style><main></main>`});
    if(!['action-history.mjs','action-history-ui.mjs','action-history.css'].includes(file))return route.abort();
    return route.fulfill({contentType:file.endsWith('css')?'text/css':'text/javascript',body:readFileSync(new URL('../'+file,import.meta.url))});
  });
  await page.goto('https://history.invalid/');
  await page.evaluate(async()=>{
    const {mountHistory}=await import('/action-history-ui.mjs');
    const t='2026-12-15T21:15:00Z';
    const rows={
      booking_events:[{booking_id:'visit',event_type:'booking_rescheduled',actor_user_id:'u',occurred_at:t,booking_date:'2026-12-17',previous_booking_date:'2026-12-16',details:{old_time:'11:00',new_time:'12:00',old_duration_minutes:30,new_duration_minutes:45}}],
      financial_transactions:[{operation_type:'visit_service',source_id:'visit',created_by:'u'}],
      inventory_movements:[{inventory_item_id:'product',movement_type:'receipt',quantity_delta:5,quantity_after:5,actor_id:'u'}],
      inventory_items:[{name:'Шампунь'}]
    };
    const db={from(table){return {select(){return this},eq(){return this},gte(){return this},lt(){return this},in(){return this},order(){return this},range(offset){this.offset=offset;return this},abortSignal(){return {data:this.offset?[]:(rows[table]||[]).map(r=>({organization_id:'org',created_at:t,id:table==='inventory_items'?'product':1,...r}))}}}}};
    window.openHistory=async bookingId=>{
      window.view?.destroy();
      window.view=mountHistory(document.querySelector('main'),{db,organization:{id:'org',current_role:'owner',members:[{user_id:'u',display_name:'Рамиль'}],audit:[]},bookingId,timezone:'Europe/Samara',period:{start:'2026-12-16',end:'2026-12-16'},isCurrent:()=>true});
      await window.view.ready;
    };
  });
  for(const width of [320,390,760,1440]){
    await page.setViewportSize({width,height:844});
    for(const id of [null,'visit']){
      await page.evaluate(id=>window.openHistory(id),id);
      assert.equal(await page.locator('li').count(),id?1:3);
      assert.match(await page.locator('ol').innerText(),/30 мин → 45 мин/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if(output)await page.screenshot({path:output+'/'+(id?'visit':'search')+'-'+width+'.png',fullPage:true});
      if(!id){
        await page.getByLabel('Автор').fill('рам');
        await page.getByLabel('Объект, действие или ID').fill('шампунь');
        assert.equal(await page.locator('li').count(),1);
        await page.locator('summary').click();
        assert.match(await page.locator('li').innerText(),/product/);
      }
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS 320/390/760/1440 search, local day, visit and overflow');
}finally{await browser.close()}
