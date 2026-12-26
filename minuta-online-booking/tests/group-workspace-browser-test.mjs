// Full original Pro UI with a loopback-only synthetic HTTP fixture. Never use a user profile.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const out=process.env.GROUP_QA_OUTPUT;
assert.ok(out && process.env.GROUP_NATIVE_FIXTURE && process.env.MINUTA_PLAYWRIGHT_MODULE);
fs.mkdirSync(out,{recursive:true});
process.env.NATIVE_CAPTURE_ADDITIONAL='1';process.env.NATIVE_CAPTURE_DATE='2026-12-14';
const {serveNativeCaptureFixture}=await import(pathToFileURL(process.env.GROUP_NATIVE_FIXTURE).href);
const {chromium}=await import(pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href);
const f=await serveNativeCaptureFixture();
assert.equal(new URL(f.origin).hostname,'127.0.0.1');
const org='33333333-3333-4333-8333-333333333333',uid='11111111-1111-4111-8111-111111111111',loc='44444444-4444-4444-8444-444444444444';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const report={sha:execFileSync('git',['rev-parse','HEAD']).toString().trim(),proof:'Original local UI; synthetic API only, no production writes or delivery',widths:[],issues:[],blocked:[],mutations:[]};
const staticFiles=new Set();
let browser,currentPage;
try {
 browser=await chromium.launch({headless:true});
 for(const width of [390,760,1440]){
  const context=await browser.newContext({viewport:{width,height:950},locale:'ru-RU',timezoneId:'Europe/Samara',serviceWorkers:'block'});
  await context.routeWebSocket('**/*',ws=>new URL(ws.url()).host===new URL(f.origin).host?ws.connectToServer():ws.close());
  const events=[{id:id(101),location_id:loc,performer_id:uid,location_name:'Учебный филиал',performer_name:'Анна · пример',event_date:'2099-12-17',start_time:'14:30:00',duration_minutes:90,capacity:8,title:'Учебное занятие',description:'Демонстрационная группа',status:'published',participants:['confirmed','cancelled','attended','no_show'].map((status,i)=>({id:id(20+i),status,name:'Участник '+i,phone:'7000000000'+i,created_at:'2026-12-14T10:00:00Z'}))}];
  events.push({...events[0],id:id(102),title:'Архив йоги',event_date:'2020-06-01',status:'closed',participants:[]});
  const day = new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Samara'});
  const ago = n => new Date(Date.parse(day+'T12:00Z')-n*86400000).toISOString().slice(0,10);
  events.push({...events[1],id:id(103),title:'Йога 45 дней назад',event_date:ago(45),status:'cancelled'});
  events.push({...events[1],id:id(104),title:'Граница следующей страницы',event_date:ago(44)});
  const history=Array.from({length:105},(_,i)=>({id:String(9007199254741199n-BigInt(i)),
   action:i===0?'group_event_created':'Изменение №'+i,created_at:'2020-01-01T10:00:00Z'}));
  let auditReads=0;
  await context.route('**/*',async r=>{
   const q=r.request(),u=new URL(q.url());
   if(u.origin!==f.origin){report.blocked.push(u.hostname);return r.abort();}
   if(u.pathname.startsWith('/functions/'))return r.abort();
   // New worktrees may sparsely omit vendored files. Serve exact pinned Git bytes,
   // including the SDK with its original SRI, rather than substituting an SDK stub.
   if(u.pathname.startsWith('/minuta-online-booking/') && !u.pathname.endsWith('/config.js')){
    const file=decodeURIComponent(u.pathname.slice('/minuta-online-booking/'.length));
    if(!/^[-\w./]+\.(html|js|css|svg|png|woff2|webmanifest|json|webp)$/.test(file)||file.includes('..'))return r.abort();
    const type={html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',woff2:'font/woff2',webmanifest:'application/manifest+json',json:'application/json',webp:'image/webp'}[file.split('.').pop()];
    try {const body=execFileSync('git',['cat-file','blob',report.sha+':minuta-online-booking/'+file],{maxBuffer:20000000});staticFiles.add(file);return r.fulfill({body,contentType:type});}
    catch {report.issues.push('missing pinned static '+file);return r.abort();}
   }
   if(u.pathname==='/rest/v1/group_booking_audit_log'){
    auditReads++;assert.equal(u.searchParams.get('organization_id'),'eq.'+org);assert.equal(u.searchParams.get('event_id'),'eq.'+id(102));
    assert.equal(u.searchParams.get('order'),'id.desc');
    assert.equal(u.searchParams.get('select'),'id::text,action,created_at');
    const cursor=u.searchParams.get('id');
    if(auditReads===2)history.unshift({...history[0],id:'9007199254741200',action:'Новое изменение'});
    const rows=cursor?history.filter(row=>BigInt(row.id)<BigInt(cursor.slice(3))):history;
    return r.fulfill({json:rows.slice(0,Number(u.searchParams.get('limit')))});
   }
   if(u.pathname.startsWith('/rest/v1/rpc/')){
    const name=u.pathname.split('/').pop(),p=q.postDataJSON();
    if(name==='get_minuta_group_booking_admin'){
     assert.ok(Date.parse(p.p_end)>=Date.parse(p.p_start) && Date.parse(p.p_end)-Date.parse(p.p_start)<=730*86400000);
     const data=await(await r.fetch()).json();
     data.events=events.filter(e=>e.event_date>=p.p_start&&e.event_date<=p.p_end);
     return r.fulfill({json:data});
    }
    if(['upsert_minuta_group_event','set_minuta_group_event_status','set_minuta_group_participant_status'].includes(name)){
     assert.equal(p.p_organization,org);report.mutations.push({width,name});
     if(name==='upsert_minuta_group_event'){
      const e=events.find(e=>e.id===p.p_event);assert.ok(e,'editing must retain the event id');
      e.title=p.p_title;e.capacity=p.p_capacity;return r.fulfill({json:e.id});
     }
     if(name==='set_minuta_group_event_status')events.find(e=>e.id===p.p_event).status=p.p_status;
     else events.flatMap(e=>e.participants).find(e=>e.id===p.p_participant).status=p.p_status;
     return r.fulfill({json:p.p_status}); // v80 status writers return the applied status text.
    }
   }
   return r.continue();
  });
  const page=await context.newPage();currentPage=page;page.setDefaultTimeout(20000);
  page.on('pageerror',e=>report.issues.push(e.message));
  const one=s=>page.locator(s).first();
  await page.goto(f.origin+'/minuta-online-booking/provider.html?section=bookings');
  await one('#loginEmail').fill(f.credentials.email);await one('#loginPassword').fill(f.credentials.password);
  await one('#loginForm button[type=submit]').click();await one('#dashboard').waitFor({state:'visible'});
  const panel=one('#groupEventsPanel');await panel.waitFor({state:'visible'});
  // The default range excludes both adjacent dates. Each belongs to exactly one page.
  await one('.group-event-filters summary').click();
  const filters=one('[data-group-filters]');
  await filters.locator('[name=start]').fill(ago(44));await filters.locator('[name=end]').fill(ago(44));
  await filters.getByRole('button',{name:'Показать',exact:true}).click();
  const titles=()=>panel.locator('.group-event-card h3').allTextContents();
  await one('[data-edit-group-event="'+id(104)+'"]').waitFor();
  assert.deepEqual(await titles(),['Граница следующей страницы']);
  await one('[data-group-period="-1"]').click();
  await one('.group-event-card.status-cancelled').waitFor();
  assert.deepEqual(await titles(),['Йога 45 дней назад']);
  await one('.group-period').evaluate(node=>node.scrollIntoView({block:'center'}));
  assert.ok(await one('.group-period').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  await page.screenshot({path:out+'/'+width+'-period.png',animations:'disabled'});
  await one('[data-group-period="1"]').click();
  await one('[data-edit-group-event="'+id(104)+'"]').waitFor();
  assert.deepEqual(await titles(),['Граница следующей страницы']);
  await one('.group-event-filters summary').click();
  await filters.locator('[name=start]').fill('2020-01-01');await filters.locator('[name=end]').fill('2025-01-01');
  await filters.getByRole('button',{name:'Показать',exact:true}).click();
  await one('[data-edit-group-event="'+id(102)+'"]').waitFor();
  const earlier=one('[data-group-period="-1"]'), later=one('[data-group-period="1"]');
  assert.ok(await earlier.isDisabled());
  for (const [direction,part] of [[later,2],[later,3],[earlier,2],[earlier,1]]) {
   await direction.click();
   await panel.getByText('Часть '+part+' из 3',{exact:false}).first().waitFor();
   assert.deepEqual(await titles(),part===1?['Архив йоги']:[]);
   if(part===3)assert.ok(await later.isDisabled());
  }
  await one('[data-group-audit] summary').click();await one('[data-group-audit-rows]').getByText('Событие создано').waitFor();
  assert.equal(auditReads,1);
  await one('[data-group-audit] summary').evaluate(node=>node.scrollIntoView({block:'center'}));
  await page.screenshot({path:out+'/'+width+'-archive.png',animations:'disabled'});
  for(let n=1;n<=5;n++){
   await one('[data-group-audit-more]').click();
   await page.waitForFunction(count=>document.querySelectorAll('[data-group-audit-rows] li').length===count,Math.min(105,20*(n+1)));
  }
  const actions=await panel.locator('[data-group-audit-rows] li').allTextContents();
  assert.deepEqual(actions.map(action=>action.split(' · ').at(-1)),Array.from({length:105},(_,i)=>i?'Изменение №'+i:'Событие создано'));
  assert.equal(await panel.locator('[data-group-audit-more]').count(),0);
  assert.equal(auditReads,6);
  await one('.group-event-filters summary').click();
  await one('[data-group-filters] [name=start]').fill('2099-01-01');await one('[data-group-filters] [name=end]').fill('2099-12-31');
  await one('[data-group-filters]').getByRole('button',{name:'Показать',exact:true}).click();
  await one('.group-participants summary').click();assert.equal(await page.locator('.group-participant:visible').count(),4);
  // Never force a click or assign product write gates in a fixture.
  try {await page.waitForFunction(()=>writesAllowed===true,{timeout:20000});}
  catch(error){report.readiness=await page.evaluate(()=>({writesAllowed,bookingCreationReady,providerSessionTrust,sync:document.querySelector('#syncState')?.innerText}));throw error;}
  await one('[data-participant-id="'+id(20)+'"][data-group-participant-status=attended]').click();
  await page.waitForFunction(()=>document.querySelector('#groupEventsList').innerText.includes('Посетили: 2'));
  await one('[data-edit-group-event="'+id(101)+'"]').click();
  assert.equal(await one('#groupEventCapacity').inputValue(),'8');
  await one('#groupEventTitle').fill('Изменённое занятие');await one('#groupEventForm button[type=submit]').click();
  await panel.getByRole('heading',{name:'Изменённое занятие',exact:true}).waitFor();
  await one('[data-group-event-status=cancelled]').click();
  await page.waitForFunction(()=>document.querySelector('.group-event-card')?.classList.contains('status-cancelled'));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
  await page.screenshot({path:out+'/'+width+'-management.png',animations:'disabled'});
  report.widths.push({width,archive:true,multiYearPages:3,adjacentPeriods:true,cancelled45DaysAgo:true,audit:true,auditReads,historyRows:actions.length,attendance:true,edit:true,cancel:true});
  await context.close();
 }
 assert.deepEqual(report.issues,[]);assert.deepEqual(report.blocked,[]);
 console.log('PASS group workspace archive/history/actions at 390/760/1440');
} catch(error){
 report.failure=String(error.message).slice(0,600);
 await currentPage?.screenshot({path:out+'/failure.png',animations:'disabled'}).catch(()=>{});
 throw error;
} finally {
 await browser?.close();f.server.closeAllConnections();await new Promise(resolve=>f.server.close(resolve));
 report.staticFiles=[...staticFiles];report.unsupported=[...new Set(f.unsupported)];report.fixtureRequests=f.requests.filter(r=>r.status>=400);fs.writeFileSync(out+'/report.json',JSON.stringify(report,null,2));
}
