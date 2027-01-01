import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const launch=()=>chromium.launch({channel:"chromium",headless:true,args:[
 '--disable-background-networking','--disable-component-update','--disable-sync','--disable-quic',
 '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
 '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>;127.0.0.1'
]});

process.env.NATIVE_CAPTURE_GUIDES='1';
process.env.NATIVE_CAPTURE_ADDITIONAL='1';
const {serveNativeCaptureFixture}=await import('../help/tools/native-capture-fixture.mjs');
const f=await serveNativeCaptureFixture({profileFixture:true});
const errors=[];
let offline=false,booking,context;
const created=[],paths=[];
const uid='11111111-1111-4111-8111-111111111111',org='33333333-3333-4333-8333-333333333333';
const [request]=f.server.listeners('request');
f.server.removeListener('request',request);
f.server.on('request',(req,res)=>{
  const u=new URL(req.url,f.origin),name=u.pathname.split('/').pop();
  const reply=data=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(u.origin!==f.origin || req.headers.host!==new URL(f.origin).host || offline){req.socket.destroy();return;}
  if(!context?.pages().length)paths.push(name);
  if(['provider_book_appointment','book_flexible_appointment_v180','book_appointment'].includes(name)){
    const windows=context.pages().length;
    let input='';
    req.on('data',v=>input+=v);req.on('end',()=>{
      const args=JSON.parse(input);
      created.push({request:args.p_request_id,name,windows});
      booking={id:'99999999-9999-4999-8999-999999999999',performer_id:uid,organization_id:org,
        service_id:args.p_service,booking_date:args.p_date,booking_time:args.p_time,
        client_name:args.p_client_name,client_phone:args.p_client_phone,
        request_id:args.p_request_id,status:'confirmed',duration_minutes:60,color_key:'default'};
      reply({request_id:booking.request_id,booking_id:booking.id,result_code:'ok'});
    });return;
  }
  if(name==='logout' && req.method==='POST')return reply({});
  if(name==='set_booking_color')return reply(true);
  if(name==='bookings' && booking && u.searchParams.has('request_id'))return reply([booking]);
  if(name==='provider.webmanifest'){res.writeHead(200,{'Content-Type':'application/manifest+json'});res.end('{}');return;}
  const journal=name==='bookings' && booking && req.method==='GET' && u.searchParams.has('performer_id') && u.searchParams.get('order')==='id.asc' && !u.searchParams.has('id');
  const write=res.writeHead.bind(res),end=res.end.bind(res);
  res.writeHead=(status,headers)=>{
    if(headers?.['Content-Security-Policy'])headers['Content-Security-Policy']=headers['Content-Security-Policy']
      .replace("worker-src 'none'","worker-src 'self'").replace(/ https:\/\/[^;]+/g,'');
    if(journal){
      const size=Number(String(res.getHeader('Content-Range')).split('/').pop())+1;
      res.setHeader('Content-Range','0-'+(size-1)+'/'+size);
    }
    return write(status,headers);
  };
  res.end=body=>{
    if(journal && String(body).startsWith('[')){
      const entries=JSON.parse(body);
      assert.ok(u.searchParams.get('select').split(',').includes('performer_id'));
      entries.push(booking);entries.sort((a,b)=>a.id.localeCompare(b.id));body=JSON.stringify(entries);
    }
    return end(body);
  };
  request(req,res);
});
let browser;
try {
  assert.match(f.origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  browser=await launch();
  context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'allow',locale:'ru-RU',timezoneId:'Europe/Samara'});
  const p=await context.newPage();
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

    await context.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),n=u.pathname.split('/').at(-1);
      if(u.origin!==f.origin)return r.abort();
      if(n==='user'&&req.method()!=='GET')return r.fulfill({status:405,json:{}});
      if(n==='get_minuta_portfolio_reviews')return r.fulfill({json:{organization_id:'33333333-3333-4333-8333-333333333333',
        actor_id:'11111111-1111-4111-8111-111111111111',role:'owner',items:[],enabled:false}});
      if(n==='get_minuta_support_capability_v1')return r.fulfill({json:{enabled:false}});
      return r.continue();
    });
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

  const base=f.origin+'/minuta-online-booking/';
  const info=await p.evaluate(async()=>[!!providerAuthStorageMode,!!navigator.serviceWorker.controller,!!(await navigator.serviceWorker.ready).sync,!!offlineWorkspace.scope()]);
  console.log('mode, controller, sync, scoped',info);
  assert.deepEqual(info,[true,true,true,true]);
  const version=await p.evaluate(()=>new URL(document.querySelector('script[src^="provider.js?"]').src).searchParams.get('v'));
  assert.ok(version);
  const links=async(page,consumer)=>{
    const tags=await page.evaluate(()=>[...document.scripts].map(s=>s.getAttribute('src')));
    const pos=tags.indexOf('provider-bg-auth.js?v='+version);
    assert.ok(pos>=0 && pos<tags.indexOf(consumer+'.js?v='+version),consumer+' script order');
  };
  await links(p,'provider');
  const consumers=async()=>{
    const tabs=[];
    for(const [entry,endpoint] of [['waitlist-offer-provider','/auth/v1/user'],['support','/rpc/get_minuta_support_capability_v1']]){
      const extra=await context.newPage();
      extra.on('pageerror',error=>errors.push(error.message));
      await Promise.all([extra.waitForRequest(req=>new URL(req.url()).pathname.endsWith(endpoint),{timeout:10000}),
        extra.goto(base+entry+'.html',{waitUntil:'domcontentloaded'})]);
      await links(extra,entry==='support'?'support-console':entry);
      tabs.push(extra);
    }
    return tabs;
  };
  for(const extra of await consumers())await extra.close();
  offline=true;await context.setOffline(true);
  const queued=await p.evaluate(async()=>{
    const service=ownServices.find(row=>row.active);
    const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const result=await queueOfflineBooking({clientName:'Учебный пример',clientPhone:'70000000005',serviceId:service.id,serviceName:service.name,date,time:'13:15',durationMinutes:60});
    const item=offlineBookingQueue.at(-1);
    return {ok:result.ok,id:item?.id,bound:!!item?.background,tags:await (await navigator.serviceWorker.ready).sync.getTags()};
  });
  assert.ok(queued.ok && queued.bound);
  assert.ok(queued.tags.includes('minuta-pro-create-v1'));
  console.log('sync registration',queued.tags);
  assert.equal(created.length,0);
  const worker=context.serviceWorkers()[0];
  await p.close();assert.equal(context.pages().length,0);
  offline=false;await context.setOffline(false);
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  for(let i=0;i<40&&!created.length;i++)await pause(250);
  const natural=created.length>0;
  console.log('browser-fired',natural,'windows',context.pages().length,'closed requests',paths.slice(-9));
  if(!natural){
    if(process.env.ALLOW_SYNTHETIC_SYNC!=='1')throw Error('No browser-dispatched sync event');
    console.log('synthetic worker event, not a browser-fired result');
    await worker.evaluate(async()=>{
      const e=new Event('sync');e.tag='minuta-pro-create-v1';let promise;
      e.waitUntil=work=>promise=work;self.dispatchEvent(e);if(!promise)throw Error('missing handler');await promise;
    });
  }
  assert.deepEqual(created,[{request:queued.id,name:'provider_book_appointment',windows:0}]);
  await worker.evaluate(async()=>{
    const key='minuta-offline-bookings-v1:11111111-1111-4111-8111-111111111111';
    for(let i=0;i<40;i++){
      const data=(await self.MinutaReliability.get(key))?.data;
      if(data?.[0]?.backgroundState==='created')return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('missing durable acknowledgement');
  });
  const reopened=await context.newPage();reopened.on('pageerror',e=>errors.push(e.message));
  await reopened.goto(base+'provider.html?section=bookings');
  await reopened.waitForFunction(()=>typeof providerSessionTrust!=='undefined' && providerSessionTrust==='verified' && !synchronizationPromise && bookingCreationReady,null,{timeout:16000});
  await reopened.evaluate(()=>flushOfflineBookings());
  assert.equal(created.length,1);
  assert.equal(await reopened.evaluate(()=>offlineBookingQueue.filter(i=>i.status==='pending'||i.backgroundState).length),0);
  const [offer,support]=await consumers();
  reopened.on('dialog',dialog=>dialog.accept());
  await reopened.evaluate(()=>logout());
  await support.waitForFunction(()=>document.querySelector('#supportMessagesRoot')?.textContent.includes('Сессия изменилась'),null,{timeout:10000});
  await offer.waitForFunction(()=>document.getElementById('employeeError').textContent.includes('Сессия изменилась') && document.getElementById('employeeCreateOffer').disabled,null,{timeout:10000});
  for(const tab of [offer,support,reopened]){
    assert.equal(await tab.evaluate(async()=>{
      const cfg=MinutaBookingBackground.page(MINUTA_CONFIG.supabaseUrl);
      return cfg?await cfg.storage.getItem(cfg.storageKey)===null:true;
    }),true);
    await tab.close();
  }
  assert.equal(created.length,1);
  assert.deepEqual(errors,[]);
  console.log('PASS single creation, acknowledged after reopen, native =',natural);
} catch(error){
  console.log('failed stage',paths.slice(-10),'send count',created.length,'page errors',errors.length);
  throw error;
} finally {
  await browser?.close();
  console.log('closed',!browser?.isConnected());
  await new Promise(resolve=>f.server.close(resolve));
  console.log('server closed',!f.server.listening);
}
