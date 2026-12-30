import assert from 'node:assert/strict';
import {launch} from './commerce-recovery-fixture.mjs';
import {serveNativeCaptureFixture,date} from '../help/tools/native-capture-fixture.mjs';

const fixture = await serveNativeCaptureFixture({profileFixture:true});
const browser = await launch();
const errors = [];
const path = process.env.MD_SHOTS;
try {
  for (const width of [390,360,760,761,320,1440]) {
    const page = await browser.newPage({viewport:{width,height:844},locale:'ru-RU',timezoneId:'Europe/Samara',serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(4600);
    page.on('pageerror',err=>errors.push(width+' '+err.message.slice(0,180)));
    const shot = async name=>{
      await page.waitForTimeout(140);
      if (path) await page.screenshot({path:path+'/'+name+'-'+width+'.png'});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow');
    };
    try {
      await page.routeWebSocket('**/*',ws=>ws.close());
      await page.route('**/*',async route=>{
        const url = new URL(route.request().url());
        if (url.origin!==fixture.origin) return route.abort();
        if (process.env.MD_PREVIEW && url.pathname.endsWith('/provider.html')) {
          const response = await route.fetch();
          let body = await response.text();
          assert.ok(!body.includes('provider-schedule-bpp-mobile.'));
          body = body.replace('</body>','<link rel="stylesheet" href="provider-schedule-bpp-mobile.css"><script defer src="provider-schedule-bpp-mobile.js"></script></body>');
          return route.fulfill({response,body});
        }
        return route.continue();
      });
      await page.goto(fixture.origin+'/minuta-online-booking/provider.html?section=bookings');
      await page.fill('#loginEmail',fixture.credentials.email);
      await page.fill('#loginPassword',fixture.credentials.password);
      await page.click('#loginForm button[type=submit]');
      await page.waitForFunction(()=>typeof allBookings!=='undefined' && allBookings.length && scheduleRows.length);
      await page.evaluate(d=>{
        displayPreferences=normalizeDisplayPreferences({...displayPreferences,theme:'warm',color_mode:'light'});
        applyDisplayPreferences();
        selectScheduleDate(d);
        setCalendarView('day');
      },date);
      await page.waitForSelector('.timeline-booking');
      if (width>760) {
        await page.waitForSelector('#bppSummary');
        assert.equal(await page.locator('.md-active,.md-visit').count(),0);
        await shot('desktop');
        continue;
      }
      await page.waitForSelector('.md-title');
      const today=await page.evaluate(()=>businessTodayIso());
      await page.clock.setFixedTime(new Date(today+'T11:08:00+04:00'));
      await page.evaluate(()=>{
        const sample=allBookings.find(x=>x.booking_date===selectedDate);
        const d=businessTodayIso();
        const visits=[
          ['10:00',60,'Анна','Классический массаж',2500],
          ['11:00',15,'Александра Константинова','Классический массаж шеи и плечевого пояса',2500],
          ['11:15',30,'Екатерина Воронцова','Массаж шейно-воротниковой зоны',2500],
          ['11:45',15,'Владислав Григорьев','Восстановительный массаж рук и кистей',0],
          ['12:00',60,'Рамиль','Спортивный массаж',500],
          ['13:00',60,'Ирина','Массаж спины',0],
          ['14:00',60,'Алексей','Расслабляющий массаж',0]
        ];
        allBookings=visits.map(([time,mins,client,service,deposit],i)=>({...sample,
          id:'abcdef00-0000-4000-8000-00000000000'+i,booking_time:time,booking_date:d,duration_minutes:mins,
          status:'confirmed',client_name:client,services:{...sample.services,name:service,duration_minutes:mins},
          payment_status:deposit?'paid':'not_required',deposit_amount_rub:deposit
        }));
        scheduleRows=scheduleRows.map(row=>({...row,enabled:true,start_time:'10:00',end_time:'18:00'}));
        selectScheduleDate(d);
        renderBookings();
        window.scrollTo(0,0);
      });
      const first=page.locator('.md-tiny').first(),half=page.locator('.md-short');
      await first.waitFor();
      const clock = async time=>{
        await page.clock.setFixedTime(new Date(today+'T'+time+':00+04:00'));
        await page.evaluate(t=>updateScheduleNowMarkers(new Date(selectedDate+'T'+t+':00+04:00')),time);
        await page.waitForSelector('.timeline-now-marker.md-busy');
      };
      await clock('11:08');
      await shot('day');
      assert.equal(await page.locator('.md-title span').textContent(),'Занято 5 ч');
      assert.match(await page.locator('.md-title').getAttribute('aria-label'),/7 записей/);
      assert.equal(await page.locator('#bppSummary .bpp-metrics b').first().textContent(),'7');
      assert.equal(await page.locator('.md-visit .md-paid').count(),3);
      assert.equal(await page.locator('.md-visit .md-part').count(),1);
      const data = await page.evaluate(()=>{
        const r=x=>x.getBoundingClientRect();
        const rows=[...document.querySelectorAll('.md-visit')];
        return {clipped:rows.flatMap(row=>[...row.children].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)),
          overlap:rows.some((row,i)=>i && r(row).top < r(rows[i-1]).bottom-1),
          height:r(rows[1]).height, width:r(rows[1]).width,
          hidden:rows.some(row=>r(row).height===0 || r(row).width===0),
          drag:document.querySelectorAll('.timeline-drag-handle').length};
      });
      console.log(width,JSON.stringify(data));
      assert.ok(!data.hidden && !data.overlap);
      if(width>=360)assert.deepEqual(data.clipped,[]);
      assert.equal(await page.locator('#dateStrip .active').evaluate(el=>getComputedStyle(el,'::before').content),'none');
      const tap=async locator=>locator.evaluate(el=>el.closest('button').getBoundingClientRect().toJSON()).then(r=>page.mouse.click(r.x+40,r.y+r.height/2));
      await tap(first);
      await page.waitForSelector('.md-detail');
      const detail=page.locator('.md-detail');
      assert.match(await detail.textContent(),/Александра Константинова.*Классический массаж шеи и плечевого пояса.*Оплачено/);
      await shot('detail');
      await page.keyboard.press('Escape');
      assert.equal(await detail.count(),0);
      await clock('11:30');
      await tap(half);
      assert.match(await detail.textContent(),/Екатерина Воронцова.*шейно-воротниковой зоны/);
      await shot('half');
      await page.click('.md-open');
      await page.waitForSelector('#bookingSheet:not([hidden])');
      await page.click('#bookingSheet .booking-sheet-close');
      assert.ok(!await page.locator('#bppSummary .bpp-metrics').isVisible());
      await page.click('.md-title');
      await page.waitForSelector('#mobileDayStats:visible');
      assert.ok(!await page.locator('#bppSummary .bpp-metrics').isVisible());
      await shot('summary');
      await page.click('#providerTopbarToolsButton');
      await page.click('#scheduleLookButton');
      await page.click('#scheduleLookChoices [data-booking-look="classic"]');
      await page.waitForSelector('.md-title',{state:'detached'});
      assert.equal(await page.locator('.md-visit').count(),0);
      await page.click('#scheduleLookButton');
      await page.click('#scheduleLookChoices [data-booking-look="soft"]');
      await first.waitFor();
      await page.evaluate(()=>setJournalMode('list'));
      await page.waitForSelector('.md-title',{state:'detached'});
      await page.evaluate(()=>setJournalMode('timeline'));
      await first.waitFor();
      if (width===390) {
        const team=page.locator('[data-calendar-mode="team"]');
        if(await team.isVisible()){
          await team.click();
          await page.waitForSelector('.md-title',{state:'detached'});
          await page.click('[data-calendar-mode="personal"]');
          await page.waitForSelector('.md-title');
        }
        await page.setViewportSize({width:761,height:844});
        await page.waitForSelector('.md-title',{state:'detached'});
        await page.setViewportSize({width,height:844});
        await page.waitForSelector('.md-title');
      }
      await page.evaluate(d=>selectScheduleDate(d),date);
      await page.waitForSelector('.timeline-empty-state',{state:'attached'});
      await shot('empty');
      assert.equal(await page.locator('.timeline-empty-state').isVisible(),false);
      const stage=page.locator('.timeline-stage');
      assert.equal(await stage.evaluate(el=>{
        const r=el.getBoundingClientRect();
        const y=r.top+Number(el.dataset.timelineNaturalHeight)*60/(Number(el.dataset.timelineEnd)-Number(el.dataset.timelineStart));
        return timelineTimeFromClick(el,{clientY:y})===timeFromMinutes(Number(el.dataset.timelineStart)+60);
      }),true);
      await page.click('#newBookingButton');
      await page.waitForSelector('#newBookingForm[data-booking-look="soft"]');
      assert.equal(await page.inputValue('#newBookingDate'),date);
      await page.click('#bookingSheet .booking-sheet-close');
      if(width===390){
        await page.evaluate(()=>{displayPreferences=normalizeDisplayPreferences({...displayPreferences,theme:'sage',color_mode:'dark'}); applyDisplayPreferences();});
        await shot('dark');
      }
      console.log('PASS',width);
    } catch (error) {
      errors.push(width+' '+error.message.slice(0,220)+' '+error.stack.split('\n').find(line=>line.includes('mobile-browser-test.mjs:')));
      if (path) await page.screenshot({path:path+'/failure-'+width+'.png',timeout:4000}).catch(()=>{});
    } finally { await page.close(); }
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(fixture.mutations,[]);
} finally { await browser.close(); fixture.server.close(); }
