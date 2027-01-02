import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const before=head==='29ff64bf300dd4240f0ca4376af0bc7016e0e8b3';
const pub=kind==='public';
let prep,proof;
{
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"30f236c9a0a0471e684c1f519dae730e707e7ef7c9be0da18e1a2cc7ad5d116d".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,before?1225:1226);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,378);
check.deepEqual(proof.files,prep.files);check.deepEqual(proof.aliases,prep.aliases);
for(const [n,p] of Object.entries(proof.files)){check(!n.includes('..')&&!path.isAbsolute(n)&&n!=='config.js');const b=fs.readFileSync((pub?dir+'/published/':repo+'/minuta-online-booking/')+n);check.equal(b.length,p.bytes);check.equal(hash(b),p.sha256)}
check.equal(head,prep.head);
if(command==='--check'){console.log('manifest pinned',head);process.exit(0)}
check.equal(command,'--run');
}
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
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
const setups=[[360,722,'native'],[390,844,'native'],[760,900,'native'],[1440,900,'native'],[320,640,'native'],[360,640,'reverse']];
let browser;
try {
  assert.match(f.origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  browser=await launch();
  for(const [width,height,mode] of setups){
    const row={width,height,mode,prefix:width+'-'+height+'-'+mode,steps:{},fail:[],omitted:[]}; audit.profiles.push(row);
    const fallback=mode.startsWith('no-'),strict=!before&&!fallback;
    const mobile=width<=760;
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
      const click=async s=>{const b=p.locator(s);assert.equal(await b.count(),1,s);assert(await b.evaluate(e=>e.matches('button[type=button],summary,button:not([type]):not(form button)')&&!e.closest('.booking-sheet-submit-bar')),'disallowed '+s);await b.click()};
      const wait=s=>p.locator(s).first().waitFor({state:'visible'});
      const settle=async()=>{await p.evaluate(()=>document.fonts.ready.then(()=>true));await p.waitForTimeout(300)};
      const A='#newBookingAdvanced>summary',S='#newBookingSubmit',C='#newBookingRecentCalls',F='[data-family-open]',P='#newBookingPhone',T='#newBookingContactPicker',N='#newBookingName',E='#newBookingError',grid='#newBookingTimes .qv-grid',tabs='#newBookingTimes .qv-tabs',pages='#newBookingTimes .qv-pages';
      const reg=[N,P,T,C,F,A,S],cell=t=>grid+' button[data-new-booking-time="'+t+'"]';
      if(mode==='reverse')await p.evaluate(()=>{const a=document.querySelector('link[href^="booking-twelve.css?"]'),b=document.querySelector('link[href^="new-booking-card.css?"]');if(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)a.before(b);else b.before(a);});
      await settle();
      row.links=await p.evaluate(()=>[...document.styleSheets].filter(s=>s.href&&/\/(new-booking-card|booking-twelve)\.css\?/.test(s.href)).filter(s=>{try{return s.cssRules.length>0}catch{return false}}).map(s=>s.href.split('/').pop()));
      row.styleReady=await p.evaluate(()=>getComputedStyle(document.getElementById('bookingSheet')).getPropertyValue('--bt-ready').trim());
      if(mobile)assert.equal(row.styleReady,'1');
      const v=before?1225:1226;
      const css=['new-booking-card.css?v='+v,'booking-twelve.css?v='+v];if(mode==='reverse')css.reverse();if(mode==='no-css')css.pop();assert.deepEqual(row.links,css);
      const snap=label=>p.screenshot({path:process.env.QA+'/'+row.prefix+'-'+label+'.png'});
      const first='55555555-5555-4555-8555-555555555555',second='66666666-6666-4666-8666-666666666666';
      await p.evaluate(serviceId=>openNewBookingSheet('11:00',{date:'2027-01-06',serviceId}),first);
      await wait('#newBookingForm');await wait(F);await settle();
      if(!await p.evaluate(()=>newBookingTime==='11:00'))await click('[data-new-booking-time="11:00"]');
      if(mobile){
        await click(T);
        await p.evaluate(()=>{const id=testPicker.ids.at(-1);if(!minutaContactPending(id))throw Error('pending');minutaContactResult(id,'ok','Контакт Тест','+70000000123')});
      }else{
        await p.fill(N,'Контакт Тест');await p.fill(P,'+70000000123');await p.locator(P).blur();
      }
      await settle();
      assert.deepEqual(await p.evaluate(()=>[document.body.dataset.providerTheme,document.querySelector('#newBookingForm').dataset.bookingLook,newBookingMode,newBookingHistoricalMode,newBookingTime]),['pink-porcelain','soft','client',false,'11:00']);
      const d=p.locator('dialog[aria-labelledby="familyTitle"]'),groups=d.locator('.bt-guest'),toggle=d.locator('input[type=checkbox]');
      const b=s=>d.getByRole('button',{name:s,exact:true});
      const back=async()=>{await b('Назад').click();await d.waitFor({state:'detached'});await settle()};
      const open=async()=>{await click(F);await d.waitFor();await settle();assert.equal(await d.evaluate(x=>x.open&&x.hasAttribute('data-bt-family')),mobile)};
      const value=()=>d.locator('input[type=time]').evaluateAll(xs=>xs.map(t=>[t.previousElementSibling.value,t.value,t.nextElementSibling.value,t.readOnly]));
      const initial=[['','11:00',first,false],['','12:00',first,true]];
      const read=async(label,expected,joined)=>{
        await settle();await snap(label);
        const info=await d.evaluate(el=>{
          const rect=e=>{const b=e.getBoundingClientRect();return [b.x,b.y,b.width,b.height]};
          const visible=e=>e.getClientRects().length!==0;
          const controls=Array.from(el.querySelectorAll('input,button,select')).filter(visible).filter(e=>{
            if(!e.matches('select.pro-select-native[aria-hidden=true]'))return true;
            if(e.closest('[hidden]'))return false;
            const trigger=e.nextElementSibling;
            if(!trigger?.matches('button.pro-select-trigger')||!visible(trigger))throw Error('Missing service picker');
            return false;
          });
          const clipped=controls.some(e=>{const [x,y,w,h]=rect(e);return x<0||x+w>innerWidth+.01||y<0||y+h>innerHeight+.01||!e.contains(document.elementFromPoint(x+w/2,y+h/2))});
          return {bounds:rect(el),overflow:[el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight],focus:el.contains(document.activeElement),
            clockWidths:controls.filter(e=>e.matches('input[type=time]')).map(e=>rect(e)[2]),count:controls.length,clipped,back:controls.some(e=>e.textContent==='Назад'),check:controls.some(e=>e.textContent==='Проверить время')};
        });
        row.steps[label]=info;
        if(width===1440&&(!info.clockWidths.length||info.clockWidths.some(w=>w<148)))row.fail.push(label+'-clock');
        if(info.overflow[0]||info.overflow[1]||info.clipped||!info.back||!info.check||!info.focus)row.fail.push(label);
        assert.deepEqual(await value(),expected);assert.equal(await toggle.isChecked(),joined);
      };
      const edit=async(i,name,time,id,add=false)=>{
        if(add)await d.getByRole('button',{name:/Добавить ещё человека/}).click();
        else if(mobile)await groups.nth(i).click();
        const field=d.locator('[aria-label="Имя гостя"]').nth(i);
        await field.fill(name);
        if(id)await d.locator('select').nth(i).selectOption(id);
        if(time)await d.locator('input[type=time]').nth(i).fill(time);
        if(mobile)await b('К списку гостей').click();
      };
      await open();assert.deepEqual(await value(),initial);
      await edit(0,'Анна',null,second);await edit(1,'Иван');await edit(2,'Мария',null,null,true);
      const automatic=[['Анна','11:00',second,false],['Иван','11:40',first,true],['Мария','12:40',first,true]];
      await read('auto',automatic,true);await back();await open();
      await read('auto-reopen',before?initial:automatic,true);
      if(before){await edit(0,'Анна',null,second);await edit(1,'Иван');await edit(2,'Мария',null,null,true)}
      const paged=mobile&&height<=730;
      if(paged)await b('Назад по списку').click();
      await toggle.uncheck();
      await edit(1,'Иван','13:00');
      if(paged)await b('Далее').click();
      await edit(2,'Мария','16:00');
      const manual=[automatic[0],['Иван','13:00',first,false],['Мария','16:00',first,false]];
      await read('manual',manual,false);await back();await open();
      await read('reopen',before?initial:manual,before);
      if(!before){
        if(paged){assert(await groups.nth(2).isVisible());await b('Назад по списку').click();assert(await groups.first().isVisible())}
        await b('Проверить время').click();await b('Подтвердить все визиты').waitFor();
        row.focusAfterCheck=await d.evaluate(el=>el.contains(document.activeElement)?'dialog':document.activeElement===document.body?'body':'other');
        await p.keyboard.press('Escape');await d.waitFor({state:'detached'});assert(await p.locator('#newBookingForm').isVisible());await open();
        await read('again',manual,false);
        await back();await p.fill(N,'Другой Контакт');await p.locator(N).blur();await settle();await open();await read('fresh',initial,true);
      }
      await back();await click('#bookingSheet .booking-sheet-close');await p.locator('#bookingSheet').waitFor({state:'hidden'});
      row.complete=true;
    }catch(error){
      row.error=String(error).slice(0,320);
      if(await p.locator('#newBookingForm:visible').count())await p.screenshot({path:process.env.QA+'/'+row.prefix+'-stop.png'}).catch(()=>{});
      console.log('STOP',row.prefix,row.start,row.error); throw error;
    }finally{
      await p.close();assert(p.isClosed());audit.closed.push(row.prefix);
      console.log('summary',row.prefix,JSON.stringify(row.fail),Object.keys(row.steps));
    }
  }
  audit.errors=errors;audit.sources=Object.keys(f.sourceHashes).length;audit.mutations=f.mutations;
  assert.deepEqual(errors,[]);assert.deepEqual(f.mutations,[]);
  {
    for(const n of ['provider.html','provider.js','quick-visit.css','booking-twelve.css','quick-visit.js','booking-twelve.js','repeat-series-plan.js','family-bookings.js','organization-group-navigation.css','provider-schedule-bpp-mobile.css','new-booking-card.js','new-booking-card.css'])assert.equal(f.sourceHashes[n],proof.files[n].sha256,n);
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
