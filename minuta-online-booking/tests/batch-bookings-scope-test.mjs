import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = readFileSync(new URL('../batch-bookings.js', import.meta.url), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  const nodes = new Map(), sent = [], saves = [], timers = new Map(), notices = [];
  const $ = key => {
    if (!nodes.has(key)) nodes.set(key, {
      value:'', dataset:{}, children:[], handlers:{},
      addEventListener(event, fn) { this.handlers[event] = fn; },
      reportValidity:() => true
    });
    return nodes.get(key);
  };
  const holder = $('#batchBookingRows');
  Object.defineProperty(holder, 'innerHTML', {set(markup) {
    holder.children = [...markup.matchAll(/data-batch-row data-request-id="([^"]+)"/g)].map((match, i) => ({
      dataset:{requestId:match[1]},
      querySelector:key => ({value:({'[data-batch-date]':'2030-05-0'+(i+1),'[data-batch-time]':'10:00'})[key] || ''})
    }));
  }});
  holder.querySelectorAll = () => holder.children;
  const window = {};
  runInNewContext(source, {window, crypto:webcrypto, setTimeout:fn => { timers.set(fn,fn); return fn; }, clearTimeout:fn => timers.delete(fn)});
  const state = {actor:'actor', generation:1, refresh:() => true, reply:() => ({error:{message:'slot_unavailable'}})};
  const db = {rpc:async (name,args) => {
    if (name === 'create_minuta_batch_bookings') { sent.push(args); return state.reply(args); }
    if (name === 'set_minuta_batch_bookings_enabled') { saves.push(args); return state.save?.() || {data:true}; }
    assert.equal(name,'get_minuta_batch_booking_workspace');
    if (state.load) return state.load();
    return {data:{enabled:true,current_role:'owner',locations:[{id:'l'}],services:[{id:'s'}],recent_batches:[]}};
  }};
  const controller = window.MinutaBatchBookings.createController({
    $, db, notify:t => notices.push(t), requireWrites:() => true, escapeHtml:x => x,
    getCurrentUser:() => ({id:state.actor}), getSessionGeneration:() => state.generation,
    sessionIsCurrent:(user,gen) => gen === state.generation && user === state.actor,
    normalizePhone:phone => String(phone).replace(/^8 \(000\) 000-00-01$/, '70000000001'),
    phoneMoveLocked:phone => state.moves?.has(phone),
    onCreated:data => state.refresh(data)
  });
  controller.bind();
  const org = (id,current_role='owner') => controller.setOrganization({id,current_role});
  const client = (phone,name='Тест',displayPhone,clientAccountId) => controller.setClient({name,phone,displayPhone,clientAccountId});
  const submit = () => $('#batchBookingForm').handlers.submit({preventDefault() {}});
  const edit = () => $('#batchBookingsMaxItems').handlers.change();
  const tick = async () => { for (const fn of [...timers.keys()]) { timers.delete(fn); await fn(); } };
  org('one');
  client('A');
  const reserved = (phone,user = state.actor) => controller.hasPendingForPhone(phone,user,state.generation);
  return {state, $, client, org, reserved, disconnect:() => controller.setOrganization(null), submit, edit, tick, sent, saves, notices};
}

function receipt(args) {
  return {data:{batch_id:'batch',created_count:2,created:args.p_items.map((row,i) => ({
    date:row.date,time:row.time,position:i+1,booking_id:'visit'+i
  }))}};
}

test('client and tenant transitions retire the pending button and all private draft fields', async () => {
  const f = fixture();
  await flush();
  const note = f.$('#batchBookingComment'), button = f.$('#createBatchBookings');
  note.value = 'Для А';
  f.client('A');
  assert.equal(note.value,'Для А');
  let release;
  f.state.reply = args => new Promise(resolve => { release = () => resolve(receipt(args)); });
  const pending = f.submit();
  await f.submit();
  assert.equal(f.sent.length,1);
  f.client('B');
  assert.equal(note.value,'');
  assert.equal(button.textContent,'Создать весь пакет');
  assert.equal(button.disabled,false);
  f.state.reply = receipt;
  await f.submit();
  release();
  await pending;
  assert.equal(f.sent[1].p_comment,'');
  assert.equal(f.sent[1].p_client_phone,'B');
  assert.notEqual(f.sent[1].p_request_id,f.sent[0].p_request_id);
  assert.equal(f.notices.length,1);
  note.value = 'Старый кабинет';
  f.org('two');
  await flush();
  await f.submit();
  assert.equal(note.value,'');
  assert.equal(f.sent.length,2);
  assert.equal(f.$('#batchBookingComposer').hidden,true);
});

test('autosave belongs to the original organization and session, including late failures', async () => {
  const f = fixture();
  await flush();
  f.edit();
  f.org('two');
  await flush();
  await f.tick();
  assert.equal(f.saves.length,0);
  let release;
  f.state.save = () => new Promise(resolve => {release = resolve;});
  f.edit();
  const pending = f.tick();
  f.org('one');
  await flush();
  release({error:{message:'late'}});
  await pending;
  assert.equal(f.saves.length,1);
  assert.equal(f.saves[0].p_organization,'two');
  assert.equal(f.$('#batchBookingSaveStatus').textContent,'Изменения сохраняются автоматически');
  f.edit();
  f.state.generation++;
  await f.tick();
  assert.equal(f.saves.length,1);
});

test('a confirmed batch cannot be resubmitted while the journal is refreshing', async () => {
  const f = fixture();
  await flush();
  let release;
  f.state.reply = receipt;
  f.state.refresh = () => new Promise(resolve => { release = resolve; });
  const pending = f.submit();
  await flush();
  assert.equal(f.$('#createBatchBookings').disabled,true);
  await f.submit();
  assert.equal(f.sent.length,1);
  release(false);
  await pending;
  assert.equal(f.$('#createBatchBookings').disabled,false);
  assert.match(f.$('#batchBookingError').textContent,/Пакет создан/);
});

test('unknown outcome never reports rollback, retry preserves request and item identities', async () => {
  const f = fixture();
  await flush();
  f.$('#batchBookingComment').value = 'Повтор';
  for (const fail of [
    () => {throw Error('connection lost');}, () => ({error:{message:'Failed to fetch'}}),
    () => {throw Error('slot_unavailable');},
    () => ({error:{message:'slot_unavailable',code:'',status:0}}),
    () => ({data:{created_count:2,created:[]}}), args => {
      const r = receipt(args);
      r.data.created[0].date = '2031-01-01';
      return r;
    }, args => {
      const r = receipt(args);
      r.data.created[1].booking_id = 'visit0';
      return r;
    }
  ]) {
    f.state.reply = fail;
    await f.submit();
    assert.equal(f.$('#batchBookingComment').value,'Повтор');
    assert.equal(f.$('#createBatchBookings').disabled,false);
    assert.match(f.$('#batchBookingError').textContent,/подтвердить/);
    assert.equal(f.notices.length,0);
  }
  f.state.reply = receipt;
  f.state.refresh = () => {throw Error('list offline');};
  await f.submit();
  assert.ok(f.sent.every(x => JSON.stringify(x) === JSON.stringify(f.sent[0])));
  assert.equal(f.notices.length,1);
  assert.equal(f.$('#batchBookingComment').value,'');
  assert.match(f.$('#batchBookingError').textContent,/Пакет создан/);
});

function typeComment(f, text) {
  f.$('#batchBookingComment').value = text;
  f.$('#batchBookingForm').handlers.input();
}

test('lost response after edit and undo still shows the warning and replays every original ID', async () => {
  const f = fixture();
  await flush();
  let release;
  f.state.reply = () => new Promise(resolve => { release = resolve; });
  typeComment(f,'До');
  const sending = f.submit();
  typeComment(f,'До+');
  typeComment(f,'До');
  release({error:{message:'Failed to fetch'}});
  await sending;
  assert.equal(f.$('#batchBookingError').hidden,false);
  assert.match(f.$('#batchBookingError').textContent,/подтвердить/);
  f.state.reply = receipt;
  await f.submit();
  assert.deepEqual(f.sent[1],f.sent[0]);
  assert.equal(f.notices.length,1);
  await f.submit();
  assert.notEqual(f.sent[2].p_request_id,f.sent[0].p_request_id);
});

test('refreshing the same contact never substitutes a new name or number formatting on replay', async () => {
  const f = fixture();
  await flush();
  f.state.reply = () => ({data:null});
  await f.submit();
  f.client('A','Новое имя','Новый формат');
  f.state.reply = receipt;
  await f.submit();
  assert.deepEqual(f.sent[1],f.sent[0]);
  await f.submit();
  assert.equal(f.sent[2].p_client_name,'Новое имя');
});

test('changed draft is never submitted over an unresolved intent, even after another load', async () => {
  const f = fixture();
  await flush();
  let release;
  f.state.reply = () => new Promise(resolve => {release = resolve;});
  typeComment(f,'До');
  const sending = f.submit();
  typeComment(f,'После');
  release({data:{created:[]}});
  await sending;
  f.org('one');
  await flush();
  f.state.reply = receipt;
  await f.submit();
  assert.equal(f.sent.length,1);
  assert.equal(f.$('#batchBookingComment').value,'После');
  assert.equal(f.$('#batchBookingError').hidden,false);
  typeComment(f,'До');
  f.$('#batchBookingService').value = 'another';
  await f.submit();
  assert.equal(f.sent.length,1);
  f.$('#batchBookingService').value = f.sent[0].p_service;
  await f.submit();
  assert.deepEqual(f.sent[1],f.sent[0]);
});

test('unknown outcomes remain private on navigation and are discarded on a new session', async () => {
  const f = fixture();
  await flush();
  f.state.reply = () => ({error:{message:'Failed to fetch'}});
  typeComment(f,'Приватный');
  await f.submit();
  f.client('B');
  assert.equal(f.$('#batchBookingComment').value,'');
  assert.equal(f.$('#batchBookingError').hidden,true);
  f.org('two');
  f.client('A');
  await flush();
  assert.equal(f.$('#batchBookingComment').value,'');
  assert.equal(f.$('#batchBookingError').hidden,true);
  f.org('one');
  f.client('A');
  await flush();
  assert.equal(f.$('#batchBookingError').hidden,false);
  await f.submit();
  assert.deepEqual(f.sent[1],f.sent[0]);
  f.state.generation++;
  f.org('one');
  f.client('A');
  await flush();
  assert.equal(f.$('#batchBookingComment').value,'');
  assert.equal(f.$('#batchBookingError').hidden,true);
  await f.submit();
  assert.notEqual(f.sent[2].p_request_id,f.sent[0].p_request_id);
});

test('a same-organization load cannot substitute its limit before the debounce fires', async () => {
  const f = fixture();
  await flush();
  f.$('#batchBookingsMaxItems').value = '7';
  f.edit();
  f.org('one');
  await flush();
  await f.tick();
  assert.deepEqual(f.saves.map(x => x.p_max_items),[7]);
  f.$('#batchBookingsMaxItems').value = '8';
  f.edit();
  f.client('B');
  await f.tick();
  assert.deepEqual(f.saves.map(x => x.p_max_items),[7,8]);
});

test('late load spanning the timer cannot replace the saved value or cross tenants', async () => {
  const f = fixture();
  await flush();
  let release;
  f.state.load = () => new Promise(resolve => {release = () => resolve({data:{current_role:'owner',enabled:true,max_items:12}});});
  f.$('#batchBookingsMaxItems').value = '7';
  f.edit();
  f.org('one');
  await f.tick();
  assert.equal(f.saves.length,0);
  f.state.load = null;
  release();
  await flush();
  await f.tick();
  assert.deepEqual(f.saves.map(x => x.p_max_items),[7]);
  f.$('#batchBookingsMaxItems').value = '8';
  f.edit();
  f.org('one');
  f.org('two');
  await flush();
  await f.tick();
  assert.equal(f.saves.length,1);
});

test('definitive rejection unlocks a corrected draft, success does not discard later edits', async () => {
  const f = fixture();
  await flush();
  await f.submit();
  typeComment(f,'Исправление');
  let release;
  f.state.reply = args => new Promise(resolve => { release = () => resolve(receipt(args)); });
  const sent = f.submit();
  typeComment(f,'Следующий');
  release();
  await sent;
  assert.equal(f.notices.length,1);
  assert.equal(f.$('#batchBookingComment').value,'Следующий');
  assert.notEqual(f.sent[1].p_request_id,f.sent[0].p_request_id);
  f.state.reply = receipt;
  await f.submit();
  assert.notEqual(f.sent[2].p_request_id,f.sent[1].p_request_id);
});

test('return during the post-create workspace load must not revive a successful request', async () => {
  const f = fixture();
  await flush();
  f.state.reply = receipt;
  let release;
  f.state.load = () => new Promise(resolve => {release = () => resolve({data:{current_role:'owner',enabled:true,max_items:12,locations:[{id:'l'}],services:[{id:'s'}]}});});
  typeComment(f,'Уже создан');
  const sending = f.submit();
  await flush();
  f.client('B');
  f.client('A');
  await f.submit();
  assert.equal(f.sent.length,1);
  release();
  await sending;
  assert.equal(f.$('#batchBookingComment').value,'');
  assert.equal(f.$('#createBatchBookings').disabled,false);
});

test('a late receipt cannot acknowledge another session or release its unresolved request', async () => {
  const f = fixture();
  await flush();
  let release;
  f.state.reply = args => new Promise(resolve => {release = () => resolve(receipt(args));});
  typeComment(f,'Сеанс 1');
  const sending = f.submit();
  f.state.generation++;
  f.org('one');
  f.client('A');
  await flush();
  typeComment(f,'Сеанс 2');
  f.state.reply = () => ({error:{message:'Failed to fetch'}});
  await f.submit();
  release();
  await sending;
  assert.equal(f.notices.length,0);
  assert.equal(f.$('#batchBookingComment').value,'Сеанс 2');
  assert.equal(f.$('#batchBookingError').hidden,false);
  f.state.reply = receipt;
  await f.submit();
  assert.deepEqual(f.sent[2],f.sent[1]);
});

test('a definitive validation failure allows correction but a mismatched receipt stays unresolved', async () => {
  const f = fixture();
  await flush();
  f.state.reply = () => ({error:{message:'invalid_batch_booking_item',code:'22023'}});
  await f.submit();
  typeComment(f,'Уточнение');
  f.state.reply = () => ({error:{message:'batch_booking_idempotency_mismatch'}});
  await f.submit();
  assert.equal(f.sent.length,2);
  typeComment(f,'Ещё одно исправление');
  await f.submit();
  assert.equal(f.sent.length,2);
  assert.match(f.$('#batchBookingError').textContent,/подтвердить/);
});

function outage(f, temporary = true) {
  f.$('#organizationOverviewSection').dataset.retryWorkspace = String(temporary);
  f.disconnect();
}

test('temporary workspace loss hides the form, restores the same intent only after both reads, never auto-replays', async () => {
  const f = fixture();
  await flush();
  f.state.reply = () => ({error:{message:'Failed to fetch'}});
  typeComment(f,'Личный');
  await f.submit();
  outage(f);
  outage(f);
  await f.submit();
  assert.equal(f.$('#batchBookingComposer').hidden,true);
  assert.equal(f.$('#batchBookingComment').value,'');
  assert.equal(f.$('#batchBookingError').hidden,true);
  let release;
  f.state.load = () => new Promise(resolve => {release = resolve;});
  f.org('one');
  f.client('A');
  assert.equal(f.$('#batchBookingComment').value,'');
  assert.equal(f.$('#batchBookingComposer').hidden,true);
  await f.submit();
  f.state.load = null;
  release({data:{organization_id:'one',current_role:'owner',enabled:true,locations:[{id:'l'}],services:[{id:'s'}]}});
  await flush();
  assert.equal(f.sent.length,1);
  assert.equal(f.$('#batchBookingComment').value,'Личный');
  assert.equal(f.$('#batchBookingError').hidden,false);
  f.state.reply = receipt;
  await f.submit();
  assert.deepEqual(f.sent[1],f.sent[0]);
});

for (const change of ['revoked','session','actor','role','org','client','account','workspaceRole','workspaceOrg','workspaceDenied']) {
  test('temporary workspace recovery never leaks to a changed scope: '+change, async () => {
    const f = fixture();
    await flush();
    f.state.reply = () => ({error:{message:'Failed to fetch'}});
    typeComment(f,'Личный');
    await f.submit();
    outage(f);
    if (change === 'revoked') outage(f,false);
    if (change === 'session') f.state.generation++;
    if (change === 'actor') f.state.actor = 'someone';
    if (change.startsWith('workspace')) f.state.load = () => change === 'workspaceDenied'
      ? {status:403,error:{code:'42501'}}
      : {data:{organization_id:change === 'workspaceOrg' ? 'two' : 'one',current_role:change === 'workspaceRole' ? 'admin' : 'owner',enabled:true}};
    f.org(change === 'org' ? 'two' : 'one',change === 'role' ? 'admin' : 'owner');
    f.client(change === 'client' ? 'B' : 'A','Тест',undefined,change === 'account' ? 'other' : undefined);
    await flush();
    assert.equal(f.sent.length,1);
    assert.equal(f.$('#batchBookingComment').value,'');
    assert.equal(f.$('#batchBookingError').hidden,true);
    if (change.startsWith('workspace')) assert.equal(f.$('#batchBookingComposer').hidden,true);
    if (['role','workspaceDenied','workspaceRole'].includes(change)) {
      f.state.load = null;
      f.org('one');
      f.client('A');
      await flush();
      assert.equal(f.$('#batchBookingComment').value,'');
      assert.equal(f.$('#batchBookingError').hidden,true);
    }
  });
}

test('a transport failure during temporary suspension is restored as unknown only in the original scope', async () => {
  const f = fixture();
  await flush();
  let release;
  f.state.reply = () => new Promise(resolve => {release = resolve;});
  typeComment(f,'До обрыва');
  const pending = f.submit();
  outage(f);
  release({error:{message:'Failed to fetch'}});
  await pending;
  assert.equal(f.$('#batchBookingError').hidden,true);
  f.org('one');
  await flush();
  f.client('A');
  assert.equal(f.$('#batchBookingError').hidden,false);
  assert.equal(f.sent.length,1);
  f.state.reply = receipt;
  await f.submit();
  assert.deepEqual(f.sent[1],f.sent[0]);
});

test('a busy or unresolved batch reserves its normalized phone for identity moves without exposing its draft', async () => {
  const f = fixture();
  await flush();
  const a = '70000000001', c = '70000000003';
  f.client(a, 'Первый','8 (000) 000-00-01');
  typeComment(f,'Только первому');
  let release;
  f.state.reply = () => new Promise(resolve => { release = resolve; });
  const pending = f.submit();
  assert.equal(f.reserved(a),true);
  assert.equal(f.reserved(c),false);
  assert.equal(f.reserved(a,'other'),false);
  f.client(c,'Второй');
  assert.equal(f.$('#batchBookingComment').value,'');
  assert.equal(f.reserved(a),true);
  release({error:{message:'Failed to fetch'}});
  await pending;
  assert.equal(f.reserved(a),true);
  f.org('two');
  await flush();
  assert.equal(f.reserved(a),true);
  f.org('one');
  await flush();
  f.client(a,'Первый после изменения имени');
  assert.equal(f.sent.length,1);
  f.state.reply = receipt;
  await f.submit();
  assert.deepEqual(f.sent[0],f.sent[1]);
  assert.equal(f.reserved(a),false);
});

test('an identity lock prevents fresh and repeated submits, including changed display formatting', async () => {
  const f = fixture();
  await flush();
  const a = '70000000001', b = '70000000002';
  f.state.moves = new Set([a,b]);
  for (const phone of [a,b]) {
    f.client(phone);
    await f.submit();
    assert.equal(f.sent.length,0);
    assert.equal(f.$('#batchBookingError').hidden,false);
  }
  f.state.moves.clear();
  f.client(a,'Первый','8 (000) 000-00-01');
  f.state.reply = () => ({error:{message:'Failed to fetch'}});
  typeComment(f,'Первый запрос');
  await f.submit();
  f.state.moves.add(a);
  f.client(a,'Новое имя',a);
  await f.submit();
  assert.equal(f.sent.length,1);
  assert.equal(f.reserved(a),true);
  f.state.moves.clear();
  f.state.reply = receipt;
  await f.submit();
  assert.deepEqual(f.sent[0],f.sent[1]);
  assert.equal(f.reserved(a),false);
});

test('a refusal releases the phone, an incomplete result holds it through a temporary outage', async () => {
  const f = fixture();
  await flush();
  await f.submit();
  assert.equal(f.reserved('A'),false);
  f.state.reply = () => ({data:{batch_id:'b',created:[]}});
  await f.submit();
  outage(f);
  assert.equal(f.reserved('A'),true);
  f.org('one');
  f.client('A');
  await flush();
  assert.equal(f.reserved('A'),true);
  f.state.generation++;
  f.org('one');
  await flush();
  assert.equal(f.reserved('A'),false);
});

test('refresh after an accepted batch retains the lock until completion without issuing a second write', async () => {
  const f = fixture();
  await flush();
  let finish;
  f.state.reply = receipt;
  f.state.refresh = () => new Promise(resolve => {finish = resolve;});
  const pending = f.submit();
  await flush();
  assert.equal(f.reserved('A'),true);
  finish(false);
  await pending;
  assert.equal(f.sent.length,1);
  assert.equal(f.reserved('A'),false);
  assert.match(f.$('#batchBookingError').textContent,/Пакет создан/);
});
