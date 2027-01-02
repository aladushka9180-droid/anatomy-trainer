import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

function fixture() {
  const nodes = new Map(), events = {}, effects = { creates:[], removes:0, notes:[] };
  const $ = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {
      addEventListener() {}, dataset:{}, value:'', files:[], textContent:'', focus() {},
      reset() { $('#productFeedbackMessage').value = ''; $('#productFeedbackScreenshot').files = []; },
      close() { this.open = false; }, showModal() { this.open = true; },
      getAttribute() { return selector.includes('provider.js') ? 'provider.js?v=1178' : 'styles.css?v=1229'; },
      classList:{ toggle() {} }, setAttribute() {}
    });
    return nodes.get(selector);
  };
  const document = {
    querySelector:$, querySelectorAll:() => [],
    addEventListener(name, f) { (events[name] ||= []).push(f); },
    createElement() { return { getContext:() => ({ fillRect() {}, drawImage() {} }), toBlob:f => f({ size:40 }) }; }
  };
  $('#productFeedbackForm').addEventListener = (name, f) => { events[name] = f; };
  const window = { addEventListener() {}, createImageBitmap:async () => ({ width:5, height:5 }) };
  const navigator = { onLine:true, platform:'fixture' };
  const context = { window, document, navigator, createImageBitmap:window.createImageBitmap, crypto:{ randomUUID:() => 'image' },
    URL, location:{ href:'https://fixture.invalid/provider.html', pathname:'/provider.html' },
    innerWidth:390, innerHeight:844, matchMedia:() => ({ matches:true }), setTimeout:f => f() };
  for (const name of ['provider-feedback', 'provider-feedback-inbox']) {
    const file = new URL('../' + name + '.js', import.meta.url);
    vm.runInNewContext(readFileSync(file, 'utf8'), context, { filename:name });
  }
  const state = { user:'A', org:'one', upload:async () => ({}), create:async () => ({ data:{ request_number:481 } }),
    read:async () => ({ data:{ items:[{ id:'a', request_number:480, kind:'problem', message:'Пример запроса', status:'new' }], can_manage:true } }) };
  const db = {
    storage:{ from:() => ({ upload:statefulUpload, remove:async () => { effects.removes++; } }) },
    async rpc(name, payload) {
      if (name === 'get_minuta_feedback_capability') return { data:true };
      if (name === 'get_minuta_feedback_inbox_v146') return state.read();
      if (name === 'set_minuta_feedback_status_v146') return state.update();
      assert.equal(name, 'create_minuta_feedback');
      effects.creates.push(payload);
      return state.create();
    }
  };
  function statefulUpload() { return state.upload(); }
  const deps = { db, $, getCurrentUser:() => ({ id:state.user }), getOrganization:() => ({ id:state.org }),
    notify:m => effects.notes.push(m), requireWrites:() => !state.readOnly };
  const form = window.MinutaProviderFeedback.createController(deps);
  const inbox = window.MinutaFeedbackInbox.createController(deps);
  form.bind(); inbox.bind();
  const click = selector => events.click.forEach(f => f({ target:{ closest:key => key === selector ? $(selector) : null } }));
  async function open() {
    await form.refreshAvailability(); click('[data-open-product-feedback]');
  }
  async function send() {
    await open();
    $('#productFeedbackMessage').value = 'Синтетическое обращение';
    $('#productFeedbackScreenshot').files = [{ size:20, type:'image/png' }];
    await events.submit({ preventDefault() {} });
  }
  return { state, events, effects, $, navigator, form, inbox, click, open, send };
}

test('transport error after upload never triggers another create or removes a possibly linked file', async () => {
  const t = fixture();
  t.state.create = async () => ({ status:0, error:{ message:'TypeError: Failed to fetch' } });
  await t.send();
  assert.equal(t.effects.creates.length, 1);
  assert.equal(t.effects.removes, 0);
  assert.equal(t.$('#productFeedbackSubmit').disabled, true);
});

test('unknown acknowledgement and attachment do not follow a different author', async () => {
  const t = fixture();
  t.state.create = async () => ({ data:null });
  await t.send(); t.form.reset(); t.state.user = 'B'; await t.open();
  assert.equal(t.$('#productFeedbackScreenshot').files.length, 0);
  assert.equal(t.$('#productFeedbackMessage').value, '');
  assert.equal(t.$('#productFeedbackSubmit').disabled, false);
});

test('changing organization during upload cannot retarget the request', async () => {
  const t = fixture();
  t.state.upload = async () => { t.state.org = 'two'; return {}; };
  await t.send();
  assert.equal(t.effects.creates.length, 0);
});

test('late acknowledgement cannot replace another session form', async () => {
  const t = fixture();
  t.state.create = async () => {
    t.form.reset(); t.state.user = 'B'; await t.open();
    return { data:{ request_number:481 } };
  };
  await t.send();
  assert.equal(t.$('#productFeedbackSuccess').hidden, true);
  assert.equal(t.effects.notes.length, 0);
});

test('diagnostics use the running UI version and only a device category', async () => {
  const t = fixture(); await t.send();
  assert.equal(t.effects.creates[0].p_client_version, '1178');
  assert.equal(t.effects.creates[0].p_device_summary, 'mobile');
});

test('read failure drops former cards and count and survives filtering', async () => {
  const t = fixture(); await t.inbox.load();
  t.state.read = async () => ({ error:{ code:'42501' } });
  await t.inbox.load();
  assert.equal(t.$('#feedbackInboxList').innerHTML, '');
  assert.equal(t.$('#feedbackInboxCount').textContent, '0');
  t.$('[data-feedback-inbox-filter]').dataset.feedbackInboxFilter = 'active';
  t.click('[data-feedback-inbox-filter]');
  assert.equal(t.$('#feedbackInboxError').hidden, false);
});

test('offline and incomplete results do not look like an empty inbox', async () => {
  const t = fixture();
  t.state.read = async () => ({ data:{} });
  await t.inbox.load();
  assert.equal(t.$('#feedbackInboxError').hidden, false);
  t.navigator.onLine = false; await t.inbox.load();
  assert.equal(t.$('#feedbackInboxError').hidden, false);
});

test('offline load invalidates an older response', async () => {
  const t = fixture(), pending = t.inbox.load();
  t.navigator.onLine = false; await t.inbox.load({ force:true }); await pending;
  assert.equal(t.$('#feedbackInboxList').innerHTML, '');
});

test('status success needs a matching server acknowledgement', async () => {
  const t = fixture(); await t.inbox.load();
  t.state.update = async () => ({ data:null });
  const select = { dataset:{ feedbackStatus:'a' }, value:'resolved' };
  t.events.change[0]({ target:{ closest:() => select } });
  await new Promise(r => setImmediate(r));
  assert.ok(!t.effects.notes.includes('Статус обращения обновлён'));
});


test('read-only sessions cannot change an inbox status', async () => {
  const t = fixture(); await t.inbox.load();
  t.state.readOnly = true;
  let updates = 0;
  t.state.update = async () => { updates++; return { data:null }; };
  const select = { dataset:{ feedbackStatus:'a' }, value:'resolved' };
  t.events.change[0]({ target:{ closest:() => select } });
  await new Promise(r => setImmediate(r));
  assert.equal(updates, 0);
  assert.equal(select.value, 'new');
});
