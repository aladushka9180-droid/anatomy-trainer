import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

const XLSX = createRequire(import.meta.url)('../vendor/xlsx-0.20.3.full.min.js');
const source = readFileSync(new URL('../client-import.js', import.meta.url), 'utf8');
function api(contacts, clock = Date) {
  const window = { crypto:globalThis.crypto, XLSX, confirm:() => true };
  vm.runInNewContext(source, { window, navigator:{ onLine:true, contacts }, TextDecoder, Date:clock });
  return window.MinutaClientImport;
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
const csv = name => ({ name:'test.csv', size:64, arrayBuffer:async () =>
  new TextEncoder().encode('Имя;Телефон\n' + name + ';70000000001').buffer });

async function fixture(override = {}, contacts) {
  const calls = [], nodes = {}, notices = [];
  const $ = key => nodes[key] ??= {
    dataset:{}, reset() {}, setAttribute(key) { this[key] = true; },
    addEventListener(key, action) { this[key] = action; },
    querySelectorAll() { return [$('#clientTransferExportButton')]; }
  };
  const controller = api(contacts).createController({
    $, notify:message => notices.push(message), requireWrites:() => true, escapeHtml:String,
    db:{ async rpc(name, args) {
      calls.push({ name, args });
      if (override[name]) return override[name](args);
      if (name === 'preview_minuta_provider_transfer_v144') return { data:{ batch_id:'batch',status:'previewed' } };
      if (name === 'apply_minuta_provider_transfer_v144') return { data:{ status:'applied',created_count:1 } };
      if (name.startsWith('get_minuta_')) return { data:{ can_import:true,current_role:'owner',clients:[],rows:[],batches:[] } };
      throw new Error(name);
    } }
  });
  controller.bind();
  const change = async id => { controller.setOrganization({ id }); await new Promise(ok => setImmediate(ok)); };
  await change('A');
  return { controller, $, notices, change,
    count:prefix => calls.filter(call => call.name.startsWith(prefix)).length,
    preview:() => calls.filter(call => call.name.startsWith('preview_')).map(call => call.args.p_rows[0].name),
    choose:file => $('#clientImportFile').change({ target:{ files:[file] } }),
    submit:() => $('#clientImportForm').submit({ preventDefault() {} })
  };
}

test('last file owns the preview, including a stale failure and confirmation during reading', async () => {
  const f = await fixture(), old = deferred(), late = deferred();
  await f.choose(csv('Первый'));
  const slow = f.choose({ ...csv('Второй'), arrayBuffer:() => old.promise });
  await f.submit();
  assert.equal(f.$('#clientImportPreview').hidden, true);
  const rejected = f.choose({ ...csv('Ошибка'), arrayBuffer:() => late.promise });
  await f.choose(csv('Последний'));
  old.resolve(await csv('Второй').arrayBuffer());
  late.reject(new Error('stale'));
  await Promise.all([slow, rejected]);
  assert.deepEqual(f.notices, []);
  await f.submit();
  assert.deepEqual(f.preview(), ['Последний']);
});

test('late contact result cannot replace a file', async () => {
  const picker = deferred();
  const f = await fixture({}, { select:() => picker.promise, getProperties:() => ['name','tel'] });
  const old = f.$('#clientContactsImport').click();
  await f.choose(csv('Файл'));
  picker.resolve([{ name:['Контакт'],tel:['70000000002'] }]);
  await old;
  await f.submit();
  assert.deepEqual(f.preview(), ['Файл']);
});

test('cancelled and denied contact selection preserves the existing file without writing', async () => {
  for (const name of ['AbortError','NotAllowedError','empty']) {
    const picker = deferred();
    const f = await fixture({}, { select:() => picker.promise, getProperties:() => ['name','tel'] });
    await f.choose(csv('Файл'));
    const pending = f.$('#clientContactsImport').click();
    await f.submit();
    if (name === 'empty') picker.resolve([]);
    else picker.reject({ name });
    await pending;
    assert.equal(f.notices.length, name === 'NotAllowedError' ? 1 : 0);
    assert.deepEqual(f.preview(), []);
    assert.equal(f.$('#clientContactsImport').disabled, false);
    await f.submit();
    assert.deepEqual(f.preview(), ['Файл']);
  }
});

test('one submit, no stale apply or fallback across A → B → A', async () => {
  for (const reply of [{ data:{ status:'previewed',batch_id:'old' } }, { error:{ code:'PGRST202' } }]) {
    const gate = deferred();
    const f = await fixture({ preview_minuta_provider_transfer_v144:() => gate.promise });
    await f.choose(csv('Первый'));
    const pending = f.submit();
    assert.equal(f.$('#clientImportFile').disabled, true);
    await f.submit();
    assert.equal(f.count('preview_'), 1);
    await f.change('B');
    await f.change('A');
    await f.choose(csv('Другой'));
    gate.resolve(reply);
    await pending;
    assert.equal(f.count('apply_') + f.count('import_'), 0);
    assert.equal(f.$('#clientImportFile').disabled, false);
    assert.match(f.$('#clientImportPreviewList').innerHTML, /Другой/);
  }
});

test('stale export cannot download or unlock the new rollback after A → B → A', async () => {
  const exported = deferred(), rolled = deferred();
  const f = await fixture({
    export_minuta_provider_transfer_data_v144:() => exported.promise,
    rollback_minuta_provider_transfer_v144:() => rolled.promise
  });
  const pending = f.controller.exportData('csv');
  await f.change('B');
  assert.equal(f.$('#clientTransferExportButton').disabled, false);
  await f.change('A');
  const active = f.controller.rollback('new');
  exported.resolve({ data:{ dataset_revision:'e'.repeat(64),rows:[] } });
  assert.equal(await pending, null);
  assert.equal(f.$('#clientTransferExportButton').disabled, true);
  await f.change('B');
  rolled.resolve({ data:{ status:'rolled_back' } });
  assert.equal(await active, null);
  assert.equal(f.$('#clientTransferExportButton').disabled, false);
  assert.deepEqual(f.notices, []);
});

test('Excel dates use workbook epoch and preserve e-mail, phone and literal dates', () => {
  const parser = api();
  for (const bookType of ['xlsx','xls']) for (const z of ['m/d/yy','mm/dd/yyyy','dd.mm.yyyy','yyyy-mm-dd']) {
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Имя','Телефон','E-mail','Дата рождения','Последний визит'],
      ['Тест',70000000001,'test@example.invalid',45351,46093],
      ['Второй','70000000002','','29.02.2024','12.03.2026']
    ]);
    sheet.D2.z = sheet.E2.z = z;
    XLSX.utils.book_append_sheet(book, sheet, 'Контакты');
    for (const date1904 of bookType === 'xlsx' ? [false,true] : [false]) {
      book.Workbook = { WBProps:{ date1904 } };
      sheet.D2.v = 45351 - (date1904 ? 1462 : 0);
      sheet.E2.v = 46093 - (date1904 ? 1462 : 0);
      const bytes = XLSX.write(book, { bookType,type:'buffer' });
      const { rows } = parser.mapRows(parser.parseSpreadsheet(bytes));
      assert.equal(rows.length, 2);
      assert.equal(rows[0].email, 'test@example.invalid');
      assert.equal(rows[0].phone, '70000000001');
      for (const row of rows) {
        assert.equal(row.birthday, '2024-02-29');
        assert.equal(row.last_visit_on, '2026-03-12');
      }
    }
  }
});

test('journal cutoff uses the schedule clock even when the device is on another day', () => {
  const book = XLSX.utils.book_new();
  const add = (date, hours) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['Время','Мастер'], ...hours.map(time => ['',time + '\nТест\n70000000001\nУслуга'])
  ]), date);
  add('01.03.2026', ['22:00–23:00']);
  add('02.03.2026', ['00:00–00:30','00:00–00:31','02:00–03:00']);
  // 00:30 in Samara. Device clocks show either the previous day or later visits.
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-03-01T20:30:00Z'])); }
  }
  const original = process.env.TZ;
  try {
    for (const zone of ['UTC','Europe/Samara','Asia/Tokyo']) {
      process.env.TZ = zone;
      const parse = api(undefined, FixedDate).parseBookingJournalWorkbook;
      const result = parse(book);
      assert.equal(result.futureCount, 2, zone);
      assert.deepEqual(Array.from(result.rows, r => [r.booking_date, r.duration_minutes]),
        [['2026-03-01',60],['2026-03-02',30]], zone);
      assert.equal(parse(book, { today:'2026-03-02',nowMinutes:31 }).futureCount, 1);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('history compares the time by minutes, keeping different services and providers', () => {
  const visit = (start, service = 'Услуга') => start + '–10:00 (2 000 ₽)\nТест\n70000000001\n' + service;
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['Время','Первый','Второй'], ['9',visit('9:00'),visit('09:00')],
    ['9',visit('09:00')], ['9',visit('09:00','Другая')], ['9',visit('09:30')]
  ]), '01.03.2025');
  const result = api().parseBookingJournalWorkbook(book, { today:'2026-03-01' });
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.rows.length, 4);
  assert.equal(result.rows.reduce((n, row) => n + row.price_rub, 0), 8000);
});

test('a 501-row import excludes rollback until both batches have finished', async () => {
  const first = deferred(), batches = [];
  const f = await fixture({
    preview_minuta_provider_transfer_v144:({ p_rows }) => {
      batches.push(p_rows.length);
      return { data:{ status:'previewed',batch_id:'page-' + batches.length } };
    },
    apply_minuta_provider_transfer_v144:({ p_batch }) => p_batch === 'page-1'
      ? first.promise : { data:{ status:'applied',created_count:1 } }
  });
  const data = 'Имя;Телефон\n' + Array.from({ length:501 }, (_,i) => 'Тест ' + i + ';' + (70000000000+i)).join('\n');
  await f.choose({ ...csv('Тест'), arrayBuffer:async () => new TextEncoder().encode(data).buffer });
  const active = f.submit();
  await new Promise(ok => setImmediate(ok));
  assert.equal(f.count('apply_'), 1);
  assert.equal(f.$('#clientTransferRollbackButton').disabled, true);
  assert.equal(await f.controller.rollback('previous'), null);
  first.resolve({ data:{ status:'applied',created_count:500 } });
  await active;
  assert.deepEqual(batches, [500,1]);
  assert.equal(f.count('apply_'), 2);
  assert.equal(f.count('rollback_'), 0);
  assert.equal(f.$('#clientTransferRollbackButton').disabled, false);
});

test('a pending rollback excludes submissions and an unknown response never retries automatically', async () => {
  const gate = deferred();
  const f = await fixture({ rollback_minuta_provider_transfer_v144:() => gate.promise });
  await f.choose(csv('До отмены'));
  const pending = f.controller.rollback('previous');
  assert.equal(f.$('#clientImportSubmit').disabled, true);
  await f.submit();
  await f.choose(csv('Во время отмены'));
  gate.reject(new Error('unknown'));
  await assert.rejects(pending, /unknown/);
  assert.equal(f.count('rollback_'), 1);
  assert.equal(f.count('preview_'), 0);
  assert.equal(f.$('#clientImportSubmit').disabled, false);
  assert.match(f.$('#clientImportPreviewList').innerHTML, /До отмены/);
});

test('different service and performer pairs with the same v144 key stop before preview RPC', async () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['Время','C','B|C'],
    ['9','9:00–10:00\nТест\n70000000001\nA|B','09:00–10:00\nТест\n70000000001\nA']
  ]), '01.03.2025');
  const bytes = XLSX.write(book, { bookType:'xlsx',type:'buffer' });
  const f = await fixture();
  await f.choose({ name:'test.xlsx',size:bytes.length,arrayBuffer:async () => bytes });
  await f.submit();
  assert.equal(f.count('preview_'), 0);
  assert.match(f.notices[0], /«\|».*01\.03\.2025.*C2/);
  assert.equal(f.$('#clientImportPreview').hidden, true);
});

test('same organization loses the preview immediately, only an explicit retry may apply it', async () => {
  const org = { id:'A',current_role:'owner' };
  const gate = deferred(), ids = [];
  const f = await fixture({
    preview_minuta_provider_transfer_v144:args => { ids.push(args.p_request_id); return gate.promise; }
  });
  const role = async (value, allowed) => {
    org.current_role = value;
    org.can_import = allowed;
    f.controller.setOrganization(org);
    await new Promise(ok => setImmediate(ok));
  };
  await role('owner',true);
  await f.choose(csv('Пример'));
  await role('owner',false);
  assert.equal(f.$('#clientImportPanel').hidden, true);
  assert.equal(f.$('#clientImportPreview').hidden, true);
  await f.submit();
  assert.equal(f.count('preview_'),0);
  await role('owner',true);
  const active = f.submit();
  await role('specialist',false);
  await role('owner',true);
  gate.resolve({data:{status:'previewed',batch_id:'first'}});
  await active;
  assert.equal(f.count('apply_'),0);
  assert.match(f.$('#clientImportPreviewList').innerHTML,/Пример/);
  await f.submit();
  assert.equal(f.count('apply_'),1);
  assert.equal(ids.length,2);
  assert.equal(ids[1],ids[0]);
});

test('role loss during apply keeps the unconfirmed batch id and skips confirmed batches', async () => {
  const gate = deferred(), ids = [], sizes = [];
  const f = await fixture({
    preview_minuta_provider_transfer_v144:args => {
      sizes.push(args.p_rows.length);
      ids.push(args.p_request_id);
      return { data:{status:'previewed', batch_id:String(ids.length)} };
    },
    apply_minuta_provider_transfer_v144:args => args.p_batch === '2' ?
      gate.promise : {data:{status:'applied',created_count:500}}
  });
  const data = 'Имя;Телефон\n' + Array.from({length:1001},(_,i) => 'Имя ' + i + ';' + (70000000000+i)).join('\n');
  await f.choose({ ...csv('Тест'), arrayBuffer:async () => new TextEncoder().encode(data).buffer });
  const active = f.submit();
  await new Promise(ok => setImmediate(ok));
  f.controller.setOrganization({id:'A',current_role:'specialist'});
  gate.resolve({data:{status:'applied',created_count:500}});
  await active;
  assert.equal(await f.controller.rollback('previous'), null);
  f.controller.setOrganization({id:'A',current_role:'owner'});
  await new Promise(ok => setImmediate(ok));
  assert.equal(f.count('apply_'),2);
  assert.match(f.$('#clientImportPreviewSummary').textContent,/501/);
  await f.submit();
  assert.deepEqual(sizes,[500,500,500,1]);
  assert.equal(ids[1],ids[2]);
  await f.choose(csv('Чужой'));
  f.controller.setOrganization({id:'A',current_role:'specialist'});
  await f.change('B');
  await f.change('A');
  await f.submit();
  assert.equal(f.count('apply_'),4);
});
