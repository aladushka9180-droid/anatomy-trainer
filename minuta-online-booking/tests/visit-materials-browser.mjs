import {createRequire} from 'node:module';
import {readFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const output=process.argv[2];
if(output)mkdirSync(output,{recursive:true});
const browser=await chromium.launch();
try{
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const file=route.request().url().split('/').pop();
    if(route.request().url()==='https://materials.invalid/')return route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/visit-materials.css"><style>body{font:16px system-ui;color:#1b2032;margin:16px}main{max-width:500px;margin:auto}</style><main id="bookingSheetContent"></main>`});
    if(!['visit-materials.mjs','visit-materials.css'].includes(file))return route.abort();
    return route.fulfill({contentType:file.endsWith('css')?'text/css':'text/javascript',body:readFileSync(new URL('../'+file,import.meta.url))});
  });
  await page.goto('https://materials.invalid/');
  await page.evaluate(async()=>{
    const {mountVisitMaterials}=await import('/visit-materials.mjs');
    window.openMaterials=async()=>{
      window.view?.destroy();
      const organization={id:'org',current_role:'owner',members:[{user_id:'u',display_name:'Ольга'}]};
      const data={organization:'org',booking:'b',editable:true,auto:true,version:'0',items:[
        {id:'a',name:'Шампунь',norm:4,actual:4,unit:'ml'},{id:'b',name:'Краситель',norm:2,actual:2,unit:'g'}
      ],history:[{item:'a',delta:-4,actor:'u',time:'2026-12-16T12:00Z',reason:'Завершение визита'}]};
      window.calls=[];
      const db={rpc:async(name,p)=>{
        window.calls.push([name,p]);
        if(p.p_target){
          if(p.p_target.b>5)return {error:{message:'insufficient_inventory_stock_for_completed_visit'}};
          data.items[0].actual=p.p_target.a;
          data.history.unshift({item:'a',delta:4-p.p_target.a,actor:'u',time:'2026-12-16T12:30Z',reason:p.p_reason});
        }
        return {data};
      }};
      window.view=mountVisitMaterials(document.querySelector('main'),{db,organization,bookingId:'b',isCurrent:()=>true});
      await window.view.ready;
    };
  });
  for(const width of [320,390,760,1440]){
    await page.setViewportSize({width,height:844});
    await page.evaluate(()=>window.openMaterials());
    const save=page.getByRole('button',{name:'Сохранить расход'});
    await page.getByLabel(/Шампунь/).fill('-1');
    await save.click();
    assert.equal(await page.evaluate(()=>window.calls.length),1);
    await page.getByLabel(/Шампунь/).fill('2,5');
    await page.getByLabel(/Краситель/).fill('9');
    await page.getByLabel('Причина исправления').fill('Уточнение расхода');
    await save.click();
    assert.match(await page.getByRole('status').innerText(),/Недостаточно/);
    await save.click();
    assert.ok(await page.evaluate(()=>window.calls[1][1].p_request===window.calls[2][1].p_request));
    await page.getByLabel(/Краситель/).fill('2');
    await save.click();
    await page.locator('summary').click();
    assert.match(await page.locator('details').innerText(),/\+1.5 мл/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(output)await page.screenshot({path:output+'/materials-'+width+'.png',fullPage:true});
  }
  assert.deepEqual(errors,[]);
  console.log('PASS 320/390/760/1440 input, shortage, replay, history and overflow');
}finally{await browser.close()}
