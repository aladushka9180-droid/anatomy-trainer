import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {setImmediate as tick} from 'node:timers/promises';
const {JSDOM}=createRequire(process.env.MINUTA_JSDOM_PACKAGE||import.meta.url)('jsdom');
const script=name=>readFileSync(new URL('../'+name+'.js',import.meta.url),'utf8');

function cabinet({links=false,refusal,version=1}={}){
  const dom=new JSDOM('<body><details id="providerTopbarTools"><button id="openFreeSlots"></button></details><div id="providerBookings"></div></body>',{url:'https://synthetic.invalid/',runScripts:'outside-only'});
  const w=dom.window,d=w.document,events=[],calls=[],reads=[];
  const actor=randomUUID(),locationId=randomUUID(),serviceId=randomUUID(),date='2031-01-06',revision=randomUUID();
  const loc={name:'Филиал',id:locationId},org={id:randomUUID(),public_slug:'minuta-'+'x'.repeat(20),current_role:'owner',public_booking_enabled:true,locations:[loc]};
  const secondOfferId=randomUUID();
  let online=true,fail;
  const snapshot={date,today:date,locationId,serviceId,locations:[loc],role:'owner',timeZone:'Europe/Samara',
    services:[{id:serviceId,performerId:actor,name:'Тест',price:250000,duration:60}],
    offers:[],settings:{revision,lead:15,minPrice:0,afterCancel:true,discount:20,transfer:'reprice',bonuses:false},
    capabilities:{read:true,publish:true,edit:true,remove:true,settings:true,stats:false,share:false,waitlist:false},
    slots:[{time:'17:00',minLead:15,maxLead:60,startsAt:date+'T17:00:00+04:00',endsAt:date+'T18:00:00+04:00'}]};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.addEventListener('error',e=>events.push(e.message));
  Object.defineProperty(w.navigator,'onLine',{get:()=>online});
  Object.assign(w,{currentUser:{id:actor},sessionGeneration:1,providerSessionTrust:'verified',bookingsSnapshotFromCache:false,
    writesAllowed:true,calendarView:'day',currentFilter:'day',selectedDate:date,teamCalendarController:null,
    organizationController:{getActiveOrganization:()=>org},bookingUsesDemoData:()=>false,bookingDeferredMode:()=>!online,
    activeProviderBlockContext:id=>({locationId:org.locations.find(l=>l.id===id)?.id||locationId,locations:org.locations}),fetch(){events.push('unexpected fetch');throw Error('disabled')},
    db:{rpc(name,args){return {abortSignal:async()=>{
      if(name==='get_minuta_hot_workspace_v1'){
        reads.push(args);
        const row=structuredClone(snapshot);
        row.date=args.p_date;
        if(args.p_location!==locationId){
          row.locationId=args.p_location;row.locations=[org.locations.find(l=>l.id===row.locationId)];
          row.serviceId=revision;row.services[0].id=revision;
          row.offers=[{offerId:secondOfferId,revision,performerId:actor,locationId:row.locationId,serviceId:revision,
            date,time:'18:00',name:'Вторая услуга',state:'active',minLead:15,lead:15,price:200000,base:250000,duration:60,
            startsAt:date+'T18:00:00+04:00',expiresAt:date+'T17:45:00+04:00'}];
        }
        return {data:row};
      }
      assert.equal(name,'write_minuta_hot_window_v1');calls.push(structuredClone(args));
      if(refusal)return {error:{code:'P0001',message:refusal}};
      if(calls.length===1)return new Promise((_,reject)=>{fail=()=>reject(Error('response lost'))});
      return {data:{savedId:randomUUID(),revision:randomUUID()}};
    }}}}});
  const shown=[],lookups=[],target='https://primetime-booking.primetime-booking-ru.workers.dev/r/demo';
  if(links){
    const nav=d.createElement('button');nav.dataset.providerView='waitlist';d.body.append(nav);
    const active={offerId:randomUUID(),revision,performerId:actor,locationId,serviceId,date,time:'17:00',state:'active',
      minLead:15,lead:15,duration:60,price:200000,base:250000,startsAt:date+'T17:00:00+04:00',expiresAt:date+'T16:45:00+04:00',name:'Тест'};
    snapshot.offers=[{...active,offerId:randomUUID(),state:'removed'},active];
    Object.assign(snapshot.capabilities,{share:true,waitlist:true,stats:true});
    snapshot.stats={published:5,booked:3,completed:2,period:'2031-01',revenue:320000,discount:100000,perHour:160000};
    w.fetch=async (u,opts)=>{
      lookups.push(u);assert.equal(u.pathname,'/api/provider-public-link');assert.equal(opts.credentials,'omit');
      return {ok:true,json:async()=>({connected:true,profiles:[{shortCode:'demo',locationId,url:target,hotWindowsVersion:1}]})};
    };
    w.open=(...args)=>shown.push(args);
    w.setProviderView=name=>shown.push(name);
  }
  w.MINUTA_CONFIG=Object.freeze(version===null?{}:{hotWindowsVersion:version});
  w.eval(script('hot-windows'));w.eval(script('hot-windows-provider'));
  const api=w.minutaHotSchedule,click=sel=>{const el=d.querySelector(sel);assert.ok(el&&!el.disabled&&!el.hidden,sel);el.click()};
  return {dom,w,api,events,calls,reads,org,snapshot,click,lookups,shown,target,
    start:async()=>{
      await tick();assert.equal(api.choose('17:00',date,()=>assert.fail('wrong path')),true);
      click('.hw-choice button:nth-of-type(2)');await tick();
      click('[data-hw=commit]');await tick();assert.equal(calls.length,1);
    },
    drop:async before=>{
      online=false;w.writesAllowed=false;
      if(before){fail();await tick()}
      w.dispatchEvent(new w.Event('offline'));await api.refresh();
      if(!before){fail();await tick()}
      assert.equal(d.querySelector('dialog.hw34').open,false);
    },
    resume:async()=>{
      online=true;w.dispatchEvent(new w.Event('online'));await tick();
      w.writesAllowed=true;await api.refresh(true);await tick();assert.equal(calls.length,1);
      click('#openHotWindows');await tick();assert.deepEqual(events,[]);
      return !!d.querySelector('[data-hw=retry]');
    },
    retry:async()=>{click('[data-hw=retry]');await tick();assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.deepEqual(events,[])},
  };
}

test('no startup access or schedule controls without explicit release configuration',async()=>{
  for(const version of [null,0,true,'1',2]){
    const app=cabinet({version});
    try {
      await tick();
      assert.equal(app.api,undefined);
      assert.equal(app.w.document.querySelector('#openHotWindows, #scheduleHotWindows, dialog.hw-choice, dialog.hw34'),null);
      assert.deepEqual([...app.events,...app.calls,...app.reads,...app.lookups],[]);
    }finally{app.dom.window.close()}
  }
});

for(const scenario of ['offline','before-event','logout','user','organization','lost-right','lost-branch','generation']){
  test('unconfirmed offer on reconnect · '+scenario,async()=>{
    const app=cabinet();
    try{
      await app.start();await app.drop(scenario==='before-event');
      const {w,org,snapshot}=app;
      if(scenario==='logout')w.dispatchEvent(new w.Event('minuta:provider-session-reset'));
      if(scenario==='user')w.currentUser.id=randomUUID();
      if(scenario==='organization')org.id=randomUUID();
      if(scenario==='lost-right')snapshot.capabilities.publish=false;
      if(scenario==='lost-branch')org.locations.push({id:randomUUID(),name:'Другая точка'});
      if(scenario==='generation')w.sessionGeneration++;
      const canRetry=await app.resume();
      assert.equal(canRetry,['offline','before-event'].includes(scenario));
      if(canRetry)await app.retry();
      else assert.equal(app.calls.length,1);
      assert.equal(w.localStorage.length,0);assert.equal(w.sessionStorage.length,0);
    }finally{app.dom.window.close()}
  });
}

test('switch office without a foreign service, open its offer, verify the interrupted settings request there',async()=>{
  const app=cabinet();
  try{
    const {w,org,api,click,reads,calls}=app,other={id:randomUUID(),name:'Второй филиал'};
    await tick();org.locations.push(other);await api.refresh(true);
    click('#openHotWindows');await tick();click('[data-hw=start]');await tick();
    const picker=w.document.querySelector('[data-hw-field=locationId]');
    picker.value=other.id;picker.dispatchEvent(new w.Event('change',{bubbles:true}));await tick();
    assert.equal(reads.at(-1).p_location,other.id);
    assert.equal(reads.at(-1).p_service,null);
    click('[data-hw=back]');await tick();click('[data-hw=offer-0]');await tick();
    assert.equal(reads.at(-1).p_location,other.id);
    assert.equal(w.document.querySelector('dialog.hw34').dataset.screen,'active');
    click('[data-hw=back]');click('[data-hw=settings]');click('[data-hw=commit]');await tick();
    assert.equal(calls[0].p_location,other.id);
    assert.equal(calls[0].p_command.action,'settings');
    await app.drop(false);assert.equal(await app.resume(),true);
    assert.equal(reads.at(-1).p_location,other.id);
    assert.match(w.document.querySelector('dialog.hw34').textContent,/Второй филиал/);
    await app.retry();
  }finally{app.dom.window.close()}
});

test('dates outside client availability do not divert ordinary creation or prevent changing to a valid day',async()=>{
  const app=cabinet();
  try{
    const {w,snapshot,api,reads,calls,events,click}=app,d=w.document;
    await tick();w.selectedDate='2031-01-14';await api.refresh(true);
    assert.equal(api.choose('17:00',w.selectedDate,()=>{}),false);
    click('#openHotWindows');await tick();click('[data-hw=start]');await tick();
    const input=d.querySelector('[data-hw-field=date]');
    assert.equal(input.min,snapshot.today);assert.equal(input.max,'2031-01-13');
    assert.equal(d.querySelector('[data-hw=commit]').disabled,true);
    assert.equal(d.querySelector('[data-hw=time-0]'),null);
    const count=reads.length;
    for(const date of ['2031-01-15',input.max]){
      input.value=date;input.dispatchEvent(new w.Event('change',{bubbles:true}));await tick();
    }
    assert.equal(reads.length,count+1);assert.equal(reads.at(-1).p_date,'2031-01-13');
    assert.ok(d.querySelector('[data-hw=time-0]'));assert.deepEqual(calls,[]);assert.deepEqual(events,[]);
  }finally{app.dom.window.close()}
});

for(const refusal of ['stale','slot_unavailable','lost-access']){
  test('refresh after refusal keeps office and date or closes on revocation · '+refusal,async()=>{
    const app=cabinet({refusal:refusal==='lost-access'?'stale':refusal});
    try{
      const {w,org,api,click,reads,calls,events}=app,other={id:randomUUID(),name:'Второй филиал'};
      await tick();org.locations.push(other);await api.refresh(true);
      click('#openHotWindows');await tick();click('[data-hw=start]');await tick();
      for(const [field,value] of [['locationId',other.id],['date','2031-01-08']]){
        const el=w.document.querySelector('[data-hw-field='+field+']');
        el.value=value;el.dispatchEvent(new w.Event('change',{bubbles:true}));await tick();
      }
      click('[data-hw=back]');click('[data-hw=settings]');click('[data-hw=commit]');await tick();
      assert.equal(calls[0].p_location,other.id);
      const count=reads.length;
      if(refusal==='lost-access')org.locations.pop();
      click('[data-hw=reload]');await tick();
      assert.equal(calls.length,1);assert.deepEqual(events,[]);
      const dialog=w.document.querySelector('dialog.hw34');
      if(refusal==='lost-access'){
        assert.equal(reads.length,count);assert.equal(dialog.open,false);
      }else{
        assert.equal(reads.length,count+1);assert.equal(reads.at(-1).p_location,other.id);
        assert.equal(reads.at(-1).p_date,'2031-01-08');assert.equal(dialog.dataset.screen,'list');
      }
    }finally{app.dom.window.close()}
  });
}

for(const kind of ['one','several-days','other-owner','block','still-busy','open-editor','lost-access','booking','removed']){
  test('refresh of confirmed bookings and offers · '+kind,async()=>{
    const app=cabinet({links:kind==='booking'||kind==='removed'});
    try {
      const {w,snapshot,api,calls,events,reads}=app,d=w.document;
      Object.defineProperty(d,'hidden',{value:false});
      d.body.insertAdjacentHTML('beforeend','<section id="dashboard" data-active-view="bookings"></section>');
      w.isScheduleBlock=b=>!!b.block;
      await tick();
      const b={id:randomUUID(),booking_date:snapshot.date,booking_time:'17:00:00',service_id:snapshot.serviceId,
        location_id:snapshot.locationId,organization_id:app.org.id,performer_id:w.currentUser.id,status:'confirmed'};
      if(kind==='booking'||kind==='removed'){
        assert.ok(d.querySelector('.hw34-badge'));
        snapshot.offers[1].state=kind==='booking'?'taken':'removed';
        api.cancelled([],kind==='booking'?[b]:[]);
        await api.refresh();await tick();
        assert.equal(d.querySelector('.hw34-badge'),null);
      }else{
        if(kind==='other-owner')b.performer_id=randomUUID();
        if(kind==='block')b.block=true;
        const previous=[b];
        if(kind==='several-days')previous.push({...b,id:randomUUID(),booking_date:'2031-01-07'});
        const offer=api.cancelled(previous,previous.map(x=>({...x,status:'cancelled'})));
        const count=reads.length;
        if(kind==='open-editor')d.body.insertAdjacentHTML('beforeend','<dialog open></dialog>');
        if(kind==='still-busy')snapshot.slots=[];
        if(kind==='lost-access')w.sessionGeneration++;
        offer?.();await tick();
        assert.equal(reads.length-count,['one','still-busy'].includes(kind)?1:0);
        assert.equal(d.querySelector('dialog.hw34').open,kind==='one');
        if(kind==='one')assert.equal(d.querySelector('dialog.hw34').dataset.screen,'cancel');
      }
      assert.deepEqual(calls,[]);assert.deepEqual(events,[]);
    }finally{app.dom.window.close()}
  });
}

for(const expanded of [true,false]){
  test('open list expires locally twice, retains scroll, archive state and useful focus · '+expanded,async()=>{
    const app=cabinet({links:true});
    try {
      const {w,snapshot,api,reads,calls,events,click}=app,d=w.document;
      await tick();
      let now=Date.parse('2031-01-06T16:44:55+04:00'),serial=0;
      const timers=new Map();
      w.Date.now=()=>now;
      w.setTimeout=(fn,ms)=>{timers.set(++serial,{fn,at:now+ms});return serial;};
      w.clearTimeout=id=>timers.delete(id);
      const advance=async ms=>{
        now+=ms;
        for(const [id,t] of [...timers])if(t.at<=now&&timers.delete(id))t.fn();
        await tick();
      };
      snapshot.offers.push({...snapshot.offers[1],offerId:randomUUID(),expiresAt:'2031-01-06T16:46:00+04:00'});
      await api.refresh(true);click('#openHotWindows');await tick();
      const count=reads.length,port=d.querySelector('.hw-body'),archive=port.querySelector('details');
      archive.open=expanded;port.scrollTop=51;
      const focus=port.querySelector('[data-hw=offer-2]');focus.focus();
      await advance(5100);
      assert.match(port.textContent,/Активные · 1/);
      assert.ok(archive.querySelector('[data-hw=offer-1]').textContent.includes('Срок истёк'));
      assert.equal(d.activeElement,focus);assert.equal(port.scrollTop,51);assert.equal(archive.open,expanded);
      await advance(60000);
      assert.match(port.textContent,/Нет активных предложений/);
      assert.match(archive.textContent,/Архив за месяц · 3/);
      assert.equal(archive.open,expanded);assert.equal(port.scrollTop,51);
      assert.equal(d.activeElement,expanded?focus:archive.querySelector('summary'));
      assert.equal(reads.length,count);assert.equal(calls.length,0);assert.deepEqual(events,[]);
      assert.equal(d.querySelectorAll('.hw34-badge').length,0);
    }finally{app.dom.window.close()}
  });
}

test('active and archived offers, stats and access-controlled navigation use only the selected profile',async()=>{
  const app=cabinet({links:true});
  try{
    const {w,snapshot,events,click,calls,shown,lookups,target}=app,d=w.document;
    await tick();click('#openHotWindows');await tick();
    assert.ok(d.querySelector('details.hw-archive [data-hw=offer-0]'));
    assert.ok(!d.querySelector('details.hw-archive [data-hw=offer-1]'));
    click('[data-hw=stats]');
    const text=d.querySelector('dialog.hw34').textContent.replaceAll(/\s/g,'');
    assert.ok(text.includes('3из5·60%')&&text.includes('1600₽')&&text.includes('Нетданных'));
    click('[data-hw=list]');click('[data-hw=offer-0]');await tick();
    assert.equal(d.querySelector('[data-hw=share],[data-hw=preview],[data-hw=remove]'),null);
    assert.equal(lookups.length,0);
    click('[data-hw=back]');click('[data-hw=offer-1]');await tick();
    assert.equal(lookups.length,1);click('[data-hw=preview]');
    assert.deepEqual(shown,[[target+'?hot='+snapshot.offers[1].offerId,'_blank','noopener,noreferrer']]);
    click('[data-hw=share]');const nav=d.querySelector('[data-provider-view=waitlist]');
    nav.hidden=true;click('[data-hw=wait]');assert.equal(shown.length,1);
    nav.hidden=false;click('[data-hw=wait]');assert.equal(shown.at(-1),'waitlist');
    assert.equal(d.querySelector('dialog.hw34').open,false);
    assert.deepEqual(calls,[]);assert.deepEqual(events,[]);
  }finally{app.dom.window.close()}
});
