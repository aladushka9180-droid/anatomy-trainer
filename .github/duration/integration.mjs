import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const before=head==='8cb2cde25decf11c966721d50541f8da9cb98290';
const pub=kind==='public';
let prep,proof;
{
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"c157bba22117656f0d12fb66f2490c0558ba79c8718b23968a3a7dddd3b5424d".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,before?1223:1224);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,378);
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
      const A='#newBookingAdvanced>summary',S='#newBookingSubmit',C='#newBookingRecentCalls',F='[data-family-open]',P='#newBookingPhone',T='#newBookingContactPicker',N='#newBookingName',E='#newBookingError',grid='#newBookingTimes .qv-grid',tabs='#newBookingTimes .qv-tabs',pages='#newBookingTimes .qv-pages';
      const reg=[N,P,T,C,F,A,S],cell=t=>grid+' button[data-new-booking-time="'+t+'"]';
      if(mode==='reverse')await p.evaluate(()=>{const a=document.querySelector('link[href^="booking-twelve.css?"]'),b=document.querySelector('link[href^="new-booking-card.css?"]');if(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)a.before(b);else b.before(a);});
      await settle();
      row.links=await p.evaluate(()=>[...document.styleSheets].filter(s=>s.href&&/\/(new-booking-card|booking-twelve)\.css\?/.test(s.href)).filter(s=>{try{return s.cssRules.length>0}catch{return false}}).map(s=>s.href.split('/').pop()));
      row.styleReady=await p.evaluate(()=>getComputedStyle(document.getElementById('bookingSheet')).getPropertyValue('--bt-ready').trim());
      if(mobile)assert.equal(row.styleReady,'1');
      const v=before?1223:1224;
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
      const sel='#newBookingSelectedClient',when='#newBookingWhen';
      const controls=async(label)=>{
        const stats=await p.evaluate(({S,sel,tabs,pages,grid,when})=>{
          const el=s=>document.querySelector(s),box=e=>e.getBoundingClientRect();
          const bg=e=>getComputedStyle(e).backgroundColor,ink=e=>getComputedStyle(e).color;
          const visible=e=>e&&e.getClientRects().length&&box(e).width>0;
          const fit=e=>visible(e)&&e.scrollHeight<=e.clientHeight+1&&e.scrollWidth<=e.clientWidth+1&&box(e).left>=0&&box(e).right<=innerWidth+.01&&box(e).bottom<=innerHeight+.01;
          const sub=el(S),buttons=[...document.querySelectorAll(tabs+' button')],more=el(pages+' button:last-child');
          const ret={bottom:Math.round(innerHeight-box(sub).bottom),bg:bg(sub),fg:ink(sub),enabled:!sub.disabled&&sub.getAttribute('aria-disabled')!=='true',focusDate:document.activeElement?.id==='newBookingDate',
            link:visible(el(sel+' button'))?ink(el(sel+' button')):null};
          if(!visible(el(tabs)))return ret;
          return {...ret,positions:buttons.map(b=>[box(b).x,box(b).width]),tabFits:buttons.every(b=>fit(b)&&box(b).width>=44&&box(b).height>=44),page:visible(more)?{label:more.getAttribute('aria-label'),copy:more.innerText,enabled:!more.disabled,fits:fit(more)&&box(more).width>=44&&box(more).height>=44}:null,
            times:[...document.querySelectorAll(grid+' button')].map(b=>b.dataset.newBookingTime),date:el('#newBookingDate').value};
        },{S,sel,tabs,pages,grid,when});
        row.steps[label].info=stats;
        if(stats.positions)test(stats.tabFits,label+' tab bounds');
        return stats;
      };
      const shifted=(first,second)=>first.positions.some(([x,w],i)=>Math.abs(x-second.positions[i][0])>0.15||Math.abs(w-second.positions[i][1])>0.15);
      const next=pages+' button:last-child',prev=pages+' button:first-child',even=tabs+' button:last-child',early=tabs+' button:first-child',noon=tabs+' button:nth-child(2)';
      const dates=['16:00','16:05','16:10','16:15','16:20','16:30','17:00','17:30','18:00','18:15','18:30','19:00','19:25','19:30'],every30=dates.filter(x=>+x.slice(-2)%30===0);
      const pickStep=async n=>{
        const trigger='.qv-step .pro-select-trigger';await wait(trigger);await click(trigger);
        const option='.pro-select-dialog[open] .pro-select-option[data-option-index="'+[5,10,15,30].indexOf(n)+'"]';
        await wait(option);await click(option);await wait(grid+' button');await settle();
        assert.equal(await p.inputValue('#newBookingStep'),String(n));
      };
      const ensurePeriod=async(btn,first)=>{
        await wait(btn);
        if(await p.getAttribute(btn,'aria-pressed')!=='true')await click(btn);
        await wait(cell(first));await settle();
      };
      const geometry=async(tag,info,list)=>{
        assert.deepEqual(info.times,list,tag+' visible slots');
        const result=await p.evaluate(({grid,tabs,pages,S})=>{
          const el=s=>document.querySelector(s),box=e=>e.getBoundingClientRect();
          const slots=Array.from(el(grid).querySelectorAll('button')),bounds=slots.map(box),first=bounds[0],nav=el(pages);
          const fits=slots.every((e,i)=>{const b=bounds[i];return b.width>=44&&b.height>=44&&e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1&&b.left>=0&&b.right<=innerWidth+.01&&e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));});
          const cols=bounds.filter(b=>Math.abs(first.y-b.y)<.2).length;
          const rows=new Set(bounds.map(b=>Math.round(b.top))).size;
          const bp=box(el(grid)),bt=box(el(tabs)),bs=box(el(S));
          const adv=el('#newBookingAdvanced>summary'), gap=nav.getClientRects().length&&adv?.getClientRects().length?box(nav).left-box(adv).right:null;
          const plusHit=gap===null || adv.contains(document.elementFromPoint(box(adv).right-16,box(adv).top+22));
          const navFits=!nav.getClientRects().length || (box(nav).top>=bp.bottom-.1&&box(nav).right<=innerWidth+.01&&box(nav).bottom<=bs.top+.01&&[...nav.querySelectorAll('button')].every(b=>box(b).width>=44&&box(b).height>=44));
          return {plusHit,navFits,fits,cols,rows,gap,summaryFits:gap===null||adv.scrollWidth<=adv.clientWidth+1&&adv.scrollHeight<=adv.clientHeight+1,nav:nav.getClientRects().length>0,coords:[bt.x,bt.y,bt.width,bt.height,bp.x,bp.y,bp.width,bp.height,bs.y],pressed:slots.filter(e=>e.getAttribute('aria-pressed')==='true').map(e=>e.dataset.newBookingTime)};
        },{grid,tabs,pages,S});
        row.steps[tag].geometry=result;
        test(result.plusHit&&result.navFits,tag+' pager bounds');
        test(result.fits&&result.cols===Math.min(list.length,4)&&result.rows===Math.ceil(list.length/4),tag+' slot size');
        return result;
      };
      const compareGrid=(a,b,tag)=>test(a.coords.every((x,i)=>Math.abs(x-b.coords[i])<=.5),tag+' stable layout');
      const block='[data-new-booking-mode="block"]',client='[data-new-booking-mode="client"]';
      const fast=n=>'.bt-durations button[data-minutes="'+n+'"]';
      const days=every30.slice(0,-1);
      const readState=()=>p.evaluate(()=>{
        const e=s=>document.querySelector(s),box=s=>{const b=e(s)?.getBoundingClientRect();return b?[b.x,b.y,b.width,b.height]:null};
        const period=e('.qv-tabs [aria-pressed=true]')?.textContent;
        const end=e('.bt-end')?.textContent;
        const details=['.booking-sheet-panel','#bookingSheetTitle','#newBookingModeToggle','#newBookingForm','.new-booking-layout','#newBookingClientFields','#newBookingBlockFields','#newBookingBlockDurationField','.bt-durations','#newBookingDateTimeSection','#newBookingDateTimeEditor','#newBookingTimes','.booking-time-warning','.booking-time-guide','.booking-time-slots-nearby','.booking-more-times','#newBookingAdvanced','.booking-sheet-submit-bar','.qv-picker','.new-booking-phone-control','#newBookingPhone','.new-booking-phone-actions'].map(s=>{
          const el=e(s);if(!el||!el.getClientRects().length)return null;
          const c=getComputedStyle(el),b=box(s);return [s,+b[1].toFixed(2),+b[3].toFixed(2),+b[2].toFixed(2),c.margin,c.padding,c.rowGap,c.minHeight];
        }).filter(Boolean);
        return {details,period,end,chosen:newBookingTime,mode:newBookingMode,step:Number(e('#newBookingStep')?.value),duration:newBookingDurationMinutes(),
          time:newBookingSlots.slice(),active:e('.bt-durations button[aria-pressed=true]')?.dataset.minutes,
          page:e('.qv-status')?.textContent,day:e('#newBookingDate').value,slots:box('#newBookingTimes'),panel:box('.booking-sheet-panel'),bar:box('#newBookingSubmit'),top:box('#newBookingModeToggle'),keys:box('.bt-durations')};
      });
      const cap=async(label,expected='Вечер',n=60,chosen='',list=null)=>{
        const targets=[S,A,early,even,noon,client,block];
        if(n)targets.push(...[15,30,60,90].map(fast));
        else targets.push('#bookingSheet .booking-sheet-close',N,P,T,C,F);
        await shot(label,targets);
        const info=await controls(label),state=row.steps[label].state=await readState();
        test(info.bottom<=20,label+' bottom '+info.bottom);
        test(state.period===expected,label+' wrong period '+state.period);
        assert.equal(state.chosen,chosen,label+' selection');
        assert.equal(state.day,'2027-01-06');
        if(n){
          assert.equal(state.mode,'block');assert.equal(state.duration,n);assert.equal(state.active,String(n));
          if(!chosen)assert.equal(state.end,'');
        }else assert.equal(state.mode,'client');
        const actual=state.time.filter(t=>state.period==='Утро'?t<'13:00':state.period==='День'?t>='13:00'&&t<'16:00':t>='16:00');
        const page=Number(state.page?.split('/')[0]||1);
        const g=await geometry(label,info,actual.slice(8*(page-1),8*page));
        if(list&&state.period===expected)test(JSON.stringify(list)===JSON.stringify(info.times),label+' visible choices');
        test(g.gap===null||g.gap>=0,label+' summary');
        test(!chosen||g.pressed[0]===chosen,label+' pressed');
        return state;
      };
      const stable=(old,next,label)=>{
        for(const k of ['bar','top','keys','slots']){
          if(!old[k]||!next[k])continue;
          test(Math.abs(old[k][1]-next[k][1])<=.5,label+' moved '+k+' '+(next[k][1]-old[k][1]));
        }
      };
      const change=async(n,label,inspect=false)=>{
        const prev=await readState();
        let release,seen=false;
        const gate=new Promise(r=>release=r);
        const match=u=>u.origin===f.origin&&u.pathname.endsWith('/rpc/get_provider_block_slots_v141');
        const handle=async r=>{seen=true;await gate;await r.fallback()};
        if(inspect)await p.route(match,handle);
        const done=p.waitForResponse(r=>match(new URL(r.url()))&&r.request().method()==='POST'&&r.request().postDataJSON().p_duration===n).catch(()=>null);
        try{
          await click(fast(n));
          if(inspect){
            await wait('#newBookingTimes > span:only-child');
            await shot(label+'-loading',[A,S,fast(n)]);
            const m=row.steps[label+'-loading'].state=await readState();
            assert(seen);assert.equal(m.chosen,'');assert.equal(m.time.length,0);
            stable(prev,m,label+' loading');
          }
        }finally{release()}
        const res=await done;
        assert.equal(res?.status(),200,label+' schedule');
        if(inspect)await p.unroute(match,handle);
        await wait('#newBookingTimes button[data-new-booking-time]');await settle();
      };
      await open(false);await wait(cell('11:00'));
      await cap('client','Утро',0);
      await ensurePeriod(even,'16:00');await cap('client-evening','Вечер',0,'',every30);
      await click(block);await wait(fast(60));await wait(grid+' button');await settle();
      await pickStep(30);await ensurePeriod(even,'16:00');
      const first=await cap('block60','Вечер',60,'',days);
      await change(30,'block30',true);
      const second=await cap('block30','Вечер',30,'',every30);stable(first,second,'60 to 30');
      await ensurePeriod(even,'16:00');await change(60,'back60');
      const third=await cap('back60','Вечер',60,'',days);stable(first,third,'30 to 60');
      await ensurePeriod(even,'16:00');await pickStep(5);await ensurePeriod(even,'16:00');
      await click(next);await wait(cell('19:00'));await settle();
      await cap('page2','Вечер',60,'',dates.slice(8,12));
      await change(30,'page30');
      const afterPage=await cap('page30','Вечер',30,'',dates.slice(8));
      test(afterPage.page==='2/2','page restore');
      if(afterPage.period!=='Вечер')await ensurePeriod(even,'16:00');
      if(!await p.locator(cell('19:00')).isVisible()){await click(next);await wait(cell('19:00'));}
      await click(cell('19:00'));await settle();
      await change(60,'keep60');
      const keep=await cap('keep60','Вечер',60,'19:00',dates.slice(8,12));assert.equal(keep.end,'До 20:00');
      await change(30,'keep30');
      const keep2=await cap('keep30','Вечер',30,'19:00',dates.slice(8));assert.equal(keep2.end,'До 19:30');
      await pickStep(30);await click(cell('19:30'));await settle();
      const last=await cap('selected','Вечер',30,'19:30',every30);assert.equal(last.end,'До 20:00');
      await change(60,'invalid');await shot('invalid',[S,A,fast(60)]);
      const denied=row.steps.invalid.state=await readState();
      const warning='#newBookingTimes>.booking-time-warning';
      await wait(warning);
      assert((await p.innerText(warning)).includes('19:30'));
      assert(await p.locator(warning).evaluate(e=>e.scrollHeight<=e.clientHeight+1&&e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().bottom<=innerHeight));
      assert.equal(denied.chosen,'');assert(!denied.time.includes('19:30'));assert.equal(denied.end,'');
      await change(90,'absent');await shot('absent',[S,A,fast(90)]);
      const none=row.steps.absent.state=await readState();
      assert.equal(none.chosen,'');assert(none.time.length&&none.time.every(t=>t<'16:00'));assert.notEqual(none.period,'Вечер');
      await close();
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
