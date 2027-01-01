import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
process.env.NATIVE_CAPTURE_TEAM_ENABLED='0';
const root=resolve(process.env.CERT_APP||fileURLToPath(new URL('../minuta-online-booking/',import.meta.url)));
const {serveNativeCaptureFixture,date}=await import(pathToFileURL(resolve(root,'help/tools/native-capture-fixture.mjs')));
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const launch=()=>chromium.launch({headless:true,args:[
 '--disable-background-networking','--disable-component-update','--disable-sync','--disable-quic',
 '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
 '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>;127.0.0.1'
]});
const live=false;
const rev=process.env.PIN;
const git=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:16000000,windowsHide:true});
const sha=git('rev-parse',rev).toString().trim();
assert.match(sha,/^[a-f0-9]{40}$/);
const target=live?'live':'combined';
const output=process.env.QA+'/';
mkdirSync(output,{recursive:true});
const fixture=await serveNativeCaptureFixture();
assert.match(fixture.origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const base=fixture.origin+'/minuta-online-booking/';
const mock=base+'__isolated_api__';
const browser=await launch();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const files={},cache=new Map(),errors=[],results=[];
const critical=['provider.html','provider.js','certificate-designer.js','certificate-designer.css','certificate-renderer.js','certificate-studio.js','certificate-studio.css'];
const artifact=name=>git('show',sha+':minuta-online-booking/'+name);
const service={id:randomUUID(),name:'Тестовый массаж',duration_minutes:60};
const id=randomUUID();
const layout={procedure:{x:.496,y:.675,width:.80,size:58/1532,italic:false},date:{x:.212,y:.757,width:.266,size:35/1532,italic:false},number:{x:.782,y:.757,width:.266,size:35/1532,italic:false}};
try {
 for(const width of (process.env.CERT_WIDTHS||'390,1440,760,320').split(',').map(Number)){
  const page=await browser.newPage({viewport:{width,height:width===390?844:width===320?640:width===430?932:width===760?930:900},deviceScaleFactor:1,locale:'ru-RU',timezoneId:'Europe/Samara',hasTouch:width<=430,isMobile:width<=430,serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',e=>errors.push(e.message.slice(0,150)));
  const image_data=await page.evaluate(width=>{let c=document.createElement('canvas');c.width=width===760?1080:1532;c.height=width===760?1532:1080;let ctx=c.getContext('2d');ctx.fillStyle='#fff9f5';ctx.fillRect(0,0,c.width,c.height);ctx.strokeStyle='#c19b76';ctx.lineWidth=2;ctx.strokeRect(26,26,c.width-52,c.height-52);ctx.fillStyle='#edd8ca';ctx.beginPath();ctx.arc(c.width,0,330,0,2*Math.PI);ctx.fill();ctx.fillStyle='#633';ctx.font='52px Georgia';ctx.textAlign='center';ctx.fillText('Подарочный сертификат',c.width/2,c.height*.33);return c.toDataURL('image/jpeg')},width);
  let draft={id:randomUUID(),revision:1,updated_at:new Date().toISOString()},record=null,noNumber=false;
  const rows=['Массаж спины','Общий массаж задней поверхности (1 час / 5 сеансов)','Массаж шеи'].map((procedure,i)=>({id:randomUUID(),number:String(36-i),procedure,issued_on:date,expires_on:[date,'2028-01-01','2026-01-01'][i],remind_days:5,template_id:id,layout,font_family:'Times New Roman',content_mode:'custom',text:procedure}));
  const template={id,name:'Подарочный сертификат · Массаж',layout,image_data,font_files:{}};
  const mockCalls=[],refused=[];
  function certificate(name,p){
    const org={organization_id:p.p_organization};assert.ok(org.organization_id);mockCalls.push(name);
    switch(name){
      case 'record_minuta_certificate_issue':throw Error('issue forbidden');case 'get_minuta_certificate_clients':return {...org,clients:[]};case 'get_minuta_certificate_design_workspace':return {...org,current_role:'owner',today:date,next_number:noNumber?'':'37',templates:[{id,name:template.name}],services:[service]};
      case 'get_minuta_certificate_design':assert.equal(p.p_template,id);return {...org,template};
      case 'get_minuta_certificate_issue_history':return {...org,today:date,records:rows.filter(v=>!p.p_query||v.number.includes(p.p_query)).filter(v=>!p.p_status||p.p_status==='all'||v.expires_on===date),expiring_count:1,next_cursor:null};
      case 'get_minuta_certificate_drafts':return {...org,drafts:Array.from({length:30},(_,i)=>({id:randomUUID(),revision:1,updated_at:new Date(Date.now()-60000*i).toISOString(),content_mode:'custom',text:i===0?'Анна':'Массаж спины '+i,template_name:template.name})),next_cursor:null};
      case 'get_minuta_certificate_draft':assert.equal(p.p_id,draft.id);return {...org,...draft};
      default:throw Error('unexpected certificate RPC '+name);
    }
  }
  // Handle the fixture heartbeat in memory. No connection to any real server.
  await page.context().routeWebSocket('**/*',ws=>ws.onMessage(bytes=>{
    const msg=JSON.parse(bytes.toString()), tuple=Array.isArray(msg);
    const event=tuple?msg[3]:msg.event;
    if(event==='access_token')return;
    if(!['phx_join','phx_leave','heartbeat'].includes(event)){errors.push('unexpected ws event');ws.close();return;}
    const join=tuple?msg[4]:msg.payload;
    const payload={status:'ok',response:event==='phx_join'?{postgres_changes:(join?.config?.postgres_changes||[]).map((item,i)=>({...item,id:i+1}))}:{}};
    ws.send(JSON.stringify(tuple?[msg[0],msg[1],msg[2],'phx_reply',payload]:{ref:msg.ref,topic:msg.topic,event:'phx_reply',payload}));
  }));
  await page.context().route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url());
    try {
      if(u.href.startsWith(mock+'/')){
        const path=u.pathname.slice(new URL(mock).pathname.length);
        assert.match(path,/^\/(auth|rest|functions)\/v1\//);
        const name=path.split('/').pop();
        if(path==='/rest/v1/rpc/list_minuta_provider_days_v192')return await r.fulfill({json:[]});
        if(path.startsWith('/rest/v1/rpc/')&&name.includes('certificate'))return await r.fulfill({json:certificate(name,req.postDataJSON())});
        if(path==='/rest/v1/rpc/list_minuta_provider_conversations_v162'){
          assert.equal(req.method(),'POST');assert.equal(u.search,'');
          const a=req.postDataJSON();
          assert.ok(Object.keys(a).sort().join('/')==='p_before_activity/p_before_id/p_limit/p_organization/p_query'&&
            a.p_organization==='33333333-3333-4333-8333-333333333333'&&a.p_limit===50&&a.p_before_activity===null&&a.p_before_id===null&&a.p_query==='','unexpected conversation list arguments');
          assert(!mockCalls.includes(name));mockCalls.push(name);
          return r.fulfill({json:{items:[]}});
        }
        if(path==='/auth/v1/user'&&req.method()==='PUT'){
          const body=req.postDataJSON();
          const isDisplay=Object.keys(body?.data||{}).join(',')==='provider_display_preferences';
          refused.push(isDisplay?'display':'other');
          assert.ok(isDisplay,'unrecognized account change');
          return r.fulfill({status:405,json:{error:'writes_forbidden'}});
        }
        const response=await r.fetch({url:fixture.origin+path+u.search,maxRedirects:0});
        return await r.fulfill({response});
      }
      assert.ok(u.href.startsWith(base),'Unexpected origin or path '+u.origin+u.pathname);
      assert.equal(req.method(),'GET');
      const name=u.pathname.slice(new URL(base).pathname.length);
      if(name==='config.js'){
        const response=await r.fetch({url:fixture.origin+'/minuta-online-booking/config.js',maxRedirects:0});
        const config=await response.text();assert.ok(config.includes('supabaseUrl:location.origin'));
        return await r.fulfill({body:config.replace('supabaseUrl:location.origin','supabaseUrl:'+JSON.stringify(mock)),contentType:'application/javascript'});
      }
      assert.match(name,/^[a-zA-Z0-9_./-]+\.(?:html|css|js|json|svg|webmanifest|png|webp|jpg|jpeg|ico|woff2?|ttf)$/);
      assert.ok(!name.includes('..'));
      const key=name+u.search;
      if(!cache.has(key)){
        const response=await r.fetch({maxRedirects:0,timeout:45000});
        assert.equal(response.status(),200,key);
        const body=await response.body();
        if(critical.includes(name)){
          const canonical = live ? body : Buffer.from(body.toString('utf8').replace(/\r\n/g,'\n'));
          assert.equal(hash(body),hash(artifact(name)),key);console.log(key);
          files[name]={key,hash:hash(body)};
        }
        cache.set(key,{body,contentType:response.headers()['content-type']});
      }
      return await r.fulfill(cache.get(key));
    }catch(e){errors.push(e.message.slice(0,170));await r.abort().catch(()=>{});}
  });
  const panel=page.locator('#certificateDesignerPanel');
  const field=s=>panel.locator('[data-'+s+']');
  const choose=async (key,value)=>{
    const index=await field(key).evaluate((select,v)=>[...select.options].findIndex(o=>o.value===v),value);
    assert.ok(index>=0);
    await panel.locator('[data-'+key+'] + .pro-select-trigger').click();
    await page.locator('.pro-select-dialog[open] [data-option-index="'+index+'"]').click();
  };
  const snap=async label=>{await page.screenshot({path:output+label+'-'+width+'.png'});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));};
  try{
    await page.goto(base+'provider.html?section=bookings',{waitUntil:'domcontentloaded'});
    await page.fill('#loginEmail',fixture.credentials.email);await page.fill('#loginPassword',fixture.credentials.password);
    await page.click('#loginForm button[type=submit]');
    await page.waitForFunction(()=>typeof allBookings!=='undefined'&&allBookings.length&&providerSessionTrust==='verified'&&!synchronizationPromise);
    if(width<=760)await page.locator('[data-provider-view=more]:visible').first().click();
    await page.locator('button[data-provider-view=organization]:visible').first().click();
    await page.locator('[data-organization-group=sales]:visible').first().click();
    if(await page.locator('#organizationSectionNav').getAttribute('data-active-section-target')!=='certificateDesignerPanel') await page.locator('#organizationSectionNav [data-section-target=certificateDesignerPanel]').click();
    await field('canvas').waitFor();
    const shot=async n=>{await page.waitForTimeout(380);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),n);await page.screenshot({path:output+n+'-'+width+'.png'});console.log(width,n,await page.evaluate(()=>[document.documentElement.scrollWidth,scrollY]))};
    const click=async l=>width<=430?l.tap():l.click();
    const tab=async t=>click(panel.locator('[data-tab='+t+']'));
    const center=async l=>l.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.evaluate(()=>document.fonts.ready);
    const top=()=>page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
    const studio=panel.locator('[data-certificate-studio]');
    await studio.waitFor({state:'attached'});await field('phone-editor').waitFor({state:'attached'});
    const phrase='Массаж на сумму 5000 рублей';
    await click(field('mode=custom'));await field('custom-text').fill(phrase);
    await field('date').fill(date);await field('number').fill('37');await field('number').blur();
    await click(field('options').locator('summary').first());
    const save=async name=>{
     await page.waitForTimeout(450);
     console.log(width,name,await field('font').inputValue(),await field('error').textContent(),await field('download').isDisabled());
     assert.equal(await field('download').isDisabled(),false);
     const c=field('canvas');
     const data=await c.evaluate(c=>c.toDataURL());console.log('canvas',hash(data).slice(0,12));
     const dl=page.waitForEvent('download');await field('download').click();await (await dl).saveAs(output+name+width+'.png');
     console.log('export',hash(readFileSync(output+name+width+'.png')).slice(0,12));
    }

    const button=field('font-open'),choice=n=>panel.locator('[data-font-choice="'+n+'"]');
    await save('classic');await center(button);await click(button);await shot('options');
    const assertRows=async()=>{
      assert.ok(await field('font-picker').evaluate(d=>d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().top>=0&&d.getBoundingClientRect().bottom<=innerHeight+1));
      const rows=await panel.locator('[data-font-choice]').evaluateAll(els=>els.map(row=>{
        const [title,example]=row.children;
        return {name:title.textContent, sample:example.textContent, head:getComputedStyle(title).fontFamily,body:getComputedStyle(example).fontFamily,
         missing:row.hasAttribute('data-missing'),active:row.getAttribute('aria-pressed')==='true',fit:row.scrollWidth<=row.clientWidth+1};
      }));
      assert.ok(rows.length>=3);assert.equal(rows.filter(r=>r.active).length,1);
      for(const row of rows){
        assert.ok(row.fit);
        if(!row.missing) {assert.equal(row.sample,phrase);assert.ok(row.head.includes(row.name));assert.ok(row.body.includes(row.name));}
        else assert.match(row.sample,/подключите файл|Нет на устройстве/i);
      }
    };
    await assertRows();
    const missingGabriola=await choice('Gabriola').evaluate(n=>n.hasAttribute('data-missing'));
    await click(choice('Gabriola'));
    if(missingGabriola) {
      await field('font-upload').waitFor();
      await field('error').filter({hasText:/шрифт/i}).waitFor();
      assert.ok(await field('download').isDisabled());
      assert.equal(await field('font-sample').isVisible(),false);
      await center(button);await shot('unavailable');
    }else{
      await center(button);await shot('native');assert.match(await button.locator('span').evaluate(e=>getComputedStyle(e).fontFamily),/Gabriola/);
      assert.equal(await field('font-sample').textContent(),phrase);
    }
    await center(button);await click(button);await click(choice('History Pro 02'));
    await field('font-upload').waitFor();assert.ok(await field('download').isDisabled());
    await center(button);await shot('missing');
    await field('font-file').setInputFiles(resolve(root,'manrope-cyrillic-v20.woff2'));
    await field('message').filter({hasText:'Шрифт подключён'}).waitFor();
    await field('font-sample').waitFor();
    assert.equal(await field('font-sample').textContent(), phrase);
    assert.ok(await page.evaluate(()=>[...document.fonts].some(f=>f.family==='History Pro 02'&&f.status==='loaded')));
    await center(button);await shot('selected');
    assert.match(await button.locator('span').evaluate(e=>getComputedStyle(e).fontFamily),/History Pro 02/);
    await save('uploaded');
    assert.notEqual(hash(readFileSync(output+'uploaded'+width+'.png')),hash(readFileSync(output+'classic'+width+'.png')));
    await center(button);await click(button);await shot('loaded');await assertRows();
    await click(choice('Times New Roman'));
    await field('canvas').waitFor();await click(field('options').locator('summary').first());
    await top();await click(field(width<=600?'phone-editor':'layout-edit'));
    const font=studio.locator('#font');await click(font);await choice('Manrope').waitFor();await shot('studio');await assertRows();
    assert.ok(await field('font-picker').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    await click(choice('Manrope'));
    await page.waitForTimeout(300);
    assert.equal(await font.locator('span').textContent(),'Manrope');
    await shot('changed');
    await click(font);await click(choice(''));await page.waitForTimeout(300);assert.equal(await font.locator('span').textContent(),'Times New Roman');
    assert.ok(!mockCalls.includes('record_minuta_certificate_issue'));
    assert.equal(mockCalls.filter(n=>n==='list_minuta_provider_conversations_v162').length,1);
    assert.ok(refused.length<=1);
    results.push({width,missingGabriola,fontUpload:true,pngDiff:true,manrope:true,restored:true,refused});
    console.log('FLOW PASS',width)
  }catch(e){await page.screenshot({path:output+'fail-'+width+'.png'}).catch(()=>{});console.log(errors.slice(-3),e.message.slice(0,750));process.exitCode=1}finally{await page.close();assert(page.isClosed())}
 }
 console.log(output,errors.slice(0,3));assert.deepEqual(errors,[]);for(const n of critical)assert.ok(files[n],n)
}finally{
 try{await browser.close();assert(!browser.isConnected())}
 finally{await new Promise((ok,no)=>fixture.server.close(e=>e?no(e):ok()));assert.equal(fixture.server.listening,false)}
 writeFileSync(output+'result.json',JSON.stringify({sha,files,results,errors,closed:true,mutations:fixture.mutations.length}));
}
assert.deepEqual(results.map(r=>r.width),[390,1440,760,320]);
if(fixture.mutations.length) console.log('Blocked categories',fixture.mutations.map(n=>['list_minuta_provider_conversations_v162','list_minuta_support_conversations_v1','list_minuta_journal_app_developers_v234','/auth/v1/user','/functions/v1/notification-dispatcher'].indexOf(n)));
assert.equal(fixture.mutations.length,0);
