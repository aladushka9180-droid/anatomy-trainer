import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const before=head==='d983c7013fdcfb1e2c61b11f88a68e9ae51b854a';
const pub=kind==='public';
let prep,proof;
{
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"c30f593edb251f976ff53c5af5ea615c1b79e01737ea5199c665f48836f7eb55".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,before?1227:1228);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,378);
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
const setups=[[360,722,'native'],[390,844,'native'],[760,900,'native'],[1440,900,'native'],[320,640,'native'],[360,640,'reverse'],[360,640,'sage'],[320,640,'reverse-sage'],[390,844,'sage'],[760,900,'sage']];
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
      const A='#newBookingAdvanced>summary',S='#newBookingSubmit',C='#newBookingRecentCalls',F='[data-family-open]',P='#newBookingPhone',T='#newBookingContactPicker',N='#newBookingName',E='#newBookingError',grid='#newBookingTimes .qv-grid',tabs='#newBookingTimes .qv-tabs',pages='#newBookingTimes .qv-pages';
      const reg=[N,P,T,C,F,A,S],cell=t=>grid+' button[data-new-booking-time="'+t+'"]';
      if(mode.startsWith('reverse'))await p.evaluate(()=>{const a=document.querySelector('link[href^="booking-twelve.css?"]'),b=document.querySelector('link[href^="new-booking-card.css?"]');if(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)a.before(b);else b.before(a);});
      await settle();
      row.links=await p.evaluate(()=>[...document.styleSheets].filter(s=>s.href&&/\/(new-booking-card|booking-twelve)\.css\?/.test(s.href)).filter(s=>{try{return s.cssRules.length>0}catch{return false}}).map(s=>s.href.split('/').pop()));
      row.styleReady=await p.evaluate(()=>getComputedStyle(document.getElementById('bookingSheet')).getPropertyValue('--bt-ready').trim());
      if(mobile)assert.equal(row.styleReady,'1');
      const v=before?1227:1228;
      const css=['new-booking-card.css?v='+v,'booking-twelve.css?v='+v];if(mode.startsWith('reverse'))css.reverse();if(mode==='no-css')css.pop();assert.deepEqual(row.links,css);
      const snap=label=>p.screenshot({path:process.env.QA+'/'+row.prefix+'-'+label+'.png'});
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
        if(strict&&mobile)row.fail.push(...state.issue.map(v=>label+' '+v));
        await p.screenshot({path:process.env.QA+'/'+row.prefix+'-'+label+'.png'});
      };
      const test=(ok,key)=>{if(!ok)(before?(row.baseline??=[]):row.fail).push(key)};
      const dialog='dialog[aria-labelledby="familyTitle"]',h='.new-booking-search-hint';
      const selected='#newBookingSelectedClient',actions=selected+' .new-booking-selected-actions',change=actions+' button:first-child',card=actions+' [data-open-selected-client]';
      const open=async historic=>{
        await p.evaluate(h=>openNewBookingSheet(h?'14:00':'',{date:h?'2027-01-05':'2027-01-06',serviceId:'55555555-5555-4555-8555-555555555555'}),historic);
        await wait('#newBookingForm');await settle();
        assert.deepEqual(await p.evaluate(()=>[document.body.dataset.providerTheme,document.querySelector('#newBookingForm').dataset.bookingLook,newBookingMode,newBookingHistoricalMode]),[row.theme,'soft','client',historic]);
      };
      const settleEntry=async()=>{
        await p.setViewportSize({width,height});await settle();
        const done='.bt-bar>.bt-button:visible';
        if(await p.locator(done).count())await click(done);
        else await p.evaluate(()=>document.activeElement.blur());
        await settle();
      };
      const record=async(key,position,selectorList,hint)=>{
        await shot(key,mobile?selectorList:[]);
        const m=row.steps[key].action=await p.evaluate(({F,N,P,T,C,S,h,E,card,change,selected})=>{
          const el=s=>document.querySelector(s),box=e=>e.getBoundingClientRect();
          const seen=e=>!!e&&!!e.getClientRects().length&&getComputedStyle(e).visibility==='visible';
          const a=el(F),visible=seen(a),b=visible&&box(a);
          const copy=e=>{if(!seen(e))return '';const value=getComputedStyle(e,'::after').content;return [e.innerText,value==='none'?'':value].join(' ')};
          const coords=e=>{if(seen(e)){const r=box(e);return [r.x,r.y,r.width,r.height]}return null};
          const message=el(h)?.matches('[data-bt-message]')?el(h):!el(E)?.hidden?el(E):null;
          const errors=[];
          for(const s of [F,T,C,change,card]){
            const e=el(s);if(!seen(e))continue;
            const r=box(e);
            if(e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1)errors.push('clipped '+s);
            if(r.left<0||r.right>innerWidth+.01)errors.push('outside '+s);
            for(const t of [F,T,C,N,P,change,card,S]){
              const q=el(t);if(q===e||!seen(q))continue;const z=box(q);
              if(Math.min(z.right,r.right)-Math.max(r.left,z.left)>0.5&&Math.min(z.bottom,r.bottom)-Math.max(r.top,z.top)>0.5)errors.push('overlap '+s+' '+t);
            }
          }
          return {count:document.querySelectorAll(F).length,position:visible?(a.closest('.new-booking-selected-actions')?'selected':'manual'):'hidden',
           title:a?.getAttribute('aria-label'),copy:copy(a),calls:copy(el(C)),book:copy(el(T)),errors,message:message?.textContent||'',live:seen(message),
           coords:[N,P,T,C,F,change,card,S].map(s=>coords(el(s))),under:visible&&seen(el(P))?b.top>=box(el(P)).bottom-.1:null,focus:document.activeElement.id,
           selected:seen(el(selected)),entry:seen(el(N)),historical:newBookingHistoricalMode};
        },{F,N,P,T,C,S,h,E,card,change,selected});
        test(m.count===1,key+' count');
        test(m.position===position,key+' placement '+m.position);
        if(position!=='hidden'){
          test(m.title==='Добавить человека'&&m.copy.includes('Добавить человека'),key+' label');
          if(position==='manual')test(m.under===true,key+' under fields');
        }
        if(mobile&&selectorList.includes(C)){
          test(m.calls.split('Звонки').length===2,key+' calls label');
          test(m.book.split('Книга').length===2,key+' book label');
        }
        if(mobile)test(!m.errors.length,key+' '+m.errors.join(','));
        if(hint&&mobile)test(m.live&&m.message===hint,key+' feedback');
      };
      const close=async()=>{await click('#bookingSheet .booking-sheet-close');await p.locator('#bookingSheet').waitFor({state:'hidden'});await settle()};
      const contacts=[T,C,N,P],manual=[...contacts,F,A,S],known=[change,card,F,S];
      const checkOpen=async key=>{
        if(!await p.locator(F).isVisible()){test(false,key+' inaccessible');return}
        await click(F);await wait(dialog);await settle();await snap(key);
        assert.equal(await p.locator(dialog+' input[type=time]').count(),2);
        await p.locator(dialog).getByRole('button',{name:'Назад',exact:true}).click();await p.locator(dialog).waitFor({state:'hidden'});
      };
      await open(false);await wait('[data-new-booking-time="11:00"]');
      await record('empty','hidden',[...contacts,A,S]);
      await click('[data-new-booking-mode="block"]');await settle();assert.equal(await p.evaluate(()=>newBookingMode),'block');await record('block','hidden',[S]);
      await click('[data-new-booking-mode="client"]');await wait(N);await settle();await wait('[data-new-booking-time="11:00"]');
      assert.equal(await p.evaluate(()=>newBookingMode),'client');
      await p.fill(N,'Я');await settleEntry();await record('letter','manual',manual);
      if(!await p.evaluate(()=>!!newBookingTime)){await click(F);await record('time','manual',manual,'Сначала выберите время')}
      await click('[data-new-booking-time="11:00"]');await settle();
      await click(F);await record('name','manual',manual,'Введите имя от двух букв');
      await p.fill(N,'Яна');await settleEntry();await click(F);
      await record('phone','manual',manual,'Введите полный номер с +7');
      if(mobile){
        await p.setViewportSize({width,height:338});await p.fill(P,'+7000000012');
        await record('keyboard','hidden',[P,T,C],'Введите полный номер с +7');
        await settleEntry();
      }
      await p.fill(P,'+70000000123');await settleEntry();await record('manual','manual',manual);
      await checkOpen('manual-guests');
      if(mobile){
        await click(A);await wait('[data-series-step="1"]');await click('[data-series-step="1"]');await settle();
        assert.equal(await p.inputValue('#newBookingOccurrences'),'2');
        test(await p.locator(F).evaluate(e=>e.hidden),'series action not hidden');
        await snap('series');await click('[data-series-step="-1"]');await settle();
        assert.equal(await p.inputValue('#newBookingOccurrences'),'1');
        const done='#newBookingAdvanced>.bt-button:visible:not(.bt-series-switch)';
        if(await p.locator(done).count())await click(done);
        else if(await p.locator('#newBookingAdvanced[open]').count())await click(A);
        await settle();await wait(F);
      }
      await p.fill(N,'');await settleEntry();await record('phone-only','manual',manual);
      await p.fill(P,'');await settleEntry();
      await wait('#newBookingRecentClients');await click('#newBookingRecentClients');await wait('[data-new-booking-client="0"]');
      await click('[data-new-booking-client="0"]');await wait(selected);await settle();
      await record('selected','selected',known);
      await checkOpen('selected-guests');
      await click(change);await settleEntry();await record('edit','manual',manual);
      await p.fill(N,'');await p.fill(P,'');await settleEntry();await record('cleared','hidden',contacts);
      if(mobile){
        await click(T);
        await p.evaluate(()=>{const id=testPicker.ids.at(-1);if(!minutaContactPending(id))throw Error('pending');minutaContactResult(id,'ok','Очень Длинное Имя Контакта Для Проверки Границ','+70000000123')});
        await settleEntry();
        const sel=await p.locator(selected).isVisible();
        await record('book',sel?'selected':'manual',sel?[change,F,S]:manual);
        await checkOpen('book-guests');
      }
      await close();await open(true);await settle();
      await p.fill(N,'Яна');await settleEntry();await record('history','hidden',[]);
      if(mobile&&width<=360){
        const method='#newBookingHistoricalPaymentMethod',amount='#newBookingHistoricalAmount';
        const hist=async key=>{
          const state=await p.evaluate(({method,amount})=>{
            const el=s=>document.querySelector(s),m=el(method),a=el(amount),sub=el('#newBookingSubmit');
            const trigger=m.getClientRects().length&&!m.classList.contains('pro-select-native')?m:m.parentElement.querySelector('.pro-select-trigger');
            const bottom=sub.getBoundingClientRect().top;
            const controls=[el('#newBookingDate'),el('#newBookingHistoricalTime'),el('.booking-historical-time-hint'),trigger,a,el('#newBookingHistoricalPaymentHint')];
            const valid=controls.every(e=>{
              const b=e.getBoundingClientRect();
              return b.width>0&&b.height>= (e.matches('input,button,select')?44:1)&&b.left>=0&&b.right<=innerWidth+.01&&b.top>=0&&b.bottom<=bottom+.01&&e.scrollWidth<=e.clientWidth+1;
            });
            return {valid,method:m.value,disabled:a.disabled,got:a.value,caption:trigger.textContent.slice(0,20),date:el('#newBookingDate').value,time:el('#newBookingHistoricalTime').value};
          },{method,amount});
          (row.historyData??={})[key]=state;
          test(state.valid&&state.date==='2027-01-05'&&state.time==='14:00'&&state.method===key&&state.disabled===(key==='unpaid')&&state.got===(key==='unpaid'?'0':'2500'),'history controls '+key);
        };
        await hist('cash');
        for(const m of ['unpaid','transfer']){
          await p.locator(method).evaluate((s,value)=>{s.value=value;s.dispatchEvent(new Event('change',{bubbles:true}))},m);
          await settle();await record('history-'+m,'hidden',[]);await hist(m);
        }
      }
      await close();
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
