import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const before=head==='72b7e3aee9ce53c3c1eaeb75c0368a5dc0915c01';
const pub=kind==='public';
let prep,proof;
{
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"7b8e83019317a407f521539d2095a26e0c47d8f13c65f0f185b79960c5b8e2af".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,before?1224:1225);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,378);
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
const setups=[[360,640,'native'],[360,722,'native'],[320,640,'native'],[390,844,'native'],[760,900,'native']];
setups.push([360,640,'reverse'],[320,640,'reverse']);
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
      const v=before?1224:1225;
      const css=['new-booking-card.css?v='+v,'booking-twelve.css?v='+v];if(mode==='reverse')css.reverse();if(mode==='no-css')css.pop();assert.deepEqual(row.links,css);
      const snap=label=>p.screenshot({path:process.env.QA+'/'+row.prefix+'-'+label+'.png'});
      const test=(ok,msg)=>{if(!ok)(before?(row.baseline??=[]):row.fail).push(msg)};
        const close=async()=>{await click('#bookingSheet .booking-sheet-close');await p.locator('#bookingSheet').waitFor({state:'hidden'});await settle()};
        const open=async historic=>{
          await p.evaluate(h=>openNewBookingSheet(h?'14:00':'',{date:h?'2027-01-05':'2027-01-06',serviceId:h?'66666666-6666-4666-8666-666666666666':'55555555-5555-4555-8555-555555555555'}),historic);
          await wait('#newBookingForm');await settle();
          assert.deepEqual(await p.evaluate(()=>[document.body.dataset.providerTheme,document.querySelector('#newBookingForm').dataset.bookingLook,newBookingMode,newBookingHistoricalMode,newBookingDurationMinutes()]),['pink-porcelain','soft','client',historic,historic?40:60]);
        };
      const shot=async(label,selectors,flags={})=>{
        await settle();
        const state=await p.evaluate(({selectors,flags})=>{
          const el=s=>document.querySelector(s),box=e=>e.getBoundingClientRect();
          const issue=[],r=(v)=>Math.round(v*1000)/1000,info={issue};
          const panel=el(flags.list?'#seriesOverlay':'.booking-sheet-panel');
          const scroll=e=>[e.scrollLeft,e.scrollTop,e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight];
          info.panel=scroll(panel);
          if(info.panel.some(n=>n>0))issue.push('panel');
          const bounds=e=>{const b=box(e);return [b.x,b.y,b.width,b.height].map(r)};
          const rects=info.controls={};
          const inspect=(e,k)=>{
            const b=box(e);rects[k]=bounds(e);
            if(!b.width||!b.height||b.left<0||b.top<0||b.right>innerWidth||b.bottom>innerHeight)issue.push('outside '+k);
            if(e.matches('button,input,summary')&&(b.width<44||b.height<44))issue.push('target '+k);
            if(!e.matches(':disabled')&&[0.2,0.5,0.8].some(f=>!e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height*f))))issue.push('covered '+k);
          };
          for(const s of selectors){const e=el(s);if(e)inspect(e,s);else issue.push('missing '+s)}
          return info;
        },{selectors,flags});
        row.steps[label]=state;
        if(strict)row.fail.push(...state.issue.map(v=>label+' '+v));
        await p.screenshot({path:process.env.QA+'/'+row.prefix+'-'+label+'.png'});
      };
      const hint='.new-booking-search-hint',titles=['Книга','Звонки','Гости'];
      const snapRow=async(key,expected='',narrow=false)=>{
        await shot(key,narrow?[]:[T,C,F,N,P,S,A,'#bookingSheet .booking-sheet-close']);
        const state=row.steps[key].buttons=await p.evaluate(({hint,T,C,F,N,P,S})=>{
          const el=s=>document.querySelector(s),box=e=>e.getBoundingClientRect();
          const fields=[T,C,F].map(s=>{const e=el(s),b=box(e),c=getComputedStyle(e,'::after');return {pos:[b.x,b.y,b.width,b.height],copy:c.content,name:e.getAttribute('aria-label'),role:e.tagName,
           textFits:e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1,visible:b.width>0&&b.height>0&&b.bottom<=innerHeight};});
          const h=el(hint),b=box(h),message=h.matches('[data-bt-message]')?h.innerText:'';
          const msgRect=document.createRange(); msgRect.selectNodeContents(h);const text=msgRect.getBoundingClientRect();
          const y=box(el(S)).y;
          return {fields,y,message,status:h.getAttribute('role'),enabled:!el(S).disabled,
          active:document.activeElement?.id,phoneEmpty:!el(P).value,nameEmpty:!el(N).value,native:testPicker.native,web:testPicker.web,calls:testPicker.calls,
          fits:b.height>0&&text.top>=0&&text.bottom<=innerHeight&&text.left>=0&&text.right<=innerWidth+.01&&h.scrollHeight<=h.clientHeight+1&&h.contains(document.elementFromPoint(text.left+3,text.top+text.height/2))};
        },{hint,T,C,F,N,P,S});
        if(!narrow)for(const [i,b] of state.fields.entries()){
          test(b.role==='BUTTON'&&b.name&&b.copy===JSON.stringify(titles[i])&&b.visible&&b.textFits,key+' button '+i);
          if(row.steps.empty&&key!=='empty'&&!['accepted','typed','guest-name'].includes(key)){
            test(JSON.stringify(b.pos)===JSON.stringify(row.steps.empty.buttons.fields[i].pos),key+' moved '+i);
          }
        }
        if(expected)test(state.message===expected&&state.fits&&state.status==='status',key+' hint');
        return state;
      };
      await open(false);await wait(cell('11:00'));await wait(F);
      await snapRow('empty');
      await click(F);const family=await snapRow('guest-time','Сначала выберите время');
      await click(C);await settle();assert.equal(await p.evaluate(()=>testPicker.calls),1);
      const pick=async (status,mode='native')=>{
        await click(T);await settle();
        if(before||mode==='web')return;
        await p.evaluate(status=>{
          const id=testPicker.ids.at(-1);
          if(typeof id!=='string'||!/^\d{1,24}$/.test(id)||window.minutaContactPending(id)!==true||window.minutaContactPending(id+'1')!==false)throw Error('pending');
          if(status==='wait')return;
          window.minutaContactResult(id,status,'Учебный Контакт','+70000000123');
          if(window.minutaContactPending(id)!==false)throw Error('spent');
        },status);
      };
      await pick('error');const err=await snapRow('error','Контакты недоступны');
      await pick('cancel');const cancel=await snapRow('cancel','Выбор отменён');
      if(!before){
        assert.equal(err.web,0);assert.equal(cancel.native,2);assert(cancel.phoneEmpty&&cancel.nameEmpty);
        await pick('wait');await p.fill(N,'Проба');
        await p.evaluate(()=>{const id=testPicker.ids.at(-1);if(window.minutaContactPending(id)!==false)throw Error('edited');window.minutaContactResult(id,'ok','Другой','+70000000999')});
        assert.equal(await p.inputValue(N),'Проба');assert.equal(await p.inputValue(P),'');await p.fill(N,'');await p.locator(N).blur();await settle();
      }
      await click(cell('11:00'));await settle();await click(F);await settle();
      const focused = await snapRow('guest-name','Введите имя от двух букв',true);
      test(focused.active==='newBookingName'&&focused.y===row.steps.empty.buttons.y,'focus position');
      if(!before){
        await p.setViewportSize({width,height:338});await settle();
        await snapRow('keyboard','Введите имя от двух букв',true);
        await p.setViewportSize({width,height});await settle();
        if(await p.locator('.bt-bar>.bt-button:visible').count())await click('.bt-bar>.bt-button:visible');
        else await p.locator(N).blur();
        await settle();await wait(T);
        await pick('ok');await settle();
        assert.equal(await p.inputValue(N),'Учебный Контакт');
        assert.equal((await p.inputValue(P)).replace(/\D/g,''),'70000000123');
        await snap('accepted');
        const prior=await p.evaluate(()=>testPicker.ids.at(-1));
        await p.evaluate(id=>window.minutaContactResult(id,'ok','Запоздалый','+70000000999'),prior);
        assert.equal(await p.inputValue(N),'Учебный Контакт');
        await p.evaluate(()=>{delete PrimeTimeAndroidCalls.openContactPicker;testPicker.answer='cancel'});
        await wait(T);await pick('cancel','web');await settle();
        assert.equal(await p.evaluate(()=>testPicker.web),1);
        assert.equal(await p.inputValue(N),'Учебный Контакт');
        row.finished=true;
      }
      await p.locator(N).blur();await settle();await close();
    }catch(error){
      row.error=String(error).slice(0,320);
      await p.screenshot({path:process.env.QA+'/'+row.prefix+'-stop.png'}).catch(()=>{});
      console.log('STOP',row.prefix,row.start,row.error); throw error;
    }finally{
      await p.close();assert(p.isClosed());audit.closed.push(row.prefix);
      console.log('summary',row.prefix,JSON.stringify(row.fail),JSON.stringify(row.steps.late?.pager),row.start?.[6]);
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
