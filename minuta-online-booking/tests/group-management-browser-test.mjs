import fs from 'node:fs';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {pathToFileURL} from 'node:url';
const out=process.env.GROUP_QA_OUTPUT;assert.ok(out&&process.env.GROUP_NATIVE_FIXTURE&&process.env.MINUTA_PLAYWRIGHT_MODULE);fs.mkdirSync(out,{recursive:true});
process.env.NATIVE_CAPTURE_ADDITIONAL='1';process.env.NATIVE_CAPTURE_DATE='2026-12-14';
const {serveNativeCaptureFixture}=await import(pathToFileURL(process.env.GROUP_NATIVE_FIXTURE).href),{chromium}=await import(pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href);
const f=await serveNativeCaptureFixture(),sha=execFileSync('git',['rev-parse','HEAD']).toString().trim();assert.equal(new URL(f.origin).hostname,'127.0.0.1');
const org='33333333-3333-4333-8333-333333333333',uid='11111111-1111-4111-8111-111111111111',loc='44444444-4444-4444-8444-444444444444',id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const report={sha,proof:'Pinned original Pro assets, unmodified release HTML includes integrated JS/CSS hookup. Synthetic isolated HTTP writes only; no production API or delivery.',widths:[],issues:[],blocked:[],commands:[]};let browser,page;const staticFiles=new Set();
try{
 browser=await chromium.launch({headless:true});
 for(const width of [390,760,1440]){
  const context=await browser.newContext({viewport:{width,height:950},locale:'ru-RU',timezoneId:'Europe/Samara',serviceWorkers:'block'});
  await context.routeWebSocket('**/*',ws=>new URL(ws.url()).host===new URL(f.origin).host?ws.connectToServer():ws.close());
  const visual=process.env.GROUP_VISUAL_ONLY==='1';
  const finance=visual?{terms_minor:12045,terms_revision:1,charge_id:id(4),posted_minor:12045,net_received_minor:3000,debt_minor:9045,credit_minor:0,receipts:[{id:id(5),amount_minor:5000,account_id:id(3),refunded_minor:2000}]}:{terms_minor:null,terms_revision:0,charge_id:null,posted_minor:0,net_received_minor:0,debt_minor:0,credit_minor:0,receipts:[]};
  const participant={id:id(2),name:'Тестовый участник',phone:'79000000001',status:'attended',finance,reminders:[]};
  const group={id:id(1),title:'Групповое занятие · пример',description:'Синтетическая проверка',location_id:loc,performer_id:uid,location_name:'Учебный филиал',performer_name:'Анна · пример',event_date:'2026-12-14',start_time:'10:00:00',duration_minutes:60,capacity:8,status:'closed',hidden:false,participants:[participant]};
  const cache=new Map();let receiptAttempts=0,receiptApplied=0;
  const recalc=()=>{finance.debt_minor=Math.max(0,finance.posted_minor-finance.net_received_minor);finance.credit_minor=Math.max(0,finance.net_received_minor-finance.posted_minor);};
  await context.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url());if(u.origin!==f.origin){report.blocked.push(u.hostname);return r.abort();}
   if(u.pathname.startsWith('/functions/'))return r.abort();
   if(u.pathname.startsWith('/minuta-online-booking/')&&!u.pathname.endsWith('/config.js')){
    const file=decodeURIComponent(u.pathname.slice('/minuta-online-booking/'.length));
    if(!/^[-\w./]+\.(html|js|css|svg|png|woff2|webmanifest|json|webp)$/.test(file)||file.includes('..'))return r.abort();
    let bytes;try{bytes=execFileSync('git',['cat-file','blob',sha+':minuta-online-booking/'+file],{maxBuffer:20000000});}catch{return r.abort();}
    if(file==='provider.html'){
     const html=bytes.toString(),marker=/<script src="group-bookings\.js[^\"]*"[^>]*><\/script>/;
     assert.ok(marker.test(html));
     const before=html.slice(0,html.search(marker));
     assert.match(before,/<link rel="stylesheet" href="group-management\.css\?v=\d+">/);
     assert.match(before,/<script src="group-management\.js\?v=\d+" defer><\/script>/);
     assert.equal(html.split('src="group-management.js?').length,2);
    }
    staticFiles.add(file);return r.fulfill({body:bytes,contentType:({html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',woff2:'font/woff2',webmanifest:'application/manifest+json',json:'application/json',webp:'image/webp'})[file.split('.').pop()]});
   }
   if(u.pathname==='/rest/v1/group_booking_audit_log')return r.fulfill({json:[{id:'1',action:'group_event_hidden',created_at:'2026-12-14T10:00:00Z'}]});
   if(u.pathname.startsWith('/rest/v1/rpc/')){
    const name=u.pathname.split('/').pop(),p=q.postDataJSON();
    if(name==='get_group_workspace_candidate'){
     assert.equal(p.p_organization,org);assert.ok(Date.parse(p.p_end)-Date.parse(p.p_start)<=730*86400000);
     return r.fulfill({json:{organization_id:org,role:'owner',enabled:true,locations:[{id:loc,name:'Учебный филиал'}],performers:[{id:uid,name:'Анна · пример'}],events:(!group.hidden||p.p_include_hidden)&&group.event_date>=p.p_start&&group.event_date<=p.p_end?[group]:[],accounts:[{id:id(3),name:'Учебная касса',account_type:'cash'}],group_tools:{available:true,can_manage:true,delivery_enabled:false}}});
    }
    if(name==='record_group_finance_candidate'){
     assert.equal(p.p_organization,org);assert.equal(p.p_participant,participant.id);report.commands.push({width,name:p.p_command,request:p.p_request});
     if(cache.has(p.p_request))return r.fulfill({json:{...cache.get(p.p_request),replayed:true}});
     if(p.p_command==='terms'){finance.terms_minor=p.p_amount;finance.terms_revision++;}
     if(p.p_command==='complete_and_accrue'){finance.charge_id=id(4);finance.posted_minor=p.p_amount;}
     if(p.p_command==='receipt'){receiptAttempts++;receiptApplied++;finance.net_received_minor+=p.p_amount;finance.receipts.push({id:id(5),amount_minor:p.p_amount,account_id:p.p_account,refunded_minor:0});}
     if(p.p_command==='void'){finance.charge_id=null;finance.posted_minor=0;}
     if(p.p_command==='refund'){finance.receipts.find(r=>r.id===p.p_reference).refunded_minor+=p.p_amount;finance.net_received_minor-=p.p_amount;}
     recalc();const answer={source_id:p.p_command==='receipt'?id(5):id(6),organization_id:org,participant_id:participant.id,request_id:p.p_request,command:p.p_command,amount_minor:p.p_amount,transaction_id:p.p_command==='terms'?null:id(7),terms_revision:finance.terms_revision,replayed:false};cache.set(p.p_request,answer);
     if(p.p_command==='receipt'&&receiptAttempts===1)return r.abort(); // Commit happened; retry must reuse exact request.
     return r.fulfill({json:answer});
    }
    if(name==='set_group_event_hidden_candidate'){
     assert.equal(p.p_organization,org);assert.equal(p.p_event,group.id);report.commands.push({width,name:p.p_hidden?'hide':'restore'});
     assert.ok(group.status==='cancelled'&&participant.status==='cancelled');group.hidden=p.p_hidden;
     return r.fulfill({json:{organization_id:org,event_id:group.id,request_id:p.p_request,hidden:p.p_hidden,replayed:false}});
    }
    if(name==='set_minuta_group_participant_status'){participant.status=p.p_status;return r.fulfill({json:p.p_status});}
    if(name==='set_minuta_group_event_status'){group.status=p.p_status;return r.fulfill({json:p.p_status});}
   }
   return r.continue();
  });
  page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>report.issues.push(e.message));
  const one=s=>page.locator(s).first(),form=cmd=>one('[data-group-command="'+cmd+'"]');
  const openFinance=async()=>{const p=one('.group-participants');if(!await p.evaluate(e=>e.open))await p.locator(':scope > summary').click();const d=one('.group-participant .group-management');if(!await d.evaluate(e=>e.open))await d.locator(':scope > summary').click();};
  const submit=async cmd=>{await form(cmd).locator('button[type=submit]').click();await page.waitForTimeout(100);};
  await page.goto(f.origin+'/minuta-online-booking/provider.html?section=bookings');await one('#loginEmail').fill(f.credentials.email);await one('#loginPassword').fill(f.credentials.password);await one('#loginForm button[type=submit]').click();await one('#dashboard').waitFor({state:'visible'});
  await one('#groupEventsPanel').waitFor({state:'visible'});await page.waitForFunction(()=>writesAllowed===true);
  if(visual){
   await openFinance();const panel=one('.group-participant .group-management');await panel.scrollIntoViewIfNeeded();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await panel.screenshot({path:out+'/'+width+'-expanded-finance.png',animations:'disabled'});
   await page.screenshot({path:out+'/'+width+'-finance-screen.png',animations:'disabled'});
   group.hidden=true;group.status='cancelled';participant.status='cancelled';
   await one('[data-group-show-hidden]').check();await one('.is-hidden-group-event').waitFor();
   await one('form[data-group-command=visibility]').locator('..').locator('summary').click();
   await one('.is-hidden-group-event').screenshot({path:out+'/'+width+'-restore.png',animations:'disabled'});
   await one('.group-hidden-toggle').screenshot({path:out+'/'+width+'-toggle.png',animations:'disabled'});
   report.widths.push({width,visual:true,mutations:0});await context.close();continue;
  }
  await openFinance();await form('terms').locator('[name=amount]').fill('120,45');await submit('terms');await one('[data-group-command=terms][data-version="1"]').waitFor({state:'attached'});
  await openFinance();await submit('complete_and_accrue');await form('complete_and_accrue').waitFor({state:'hidden'});await openFinance();
  await form('receipt').locator('[name=amount]').fill('50,00');await form('receipt').locator('[name=account]').selectOption(id(3));await submit('receipt');
  await one('[data-group-command-retry]').waitFor();await one('[data-group-command-retry]').click();await page.waitForFunction(()=>!document.querySelector('[data-group-command-retry]'));
  assert.equal(receiptApplied,1);assert.equal(finance.net_received_minor,5000);await openFinance();
  await form('refund').locator('[name=amount]').fill('20,00');await submit('refund');await openFinance();assert.equal(finance.net_received_minor,3000);
  await one('#groupEventsPanel').scrollIntoViewIfNeeded();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:out+'/'+width+'-finance.png',animations:'disabled'});
  await submit('void');await openFinance();await form('refund').locator('[name=amount]').fill('30,00');await submit('refund');assert.equal(finance.net_received_minor,0);
  await one('.group-participants summary').click();await one('[data-group-participant-status=cancelled]').click();await one('[data-group-event-status=cancelled]').click();
  const visibility=one('form[data-group-command=visibility]');await visibility.locator('..').locator('summary').click();await visibility.locator('[name=reason]').fill('Ошибочное учебное событие');await visibility.locator('button').click();
  await page.waitForFunction(()=>!document.querySelector('.group-event-card'));await one('[data-group-show-hidden]').check();await one('.is-hidden-group-event').waitFor();
  await page.screenshot({path:out+'/'+width+'-hidden.png',animations:'disabled'});
  await one('form[data-group-command=visibility]').locator('..').locator('summary').click();await one('form[data-group-command=visibility] [name=reason]').fill('Восстановление для проверки');await one('form[data-group-command=visibility] button').click();
  await page.waitForFunction(()=>document.querySelector('.group-event-card')&&!document.querySelector('.is-hidden-group-event'));
  report.widths.push({width,terms:true,accrual:true,receiptExactReplay:true,partialRefund:true,voidAndFinalRefund:true,hideRestore:true,deliveryEnabled:false});await context.close();
 }
 assert.deepEqual(report.issues,[]);assert.deepEqual(report.blocked,[]);console.log('PASS group 19/25 management at 390/760/1440, synthetic writes, no delivery');
}catch(error){report.failure=String(error.message).slice(0,500);await page?.screenshot({path:out+'/failure.png'}).catch(()=>{});throw error;}
finally{await browser?.close();f.server.closeAllConnections();await new Promise(resolve=>f.server.close(resolve));report.staticFiles=[...staticFiles];report.unsupported=[...new Set(f.unsupported)];fs.writeFileSync(out+'/report.json',JSON.stringify(report,null,2));}
