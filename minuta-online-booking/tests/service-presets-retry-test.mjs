import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const events = new Map();
const host = vm.createContext({
  window:{ addEventListener(name, fn) { events.set(name, fn); } }, document:{ querySelector() { return null; }, addEventListener() {} }, navigator:{ onLine:true }, crypto:{ randomUUID }
});
vm.runInContext(read('service-presets-catalog.js'), host);

// Exercise the controller without adding test-only exports to the application.
const anchor = '  window.MinutaServicePresets =';
const src = read('service-presets.js');
assert.equal(src.split(anchor).length, 2);
vm.runInContext(src.replace(anchor, () => `
  window.fixture = (services, options) => {
    context = { ...options, existingServices:services };
    state = newState(['massage_therapist']);
    dialog = { replaceChildren() {}, classList:{ remove() {} }, close:options.close, querySelector:() => null };
    render = () => {};
    return {
      fill(count) {
        state.drafts.clear();
        for (let i = 0; i < count; i++) {
          state.drafts.set(i, { itemId:'custom-' + i, name:'Услуга ' + i, price:0, duration:45 });
        }
      },
      title:reviewStep, validate:validationMessage, groups:presetGroups, save,
      error:() => state.error, click:() => handleClick({target:{closest:() => ({})}})
    };
  };
` + anchor), host);

let reads = 0;
let closed = 0;
const services = [{ get name() { reads++; return '  другая  услуга '; }, active:false }];
const ids = [];
const fixture = host.window.fixture(services, {
  db:{ async rpc(_name, args) {
    ids.push(args.p_request);
    if (ids.length === 1) return { error:new Error('response lost') };
    return { data:{ created_count:2 } };
  } },
  onSaved:async () => false,
  close:() => { closed++; }
});
fixture.fill(100);
assert.equal(fixture.validate(), '');
assert.equal(reads, 1);
fixture.groups();
assert.equal(reads, 2);
services.push({ name:'  УСЛУГА   0 ', active:false });
assert.match(fixture.validate(), /уже добавлена/);
services.pop();
fixture.fill(101);
assert.match(fixture.validate(), /до 100/);
for (const [n, label] of [[11,'11 услуг?'], [21,'21 услугу?'], [22,'22 услуги?']]) {
  fixture.fill(n);
  assert.ok(fixture.title().includes(label));
}
fixture.fill(2);
await fixture.save();
assert.match(fixture.error(), /не подтверждён/);
await fixture.save();
assert.equal(ids.length, 2);
assert.equal(ids[0], ids[1]);
assert.match(fixture.error(), /обновление списка/);
assert.match(fixture.title(), /Услуги сохранены/);
fixture.click();
assert.equal(closed, 1);
assert.equal(ids.length, 2);
console.log('PASS service preset lookup, limits, plurals, retry and confirmed save with failed refresh');

// A delayed acknowledgement must not close a newly opened account's dialog.
let release;
const waiting = new Promise(resolve => { release = resolve; });
const stale = host.window.fixture([], {
  db:{ rpc:() => waiting }, onSaved:() => assert.fail('stale refresh'), close:() => { closed++; }
});
stale.fill(1);
const started = stale.save();
events.get('minuta:provider-session-reset')();
const next = host.window.fixture([], { close:() => { closed++; } });
next.fill(2);
release({ data:{ created_count:1 } });
await started;
assert.equal(closed, 1);
assert.equal(next.error(), '');
assert.match(next.title(), /2 услуги/);
console.log('PASS service preset stale acknowledgement after reset');

// A reset during the list refresh must also preserve the new owner's Studio.
for (const outcome of ['success','false','rejection']) {
  host.currentUser = { id:'A' };
  host.sessionGeneration = 1;
  let closeCount = 0;
  const startedRefresh = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  const old = host.window.fixture([], {
    db:{ rpc:async () => ({ data:{ created_count:1 } }) },
    onSaved:() => { startedRefresh.resolve(); return refresh.promise; },
    close:() => { closeCount++; }
  });
  old.fill(1);
  const saving = old.save();
  await Promise.race([startedRefresh.promise, saving.then(() => assert.fail('refresh was skipped'))]);
  events.get('minuta:provider-session-reset')();
  host.currentUser = { id:'B' };
  host.sessionGeneration++;
  const reopened = host.window.fixture([], { close:() => { closeCount++; } });
  reopened.fill(3);
  const stillCurrent = host.window.MinutaServicePresets.setCustomSaving(true);
  if (outcome === 'rejection') refresh.reject(new Error('offline'));
  else refresh.resolve(outcome === 'success');
  await saving;
  assert.equal(closeCount, 0);
  assert.equal(stillCurrent(), true);
  assert.equal(reopened.error(), '');
  assert.match(reopened.title(), /3 услуги/);
  host.window.MinutaServicePresets.setCustomSaving(false);
}
console.log('PASS service preset stale refresh and Studio attempt after reset');
