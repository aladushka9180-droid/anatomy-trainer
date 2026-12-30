import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const providerSource=readFileSync(new URL('../provider.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const initStart=providerSource.indexOf('function initializeProviderUx() {');
const initialize=providerSource.slice(initStart,providerSource.indexOf('\n}',initStart)+2);
const filterSelector=providerSource.match(/root:\$\('(#[^']+)'\),\n\s+refresh:\(\) => \{ clientRenderLimit/)[1];
const browser=await chromium.launch({headless:true,channel:process.env.BROWSER_CHANNEL || 'chromium'});
try {
  for(const width of [390,1280]) {
    const page=await browser.newPage({viewport:{width,height:850},timezoneId:width===390?'UTC':'Europe/Samara'});
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<body class="provider-body" data-provider-theme="snow-leopard" data-provider-layout="linear"></body>');
    await page.evaluate(html=>{
      const doc=new DOMParser().parseFromString(html,'text/html');
      const section=doc.querySelector('#clientsLayout').parentElement;
      section.hidden=false;section.style.display='block';
      document.body.append(document.importNode(section,true));
      document.querySelectorAll('#clientImportPanel,#clientFieldsSettings').forEach(node=>node.hidden=true);
    },readFileSync(new URL('../provider.html',import.meta.url),'utf8'));
    await page.addScriptTag({content:`var $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],setInventorySection=()=>{};${initialize};initializeProviderUx();`});
    await page.evaluate(selector=>{window.filterRoot=document.querySelector(selector);},filterSelector);
    for (const file of [...readFileSync(new URL('../provider.html',import.meta.url),'utf8').matchAll(/<link rel="stylesheet" href="([^"?]+)(?:\?[^" ]*)?"/g)].map(m=>m[1])) await page.addStyleTag({content:readFileSync(new URL(`../${file}`,import.meta.url),'utf8')});
    await page.addStyleTag({content:readFileSync(new URL('../client-directory.css',import.meta.url),'utf8')});
    const zone = providerSource.slice(providerSource.indexOf('var visitOrganization;'),providerSource.indexOf('function scheduleNowMarkerMarkup'));
    const start = providerSource.slice(providerSource.indexOf('function bookingStart(item)'),providerSource.indexOf('function buildNotificationTasks'));
    await page.addScriptTag({content:zone+start});
    await page.addScriptTag({content:readFileSync(new URL('../client-directory.js',import.meta.url),'utf8')});
    await page.evaluate(()=>{
      const booking=(date,status='completed',extra={})=>({booking_date:date,booking_time:'10:00',visit_status:status,status:'confirmed',services:{name:'Массаж'},service_id:'massage',...extra});
      window.clients=[
        {phone:'1',name:'Анна',displayPhone:'1',bookings:[booking('2020-01-01'),booking('2020-01-02','no_show'),booking('2020-01-03','completed',{status:'cancelled'}),booking('2099-01-01','scheduled')]},
        {phone:'2',name:'Борис',displayPhone:'2',imported:{visit_count:5,last_visit_on:'2020-01-02'},bookings:[booking('2020-01-01','completed',{is_imported_history:true}),booking('2020-01-02')]},
        {phone:'3',name:'Вера',displayPhone:'3',bookings:[]}
      ];
      window.context='A'; window.search='';
      window.refresh=()=>{window.result=window.controller.apply(clients,search,context);};
      window.controller=MinutaClientDirectory.create({root:filterRoot,refresh,outcome:b=>b,getLabels:p=>({vip:p==='2'}),services:()=>[{id:'massage',name:'Массаж'},{id:'other',name:'Массаж'},{id:'added',name:'Массаж'}],nameKey:s=>s.toLowerCase(),today:()=> '2026-09-06'});
      refresh();
    });
    const toolsSummary=await page.$('#clientDirectoryTools>summary');
    const toolsField=await page.$('#clientFieldLabel');
    assert.ok(toolsSummary&&toolsField,'Escape cases use existing provider summary and field');
    const toolsFixture=await page.evaluate(()=>{
      const tools=document.querySelector('#clientDirectoryTools');
      return {open:tools.open,hidden:tools.hidden,panels:[...document.querySelectorAll('#clientImportPanel,#clientFieldsSettings')].map(panel=>({id:panel.id,hidden:panel.hidden,open:panel.open})),formHidden:document.querySelector('#clientFieldDefinitionForm').hidden,value:document.querySelector('#clientFieldLabel').value};
    });
    try {
      await page.evaluate(()=>document.querySelectorAll('#clientImportPanel,#clientFieldsSettings').forEach(panel=>panel.hidden=false));
      await toolsSummary.click();
      assert.equal(await toolsSummary.evaluate(summary=>summary.parentElement.open),true,'Trusted summary click opens client tools');
      await page.keyboard.press('Escape');
      assert.equal(await toolsSummary.evaluate(summary=>summary.parentElement.open),false,'Summary Escape closes client tools');
      assert.equal(await toolsSummary.evaluate(summary=>document.activeElement===summary),true,'Summary Escape restores the same summary focus');
      await toolsSummary.click();
      await page.locator('#clientFieldsSettings>summary').click();
      await page.$eval('#clientFieldDefinitionForm',form=>form.hidden=false);
      await toolsField.fill('SYNTHETIC ESCAPE VALUE');
      await page.keyboard.press('Escape');
      assert.equal(await toolsSummary.evaluate(summary=>summary.parentElement.open),false,'Child-field Escape closes client tools');
      assert.equal(await toolsSummary.evaluate(summary=>document.activeElement===summary),true,'Child-field Escape restores the same summary focus');
      assert.equal(await toolsField.inputValue(),'SYNTHETIC ESCAPE VALUE','Escape preserves the existing field value');
    } finally {
      await page.evaluate(async before=>{
        before.panels.forEach(saved=>{const panel=document.getElementById(saved.id);panel.hidden=saved.hidden;panel.open=saved.open;});
        document.querySelector('#clientFieldDefinitionForm').hidden=before.formHidden;
        document.querySelector('#clientFieldLabel').value=before.value;
        await Promise.resolve();
        const tools=document.querySelector('#clientDirectoryTools');tools.open=before.open;tools.hidden=before.hidden;
      },toolsFixture);
    }
    assert.equal(await page.locator('[data-client-filters]').isVisible(),true,'Filters must remain visible after real provider UX initialization');
    const toolbarGeometry=await page.evaluate(()=>{const search=document.querySelector('#clientSearch').getBoundingClientRect(),filters=document.querySelector('[data-client-filters]').getBoundingClientRect();return {aligned:Math.abs(search.top-filters.top)<=2,searchWidth:search.width,overflow:document.documentElement.scrollWidth>innerWidth+2,foundHidden:document.querySelector('[data-client-found]').hidden};});
    assert.equal(toolbarGeometry.aligned,true,'Search and filters must stay in one compact row');
    assert.ok(toolbarGeometry.searchWidth>=140,'Client search became too narrow');
    assert.equal(toolbarGeometry.overflow,false,'Client toolbar created horizontal overflow');
    assert.equal(toolbarGeometry.foundHidden,true,'Default result count must not occupy a separate row');
    assert.equal(await page.locator('#clientDirectoryTools').count(),1,'Import controls retain their unique ID');
    assert.equal(await page.locator('#clientDirectoryTools #clientImportPanel').count(),1,'Filters must not replace import settings');
    assert.deepEqual(await page.evaluate(()=>result.map(c=>[c.name,c.directoryVisitCount])),[['Борис',6],['Анна',1],['Вера',0]]);
    await page.click('[data-client-filters]');
    await page.selectOption('[data-client-sort]','next');
    assert.equal(await page.evaluate(()=>result[0].name),'Анна');
    await page.click('[data-client-close]');
    await page.click('[data-client-filters]');
    assert.ok((await page.locator('[data-client-close]').boundingBox()).width <= 48);
    assert.ok((await page.locator('[data-client-apply]').boundingBox()).width > (await page.locator('[data-client-reset]').boundingBox()).width);
    await page.click('.client-service-picker summary');
    await page.fill('[data-service-search]','несуществующая');
    assert.equal(await page.locator('[data-service-empty]').isVisible(),true);
    await page.fill('[data-service-search]','Массаж');
    await page.check('[name=services]'); await page.check('[value=vip]');
    await page.fill('[name=min]','5'); await page.fill('[name=absent]','60');
    await page.selectOption('[name=upcoming]','no');
    assert.match(await page.textContent('[data-client-apply]'),/Показать 1 клиента/);
    await page.click('[data-client-apply]');
    assert.deepEqual(await page.evaluate(()=>result.map(c=>c.name)),['Борис']);
    await page.click('[data-clear-client-filter=all]');
    assert.equal(await page.evaluate(()=>result.length),3);
    await page.click('[data-client-filters]');
    await page.fill('[name=from]','2020-01-03'); await page.fill('[name=to]','2020-01-01');
    assert.equal(await page.$eval('.client-directory-dialog form',f=>f.checkValidity()),false);
    await page.fill('[name=from]','2020-01-02'); await page.fill('[name=to]','2020-01-02');
    await page.click('[data-client-apply]');
    assert.deepEqual(await page.evaluate(()=>result.map(c=>c.name)),['Борис']);
    await page.evaluate(()=>{context='B';refresh();});
    assert.equal(await page.evaluate(()=>result.length),3);
    await page.click('[data-client-filters]');
    const box=await page.locator('.client-directory-dialog').boundingBox();
    assert.ok(box.x>=0 && box.x+box.width<=width+1,'Dialog must fit viewport');
    // Regression: long service lists must never shrink the final field rows.
    await page.click('.client-service-picker summary');
    await page.evaluate(()=>{
      const list=document.querySelector('.client-directory-options');
      for(let i=0;i<24;i++){const row=list.firstElementChild.cloneNode(true);row.querySelector('input').value=`extra-${i}`;list.append(row);}
    });
    await page.setViewportSize({width,height:600});
    await page.fill('[name=absent]','60');
    const absent=await page.locator('[name=absent]').evaluate(el=>el.closest('label').getBoundingClientRect().toJSON());
    const upcoming=await page.locator('[name=upcoming]').evaluate(el=>el.closest('label').getBoundingClientRect().toJSON());
    assert.ok(upcoming.y>=absent.bottom+10,'Absent label, input and hint must not overlap next field');
    await page.selectOption('[name=upcoming]','no');
    await page.locator('[name=upcoming]').focus();
    const footer=await page.locator('.client-directory-dialog footer').boundingBox();
    const input=await page.locator('[name=upcoming]').boundingBox();
    assert.ok(input.y+input.height<=footer.y+1,'Focused last field must remain above fixed footer');
    assert.ok(footer.y+footer.height<=600,`Actions must remain in viewport: ${JSON.stringify(footer)}`);
    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('.client-directory-dialog',d=>d.open),false);
    const boundary=await page.evaluate(()=>{
      const now=new Date('2026-03-12T08:00:00Z');
      const next=(time,extra={})=>MinutaClientDirectory.facts({bookings:[{
        booking_date:'2026-03-12',booking_time:time,visit_status:'scheduled',...extra
      }]},row=>row,[],s=>s,now).next;
      return [next('11:59'),next('11:59',{location_timezone:'Europe/Moscow'}),next('12:00'),next('12:01'),next('12:02',{status:'cancelled'}),
        next('12:02',{visit_status:'no_show'}),next('12:02',{is_imported_history:true})];
    });
    assert.deepEqual(boundary,['','2026-03-12T08:59:00.000Z','2026-03-12T08:00:00.000Z','2026-03-12T08:01:00.000Z','','','']);
    await page.click('[data-client-filters]');
    for (const value of ['-1','0.5']) {
      await page.fill('[name=min]',value);
      assert.equal(await page.textContent('[data-client-apply]'),'Проверьте диапазон');
    }
    await page.fill('[name=min]','1');
    assert.match(await page.textContent('[data-client-apply]'),/Показать 2 клиента/);
    await page.evaluate(()=>{
      clients[2].bookings=[{booking_date:'2020-01-03',visit_status:'completed',service_id:'other',services:{name:'Массаж'}}];
      refresh();
    });
    assert.equal(await page.inputValue('[name=min]'),'1');
    assert.match(await page.textContent('[data-client-apply]'),/Показать 3 клиента/);
    await page.click('[data-client-close]');
    await page.click('[data-client-filters]');
    await page.click('.client-service-picker summary');
    const options=page.locator('.client-directory-options label');
    const names=await options.allTextContents();
    assert.equal(names.length,2);
    assert.equal(new Set(names).size,2,'Services with the same name must be distinguishable');
    const selected=page.locator('[value="id:other"]');
    const label=()=>selected.evaluate(e=>e.parentNode.textContent);
    await page.fill('[name=min]','1');
    await page.fill('[data-service-search]','масс');
    await selected.check();
    await selected.focus();
    assert.match(await label(),/№2$/);
    await page.evaluate(()=>{
      clients[0].bookings.push({...clients[0].bookings[0],service_id:'added'});
      refresh();
    });
    assert.equal(await options.count(),3);
    assert.equal(await page.inputValue('[data-service-search]'),'масс');
    assert.equal(await page.inputValue('[name=min]'),'1');
    assert.ok(await selected.evaluate(e=>e.checked && e===document.activeElement));
    const updated=await label();
    assert.match(updated,/№3$/);
    await page.click('[data-client-apply]');
    assert.deepEqual(await page.evaluate(()=>result.map(c=>c.name)),['Вера']);
    assert.equal(await page.textContent('[data-clear-client-filter=services]'),updated+' ×');

    await page.click('[data-client-filters]');
    await page.click('.client-service-picker summary');
    await page.fill('[name=min]','-1');
    await page.evaluate(()=>{clients[0].bookings.pop(); refresh()});
    assert.ok(await page.locator('[name=min]').evaluate(el=>el===document.activeElement && el.value==='-1' && !el.validity.valid));
    assert.match(await label(),/№2$/);
    await page.fill('[name=min]','1');
    await page.evaluate(()=>{window.removed=clients[2].bookings.pop();refresh()});
    assert.ok(await selected.isChecked());
    assert.match(await label(),/нет посещений/);
    await page.click('[data-client-apply]');
    assert.equal(await page.evaluate(()=>result.length),0,'Removed selection must not widen the result');
    await page.click('[data-client-filters]');
    await page.click('.client-service-picker summary');
    assert.ok(await selected.isChecked());
    await page.evaluate(()=>{clients[2].bookings.push(window.removed);refresh()});
    assert.match(await label(),/№2$/);
    await page.click('[data-client-apply]');
    assert.deepEqual(await page.evaluate(()=>result.map(c=>c.name)),['Вера']);
    await page.click('[data-clear-client-filter=all]');
    assert.deepEqual(errors,[]);
    if(process.env.MINUTA_FILTER_SCREENSHOT){await page.click('[data-client-filters]');await page.screenshot({path:`${process.env.MINUTA_FILTER_SCREENSHOT}-${width}.png`});}
    await page.close();
  }
  console.log('Client directory: counts, combined filters, dates, sorting, scope reset and mobile dialog PASS (synthetic data)');
} finally {await browser.close();}
