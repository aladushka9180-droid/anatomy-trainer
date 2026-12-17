import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../benefit-management.js', import.meta.url), 'utf8');

// Run the actual controller with a fixed clock and an isolated workspace.
async function renderInstrument(instant, status = 'active', workspace = {}, api = {}) {
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return new Date(instant).getTime(); }
  }
  const elements = new Map();
  const select = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', innerHTML: '', textContent: '', hidden: false, disabled: false,
      checked: false, dataset: {}, querySelectorAll: () => [], closest: () => null,
    });
    return elements.get(selector);
  };
  const events = {};
  const context = { Date: FixedDate, Intl, window: {}, crypto: { randomUUID: () => 'request' },
    document: { addEventListener(name, fn) { events[name] = fn; } } };
  runInNewContext(source, context, { filename: 'benefit-management.js' });
  const payload = {
    organization_id: 'org', current_role: 'owner', enabled: true,
    services: [], clients: [], bookings: [], products: [], redemptions: [], audit: [],
    instruments: [{
      id: 'boundary-certificate', status, expires_on: '2026-09-05',
      client_account_id: 'client', product_snapshot: { kind: 'certificate', name: 'Сертификат' },
      remaining_amount_rub: 1000, public_code: 'MIN-BOUNDARY',
    }],
    ...workspace,
  };
  const controller = context.window.MinutaBenefits.createController({
    $: select, db: { ...api, rpc: async (name, args) => name === 'get_minuta_benefit_workspace'
      ? { data: payload, error: null } : api.apply(name, args, payload) },
    escapeHtml: value => String(value ?? ''), notify() {}, requireWrites: () => true,
    getCurrentUser: () => ({ id: 'owner' }), getSessionGeneration: () => 1,
    sessionIsCurrent: () => true, applyWriteAvailability() {},
  });
  assert.equal((await controller.setOrganization({ id: 'org', current_role: 'owner' })).ok, true);
  controller.bind();
  return {
    events, select, controller,
    card: select('#benefitInstrumentsList').innerHTML,
    options: select('#benefitApplyInstrument').innerHTML,
    minimumExpiry: select('#benefitIssueExpiry').min,
  };
}

const boundaries = [
  ['before the final day', '2026-09-04T19:59:59.999Z', '2026-09-04', false],
  ['start of the final day', '2026-09-04T20:00:00.000Z', '2026-09-05', false],
  ['last millisecond of the final day', '2026-09-05T19:59:59.999Z', '2026-09-05', false],
  ['Samara midnight before UTC midnight', '2026-09-05T20:00:00.000Z', '2026-09-06', true],
  ['after UTC midnight', '2026-09-06T00:00:00.000Z', '2026-09-06', true],
];

for (const [label, instant, businessDay, expired] of boundaries) {
  test(`active certificate: ${label}`, async () => {
    const rendered = await renderInstrument(instant);
    assert.equal(rendered.minimumExpiry, businessDay);
    assert.match(rendered.card, expired ? />Истёк</ : />Активен</);
    assert.equal(rendered.card.includes('data-benefit-status="frozen"'), !expired);
    assert.equal(rendered.options.includes('value="boundary-certificate"'), !expired);
  });
}

for (const instant of ['2026-09-05T19:59:59.999Z', '2026-09-05T20:00:00.000Z']) {
  test(`frozen certificate retains its explicit status at ${instant}`, async () => {
    const rendered = await renderInstrument(instant, 'frozen');
    assert.match(rendered.card, />Заморожен</);
    assert.match(rendered.card, /data-benefit-status="active"/);
    assert.doesNotMatch(rendered.options, /value="boundary-certificate"/);
  });
}

for (const [timezone, instant, business_date, expired] of [
  ['Europe/Moscow', '2026-09-05T20:30Z', '2026-09-05', false],
  ['Asia/Yekaterinburg', '2026-09-05T19:30Z', '2026-09-06', true],
  ['Europe/Samara', '2026-09-05T20:30Z', '2026-09-05', false], // server date beats device clock
]) {
  test('workspace calendar ' + timezone, async () => {
    const view = await renderInstrument(instant, 'active', { timezone, business_date });
    assert.equal(view.minimumExpiry, business_date);
    assert.equal(view.card.includes('>Истёк<'), expired);
    assert.equal(view.options.includes('boundary-certificate'), !expired);
  });
}

const booking = { id:'b', client_account_id:'client', booking_date:'2026-09-05', status:'confirmed' };
async function reserve(amount, price, options = {}) {
  const calls = [], filters = [];
  const view = await renderInstrument('2026-09-05T12:00Z', 'active', { bookings:[booking] }, {
    from(table) {
      filters.push(table);
      return {
        select(field) { filters.push(field); return this; },
        eq(key, value) { filters.push([key, value]); return this; },
        async maybeSingle() {
          if (options.change) await options.change(view);
          return price === undefined ? { error:{message:'unavailable'} } : { data:{total_price_rub:price} };
        },
      };
    },
    apply(name, args) {
      calls.push([name, args.p_action, args.p_amount_rub]);
      return options.rejected ? { error:{code:'22023', message:'certificate_amount_exceeds_booking_price'} }
        : { data:{organization_id:'org'} };
    },
  });
  view.select('#benefitApplyInstrument').value='boundary-certificate';
  view.select('#benefitApplyBooking').value='b';
  view.select('#benefitApplyAmount').value=amount;
  await view.events.submit({ target:{ id:'benefitApplyForm', closest:()=>true }, preventDefault(){} });
  return { calls, filters, error:view.select('#benefitApplyError').textContent };
}

test('over-price, unavailable price and insufficient balance never reserve', async () => {
  const over = await reserve('301', 300);
  assert.deepEqual(over.filters, ['bookings','total_price_rub',['organization_id','org'],['id','b']]);
  assert.match(over.error, /300/);
  assert.deepEqual(over.calls, []);
  for (const price of [0, null, undefined]) {
    const result = await reserve('1', price);
    assert.ok(result.error);
    assert.deepEqual(result.calls, []);
  }
  assert.deepEqual((await reserve('1001', 2000)).calls, []);
});

test('exact, partial and automatic amounts preserve the staff RPC', async () => {
  for (const value of ['300','100','']) {
    const result = await reserve(value, 300);
    assert.deepEqual(result.calls, [['apply_minuta_benefit_v149','reserve',value ? Number(value) : null]]);
    if (!value) assert.deepEqual(result.filters, []);
  }
  assert.match((await reserve('300',300,{rejected:true})).error, /превышает стоимость записи/);
});

test('a changed selection or closed session cancels the pending reserve', async () => {
  for (const change of [view=>{view.select('#benefitApplyBooking').value='other';},view=>view.controller.reset()]) {
    assert.deepEqual((await reserve('200',300,{change})).calls, []);
  }
});

test('owner release refresh keeps a cancelled product out of available options', async () => {
  const calls = [];
  const view = await renderInstrument('2026-09-05T12:00Z','cancelled',{
    bookings:[booking],redemptions:[{id:'r',instrument_id:'boundary-certificate',booking_id:'b',status:'redeemed',amount_rub:100}],
  },{
    apply(name, args, payload) {
      calls.push([name,args.p_action,args.p_booking,args.p_instrument]);
      payload.redemptions[0].status='released';
      payload.instruments[0].remaining_amount_rub+=100;
      return {data:{organization_id:'org'}};
    },
  });
  const button = {dataset:{benefitAction:'release',benefitRedemption:'r'}};
  const list=view.select('#benefitRedemptionsList');
  assert.match(list.innerHTML,/data-benefit-action="release"/);
  await view.events.click({target:{closest:key=>key==='[data-benefit-action]'?button:null}});
  assert.deepEqual(calls,[['apply_minuta_benefit_v149','release','b','boundary-certificate']]);
  assert.doesNotMatch(list.innerHTML,/data-benefit-action="release"/);
  assert.match(view.select('#benefitInstrumentsList').innerHTML,/Отменён/);
  assert.doesNotMatch(view.select('#benefitApplyInstrument').innerHTML,/boundary-certificate/);
});
