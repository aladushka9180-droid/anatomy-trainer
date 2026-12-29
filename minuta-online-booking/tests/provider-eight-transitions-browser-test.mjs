import assert from 'node:assert/strict';
import {launch} from './commerce-recovery-fixture.mjs';

process.env.NATIVE_CAPTURE_GUIDES='1';
process.env.NATIVE_CAPTURE_ADDITIONAL='1';
const {serveNativeCaptureFixture}=await import('../help/tools/native-capture-fixture.mjs');
const f=await serveNativeCaptureFixture({profileFixture:true});
const errors=[];
let browser;
try {
  browser=await launch();
  for (const width of [390,760,1440]) {
    const mobile=width<=760;
    const p=await browser.newPage({viewport:{width,height:mobile?844:900},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',locale:'ru-RU',timezoneId:'Europe/Samara'});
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
    const calls=[];
    let measure=false;
    await p.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),n=u.pathname.split('/').at(-1);
      if(u.origin!==f.origin)return r.abort();
      if(n==='user'&&req.method()!=='GET')return r.fulfill({status:405,json:{}});
      if(measure && /^\/(rest|auth|functions)\//.test(u.pathname)){
        calls.push(n);
        await new Promise(resolve=>setTimeout(resolve,220));
      }
      if(n==='get_minuta_portfolio_reviews')return r.fulfill({json:{organization_id:'33333333-3333-4333-8333-333333333333',
        actor_id:'11111111-1111-4111-8111-111111111111',role:'owner',items:[],enabled:false}});
      if(n==='get_minuta_support_capability_v1')return r.fulfill({json:{enabled:false}});
      if(measure && ['settings-nav-scroll.js','contextual-help.js'].includes(n))await new Promise(resolve=>setTimeout(resolve,210));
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
      measure=true;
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
      const check=async(view,selector,ready)=>{
        await p.evaluate(({view,selector})=>{
          const positions=window.positions=[];
          function frame(){
            if(window.positions!==positions)return;
            if(document.querySelector('#dashboard').dataset.activeView===view){
              const rect=document.querySelector(selector)?.getBoundingClientRect();
              if(view==='portfolio' && document.querySelector('#portfolioManageList>.loading-state') &&
                 getComputedStyle(document.querySelector('.provider-reviews-panel')).visibility!=='hidden')positions.push(-1);
              if(rect?.width)window.positions.push(Math.round(rect.top));
            }
            requestAnimationFrame(frame);
          }
          frame();
        },{view,selector});
        await go(view);
        await p.waitForSelector(ready);
        await p.waitForTimeout(120);
        const ys=await p.evaluate(()=>{const a=window.positions;window.positions=null;return a});
        assert.ok(ys.length>1 && Math.max(...ys)-Math.min(...ys)<=1,width+' '+view+' '+[...new Set(ys)]);
      };
      await check('clients','#clientsList','#clientsLayout .contextual-help__trigger');
      await check('notifications','.notification-queue-panel','#importantNotificationList .notification-empty:not([aria-hidden])');
      await check('settings','.settings-layout',mobile?'.settings-section-picker':'.settings-nav-scroll-shell>.provider-section-nav');
      for(let i=0;i<2;i++){
        calls.length=0;
        await check('organization','#organizationWorkspace','.of-ready');
        await p.waitForTimeout(600);
        assert.equal(calls.filter(n=>n==='get_minuta_workspace').length,1);
        assert.equal(calls.filter(n=>n==='get_minuta_shift_workspace').length,1);
        assert.ok(!calls.includes('get_minuta_payment_workspace'));
        await check('feedback-inbox','#feedbackInboxList','#feedbackInboxList:not(:empty)');
        await p.waitForSelector('#feedbackInboxLoading[hidden]',{state:'attached'});
        calls.length=0;
        await check('portfolio','#portfolioManageList','[data-portfolio-card]');
        assert.ok(await p.locator('.provider-reviews-panel').isVisible());
        assert.equal(calls.filter(n=>n==='portfolio_items').length,i?0:1);
        assert.ok(!calls.includes('get_minuta_workspace'));
        await check('bookings','.schedule-card','.schedule-card.bpp-personal');
      }
      if(!mobile){
        const refresh=p.getByRole('button',{name:'Обновить свободное время',exact:true});
        calls.length=0;
        await refresh.click();
        await p.waitForFunction(()=>!!document.querySelector('.bpp-windows:not([aria-busy])'));
        assert.ok(calls.includes('get_public_minuta_catalog_v4'),'manual refresh must bypass reuse');
        await go('services');
        calls.length=0;
        await go('bookings');
        await p.waitForTimeout(850);
        assert.ok(!calls.some(n=>/get_public_minuta_catalog_v4|provider_days_off|booking_policies|provider_schedule/.test(n)),'quick return reloaded '+calls);
      }
      await go('messages');
      await p.waitForFunction(()=>!!document.querySelector('[data-message-conversation]'));
      await p.waitForTimeout(800);
      assert.ok(calls.includes('get_minuta_provider_message_timeline_v162'));
      await go('services');
      calls.length=0;
      await p.waitForTimeout(15500);
      assert.ok(!calls.some(n=>/message_timeline|provider_conversations/.test(n)));
      await go('messages');
      await p.waitForTimeout(1100);
      assert.ok(calls.includes('list_minuta_provider_conversations_v162'));
      console.log(width,'eight transitions PASS');
    } finally { await p.close(); }
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual([...f.mutations],[]);
  assert.deepEqual([...f.unsupported],[]);
} finally { await browser?.close(); f.server.close(); }
