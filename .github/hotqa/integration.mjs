import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
const before=head===process.env.BASE,prep={tree:process.env.CASE_TREE};
import assert from 'node:assert/strict';
import {fileURLToPath,pathToFileURL} from 'node:url';
const audit={head,tree:process.env.CASE_TREE,kind,profiles:[],closed:[],pass:false};
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const launch=()=>chromium.launch({headless:true,args:[
 '--disable-background-networking','--disable-component-update','--disable-sync','--disable-quic',
 '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
 '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>;127.0.0.1'
]});

process.env.NATIVE_CAPTURE_GUIDES='1';
process.env.NATIVE_CAPTURE_ADDITIONAL='1';
process.env.NATIVE_CAPTURE_DATE='2027-01-06';
process.env.NATIVE_CAPTURE_TEAM_ENABLED='0';
const {serveNativeCaptureFixture}=await import('./served-fixture.mjs');
const f=await serveNativeCaptureFixture({profileFixture:true});
const errors=[];
const fail=(s)=>errors.push(s);
const setups=[[360,666,'native'],[320,568,'native'],[390,844,'native'],[760,900,'sage'],[1440,900,'native'],[360,640,'sage']];
let browser;
try {
  assert.match(f.origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  browser=await launch();
  for(const [width,height,mode] of setups){
    const row={width,height,mode,prefix:width+'-'+height+'-'+mode,steps:{},fail:[],omitted:[]}; audit.profiles.push(row);
    const fallback=mode.startsWith('no-'),strict=!before&&!fallback;
    const mobile=width<=760;row.theme=mode.includes('sage')?'sage':'pink-porcelain';
    const p=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',locale:'ru-RU',timezoneId:'Europe/Samara'});
    await p.context().route('**/*',route=>new URL(route.request().url()).origin===f.origin?route.continue():route.abort());
    p.setDefaultTimeout(8500);
    p.on('requestfailed',req=>{const n=new URL(req.url()).pathname.split('/').pop();if(['script','stylesheet'].includes(req.resourceType())&&!row.omitted.includes(n))fail('missing '+n)});
    await p.clock.setFixedTime(new Date('2027-01-06T10:08:00+04:00'));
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

    const date='2027-01-06', locationId='44444444-4444-4444-8444-444444444444',serviceId='55555555-5555-4555-8555-555555555555',performerId='11111111-1111-4111-8111-111111111111',org='33333333-3333-4333-8333-333333333333';
    const stamp=t=>date+'T'+t+':00+04:00';
    const {makeTestWorkspace}=await import('./pro-transport-db.mjs');
    const pg=await makeTestWorkspace(repo,{org,locationId,serviceId,performerId,date}),revision=pg.revision;
    let denied=false;
    row.mock={read:0,write:0,link:0};
    const publicOrigin='https://primetime-booking.primetime-booking-ru.workers.dev';
    const routeHot=async(r,u,n)=>{
      const req=r.request();
      if(u.origin===publicOrigin&&u.pathname==='/api/provider-public-link'&&req.method()==='GET'&&
        u.searchParams.get('performerId')===performerId&&u.searchParams.get('organizationSlug')==='minuta-hot-abcdefghijklmno'){
        row.mock.link++;
        return r.fulfill({headers:{'access-control-allow-origin':f.origin},json:{connected:true,profiles:[{locationId,hotWindowsVersion:1,shortCode:'demo',url:publicOrigin+'/r/demo'}]}});
      }
      if(u.origin!==f.origin||req.method()!=='POST'||!u.pathname.startsWith('/rest/v1/rpc/'))return r.abort();
      const body=req.postDataJSON();
      if(body.p_location!==locationId||body.p_organization!==org){fail('wrong scope');return r.abort()}
      if(n==='get_minuta_hot_workspace_v1'){
        row.mock.read++;
        if(denied)return r.fulfill({status:403,json:{code:'42501',message:'denied'}});
        return r.fulfill({json:await pg.read(body)});
      }
      row.mock.write++;fail('no writes in screen check');return r.abort();
    };
    await p.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),n=u.pathname.split('/').at(-1);
      if(u.origin===publicOrigin||['get_minuta_hot_workspace_v1','write_minuta_hot_window_v1'].includes(n))return routeHot(r,u,n);
      if(u.origin!==f.origin)return r.abort();
      if(fallback&&n==='booking-twelve.'+mode.slice(3)){row.omitted.push(n);return r.abort();}
      if(n==='book_minuta_family_v233'){errors.push('write attempted');return r.abort();}
      if(n==='provider.webmanifest')return r.fulfill({json:{}});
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
      if(row.theme==='sage')await p.evaluate(()=>{displayPreferences=normalizeDisplayPreferences({...displayPreferences,color_mode:'light',theme:'sage'});applyDisplayPreferences()});
      const click=async s=>{const b=p.locator(s);assert.equal(await b.count(),1,s);assert(await b.evaluate(e=>e.matches('button[type=button],summary,button:not([type]):not(form button)')&&!e.closest('.booking-sheet-submit-bar')),'disallowed '+s);await b.click()};
      const wait=s=>p.locator(s).first().waitFor({state:'visible'});
      const settle=async()=>{await p.evaluate(()=>document.fonts.ready.then(()=>true));await p.waitForTimeout(300)};
      const sample=async(name,sel)=>{
        row.start=name;
        await wait(sel);await settle();
        const value=await p.locator(sel).first().evaluate(el=>{
          const rect=n=>{const b=n.getBoundingClientRect();return [Math.round(b.left),Math.round(b.top),Math.round(b.right),Math.round(b.bottom)]};
          const x=rect(el),port=el.querySelector('.hw-body'),cta=el.querySelector('footer button'),a=cta&&rect(cta);
          const win=el.tagName==='DIALOG',width=innerWidth,height=innerHeight;
          const normal=el.id==='newBookingForm', parent=normal?el.closest('#bookingSheet'):el;const bad=!!(x[0]<-1||x[2]>width+1||win&&(x[1]<-1||x[3]>height+1)||a&&(a[1]<0||a[3]>height+1)||parent.scrollWidth>parent.clientWidth+1);
          return {box:x,cta:a,content:el.scrollWidth-el.clientWidth,outer:parent.scrollWidth-parent.clientWidth,screen:el.dataset.screen,inner:port&&Math.max(0,port.scrollHeight-port.clientHeight),bad};
        });
        row.steps[name]=value;
        if(value.bad||value.inner>1)row.fail.push([name,value]);
        const out=process.env.QA+'/'+row.prefix+'-'+name+'.png';
        await p.screenshot({path:out,animations:'disabled'});value.sha256=crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
      };
      row.start='verified';
      await p.evaluate(()=>{setCalendarView('day');selectScheduleDate('2027-01-06')});
      await settle();
      if(!before)await p.waitForFunction(()=>document.getElementById('openHotWindows')?.hidden===false);
      const hw='dialog.hw34[open]',by=k=>hw+' [data-hw="'+k+'"]',show=s=>hw+'[data-screen="'+s+'"]';
      assert(await p.evaluate(()=>minutaHotSchedule.choose('13:00',selectedDate,()=>{throw Error('wrong path')})));
      await click('.hw-choice[open] button:nth-of-type(2)');await wait(show('active'));await wait(by('share'));
      await sample('active',hw);
      await p.evaluate(()=>{window.open=(...args)=>{window.previewArgs=args}});
      await click(by('preview'));
      assert.deepEqual(await p.evaluate(()=>window.previewArgs),[publicOrigin+'/r/demo?hot='+pg.now.savedId,'_blank','noopener,noreferrer']);
      await click(by('share'));await wait(show('share'));assert(await p.isVisible(by('wait')));
      row.start='story';
      const [asset]=await Promise.all([p.waitForEvent('download'),click(by('story'))]);
      const name=process.env.QA+'/'+row.prefix+'-story.png';
      assert.equal(asset.suggestedFilename(),'eldion-2027-01-06.png');
      await asset.saveAs(name);await asset.delete();
      const png=fs.readFileSync(name);
      assert.equal(png.readUInt32BE(16),1080);assert.equal(png.readUInt32BE(20),1920);
      row.steps.story={sha256:crypto.createHash('sha256').update(png).digest('hex')};
      await click(by('back'));await wait(show('active'));await click(by('back'));await wait(show('list'));
      await sample('list',hw);
      assert((await p.innerText(hw)).includes('Активные · 1'));
      assert.deepEqual(await p.locator('.hw-archive').evaluate(d=>[d.open,d.hidden]),[false,false]);
      await click('.hw-archive summary');await sample('archive',hw);
      await click(by('offer-1'));await wait(show('active'));
      assert.equal(await p.locator(by('share')+','+by('remove')+','+by('preview')).count(),0);
      await click(by('back'));await click(by('stats'));await sample('stats',show('stats'));
      assert.match(await p.innerText(hw),/0 из 2 · 0%/);
      await click(by('back'));await click(by('settings'));await sample('settings',show('settings'));
      assert.match(await p.innerText(hw),/Списание бонусов онлайн недоступно/);
      assert.equal(await p.locator('[data-hw-field=bonuses]').count(),0);
      await p.clock.setFixedTime(new Date('2027-01-06T12:29:58+04:00'));
      await p.evaluate(()=>minutaHotSchedule.refresh(true));await click(by('back'));
      await click('.hw-archive summary');await p.locator(by('offer-1')).focus();
      const count=row.mock.read;
      await p.clock.setFixedTime(new Date('2027-01-06T12:30:01+04:00'));
      await p.waitForFunction(()=>document.querySelector('.hw-archive summary')?.textContent.endsWith('· 2')&&!document.querySelector('.hw34-badge'));
      assert.equal(row.mock.read,count);
      assert.equal(await p.evaluate(()=>document.activeElement?.dataset.hw),'offer-1');
      assert(await p.locator('.hw-archive').evaluate(d=>d.open));
      await sample('expired',hw);
      assert.match(await p.innerText(hw),/Срок истёк/);
      assert.equal(row.mock.write,0);assert.equal(row.mock.link,1);
      assert.deepEqual(errors,[]);assert.deepEqual(f.mutations,[]);
      row.complete=true;
    }catch(error){
      row.error=String(error).slice(0,320);console.log('phase',row.mock,row.steps,errors,await p.evaluate(()=>({has:!!globalThis.minutaHotSchedule,ready:typeof writesAllowed!=='undefined'&&writesAllowed,screen:document.querySelector('.hw34[open]')?.dataset.screen,stage:!!document.querySelector('[data-create-booking-at]')})).catch(()=>null));
      if(!p.isClosed())await p.screenshot({path:process.env.QA+'/'+row.prefix+'-stop.png'}).catch(()=>{});
      console.log('STOP',row.prefix,row.start,row.error); throw error;
    }finally{
      await p.close();assert(p.isClosed());await pg.close();row.dbClosed=true;audit.closed.push(row.prefix);
      console.log('summary',row.prefix,JSON.stringify(row.fail),Object.keys(row.steps).length);
    }
  }
  audit.errors=errors;audit.sources=Object.keys(f.sourceHashes).length;audit.mutations=f.mutations;
  for(const name of ['provider.html','provider.js','provider-schedule-minimal.css',...(!before?['hot-windows.js','hot-windows.css','hot-windows-provider.js','hot-windows-provider.css']:[])])assert(f.sourceHashes[name],name);
  for(const [name,sha] of Object.entries(f.sourceHashes))assert.equal(sha,crypto.createHash('sha256').update(fs.readFileSync(repo+'/minuta-online-booking/'+name)).digest('hex'));
  assert(audit.profiles.every(row=>!row.fail.length),'geometry');
  audit.pass=true;
}finally{
  try{await browser?.close();assert(browser&&!browser.isConnected());audit.closed.push('browser')}
  finally{
    await new Promise((ok,no)=>f.server.close(e=>e?no(e):ok()));assert.equal(f.server.listening,false);audit.closed.push('listener');
    audit.terminationConfirmed=audit.closed.length===audit.profiles.length+2;
    audit.pass=!!(audit.pass&&audit.terminationConfirmed);
    fs.writeFileSync(process.env.QA+'/result.json',JSON.stringify(audit));console.log('closed',audit.terminationConfirmed,'pass',audit.pass);
  }
}
