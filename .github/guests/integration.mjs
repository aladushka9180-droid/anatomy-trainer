import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const before=head==='8d6414d1b1cebf534fddd9f3c93f33f153c50e9b';
const pub=kind==='public';
let prep,proof;
{
const dir=path.join(path.dirname(fileURLToPath(import.meta.url)),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"f61287308331c94845a603901c20b4b1c0363502197b50e83fd7f680866106f5".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,before?1228:1229);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,380);
check.deepEqual(proof.files,prep.files);check.deepEqual(proof.aliases,prep.aliases);
for(const [n,p] of Object.entries(proof.files)){check(!n.includes('..')&&!path.isAbsolute(n)&&n!=='config.js');const b=fs.readFileSync((pub?dir+'/published/':repo+'/minuta-online-booking/')+n);check.equal(b.length,p.bytes);check.equal(hash(b),p.sha256)}
check.equal(head,prep.head);
if(command==='--check'){console.log('manifest pinned',head);process.exit(0)}
check.equal(command,'--run');
}
import assert from 'node:assert/strict';
import {fileURLToPath,pathToFileURL} from 'node:url';
const audit={head,tree:prep.tree,kind,profiles:[],closed:[],pass:false};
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
    await p.addInitScript(()=>{
      window.testPicker={native:0,calls:0,web:0,ids:[],answer:'error'};
      Object.defineProperty(navigator,'contacts',{configurable:true,value:{getProperties:async()=>['name','tel'],select:async(keys,opts)=>{
        if(keys.join()!=='name,tel'||opts.multiple!==false)throw Error('multiple');
        window.testPicker.web++;
        if(window.testPicker.answer==='ok')return [{name:['Учебный Контакт'],tel:['+70000000123']}];
        if(window.testPicker.answer==='cancel')return [];
        throw Error('Unable to open a contact selector');
      }}});
      window.PrimeTimeAndroidCalls={isAvailable:()=>true,openRecentCalls:()=>{window.testPicker.calls++},openContactPicker:id=>{
        window.testPicker.native++;window.testPicker.ids.push(id);
        return true;
      }};
    });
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
      const sample=async(label,selector,child,screen=p)=>{
        const p=screen;
        const list=p.locator(selector).first();await list.waitFor({timeout:4000});
        const entry={};row.steps[label]=entry;
        const view=async how=>await list.evaluate((x,[how,child])=>{
          const nodes=[...x.querySelectorAll(child)].filter(t=>t.getClientRects().length),leaf=nodes.at(-1),r=x.getBoundingClientRect();
          let y=x;const scroll=[];
          while(y&&y!==document){const s=getComputedStyle(y),b=y.getBoundingClientRect();if(/^(auto|scroll)$/.test(s.overflowY)&&y.scrollHeight-y.clientHeight>2)scroll.push(y);y=y.parentElement}
          const el=scroll[0]||(x.closest('dialog[open]')?x:document.scrollingElement),box=el===document.scrollingElement?{y:0,bottom:innerHeight,height:innerHeight}:el.getBoundingClientRect();
          if(how==='begin'&&el!==document.scrollingElement)el.scrollTop=0;
          if(how==='end')el.scrollTo({top:el.scrollHeight,behavior:'instant'});
          const s=getComputedStyle(el),b=leaf?.getBoundingClientRect(),at=b&&document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
          const btn=[...document.querySelectorAll('dialog[open] :is(header button,footer button,.pro-select-close,.connection-log-actions button,.connection-log-head button,.price-list-head button,.report-audit-head button)')].filter(k=>k.getClientRects().length).map(k=>{const b=k.getBoundingClientRect();return [Math.round(b.y),Math.round(b.bottom),k.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))]});
          return {win:scrollY,outer:document.documentElement.scrollHeight-innerHeight,rail:document.documentElement.dataset.proRails,active:el.hasAttribute("data-pro-scrolling"),count:nodes.length,port:el.id||el.className||el.tagName,scroll:Math.round(el.scrollTop),height:Math.round(box.height),extent:el.scrollHeight-el.clientHeight,overflowX:document.documentElement.scrollWidth-innerWidth,parents:scroll.map(k=>k.id||k.className),thumb:s.scrollbarColor,visible:!!(b&&b.top>=Math.max(0,box.y)-1&&b.bottom<=Math.min(innerHeight,box.bottom)+1&&leaf.contains(at)),last:b?[b.y,b.bottom]:[],btn};
        },[how,child]);
        await p.evaluate(()=>document.fonts.ready.then(()=>true));await p.waitForTimeout(680);entry.top=await view('begin');const shot=async n=>p.screenshot({path:process.env.QA+'/'+row.prefix+'-'+label+'-'+n+'.png'});
        await shot('top');await view('end');await p.waitForTimeout(140);entry.active=await view('check');await shot('end');
        const pt=await list.evaluate(x=>{const b=x.getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.min(innerHeight-105,Math.max(145,Math.round(b.y+b.height*.65)))]});
        if(label!=='clients'||entry.active.port==='clientsList'){
          await p.mouse.move(...pt);await p.mouse.wheel(0,480);
          if(mobile&&width===360){
            const conn=await p.context().newCDPSession(p);
            for(const dy of [0,20,40,65,90,110,125,null]) {
              await conn.send('Input.dispatchTouchEvent',{type:dy===null?'touchEnd':dy===0?'touchStart':'touchMove',touchPoints:dy===null?[]:[{x:pt[0],y:pt[1]-dy}]});
              await p.waitForTimeout(22);
            }
            await conn.detach();
          }
        }
        await p.waitForTimeout(860);entry.end=await view('check');
        if(!entry.end.visible||entry.end.overflowX>1||entry.end.parents.length>1||entry.end.btn.some(b=>!b[2]))(row.warnings??=[]).push(label);
        if(entry.end.win!==entry.active.win)(row.warnings??=[]).push(label+' background');
      };
      row.start='profession';
      await p.evaluate(()=>MinutaServicePresets.open({}));await sample('professions','.service-profession-grid','.service-profession-chip');
      const search=p.locator('[data-service-professions-search]');
      if(mobile&&width<=390){
        await search.focus();await p.setViewportSize({width,height:320});await settle();
        row.steps.focus=await search.evaluate(e=>{const b=e.getBoundingClientRect();return [b.y,b.bottom,e.contains(document.elementFromPoint(b.x+12,b.y+12))]});
        await p.screenshot({path:process.env.QA+'/'+row.prefix+'-focus.png'});
        await p.setViewportSize({width,height});await search.blur();
      }
      await p.evaluate(()=>MinutaServicePresets.close());await settle();
      row.start='services';
      await p.evaluate(()=>MinutaServicePresets.open({professionIds:MinutaServicePresetCatalog.professions.slice(0,8).map(x=>x.id)}));
      await p.locator('[data-service-presets-next]').click();await p.evaluate(()=>document.activeElement?.blur());await sample('services','.service-presets-shell>main','.service-preset-option');
      await p.evaluate(()=>MinutaServicePresets.close());await settle();
      row.start='booking';await p.evaluate(()=>openNewBookingSheet('',{date:'2027-01-06',serviceId:'55555555-5555-4555-8555-555555555555'}));await wait('#newBookingForm');await settle();
      await wait('#newBookingRecentClients');await click('#newBookingRecentClients');await wait('[data-new-booking-client="0"]');
      await sample('recent','#newBookingClientSuggestions','[data-new-booking-client]');await p.keyboard.press('Escape');await settle();
      if(await p.locator('#bookingSheet .booking-sheet-close:visible').count())await click('#bookingSheet .booking-sheet-close');await settle();
      row.start='clients';await p.evaluate(()=>setProviderView('clients'));await settle();
      if(await p.locator('#clientsList:visible').count())await sample('clients','#clientsList',':scope > *');

      await p.evaluate(()=>setProviderView('bookings'));await settle();
      row.start='connection';
      await p.evaluate(()=>{for(let n=1;n<=30;n++)recordConnectionEvent('manual','Проверка соединения '+n);renderConnectionLog();document.getElementById('connectionLogDialog').showModal()});
      await sample('connection','#connectionLogList','.connection-log-entry');
      await p.evaluate(()=>document.getElementById('connectionLogDialog').close());await settle();
      row.start='price';
      await p.evaluate(()=>{
        const holder=document.getElementById('priceListItems');
        const items=Array.from({length:36},(_,i)=>({name:'Длинное название услуги '+(i+1),price_rub:1000,duration_minutes:45}));
        holder.replaceChildren(...items.map(item=>{
          const row=document.createElement('div'),name=document.createElement('strong'),detail=document.createElement('span');
          name.textContent=item.name;detail.textContent=window.PrimeTimePriceList.price(item)+' · '+window.PrimeTimePriceList.duration(item);
          row.append(name,detail);return row;
        }));
        document.getElementById('priceListStatus').textContent='36 услуг в прайсе';
        document.getElementById('priceListDialog').showModal();
      });
      await sample('price','#priceListItems',':scope > div');await p.evaluate(()=>document.getElementById('priceListDialog').close());await settle();
      row.start='audit';
      await p.evaluate(async()=>{
        const panel=document.querySelector('#analyticsView');
        const link=document.querySelector('template[data-provider-feature=statistics]').content.querySelector('link');
        if(!document.querySelector('link[href*="statistics-audit-ui.css"]')){
          const asset=link.cloneNode(true);await new Promise((ok,no)=>{asset.onload=ok;asset.onerror=()=>no(Error('styles'));document.head.append(asset)});
        }
        if(!window.MinutaStatisticsAuditUI)await loadProviderFeatureScript('statistics-audit-ui.js');
        panel.hidden=false;
        const controller=MinutaStatisticsAuditUI.create({document,getScope:()=>({source:'demo',status:'ready',start:'2027-01-01',end:'2027-01-03',organizationName:'Учебный зал'}),getSegments:()=>({all:Array.from({length:28},(_,i)=>({name:'Тестовый клиент '+(i+1),visits:2,first:'2027-01-01',last:'2027-01-03'}))}),download:()=>{throw Error('Forbidden')}});
        if(!controller.openSegment('all'))throw Error('no segment');
      });await sample('audit','.report-segment-dialog .report-audit-list','article');
      await p.evaluate(()=>document.querySelector('.report-segment-dialog').close());await settle();
      row.start='fonts';
      const sources=await p.evaluate(()=>Array.from(document.querySelectorAll('link[rel=stylesheet]'),n=>n.href).filter(x=>x.startsWith(location.origin+'/minuta-online-booking/')));
      const sampleUrl=f.origin+'/minuta-online-booking/scroll-fonts.html';
      assert(sources.length>=15&&sources.every(x=>/^https?:\/\/[\w.:-]+\/[\w./-]+\.css(\?v=\d+)?$/.test(x)));
      const tester=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',locale:'ru-RU',timezoneId:'Europe/Samara'});
      try{
      tester.setDefaultTimeout(7500);
      await tester.context().route('**/*',r=>{
        const url=new URL(r.request().url());
        if(url.origin===f.origin&&r.request().method()==='GET'&&url.pathname.startsWith('/minuta-online-booking/')&&/\.(css|js|woff2|svg|png|webp)$/.test(url.pathname))return r.continue();
        errors.push('non-static request in fonts');return r.abort();
      });
      await tester.context().routeWebSocket('**/*',ws=>ws.close());
      tester.on('requestfailed',q=>errors.push('missing font view asset '+new URL(q.url()).pathname.split('/').at(-1)));
      tester.on('pageerror',err=>errors.push(err.message));
      await tester.route(sampleUrl,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="ru"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\' \'unsafe-inline\'; img-src data:; font-src \'self\' data:; script-src \'self\'; connect-src \'none\'; form-action \'none\'">'+sources.map(x=>'<link rel="stylesheet" href="'+x+'">').join('')+'<link rel="stylesheet" href="certificate-designer.css?v='+proof.version+'"></head><body class="provider-body" data-provider-layout="soft" data-provider-theme="'+row.theme+'"><section id="certificateDesignerPanel"></section></body></html>'}));
      await tester.goto(sampleUrl);
      for(const path of ['certificate-renderer.js','certificate-designer.js',...(!before?['provider-list-scroll.js']:[])])await tester.addScriptTag({url:new URL(path+'?v='+proof.version,sampleUrl).href});
      await tester.evaluate(()=>{
        const root=document.getElementById('certificateDesignerPanel');
        MinutaCertificateDesigner.createController({root,repository:{}});
        root.querySelector('[data-font-open]').click();
      });
      await tester.waitForFunction(()=>document.querySelectorAll('[data-font-choice]:enabled').length===12);
      row.fontContainer=await tester.evaluate(()=>{let elem=document.querySelector('[data-font-choices]');const info=[];for(let x=elem;x;x=x.parentElement){let s=getComputedStyle(x);info.push([x.tagName,x.className,x.hidden,s.display,s.visibility,x.clientHeight,x.clientWidth])}return info});
      await sample('fonts','#certificateDesignerPanel [data-font-choices]','[data-font-choice]',tester);
      await tester.evaluate(()=>document.querySelector('[data-font-picker]').close());
      } finally {await tester.close();row.fontClosed=tester.isClosed();assert(row.fontClosed)}
      console.log('areas',row.prefix,JSON.stringify(row.warnings||[]));
      if(!before)row.fail.push(...(row.warnings||[]));
      row.complete=true;
    }catch(error){
      row.error=String(error).slice(0,320);
      if(!p.isClosed())await p.screenshot({path:process.env.QA+'/'+row.prefix+'-stop.png'}).catch(()=>{});
      console.log('STOP',row.prefix,row.start,row.error); throw error;
    }finally{
      await p.close();assert(p.isClosed());audit.closed.push(row.prefix);
      console.log('summary',row.prefix,JSON.stringify(row.fail),Object.keys(row.steps).length);
    }
  }
  audit.errors=errors;audit.sources=Object.keys(f.sourceHashes).length;audit.mutations=f.mutations;
  assert.deepEqual(errors,[]);assert.deepEqual(f.mutations,[]);
  {
    for(const n of ['provider.html','provider.js','service-presets.js','provider-selects.js',...(!before?['provider-list-scroll.css','provider-list-scroll.js']:[])])assert.equal(f.sourceHashes[n],proof.files[n].sha256,n);
    for(const [k,v] of Object.entries(f.sourceHashes))assert.equal(v,proof.files[k]?.sha256,'unverified fixture source '+k);
  }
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
