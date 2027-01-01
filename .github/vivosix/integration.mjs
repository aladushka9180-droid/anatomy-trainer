import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const before=head==='f63fdd99c5949242918b8fa89183a5bbc562ea7d';
const pub=kind==='public';
let prep,proof;
{
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"0d033d994a0add4b90d0620210fae0910b1ae022e457fbf71acc59952cbd1b56".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,1219);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,343);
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
const setups=[[360,722,'native'],[360,640,'native'],[320,640,'nav'],[390,844,'native'],[760,900,'native'],[1440,900,'desktop']];
if(!before)setups.push([360,722,'reverse'],[360,640,'reverse']);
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
      if(mobile)assert.equal(row.styleReady,'1');
      const v=before?1218:1219;
      const css=['quick-visit.css?v='+v,'booking-twelve.css?v='+v];if(mode==='reverse')css.reverse();if(mode==='no-css')css.pop();assert.deepEqual(row.links,css);
      const snap=label=>p.screenshot({path:process.env.QA+'/'+row.prefix+'-'+label+'.png'});
      const test=(ok,msg)=>{if(!ok)(before?(row.baseline??=[]):row.fail).push(msg)};
      const checkMenu=async(label,section=false)=>{
        await settle();
        const s=section?'#organizationSectionNav':'.provider-mobile-nav';
        const m=await p.evaluate(sel=>{
          const nav=document.querySelector(sel),b=nav.getBoundingClientRect();
          const buttons=[...nav.querySelectorAll('button')].filter(e=>e.checkVisibility()&&e.getBoundingClientRect().width);
          return {scroll:nav.scrollWidth-nav.clientWidth,delta:document.documentElement.scrollWidth-innerWidth,buttons:buttons.map(e=>{
            const t=e.querySelector('span:not(.ui-icon,.mobile-nav-badge)')||e,x=e.getBoundingClientRect();
            const r=document.createRange();r.selectNodeContents(t);const z=r.getBoundingClientRect();
            return [e.dataset.providerView||e.dataset.sectionTarget,t.textContent.trim(),x.width,x.height,t.scrollWidth-t.clientWidth,
              x.left>=b.left-1&&x.right<=b.right+1&&z.left>=x.left-1&&z.right<=x.right+1&&z.bottom<=x.bottom+1&&z.top>=x.top-1&&x.left>=-1&&x.right<=innerWidth+1&&x.bottom<=innerHeight+1&&x.top>=-1,
              e.contains(document.elementFromPoint(x.x+x.width/2,x.y+x.height/2))];
          })};
        },s);
        row.steps[label]=m;
        if(section)assert.deepEqual(m.buttons.map(x=>x[0]),['commercePanel','benefitsPanel','certificateDesignerPanel','loyaltyPanel','retentionPanel']);
        if(!section)assert.deepEqual(m.buttons.map(x=>x[0]),['bookings','clients','analytics','organization','more']);
        test(m.scroll<=1&&m.delta<=1&&m.buttons.length===5&&m.buttons.every(x=>x[4]<=1&&x[5]&&x[6]&&(section||x[2]>=43.99)),'labels '+label);
        await snap(label);
      };
      if(mobile)await checkMenu('menu');
      if(mode!=='nav'){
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
        await open(true);
        const hist='#newBookingHistoricalTime',pm='#newBookingHistoricalPaymentMethod',amt='#newBookingHistoricalAmount';
        await wait(hist);await wait('#newBookingHistoricalPayment');await wait(C);if(mobile)await wait(T);else assert(await p.locator(T).isHidden());
        const payButton='.new-booking-historical-payment-fields .pro-select-trigger';
        const pay=async (n,method,unpaid)=>{
          if(await p.locator(payButton).isVisible()){
            await click(payButton);
            const o='.pro-select-dialog[open] .pro-select-option[data-option-index="'+n+'"]';await wait(o);await click(o);
          }else await p.selectOption(pm,method);
          await settle();assert.equal(await p.inputValue(pm),method);
          assert.equal(await p.isDisabled(amt),unpaid);
          assert.equal(await p.inputValue(amt),unpaid?'0':'2500');
          assert.match(await p.textContent('#newBookingHistoricalPaymentHint'),unpaid?/долг/:/деньги/);
          assert.equal(await p.inputValue(N),'');assert.equal(await p.inputValue(P),'');
          if(mobile)await shot(method,[N,P,T,C,F,hist,amt,'#newBookingDate','#newBookingHistoricalPaymentHint','.booking-historical-time-hint',S,await p.locator(payButton).isVisible()?payButton:pm]);else{await snap(method);test(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'desktop flow');}
        };
        await pay(1,'transfer',false);await pay(3,'unpaid',true);await pay(1,'transfer',false);
        await close();
        if(mobile){
          await open(false);
          await wait(grid+' button');await wait(C);await wait(F);
          const order=async()=>p.evaluate(()=>{
            let d=document.getElementById('newBookingDateTimeSection'),a=document.getElementById('newBookingAdvanced');
            return [d.nextElementSibling===a,d.getBoundingClientRect().y,a.getBoundingClientRect().y];
          });
          const init=await order();
          await shot('initial',reg,{reg:true});test(init[0],'initial order');
          for(const input of [P,N]){
            await p.locator(input).tap();await p.setViewportSize({width,height:338});await settle();
            const done='.bt-bar > button.bt-button:visible';await wait(done);
            await snap(input.slice(11)+'-short');
            await p.setViewportSize({width,height});await settle();
            if(await p.locator(done).isVisible())await click(done);
            else await p.locator(input).blur();
            await settle();const after=await order();
            test(after[0]&&Math.abs(after[1]-init[1])<=1&&Math.abs(after[2]-init[2])<=1,'order '+input+' '+JSON.stringify([init,after]));
            await shot(input.slice(11)+'-return',reg,{reg:true});
          }
      const evening=async()=>{
        await click(tabs+' button:nth-child(3)');await wait(cell('16:00'));await wait(pages+' button:last-child');await settle();
        assert.equal(await p.locator(tabs+' button[aria-pressed=true]').textContent(),'Вечер');
      };
        const stepBox='.qv-step .pro-select-trigger', step='#newBookingStep', detail='#newBookingClientSuggestions[data-recent]';
        const pickStep=async n=>{
          await click(stepBox);const option='.pro-select-dialog[open] .pro-select-option[data-option-index="'+[5,10,15,30].indexOf(n)+'"]';
          await wait(option);
          if(n===5)await shot('choices',[option]);
          await click(option);
          await wait(grid+' button');await settle();
          const slots=await p.evaluate(()=>[...newBookingSlots]);
          const all=['11:00','13:00','16:00','16:05','16:10','16:15','16:20','16:30','17:00','17:30','18:00','18:15','18:30','19:00','19:25','19:30'];
          assert.deepEqual(slots,all.filter(v=>Number(v.slice(-2))%n===0));
          assert.equal(await p.inputValue(step),String(n));
          const size=await p.locator(stepBox).evaluate(b=>{const s=b.querySelector('.pro-select-value');return [b.getBoundingClientRect().height,s.offsetHeight,s.scrollWidth<=s.clientWidth]});
          (row.labelSizes??={})[n]=size;
          assert(size[0]===44&&size[1]<=20&&size[2],'single line step '+n);
          assert.equal(await p.evaluate(()=>newBookingDurationMinutes()),60);
        };
        await wait(stepBox);
        assert.equal(await p.inputValue(step),'30');
          const checkPeriod=async n=>{
            const period=await p.locator(tabs+' button[aria-pressed=true]').textContent();
            row.steps['step'+n]=period;
            test(period==='Вечер','period '+n+' '+period);
            await snap('step'+n);
            if(period!=='Вечер'&&before)await evening();
          };
          await pickStep(5);await evening();await click(cell('16:05'));await settle();
          assert.equal(await p.evaluate(()=>newBookingTime),'16:05');
          await shot('fine',[...reg,stepBox],{reg:true,pager:true,grid:true});
          await pickStep(10);assert.equal(await p.evaluate(()=>newBookingTime),'');await checkPeriod(10);
          await wait(cell('16:10'));await wait(cell('16:20'));await click(cell('16:10'));await settle();
          await pickStep(15);assert.equal(await p.evaluate(()=>newBookingTime),'');await checkPeriod(15);
          if(!await p.locator(cell('18:15')).isVisible())await click(pages+' button:last-child');
          await wait(cell('18:15'));await click(cell('18:15'));await settle();assert.equal(await p.evaluate(()=>newBookingTime),'18:15');
          await pickStep(30);assert.equal(await p.evaluate(()=>newBookingTime),'');await checkPeriod(30);
          if(!await p.locator(cell('16:00')).isVisible())await click(pages+' button:first-child');
          await click('[data-new-booking-mode="block"]');await wait('.bt-durations button[data-minutes="60"]');await settle();
          await click('.bt-durations button[data-minutes="60"]');await settle();await wait(stepBox);
          assert.equal(await p.inputValue(step),'5');
          assert.equal(await p.inputValue('#newBookingBlockDuration'),'60');
          await evening();await click(cell('16:05'));await settle();
          const blockShot=async(n)=>{
            const stepInBlock=await p.evaluate(()=>{
              const a=[...document.querySelectorAll('#newBookingDateTimeEditor > .qv-action')],day=document.querySelector('.qv-day'),trigger=document.querySelector('.qv-step .pro-select-trigger');
              return [a[0],day,trigger,a[1]].map(b=>{const r=b.getBoundingClientRect();return [r.left,r.right,r.top,r.width,r.height,b.scrollWidth-b.clientWidth]});
            });
            row.steps['blockRow'+n]=stepInBlock;
            test(stepInBlock.every((b,i)=>b[3]>=44&&b[4]>=44&&b[5]<=1&&(!i||b[0]>=stepInBlock[i-1][1])&&Math.abs(b[2]-stepInBlock[0][2])<=1),'block time row '+n);
            await shot('block'+n,[S,A,'.bt-end','.bt-durations button[data-minutes="60"]',stepBox],{pager:true,grid:true});
          };
          assert.equal(await p.evaluate(()=>newBookingTime),'16:05');await blockShot(5);
          await pickStep(10);assert.equal(await p.evaluate(()=>newBookingTime),'');
          await wait(cell('16:10'));await click(cell('16:10'));await settle();await blockShot(10);
          await pickStep(15);assert.equal(await p.evaluate(()=>newBookingTime),'');
          await pickStep(30);
          assert.equal(await p.evaluate(()=>newBookingTime),'');
          assert.equal(await p.locator('.bt-end').textContent(),'');
          await shot('block30-empty',[S,A,'.bt-durations button[data-minutes="60"]',stepBox],{pager:true,grid:true});
          await click(cell('16:30'));await settle();assert.equal(await p.locator('.bt-end').textContent(),'До 17:30');
          await blockShot(30);await pickStep(10);
          await click('[data-new-booking-mode="client"]');await wait(stepBox);await settle();assert.equal(await p.inputValue(step),'30');
          await click('[data-new-booking-mode="block"]');await wait(stepBox);await settle();assert.equal(await p.inputValue(step),'10');
          await click('[data-new-booking-mode="client"]');await wait(C);await settle();await evening();await click(cell('16:00'));await settle();
          await click(A);await wait(count);
          await click('[data-series-step="1"]');await wait('#seriesShowDates');await settle();
          await shot('series',[count,'#seriesShowDates',S,'.bt-series-switch','.bt-series-switch+button'],{series:2});
          const gap=await p.locator('.bt-series-switch').evaluate(e=>{
            const a=e.getBoundingClientRect(),b=e.nextElementSibling.getBoundingClientRect();return [b.left-a.right,b.top-a.top]});
          row.steps.seriesGap=gap;test(gap[0]>=7.99&&Math.abs(gap[1])<2,'series gap '+gap);
          await close();
        }
      }
      if(mobile){
        await click('.provider-mobile-nav button[data-provider-view=organization]');
        await checkMenu('organization');
      }else await p.locator('button[data-provider-view=organization]:visible').first().click();
      await wait('[data-organization-group=sales]');await click('[data-organization-group=sales]');await settle();
      await checkMenu('sales',true);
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
    for(const n of ['provider.html','provider.js','quick-visit.css','booking-twelve.css','quick-visit.js','booking-twelve.js','repeat-series-plan.js','family-bookings.js','organization-group-navigation.css','provider-schedule-bpp-mobile.css'])assert.equal(f.sourceHashes[n],proof.files[n].sha256,n);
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
