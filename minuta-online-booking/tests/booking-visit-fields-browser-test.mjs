// Real booking sheet and visit editor. Only the local fixture and in-memory answers.
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {startFixture} from './booking-detail-card-fixture.mjs';
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const out=process.env.DETAIL_SHOTS;
if(out)mkdirSync(out,{recursive:true});
const browser=await chromium.launch();
const {server,url}=await startFixture();
try {
  const page=await browser.newPage({viewport:{width:390,height:860}});
  const errors=[];
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
  await page.goto(url);
  // Use the provider's real falsy-value escaping in the visit editor.
  const provider=readFileSync(new URL('../provider.js',import.meta.url),'utf8');
  const helper=provider.match(/^function escapeHtml\(value\) \{[\s\S]*?^\}/m);
  assert.ok(helper);
  await page.addScriptTag({content:'window.visitEscape='+helper[0]});
  await page.addScriptTag({url:url+'/client-fields.js'});
  await page.evaluate(async()=>{
    document.body.dataset.providerTheme='sage';
    const org={id:'demo',current_role:'owner'};
    const definitions=[{id:'a',label:'Интенсивность',field_type:'number'},
      {id:'b',label:'Повторная процедура',field_type:'boolean'},
      {id:'c',label:'Пожелания',field_type:'text'}];
    const api={
      async rpc(name,p){
        if(name==='get_minuta_client_field_workspace')return {data:{current_role:org.current_role,definitions:[],values:[]}};
        if(name==='list_minuta_provider_conversations_v162')return {data:{items:[]}};
        if(name==='visit_material_state')return {data:{organization:org.id,booking:fixtureBooking.id,items:[],history:[]}};
        if(p.p_organization!==org.id||p.p_booking!==fixtureBooking.id){bad.push(name);return {error:{}};}
        const data={organization_id:org.id,booking_id:p.p_booking,current_role:org.current_role,revision:0};
        if(name==='save_minuta_visit_fields'){
          saves.push(p.p_data);
          return mode==='reject'?{error:{}}:{data:{...data,revision:p.p_revision+1,request_id:p.p_request}};
        }
        if(name!=='get_minuta_visit_fields'){bad.push(name);return {error:{}};}
        reads++;
        const scenario=mode;
        if(scenario==='delay')await new Promise(resolve=>window.releaseRead=resolve);
        if(scenario==='denied')return {error:{}};
        if(scenario==='foreign')data.organization_id='other';
        return {data:{...data,definitions:scenario==='empty'?[]:definitions,
          values:scenario==='blank'?{}:{a:0,b:false,c:'   ',unused:1}}};
      },
      from:()=>{const q=new Proxy({data:[]},{get:(o,k)=>k==='then'?undefined:k in o?o[k]:()=>q});return q;}
    };
    Object.assign(window,{org,reads:0,saves:[],bad:[],db:api,mode:'filled',writesAllowed:true,bookingsSnapshotFromCache:false,
      organizationController:{getActiveOrganization:()=>org},batchBookingsController:null,
      sessionGeneration:1,organizationFeatureContextRevision:1,sessionIsCurrent:()=>true,
      clientFieldsController:createMinutaClientFieldsUIController({db:api,escapeHtml:window.visitEscape})});
    await clientFieldsController.setOrganization(org);
    window.showVisit=(modeName='filled')=>{
      window.mode=modeName;
      document.querySelector('.booking-sheet-panel').scrollTop=0;
      renderFixture({item:{organization_id:org.id,booking_code:'MIN-12345678'}});
    };
    showVisit();
  });
  const sheet=page.locator('.booking-sheet-panel'), row=page.locator('.visit-fields-panel');
  const summary=row.locator('summary');
  const bottom=()=>sheet.evaluate(el=>el.scrollTop=el.scrollHeight);
  const shot=async name=>{if(out)await sheet.screenshot({path:out+'/'+name+'.png'});};
  const show=async mode=>{await page.evaluate(m=>showVisit(m),mode);await bottom();};
  const label=async s=>row.getByText(s,{exact:true}).waitFor();
  const widths=[390,760,1440,320];
  await summary.waitFor();
  assert.equal(await page.evaluate(()=>reads),0);
  await bottom();
  if(process.env.FIELDS_BEFORE){
    assert.equal(await summary.innerText(),'Поля визита');
    for(const width of widths){
      await page.setViewportSize({width,height:860});await bottom();await shot('before-'+width);
    }
    console.log('Baseline: bare header, no summary');
  } else {
    await label('Заполнено 2 из 3');
    assert.equal(await row.locator('summary strong').innerText(),'Дополнительные сведения');
    assert.equal(await summary.locator('svg').count(),2);
    for(const width of widths){
      await page.setViewportSize({width,height:860});await bottom();await shot('after-'+width);
      const metrics=await page.evaluate(()=>['.visit-materials-panel','.visit-fields-panel'].map(sel=>{
        const el=document.querySelector(sel+' summary'),box=el.getBoundingClientRect();
        return [el.querySelector('strong').getBoundingClientRect().left,box.right,el.scrollWidth<=el.clientWidth+1];
      }));
      assert.deepEqual(metrics[1],metrics[0]);assert.ok(metrics[1][2]);
    }
    assert.equal(await page.evaluate(()=>reads),1);
    await page.setViewportSize({width:390,height:860});
    await summary.click();
    const input=row.locator('[data-visit-field-value="c"]');
    assert.equal(await row.locator('[data-visit-field-value="a"]').inputValue(),'0');
    await input.fill('Тест');
    await label('Заполнено 2 из 3');
    await page.evaluate(()=>window.mode='reject');
    await row.locator('button').click();
    await row.getByText(/Сохранение не подтверждено/).waitFor();
    await label('Заполнено 2 из 3');
    await page.evaluate(()=>window.mode='filled');
    await row.locator('button').click();
    await label('Заполнено 3 из 3');await bottom();await shot('saved');
    await summary.click();
    await show('empty');await row.waitFor({state:'hidden'});await bottom();await shot('empty');
    assert.ok(await page.locator('.booking-delete-zone').isVisible());
    await show('blank');await label('Заполнено 0 из 3');
    await show('foreign');await label('Открыть сведения');
    await show('denied');await label('Открыть сведения');
    await summary.click();await row.getByText(/Поля недоступны/).waitFor();
    await summary.click();await page.evaluate(()=>window.mode='filled');
    await summary.click();await label('Заполнено 2 из 3');
    await show('delay');await page.waitForFunction(()=>!!window.releaseRead);
    await show('blank');await label('Заполнено 0 из 3');
    await page.evaluate(async()=>{releaseRead();await new Promise(requestAnimationFrame)});await label('Заполнено 0 из 3');
    const count=await page.evaluate(()=>{window.writesAllowed=false;return reads;});
    await show('filled');await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    assert.equal(await page.evaluate(()=>reads),count);
    await page.evaluate(()=>{window.writesAllowed=true;PrimeTimeBookingDetailCard.refreshSync(document.querySelector('#bookingSheet'),fixtureOutcome);});
    await label('Заполнено 2 из 3');
    assert.equal(await page.evaluate(()=>reads),count+1);
    assert.deepEqual(await page.evaluate(()=>saves),Array(2).fill({a:0,b:false,c:'Тест'}));
    assert.deepEqual(await page.evaluate(()=>bad),[]);
    console.log('Visit fields: filled, empty, zero/false, failed/successful save, scope, retry, stale and ready PASS');
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  server.closeAllConnections();server.close();
}
