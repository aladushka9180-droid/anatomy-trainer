import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load(file, globals = {}) {
  const window = { crypto:webcrypto };
  vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), { window, ...globals });
  return window;
}

async function checkFieldOwnership() {
  const listeners = {};
  const controls = [{ disabled:false }, { disabled:true }];
  let values = ['first', 'second'];
  const form = {
    id:'clientCustomFieldsForm',
    querySelectorAll:() => controls,
    querySelector:selector => ({ value:values[selector.includes('key1') ? 0 : 1] })
  };
  const panel = {};
  const elements = { '#clientCustomFieldsForm':form, '#clientCustomFields':panel, '#clientFieldsSettings':{} };
  const api = load('client-fields.js', {
    CSS:{ escape:id => id },
    document:{ addEventListener:(event, handler) => { listeners[event] = handler; } }
  });
  const definitions = ['key1', 'key2'].map(id => ({ id, label:id, active:true, required:true, field_type:'text' }));
  const reads = new Map(), writes = [], stored = new Map();
  let ack;
  const db = {
    async rpc(name, args) {
      const phone = args.p_client_phone;
      if (name === 'get_minuta_client_field_workspace') {
        if (phone === 'failure') return { error:{ message:'unavailable' } };
        if (reads.has(phone)) await new Promise(resolve => reads.set(phone, resolve));
        return { data:{ enabled:true, current_role:'owner', definitions,
          values:definitions.map(({ id }) => ({
            definition_id:id,
            value:stored.get([args.p_organization, phone, id].join(':')) ?? phone ?? ''
          })) } };
      }
      writes.push([args.p_organization, phone, args.p_value]);
      stored.set([args.p_organization, phone, args.p_definition].join(':'), args.p_value);
      if (writes.length === 1) await new Promise(resolve => { ack = resolve; });
      return { data:{} };
    }
  };
  const ui = api.createMinutaClientFieldsUIController({ db, $:selector => elements[selector] });
  ui.bind();
  await ui.setOrganization({ id:'one', current_role:'owner' });
  await ui.setClient('A');
  reads.set('B', null);
  const slow = ui.setClient('B');
  assert.equal(panel.hidden, true);
  assert.doesNotMatch(form.innerHTML, /value="A"/);
  await ui.setClient('C');
  reads.get('B')();
  await slow;
  assert.match(form.innerHTML, /value="C"/);
  await ui.setClient('failure');
  assert.equal(panel.hidden, true);
  assert.equal(form.innerHTML, '');

  await ui.setClient('A');
  const submit = () => listeners.submit({ target:form, preventDefault() {} });
  values[1] = '';
  await submit();
  assert.equal(writes.length, 0, 'Validate all required fields before the first RPC');
  values[1] = 'second';
  const save = submit();
  assert.equal(controls[0].disabled, true);
  await submit();
  assert.equal(writes.length, 1, 'Ignore duplicate submits');
  await ui.setClient('C');
  values = ['other', 'changed'];
  ack();
  await save;
  assert.deepEqual(writes, [['one','A','first'], ['one','A','second']]);
  assert.match(form.innerHTML, /value="C"/);
  assert.deepEqual(controls.map(item => item.disabled), [false,true]);

  // Returning before the first reply must not start another batch between its fields.
  reads.delete('B');
  writes.length = 0;
  await ui.setClient('A');
  values = ['old1','old2'];
  const slowSave = submit();
  await ui.setClient('B');
  await ui.setClient('A');
  assert.equal(panel.hidden, true);
  values = ['new1','new2'];
  await submit();
  assert.equal(writes.length, 1);
  ack();
  await slowSave;
  assert.equal(panel.hidden, false);
  assert.match(form.innerHTML, /value="old2"/, 'Read the entire saved pair on return');
  await submit();
  assert.deepEqual(writes.map(call => call[2]), ['old1','old2','new1','new2']);
  assert.equal(stored.get('one:A:key2'), 'new2');
  assert.match(form.innerHTML, /value="new2"/);

  reads.set('A', null);
  const stale = ui.setClient('A');
  await ui.setOrganization({ id:'two', current_role:'owner' });
  await ui.setClient('Z');
  reads.get('A')();
  await stale;
  assert.match(form.innerHTML, /value="Z"/);
}

function checkResultLength() {
  const api = load('client-results.js').MinutaClientResults;
  for (const length of [0, 499, 500, 501, 2000]) {
    const text = 'я'.repeat(length);
    const markup = api.bookingFieldsMarkup({ enabled:true, result:{ id:'one', before_session:text } });
    const match = markup.match(/name="client_result_before_session"[^>]*maxlength="(\d+)"[^>]*>([^<]*)</);
    assert.ok(match);
    assert.equal(Number(match[1]), Math.max(500, length));
    assert.equal(match[2], text);
  }
}

function checkPhoneSearch() {
  const nodes = {};
  const node = () => ({ close() {}, addEventListener() {}, querySelector:key => nodes[key] ??= node() });
  const directory = load('client-directory.js').MinutaClientDirectory.create({
    root:node(), refresh() {}, outcome:row => row, getLabels:() => ({}), today:() => '', services:() => [], nameKey:s => s
  });
  const clients = ['79110000001','79110000002'].map(phone => ({ phone, displayPhone:phone, name:'Тест', bookings:[] }));
  for (const number of ['8 (911) 000-00-01','+7 911 000 00 01','89110000001','9110000001','00001']) {
    const found = directory.apply(clients, number, 'one');
    assert.equal(found.length, 1, number);
    assert.equal(found[0].phone, clients[0].phone);
  }
  assert.equal(directory.apply(clients, 'тест', 'one').length, 2);
  assert.equal(directory.apply(clients, 'тест 79110000001', 'one').length, 1);
}

async function checkContactPreview() {
  const contacts = [
    { name:['Первая'], tel:['79110000001'] },
    { name:['Дубль'], tel:['8 (911) 000-00-01'] },
    { name:['Без номера'], tel:[] },
    { name:['Из базы'], tel:['79110000002'] }
  ];
  const navigator = { onLine:true, contacts:{ select:async () => contacts, getProperties() {} } };
  const elements = {};
  const select = key => elements[key] ??= {
    hidden:true, dataset:{}, querySelectorAll:() => [], setAttribute() {},
    addEventListener(event, handler) { this[event] = handler; }
  };
  const api = load('client-import.js', { navigator }).MinutaClientImport;
  const controller = api.createController({
    $:select, escapeHtml:s => s, notify() {}, requireWrites:() => true,
    getExistingPhones:() => ['79110000002'],
    db:{ rpc:async () => ({ data:{ clients:[], can_import:true } }) }
  });
  controller.bind();
  controller.setOrganization({ id:'one' });
  await new Promise(resolve => setImmediate(resolve));
  await select('#clientContactsImport').click();
  assert.match(select('#clientImportPreviewSummary').textContent, /^Клиентов к импорту — 1 · пропущено контактов: 3/);
}

await checkContactPreview();

await checkFieldOwnership();
checkResultLength();
checkPhoneSearch();
console.log('PASS client field ownership, result length, phone variants and contact preview');
