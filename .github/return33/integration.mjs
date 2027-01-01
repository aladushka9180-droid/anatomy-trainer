import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const here=path.dirname(fileURLToPath(import.meta.url));
const [repo,head,kind,command]=process.argv.slice(2);
const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',windowsHide:true}).trim();
const sha=b=>createHash('sha256').update(b).digest('hex');
assert(['local','public'].includes(kind));
assert.equal(git('rev-parse','HEAD'),head);
assert.equal(git('status','--porcelain'),'');
const dir=path.join(here,'publish-'+head.slice(0,9)),pub=kind==='public';
if(pub)assert.equal(git('rev-parse','origin/main'),head);
const tree=git('rev-parse',head+'^{tree}'),app=path.join(repo,'minuta-online-booking');
const manifest=JSON.parse(fs.readFileSync(path.join(dir,pub?'PUBLIC.json':'PREPUBLIC.json')));
assert.equal(manifest.publishedVerified,pub);assert.equal(manifest.head,head);assert.equal(manifest.tree,tree);assert.equal(manifest.version,1213);
const assets=['provider.html','styles.css','provider-ux.css','commerce-soft-ui.css','retention-soft-ui.css','commerce-soft-ui.js','retention-management.js','provider.js','retention-mobile-ui.js','retention-mobile-ui.css','retention-personal-data.js','retention-personal.js','retention-personal.css','reliability.js'];
assets.splice(2,0,'provider-themes-distinct.css');
const bodies={},hashes={};
for(const name of assets){
 const body=fs.readFileSync(path.join(pub?path.join(dir,'published'):app,name));
 assert.equal(sha(body),manifest.files[name].sha256,name);
 assert(body.equals(fs.readFileSync(path.join(app,name))),name);
 bodies[name]=body.toString('utf8');hashes[name]=sha(body);
}
const {buildRetentionFixture}=await import(pathToFileURL(path.join(app,'tests/retention-delta-fixture.mjs')));
const provider=bodies['provider.js'];
function part(start,end) {
 const i=provider.indexOf(start),j=provider.indexOf(end,i+start.length);
 assert(i>=0&&j>i&&provider.lastIndexOf(start)===i,start);return provider.slice(i,j).trim();
}
function func(name){
 const re=new RegExp('(?:async )?function '+name+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}');
 const match=provider.match(re);assert(match,name);return match[0];
}
const core=[
 part('const providerAssetVersion = (() => {','function loadProviderFeatureScript(path)'),
 ...['loadProviderFeatureScript','getFreeSlotsServerContext','getFreeSlotsServerAvailability','normalizePhone','visitFormat','visitWall','ensureOrganizationFeature'].map(func),
 provider.match(/^function providerCacheKey\(.*$/m)[0],
 'const organizationFeatureDefinitions=new Map(['+provider.match(/^\['retentionPanel'.*$/m)[0]+']);'
].join('\n');
const model=String.raw`
const currentUser={id:f.user}, sessionGeneration=f.generation, providerSessionTrust='verified',organizationFeatureContextRevision=1;
const sessionIsCurrent=options.sessionIsCurrent,refreshSectionNavigation=()=>{};
const organizationController={getActiveOrganization:()=>({id:f.org,current_role:f.role,public_booking_enabled:true,public_slug:'test'})};
const outcomesRemoteAvailable=true,outcomesIncomplete=false,bookingsSnapshotSavedAt=new Date().toISOString(),bookingsSnapshotFromCache=false,bookingReadConnectionUnavailable=false;
const businessTodayIso=()=> '2027-01-15',visitZone=()=>'UTC';
const bookingOutcomes=new Map(),bookingSessionItems=new Map(),sessionItemsIncomplete=false;
const isPerMinuteBooking=()=>false,isScheduleBlock=()=>false,bookingCalculatedValue=row=>row.total_price_rub;
const reliability=window.MinutaReliability,allBookings=[];
const realWall=visitWall;
visitWall=(t,zone)=>t.toISOString()==='2026-11-02T10:00:00.000Z'?realWall(t,zone):'2027-01-15T11:00:00';
const original=db.rpc;
window.probe={slots:0,context:0,denied:0,booked:false};
db.from=name=>{
 if(name!=='services')throw Error('wrong table');
 const s={select:()=>s,eq:()=>s,data:[{id:'m',performer_id:f.user}]};return s;
};
const isMissingRpc=()=>false;
db.rpc=(name,p)=>{
 if(name==='get_minuta_retention_workspace' && p.p_organization===f.org)return original(name,p);
 if(name==='get_public_minuta_catalog_v4'&&p.p_slug==='test'){
   probe.context++;
   return {data:{organization:{},resource_scheduling:true,locations:[{id:'loc'}],services:[{id:'m',performer_id:f.user,location_ids:['loc']}]}};
 }
 if(name==='get_public_minuta_available_slots_v101'&&p.p_slug==='test'&&p.p_location==='loc'&&p.p_service==='m'&&p.p_start==='2027-01-15'&&p.p_end==='2027-01-21'){
   probe.slots++;return {data:(probe.booked?[]:['12:00:00','15:00:00','19:00:00']).map(booking_time=>({booking_time,booking_date:p.p_start}))};
 }
 probe.denied++;throw Error('unexpected operation');
};
window.start33=async()=>{
 await retentionReady;
 f.clients=f.clients.slice(0,5);
 f.deliveries=[];
 f.clients.forEach((a,i)=>{
   const count=[1,0,0,3,2][i];
   Object.assign(a,{client_name:['Анна Миронова','Елена Зайцева','Антон Мельников','Ева Львова','Софья Миронова'][i],client_phone:'+7000000000'+i,
     completed_visits:count,last_visit_on:count?'2026-11-18':null,last_booking_id:'v'+i+'2',performer_id:f.user,last_sent_at:null,eligible:count>0,consent_status:'granted'});
   ['2026-09-10','2026-10-10','2026-11-18'].forEach((booking_date,j)=>{
     if(j<3-count)return;
     const id='v'+i+j;
     allBookings.push({id,organization_id:f.org,location_id:'loc',client_card_account_id:a.client_account_id,service_id:'m',booking_time:'10:00:00',booking_date,services:{name:'Стрижка'},total_price_rub:2500,status:'confirmed'});
     bookingOutcomes.set(id,{booking_id:id,visit_status:'completed'});
   });
   if(i>=3)f.deliveries.push({id:'draft-'+i,status:'prepared',prepared_at:'2027-01-05T11:00:00Z',client_account_id:a.client_account_id,message_snapshot:'Готовый текст'});
 });
 f.settings.inactivity_days=45;
 await ensureOrganizationFeature('retentionPanel');
};
`;
const bridge=core+'\n'+model;
new Function(bridge);
const origin='http://127.0.0.1:30831/';
const html=buildRetentionFixture()
 .replace('<main class="fixture-wrap">','<main class="fixture-wrap retention-mobile-active" id="organizationWorkspace" data-organization-groups-ready>')
 .replace('<meta charset="utf-8">','<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; img-src data:; form-action \'none\'; base-uri \'none\'"><link rel="icon" href="data:,">')
 .replace('</body>','<script src="reliability.js?v=1213"></script><script src="retention-mobile-ui.js?v=1213"></script><script src="bridge.js?v=1213"></script></body>');
const responseMap=new Map([[origin,html],[origin+'bridge.js?v=1213',bridge]]);
for(const name of assets.slice(assets.indexOf('retention-mobile-ui.js')))responseMap.set(origin+manifest.files[name].url,bodies[name]);
const report={head,tree,kind,hashes,bridge:sha(bridge),pass:false,errors:[],closed:[],measurements:[],unexpected:0,
 scope:'Isolated panel, actual controller and provider functions with synthetic reads, real device storage in fresh context. No remote data, phone or sending.'};
if(command==='--check'){console.log({head,kind,bridge:report.bridge,assets:assets.length});process.exit(0);}
assert.equal(command,'--run');
const out=path.join(here,kind+'-'+head.slice(0,9)+'-'+Date.now());fs.mkdirSync(out);console.log(out);
const {chromium}=await import(pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE));
let browser,ctx,p,connected=false;
const hold=null;
async function closeContext(){
 if(p){await p.close();assert(p.isClosed());report.closed.push('page');p=null;}
 if(ctx){let closed=false;ctx.once('close',()=>closed=true);await ctx.close();assert(closed);report.closed.push('context');ctx=null;}
}
try{
 browser=await chromium.launch({headless:true,args:['--disable-background-networking','--disable-dns-prefetch','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=127.0.0.1']});
 connected=true;
 for(const variant of ['default','early','sage']) for(const [width,height] of (variant==='sage'?[[360,640],[390,844]]:[[360,640],[390,844],[760,920],[1440,960]])){
   const early=variant==='early';
   const served=new Set();
   ctx=await browser.newContext({viewport:{width,height},hasTouch:width<1000,serviceWorkers:'block'});
   await ctx.routeWebSocket('**/*',ws=>{report.unexpected++;return ws.close();});
   await ctx.route('**/*',async r=>{
     const q=r.request(),u=q.url();
     if(!responseMap.has(u)||q.method()!=='GET'||q.postData()!==null||q.redirectedFrom()||served.has(u)){
       report.unexpected++;await r.abort();return;
     }
     served.add(u);
     await r.fulfill({status:200,body:responseMap.get(u),contentType:(u===origin?'text/html':u.includes('.css?')?'text/css':'text/javascript')+'; charset=utf-8'});
   });
   p=await ctx.newPage();p.setDefaultTimeout(5000);
   p.on('pageerror',e=>report.errors.push(e.message.slice(0,180)));
   const pending=new Set();p.on('request',q=>pending.add(q));p.on('requestfinished',q=>pending.delete(q));p.on('requestfailed',q=>{pending.delete(q);report.unexpected++;});
   await p.goto(origin);
   await p.evaluate(()=>start33());
   const start=p.locator('#retentionPersonalHost>button'),dialog=p.locator('dialog.rp33[open]');
   await start.waitFor();
   assert.equal(await start.count(),1);
   assert.match(await start.innerText(),/1$/);
   if(variant==='sage')await p.evaluate(css=>{
     document.body.dataset.providerTheme='sage';
     const style=document.createElement('style');style.textContent=css;document.head.append(style);
   },bodies['provider-themes-distinct.css']);
   await p.evaluate(early=>{
     if(early){
       const styles=document.querySelector('head style');
       document.head.append(styles);
     }
     const personal=document.querySelector('link[href*="retention-personal.css"]');
     const soft=document.querySelector('head style');
     if(Boolean(personal.compareDocumentPosition(soft)&Node.DOCUMENT_POSITION_FOLLOWING)!==early)throw Error('wrong cascade');
     document.querySelector('#retentionPanel').scrollIntoView({behavior:'instant'});
   },early);
   await p.waitForFunction(()=>getComputedStyle(document.querySelector('dialog.rp33')).getPropertyValue('--rp-ready').trim()==='1');
   const click=k=>dialog.locator((k.startsWith('pick')?'.rp-row':'')+'[data-rp="'+k+'"]').click();
   async function shot(label) {
     await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
     const m=await (label==='entry'?start:dialog).evaluate(el=>{
       const b=el.getBoundingClientRect(),a=el.querySelector('textarea');
       return {top:b.top,bottom:b.bottom,x:el.scrollWidth-el.clientWidth,y:el.scrollHeight-el.clientHeight,
       field:a?a.scrollHeight-a.clientHeight:0,buttons:[...el.querySelectorAll('button')].map(e=>e.getBoundingClientRect().height)};
     });
     report.measurements.push({width,height,early,variant,label,...m});
     await p.screenshot({path:path.join(out,width+'-'+(variant==='default'?'':variant+'-')+label+'.png')});
     assert(m.top>=0&&m.bottom<=height+0.01&&m.x===0&&m.y===0&&m.field===0&&m.buttons.every(n=>n>=44),JSON.stringify({label,width,m}));
   }
   await shot('entry');await start.click();await shot('list');
   const pairText=()=>dialog.locator('.rp-skip').evaluateAll(rows=>rows.map(r=>[r.querySelector('b').textContent,r.querySelector('span').textContent]));
   assert.equal(await dialog.locator('.rp-row').count(),1);
   assert.match(await dialog.locator('.rp-row').innerText(),/Анна Миронова/);
   assert.equal(await dialog.locator('.rp-tag').innerText(),'По настройкам');
   await click('skip');await shot('skipped');
   assert.deepEqual(await pairText(),[['Елена Зайцева','Нет завершённых визитов'],['Антон Мельников','Нет завершённых визитов'],['Ева Львова','Приглашение уже подготовлено']]);
   await click('next');await shot('skipped2');
   assert.deepEqual(await pairText(),[['Софья Миронова','Приглашение уже подготовлено']]);
   await click('list');await click('pick0');await shot('detail');
   const detail=(await dialog.innerText()).replace(/\s+/g,' ');
   for(const expected of ['По настройкам — 45 дней','После визита — 58 дней','Последний визит','18 ноября','Срок наступил','2 января'])assert(detail.includes(expected),expected);
   assert.doesNotMatch(detail,/Обычно|Последняя точка/);
   await click('invite');await click('slot1');
   const editor=dialog.locator('textarea');assert.match(await editor.inputValue(),/на услугу «Стрижка»[.].*15:00/);
   await editor.fill((await editor.inputValue())+' Жду вас.');
   await click('check');await dialog.getByText('Проверены клиент и выбранное окно. Отправки не было.').waitFor();
   await shot('checked');assert.match(await editor.inputValue(),/Жду вас/);
   await p.evaluate(()=>probe.booked=true);await click('detail');await click('invite');
   await dialog.locator('textarea').waitFor();assert.equal(await dialog.locator('[data-rp="check"]').count(),0);
   await dialog.getByText('Только черновик · отправка недоступна').waitFor();await shot('draft');await p.evaluate(()=>probe.booked=false);
   await click('detail');await click('invite');await dialog.locator('textarea').waitFor();
   await p.evaluate(()=>probe.booked=true);await click('check');
   await dialog.getByText('Нет подтверждения.',{exact:false}).waitFor();await click('close');
   await start.click();await click('pick0');await click('delay');await shot('delay');
   await click('d0');await dialog.getByText('Кому пора вернуться',{exact:true}).waitFor();
   await click('stats');await shot('stats');
   const totals=(await dialog.innerText()).replace(/\s/g,'');assert(totals.includes('0из0')&&totals.includes('0₽'));
   await click('close');await p.evaluate(()=>retentionController.load());await start.waitFor();
   assert.match(await start.innerText(),/0$/);
   await start.click();await click('skip');await shot('delayed');
   assert.deepEqual((await pairText())[0],['Анна Миронова','Отложено до 18 января']);
   await click('close');
   await p.evaluate(async()=>{
    f.clients[1].eligible=false;
    allBookings.push({id:'next',client_card_account_id:f.clients[1].client_account_id,organization_id:f.org,location_id:'loc',booking_date:'2027-01-15',booking_time:'14:30',status:'confirmed'});
    await retentionController.load();
   });
   await start.waitFor();await start.click();await click('skip');await shot('upcoming');
   assert.deepEqual((await pairText())[1],['Елена Зайцева','Уже есть запись']);
   await click('close');
   await p.evaluate(async()=>{allBookings.at(-1).status='cancelled'; await retentionController.load()});
   await start.waitFor();await start.click();await click('skip');
   assert.deepEqual((await pairText())[1],['Елена Зайцева','Нет завершённых визитов']);
   await p.evaluate(()=>retentionController.reset());
   assert.equal(await p.locator('#retentionPersonalHost,dialog.rp33').count(),0);
   const audit=await p.evaluate(()=>({writes:f.writeChecks,copies:f.copied.length,attempts:f.prepareCount,...probe}));
   assert.equal(audit.writes+audit.copies+audit.attempts+audit.denied,0);assert.equal(audit.slots,5);
   assert.equal(served.size,responseMap.size);assert.equal(pending.size,0);
   assert.deepEqual(report.errors,[]);assert.equal(report.unexpected,0);
   await closeContext();
 }
 report.pass=true;
}catch(e){report.errors.push(e.stack?.split('\n').slice(0,4).join('\n').slice(0,500));}
finally{
 try{await closeContext();}catch(e){report.errors.push('context close');}
 try{if(browser){await browser.close();assert(!browser.isConnected());connected=false;report.closed.push('browser');}}catch{report.errors.push('browser close');}
 report.terminationConfirmed=!!browser&&!connected&&!p&&!ctx;
 report.pass=report.pass && !report.errors.length && report.terminationConfirmed;
 fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2));
 console.log(report.pass,report.terminationConfirmed,report.measurements.length,report.errors.slice(0,2));
 if(report.terminationConfirmed)clearInterval(hold);
 if(!report.pass)process.exitCode=1;
}
