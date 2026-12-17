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
    if(route.request().url()==='https://roles.invalid/')return route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/organization-named-roles.css"><style>body{font:16px system-ui;color:#1b2032;margin:16px}main{max-width:760px;margin:auto}</style><main></main>`});
    if(!['organization-named-roles.mjs','organization-named-roles.css'].includes(file))return route.abort();
    return route.fulfill({contentType:file.endsWith('css')?'text/css':'text/javascript',body:readFileSync(new URL('../'+file,import.meta.url))});
  });
  await page.goto('https://roles.invalid/');
  await page.evaluate(async()=>{
    const {mountNamedRoles}=await import('/organization-named-roles.mjs');
    window.openRoles=async()=>{
      window.view?.destroy();
      const organization={id:'org',current_role:'owner',members:[{user_id:'u',display_name:'Ольга'},{user_id:'v',display_name:'Вера'}]};
      const admin={id:'u',role:'admin',active:true,team:true,reports:'team',files:false,preset:null};
      const data={organization_id:'org',members:[admin,{id:'v',role:'owner',active:true,team:true,reports:'full',files:true}],presets:[],events:[]};
      window.calls=[];
      const db={rpc:async(name,p)=>{
        window.calls.push([name,p]);
        if(p.p_action==='create')data.presets.push({id:'role',name:p.p_name,deny_team_booking:p.p_deny_team,deny_report:p.p_deny_report});
        if(p.p_action==='assign'){
          admin.preset=p.p_preset;
          admin.reports=admin.preset?'none':'team';
          data.events.push({id:'1',actor:'v',member_id:'u',previous_id:null,next_id:'role',created_at:'2026-12-16T12:00Z'});
        }
        return {data};
      }};
      window.view=mountNamedRoles(document.querySelector('main'),{db,organization,isCurrent:()=>true});
      await window.view.ready;
    };
  });
  for(const width of [320,390,760,1440]){
    await page.setViewportSize({width,height:844});
    await page.evaluate(()=>window.openRoles());
    assert.equal(await page.locator('select').count(),1);
    await page.getByLabel('Название').fill('Регистратор');
    await page.getByRole('button',{name:'Создать шаблон'}).click();
    assert.equal(await page.evaluate(()=>window.calls.length),1);
    await page.getByLabel(/Запретить выгрузку/).check();
    await page.getByRole('button',{name:'Создать шаблон'}).click();
    await page.locator('select').selectOption('role');
    await page.getByRole('button',{name:'Применить'}).click();
    assert.match(await page.locator('article').first().innerText(),/Отчёты · Закрыты/);
    assert.match(await page.locator('article').last().innerText(),/Базовые права → Регистратор/);
    assert.equal(await page.evaluate(()=>window.calls[2][1].p_member),'u');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(output)await page.screenshot({path:output+'/roles-'+width+'.png',fullPage:true});
    await page.locator('select').selectOption('');
    await page.getByRole('button',{name:'Применить'}).click();
    assert.equal(await page.evaluate(()=>window.calls[3][1].p_expected),'role');
    assert.match(await page.locator('article').first().innerText(),/Команда, без полных телефонов/);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS 320/390/760/1440 owner form, matrix, change, history, reset, overflow');
}finally{await browser.close()}
