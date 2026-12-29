import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../free-slots-share.js', import.meta.url), 'utf8');
const start = source.indexOf('async function resolvePublicationLink(');
const end = source.indexOf('function previewKey()', start);
assert.ok(start > 0 && end > start);
const service = { id:'00000000-0000-4000-8000-000000000004', name:'Сеанс' };
const branch = { id:'00000000-0000-4000-8000-000000000001', name:'Север' };
const master = '00000000-0000-4000-8000-000000000900';
const state = { general:true, bookingUrl:'' };
const context = vm.createContext({
  URL, window:{ location:{ href:'https://example.test/provider.html' } },
  currentRange:() => ({ data:state }),
  eligibleServices:() => [service], serviceSelect:{ value:service.id },
  selectedLocation:() => branch, serverContext:{ mode:'organization', locations:[branch] },
  sourceControls:[{ checked:true, value:'qr' }], generalMode:() => state.general,
  publicationLinkSource:'', publicationLinkUrl:'', timeFormat:() => 'hourly',
  currentTextSettings:() => ({}), showServiceControl:{ checked:true }
});
vm.runInContext(source.replace('window.MinutaFreeSlots = { createController, calculateFreeWindows }',
  'window.MinutaFreeSlots = { trackedBookingUrl, buildGeneralPublication, buildPublication }'), context);
Object.assign(context, context.window.MinutaFreeSlots);
vm.runInContext(source.slice(start, end), context);

const day = '2026-12-30';
const rows = [{ booking_date:day, start_time:'10:00', end_time:'11:00', duration_minutes:60 }];
for (const general of [true, false]) {
  state.general = general;
  const model = context.publicationModel();
  assert.equal(model.sourceUrl, '', 'Missing public destination must not turn into the current page');
  const message = general
    ? context.buildGeneralPublication(day, day, model.publicationData, rows)
    : context.buildPublication(day, day, model.publicationData, [{ booking_date:day, booking_time:'10:00' }]);
  assert.match(message, /10:00/);
  assert.doesNotMatch(message, /https?:|по ссылке|записаться:/i);
}

state.bookingUrl = 'https://example.test/index.html?org=studio&provider=' + master;
state.general = true;
const general = new URL(context.publicationModel().sourceUrl);
assert.equal(general.searchParams.get('provider'), master);
assert.equal(general.searchParams.get('location'), branch.id);
assert.equal(general.searchParams.get('utm_source'), 'qr');
assert.equal(general.searchParams.has('service'), false);
assert.equal(await context.resolvePublicationLink(general.href), general.href);

state.general = false;
const specific = new URL(context.publicationModel().sourceUrl);
assert.equal(specific.searchParams.has('provider'), false, 'A colleague’s service must not be restricted to the publisher');
assert.equal(specific.searchParams.get('service'), service.id);
assert.equal(specific.searchParams.get('org'), 'studio');
assert.equal(specific.searchParams.get('utm_medium'), 'offline');
console.log('PASS text without URL, master-scoped windows, independent service and QR source');
