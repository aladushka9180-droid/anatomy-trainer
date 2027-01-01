import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const pub=kind==='public';
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"3ddfb2c77537bcbf87dc0f98db5d6602072253bf69e0d018fc8fbeffb8cca428".replace(' ',''));
const prep=JSON.parse(expected),proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,1214);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,343);
check.deepEqual(proof.files,prep.files);check.deepEqual(proof.aliases,prep.aliases);
for(const [n,p] of Object.entries(proof.files)){check(!n.includes('..')&&!path.isAbsolute(n)&&n!=='config.js');const b=fs.readFileSync((pub?dir+'/published/':repo+'/minuta-online-booking/')+n);check.equal(b.length,p.bytes);check.equal(hash(b),p.sha256)}
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
check.equal(head,prep.head);
if(command==='--check'){console.log('manifest pinned',head);process.exit(0)}
check.equal(command,'--run');
const audit={head,tree:prep.tree,kind,profiles:[],closed:[],pass:false};
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const launch=()=>chromium.launch({headless:true,args:[
 '--disable-background-networking','--disable-component-update','--disable-sync','--disable-quic',
 '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
 '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>;127.0.0.1'
]});

process.env.NATIVE_CAPTURE_GUIDES='1';
process.env.NATIVE_CAPTURE_ADDITIONAL='1';
const {serveNativeCaptureFixture}=await import('./served-fixture.mjs');
const f=await serveNativeCaptureFixture({profileFixture:true});
const errors=[];
let changes=[],replayed;
let offline=false;
let conflict=false;
const [request]=f.server.listeners('request');
f.server.removeListener('request',request);
f.server.on('request',(req,res)=>{
  const u=new URL(req.url,'http://localhost');
  const name=u.pathname.split('/').pop();
  if (offline) {req.socket.destroy();return;}
  if ((req.method==='PATCH' && ['services','provider_schedule'].includes(name)) ||
    (req.method==='POST' && ['create_minuta_offline_client','reschedule_minuta_provider_booking_v143'].includes(name))) {
    let data='';
    req.on('data',v=>data+=v);
    req.on('end',()=>{
      changes.push(name);
      if(changes.length===4) replayed();
      const body=JSON.parse(data);
      const value=name==='create_minuta_offline_client'?{request_id:body.p_request,organization_id:body.p_organization}
        :name==='reschedule_minuta_provider_booking_v143'?{booking_id:body.p_booking,performer_id:'11111111-1111-4111-8111-111111111111',booking_date:body.p_date,booking_time:body.p_time}
        :name==='services' && conflict?[]:[body];
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));
    });
    return;
  }
  if(req.url.split('?')[0].endsWith('/provider.webmanifest')) {
    res.writeHead(200,{'content-type':'application/manifest+json'});
    res.end('{}');
  } else {
    const write=res.writeHead.bind(res);
    res.writeHead=(status,headers)=>{
      if(headers?.['Content-Security-Policy']) headers['Content-Security-Policy']=headers['Content-Security-Policy'].replace("worker-src 'none'","worker-src 'self'");
      return write(status,headers);
    };
    request(req,res);
  }
});
let browser;
try {
  assert.match(f.origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  browser=await launch();
  for (const width of [390,760,1440]) {
    const mobile=width<=760;
    const p=await browser.newPage({viewport:{width,height:mobile?844:900},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'allow',locale:'ru-RU',timezoneId:'Europe/Samara'});
    await p.context().route('**/*',route=>new URL(route.request().url()).origin===f.origin?route.continue():route.abort());
    p.setDefaultTimeout(12000);
    p.on('requestfailed',req=>{if(offline && ['script','stylesheet'].includes(req.resourceType()))errors.push('missing '+new URL(req.url()).pathname.split('/').pop());});
    p.on('pageerror',error=>errors.push(error.message));
    // Acknowledge only the local fixture's subscriptions. Never connect to a real channel.
    await p.context().routeWebSocket('**/*',ws=>{
      const u=new URL(ws.url());
      if(u.host!==new URL(f.origin).host||u.pathname!=='/realtime/v1/websocket'){return ws.close()}
      ws.onMessage(bytes=>{
        let value;try{value=JSON.parse(bytes.toString())}catch{return ws.close()}
        const tuple=Array.isArray(value),event=tuple?value[3]:value.event;
        if(!['phx_join','phx_leave','heartbeat','access_token'].includes(event))return ws.close();
        if(event==='access_token')return;
        const joinPayload=tuple?value[4]:value.payload;
        const payload={status:'ok',response:event==='phx_join'?{postgres_changes:(joinPayload?.config?.postgres_changes||[]).map((binding,index)=>({...binding,id:index+1}))}:{}};
        ws.send(JSON.stringify(tuple?[value[0],value[1],value[2],'phx_reply',payload]:{ref:value.ref,topic:value.topic,event:'phx_reply',payload}));
      });
    });

    await p.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),n=u.pathname.split('/').at(-1);
      if(u.origin!==f.origin)return r.abort();
      if(n==='user'&&req.method()!=='GET')return r.fulfill({status:405,json:{}});
      if(n==='get_minuta_portfolio_reviews')return r.fulfill({json:{organization_id:'33333333-3333-4333-8333-333333333333',
        actor_id:'11111111-1111-4111-8111-111111111111',role:'owner',items:[],enabled:false}});
      if(n==='get_minuta_support_capability_v1')return r.fulfill({json:{enabled:false}});
      return r.continue();
    });
    try {
      await p.goto(f.origin+'/minuta-online-booking/provider.html?section=bookings');
      await p.fill('#loginEmail',f.credentials.email);
      await p.fill('#loginPassword',f.credentials.password);
      await p.click('#loginForm button[type=submit]');
      await p.waitForFunction(()=>typeof bookingCreationReady!=='undefined'&&bookingCreationReady&&
        providerSessionTrust==='verified'&&!synchronizationPromise);
      await p.waitForTimeout(1000);
      await p.evaluate(async()=>{
        const version=new URL(document.querySelector('script[src^="provider.js?"]').src).searchParams.get('v');
        await navigator.serviceWorker.register('./sw.js?v='+version);
        const {active}=await navigator.serviceWorker.ready;
        await new Promise((resolve,reject)=>{
          const channel=new MessageChannel();
          const timer=setTimeout(()=>reject(Error('warmup timeout')),25000);
          channel.port1.onmessage=({data})=>{
            clearTimeout(timer);channel.port1.close();
            if(data.finished)resolve();else reject(Error('warmup failed'));
          };
          active.postMessage({type:'warm-provider-features'},[channel.port2]);
        });
      });
      console.log('assets',await p.evaluate(async()=>[document.scripts.length,(await (await caches.open((await caches.keys())[0])).keys()).length]));
      await p.waitForFunction(async()=>{
        const assets=[...document.querySelectorAll('script[src],link[rel=stylesheet]')].map(el=>el.src||el.href);
        const matched=await Promise.all(assets.map(async url=>!!(await caches.match(url))));
        return assets.length>50 && matched.every(Boolean);
      },null,{timeout:25000,polling:500});
      await p.waitForFunction(async()=>{
        const data=(await readProviderCache('workspace-read-v2'))?.data;
        return !!data?.panels.organization && !!data?.panels.messages;
      });
      console.log(width,'warm',await p.evaluate(()=>[writesAllowed,offlineBookingInputsReady,offlineBookingAccessReady,ownServices.length]));

      const go=async view=>{
        const button=(nav,v)=>p.locator(nav+' [data-provider-view="'+v+'"]:visible').last();
        if(!mobile)await button('.provider-nav',view).click();
        else if(await button('.provider-mobile-nav',view).count())await button('.provider-mobile-nav',view).tap();
        else {
          await button('.provider-mobile-nav','more').tap();
          await button('.mobile-more-grid',view).tap();
        }
        await p.waitForSelector('#dashboard[data-active-view="'+view+'"]');
      };
      changes=[];offline=true;conflict=width===760;await p.context().setOffline(true);
      await go('organization');
      await p.waitForSelector('#organizationWorkspace .of-count');
      const shot=async tag=>{if(process.env.QA)await p.screenshot({path:process.env.QA+'/'+tag+width+'.png'})};
      await shot('organization');
      const open=async view=>{
        await p.evaluate(view=>setProviderView(view,{focusHeading:false}),view);
        const pane=p.locator('[data-provider-panel="'+view+'"]');
        await pane.waitFor({timeout:4000});
        await p.waitForTimeout(400);
        return pane;
      };
      const queued=async n=>p.waitForFunction(n=>globalThis.offlineWorkspace?.count()===n,n,{timeout:4000});
      await open('bookings');
      await p.evaluate(()=>openBookingEditor('77777777-7777-4777-8777-777777777777'));
      await p.locator('[data-edit-booking-hour]').first().click();
      await p.locator('[data-edit-booking-time]').first().click();
      await shot('move');
      await p.locator('#bookingEditForm button[type=submit]').click();
      await queued(1);
      await open('clients');
      await p.locator('#clientDirectoryTools summary').first().click();
      await p.getByRole('button',{name:'Добавить клиента',exact:true}).click();
      await p.fill('#offlineContactName','Пример');
      await p.fill('#offlineContactPhone','70000000005');
      await p.locator('#offlineContactForm button[type=submit]').click();
      await queued(2);
      await open('services');
      await p.locator('[data-edit-service]:visible').first().click();
      await p.fill('#editServicePrice','3499');
      await p.locator('#serviceEditForm').evaluate(async form=>{
        const el=form.closest('#bookingSheet');if(!el||el.hidden)throw Error('missing price sheet');
        const motion=el.getAnimations({subtree:true}).filter(a=>a.playState==='running'&&Number.isFinite(a.effect?.getComputedTiming()?.endTime));
        await Promise.allSettled(motion.map(a=>a.finished));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      });
      const rect=await p.locator('#editServicePrice').boundingBox();
      assert(rect&&rect.x>=0&&rect.x+rect.width<=width&&rect.y>=0&&rect.y+rect.height<=p.viewportSize().height,'price inside viewport');
      await shot('service-edit');
      await p.locator('#serviceEditForm button[type=submit]').click();
      await queued(3);
      await open('schedule');
      await p.evaluate(()=>{
        const field=document.querySelector('[data-schedule-day="1"] [data-schedule-start]');
        field.value='09:30';field.dispatchEvent(new Event('change',{bubbles:true}));
      });
      await p.locator('#saveSchedule').click();await queued(4);
      console.log(width,'native forms queued',await p.evaluate(()=>globalThis.offlineWorkspace.count()));
      const shell=await p.reload({waitUntil:'domcontentloaded'});
      assert.equal(shell.fromServiceWorker(),true);
      await p.waitForFunction(()=>typeof providerSessionTrust!=='undefined' && providerSessionTrust==='cached' && document.querySelector('#dashboard:not([hidden])'));
      await queued(4);
      const failures=[];
      const visible={organization:'#organizationWorkspace .of-count',messages:'[data-message-total]',
        'feedback-inbox':'.feedback-inbox-card',waitlist:'.waitlist-provider-card',portfolio:'.portfolio-card',
        services:'[data-edit-service]',clients:'#clientSearch',schedule:'#scheduleQuickStart'};
      for (const v of ['organization','messages','feedback-inbox','waitlist','portfolio','clients','bookings','services','schedule','notifications','analytics','settings']){
        const pane=await open(v);
        assert.equal(await pane.locator('.provider-local-copy').count(),0);
        await shot('cold-'+v);
        const text=await pane.innerText();
        console.log(width,v,text.slice(0,82).replaceAll('\n',' '));
        try {
        if(v==='notifications')assert.doesNotMatch(text,/Загружаем события/);
        if(v==='settings')assert.ok(await pane.locator('.settings-smart-search:visible').count(),'settings search');
        if(v==='analytics')assert.equal(await pane.locator('[data-local-finance] .finance-center__metric:visible').count(),2);
        if(v==='organization')for(const group of ['finance','sales'])assert.ok(await pane.locator('[data-organization-group="'+group+'"]:visible').count(),group);
        if(visible[v])assert.ok(await pane.locator(visible[v]).count(),v+' lost its native controls');
        if(v==='organization') assert.match(text,/Учебный кабинет/);
        if(v==='messages') assert.match(text,/Клиент примера А/);
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),v);
        }catch(error){
          failures.push(error.message);
          console.log(v,await p.evaluate(()=>{
            const api=globalThis.offlineWorkspace,view=document.querySelector('#dashboard').dataset.activeView;
            return [view,api.offline(),typeof MinutaOfflineViews,typeof MinutaProviderMessages,typeof MinutaMessagesCore,!!providerMessagesController,api.panelData(view)?.length];
          }));
        }
      }
      assert.deepEqual(failures,[]);
      await p.locator('#syncState').click();
      await p.locator('#connectionLogDialog').getByText('Ожидают отправки · 4',{exact:false}).waitFor();
      await shot('queue');
      await p.evaluate(()=>document.querySelector('#connectionLogDialog').close());
      if(width===390){
        const messages=await open('messages');
        assert.match(await messages.innerText(),/Клиент примера А/);
        await p.evaluate(()=>window.dispatchEvent(new CustomEvent('minuta:provider-session-reset')));
        assert.doesNotMatch(await messages.textContent(),/Клиент примера А/);
        assert.equal(await messages.locator('.message-center-shell').count(),0);
        console.log('offline session reset cleared dialog');
        assert.ok((await p.reload({waitUntil:'domcontentloaded'})).fromServiceWorker());
        await queued(4);
        await open('settings');
      }
      assert.equal(changes.length,0);
      const writes=new Promise(resolve=>{replayed=resolve;});
      offline=false;
      await p.context().setOffline(false);
      let timeout;
      try {
        await Promise.race([writes,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Missing automatic replay')),15000);})]);
      } finally {clearTimeout(timeout);}
      await p.waitForFunction(()=>providerSessionTrust==='verified' && writesAllowed && !synchronizationPromise);

      await p.waitForFunction(async()=>{
        const org=organizationController.getActiveOrganization()?.id;
        if (!org) return false;
        const q=(await reliability.get('provider-offline-edits-v1:'+currentUser.id+':'+org))?.data;
        return Boolean(q && !q.some(i=>i.status==='pending'));
      });
      await queued(conflict?1:0);
      const remaining=await p.evaluate(async()=>{
        const org=(await readProviderCache('workspace-read-v2')).data.org;
        return (await reliability.get('provider-offline-edits-v1:'+currentUser.id+':'+org)).data.map(i=>i.status);
      });
      assert.deepEqual(remaining,conflict?['conflict']:[]);
      console.log('flushed',changes);
      assert.deepEqual(changes.sort(),['create_minuta_offline_client','provider_schedule','reschedule_minuta_provider_booking_v143','services']);
      assert.equal(await p.locator('#providerMessagesRoot').getByText('Клиент примера А',{exact:true}).count(),0,'stale offline dialog after reconnect');
      if(conflict) assert.match(await p.locator('#connectionLogDialog').textContent(),/Требуют проверки/);
      audit.profiles.push({width,changes:[...changes],conflict,remaining});
    } catch(e) {
      await p.screenshot({path:(process.env.QA||'.')+'/error-'+width+'.png'});
      console.log(changes,errors.slice(0,5),await p.evaluate(()=>document.body.innerText.slice(0,300)).catch(()=>''));
      throw e;
    }
    finally {await p.close();assert(p.isClosed());audit.closed.push('page')}
  }
  assert.deepEqual(errors,[]);
  for (const n of ['provider.html','provider.js','sw.js','booking-twelve.js','booking-twelve.css','provider-offline.js','provider-offline.css','provider-offline-views.js','reliability.js','organization.js','organization-flow.js','provider-messages-center.js'])assert.equal(f.sourceHashes[n],proof.files[n].sha256,n);
  for (const [k,v] of Object.entries(f.sourceHashes))assert.equal(v,proof.files[k]?.sha256,'unverified fixture source');
  console.log('verified source count',Object.keys(f.sourceHashes).length);
  audit.sources=Object.keys(f.sourceHashes).length; audit.pass=true;
} finally {
  try {
    await browser?.close();assert(browser&&!browser.isConnected());audit.closed.push('browser');
    await new Promise((ok,no)=>f.server.close(e=>e?no(e):ok()));assert.equal(f.server.listening,false);audit.closed.push('listener');
    audit.terminationConfirmed=audit.closed.length===5;
  } finally {audit.pass=Boolean(audit.pass&&audit.terminationConfirmed);fs.writeFileSync(process.env.QA+'/result.json',JSON.stringify(audit));console.log(JSON.stringify(audit))}
}
