import assert from 'node:assert/strict';
import {launch} from './commerce-recovery-fixture.mjs';

process.env.NATIVE_CAPTURE_GUIDES='1';
process.env.NATIVE_CAPTURE_ADDITIONAL='1';
const {serveNativeCaptureFixture}=await import('../help/tools/native-capture-fixture.mjs');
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
  browser=await launch();
  for (const width of [390,760,1440]) {
    const mobile=width<=760;
    const p=await browser.newPage({viewport:{width,height:mobile?844:900},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'allow',locale:'ru-RU',timezoneId:'Europe/Samara'});
    p.setDefaultTimeout(12000);
    p.on('pageerror',error=>errors.push(error.message));
    // Acknowledge only the local fixture's subscriptions. Never connect to a real channel.
    await p.routeWebSocket('**/*',ws=>{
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
        await navigator.serviceWorker.ready;
        navigator.serviceWorker.controller?.postMessage({type:'warm-provider-features'});
      });
      await p.waitForFunction(async()=>{
        const assets=[...document.querySelectorAll('script[src],link[rel=stylesheet]')].map(el=>el.src||el.href);
        const matched=await Promise.all(assets.map(async url=>!!(await caches.match(url))));
        return matched.every(Boolean);
      },null,{timeout:25000,polling:500});
      await p.waitForFunction(async()=>!!(await readProviderCache('workspace-read-v1'))?.data.panels.analytics);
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
      await p.waitForSelector('.provider-local-copy h3');
      const shot=async tag=>{if(process.env.QA)await p.screenshot({path:process.env.QA+'/'+tag+width+'.png'})};
      await shot('organization');
      const open=async view=>{
        await p.evaluate(view=>setProviderView(view),view);
        const box=p.locator('[data-provider-panel="'+view+'"] .provider-local-copy');
        await box.waitFor({timeout:3000});
        return box;
      };
      const edit=async(view,name,value)=>{
        const box=await open(view);
        await box.locator('summary').last().click({timeout:3000});
        await box.locator('[name="'+name+'"]').fill(value,{timeout:3000});
        await shot(view);
        await box.locator('button[type=submit]').click();
        await box.getByText('Ожидают отправки',{exact:false}).waitFor({timeout:3000});
      };
      await edit('bookings','time','12:00');
      const clients=await open('clients');
      await clients.locator('summary').last().click();
      await clients.locator('[name=name]').fill('Пример');
      await clients.locator('[name=phone]').fill('70000000005');
      await clients.locator('button[type=submit]').click();
      await edit('services','price','3499');
      await edit('schedule','start','09:30');
      console.log('queue',await p.evaluate(async()=> (await reliability.get('provider-offline-edits-v1:'+currentUser.id+':'+(await readProviderCache('workspace-read-v1')).data.org))?.data.map(i=>i.type)));
      const shell=await p.reload({waitUntil:'domcontentloaded'});
      assert.equal(shell.fromServiceWorker(),true);
      await p.waitForFunction(()=>typeof providerSessionTrust!=='undefined' && providerSessionTrust==='cached' && document.querySelector('#dashboard:not([hidden])'));
      await p.waitForFunction(()=>document.querySelector('.provider-local-copy')?.innerText.includes('Ожидают отправки · 4'));
      for (const v of ['bookings','clients','schedule','services','analytics','organization','waitlist','messages','portfolio','notifications','settings','feedback-inbox']){
        const box=await open(v);
        assert.match(await box.innerText(),/Ожидают отправки · 4/);
        assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),v);
        if (v==='organization') assert.match(await box.innerText(),/Сотрудники · 2/);
        await shot('cold-'+v);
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
      await p.waitForFunction(()=>!document.querySelector('.provider-view.active .provider-local-copy')?.innerText.includes('Ожидают отправки · 4'));
      const remaining=await p.evaluate(async()=>{
        const org=(await readProviderCache('workspace-read-v1')).data.org;
        return (await reliability.get('provider-offline-edits-v1:'+currentUser.id+':'+org)).data.map(i=>i.status);
      });
      assert.deepEqual(remaining,conflict?['conflict']:[]);
      console.log('flushed',changes);
      assert.deepEqual(changes.sort(),['create_minuta_offline_client','provider_schedule','reschedule_minuta_provider_booking_v143','services']);
      if(conflict) await p.getByText('Требуют проверки',{exact:false}).first().waitFor();
    } catch(e) {
      console.log(changes,errors.slice(0,5),await p.evaluate(()=>document.body.innerText.slice(0,300)).catch(()=>''));
      throw e;
    }
    finally {await p.close()}
  }
  assert.deepEqual(errors,[]);
} finally {await browser?.close(); f.server.close()}
