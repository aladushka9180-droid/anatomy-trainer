import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const pub=kind==='public';
const before=command==='--before';if(before)check(head==='4b08df2a3fdecb6f0ad65cd747ec68c78bf78c8f'&&!pub);let prep={tree:'07df5d0faec09f02af51d1e303ee54b3e4530e1d'},proof;
if(!before){
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"807d38f59776009664ef9cd3c3b268c1707cbfe9a51fa0be890ec3e344786214".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,1216);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,343);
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
const setups=before?[[360,722,'before']]:[[360,722],[360,640],[390,844],[760,900]].flatMap(([w,h])=>[[w,h,'native'],[w,h,'reverse']]).concat([[360,722,'recent-last'],[360,722,'no-js'],[360,722,'no-css']]);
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
    p.setDefaultTimeout(5000);
    p.on('requestfailed',req=>{const n=new URL(req.url()).pathname.split('/').pop();if(['script','stylesheet'].includes(req.resourceType())&&!row.omitted.includes(n))fail('missing '+n)});
    await p.clock.setFixedTime(new Date('2027-01-06T10:08:00+04:00'));
    await p.addInitScript(()=>{window.PrimeTimeAndroidCalls={isAvailable:()=>true,openRecentCalls:()=>{throw Error('forbidden')}};});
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
      const A='#newBookingAdvanced>summary',S='#newBookingSubmit',C='#newBookingRecentCalls',F='[data-family-open]',P='#newBookingPhone',T='#newBookingContactPicker',N='#newBookingName',E='#newBookingError',grid='#newBookingTimes .qv-grid',tabs='#newBookingTimes .qv-tabs',pages='#newBookingTimes .qv-pages',count='#seriesCountInput';
      const reg=[N,P,T,C,F,A,S],cell=t=>grid+' button[data-new-booking-time="'+t+'"]';
      if(mode==='reverse')await p.evaluate(()=>{const a=document.querySelector('link[href^="booking-twelve.css?"]'),b=document.querySelector('link[href^="quick-visit.css?"]');b.before(a)});
      await settle();
      row.links=await p.evaluate(()=>[...document.styleSheets].filter(s=>s.href&&/\/(quick-visit|booking-twelve)\.css\?/.test(s.href)).filter(s=>{try{return s.cssRules.length>0}catch{return false}}).map(s=>s.href.split('/').pop()));
      row.styleReady=await p.evaluate(()=>getComputedStyle(document.getElementById('bookingSheet')).getPropertyValue('--bt-ready').trim());
      assert.equal(row.styleReady,mode==='no-css'?'':'1');
      const v=before?1215:1216;
      const css=['quick-visit.css?v='+v,'booking-twelve.css?v='+v];if(mode==='reverse')css.reverse();if(mode==='no-css')css.pop();assert.deepEqual(row.links,css);
      await p.evaluate(()=>openNewBookingSheet('',{date:'2027-01-06',serviceId:'55555555-5555-4555-8555-555555555555'}));
      await wait(grid+' button');await wait(C);await wait(F);await settle();
      row.start=await p.evaluate(()=>[innerWidth,innerHeight,newBookingMode,document.querySelector('#newBookingForm').dataset.bt||'',document.querySelector('#newBookingForm').dataset.bookingLook,newBookingSlots.length,document.body.dataset.providerTheme]);
      assert.deepEqual(row.start.slice(0,6),[width,height,'client',fallback?'':'client','soft',10]);
      assert.equal(row.start[6],'pink-porcelain');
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
          if(flags.reg){
            const step=el('.qv-step .pro-select-trigger');
            if(step){
              const parent=el('#newBookingDateTimeEditor'),arrow=[...parent.querySelectorAll(':scope>.qv-action')];
              const blocks=[arrow[0],el('.qv-day'),step,arrow[1]];
              info.stepRow=blocks.map(bounds);
              blocks.forEach((s,i)=>{
                const b=box(s);if((i&&b.left<box(blocks[i-1]).right)||b.width<44||b.height<44||b.top<0||b.right>innerWidth||b.bottom>innerHeight||
                  Math.abs((b.top+b.bottom-box(step).top-box(step).bottom)/2)>1||s.scrollWidth>s.clientWidth)issue.push('step geometry '+i);
              });
              inspect(step,'step-button');
              const value=step.querySelector('.pro-select-value');
              info.labelHeight=r(box(value).height);
              if(info.labelHeight>parseFloat(getComputedStyle(value).lineHeight)+0.5||value.scrollWidth>value.clientWidth||box(step).height!==44)issue.push('step label');
            }else if(!flags.allowFallback)issue.push('missing step button');

            const actions=['#newBookingPhone','#newBookingContactPicker','#newBookingRecentCalls','[data-family-open]'].map(s=>box(el(s)));
            if(actions.some((b,i)=>Math.abs((b.top+b.bottom-actions[0].top-actions[0].bottom)/2)>1||i&&b.left<actions[i-1].right))issue.push('phone row');
            const a=el('#newBookingAdvanced>summary'),b=box(a),footer=box(el('.booking-sheet-submit-bar'));
            info.gap=r(footer.top-b.bottom);if(info.gap<0)issue.push('footer');
            const span=el('#newBookingAdvancedSummary');
            const rg=document.createRange();rg.selectNodeContents(span);
            for(const line of rg.getClientRects())if(line.height&&(line.top<b.top||line.bottom>b.bottom||line.right>b.right||line.left<b.left))issue.push('advanced text');
          }
          if(flags.pager){
            const tabs=el('.qv-tabs'),active=el('.qv-tabs button[aria-pressed=true]'),a=box(tabs),b=box(active);
            const st=getComputedStyle(tabs,'::before'),dx=new DOMMatrixReadOnly(st.transform==='none'?'':st.transform).m41;
            const mid=a.left+tabs.clientLeft+parseFloat(st.left)+dx+parseFloat(st.width)/2;
            const range=document.createRange();range.selectNodeContents(active);const label=range.getBoundingClientRect();
            const btns=[...document.querySelectorAll('.qv-pages button')],c=box(btns[0]),d=box(btns[1]);
            info.pager=[r(c.left-a.left),r(a.right-d.right),r(b.left+b.width/2-mid),r(label.x+label.width/2-mid),st.content];
            if(info.pager.slice(0,4).some(x=>!Number.isFinite(x)||Math.abs(x)>1)||st.content==='none')issue.push('indicator');
            if(box(tabs.firstChild).left<c.right||box(tabs.lastChild).right>d.left)issue.push('arrows');
            btns.forEach((e,i)=>inspect(e,'page'+i));[...tabs.children].forEach((e,i)=>inspect(e,'tab'+i));
          }
          if(flags.grid){
            const cells=[...document.querySelectorAll('.qv-grid button')];if(cells.length!==6)issue.push('six slots');
            cells.forEach((e,i)=>{inspect(e,'slot'+i);const b=box(e);if(i%3&&b.left<box(cells[i-1]).right||i>=3&&b.top<box(cells[i-3]).bottom)issue.push('slot overlap')});
          }
          if(flags.series){
            const inp=el('#seriesCountInput'),b=box(inp),rg=document.createRange();rg.selectNodeContents(inp.parentNode.firstChild);
            info.counter=[inp.value,r(b.left-rg.getBoundingClientRect().right),r(box(el('#seriesCountUnit')).left-b.right)];
            if(Number(inp.value)!==flags.series||info.counter.slice(1).some(n=>n<4))issue.push('number');
          }
          if(flags.list){
            const rows=[...document.querySelectorAll('.series-visit')];
            info.list=rows.map((e,i)=>{inspect(e,'visit'+i);const a=e.querySelector('strong'),b=e.querySelector('em');
              if(box(a).right>box(b).left&&box(a).bottom>box(b).top||b.scrollWidth>b.clientWidth||e.scrollWidth>e.clientWidth)issue.push('status');
              return b.textContent});
            if(rows.length!==2||!info.list.some(x=>x.includes('Занято')))issue.push('busy status');
            if(scroll(el('.series-overlay-body')).some(n=>n>0))issue.push('list scroll');
          }
          return info;
        },{selectors,flags});
        row.steps[label]=state;
        if(strict)row.fail.push(...state.issue.map(v=>label+' '+v));
        await p.screenshot({path:process.env.QA+'/'+row.prefix+'-'+label+'.png'});
      };
      const evening=async()=>{
        await click(tabs+' button:nth-child(3)');await wait(cell('16:00'));await wait(pages+' button:last-child');await settle();
        assert.equal(await p.locator(tabs+' button[aria-pressed=true]').textContent(),'Вечер');
      };
      await evening();
      if(fallback){
        assert(row.omitted.includes('booking-twelve.'+mode.slice(3)));
        await click(cell('16:00'));await settle();assert.equal(await p.evaluate(()=>newBookingTime),'16:00');
        await shot('fallback',reg);assert(await p.locator(S).isEnabled());
      }else{
        const stepBox='.qv-step .pro-select-trigger', step='#newBookingStep', detail='#newBookingClientSuggestions[data-recent]';
        const pickStep=async n=>{
          await click(stepBox);const option='.pro-select-dialog[open] .pro-select-option[data-option-index="'+[5,10,15,30].indexOf(n)+'"]';
          await wait(option);
          if(n===5)await shot('choices',[option]);
          await click(option);
          await wait(grid+' button');await settle();
          const slots=await p.evaluate(()=>[...newBookingSlots]);
          const all=['11:00','13:00','16:00','16:05','16:10','16:15','16:30','17:00','17:30','18:00','18:15','18:30','19:00','19:25','19:30'];
          assert.deepEqual(slots,all.filter(v=>Number(v.slice(-2))%n===0));
          assert.equal(await p.inputValue(step),String(n));
          const size=await p.locator(stepBox).evaluate(b=>{const s=b.querySelector('.pro-select-value');return [b.getBoundingClientRect().height,s.offsetHeight,s.scrollWidth<=s.clientWidth]});
          (row.labelSizes??={})[n]=size;
          assert(size[0]===44&&size[1]<=20&&size[2],'single line step '+n);
          assert.equal(await p.evaluate(()=>newBookingDurationMinutes()),60);
        };
        await wait(stepBox);
        assert.equal(await p.inputValue(step),'30');
        if(mode==='native'||mode==='recent-last'){
          await click('#newBookingRecentClients');await wait(detail);await settle();
          const count=await p.locator(detail+' [data-new-booking-client]').count();
          assert.equal(count,20);
          const valid=await p.locator(detail+' small').evaluateAll(nodes=>nodes.length===20&&nodes.every(n=>{
            const b=n.getBoundingClientRect(),r=document.createRange();r.selectNodeContents(n);const t=r.getBoundingClientRect();
            return /^\+7 \(000\) 000-0[01]-[0-9]{2}$/.test(n.textContent)&&t.left>=b.left&&t.right<=b.right+0.1&&t.bottom<=b.bottom+1&&t.top>=0&&t.right<=innerWidth&&n.scrollWidth<=n.clientWidth
          }));
          assert(valid,'full synthetic phone labels visible');
          const first=p.locator(detail+' button').first();
          assert.equal(await first.locator('.bt-visit-count').innerText(),'13 визитов');
          assert.match(await first.locator('time[datetime="2026-12-13"]').innerText(),/13\s+дек\.?\s+2026/);
          assert.equal(await p.locator(detail+' .bt-visits').count(),1);
          assert(await first.locator('.client-framed-count').evaluate(e=>getComputedStyle(e).display==='none'));
          assert(await first.evaluate(e=>{
            const v=e.querySelector('.bt-visits').getBoundingClientRect(),t=e.querySelector('small').getBoundingClientRect(),b=e.getBoundingClientRect();
            return v.left>=t.right&&v.bottom<=b.bottom&&v.top>=b.top&&v.right<=b.right&&e.scrollWidth<=e.clientWidth;
          }));
          if(mode==='recent-last'){
            const last=detail+' [data-new-booking-client="19"]';await p.locator(last).scrollIntoViewIfNeeded();
            await shot('recent-end',[last]);await click(last);await wait('#newBookingSelectedClient');
            assert((await p.inputValue(N))==='Тестовый клиент 20');continue;
          }
          await shot('recent',[detail+' button:first-child']);
          await p.keyboard.press('Escape');await p.locator(detail).waitFor({state:'hidden'});await settle();
        }
        await pickStep(5);await evening();await click(cell('16:05'));await settle();
        assert.equal(await p.evaluate(()=>newBookingTime),'16:05');
        assert.match(await p.getAttribute(S,'data-qv-total'),/16:05–17:05/);
        await shot('fine',[...reg,stepBox],{reg:true,pager:true,grid:true});
        await pickStep(10);assert.equal(await p.evaluate(()=>newBookingTime),'');
        await evening();await click(cell('16:10'));await settle();assert.equal(await p.evaluate(()=>newBookingTime),'16:10');
        await pickStep(15);assert.equal(await p.evaluate(()=>newBookingTime),'');
        await evening();await click(pages+' button:last-child');await wait(cell('18:15'));await click(cell('18:15'));await settle();
        assert.equal(await p.evaluate(()=>newBookingTime),'18:15');
        assert.match(await p.getAttribute(S,'data-qv-total'),/18:15–19:15/);
        await shot('quarter',[...reg,stepBox],{reg:true,pager:true});
        await pickStep(30);assert.equal(await p.evaluate(()=>newBookingTime),'');
        await evening();
        await shot('late',reg,{pager:true,grid:true,reg:true});
        const ys=['late','fine','quarter'].map(label=>row.steps[label].stepRow[2][1]);
        if(Math.max(...ys)-Math.min(...ys)>1)row.fail.push('step row moved');
        if(strict){
          await click(pages+' button:last-child');await wait(cell('19:30'));await click(pages+' button:first-child');await wait(cell('16:00'));
        }
        await click(cell('16:00'));await settle();
        assert.equal(await p.evaluate(()=>newBookingTime),'16:00');
        await shot('selected',reg,{pager:true,grid:true,reg:true});
        if(!before){
          await click('[data-new-booking-mode="block"]');await wait('.bt-durations button[data-minutes="60"]');await settle();
          await click('.bt-durations button[data-minutes="60"]');await settle();await evening();await click(cell('16:00'));
          assert.equal(await p.inputValue('#newBookingBlockDuration'),'60');
          assert.equal(await p.locator('#newBookingStep').count(),0);
          await shot('block',[S,A,'.bt-end','.bt-durations button[data-minutes="60"]'],{pager:true,grid:true});
          await click('[data-new-booking-mode="client"]');await wait(C);await settle();await evening();await click(cell('16:00'));await settle();
        }
        await click(A);await wait(count);
        await shot('more',[count,'[data-series-step="1"]',S],{series:1});
        await click('[data-series-step="1"]');await wait('#seriesShowDates');await settle();
        assert.equal(await p.locator('#newBookingStep').count(),0);
        await shot('series',[count,'#seriesShowDates',S],{series:2});
        await click('#seriesShowDates');await wait('#seriesOverlay[open] .series-visit');await shot('list',[],{list:true});
        await p.keyboard.press('Escape');await p.locator('#seriesOverlay').waitFor({state:'hidden'});
        await click('[data-series-step="-1"]');await settle();
        await click('#newBookingAdvanced>.bt-button:not(.bt-series-switch)');await wait(C);await settle();
        await click(F);await wait(E);assert.match(await p.innerText(E),/имя контактного лица/);
        if(!before){
          await p.setViewportSize({width,height:Math.round(height*0.56)});await settle();
          await p.setViewportSize({width,height});
        }
        await shot('guest-error',[...reg,E],{reg:true});
      }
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
  if(!before){
    for(const n of ['provider.html','provider.js','quick-visit.css','booking-twelve.css','quick-visit.js','booking-twelve.js','repeat-series-plan.js','family-bookings.js'])assert.equal(f.sourceHashes[n],proof.files[n].sha256,n);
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
