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
  const state = {generation:1, refresh:() => true, reply:() => ({error:{message:'slot_unavailable'}})};
  const db = {rpc:async (name,args) => {
    if (name === 'create_minuta_batch_bookings') { sent.push(args); return state.reply(args); }
    if (name === 'set_minuta_batch_bookings_enabled') { saves.push(args); return state.save?.() || {data:true}; }
    assert.equal(name,'get_minuta_batch_booking_workspace');
    return {data:{enabled:true,current_role:'owner',locations:[{id:'l'}],services:[{id:'s'}],recent_batches:[]}};
  }};
  const controller = window.MinutaBatchBookings.createController({
    $, db, notify:t => notices.push(t), requireWrites:() => true, escapeHtml:x => x,
    getCurrentUser:() => ({id:'actor'}), getSessionGeneration:() => state.generation,
    sessionIsCurrent:(user,gen) => gen === state.generation && user === 'actor',
    onCreated:data => state.refresh(data)
  });
  controller.bind();
  const org = id => controller.setOrganization({id,current_role:'owner'});
  const client = phone => controller.setClient({name:'Тест',phone});
  const submit = () => $('#batchBookingForm').handlers.submit({preventDefault() {}});
  const edit = () => $('#batchBookingsMaxItems').handlers.change();
  const tick = async () => { for (const fn of [...timers.keys()]) { timers.delete(fn); await fn(); } };
  org('one');
  client('A');
  return {state, $, client, org, submit, edit, tick, sent, saves, notices};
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