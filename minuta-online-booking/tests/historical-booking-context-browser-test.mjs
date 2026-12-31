import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// Native historical-create regression, not full provider/auth/SQL E2E.
// Actual form renderer, historical time picker, handlers, metadata helper and
// local/sessionStorage execute. Placement validation uses an explicit no-conflict
// fixture; RPC/refresh/list rendering/final navigation are controlled boundaries.
// Exactly one mocked historical create confirms before its deferred color write.
const source=readFileSync(process.env.MINUTA_PROVIDER_SOURCE||new URL('../provider.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const html=readFileSync(new URL('../provider.html',import.meta.url),'utf8');
const icons=readFileSync(new URL('../ui-icons.svg',import.meta.url),'utf8');
function declaration(name){
  const start=source.search(new RegExp(`^(?:async )?function ${name}\\(`,'m'));assert.ok(start>=0,`Actual ${name}`);
  // These multiline templates close on the last line of markup. Restrict the
  // slice to one declaration so the real lazy loader cannot replace the fixture.
  const following={repeatVisitPreviewMarkup:'function mountNewBookingSeries(',openNewBookingSheet:'async function openRepeatBookingFromSheet('}[name];
  if(following){
    const stop=source.indexOf('\n'+following,start);
    assert.ok(stop>start,'Missing end for '+name);
    const fn=source.slice(start,stop).trimEnd();
    assert.ok(fn.endsWith('}') && !/\n(?:async )?function /.test(fn),'Single declaration '+name);
    return fn;
  }
  const lineEnd=source.indexOf('\n',start),end=source.slice(start,lineEnd).endsWith('}')?lineEnd:source.indexOf('\n}',start)+2;
  assert.ok(end>start,`Actual function end ${name}`);return source.slice(start,end);
}
function listener(prefix){const start=source.indexOf(prefix),end=source.indexOf('\n});',start);assert.ok(start>=0&&end>start);return source.slice(start,end+4);}
function listenerContaining(prefix,marker){const markerAt=source.indexOf(marker),start=source.lastIndexOf(prefix,markerAt),end=source.indexOf('\n});',markerAt);assert.ok(markerAt>=0&&start>=0&&end>markerAt);return source.slice(start,end+4);}
const functions=['visitFormat','visitZone','visitWall','normalizeRepeatVisitPreview','repeatVisitPreviewMarkup','openNewBookingSheet','openTimelineBookingAtTime','createNewBooking','closeBookingSheet','layoutNewBookingBlockFields','setNewBookingMode','updateNewBookingHeading','updateNewBookingServiceOpen','openNewBookingServiceDialog','selectNewBookingService','loadNewBookingSlots','renderNewBookingTimePicker','newBookingPreferredUnavailableMarkup','renderHistoricalTimeEntry','bookingQuickTimeSlots','bookingNearbyTimeSlots','bookingRemainingTimeSlots','bookingRemainingTimeMarkup','activateBookingRemainingTimeScroll','bookingExactTimeMarkup','blockDurationChoices','activeProviderBlockContext','providerBlockLocationOptions','createOfflineBookingId','bookingMoveTimeIsPast',
  'renderNewBookingOutsideSchedulePrompt','newBookingOutsideScheduleLabel',
  'refreshNewBookingCard','updateNewBookingConnectivity','updateNewBookingSubmitCaption','updateNewBookingHistoricalPayment','newBookingHistoricalCalculatedAmount','updateNewBookingDurationControl','newBookingDurationMinutes','selectedNewBookingService','normalizedOutcomePaymentMethod',
  'newBookingContactPickerSupported','refreshNewBookingContactPicker','chooseNewBookingContact','newBookingRecentCallsSupported','refreshNewBookingRecentCalls','chooseNewBookingRecentCall','receiveNewBookingRecentCall','newBookingClientPhoneLabel','newBookingClientCandidates',
  'hideNewBookingClientSuggestions','renderNewBookingClientSuggestions','scheduleNewBookingClientSuggestions','restoreNewBookingClientLookupStatus','applyNewBookingClient','selectNewBookingClient','handleNewBookingPhoneInput',
  'normalizePerMinuteDuration','serviceDefaultDuration','serviceOptions','serviceName','serviceScheduleName','bookingDateLabel','money','escapeHtml','uiIcon','normalizePhone','minutesFromTime','timeFromMinutes','scheduleStepForDate','isNewBookingGridTime','isNewBookingFiveMinuteTime','newBookingGridSlots','parseLocalIsoDate','localIsoDate',
  'bookingDraftKey','readNewBookingDraft','saveNewBookingDraft','clearNewBookingDraft','bookingColorPicker','compactBookingColorPicker','bookingColor','validBookingColor',
  'saveBookingColor','persistBookingColors','bookingColorStorageKey','bookingColorPendingStorageKey','requireBookingWrites','sessionIsCurrent','captureBookingMetadataContext',
  'showFormError','clearFormError','resetServicePublicCardPhotoPreview','clientFramedAvatarMarkup','clientAvatarContent'];
const constants=source.match(/^const BOOKING_COLOR_KEYS = [\s\S]*?^const BOOKING_COLOR_DEFAULT = [^\n]+/m)?.[0];assert.ok(constants);
functions.push('automaticOutcomeHint','outcomeVisitLabel');
const inventoryHeaderSource=source.match(/<summary><div><small>После визита<\/small>.*?\$\{automaticOutcomeHint\(item\) \|\| outcomeVisitLabel\(outcome\)\}<\/span><\/summary>/)?.[0];assert.ok(inventoryHeaderSource);
const bookingGridConstant=source.match(/^const NEW_BOOKING_GRID_MINUTES = [^\n]+/m)?.[0];assert.ok(bookingGridConstant);
const revisions=['bookingSeriesCancellationRevision','bookingEditorRevision','bookingMetadataRevision','portfolioEditorRevision'].map(name=>{
  const value=source.match(new RegExp(`^let ${name} = .*;$`,'m'))?.[0];assert.ok(value,`Actual ${name}`);return value;
}).join('\n');
const operations=source.match(/^const bookingColorOperations = .*;$/m)?.[0]||'';if(operations)functions.push('beginBookingColorOperation');
const opening=source.match(/^\$\('#newBookingButton'\)\.addEventListener\('click',[^\n]+/m)?.[0];assert.ok(opening,'Actual opening click handler');
const metadataDependencies = source.includes('// Background replay') ? source.slice(source.indexOf('// Background replay'), source.indexOf('// Local completion ownership')) : '';
const historyStart=source.indexOf('const openHistoryViews =');
const historyEnd=source.indexOf('function openBookingSheet(id)',historyStart);
if(historyStart>=0)assert.ok(historyEnd>historyStart,'History lifecycle boundary');
const historyDependencies=historyStart<0?'':source.slice(historyStart,historyEnd);
const loader=[historyDependencies,metadataDependencies,constants,bookingGridConstant,revisions,operations,...functions.map(declaration),opening,
  listener("document.addEventListener('click', async event => {"),
  listenerContaining("document.addEventListener('keydown', event => {","const profileTab = event.target.closest?.('[data-client-profile-jump][role=\"tab\"]');")].join('\n');
const ids={booking:'11111111-1111-4111-8111-111111111111',service:'22222222-2222-4222-8222-222222222222'};
const origin='https://historical-context.test/';
const expectMinimalBookingForm=process.env.MINUTA_EXPECT_PREVIOUS!=='1';
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
let browser;
async function recordUiMetric(page,label,theme,width){
  if(!process.env.MINUTA_UI_METRICS)return;
  const metric=await page.evaluate(()=>{
    const panel=document.querySelector('#bookingSheet .booking-sheet-panel');
    const content=document.querySelector('#bookingSheetContent');
    const form=document.querySelector('#newBookingForm');
    const layout=document.querySelector('.new-booking-layout');
    return {panelScroll:panel?.scrollHeight||0,contentScroll:content?.scrollHeight||0,formScroll:form?.scrollHeight||0,layoutScroll:layout?.scrollHeight||0};
  });
  console.log(`UI_METRIC ${theme} ${width} ${label} ${JSON.stringify(metric)}`);
}
async function assertRemainingTimesReveal(page,mode,width,theme){
  await page.evaluate(mode=>{
    newBookingMode=mode;
    newBookingHistoricalMode=false;
    const start=12*60,end=20*60;
    newBookingSlots=[];
    for(let minute=start;minute<end;minute+=NEW_BOOKING_GRID_MINUTES)newBookingSlots.push(`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`);
    newBookingTime='18:00';newBookingPreferredTime='18:00';
    renderNewBookingTimePicker();
    document.querySelector('#bookingSheet .booking-sheet-panel').scrollTop=0;
  },mode);
  const before=await page.evaluate(()=>{
    const panel=document.querySelector('#bookingSheet .booking-sheet-panel');
    const summary=document.querySelector('.booking-more-times>summary');
    return {panelScroll:panel.scrollTop,summaryBottom:summary.getBoundingClientRect().bottom,panelBottom:panel.getBoundingClientRect().bottom};
  });
  await page.locator('.booking-more-times>summary').evaluate(summary=>summary.click());
  await page.waitForTimeout(100);
  const after=await page.evaluate(()=>{
    const panel=document.querySelector('#bookingSheet .booking-sheet-panel');
    const details=document.querySelector('.booking-more-times');
    const list=details.querySelector('.booking-time-slots-all');
    const target=list.querySelector('[data-new-booking-time="18:00"]');
    const submit=document.querySelector('.booking-sheet-submit-bar');
    const panelRect=panel.getBoundingClientRect(),detailsRect=details.getBoundingClientRect(),listRect=list.getBoundingClientRect(),targetRect=target.getBoundingClientRect();
    const sticky=submit&&getComputedStyle(submit).position==='sticky';
    const visibleTop=panelRect.top+10;
    const visibleBottom=(sticky?Math.min(panelRect.bottom,submit.getBoundingClientRect().top):panelRect.bottom)-10;
    return {panelScroll:panel.scrollTop,detailsBottom:detailsRect.bottom,detailsHeight:detailsRect.height,visibleTop,visibleBottom,targetTop:targetRect.top,targetBottom:targetRect.bottom,listTop:listRect.top,listBottom:listRect.bottom,listScroll:list.scrollTop,listClient:list.clientHeight,listScrollHeight:list.scrollHeight,targetOffset:target.offsetTop};
  });
  assert.ok(after.detailsBottom<=after.visibleBottom+4||after.detailsHeight>after.visibleBottom-after.visibleTop,`${mode} remaining times must become fully visible at ${width}px: ${JSON.stringify({before,after})}`);
  assert.ok(after.targetTop>=after.listTop-1&&after.targetBottom<=after.listBottom+1,`${mode} selected time must be visible inside the full list: ${JSON.stringify(after)}`);
  if(width<=760)assert.ok(after.panelScroll>before.panelScroll+1||after.detailsBottom<=after.visibleBottom+4,`${mode} remaining times must remain visible in the mobile sheet`);
  if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-remaining-${mode}-${theme}-${width}.png`});
  await page.locator('.booking-more-times>summary').evaluate(summary=>summary.click());
}
async function fixture(){
  const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();page.setDefaultTimeout(5000);
  const errors=[],traffic=[];page.on('pageerror',error=>errors.push(error.message));
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===new URL(origin).origin&&url.pathname==='/ui-icons.svg')return route.fulfill({contentType:'image/svg+xml',body:icons});
    if(route.request().url()!==origin){traffic.push(route.request().url());return route.abort();}
    return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ru"><body></body></html>'});
  });
  await page.goto(origin);
  await page.evaluate(html=>{
    const doc=new DOMParser().parseFromString(html,'text/html');
    for(const id of ['bookingSheet','portfolioEditorDialog','newBookingButton']){
      const node=doc.getElementById(id);if(!node)throw Error(`Missing actual #${id}`);document.body.append(document.importNode(node,true));
    }
  },html);
  await page.addStyleTag({content:'[hidden]{display:none!important}svg{width:18px;height:18px}label{display:block}input,button,textarea,select{font:16px sans-serif}'});
  await page.addScriptTag({content:`
    var ids=${JSON.stringify(ids)},currentUser={id:'actor-A'},sessionGeneration=7,activeClientOrganizationId='org-A',providerFourController=null;
    function providerFour(){return Promise.resolve();}
    // This fixture extracts the single-visit form without loading lazy modules.
    // repeat-series-provider-browser-test exercises the real series adapter.
    function mountNewBookingSeries(){return Promise.resolve();}
    var $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
    var writesAllowed=true,bookingCreationReady=true,selectedDate='2020-01-05',editingOfflineBookingId='';
    var bookingDeferredMode=()=>false;
    var readProviderBookingAttempt=()=>null;
    var newBookingTime='',newBookingSlots=[],newBookingHour='',newBookingPreferredTime='',newBookingSlotsRequestId=0,newBookingHistoricalMode=false,newBookingOutsideSchedule=false,newBookingMode='client';
    var displayPreferences={break_color_default:'auto'},newBookingModeState={client:{serviceId:'',durationMinutes:60,color:'auto'},block:{durationMinutes:60,color:'auto'}};
    var PER_MINUTE_BOOKING_MIN=1,PER_MINUTE_BOOKING_MAX=480,serviceDurationDefaults={},serviceScheduleNames={},SCHEDULE_BLOCK_PHONE='0000000000',gestureClickSuppressedUntil=0;
    var trapPortfolioActionFocus=()=>false;
    var ownServices=[{id:ids.service,active:true,name:'Тестовая услуга',duration_minutes:60,price_rub:1000}],scheduleRows=[];
    var allBookings=[],clientNotes=new Map(),pendingClientNotes=new Map(),bookingColors=new Map(),pendingBookingColors=new Set(),clientFixtures=[];
    var newBookingClientSuggestionMap=new Map(),newBookingClientSuggestionTimer=null,newBookingAutoFilledPhone='',newBookingAutoFilledName='',newBookingClientBaseTitle='Новая запись',newBookingClientBaseSubtitle='Только необходимое для записи';
    var visitOrganization;
    var businessTodayIso=()=> '2026-09-06',bookingUsesDemoData=()=>false;
    var getProviderAvailableSlots=async()=>({data:['14:00','14:30','15:00','15:30','16:00'].map(booking_time=>({booking_time})),error:null});
    var placementCalls=[],bookingPlacementIssue=(item,date,start,options={})=>{
      placementCalls.push([item,date,start,options]);
      const duration=Number(item?.duration_minutes||60);
      return !options.ignoreSchedule&&(start<600||start+duration>1200)?'Вне рабочего графика':null;
    };
    var applyClientHighlightClasses=()=>{},buildClients=()=>clientFixtures,clientAvatar=()=>null;
    globalThis.PrimeTimeReceiveRecentCall=receiveNewBookingRecentCall;
    var organizationController={getActiveOrganization:()=>({id:activeClientOrganizationId})};
    var effects=[],gates=[],hold='color',refreshOutcome='success';
    var renderBookingData=()=>effects.push({kind:'render-list'}),notify=text=>effects.push({kind:'notify',text});
    var selectScheduleDate=date=>effects.push({kind:'select-date',date});
    var refreshAfterWrite=async()=>{effects.push({kind:'refresh'});if(refreshOutcome==='throw')throw Error('refresh_failed');return refreshOutcome!=='error';};
    var focusCreatedBooking=id=>effects.push({kind:'focus-created',id});
    var bookingPolicy={auto_complete_payment_method:'cash'};
    var bookingOutcome=()=>({visit_status:'completed'}),bookingWillCompleteAutomatically=()=>false;
    var historicalAck={booking_id:ids.booking,booking_code:'MIN-A1B2C3D4E5',duration_minutes:60,unit_price_rub:1000,
      total_price_rub:1000,payment_required:false,notifications_suppressed:true,visit_status:'completed',payment_method:'cash',amount_rub:1000,calculated_amount_rub:1000};
    var transport=(kind,value)=>hold===kind?new Promise((resolve,reject)=>gates.push({kind,resolve,reject,value})):Promise.resolve(value);
    var db={rpc:(name,args)=>{
      effects.push({kind:'rpc',name,args:structuredClone(args)});
      // Actual v98 envelope; no invented status or notification dispatch.
      if(name==='create_minuta_historical_booking')return transport('create',{data:structuredClone(historicalAck),error:null});
      if(name==='set_booking_color')return transport('color',{data:args.p_color,error:null});
      throw Error('Unexpected RPC '+name);
    },from:name=>{
      if(name!=='client_notes')throw Error('Unexpected table write '+name);
      return {upsert:args=>{effects.push({kind:'client-note',args:structuredClone(args)});return transport('note',{error:null});}};
    }};
    ${loader}
  `});
  return{context,page,errors,traffic};
}
async function openAndFill(page,label){
  await page.locator('#newBookingButton').click();
  assert.equal(await page.locator('[data-new-booking-hour]').count(),0,'Historical visits must use a direct factual time field, not future availability buckets');
  assert.equal(await page.locator('#newBookingHistoricalTime').count(),1,'Historical visits must expose the exact factual time');
  assert.equal(await page.locator('#newBookingOutsideScheduleButton').count(),0,'Historical picker must not show the outside-schedule callout');
  await page.locator('#newBookingName').fill(`Клиент ${label}`);
  await page.locator('#newBookingPhone').fill(label==='A'?'+79990000001':'+79990000002');
  await page.evaluate(()=>{const time=$('#newBookingHistoricalTime');time.value='10:15';time.dispatchEvent(new Event('input',{bubbles:true}));time.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.locator('#newBookingAdvanced > summary').click();
  await page.locator('.booking-color-compact > summary').click();
  await page.locator(`[name="newBookingColor"][value="${label==='A'?'mint':'rose'}"]`).check();
  assert.equal(await page.evaluate(()=>newBookingHistoricalMode),true);
  assert.equal(await page.locator('#newBookingHistoricalPayment').isVisible(),true);
  assert.equal(await page.locator('#newBookingHistoricalPaymentMethod').inputValue(),'cash');
  assert.equal(await page.locator('#newBookingHistoricalAmount').inputValue(),'1000');
  assert.equal(await page.locator('#newBookingSubmit').textContent(),'Сохранить');
}
async function start(page){
  await openAndFill(page,'A');await page.locator('#newBookingSubmit').click();await page.waitForFunction(()=>gates.length===1);
  assert.deepEqual(await page.evaluate(()=>effects.filter(e=>e.kind==='rpc').map(e=>e.name)),['create_minuta_historical_booking','set_booking_color']);
}
async function release(page){await page.evaluate(()=>{const gate=gates.shift();gate.resolve(gate.value);});await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));}
async function startCreate(page){
  await page.evaluate(()=>{hold='create';});await openAndFill(page,'A');await page.locator('#newBookingSubmit').click();
  await page.waitForFunction(()=>gates.some(gate=>gate.kind==='create'));
}
async function answerCreate(page,kind){
  await page.evaluate(kind=>{
    const gate=gates.shift();hold='';
    if(kind==='throw')return gate.reject(Error('slot_unavailable'));
    const result=kind==='refusal'?{data:null,error:{code:'23P01',message:'slot_unavailable'}}
      :kind==='inventory'?{data:null,error:{code:'55000',message:'insufficient_inventory_stock_for_completed_visit'}}
      :kind==='inventory-network'?{data:null,error:{code:'08006',message:'insufficient_inventory_stock_for_completed_visit'}}
      :kind==='null'?{data:null,error:null}
      :kind==='partial'?{data:{booking_id:ids.booking},error:null}
      :kind==='network-name'?{data:null,error:{code:'08006',message:'slot_unavailable'}}
      :{data:null,error:{code:'23P01',message:'network: slot_unavailable'}};
    gate.resolve(result);
  },kind);
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
}
async function exerciseCaption(page){
  // Real form input/date-change/occurrence-change handlers, including actual
  // historical slot rendering and updateNewBookingSubmitCaption. Programmatic
  // events also test the submit guard if a caller bypasses disabled controls.
  await page.evaluate(()=>{
    $('#newBookingName').dispatchEvent(new Event('input',{bubbles:true}));
    $('#newBookingDate').dispatchEvent(new Event('change',{bubbles:true}));
    $('#newBookingOccurrences').dispatchEvent(new Event('change',{bubbles:true}));
    const time=$('#newBookingHistoricalTime');time.value='10:15';
    time.dispatchEvent(new Event('input',{bubbles:true}));
    time.dispatchEvent(new Event('change',{bubbles:true}));
  });
  assert.equal(await page.evaluate(()=>newBookingTime),'10:15','Keep validation preconditions valid; missing time must not mask duplicate protection');
}
async function attemptResubmit(page){
  await page.evaluate(()=>{
    const form=$('#newBookingForm'),button=$('#newBookingSubmit');
    form.requestSubmit(button);
    form.dispatchEvent(new SubmitEvent('submit',{bubbles:true,cancelable:true,submitter:button}));
  });
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
}
async function snapshot(page){return page.evaluate(()=>({
  visible:!$('#bookingSheet').hidden,sameForm:!window.destinationForm||window.destinationForm===$('#newBookingForm'),
  name:$('#newBookingName').value,phone:$('#newBookingPhone').value,date:$('#newBookingDate').value,time:newBookingTime,
  color:$('[name="newBookingColor"]:checked').value,note:$('#newBookingNote').value,
  buttonDisabled:$('#newBookingSubmit').disabled,buttonCaption:$('#newBookingSubmit').textContent,
  localStorage:Object.entries(localStorage).sort(),sessionStorage:Object.entries(sessionStorage).sort(),
  colors:[...bookingColors],pending:[...pendingBookingColors],clientNotes:[...clientNotes],effects:structuredClone(effects)
}));}
const cases=[['CONTROL current historical form completes one intended create',async page=>{
  await start(page);await release(page);const state=await snapshot(page);
  assert.equal(state.visible,false);
  assert.deepEqual(state.effects.map(e=>e.kind),['rpc','rpc','select-date','refresh','focus-created','notify']);
  assert.deepEqual(state.effects[0].args,{p_organization:'org-A',p_service:ids.service,p_date:'2020-01-05',p_time:'10:15:00',p_duration_minutes:60,p_client_name:'Клиент A',p_client_phone:'+79990000001',p_payment_method:'cash',p_amount_rub:1000});
  assert.deepEqual(state.effects[1].args,{p_booking:ids.booking,p_color:'mint'});
  assert.equal(state.effects.at(-2).id,ids.booking);assert.deepEqual(state.pending,[]);
  assert.equal(state.sessionStorage.some(([key])=>key==='minuta-provider-booking-draft-v1:actor-A'),false);
}]];
cases.push(['CONTROL edited payment is saved in the same historical visit',async page=>{
  await openAndFill(page,'A');
  await page.locator('#newBookingHistoricalPaymentMethod').selectOption('transfer');
  await page.locator('#newBookingHistoricalAmount').fill('750');
  assert.equal(await page.locator('#newBookingSubmit').textContent(),'Сохранить');
  await page.evaluate(()=>{
    historicalAck={...historicalAck,payment_method:'transfer',amount_rub:750};
    hold='create';
  });
  await page.locator('#newBookingSubmit').click();await page.waitForFunction(()=>gates.length===1);
  await release(page);const state=await snapshot(page);
  assert.equal(state.visible,false);
  assert.equal(state.effects[0].args.p_payment_method,'transfer');
  assert.equal(state.effects[0].args.p_amount_rub,750);
  assert.match(state.effects.at(-1).text,/750 ₽ учтено в статистике/);
}]);
cases.push(['CONTROL unpaid historical visit disables amount and remains explicit',async page=>{
  await openAndFill(page,'A');
  await page.locator('#newBookingHistoricalPaymentMethod').selectOption('unpaid');
  assert.equal(await page.locator('#newBookingHistoricalAmount').inputValue(),'0');
  assert.equal(await page.locator('#newBookingHistoricalAmount').isDisabled(),true);
  assert.equal(await page.locator('#newBookingSubmit').textContent(),'Сохранить');
  assert.match(await page.locator('#newBookingHistoricalPaymentHint').textContent(),/подтверждённый долг/);
}]);
cases.push(['CONTROL today past timeline time opens a completed visit without the empty-state detour',async page=>{
  await page.evaluate(()=>{
    selectedDate=businessTodayIso();
    window.getProviderAvailableSlots=async()=>({data:[],error:null});
    sessionStorage.setItem(bookingDraftKey(),JSON.stringify({
      savedAt:Date.now(),mode:'block',historical:true,date:'2020-01-05',time:'10:15',
      name:'Клиент из черновика',phone:'+79990000003',serviceId:ids.service,durationMinutes:60
    }));
    openTimelineBookingAtTime('00:00',selectedDate);
  });
  await page.waitForFunction(()=>document.querySelector('#newBookingHistoricalTime')?.value==='00:00');
  assert.equal(await page.evaluate(()=>newBookingHistoricalMode),true,'A clicked past time today must become a completed visit automatically');
  assert.equal(await page.locator('#newBookingHistoricalToggle').count(),0,'The historical mode must be automatic, not another form control');
  assert.equal(await page.locator('[data-new-booking-mode="client"]').getAttribute('aria-pressed'),'true','A stale block draft must not choose the new entry type');
  assert.equal(await page.locator('[data-new-booking-mode="block"]').isEnabled(),false,'A completed past visit cannot become a schedule block');
  assert.equal(await page.locator('#newBookingDate').inputValue(),'2026-09-06','The explicit schedule date must win over a stale draft');
  assert.equal(await page.locator('#newBookingHistoricalTime').inputValue(),'00:00','The clicked factual time must be kept');
  assert.doesNotMatch(await page.locator('#newBookingTimes').innerText(),/будущих окон|Выбрать другую дату|уже прошло/);
  await page.locator('#newBookingName').fill('Обновлённый клиент');
  const draft=await page.evaluate(()=>JSON.parse(sessionStorage.getItem(bookingDraftKey())));
  for(const key of ['mode','historical','date','time'])assert.equal(Object.hasOwn(draft,key),false,`Draft must not retain ${key}`);
  assert.equal(await page.locator('#newBookingHistoricalPayment').isVisible(),true);
  assert.equal(await page.locator('#newBookingSubmit').textContent(),'Сохранить');
  assert.equal(await page.locator('#newBookingSubmit').isEnabled(),true,'The preserved past time and default payment must enable saving');
}]);
cases.push(['CONTROL generic new booking keeps an honest empty state without an extra historical control',async page=>{
  await page.evaluate(()=>{
    selectedDate=businessTodayIso();
    window.getProviderAvailableSlots=async()=>({data:[],error:null});
  });
  await page.locator('#newBookingButton').click();
  await page.waitForFunction(()=>document.querySelector('#newBookingTimes')?.textContent.includes('На сегодня будущих окон не осталось'));
  assert.equal(await page.evaluate(()=>newBookingHistoricalMode),false);
  assert.equal(await page.locator('#newBookingHistoricalToggle').count(),0,'The long form must not repeat historical intent as a separate control');
  assert.match(await page.locator('#newBookingTimes').innerText(),/На сегодня будущих окон не осталось/);
}]);
for(const transition of ['account','close-reopen'])cases.push([
  `SAFETY confirmed historical A then pending color cannot complete into ${transition} B`,async page=>{
    await start(page);await page.keyboard.press('Escape');
    await page.evaluate(transition=>{
      if(transition==='account'){
        currentUser={id:'actor-B'};sessionGeneration++;activeClientOrganizationId='org-B';
        bookingColors=new Map([[ids.booking,'rose']]);pendingBookingColors=new Set([ids.booking]);clientNotes=new Map([['79990000002','Заметка B']]);
        allBookings=[];persistBookingColors();
      }
      selectedDate='2020-01-06';
    },transition);
    await openAndFill(page,'B');await page.locator('#newBookingNote').fill('Несохранённая форма B');
    await page.evaluate(()=>{window.destinationForm=$('#newBookingForm');});
    const before=await snapshot(page);await release(page);
    assert.deepEqual(await snapshot(page),before,'Old completion cannot clear draft, close B, navigate, refresh, toast or change current caches');
  }
]);
cases.push(['SAFETY pending CREATE survives input/change caption refresh and duplicate submit',async page=>{
  await startCreate(page);await exerciseCaption(page);const disabled=await page.locator('#newBookingSubmit').isDisabled();
  await attemptResubmit(page);
  const calls=await page.evaluate(()=>effects.filter(e=>e.name==='create_minuta_historical_booking').length);
  // Drain all fixture transports even on the unsafe baseline before asserting.
  await page.evaluate(()=>{hold='';gates.splice(0).forEach(g=>g.resolve({data:null,error:{code:'23P01',message:'slot_unavailable'}}));});
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
  assert.equal(disabled,true,'A caption refresh must not unlock an in-flight non-idempotent CREATE');
  assert.equal(calls,1,'Exactly one CREATE while the first result is pending');
}]);
for(const kind of ['null','partial','network-name','wrong-pair','throw','inventory-network','inventory'])cases.push([
  `SAFETY unknown historical ${kind} keeps CREATE latched with no retry`,async page=>{
    await startCreate(page);await answerCreate(page,kind);await exerciseCaption(page);
    const disabled=await page.locator('#newBookingSubmit').isDisabled();await attemptResubmit(page);
    const state=await snapshot(page);
    assert.equal(disabled,true,'No request_id exists: unknown outcome cannot unlock a safe CREATE repeat');
    assert.equal(state.effects.filter(e=>e.name==='create_minuta_historical_booking').length,1);
    assert.equal(state.effects.filter(e=>e.name==='set_booking_color').length,0,'Unconfirmed acknowledgement must not start auxiliary writes');
    assert.equal(state.effects.some(e=>e.kind==='focus-created'),false);
    assert.equal(state.effects.some(e=>e.kind==='notify'&&/Запись в прошлом создана/.test(e.text)),false);
    assert.equal(state.name,'Клиент A');assert.equal(state.visible,true);
  }
]);
cases.push(['CONTROL exact v98 SQL refusal unlocks editing and a new explicit attempt',async page=>{
  await startCreate(page);await answerCreate(page,'refusal');
  assert.equal(await page.locator('#newBookingSubmit').isEnabled(),true);
  assert.equal(await page.locator('#newBookingError').isVisible(),true);
  await page.locator('#newBookingName').fill('Исправленный клиент');
  await page.evaluate(()=>{const time=$('#newBookingHistoricalTime');time.value='10:15';time.dispatchEvent(new Event('input',{bubbles:true}));time.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.evaluate(()=>{hold='create';});await page.locator('#newBookingSubmit').click();
  assert.equal(await page.evaluate(()=>effects.filter(e=>e.name==='create_minuta_historical_booking').length),2);
  await answerCreate(page,'refusal');
}]);
for(const width of [390,760,1440])cases.push([`UI persisted inventory marker in the actual outcome header ${width}`,async page=>{
  await page.setViewportSize({width,height:850});
  await page.evaluate(()=>{document.body.className='provider-body';document.body.dataset.providerTheme='sage';document.body.dataset.providerLayout='linear';});
  for(const match of html.matchAll(/<link rel="stylesheet" href="([^"?]+)(?:\?[^" ]*)?"/g)){
    await page.addStyleTag({content:readFileSync(new URL(`../${match[1]}`,import.meta.url),'utf8').replace(/url\([^)]*\)/g,'none')});
  }
  // Exact summary fragment + actual hint/label helpers, not full live rendering.
  await page.addScriptTag({content:'globalThis.inventoryHeader=(item,outcome)=>`'+inventoryHeaderSource+'`;'});
  await page.evaluate(()=>{
    document.body.classList.add('booking-sheet-open');$('#bookingSheet').hidden=false;
    $('#bookingSheet').classList.add('booking-sheet-detail');
    const item=JSON.parse('{"booking_policy_snapshot":{"stock_skipped":true}}');
    $('#bookingSheetContent').innerHTML='<details class="booking-sheet-disclosure booking-outcome-disclosure" open>'+inventoryHeader(item,{visit_status:'completed'})+'</details>';
  });
  assert.match(await page.locator('.booking-outcome-disclosure summary').innerText(),/Материалы не списаны/);
  await page.waitForTimeout(450); // Let the existing sheet appearance animation finish.
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.ok(await page.locator('.booking-outcome-disclosure summary').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(await page.evaluate(()=>effects.length),0);
  if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-inventory-marker-${width}.png`});
  await page.evaluate(()=>{$('#bookingSheetContent').innerHTML=inventoryHeader({booking_policy_snapshot:{}},{visit_status:'completed'});});
  assert.doesNotMatch(await page.locator('#bookingSheetContent').innerText(),/Материалы не списаны/);
}]);
for(const phase of ['color','refresh'])for(const outcome of ['error','throw'])cases.push([
  `SAFETY confirmed CREATE then ${phase} ${outcome} remains created without another CREATE`,async page=>{
    if(phase==='refresh')await page.evaluate(outcome=>{refreshOutcome=outcome;},outcome);
    await start(page);
    await page.evaluate(({phase,outcome})=>{
      const gate=gates.shift();hold='';
      if(phase==='color'&&outcome==='throw')gate.reject(Error('color_failed'));
      else gate.resolve({data:null,error:phase==='color'?{code:'08006',message:'color failed'}:null});
    },{phase,outcome});
    await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
    const message=await page.evaluate(()=>[$('#newBookingError').hidden?'':$('#newBookingError').textContent,...effects.filter(e=>e.kind==='notify').map(e=>e.text)].join(' '));
    await exerciseCaption(page);await attemptResubmit(page);
    assert.equal(await page.evaluate(()=>effects.filter(e=>e.name==='create_minuta_historical_booking').length),1,'Confirmed primary must never be repeated for an auxiliary error');
    assert.match(message,/создан|добавлен|основн.{0,30}сохран/i,'The acknowledged creation must be distinguished from failed auxiliary work');
    assert.match(message,/проверьте|не удалось|не заверш|не обнов|не сохран/i,'Auxiliary failure must not be reported as full success');
    assert.doesNotMatch(message,/ничего не создан|запись не создана|откат/i,'No invented rollback');
  }
]);
async function startNotes(page){
  await page.evaluate(()=>{hold='note';clientNotes.set('79990000001','Прежняя сохранённая заметка A');});await openAndFill(page,'A');
  await page.locator('#newBookingNote').fill('Новая заметка клиента A');
  await page.locator('#newBookingSubmit').click();await page.waitForFunction(()=>gates.some(g=>g.kind==='note'));
  assert.equal(await page.evaluate(()=>effects.filter(e=>e.name==='create_minuta_historical_booking').length),1);
}
async function answerNotes(page,outcome){
  await page.evaluate(outcome=>{
    const gate=gates.shift();hold='';
    if(outcome==='throw')gate.reject(Error('client_note_failed'));
    else gate.resolve({data:null,error:outcome==='error'?{code:'42501',message:'new row violates row-level security policy for table "client_notes"'}:null});
  },outcome);
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,0)));
}
cases.push(['CONTROL confirmed historical CREATE and successful client note update its own cache',async page=>{
  await startNotes(page);await answerNotes(page,'success');const state=await snapshot(page);
  assert.deepEqual(state.clientNotes,[['79990000001','Новая заметка клиента A']]);
  const write=state.effects.find(e=>e.kind==='client-note').args;
  assert.equal(write.performer_id,'actor-A');assert.equal(write.client_phone,'79990000001');assert.equal(write.note,'Новая заметка клиента A');
  assert.equal(state.effects.filter(e=>e.name==='create_minuta_historical_booking').length,1);
  assert.equal(state.effects.filter(e=>e.name==='set_booking_color').length,1);
  assert.equal(state.visible,false);assert.match(state.effects.at(-1).text,/Прошедший визит добавлен/);
}]);
for(const outcome of ['error','throw'])cases.push([
  `SAFETY confirmed CREATE then client note ${outcome} cannot cache unsaved text or repeat CREATE`,async page=>{
    await startNotes(page);await answerNotes(page,outcome);
    const state=await snapshot(page);
    const message=await page.evaluate(()=>[$('#newBookingError').hidden?'':$('#newBookingError').textContent,...effects.filter(e=>e.kind==='notify').map(e=>e.text)].join(' '));
    await exerciseCaption(page);await attemptResubmit(page);
    assert.deepEqual(state.clientNotes,[['79990000001','Прежняя сохранённая заметка A']],'A failed client_notes write must preserve prior saved client data');
    assert.equal(await page.evaluate(()=>effects.filter(e=>e.name==='create_minuta_historical_booking').length),1);
    assert.match(message,/создан|добавлен|основн.{0,30}сохран/i);
    assert.match(message,/проверьте|не удалось|не заверш|не подтвержд|не сохран/i,'Warn about incomplete note persistence after confirmed creation');
    assert.doesNotMatch(message,/ничего не создан|запись не создана|откат/i);
  }
]);
for(const transition of ['account','close-reopen'])for(const outcome of ['success','error','throw'])cases.push([
  `SAFETY pending client note ${outcome} after ${transition} B cannot mutate its cache or native form`,async page=>{
    await startNotes(page);await page.keyboard.press('Escape');
    await page.evaluate(transition=>{
      if(transition==='account'){
        currentUser={id:'actor-B'};sessionGeneration++;activeClientOrganizationId='org-B';
        bookingColors=new Map();pendingBookingColors=new Set();
        clientNotes=new Map([['79990000002','Сохранённая заметка B']]);allBookings=[];
      }
      selectedDate='2020-01-06';
    },transition);
    await openAndFill(page,'B');await page.locator('#newBookingNote').fill('Черновик клиента B');
    await page.evaluate(()=>{window.destinationForm=$('#newBookingForm');});
    const before=await snapshot(page);await answerNotes(page,outcome);
    assert.deepEqual(await snapshot(page),before,'Old note result must not add unsaved cache data, start color, close B, clear draft or notify');
  }
]);
cases.push([
  'Mobile contact picker and nearby booking times',async page=>{
    await page.setViewportSize({width:390,height:850});
    await page.evaluate(()=>{
      window.contactPickerState={calls:0};
      Object.defineProperty(navigator,'contacts',{configurable:true,value:{
        getProperties:async()=>['name','tel'],
        select:async(properties,options)=>{
          contactPickerState.calls+=1;contactPickerState.properties=properties;contactPickerState.options=options;
          return [{name:['Контакт из телефона'],tel:['+7 (900) 000-00-05']}];
        }
      }});
      window.recentCallsState={calls:0};
      window.PrimeTimeAndroidCalls={isAvailable:()=>true,openRecentCalls:()=>{recentCallsState.calls+=1;}};
      clientFixtures=[{phone:'79000000005',displayPhone:'+7 (900) 000-00-05',name:'Имя в CRM',bookings:[],imported:null}];
      openNewBookingSheet();
    });
    await page.waitForFunction(()=>!document.querySelector('#newBookingContactPicker')?.hidden);
    assert.equal(await page.locator('#newBookingClientSearch').count(),0);
    assert.equal(await page.locator('[data-add-new-booking-client]').count(),0);
    assert.equal(await page.locator('#newBookingPresetTime').count(),0);
    assert.equal(await page.locator('#newBookingName').isVisible(),true);
    assert.equal(await page.locator('#newBookingPhone').isVisible(),true);
    assert.equal(await page.locator('#newBookingRecentCalls').isVisible(),true);
    await page.locator('#newBookingRecentCalls').click();
    assert.equal(await page.evaluate(()=>recentCallsState.calls),1,'Recent calls stay inside the native picker until the user selects one');
    await page.evaluate(()=>window.PrimeTimeReceiveRecentCall('+7 (900) 000-00-05'));
    assert.equal(await page.locator('#newBookingName').inputValue(),'Имя в CRM','Selected incoming caller must use the existing CRM match');
    await page.locator('#newBookingName').fill('');
    await page.locator('#newBookingPhone').fill('');
    await page.locator('#newBookingContactPicker').click();
    await page.waitForFunction(()=>contactPickerState.calls===1);
    assert.deepEqual(await page.evaluate(()=>contactPickerState.properties),['name','tel']);
    assert.equal(await page.evaluate(()=>contactPickerState.options.multiple),false);
    assert.equal(await page.locator('#newBookingName').inputValue(),'Контакт из телефона');
    assert.equal(await page.locator('#newBookingPhone').inputValue(),'+7 (900) 000-00-05');
    assert.equal(await page.locator('#newBookingClientFields').getAttribute('data-client-lookup-state'),'manual-name','Phone must still run the existing CRM match');
    assert.equal(await page.evaluate(()=>effects.some(effect=>effect.kind==='rpc'||effect.kind==='client-note')),false,'Picking a contact must not write CRM data');
    await page.locator('#newBookingName').fill('Имя');
    await page.waitForFunction(()=>!document.querySelector('#newBookingClientSuggestions').hidden);
    await page.locator('#newBookingClientSuggestions [data-new-booking-client]').click();
    assert.equal(await page.locator('#newBookingName').inputValue(),'Имя в CRM','The always-visible name field must retain manual CRM lookup');
    await page.locator('#newBookingPhone').fill('00-05');
    await page.waitForFunction(()=>!document.querySelector('#newBookingClientSuggestions').hidden);
    await page.locator('#newBookingClientSuggestions [data-new-booking-client]').click();
    assert.equal(await page.locator('#newBookingName').inputValue(),'Имя в CRM','The last four digits must find and select a CRM client');
    assert.equal(await page.locator('#newBookingPhone').inputValue(),'+7 (900) 000-00-05');
    assert.equal(await page.locator('#newBookingSectionSubtitle').textContent(),'Клиент найден в базе');
    await page.evaluate(()=>{
      $('#newBookingDate').value='2026-09-10';newBookingHistoricalMode=false;
      newBookingSlots=['14:00','14:30','15:00','15:30','16:00'];newBookingTime='15:00';newBookingPreferredTime='15:00';
      renderNewBookingTimePicker();
    });
    assert.deepEqual(await page.locator('.booking-time-slots-nearby [data-new-booking-time]').allTextContents(),['14:30','15:00','15:30']);
    assert.equal(await page.locator('.booking-time-slots-nearby [data-new-booking-time].active').textContent(),'15:00');
    assert.equal(await page.locator('.booking-more-times').getAttribute('open'),null);
    assert.deepEqual(await page.locator('.booking-more-times [data-new-booking-time]').allTextContents(),['14:00','15:00','16:00']);
    assert.match(await page.locator('.booking-more-times > summary').innerText(),/Шаг 30 мин/);
    await page.locator('.booking-more-times > summary').click();
    assert.equal(await page.locator('.booking-more-times [data-new-booking-time="15:00"]').getAttribute('aria-pressed'),'true');
    await page.locator('.booking-more-times [data-new-booking-time="16:00"]').click();
    assert.equal(await page.locator('.booking-time-slots-nearby [data-new-booking-time].active').textContent(),'16:00');
    assert.equal(await page.locator('#newBookingSubmit').isDisabled(),false,'Selecting a disclosed time must enable booking creation');
  }
]);
for(const theme of ['sage','pink-porcelain','snow-leopard','pearl-zebra','luxury']) for(const width of [390,760,1440]) cases.push([
  `UI booking and month grid ${theme} ${width}`,async page=>{
    await page.setViewportSize({width,height:850});
    await page.evaluate(theme=>{document.body.className='provider-body';document.body.dataset.providerTheme=theme;document.body.dataset.providerLayout='linear';},theme);
    for(const match of html.matchAll(/<link rel="stylesheet" href="([^"?]+)(?:\?[^" ]*)?"/g)) {
      // Theme textures/fonts are not needed for geometry; no external traffic.
      const css=readFileSync(new URL(`../${match[1]}`,import.meta.url),'utf8').replace(/url\([^)]*\)/g,'none');
      await page.addStyleTag({content:css});
    }
    await page.evaluate(()=>{
      Object.defineProperty(navigator,'contacts',{configurable:true,value:{getProperties:async()=>['name','tel'],select:async()=>[]}});
      window.PrimeTimeAndroidCalls={isAvailable:()=>true,openRecentCalls:()=>{}};
      sessionStorage.setItem(bookingDraftKey(),JSON.stringify({savedAt:Date.now(),blockTitle:'Перерыв'}));
      openNewBookingSheet();
    });
    await page.waitForFunction(()=>!document.querySelector('#newBookingContactPicker')?.hidden);
    assert.equal(await page.locator('#newBookingContactPicker').isVisible(),width<=760,'Phone-book action is mobile-only');
    assert.equal(await page.locator('#newBookingRecentCalls').isVisible(),true,'Android companion must keep recent calls available at every supported width');
    assert.ok(await page.locator('.new-booking-section-title>div').first().evaluate(el=>el.getBoundingClientRect().width>200),'Heading must occupy full width after removing step badge');
    const clientFieldGeometry=await page.evaluate(()=>{
      const name=document.querySelector('#newBookingName').getBoundingClientRect();
      const phone=document.querySelector('#newBookingPhone').getBoundingClientRect();
      return {nameTop:name.top,nameBottom:name.bottom,phoneTop:phone.top,phoneBottom:phone.bottom};
    });
    if(width>440)assert.ok(Math.abs(clientFieldGeometry.nameBottom-clientFieldGeometry.phoneBottom)<=1,`Desktop client inputs must share a baseline: ${JSON.stringify(clientFieldGeometry)}`);
    else assert.ok(clientFieldGeometry.nameBottom<clientFieldGeometry.phoneTop,'Phone layout must remain stacked on narrow phones');
    await recordUiMetric(page,'historical-collapsed',theme,width);
    if(expectMinimalBookingForm){
      assert.equal(await page.locator('.booking-sheet-kicker').getAttribute('class'),'booking-sheet-kicker sr-only','The sheet context must stay accessible without adding a visual line');
      assert.equal(await page.locator('#newBookingSectionTitle').textContent(),'Клиент');
      assert.equal(await page.locator('#newBookingServiceCaption').getAttribute('class'),'sr-only','The section heading already identifies the service control');
      assert.equal(await page.locator('#newBookingDateTimeSection .new-booking-section-title strong').textContent(),'Когда');
      assert.equal(await page.locator('#newBookingDate').locator('xpath=preceding-sibling::span').getAttribute('class'),'sr-only','Date must have one visible presentation');
    }
    await page.locator('#newBookingAdvanced > summary').click();
    if(expectMinimalBookingForm)assert.equal(await page.locator('#newBookingRecurrence').isVisible(),false,'Past visits cannot repeat and must not show an inactive section');
    await recordUiMetric(page,'historical-advanced',theme,width);
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-advanced-historical-${theme}-${width}.png`});
    assert.equal(await page.locator('#newBookingInterval').isVisible(),false,'Single occurrence has no repeat interval');
    await page.evaluate(()=>{document.querySelector('#newBookingDate').value='2026-09-07';updateNewBookingConnectivity();});
    assert.equal(await page.locator('#newBookingHistoricalToggle').count(),0,'Future forms must not contain a historical toggle');
    if(expectMinimalBookingForm)assert.equal(await page.locator('#newBookingModeToggle').isVisible(),true,'Future booking types must remain available');
    assert.equal(await page.locator('#newBookingRecurrence').isVisible(),true,'Future visits may repeat from the open advanced section');
    if(expectMinimalBookingForm)assert.equal(await page.locator('#newBookingRecurrenceHint').isVisible(),false,'The two-year series note must wait until repetition is chosen');
    await recordUiMetric(page,'future-advanced',theme,width);
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-advanced-${theme}-${width}.png`});
    await page.selectOption('#newBookingOccurrences','3');
    assert.equal(await page.locator('#newBookingInterval').isVisible(),true);
    if(expectMinimalBookingForm)assert.equal(await page.locator('#newBookingRecurrenceHint').isVisible(),true);
    await recordUiMetric(page,'future-series',theme,width);
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-series-${theme}-${width}.png`});
    await page.selectOption('#newBookingOccurrences','1');
    assert.equal(await page.locator('#newBookingInterval').isVisible(),false);
    await page.locator('#newBookingAdvanced > summary').click();
    await recordUiMetric(page,'future-collapsed',theme,width);
    if(width===390){
      await page.evaluate(()=>{
        const date=document.querySelector('#newBookingDate');
        date.value='2026-09-10';
        newBookingHistoricalMode=false;
        newBookingSlots=['14:00','14:30','15:00','15:30','16:00'];
        newBookingTime='15:00';
        newBookingPreferredTime='15:00';
        updateNewBookingConnectivity();
        renderNewBookingTimePicker();
        updateNewBookingHeading();
      });
      await page.setViewportSize({width,height:740});
      const compactGeometry=await page.evaluate(()=>{
        const panel=document.querySelector('#bookingSheet .booking-sheet-panel');
        const controls=[
          ...document.querySelectorAll('#newBookingForm input:not([type="hidden"]),#newBookingForm select,#newBookingForm button,#newBookingForm summary')
        ].filter(el=>{
          const style=getComputedStyle(el),rect=el.getBoundingClientRect();
          return !el.hidden&&style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0;
        });
        const timeSlots=[...document.querySelectorAll('.booking-time-slots-nearby button')];
        const submit=document.querySelector('#newBookingSubmit').getBoundingClientRect();
        const lastSlot=timeSlots.at(-1)?.getBoundingClientRect();
        const whenTitle=document.querySelector('#newBookingDateTimeSection .new-booking-section-title').getBoundingClientRect();
        const date=document.querySelector('#newBookingDate').getBoundingClientRect();
        return {
          clientHeight:panel.clientHeight,
          scrollHeight:panel.scrollHeight,
          minimumControlHeight:Math.min(...controls.map(el=>el.getBoundingClientRect().height)),
          lastSlotBottom:lastSlot?.bottom||0,
          submitTop:submit.top,
          whenTitleTop:whenTitle.top,
          whenTitleHeight:whenTitle.height,
          dateTop:date.top,
          dateHeight:date.height
        };
      });
      // The reference sheet may scroll on a short phone; its controls and nearby times must remain usable.
      assert.ok(compactGeometry.minimumControlHeight>=43.5,'Visible booking controls must retain a 44px touch target');
      assert.ok(compactGeometry.lastSlotBottom<=compactGeometry.submitTop,'Sticky submit must not cover nearby times');
      assert.ok(compactGeometry.dateTop >= compactGeometry.whenTitleTop + compactGeometry.whenTitleHeight + 4,'Phone date must sit below its When heading');
      assert.equal(await page.locator('.new-booking-name-field>.ui-icon').isVisible(),true,'Client lookup keeps its search icon');
      assert.equal(await page.locator('.new-booking-service-label').isVisible(),true,'Service label stays outside the selection control');
      if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-compact-${theme}-390.png`});
      await page.setViewportSize({width,height:850});
    }
    await assertRemainingTimesReveal(page,'client',width,theme);
    await page.evaluate(()=>{
      const originalRpc=db.rpc;
      db.rpc=(name,args)=>name==='get_provider_block_slots_v141'
        ? Promise.resolve({data:['14:00','14:30','15:00'].map(booking_time=>({booking_time})),error:null})
        : originalRpc(name,args);
      document.body.dataset.providerLayout='capsule';
    });
    await page.locator('[data-new-booking-mode="block"]').click();
    await page.waitForTimeout(50);
    await assertRemainingTimesReveal(page,'block',width,theme);
    await page.evaluate(()=>{
      newBookingSlots=['14:00','14:05','14:10','14:15','14:20','14:25','14:30','14:35','15:00'];
      newBookingTime='';newBookingPreferredTime='';
      renderNewBookingTimePicker();
    });
    const quickTimes=await page.locator('.booking-time-slots-nearby [data-new-booking-time]').evaluateAll(buttons=>buttons.map(button=>button.dataset.newBookingTime));
    assert.ok(quickTimes.every(time=>time.endsWith(':00')||time.endsWith(':30')),'Block quick choices retain the 30-minute grid');
    assert.equal(await page.locator('.booking-more-times').evaluate(el=>el.open),false,'Five-minute choices stay collapsed initially');
    await page.locator('.booking-more-times > summary').click();
    assert.equal(await page.locator('.booking-more-times [data-new-booking-time="14:25"]').isVisible(),true,'Five-minute time is in the expanded choices');
    await page.locator('.booking-more-times [data-new-booking-time="14:25"]').click();
    assert.equal(await page.locator('.booking-time-slots-nearby [data-new-booking-time="14:25"]').isVisible(),true,'Selected five-minute time stays visible after collapse');
    if(expectMinimalBookingForm)assert.equal(await page.locator('#newBookingRecurrence').isVisible(),false,'Schedule blocks must not show visit repetition');
    if(expectMinimalBookingForm)assert.equal(await page.locator('#newBookingSectionSubtitle').getAttribute('class'),'sr-only','The block fields make the repeated helper unnecessary');
    await recordUiMetric(page,'block-collapsed',theme,width);
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-block-${theme}-${width}.png`});
    if(expectMinimalBookingForm){
      assert.equal(await page.locator('#newBookingBlockTitle').inputValue(),'','A generic break must not repeat its title inside the optional name field');
      if(width<=760){
        assert.equal(await page.locator('#newBookingBlockTitle').isVisible(),true,'The mobile reference shows the break title field');
        assert.equal(await page.locator('#newBookingSectionTitle').textContent(),'Название');
        await page.locator('#newBookingBlockTitle').fill('Обед');
      }else{
      assert.equal(await page.locator('#newBookingBlockTitle').isVisible(),false,'The optional title must stay collapsed by default');
      assert.equal(await page.locator('#newBookingBlockTitleSummary').textContent(),'Добавить название');
      const blockTitleSurface=await page.locator('#newBookingBlockFields').evaluate(el=>{
        const style=getComputedStyle(el),rect=el.getBoundingClientRect();
        return {background:style.backgroundColor,borderTop:style.borderTopWidth,borderRadius:style.borderRadius,height:rect.height};
      });
      assert.match(blockTitleSurface.background,/rgba\([^)]*,\s*0\)$/,'Optional title disclosure must not inherit a decorative capsule background');
      assert.equal(blockTitleSurface.borderTop,'0px');
      assert.equal(blockTitleSurface.borderRadius,'0px');
      assert.ok(blockTitleSurface.height<=45,`Collapsed optional title must remain a compact row: ${JSON.stringify(blockTitleSurface)}`);
      await page.locator('#newBookingBlockFields > summary').click();
      assert.equal(await page.locator('#newBookingBlockTitle').isVisible(),true);
      assert.equal(await page.locator('#newBookingBlockTitle').getAttribute('placeholder'),'Например, обед или личное дело');
      await page.locator('#newBookingBlockTitle').fill('Обед');
      await page.locator('#newBookingBlockFields > summary').click();
      await page.waitForFunction(()=>document.querySelector('#newBookingBlockTitleSummary')?.textContent==='Название: Обед');
      assert.equal(await page.locator('#newBookingBlockTitleSummary').textContent(),'Название: Обед');
      }
    }
    await page.locator('#newBookingAdvanced > summary').click();
    await recordUiMetric(page,'block-advanced',theme,width);
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-block-advanced-${theme}-${width}.png`});
    await page.locator('#newBookingAdvanced > summary').click();
    await page.evaluate(()=>{document.body.dataset.providerLayout='linear';});
    await page.locator('[data-new-booking-mode="client"]').click();
    await page.evaluate(()=>{
      const date=document.querySelector('#newBookingDate');
      date.value='2026-09-05';
      date.dispatchEvent(new Event('change',{bubbles:true}));
    });
    await page.waitForFunction(()=>document.querySelector('#newBookingHistoricalTime'));
    if(expectMinimalBookingForm)assert.equal(await page.locator('#newBookingModeToggle').isVisible(),false,'Past visits have only one valid type and must not show a disabled tab');
    assert.equal(await page.locator('#newBookingHistoricalPayment').isVisible(),true,'Completed visit exposes payment in the same flow');
    assert.equal(await page.locator('#newBookingHistoricalPaymentMethod').inputValue(),'cash');
    assert.equal(await page.locator('#newBookingHistoricalAmount').inputValue(),'1000');
    assert.equal(await page.locator('#newBookingSubmit').textContent(),'Сохранить');
    const paymentGeometry=await page.locator('#newBookingHistoricalPayment').evaluate(el=>({
      width:el.getBoundingClientRect().width,
      fieldsWidth:el.querySelector('.new-booking-historical-payment-fields').getBoundingClientRect().width,
      fieldsScroll:el.querySelector('.new-booking-historical-payment-fields').scrollWidth
    }));
    assert.ok(paymentGeometry.fieldsScroll<=paymentGeometry.fieldsWidth,'Historical payment fields must fit without horizontal overflow');
    await page.locator('#newBookingHistoricalAmount').scrollIntoViewIfNeeded();
    const paymentReachability=await page.evaluate(()=>{
      const amount=$('#newBookingHistoricalAmount').getBoundingClientRect();
      const submit=$('#newBookingSubmit').getBoundingClientRect();
      return {amountBottom:amount.bottom,submitTop:submit.top};
    });
    assert.ok(paymentReachability.amountBottom<=paymentReachability.submitTop,'Sticky submit must not cover historical payment controls');
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-historical-payment-${theme}-${width}.png`});
    await page.evaluate(()=>{
      closeBookingSheet();
      selectedDate=businessTodayIso();
      openTimelineBookingAtTime('00:00',selectedDate);
    });
    await page.waitForFunction(()=>document.querySelector('#newBookingHistoricalTime')?.value==='00:00');
    assert.equal(await page.locator('#newBookingHistoricalToggle').count(),0);
    assert.doesNotMatch(await page.locator('#newBookingTimes').innerText(),/будущих окон|Выбрать другую дату|уже прошло/);
    assert.equal(await page.locator('#newBookingSubmit').textContent(),'Сохранить');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Automatic historical form must not overflow horizontally');
    await page.waitForTimeout(650);
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-historical-auto-${theme}-${width}.png`});
    await page.evaluate(()=>{
      document.querySelector('#newBookingDate').value='2026-09-10';newBookingHistoricalMode=false;
      newBookingSlots=['14:00','14:30','15:00','15:30','16:00'];newBookingTime='15:00';newBookingPreferredTime='15:00';
      updateNewBookingConnectivity();renderNewBookingTimePicker();
    });
    assert.deepEqual(await page.locator('.booking-time-slots-nearby [data-new-booking-time]').allTextContents(),['14:30','15:00','15:30']);
    const geometry=await page.evaluate(()=>{
      const sections=[...document.querySelectorAll('.new-booking-section')].map(el=>({rect:el.getBoundingClientRect().toJSON(),background:getComputedStyle(el).backgroundColor}));
      return {sections,scroll:document.documentElement.scrollWidth,width:innerWidth,repeat:getComputedStyle(document.querySelector('.new-booking-recurrence')).backgroundColor};
    });
    assert.ok(geometry.scroll<=width,'Booking must not overflow horizontally');
    assert.equal(geometry.repeat,'rgba(0, 0, 0, 0)','Series panel must not retain unrelated green fill');
    if(width>760)assert.equal(await page.locator('.new-booking-layout').evaluate(el=>getComputedStyle(el).alignItems),'start','Columns must size to their contents');
    await page.locator('#bookingSheetTitle').scrollIntoViewIfNeeded();
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-booking-${theme}-${width}.png`});
    await page.locator('.booking-more-times').scrollIntoViewIfNeeded();
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-booking-time-${theme}-${width}.png`});
    await page.evaluate(()=>closeBookingSheet());
    await page.addScriptTag({content:['bookingClientNote','bookingDisplayNote','compactBookingCardsEnabled','bookingNotePresenceMarkup','renderSelectedDateTitle','renderCalendarOverview','calendarOverviewBookingMarkup','calendarMonthMobileAgendaMarkup','scheduleEmptyDayLabel'].map(declaration).join('\n')});
    await page.evaluate(()=>{
      document.body.insertAdjacentHTML('beforeend','<div id="selectedDateTitle"></div><div id="selectedDateSummary"></div><div id="providerBookings"></div>');
      window.calendarRange=()=>({start:'2026-09-01',end:'2026-09-30'});
      window.calendarRangeTitle=()=> 'Сентябрь 2026';window.calendarView='month';selectedDate='2026-09-08';
      window.displayPreferences={};window.recentlyCreatedBookingId='';window.isScheduleBlock=()=>false;
      window.scheduleStateForDate=()=>({weekly:null});
      window.bookingDisplayNote=()=>'';window.bookingNotePresenceMarkup=()=>'';
      window.bookingStatusClass=()=> 'confirmed';window.bookingVisitSummaryText=()=>'';window.seriesBookingCountLabel=n=>`${n} записи`;
      window.bookingSourceItems=()=>[1,2,3].map((n)=>({id:`fixture-${n}`,booking_date:'2026-09-08',booking_time:`${9+n}:00`,services:{name:'Общий массаж с обеих сторон'},client_name:'Тестовый клиент'}));
      renderCalendarOverview('month');
    });
    const day=page.locator('[data-calendar-date="2026-09-08"]');
    await page.evaluate(()=>scrollTo(0,0));
    assert.equal(await day.locator('[data-open-booking]').count(),2);
    assert.equal(await day.locator('.calendar-overview-more').count(),1);
    assert.equal(await day.evaluate(el=>getComputedStyle(el).borderRadius),'0px');
    assert.equal(await day.evaluate(el=>getComputedStyle(el).boxShadow),'none');
    assert.equal(await day.evaluate(el=>getComputedStyle(el).backgroundColor),await page.locator('[data-calendar-date="2026-09-12"]').evaluate(el=>getComputedStyle(el).backgroundColor),'Selected day keeps the same canvas as other days; only bookings have grey fill');
    const booking=width<=760?page.locator('.calendar-month-mobile-agenda [data-open-booking]').first():day.locator('[data-open-booking]').first();
    await page.evaluate(async()=>Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
    const beforeHover=await booking.boundingBox();
    const originalBackground=await booking.evaluate(el=>getComputedStyle(el).backgroundColor);
    assert.notEqual(originalBackground,'rgba(0, 0, 0, 0)','Booking has a permanent fill even without hover');
    assert.equal(await booking.evaluate(el=>{
      const probe=document.createElement('span');
      const calmPink=document.body.dataset.providerTheme==='pink-porcelain'&&document.body.dataset.providerResolvedColorMode!=='dark';
      probe.style.background=calmPink?'color-mix(in srgb,var(--theme-accent) 12%,var(--theme-surface))':'color-mix(in srgb,var(--theme-surface) 90%,var(--theme-ink))';el.append(probe);
      const matches=getComputedStyle(el).backgroundColor===getComputedStyle(probe).backgroundColor;probe.remove();return matches;
    }),true,'Default booking uses the calm theme fill');
    assert.equal(await booking.evaluate(el=>{
      el.classList.replace('color-auto','color-rose');const custom=getComputedStyle(el).backgroundColor;
      el.classList.replace('color-rose','color-auto');return custom!==getComputedStyle(el).backgroundColor;
    }),true,'Explicit color remains separate from the automatic grey fill');
    await booking.hover();
    assert.notEqual(await booking.evaluate(el=>getComputedStyle(el).boxShadow),'none','Mouse hover must highlight the booking');
    assert.equal(await booking.evaluate(el=>getComputedStyle(el).backgroundColor),originalBackground,'Custom booking fill remains intact');
    assert.equal(await booking.evaluate(el=>getComputedStyle(el).transform),'none','Hover must not translate or scale the booking');
    const afterHover=await booking.boundingBox();
    assert.deepEqual(
      {width:afterHover.width,height:afterHover.height},
      {width:beforeHover.width,height:beforeHover.height},
      'Hover must not resize the booking'
    );
    await page.mouse.move(0,0);
    assert.equal(await booking.evaluate(el=>getComputedStyle(el).boxShadow),'none','Hover disappears when pointer leaves');
    await (width<=760?page.locator('.calendar-month-agenda-date').first():day.locator('.calendar-overview-date')).focus();
    await page.keyboard.press('Tab');
    assert.equal(await booking.evaluate(el=>el.matches(':focus-visible')),true);
    assert.equal(await booking.evaluate(el=>getComputedStyle(el).outlineWidth),'2px');
    await page.keyboard.press('Tab');
    assert.equal(await booking.evaluate(el=>getComputedStyle(el).boxShadow),'none','Highlight clears when focus moves');
    assert.ok(await page.locator('.is-today .calendar-overview-date').getAttribute('aria-current')==='date');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Month must fit mobile viewport');
    if(process.env.MINUTA_UI_SCREENSHOT)await page.screenshot({path:`${process.env.MINUTA_UI_SCREENSHOT}-month-${theme}-${width}.png`});
  }
]);
let failed=0;
try{
  browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
  for(const[name,run]of cases.filter(([name])=>!process.env.MINUTA_TEST_FILTER||name.includes(process.env.MINUTA_TEST_FILTER))){let f;try{
    f=await fixture();await run(f.page);assert.deepEqual(f.errors,[]);assert.deepEqual(f.traffic,[]);console.log(`PASS ${name}`);
  }catch(error){failed++;console.error(`FAIL ${name}\n${error.stack}`);if(f?.errors.length)console.error('Browser errors:',f.errors);}
  finally{await f?.context.close();}}
}finally{await browser?.close();}
const total=cases.filter(([name])=>!process.env.MINUTA_TEST_FILTER||name.includes(process.env.MINUTA_TEST_FILTER)).length;
console.log(`${total-failed}/${total} native historical context cases passed; mocked create/color, no server booking`);
if(failed)process.exitCode=1;
