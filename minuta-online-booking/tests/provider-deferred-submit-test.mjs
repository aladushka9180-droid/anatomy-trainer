import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const src = fs.readFileSync(new URL('../provider.js', import.meta.url), 'utf8');
function actual(name) {
  const pos = src.search(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
  assert.ok(pos >= 0, name);
  const line = src.slice(pos, src.indexOf('\n', pos));
  return line.endsWith('}') ? line : src.slice(pos, src.indexOf('\n}', pos) + 2);
}
const code = ['bookingDeferredMode','offlineBookingSnapshotFresh','canQueueOfflineBooking','sessionIsCurrent',
  'normalizePhone','normalizePerMinuteDuration','offlineBookingQueueKey','saveOfflineBookingQueue',
  'heldConflict','queueOfflineBooking','loadOfflineBookingQueue','loadNewBookingSlots','updateNewBookingSubmitCaption','createNewBooking',
  'isNewBookingGridTime','requireBookingWrites','offlineBookingStatusText'].map(actual).join('\n');

async function scenario({ outage = false, slots = [], preferred = '14:30', edit = false } = {}) {
  const fields = Object.fromEntries(Object.entries({ newBookingService:'svc', newBookingDate:'2099-12-16',
    newBookingName:'Тест', newBookingPhone:'+79000000001', newBookingNote:'Замер' })
    .map(([key,value]) => ['#' + key,{ value }]));
  const form = fields['#newBookingForm'] = { dataset:{} };
  const button = fields['#newBookingSubmit'] = { disabled:false };
  fields['#bookingSheet'] = { hidden:false };
  fields['#newBookingTimes'] = { innerHTML:'' };
  const log = { puts:0, reads:0, errors:0, notices:0, clear:0, close:0, renders:0 };
  const persisted = new Map();
  let release, entered, id = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const writing = new Promise(resolve => { entered = resolve; });
  const previous = { userId:'local', id:'old', status:'conflict', time:'10:00' };
  const box = vm.createContext({
    $:key => fields[key], navigator:{ onLine:outage }, bookingReadConnectionUnavailable:outage,
    newBookingMode:'client', newBookingPreferredTime:preferred, newBookingTime:'',
    newBookingHistoricalMode:false, newBookingRepeatVisit:null, newBookingSlots:[], newBookingSlotsRequestId:0,
    newBookingHour:'', offlineBookingAccessReady:true, offlineBookingInputsReady:true,
    bookingsSnapshotSavedAt:new Date().toISOString(), PROVIDER_CACHE_MAX_AGE:7*86400000, OFFLINE_BOOKING_MAX_AGE:7*86400000,
    offlineBookingQueue:edit ? [previous] : [], offlineBookingSavePromise:Promise.resolve(),
    offlineBookingFlushPromise:null, offlineBookingLocalSaves:new WeakMap(), sessionGeneration:1, currentUser:{ id:'local' },
    providerSessionTrust:'verified', providerVerifiedSessionExpiresAt:Date.now()+3600000,
    bookingCreationReady:false, writesAllowed:false, ownServices:[{id:'svc',active:true,name:'Тест',duration_minutes:60}],
    BOOKING_COLOR_DEFAULT:'auto', BOOKING_COLOR_KEYS:['auto'], PER_MINUTE_BOOKING_MIN:1, PER_MINUTE_BOOKING_MAX:480,
    editingOfflineBookingId:edit ? 'old' : '', bookingEditorRevision:0, bookingMetadataRevision:0,
    activeClientOrganizationId:'org', providerFourController:null, bookingUsesDemoData:() => false, offlineCandidateSlots:() => slots,
    businessTodayIso:() => '2026-12-15', newBookingDurationMinutes:() => 60, escapeHtml:String,
    clearFormError(){}, refreshNewBookingCard(){}, renderNewBookingTimePicker(){},
    renderOfflineBookingQueue(){ log.renders++; }, readProviderBookingAttempt:() => null,
    createOfflineBookingId:() => 'new-' + (++id), minutesFromTime:() => 870, bookingPlacementIssue:() => '',
    updateNewBookingDurationControl(){}, recordConnectionEvent(){}, notify(){ log.notices++; },
    showFormError(){ log.errors++; }, closeBookingSheet(){ log.close++; }, clearNewBookingDraft(){ log.clear++; },
    reliability:{
      async put(key,data) {
        log.puts++;
        entered();
        if (await gate === 'fail') throw new Error('device full');
        persisted.set(key,structuredClone(data));
      },
      async get(key) {
        log.reads++;
        return { data:await gate === 'mismatch' ? [] : persisted.get(key) };
      }
    }
  });
  vm.runInContext(code,box);
  await box.loadNewBookingSlots();
  const submit = () => box.createNewBooking({ preventDefault(){}, currentTarget:form, submitter:button });
  return { box, fields, button, log, persisted, release, writing, submit };
}

for (const outage of [false,true]) {
  const mode = outage ? 'verified server outage' : 'offline';
  test(mode + ' preserves a selected time even outside the cached slots and never picks one silently', async () => {
    for (const slots of [[],['10:00']]) {
      const s = await scenario({ outage, slots });
      assert.equal(s.box.newBookingTime, '14:30');
      assert.equal(s.button.disabled, false);
      const empty = await scenario({ outage, slots, preferred:'' });
      assert.equal(empty.box.newBookingTime, '');
      assert.equal(empty.button.disabled, true);
    }
  });

  for (const edit of [false,true]) for (const outcome of ['ok','fail','mismatch']) {
    test([mode, edit ? 'edit' : 'new', outcome, 'double submit'].join(' '), async () => {
      const s = await scenario({ outage, edit });
      const first = s.submit();
      await s.writing;
      s.box.updateNewBookingSubmitCaption();
      const disabled = s.button.disabled;
      const second = s.submit();
      await new Promise(resolve => setImmediate(resolve));
      const premature = s.log.close + s.log.clear + s.log.notices + s.log.errors;
      s.release(outcome);
      await Promise.all([first,second]);
      assert.equal(premature, 0, 'feedback before storage verification');
      assert.equal(disabled, true, 'refresh re-enabled submit while saving');
      const success = Number(outcome === 'ok');
      const { puts, errors, close, clear, notices } = s.log;
      assert.deepEqual({ puts, errors, close, clear, notices }, { puts:1, errors:1-success, close:success, clear:success, notices:success });
      assert.equal(s.box.offlineBookingQueue.length, success || Number(edit));
      if (success) {
        const [record] = s.persisted.get('minuta-offline-bookings-v1:local');
        assert.equal(record.time, '14:30');
        assert.equal(record.durationMinutes, 60);
        assert.equal(record.id, edit ? 'old' : 'new-1');
        assert.equal(record.status,'pending');
      } else {
        assert.equal(s.button.disabled,false);
        if (edit) assert.equal(s.box.offlineBookingQueue[0].time,'10:00');
      }
    });
  }
}
for (const edit of [false,true]) for (const switchAccount of [false,true]) {
  test('pending save respects replacement form and session, edit=' + edit + ' switch=' + switchAccount, async () => {
    const s = await scenario({ edit });
    const first = s.submit();
    await s.writing;
    s.box.bookingEditorRevision++;
    s.fields['#newBookingForm'] = { dataset:{} };
    if (switchAccount) {
      s.box.currentUser = { id:'next' };
      s.box.sessionGeneration++;
      s.box.offlineBookingQueue = [{ userId:'next', id:'next-1' }];
    }
    s.release('ok');
    await first;
    assert.equal(s.box.offlineBookingQueue[0]?.userId,switchAccount ? 'next' : 'local');
    assert.equal(s.log.close + s.log.clear + s.log.notices + s.log.errors,0);
    if (switchAccount) assert.equal(s.log.renders,0);
  });
}

for (const outcome of ['ok','fail']) {
  test('reopened form waits for the original local write, '+outcome, async () => {
    const s = await scenario();
    const first = s.submit();
    await s.writing;
    s.box.bookingEditorRevision++;
    s.fields['#newBookingForm'] = { dataset:{} };
    const second = s.box.createNewBooking({ preventDefault(){}, currentTarget:s.fields['#newBookingForm'], submitter:s.button });
    await new Promise(resolve => setImmediate(resolve));
    const premature = s.log.close + s.log.clear + s.log.notices + s.log.errors;
    s.release(outcome);
    await Promise.all([first,second]);
    assert.equal(premature,0);
    assert.equal(s.log.puts,1);
    assert.equal(s.log.close,Number(outcome === 'ok'));
    assert.equal(s.log.errors,Number(outcome === 'fail'));
  });
}
for (const edit of [false,true]) for (const outcome of ['fail','mismatch','ok']) {
  test('two distinct drafts survive reload according to their own write results, first=' + outcome + ' edit=' + edit, async () => {
    const s = await scenario({ edit });
    const b = s.box, key = b.offlineBookingQueueKey();
    const firstItem = b.offlineBookingQueue[0];
    if (edit) firstItem.createdAt = Date.now();
    const put = b.reliability.put, get = b.reliability.get;
    const writes = [];
    b.reliability.put = async (k,items) => {
      writes.push(Array.from(items,item => item.time));
      if (writes.length === 1) return put(k,items);
      s.persisted.set(k,structuredClone(items));
    };
    b.reliability.get = async k => writes.length === 1 ? get(k) : {data:structuredClone(s.persisted.get(k))};
    const payload = {serviceId:'svc', date:'2099-12-16', clientPhone:'+79000000001', durationMinutes:60};
    const a = b.queueOfflineBooking({...payload,time:'14:30'});
    await s.writing;
    b.bookingEditorRevision++;
    b.editingOfflineBookingId = '';
    const second = b.queueOfflineBooking({...payload,time:'16:00'});
    s.release(outcome);
    const [firstResult,secondResult] = await Promise.all([a,second]);
    assert.equal(firstResult.ok,outcome === 'ok');
    assert.equal(secondResult.ok,true);
    const expected = [...(outcome === 'ok' ? ['14:30'] : edit ? ['10:00'] : []),'16:00'];
    const times = items => Array.from(items,item => item.time);
    const stored = await b.reliability.get(key);
    assert.deepEqual(times(b.offlineBookingQueue),expected);
    assert.deepEqual(times(stored.data),expected,'the next writer must not persist a rejected change');
    assert.deepEqual(writes,[['14:30'],expected]);
    b.offlineBookingQueue = [];
    await b.loadOfflineBookingQueue();
    assert.deepEqual(times(b.offlineBookingQueue),expected);
    if (edit && outcome !== 'ok') assert.equal(b.offlineBookingQueue[0].status,'conflict');
  });
}
test('three immediate drafts keep the first commit, omit a failed second and exclude future writes', async () => {
  const s = await scenario(), b = s.box, writes = [];
  const put = b.reliability.put;
  b.reliability.put = async (key,items) => {
    writes.push(Array.from(items,item => item.time));
    if (writes.length === 2) throw new Error('device full');
    return put(key,items);
  };
  const tasks = ['12:00','13:00','14:00'].map(time => b.queueOfflineBooking({
    serviceId:'svc', date:'2099-12-16', clientPhone:'+79000000001', durationMinutes:60, time
  }));
  await s.writing;
  s.release('ok');
  assert.deepEqual((await Promise.all(tasks)).map(x => x.ok),[true,false,true]);
  assert.deepEqual(writes,[['12:00'],['12:00','13:00'],['12:00','14:00']]);
  b.offlineBookingQueue = [];
  await b.loadOfflineBookingQueue();
  assert.deepEqual(Array.from(b.offlineBookingQueue,item => item.time),['12:00','14:00']);
});
test('account replacement cancels the queued second writer before it can persist anything', async () => {
  const s = await scenario(), b = s.box;
  const payload = {serviceId:'svc', date:'2099-12-16', clientPhone:'+79000000001', durationMinutes:60};
  const a = b.queueOfflineBooking({...payload,time:'14:30'});
  await s.writing;
  const next = b.queueOfflineBooking({...payload,time:'16:00'});
  b.currentUser = {id:'next'};
  b.sessionGeneration++;
  b.offlineBookingQueue = [{userId:'next',id:'next-1'}];
  s.release('fail');
  assert.deepEqual((await Promise.all([a,next])).map(x => x.ok),[false,false]);
  assert.equal(s.log.puts,1);
  assert.equal(s.persisted.size,0);
  assert.equal(b.offlineBookingQueue[0].id,'next-1');
});
test('restoring connectivity waits for the device before sending a draft', async () => {
  const s = await scenario();
  const first = s.submit();
  await s.writing;
  s.box.navigator.onLine = true;
  s.box.bookingCreationReady = true;
  s.box.renderBookingData = () => {};
  let attempted = 0;
  s.box.queuedBookingMatch = () => { attempted++; return null; };
  vm.runInContext(actual('flushOfflineBookings'),s.box);
  const synced = s.box.flushOfflineBookings().catch(error => error);
  await new Promise(resolve => setImmediate(resolve));
  s.release('fail');
  await first;
  const result = await synced;
  assert.equal(attempted,0);
  assert.equal(result,true);
  assert.equal(s.box.offlineBookingQueue.length,0);
});
for (const outcome of ['ok','fail','switch']) {
  test('local removal with delayed device confirmation, '+outcome, async () => {
    const s = await scenario({ edit:true });
    const pos = src.indexOf("$('#offlineBookingQueueList')?.addEventListener('click'");
    assert.ok(pos > 0);
    const handler = src.slice(pos,src.indexOf('\n});',pos)+4);
    let click;
    s.fields['#offlineBookingQueueList'] = { addEventListener(_name,callback){ click = callback; } };
    s.box.confirm = () => true;
    vm.runInContext(handler,s.box);
    const task = click({ target:{ closest:key => key === '[data-remove-offline-booking]' ? { dataset:{removeOfflineBooking:'old'} } : null } });
    await s.writing;
    if (outcome === 'switch') {
      s.box.currentUser = { id:'next' };
      s.box.sessionGeneration++;
      s.box.offlineBookingQueue = [{ userId:'next', id:'next-1' }];
    }
    s.release(outcome);
    await task;
    assert.equal(s.box.offlineBookingQueue[0]?.id,outcome === 'switch' ? 'next-1' : outcome === 'fail' ? 'old' : undefined);
    assert.equal(s.log.notices,Number(outcome !== 'switch'));
    assert.equal(s.log.renders,Number(outcome !== 'switch'));
  });
}
