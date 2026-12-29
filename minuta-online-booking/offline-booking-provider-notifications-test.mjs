import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const provider = readFileSync(join(root, 'provider.js'), 'utf8');
assert.match(provider, /clientTelegramResult = await deliverTelegramClientNotification\(createdBooking\.id, 'confirmation'\)/, 'Обычная запись, созданная мастером, не отправляет подтверждение подключённому Telegram-клиенту');
assert.match(provider, /clientTelegramResult\?\.detail/);
assert.doesNotMatch(provider, /клиент получил подтверждение в Telegram/i);
const notifyStart = provider.indexOf('async function deliverTelegramClientNotification(');
const notifyEnd = provider.indexOf('async function notifyTelegramClient(', notifyStart);
assert.ok(notifyStart > 0 && notifyEnd > notifyStart);
for (const reason of ['queued', 'sending', 'sent', 'legacy_delivered', 'already_sent', 'delivered', 'not_connected', 'event_disabled', 'network_error', 'session_unavailable']) {
  let calls = 0;
  const sandbox = vm.createContext({
    db:{ auth:{ getSession:async () => ({ data:{ session:reason === 'session_unavailable' ? null : { access_token:'synthetic' } } }) } },
    telegramClientEndpoint:'https://example.invalid', window:{ MINUTA_CONFIG:{} },
    fetch:async () => {
      calls++;
      if (reason === 'network_error') throw new Error('test response lost');
      return { ok:true, json:async () => ({ reason, delivered:['delivered','legacy_delivered'].includes(reason) }) };
    }
  });
  vm.runInContext(provider.slice(notifyStart, notifyEnd), sandbox);
  const state = await sandbox.deliverTelegramClientNotification('synthetic', 'confirmation');
  assert.equal(calls, reason === 'session_unavailable' ? 0 : 1);
  assert.equal(state.retryable, reason === 'session_unavailable', reason);
  assert.equal(state.delivered, reason === 'delivered', reason);
  if (reason === 'network_error') assert.equal(state.needsReview, true);
  if (reason === 'sent') assert.match(state.detail, /Подтверждения доставки нет/);
  if (reason === 'queued') assert.match(state.detail, /серверной очереди/);
}
const start = provider.indexOf('function offlineBookingConflictText');
const end = provider.indexOf('function renderOfflineBookingQueue', start);
assert.ok(start >= 0 && end > start, 'Не удалось извлечь обработчики уведомлений офлайн-записи');

const journal = [];
const toasts = [];
const systemNotifications = [];
const listeners = new Map();
const toastDurations = [];
const context = {
  window:{ Notification:{ permission:'granted' }, addEventListener:(name, handler) => listeners.set(name, handler) },
  Notification:{ permission:'granted' },
  document:{ hidden:false },
  recordConnectionEvent:(kind, text) => journal.push({ kind, text }),
  notifyForDuration:(text, duration) => { toasts.push(text); toastDurations.push(duration); },
  showProviderSystemNotification:notice => systemNotifications.push(notice),
};
vm.createContext(context);
vm.runInContext(`${provider.slice(start, end)}\nthis.api = { stageOfflineBookingProviderNotice, deliverOfflineBookingProviderNotice };`, context);

const successItem = { id:'offline-1', clientName:'Анна', date:'2026-09-03', time:'10:30', reason:'' };
assert.equal(typeof listeners.get('minuta:provider-session-reset'), 'function');
const success = context.api.stageOfflineBookingProviderNotice(successItem, 'created', { clientNotified:true });
assert.equal(success.title, 'Отложенная запись создана');
assert.match(success.body, /Анна.*Доставка подтверждена каналом/);
assert.equal(context.api.deliverOfflineBookingProviderNotice(success), true);
assert.equal(journal.at(-1).kind, 'online');
assert.equal(systemNotifications.at(-1).view, 'bookings');
assert.equal(toastDurations.at(-1), 6000);

const conflictItem = { id:'offline-2', clientName:'Борис', date:'2026-09-03', time:'11:00', reason:'slot_unavailable' };
const conflict = context.api.stageOfflineBookingProviderNotice(conflictItem, 'conflict');
assert.equal(conflict.title, 'Отложенная запись не создана');
assert.match(conflict.body, /Выбранное время уже занято/);
assert.equal(context.api.stageOfflineBookingProviderNotice(conflictItem, 'conflict'), null, 'Повторная синхронизация не должна дублировать уведомление');
context.api.deliverOfflineBookingProviderNotice(conflict);
assert.equal(journal.at(-1).kind, 'warning');
assert.match(toasts.at(-1), /не создана.*время уже занято/);

context.Notification.permission = 'denied';
context.window.Notification.permission = 'denied';
const beforeDenied = systemNotifications.length;
const denied = context.api.stageOfflineBookingProviderNotice({ id:'offline-3', clientName:'Вера', date:'2026-09-03', time:'12:00', reason:'service_unavailable' }, 'conflict');
context.api.deliverOfflineBookingProviderNotice(denied);
assert.equal(systemNotifications.length, beforeDenied, 'Системное уведомление нельзя показывать без разрешения браузера');
assert.match(journal.at(-1).text, /Услуга больше недоступна/, 'Результат всё равно должен оставаться в журнале связи');


// I01 owns the durable write intent. Only explicitly unsent notifications can retry.
{
 const slice=(a,b)=>{const i=provider.indexOf(a),j=provider.indexOf(b,i+1);assert(i>=0&&j>i,a);return provider.slice(i,j)};
 const code=[
  slice('function sessionIsCurrent(','\n'),slice('function offlineBookingQueueKey(','\n'),
  slice('async function saveOfflineBookingQueue(','function openAnotherOfflineBooking('),
  slice('function stageOfflineBookingProviderNotice(','function deliverOfflineBookingProviderNotice('),
  slice('function renderOfflineBookingQueue(','async function queueOfflineBooking('),
  slice('function queuedBookingMatch(','const bookingFormLauncherSelector'),
  slice('async function deliverTelegramClientNotification(','async function notifyTelegramClient(')
 ].join('\n');
 async function probe(mode,flex=false){
  const row={id:'one',userId:'owner',time:'10:00',date:'2029-01-03',serviceId:'svc',createdAt:Date.now(),status:'pending',attempts:0};
  if(flex)row.latestTime='11:00';
  const existing={id:'book',request_id:'one',status:'confirmed',booking_time:'10:00'};
  const other={...row,id:'other',status:'server_check_pending',step:'цвет'};
  const boot={
   syncing:{status:'syncing'},legacy:{status:'notification_pending',serverBookingId:'book'},previous:{attempts:1},
   conflict:{status:'conflict',reason:'unexpected_error',attempts:1},oldGuard:{notificationDispatchStarted:'book',status:'notification_pending',step:'unsent',serverBookingId:'book'},
   wrong:{step:'unsent',status:'notification_pending',serverBookingId:'different',notificationNextAttemptAt:1},
   missing:{step:'unsent',status:'notification_pending',serverBookingId:'book',notificationNextAttemptAt:1}
  }[mode];
  if(boot)Object.assign(row,boot,{createdAt:1});
  let disk=[row,other],calls=0,created=0,colors=0,confirmed=0,phase=0,role='owner',checkpoint=false,observed=false;
  const nodes={},noop=()=>{},retry=['no-token','auth-failed','write','read','mismatch','route','reset-on-retry'].includes(mode);
  const commit=(k,a,b)=>{
    const next=structuredClone(b),item=next.find(i=>i.id==='one');
    if(JSON.stringify(a)!==JSON.stringify(disk))return false;
    if(!phase&&mode==='cleanup'&&!item)return false;
    if(!phase&&item?.notificationDispatchStarted){
      if(mode==='write')return false;
      if(mode==='drop')return true;
      if(mode==='role')role='other';
      if(mode==='writes')ctx.writesAllowed=false;
      if(mode==='epoch-before')ctx.sessionGeneration++;
      checkpoint=true;
    }
    disk=next;return true;
  };
  const ctx=vm.createContext({
    structuredClone,navigator:{onLine:true},currentUser:{id:'owner'},sessionGeneration:1,providerSessionTrust:'verified',writesAllowed:true,bookingCreationReady:true,
    offlineBookingBase:[],offlineBookingQueue:[],offlineBookingCompletion:null,offlineBookingFlushPromise:null,
    offlineBookingLocalSaves:new Map(),offlineBookingSavePromise:Promise.resolve(),OFFLINE_BOOKING_MAX_AGE:86400000,
    ownServices:[{id:'svc',active:true}],allBookings:boot&&mode!=='missing'?[existing]:[],
    organizationController:{getActiveOrganization:()=>({current_role:role})},
    reliability:{changeQueue:async(...a)=>commit(...a),put:async(k,v)=>{disk=structuredClone(v)},get:async()=>{
      if(!phase&&checkpoint&&!observed){
        observed=true;
        if(mode==='read')throw Error('unavailable');
        if(mode==='mismatch')return {data:[other]};
        if(mode==='epoch-read')ctx.sessionGeneration++;
      }
      return {data:structuredClone(disk)};
    }},
    $:s=>nodes[s]??={classList:{toggle:noop},replaceChildren(){this.innerHTML=''}},
    serviceName:String,timeFromMinutes:()=>'',minutesFromTime:()=>0,parseLocalIsoDate:()=>null,bookingDateLabel:String,escapeHtml:String,
    connectionGuidanceTracker:{active:true,snapshot:noop,confirm:()=>confirmed++},businessTodayIso:()=> '2028-01-01',
    notify:noop,renderBookingData:noop,deliverOfflineBookingProviderNotice:noop,
    applyPerMinuteBookingTerms:async()=>({ok:true}),saveBookingColor:async()=>{colors++;return true},
    loadBookings:async()=>{ctx.allBookings=[existing];return {ok:true}},
    db:{rpc:async(name,p)=>{created++;assert.equal(name,flex?'book_flexible_appointment_v180':'book_appointment');assert.equal(p.p_request_id,'one');return {data:{result_code:'ok',booking_id:'book'}}},
      auth:{getSession:async()=>{
       if(!phase&&mode==='auth-failed')throw Error('auth');
       if(!phase&&mode==='auth-role')role='other';
       return {data:{session:!phase&&['no-token','reset-on-retry'].includes(mode)?null:{access_token:'fake'}}};
      }}},
    telegramClientEndpoint:'mock:',window:{MINUTA_CONFIG:{}},
    fetch:async(url,init)=>{
     calls++;
     const entry=disk.find(i=>i.id==='one');
     if(url==='mock:/event'&&JSON.parse(init.body).booking_id==='book'&&entry?.serverBookingId==='book'&&entry.step==='подтверждение'&&entry.notificationDispatchStarted==='book')observed='verified';
     if(mode==='epoch-after'||mode==='reset-on-retry')ctx.sessionGeneration++;
     if(['lost','epoch-after','reset-on-retry'].includes(mode))throw Error('ACK lost');
     return {ok:mode!=='http',status:503,json:async()=>mode==='unknown'?{}:mode==='legacyAck'?{delivered:true}:!phase&&mode==='route'?{reason:'notification_route_unavailable'}:{reason:'queued'}};
    }
  });
  if(mode==='fallback')delete ctx.reliability.changeQueue;
  vm.runInContext(code,ctx);
  await ctx.flushOfflineBookings();
  const first=disk.find(i=>i.id==='one'),before=calls;
  if(retry){
    assert.equal(first.step,'unsent',mode);assert.equal(first.status,'notification_pending');
    assert.equal(first.notificationDispatchStarted,undefined);assert.equal(first.serverBookingId,'book');assert.equal(first.attempts,1);
    assert.equal(before,Number(mode==='route'));assert.equal(confirmed,1);assert.equal(first.notificationAttempts,1);
    ctx.dismissOfflineBookingCompletion();
  }
  phase=1;ctx.sessionGeneration++;role='owner';ctx.writesAllowed=true;
  await ctx.flushOfflineBookings();assert.equal(calls,before,mode);
  if(mode==='reset-on-retry')disk.find(i=>i.id==='one').notificationNextAttemptAt=0;
  await ctx.flushOfflineBookings({retryConflicts:mode!=='reset-on-retry'});
  await ctx.flushOfflineBookings({retryConflicts:true});
  const held=disk.find(i=>i.id==='one');
  assert.equal(calls,before+Number(retry),mode);
  assert.equal(created,Number(!boot),mode);assert.equal(colors,created,mode);
  assert.equal(disk.filter(i=>i.id==='other').length,1);
  if(calls)assert.equal(observed,'verified',mode);
  if(boot){assert(held);assert.equal(calls,0);assert.equal(held.attempts,row.attempts);assert.equal(held.id,row.id)}
  else if(['success','fallback','legacyAck'].includes(mode)||retry&&mode!=='reset-on-retry'){
   assert(!held,mode);assert.equal(confirmed,1);assert(calls>0);
   if(mode==='legacyAck')assert.match(ctx.offlineBookingCompletion.notification,/Подтверждения доставки нет/);
  } else {
   assert(held,mode);assert.equal(held.status,'server_check_pending');assert.equal(held.step,'подтверждение');
   assert.equal(held.attempts,1);assert.equal(held.serverBookingId,'book');
   assert.equal(calls,Number(['lost','epoch-after','unknown','http','cleanup','reset-on-retry'].includes(mode)),mode);
   assert.equal(confirmed,Number(mode==='reset-on-retry'));
   assert.match(nodes['#offlineBookingQueueList'].innerHTML,/Проверьте журнал/);
  }
 }
 const modes=['success','fallback','legacyAck','lost','unknown','http','epoch-after','cleanup','epoch-before','epoch-read','role','writes','auth-role','no-token','auth-failed','write','drop','read','mismatch','route','reset-on-retry','syncing','legacy','previous','conflict','oldGuard','wrong','missing'];
 for(const flex of [false,true])for(const mode of modes)await probe(mode,flex);
 console.log('I01/N01 VM cases:',2*modes.length);
}

// A successfully read empty mark set wins independently of templates and storage.
{
const ev={preventDefault(){}};
const p=provider;
const slice=(a,b)=>{const lo=p.indexOf(a),hi=p.indexOf(b,lo+1);assert(lo>0&&hi>lo);return p.slice(lo,hi)};
const code=[
 slice('function sessionIsCurrent(','\n'),
 slice('function notificationStorageKey(','function composeNotificationMessage('),
 slice('function notificationMarks()','async function setNotificationMark('),
 slice('function renderNotificationTemplates()','function renderNotifications()'),
 slice('async function saveNotificationTemplates(','function showFormError('),
 slice('  if (!templatesResult.error) serverNotificationTemplates =','  notificationOutboxRemoteAvailable = !outboxResult.error;'),
 slice('  notificationSettingsRemoteAvailable = !policyResult.error','\n')
].join('\n');
function box({reject=false,templatesFail=false,denyWrite=false,localMarks={},previous}={}) {
 let store=new Map([['massage-notifications-owner-marks',JSON.stringify(localMarks)],['massage-notifications-owner-templates',JSON.stringify(previous||{})]]);
 let closed=false;
 const controls={'#templateConfirmation':{value:'B'},'#templateReminder':{value:'r'},'#templateCancellation':{value:'c'},'#notificationTemplatesForm':{dataset:{}},'#notificationTemplatesDialog':{close(){closed=true}}};
 const sb=vm.createContext({
   currentUser:{id:'owner'},sessionGeneration:1,policyResult:{error:null},templatesResult:{error:templatesFail?{}:null,data:{confirmation:'A',reminder:'r',cancellation:'c'}},marksResult:{error:null,data:[]},
   defaultNotificationTemplates:{},serverNotificationTemplates:{},serverNotificationMarks:{},notificationSettingsRemoteAvailable:true,notificationAddress:'fallback',
   organizationController:{getActiveOrganization:()=>({id:'A',locations:[{id:'one',address:'L1'},{id:'two',address:'L2'}]})},
   requireWrites:()=>true,notify:()=>{},renderNotifications:()=>{},$:id=>controls[id],
   localStorage:{getItem:key=>store.get(key),setItem:(key,v)=>{if(denyWrite)throw Error('quota');store.set(key,v)}},
   db:{from:()=>({upsert:async()=>({error:reject?{}:null})})}
 });
 vm.runInContext(code,sb);
 return {sb,controls,closed:()=>closed,stored:()=>JSON.parse(store.get('massage-notifications-owner-templates'))};
}

 for(const denyWrite of [false,true]){
   const h=box({templatesFail:true,denyWrite,localMarks:{synthetic:'sent'}})
   assert.equal(h.sb.notificationMarks().synthetic,undefined)
   h.sb.currentUser.id='other';h.sb.sessionGeneration++;assert.equal(h.sb.notificationMarks().synthetic,undefined)
 }
 const edit=box({reject:true});await edit.sb.saveNotificationTemplates(ev)
 assert.equal(edit.sb.notificationTemplates().confirmation,'B')
 const snapshot=edit.stored()
 for(const removal of [true,false]){
   let h=box({previous:snapshot,denyWrite:true}),messages=[],removed=false
   h.sb.notify=t=>messages.push(t)
   h.sb.localStorage.removeItem=k=>{assert.equal(k,'massage-notifications-owner-templates');if(!removal)throw Error('denied');removed=true;h.sb.localStorage.getItem=()=>null}
   h.controls['#templateConfirmation'].value='A'
   await h.sb.saveNotificationTemplates(ev)
   assert.equal(removed,removal);assert.equal(h.sb.notificationTemplates().confirmation,'A')
   assert.match(messages.at(-1),/сервере.*копия не обновлена/)
   h.sb.serverNotificationTemplates={confirmation:'A',reminder:'r',cancellation:'c'}
   assert.equal(h.sb.notificationTemplates().confirmation,'A')
 }
 for(const reject of [true,false]){
   let h=box({reject}),calls=0,send=h.sb.db.from().upsert
   h.sb.db.from=()=>({upsert:(...args)=>{calls++;return send(...args)}})
   h.controls['#notificationTemplatesDialog'].open=true
   const pending=h.sb.saveNotificationTemplates(ev)
   h.controls['#templateConfirmation'].value='C'
   h.sb.renderNotificationTemplates()
   await pending
   assert.equal(calls,1);assert.equal(h.closed(),false)
   assert.equal(h.controls['#templateConfirmation'].value,'C')
   assert.equal(h.sb.notificationTemplates().confirmation,'B')
 }
 const h=box({reject:true});h.sb.serverNotificationTemplates.updated_at='rev1'
 await h.sb.saveNotificationTemplates(ev)
 const restored=box({previous:h.stored()});restored.sb.serverNotificationTemplates.updated_at='rev1'
 assert.equal(restored.sb.notificationTemplates().confirmation,'B')
 restored.sb.serverNotificationTemplates.updated_at='rev2'
 assert.equal(restored.sb.notificationTemplates().confirmation,'A')
 const old=box();let task=old.sb.saveNotificationTemplates(ev);old.sb.sessionGeneration++;await task
 assert.equal(old.closed(),false);assert.equal(old.sb.serverNotificationTemplates.confirmation,'A')

}

console.log('Offline booking provider notification tests passed.');
