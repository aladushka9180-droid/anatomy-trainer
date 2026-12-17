// Actual provider UI, only local synthetic traffic. Run in the browser QA queue.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const out = process.env.RECENT_TEST_OUT;
const before = process.env.RECENT_BEFORE === '1';
const stage = before ? 'before' : 'after';
const org = '33333333-3333-4333-8333-333333333333';
const user = '11111111-1111-4111-8111-111111111111';
const tel = '70000000001';
const key = 'minuta-provider-booking-draft-v1:'+user;
(async()=>{
  process.env.NATIVE_CAPTURE_ADDITIONAL='1';
  const { serveNativeCaptureFixture,date }=await import('../help/tools/native-capture-fixture.mjs');
  const f=await serveNativeCaptureFixture();
  let browser,page;
  const checks=[],errors=[],forbidden=[];
  if(out)fs.mkdirSync(out,{recursive:true});
  try {
    browser=await chromium.launch();
    for(const width of [390,760,1440]){
      const context=await browser.newContext({locale:'ru-RU',timezoneId:'Europe/Samara',viewport:{width,height:930},serviceWorkers:'block'});
      const writes=[];
      await context.routeWebSocket('**/*',ws=>ws.close());
      await context.route('**/*',async r=>{
        const q=r.request(),url=new URL(q.url()),u=url.pathname,name=u.split('/').at(-1);
        if(url.origin!==f.origin){forbidden.push(url.hostname);return r.abort()}
        if(name==='client_notes')return r.fulfill({json:[{client_phone:tel,note:'DO NOT COPY'}]});
        if(name==='get_minuta_client_guests_v207')return r.fulfill({json:{organization_id:org,guests:[]}});
        if(name==='list_minuta_provider_days_v192'||name==='get_minuta_provider_day_v192'){
          const a=q.postDataJSON(),day=d=>({date:d,start:'10:00',end:'18:00',onlineEnabled:true,revision:'example-'+d,timeZone:'Europe/Samara',hasOverride:false,working:true,slotInterval:30,breakStart:null,breakEnd:null,closures:[]});
          if(a.p_date)return r.fulfill({json:day(a.p_date)});
          const start=Date.parse(a.p_start),count=(Date.parse(a.p_end)-start)/86400000+1;
          return r.fulfill({json:Array.from({length:count},(_,i)=>day(new Date(start+i*86400000).toISOString().slice(0,10)))});
        }
        if(name==='get_minuta_provider_day_slots_v192')return r.fulfill({json:['11:00','16:00'].map(booking_time=>({booking_time,booking_date:date}))});
        if(name==='bookings'&&q.method()==='GET'){
          const res=await r.fetch(),data=await res.json();
          if(!Array.isArray(data))return r.fulfill({response:res});
          const matches=item=>[...url.searchParams].every(([field,value])=>
            !value.startsWith('eq.')||String(item[field])===value.slice(3));
          const rows=data.map((b,i)=>({...b,created_at:date+(i?'T06:00:00Z':'T08:00:00Z'),provider_note:'PRIVATE',payment_status:'paid',total_price_rub:8800}));
          rows.push(...writes.filter(matches));
          if(!rows.length)return r.fulfill({response:res});
          return r.fulfill({response:res,headers:{...res.headers(),'content-range':'0-'+(rows.length-1)+'/'+rows.length},json:rows});
        }
        if(name==='provider_book_appointment'){
          const a=q.postDataJSON();
          const item={id:'12345678-1234-4123-8123-123456789001',organization_id:org,performer_id:user,booking_code:'MIN-ABCDEF01',client_account_id:null,client_phone:a.p_client_phone,client_name:a.p_client_name,service_id:a.p_service,booking_date:a.p_date,booking_time:a.p_time,status:'new',duration_minutes:60,created_at:date+'T09:00:00Z',services:{name:'Массаж спины',price_rub:2500}};
          writes.push(item);
          return r.fulfill({json:{request_id:a.p_request_id,booking_id:item.id,booking_code:item.booking_code}});
        }
        if(u.endsWith('/event'))return r.fulfill({json:{delivered:false,skipped:true}});
        return r.continue();
      });
      page=await context.newPage();page.setDefaultTimeout(11000);
      page.on('pageerror',e=>errors.push(e.message));
      const l=s=>page.locator(s).first(),base=f.origin+'/minuta-online-booking/provider.html';
      const shot=async label=>{if(out)await page.screenshot({path:path.join(out,'recent-'+stage+'-'+width+'-'+label+'.png')})};
      await page.goto(base);
      await l('#loginEmail').fill(f.credentials.email);await l('#loginPassword').fill(f.credentials.password);
      await l('#loginForm button[type=submit]').click();
      await l('#dashboard').waitFor({state:'visible',timeout:18000});
      await page.goto(base+'?view=bookings&date='+date+'&journal=timeline&records=day',{waitUntil:'networkidle'});
      const personal=l('[data-calendar-mode=personal]');
      if(await personal.isVisible())await personal.click();
      const create=l('#newBookingButton:visible,#mobileNewBookingButton:visible');
      if(await create.count())await create.click();
      else {
        const slot=l('[data-create-booking-at]:visible');await slot.focus();
        await slot.press('Enter');
      }
      const entry=l('#newBookingName'),phone=l('#newBookingPhone'),note=l('#newBookingNote'),panel=l('#newBookingClientSuggestions'),recent=l('#newBookingRecentClients');
      await entry.waitFor({state:'visible'});await entry.focus();await page.waitForTimeout(300);
      assert.equal(await l('#newBookingDate').inputValue(),date);
      assert.equal(await entry.inputValue(),'');assert.equal(await phone.inputValue(),'');
      const info={width,date,hasRecent:await recent.isVisible(),emptySuggestions:await panel.isHidden()};
      checks.push(info);
      await shot('form');
      if(before){
        assert.equal(info.hasRecent,false);assert.equal(info.emptySuggestions,true);
        await entry.fill('Клиент');await panel.waitFor({state:'visible'});
        info.searchRows=await panel.getByRole('option').count();assert.equal(info.searchRows,2);
        await context.close();continue;
      }
      assert.equal(info.hasRecent,true);assert.equal(info.emptySuggestions,true);
      await entry.fill('Клиент');await panel.waitFor({state:'visible'});
      assert.equal(await recent.isHidden(),true);
      info.searchRows=await panel.getByRole('option').count();assert.equal(info.searchRows,2);
      await entry.fill('');await recent.waitFor({state:'visible'});
      await recent.click();await panel.waitFor({state:'visible'});
      await page.waitForTimeout(170);
      info.names=await panel.locator('strong').allTextContents();
      assert.deepEqual(info.names,['Клиент примера А','Клиент примера Б']);
      assert.deepEqual(await panel.locator('small').allTextContents(),['••• 0001','••• 0002']);
      assert.equal(await recent.getAttribute('aria-expanded'),'true');
      await shot('recent');
      await page.keyboard.press('Escape');
      assert.equal(await panel.isHidden(),true);assert.equal(await entry.isVisible(),true);
      const guest=l('#newBookingGuest input[type=checkbox]');
      await l('#newBookingGuest summary').click();await guest.check();
      assert.equal(await guest.isChecked(),true);
      const service=l('#newBookingService'),initialService=await service.inputValue();
      const when=l('#newBookingWhen'),time=l('[data-new-booking-time="11:00"]');
      if(await when.isVisible()&&!await time.isVisible())await when.click();
      await time.click();
      await recent.click();await panel.waitFor({state:'visible'});
      if(width===760)await page.keyboard.press('Enter');
      else await panel.getByRole('option').first().click();
      await l('#newBookingSelectedClient').waitFor({state:'visible'});
      assert.equal(await guest.isChecked(),false);
      assert.equal(await entry.inputValue(),info.names[0]);
      assert.equal((await phone.inputValue()).replace(/\D/g,''),tel);
      assert.equal(await note.inputValue(),'');
      assert.equal(await service.inputValue(),initialService);
      assert.equal(await l('#newBookingDate').inputValue(),date);
      const draft=await page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),key);
      assert.equal(draft.guest,null);assert.equal(draft.note,'');
      assert.equal(draft.name,info.names[0]);assert.equal(draft.serviceId,initialService);
      const summary=await l('#newBookingSelectionSummary').innerText();
      assert.match(summary,/11:00/);assert.match(summary,/2\s?500/);
      assert.doesNotMatch(summary,/8\s?800|PRIVATE|DO NOT COPY/);
      await l('#newBookingGuest summary').click();
      await shot('selected');
      await l('#newBookingSubmit').click();
      await l('#bookingSheet').waitFor({state:'hidden'});
      assert.equal(writes.length,1);const created=writes[0];
      assert.equal(created.client_name,info.names[0]);assert.equal(created.client_phone.replace(/\D/g,''),tel);
      assert.equal(created.service_id,initialService);assert.equal(created.booking_date,date);
      assert.equal(created.booking_time.slice(0,5),'11:00');
      assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),key),null);
      await page.waitForFunction(()=>allBookings.some(row=>row.booking_code==='MIN-ABCDEF01'));
      Object.assign(info,{summary,guestReset:true,blankNote:true,created:created.booking_time});
      await context.close();
    }
    assert.deepEqual(errors,[]);assert.deepEqual(forbidden,[]);
    const result={stage,checks,errors,forbidden,scope:'local provider and synthetic API only'};
    if(out)fs.writeFileSync(path.join(out,'recent-'+stage+'.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify(result));
  }catch(e){
    if(out&&page&&!page.isClosed())await page.screenshot({path:path.join(out,'recent-failure-'+stage+'.png')});
    console.error({checks,errors,forbidden});throw e;
  }finally{await browser?.close();f.server.closeAllConnections();f.server.close()}
})().catch(e=>{console.error(e.stack.slice(0,780));process.exitCode=1});
