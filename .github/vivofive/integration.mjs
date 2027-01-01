import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const before=head==='e3f6dc2606962bafb9a7ceb301fa89b92f717add';
const pub=kind==='public';
let prep,proof;
{
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"910668c621f5121f88f26be307c3a13f0a554c314d06c50ba0275aa540dec9ae".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,before?1222:1223);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,378);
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
if(!before)setups.push([360,640,'reverse'],[320,640,'reverse']);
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
      const v=before?1222:1223;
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
      await open(false);await wait(cell('11:00'));await click(cell('11:00'));await settle();
      const detail='#newBookingClientSuggestions[data-recent]',sel='#newBookingSelectedClient',change=sel+' button:not([data-open-selected-client])',when='#newBookingWhen',editor='#newBookingDateTimeEditor';
      const recents=async()=>{await click('#newBookingRecentClients');await wait(detail);await settle();};
      await recents();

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
      await snap('recent');
      const choose=async(index)=>{const s=detail+' [data-new-booking-client="'+index+'"]';await p.locator(s).scrollIntoViewIfNeeded();await click(s);await wait(sel);await settle()};
      const inspect=async(label,empty,editing)=>{
        await shot(label,[change,sel+' [data-open-selected-client]',when,A,S,'#newBookingClientFields>[data-family-open]', '#newBookingModeToggle button:first-child','#bookingSheet .booking-sheet-close']);
        const data=await p.evaluate(sel=>{
          const host=document.querySelector(sel),q=n=>host.querySelector(n),history=q('.new-booking-visit-history'),phone=q('small'),name=q('strong'),avatar=q('.new-booking-selected-avatar'),badge=q('.client-framed-count');
          const vis=e=>!!e&&e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&e.getBoundingClientRect().width>0;
          const fits=e=>!vis(e)||e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1;
          const span=history&&new Range();if(span)span.selectNodeContents(history);
          const b=host.getBoundingClientRect(),r=span?.getBoundingClientRect();
          return {history:history?.textContent?.trim().replace(/\s+/g,' '),old:vis(badge),copy:vis(history),present:host.hasAttribute('data-visit-count'),under:!vis(history)||(r.top>=phone.getBoundingClientRect().bottom-1&&r.bottom<=b.bottom&&r.left>=b.left&&r.right<=b.right),avatar:vis(avatar)&&vis(q('.client-framed-photo')),fits:[host,history,phone].every(fits),long:name.textContent.length>=32,editing:!document.querySelector('#newBookingDateTimeEditor').hidden,phone:vis(phone)};
        },sel);
        row.steps[label].client=data;
        if(!empty)assert(data.long);
        if(!before){
          assert.equal(data.editing,editing);assert(data.avatar&&data.present&&!data.old&&data.fits&&data.under&&data.phone);
          assert.equal(data.copy,!empty);
          if(empty)assert.equal(data.history,'');else assert.match(data.history,/^13 визитов · Последний 13 дек\.? 2026$/);
        }
      };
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
      const gesture=async(direction,area=grid)=>{
        const b=await p.locator(area).boundingBox(),x=b.x+b.width*(direction===1?.79:.21),y=b.y+24;
        const cdp=await p.context().newCDPSession(p);
        try{
          const dispatch=(type,dx)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:x+dx,y,id:1}]});
          await dispatch('touchStart',0);
          for(const d of [15,40,72,98])await dispatch('touchMove',-d*direction);
          await dispatch('touchEnd',0);
        }finally{await cdp.detach()}
        await settle();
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
      const navCheck=async(prefix,initial)=>{
        const tag=prefix+'evening';
        await ensurePeriod(even,'16:00');
        if(!prefix)await inspect(tag,false,true);else await shot(tag,[S,even,early,noon]);
        const start=await controls(tag);
        assert.equal(start.date,initial.date);
        const normal=await geometry(tag,start,every30);
        test(!normal.nav&&start.page===null,tag+' nav unnecessary');
        test(!shifted(initial,start),tag+' period positions');
        compareGrid(row.steps[prefix?'block':'expanded'].geometry,normal,tag);
        await pickStep(5);
        // Block mode inherited the chosen 19:00. It must open on the page with that time.
        if(prefix){
          await ensurePeriod(even,'19:00');
          assert.equal(await p.getAttribute(cell('19:00'),'aria-pressed'),'true');
          assert.equal(await p.locator(pages+' .qv-status').innerText(),'2/2');
          await click(prev);await wait(cell('16:00'));await settle();
        }else await ensurePeriod(even,'16:00');
        const many=tag+'-many',last=tag+'-next';
        await shot(many,[next,S,early,even]);const a=await controls(many);
        const first=await geometry(many,a,dates.slice(0,8));
        test(first.nav&&a.page?.enabled&&a.page.fits&&a.page.label==='Следующие варианты с '+dates[8],tag+' next hit');
        test((first.gap===null||first.gap>=0)&&first.summaryFits,tag+' summary gap');
        assert.equal(await p.locator(pages+' .qv-status').innerText(),'1/2');
        test(!shifted(start,a),tag+' many periods');compareGrid(normal,first,many);
        assert(await p.locator(prev).isDisabled());await click(next);await wait(cell('19:30'));await settle();
        await shot(last,[prev,S,even]);const b=await controls(last),second=await geometry(last,b,dates.slice(8));
        compareGrid(first,second,last);
        test((second.gap===null||second.gap>=0)&&second.summaryFits,tag+' summary last');
        assert.equal(await p.locator(pages+' .qv-status').innerText(),'2/2');
        assert(await p.locator(next).isDisabled());assert(await p.locator(prev).isEnabled());
        await click(prev);await wait(cell('16:00'));await settle();
        const value=await p.evaluate(()=>newBookingTime);
        await gesture(1);await wait(cell('19:30'));await gesture(-1);await wait(cell('16:00'));
        assert.equal(await p.evaluate(()=>newBookingTime),value);
        const anchor=prefix?'19:00':'16:00';
        await gesture(-1);await wait(cell('13:00'));await gesture(1,tabs);await wait(cell(anchor));
        if(!prefix){await gesture(1);await wait(cell('19:30'));}
        await gesture(-1,tabs);await wait(cell('13:00'));
        await gesture(1,tabs);await wait(cell(anchor));assert.equal(await p.evaluate(()=>newBookingTime),value);
        row.steps[tag].swiped=true;
        await pickStep(30);await ensurePeriod(even,'16:00');
        await click(cell('19:00'));await settle();assert.equal(await p.evaluate(()=>newBookingTime),'19:00');
      };
      await choose(0);await inspect('selected',false,false);
      const collapsed=await controls('selected');
      test(collapsed.enabled&&collapsed.bg==='rgb(167, 45, 91)'&&collapsed.fg==='rgb(255, 255, 255)','contrast');
      test(collapsed.link==='rgb(136, 64, 94)','links');
      test(collapsed.bottom<=20,'bottom gap');
      await click(when);await wait(editor);await inspect('expanded',false,true);
      const morning=await controls('expanded');test(!morning.focusDate,'touch date');
      const am=await geometry('expanded',morning,['11:00']);
      await ensurePeriod(noon,'13:00');
      await shot('midday',[early,noon,even,S]);const noonView=await controls('midday');
      const day=await geometry('midday',noonView,['13:00']);
      test(!shifted(morning,noonView),'midday positions');compareGrid(am,day,'midday');
      await navCheck('',morning);
      if(await p.locator(editor).isVisible())await click(when);
      await inspect('chosen',false,false);
      await p.locator(when).focus();await p.keyboard.press('Enter');await wait(editor);await settle();
      test(await p.evaluate(()=>document.activeElement?.id==='newBookingDate'),'keyboard date');
      await snap('keyboard');
      await click(when);await settle();assert(await p.locator(editor).isHidden());
      await click('[data-new-booking-mode="block"]');await wait(tabs);await settle();
      await pickStep(30);await ensurePeriod(early,'11:00');
      await shot('block',[S,early,even]);const bm=await controls('block');
      await geometry('block',bm,['11:00']);
      await navCheck('block-',bm);
      await click('[data-new-booking-mode="client"]');await wait(sel);await settle();
      await click(change);await wait(N);await settle();
      const nextName='Тестовый клиент 20';
      await p.fill(N,nextName);
      const nextChoice=p.locator('#newBookingClientSuggestions [data-new-booking-client]').filter({hasText:nextName});
      await nextChoice.waitFor({state:'visible'});assert.equal(await nextChoice.count(),1);
      assert.equal(await nextChoice.evaluate(e=>e.type),'button');await nextChoice.click();await wait(sel);await settle();
      assert.equal(await p.inputValue(N),nextName);await inspect('zero',true,!(await p.evaluate(()=>newBookingTime)));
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
