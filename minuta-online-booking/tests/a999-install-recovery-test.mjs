import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// Pass both files to test a release owner's proposed composition without editing the checkout.
const worker = readFileSync(process.argv[2] || new URL('../sw.js', import.meta.url), 'utf8');
const updater = readFileSync(process.argv[3] || new URL('../site-update.js', import.meta.url), 'utf8');
const version = Number(updater.match(/sw\.js\?v=(\d+)/)[1]);
const base = 'http://127.0.0.1/minuta-online-booking/';
class LocalRequest extends Request {
  constructor(input, options) { super(new URL(input, base), options); }
}

function makeWorker() {
  const handlers = new Map();
  const files = new Map();
  const removed = [];
  const cacheName = v => 'massage-izhevsk-v' + v;
  const control = { reject:true, writes:0, htmlVersion:version, now:10000 };
  const key = path => new URL(path, base).href;
  const cache = {
    async addAll(requests) {
      control.writes++;
      if (control.reject) throw Error('One unavailable icon');
      for (const req of requests) {
        const html = '<script src="provider.js?v=' + control.htmlVersion + '"></script>';
        files.set(req.url, new Response(req.url.endsWith('provider.html') ? html : 'ok'));
      }
    },
    async match(path) { return files.get(key(path))?.clone(); },
    async put(path, response) { files.set(key(path), response); }
  };
  const self = {
    navigator:{ onLine:true }, location:new URL('sw.js', base),
    addEventListener:(name, fn) => handlers.set(name, fn),
    async skipWaiting() {}, clients:{ async claim() {} }
  };
  const caches = {
    async open() { return cache; },
    async keys() { return [version-1,version,version+1].map(cacheName).concat('unrelated'); },
    async delete(name) { removed.push(name); if (name === cacheName(version)) files.clear(); return true; },
    async match(path) { return cache.match(path); }
  };
  runInNewContext(worker, { self, caches, URL, Response, Request:LocalRequest, Date:{ now:() => control.now } });
  async function emit(type = 'message') {
    let job, reply;
    handlers.get(type)({
      data:{ type:'site-update-version' },
      ports:[{ postMessage(message) { reply = message; } }],
      waitUntil(promise) { job = promise; }
    });
    await job;
    return reply;
  }
  return { emit, control, removed, cacheName, self };
}

test('same build recovers from one incomplete installation without concurrent cache fills', async () => {
  const { emit, control, removed, cacheName, self } = makeWorker();
  await emit('install');
  await emit('activate');
  assert.deepEqual(removed, [cacheName(version)]);
  self.navigator.onLine = false;
  assert.equal((await emit()).ready, false);
  assert.equal(control.writes, 1);
  self.navigator.onLine = true;
  control.reject = false;
  const replies = await Promise.all([emit(),emit()]);
  for (const reply of replies) {
    assert.equal(reply.version, version);
    assert.equal(reply.ready, true);
  }
  assert.equal((await emit()).ready, true);
  assert.equal(control.writes, 2);
  assert.deepEqual(removed, [cacheName(version), cacheName(version-1)]);
});

test('failed recovery is bounded and a later shell cannot mark this build ready', async () => {
  const { emit, control, removed, cacheName } = makeWorker();
  await emit('install');
  await emit('activate');
  assert.equal((await emit()).ready, false);
  const attempts = control.writes;
  assert.equal((await emit()).ready, false);
  assert.equal(control.writes, attempts);
  control.now += 65000;
  control.reject = false;
  control.htmlVersion++;
  assert.equal((await emit()).ready, false);
  assert.deepEqual(removed, [cacheName(version)]);
  control.now += 65000;
  control.htmlVersion = version;
  assert.equal((await emit()).ready, true);
});

test('update waits for consent with live form edits and skips the prompt after reset', async () => {
  const events = {};
  const field = { matches:() => true, tagName:'INPUT', type:'text', value:'sample', defaultValue:'', getClientRects:() => [{}] };
  let click, accepted = false, confirmations = 0, reloads = 0;
  const button = { style:{}, addEventListener(type, fn) { if (type === 'click') click = fn; } };
  const listen = (type, fn) => { events[type] = fn; };
  const document = {
    currentScript:{ src:base+'site-update.js' }, documentElement:{ dataset:{} },
    getElementById:() => null, addEventListener:listen, body:{ append() {} },
    querySelectorAll:() => [field],
    createElement:() => ({ style:{}, setAttribute() {}, querySelector:() => button })
  };
  const serviceWorker = { controller:null, addEventListener:listen };
  const window = { addEventListener:listen, setInterval() {}, confirm() { confirmations++; return accepted; } };
  class MessageChannel {
    constructor() {
      this.port1 = { close() {} };
      this.port2 = { reply:data => this.port1.onmessage({ data }) };
    }
  }
  runInNewContext(updater, {
    URL, URLSearchParams, document, window, MessageChannel, setTimeout, clearTimeout,
    location:{ search:'', reload() { reloads++; } }, navigator:{ serviceWorker, onLine:true }
  });
  events.input?.({ target:field });
  serviceWorker.controller = { postMessage:(_, ports) => ports[0].reply({ version:version+1, ready:true }) };
  events.controllerchange();
  await new Promise(resolve => setImmediate(resolve));
  click();
  assert.equal(reloads, 0);
  assert.equal(field.value, 'sample');
  accepted = true;
  click();
  assert.equal(reloads, 1);
  field.value = '';
  click();
  assert.equal(reloads, 2);
  assert.equal(confirmations, 2);
});
