// Real provider document. Only the local native fixture is reachable, including the embed.
const {chromium}=require('playwright-core'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=process.env.REVIEW_OUT,before=process.env.REVIEW_BEFORE==='1',stage=before?'before':'after';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org='33333333-3333-4333-8333-333333333333',user='11111111-1111-4111-8111-111111111111';
const reviews=()=>[5,3,4].map((rating,i)=>({review_id:id(i+1),client_name:'Учебный клиент '+(i+1),rating,service_name:i===1?'Консультация':'Массаж спины',
  service_id:id(90+(i%2)),created_at:'2026-12-'+(16-i)+'T11:00:00Z',review_text:['Очень бережно, спасибо!','Удобная запись, пришлось немного подождать.',''][i],published:i!==1}));
(async()=>{
  process.env.NATIVE_CAPTURE_ADDITIONAL='1';
  const {serveNativeCaptureFixture}=await import('../help/tools/native-capture-fixture.mjs');
  const f=await serveNativeCaptureFixture(),errors=[],blocked=[],checks=[];
  let browser,page,width,fixture;
  let hostMarkup='';
  const external=require('node:http').createServer((req,res)=>{
    if(req.url!=='/host.html'||req.method!=='GET')return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
      .end('<!doctype html><body style="margin:0">'+hostMarkup+'</body>');
  });
  const {fixture:build,candidate}=require('./portfolio-reviews-db.cjs');
  const {apply}=require('./portfolio-reviews-wiring.cjs');
  if(out)fs.mkdirSync(out,{recursive:true});
  try {
    await new Promise(resolve=>external.listen(0,'127.0.0.1',resolve));
    const hostUrl='http://127.0.0.1:'+external.address().port+'/host.html';
    browser=await chromium.launch();
    for(width of [390,760,1440]){
      const ctx=await browser.newContext({locale:'ru-RU',timezoneId:'Europe/Samara',viewport:{width,height:930},serviceWorkers:'block',acceptDownloads:true});
      const rows=reviews(),info={width};checks.push(info);
      if(!before){fixture=await build();await fixture.sql(candidate)}
      const writes=[],downloads=[];let fail=false,delay=null;
      info.reads=0;
      await ctx.routeWebSocket('**/*',ws=>{
        const u=new URL(ws.url());
        if(u.host!==new URL(f.origin).host||u.pathname!=='/realtime/v1/websocket')return ws.close();
        const peer=new WebSocket('ws://'+new URL(f.origin).host+u.pathname+u.search),pending=[];
        ws.onMessage(msg=>peer.readyState===1?peer.send(msg):pending.push(msg));
        peer.addEventListener('open',()=>{for(const msg of pending)peer.send(msg);pending.length=0});
        peer.addEventListener('message',e=>ws.send(typeof e.data==='string'?e.data:Buffer.from(e.data)));
        peer.addEventListener('error',()=>ws.close());peer.addEventListener('close',()=>ws.close());
        ws.onClose(()=>peer.close());
      });
      await ctx.route('**/*',async r=>{
        const q=r.request(),url=new URL(q.url()),name=url.pathname.split('/').pop();
        if(!before&&url.href===hostUrl)return r.continue();
        if(url.origin!==f.origin){blocked.push(url.hostname);return r.abort()}
        if(name==='get_provider_booking_reviews')return r.fulfill({json:rows});
        if(name==='list_minuta_provider_days_v192'||name==='get_minuta_provider_day_v192'){
          const a=q.postDataJSON(),day=d=>({date:d,start:'10:00',end:'18:00',onlineEnabled:true,revision:'example-'+d,timeZone:'Europe/Samara',hasOverride:false,working:true,slotInterval:30,breakStart:null,breakEnd:null,closures:[]});
          if(a.p_date)return r.fulfill({json:day(a.p_date)});
          const start=Date.parse(a.p_start),count=(Date.parse(a.p_end)-start)/86400000+1;
          return r.fulfill({json:Array.from({length:count},(_,i)=>day(new Date(start+i*86400000).toISOString().slice(0,10)))});
        }
        if(!before&&process.env.REVIEW_INTEGRATED!=='1'&&['provider.js','provider.html'].includes(name)){
          const response=await r.fetch();
          const body=apply(name,await response.text());
          return r.fulfill({response,body});
        }
        if(!before&&['get_minuta_portfolio_reviews','moderate_minuta_portfolio_review','get_minuta_review_widget'].includes(name)){
          const p=q.postDataJSON();
          if(name==='get_minuta_portfolio_reviews')info.reads++;
          if(name==='get_minuta_review_widget'){
            assert.deepEqual(Object.keys(p).sort(),['p_key','p_slug']);
            assert.equal(q.headers().authorization,undefined);
          }
          if(name==='moderate_minuta_portfolio_review')writes.push(p.p_action);
          if(fail&&name==='get_minuta_portfolio_reviews')return r.fulfill({status:403,json:{message:'unavailable',code:'42501'}});
          try{
            const json=await fixture.rpc(user,name,p);
            if(delay&&name==='get_minuta_portfolio_reviews'){delay.read=true;await delay.wait}
            return r.fulfill({json});
          }catch(e){return r.fulfill({status:400,json:{message:'denied',code:e.code}})}
        }
        return r.continue();
      });
      page=await ctx.newPage();page.setDefaultTimeout(11000);
      page.on('pageerror',e=>errors.push(e.message));
      page.on('download',d=>downloads.push(d));
      const l=s=>page.locator(s).first(),base=f.origin+'/minuta-online-booking/provider.html';
      const shot=async label=>{
        if(!out)return;
        const focus=label==='archive'?l('[data-prv-id]'):l('.provider-reviews-panel');
        await focus.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
        await page.screenshot({path:path.join(out,stage+'-'+width+'-'+label+'.png')});
      };
      await page.goto(base+'?section=bookings');
      await l('#loginEmail').fill(f.credentials.email);await l('#loginPassword').fill(f.credentials.password);
      await l('#loginForm button[type=submit]').click();
      await l('#dashboard').waitFor({state:'visible',timeout:18000});
      if(before)await page.goto(base+'?section=portfolio',{waitUntil:'networkidle'});
      else{
        await page.waitForFunction(()=>writesAllowed&&bookingsChannel?.state==='joined',null,{timeout:21000});
        const more=l('[data-provider-view="more"]:visible');if(await more.count())await more.click();
        await l('[data-provider-view="portfolio"]:visible').click();
      }
      const panel=l('.provider-reviews-panel');
      await panel.waitFor({state:'visible'});
      await l('#providerReviewsList .provider-review-card').waitFor({state:'visible'});
      await panel.evaluate(e=>e.scrollIntoView({block:'start'}));await page.waitForTimeout(330);
      await shot('panel');
      info.cards=await panel.locator('.provider-review-card').count();
      if(before){
        assert.equal(await panel.locator('[data-review-visibility]').count(),3);
        assert.equal(await panel.locator('select,input[type=date]').count(),0);
      }else{
        const find=s=>panel.locator(s).first(),click=async s=>find(s).click();
        const first=panel.locator('[data-prv-id="'+id(1)+'"]'),action=a=>first.locator('[data-prv-action="'+a+'"]');
        const choose=(k,v)=>find('[name='+k+']').selectOption(v);
        const visible=async n=>page.waitForFunction(count=>document.querySelectorAll('[data-prv-id]').length===count,n);
        const confirm=()=>l('#providerConfirmSubmit').click();
        const waitAction=async a=>action(a).waitFor({state:'visible'});
        const overflow=async()=>assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1));
        assert.equal(info.cards,3);await overflow();
        await click('[data-prv-toggle]');await choose('rating','5');await choose('service',id(90));await choose('state','published');
        for(const [k,v] of [['from','2026-12-16'],['to','2026-12-16']]){
          const input=find('[name='+k+']');await input.fill(v);await input.dispatchEvent('change');
        }
        await visible(1);await overflow();await shot('filters');
        await page.waitForFunction(()=>writesAllowed);
        info.canWrite=true;
        const pending=page.waitForEvent('download');await click('[data-prv-csv]');
        const file=await pending,body=fs.readFileSync(await file.path(),'utf8');
        assert.match(body,/Очень бережно/);assert.doesNotMatch(body,/Учебный клиент|Удобная запись|10000000-/);
        assert.equal(body.trim().split('\r\n').length,2);info.csv=1;
        await click('[data-prv-reset]');await visible(3);await choose('state','hidden');await visible(1);
        assert.match(await find('.provider-review-card').innerText(),/Удобная запись/);
        await click('[data-prv-reset]');await click('[data-prv-toggle]');await click('[data-prv-code]');
        const code=await find('textarea').inputValue();
        assert.ok(code.includes('review-widget.html?org=local-native-fixture'));
        const host=await ctx.newPage();host.setDefaultTimeout(10000);host.on('pageerror',e=>errors.push(e.message));
        host.on('requestfailed',q=>console.error('embed failed',new URL(q.url()).pathname,q.failure()));
        host.on('console',m=>{if(m.type()==='error')console.error('embed console',m.text().slice(0,200))});
        hostMarkup=code;await host.goto(hostUrl);
        assert.notEqual(new URL(host.url()).origin,f.origin);
        const frame=host.frameLocator('iframe'),empty=()=>frame.getByText('Пока нет опубликованных отзывов.').waitFor();
        await empty();await click('[data-prv-code]');
        const approve=async cancel=>{
          await action('approve').click();
          const modal=l('.prv-confirm[open]'),submit=modal.locator('[value=approve]');
          await modal.waitFor();assert.equal(await submit.isDisabled(),true);
          assert.equal(await modal.locator('strong').textContent(),'Массаж спины');
          assert.equal(await modal.locator('blockquote').textContent(),'Очень бережно, спасибо!');
          assert.match(await modal.locator('.prv-preview p').innerText(),/Оценка 5 из 5/);
          assert.ok(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth));
          if(cancel){
            await shot('permission');await modal.locator('[value=cancel]').click();await modal.waitFor({state:'hidden'});
            await page.waitForFunction(()=>!document.querySelector('[data-prv-csv]').disabled);
            assert.equal(writes.length,0);return;
          }
          await modal.locator('input').check();await submit.click();await waitAction('withdraw');
        };
        await approve(true);await approve(false);
        await host.reload();await frame.getByText('Очень бережно, спасибо!').waitFor();
        assert.equal(await frame.locator('article').count(),1);
        assert.doesNotMatch(await frame.locator('body').innerText(),/Учебный клиент|Удобная запись|10000000-/);
        if(out)await host.screenshot({path:path.join(out,'widget-'+width+'.png')});
        await action('withdraw').click();await waitAction('approve');await host.reload();await empty();
        await approve(false);
        await action('hide').click();await waitAction('show');await host.reload();await empty();
        await visible(3);await action('show').click();await waitAction('approve');
        await host.reload();await empty();await host.close();
        await first.locator('[data-prv-more]').click();
        await action('remove').click();await l('#providerConfirmDialog [value=cancel]').click();await visible(3);
        await action('remove').click();await confirm();await visible(2);
        if(!await find('[name=state]').isVisible())await click('[data-prv-toggle]');
        await choose('state','removed');await visible(1);await first.locator('[data-prv-more]').click();await overflow();
        assert.match(await first.innerText(),/История действий/);
        await first.locator('.prv-extra small').last().scrollIntoViewIfNeeded();
        await shot('archive');
        await action('restore').click();await confirm();await visible(0);await choose('state','hidden');await visible(2);await waitAction('show');
        assert.deepEqual(writes,['approve','withdraw','approve','hide','show','remove','restore']);
        info.writes=writes;
        if(width===390){
          const tricky='<b>Учебная услуга</b>',bodyText='<em>Только текст</em> '+ 'я'.repeat(950);
          await fixture.rows('update services set name=$1 where id=$2',[tricky,id(90)]);
          await fixture.rows('update booking_reviews set review_text=$1 where id=$2',[bodyText,id(1)]);
          await action('show').click();await find('[data-prv-retry]').waitFor();await visible(0);
          await click('[data-prv-retry]');await visible(3);await waitAction('show');
          await action('show').click();await waitAction('approve');
          await action('approve').click();
          const exact=l('.prv-confirm[open]');await exact.waitFor();
          assert.equal(await exact.locator('strong').textContent(),tricky);
          assert.equal(await exact.locator('blockquote').textContent(),bodyText);
          assert.equal(await exact.locator('em,b').count(),0);
          assert.ok(await exact.locator('form').evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight>el.clientHeight));
          await exact.locator('[value=cancel]').click();await exact.waitFor({state:'hidden'});
          await page.waitForFunction(()=>!document.querySelector('[data-prv-csv]').disabled);
          assert.equal(writes.length,9);info.longText=true;info.staleRevisionRejected=true;
          if(!await find('[name=state]').isVisible())await click('[data-prv-toggle]');
          await choose('state','hidden');await visible(1);
          let unlock;delay={wait:new Promise(r=>{unlock=r})};
          await click('[data-prv-csv]');
          for(let i=0;i<100&&!delay.read;i++)await page.waitForTimeout(20);
          assert.equal(delay.read,true);await choose('state','published');unlock();delay=null;
          await page.waitForFunction(()=>!document.querySelector('[data-prv-csv]').disabled);
          fail=true;await click('[data-prv-csv]');await find('[data-prv-retry]').waitFor();await visible(0);
          fail=false;await click('[data-prv-retry]');await visible(3);
          await fixture.sql("update organization_memberships set role='admin' where user_id='"+user+"' and organization_id='"+org+"'");
          await click('[data-prv-csv]');await find('[data-prv-retry]').waitFor();await visible(0);
          await fixture.sql("update organization_memberships set role='owner' where user_id='"+user+"' and organization_id='"+org+"'");
          await click('[data-prv-retry]');await visible(3);
          await page.evaluate(()=>window.dispatchEvent(new CustomEvent('minuta:provider-session-reset')));
          await visible(0);assert.equal(await find('[data-prv-csv]').isHidden(),true);
          info.revoked=true;
        }
        assert.equal(downloads.length,1);
      }
      await ctx.close();
      await fixture?.db.close();fixture=null;
    }
    assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
    const result={stage,checks,errors,blocked,scope:'local provider, only synthetic data'};
    if(out)fs.writeFileSync(path.join(out,stage+'.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify(result));
  }catch(e){
    for(const t of page?.context().pages()||[])if(t!==page)for(const fr of t.frames())console.error('frame',fr.url(),await fr.locator('body').innerText({timeout:1000}).catch(()=>''));
    if(out&&page&&!page.isClosed())await page.screenshot({path:path.join(out,stage+'-error.png')});
    if(page&&!page.isClosed())console.error(await liveness(page));
    console.error({checks,errors,blocked,unsupported:[...new Set(f.unsupported)].slice(-12),ws:f.requests.filter(r=>r.method==='WEBSOCKET').length,mutations:f.mutations.slice(0,5)});throw e;
  }finally{await browser?.close();await fixture?.db.close();external.closeAllConnections();external.close();f.server.closeAllConnections();f.server.close()}
})().catch(e=>{console.error(e.stack.slice(0,800));process.exitCode=1});
async function liveness(page){return page.evaluate(()=>({write:typeof writesAllowed!=='undefined'&&writesAllowed,toast:document.querySelector('#toast')?.textContent,sync:document.querySelector('#syncState')?.textContent,ready:bookingCreationReady,trust:providerSessionTrust}))}
