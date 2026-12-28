import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../org-plan-license-ui.js', import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
const tick = () => new Promise(resolve => setImmediate(resolve));
const flood = async () => { for (let i = 0; i < 8; i += 1) await tick(); };
function load() {
  let requestNumber = 0;
  const context = vm.createContext({ window:{}, URL, crypto:{
    randomUUID:() => '10000000-0000-4000-8000-' + String(++requestNumber).padStart(12,'0')
  } });
  vm.runInContext(source, context);
  return context.window.MinutaOrgPlanLicenseUI;
}
function makeDoc() {
  const doc = { createElement(tag) {
    const n = { tag, children:[], listeners:{}, attributes:{}, value:'', hidden:false, open:false, disabled:false, textContent:'',
      append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = [...items]; },
      setAttribute(k, v) { this.attributes[k] = v; }, addEventListener(k, v) { this.listeners[k] = v; },
      remove() { this.removed = true; }, querySelectorAll() { return []; } };
    n.ownerDocument = doc; return n;
  } };
  return doc;
}
const PLANS = [
  { plan:'master', title:'Мастер', staff_limit:1, location_limit:null },
  { plan:'team', title:'Команда', staff_limit:5, location_limit:1 },
  { plan:'business', title:'Бизнес', staff_limit:15, location_limit:3 }
];
const freeState = org => ({ data:{ organization_id:org, contour:true, mode:'free', plan:null, plan_title:null, started_on:null, until_at:null, revision:0,
  staff_limit:null, location_limit:null, staff_used:1, locations_used:1, allowed:true, plans:PLANS } });
const licensedState = (org, plan, revision, extra = {}) => {
  const p = PLANS.find(item => item.plan === plan);
  return { data:{ organization_id:org, contour:true, mode:'licensed', plan, plan_title:p.title, started_on:'2026-12-22', until_at:'2027-01-22', revision,
    staff_limit:p.staff_limit, location_limit:p.location_limit, staff_used:1, locations_used:1, allowed:true, plans:PLANS, ...extra } };
};
function fixture(opt = {}) {
  const options = { allowed:true, confirm:true, handler:null, ...opt };
  const api = load(), doc = makeDoc(), host = doc.createElement('div'), calls = [], confirmations = [];
  const $ = selector => selector === '#orgPlanLicense' ? host : null;
  const db = { async rpc(name, params) {
    calls.push({ name, params });
    return options.handler ? options.handler(name, params) : freeState(params.p_organization);
  } };
  const controller = api.createController({ db, $, requireWrites:() => options.allowed,
    requestConfirmation: async opts => { confirmations.push(opts); return typeof options.confirm === 'function' ? options.confirm(opts) : options.confirm; },
    getCurrentUser:() => ({ id:'user-1' }), getSessionGeneration:() => 1 });
  controller.bind();
  const panel = host.children[0], form = panel.children.find(n => n.tag === 'form');
  const select = form.children[0].children[0], submit = form.children[1];
  const button = text => panel.children.find(n => n.tag === 'button' && n.textContent === text);
  const state = () => panel.children.find(n => n.attributes.class === 'org-plan-license-state').children.map(n => n.textContent).join('\n');
  const status = () => panel.children.find(n => n.attributes.role === 'status').textContent;
  const usage = () => panel.children.find(n => n.attributes.class === 'org-plan-license-usage').textContent;
  const writes = () => calls.filter(c => c.name === 'change_minuta_org_plan_v233');
  const reads = () => calls.filter(c => c.name === 'get_minuta_org_plan_state_v233');
  return { controller, panel, form, select, submit, calls, confirmations, options, button, state, status, usage, writes, reads };
}

{
  // Without the host section bind is inert; other roles never read the tariff state.
  const api = load();
  const controller = api.createController({ db:{ rpc() { throw Error('unexpected RPC'); } }, $:() => null, requireWrites:() => true,
    getCurrentUser:() => ({ id:'u' }), getSessionGeneration:() => 1 });
  controller.bind(); controller.setOrganization({ id:'org-1', current_role:'owner' });
  const f = fixture();
  assert.equal(f.panel.hidden, true); assert.equal(f.calls.length, 0, 'bind must not call RPC before an organization is set');
  await f.controller.setOrganization({ id:'org-1', current_role:'specialist' });
  assert.equal(f.calls.length, 0, 'non-owner role does not read the tariff state'); assert.equal(f.panel.hidden, true);
}

{
  // Free access stays the default: full cabinet access, no limits, nothing is charged.
  const f = fixture();
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' }); await flood();
  assert.equal(f.reads().length, 1); assert.deepEqual(plain(f.reads()[0].params), { p_organization:'org-1' });
  assert.equal(f.panel.hidden, false); assert.equal(f.panel.open, false, 'card stays collapsed until the user opens it');
  assert.match(f.state(), /Сейчас: без тарифа\. Доступ полный, лимитов по составу нет\./);
  assert.match(f.state(), /оплата не взимается/);
  assert.equal(f.usage(), 'Сейчас: принимающих специалистов — 1, активных филиалов — 1.');
  assert.equal(f.submit.textContent, 'Начать тестовый период'); assert.equal(f.button('Продлить на месяц').hidden, true);
  assert.deepEqual(f.select.children.map(o => o.value), ['master', 'team', 'business']); assert.equal(f.select.value, 'master');
  assert.match(f.select.children[0].textContent, /Мастер — до 1 специалиста, филиалы без ограничения/);
  assert.match(f.select.children[1].textContent, /Команда — до 5 специалистов, до 1 филиала/);
}

{
  // Start: confirmation first, one receipt RPC with a new request id, state refreshed from the server.
  let model = freeState('org-1'), writeResult = null;
  const f = fixture({ handler:(name) => name === 'get_minuta_org_plan_state_v233' ? model : writeResult });
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' }); await flood();
  writeResult = { data:{ ok:true, organization_id:'org-1', command:'start', plan:'master', started_on:'2026-12-22', until_at:'2027-01-22', revision:1 } };
  model = licensedState('org-1', 'master', 1);
  await f.form.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.confirmations.length, 1); assert.equal(f.confirmations[0].title, 'Изменить тариф в тестовом контуре?');
  assert.match(f.confirmations[0].message, /Начать тестовый период с тарифом «Мастер»/); assert.match(f.confirmations[0].message, /Оплата не взимается/);
  assert.equal(f.writes().length, 1);
  assert.deepEqual(plain(f.writes()[0].params), { p_organization:'org-1', p_request:'10000000-0000-4000-8000-000000000001', p_command:'start', p_plan:'master', p_expected_revision:0 });
  assert.equal(f.reads().length, 2, 'state is re-read after the receipt');
  assert.match(f.state(), /Тариф «Мастер»: с 2026-12-22 до 2027-01-22 \(день окончания не входит\)\./);
  assert.equal(f.status(), 'Тариф обновлён (тестовая квитанция).');
  assert.equal(f.submit.textContent, 'Сменить тариф'); assert.equal(f.button('Продлить на месяц').hidden, false);
  assert.equal(f.submit.disabled, true, 'the current plan cannot be submitted as a change');

  // Lost response: a fresh read already sees the change, so do not resend.
  writeResult = { error:{ message:'transport' } };
  f.select.value = 'team'; f.select.listeners.change();
  assert.equal(f.submit.disabled, false);
  await f.form.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.status(), 'Изменение не подтверждено. Повторите это же действие.');
  const retry = f.button('Повторить изменение'); assert.equal(retry.hidden, false);
  f.select.value = 'business'; f.select.listeners.change();
  assert.equal(f.select.disabled, true, 'pending retry freezes the form'); assert.equal(f.submit.disabled, true);
  assert.deepEqual(plain(f.writes()[1].params), { p_organization:'org-1', p_request:'10000000-0000-4000-8000-000000000002', p_command:'change', p_plan:'team', p_expected_revision:1 });
  model = licensedState('org-1', 'team', 2);
  writeResult = { data:{ ok:true, organization_id:'org-1', command:'change', plan:'team', started_on:'2026-12-22', until_at:'2027-01-22', revision:2 } };
  retry.listeners.click(); await flood();
  assert.equal(f.reads().length, 3);
  assert.equal(f.writes().length, 2, 'advanced revision must not be written again');
  assert.match(f.status(), /Состояние тарифа изменилось/); assert.equal(retry.hidden, true);
  assert.match(f.state(), /Тариф «Команда»: с 2026-12-22 до 2027-01-22/);

  // Definitive refusals clear the pending intent and explain the reason.
  const cases = [
    ['23514', 'plan_capacity_exceeded', 'Текущий состав организации не помещается в выбранный тариф. Сократите специалистов или филиалы.'],
    ['40001', 'plan_revision_conflict', 'Тариф уже изменился. Обновите состояние и повторите.'],
    ['22023', 'invalid_plan_transition', 'Действие недоступно для текущего тарифа. Обновите состояние.'],
    ['23505', 'plan_request_conflict', 'Запрос уже использован с другими данными. Обновите состояние.'],
    ['42501', 'integration_access_denied', 'Недостаточно прав для изменения тарифа.'],
    ['22023', 'test_contour_required', '', true]
  ];
  for (const [code, message, text, hides = false] of cases) {
    writeResult = { error:{ code, message } };
    f.select.value = f.select.value === 'business' ? 'master' : 'business'; f.select.listeners.change();
    await f.form.listeners.submit({ preventDefault() {} }); await flood();
    assert.equal(f.status(), text); assert.equal(f.panel.hidden, hides, 'panel visibility for ' + code);
    assert.equal(f.button('Повторить изменение').hidden, true, 'definitive refusal clears pending for ' + code);
    if(code==='40001'||code==='42501'){
      assert.equal(f.form.hidden,true);
      if(code==='40001'){
        f.button('Обновить состояние').listeners.click(); await flood();
        assert.equal(f.form.hidden,true,'conflict requires a newer revision');
      }
      model=licensedState('org-1','team',3);
      f.button('Обновить состояние').listeners.click(); await flood();
      assert.equal(f.form.hidden,false);
    }
  }
}

{
  // Lost ACK: a malformed read must neither revoke the contour nor forget the request ID.
  let response = freeState('org-1');
  const f = fixture({ handler:name => name.startsWith('get_') ? response : { error:{message:'lost'} } });
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' });
  await f.form.listeners.submit({ preventDefault() {} }); await flood();
  const retry = f.button('Повторить изменение');
  const first = f.writes()[0].params;
  for(const data of [{organization_id:'org-1'}, ...[null,0,1,'false','true',{}].map(contour=>({...freeState('org-1').data,contour}))]){
    response={data};
    retry.listeners.click(); await flood();
    assert.equal(f.panel.hidden,false,'missing or malformed contour must preserve recovery');
    assert.match(f.status(),/не загрузилось/);
    assert.equal(retry.hidden,false);
    assert.equal(f.form.hidden,true);
    assert.equal(f.writes().length,1);
  }
  response=freeState('org-1');
  retry.listeners.click(); await flood();
  assert.equal(f.confirmations.length,1);
  assert.equal(f.writes().length,2);
  assert.equal(f.writes()[1].params,first,'retry uses the original frozen request, including its UUID');
  response={data:{organization_id:'org-1',contour:false}};
  retry.listeners.click(); await flood();
  assert.equal(f.panel.hidden,true);
  assert.equal(retry.hidden,true);
  assert.equal(f.writes().length,2);
}

{
  // A real organization outside the test contour never sees the card and gets no write path.
  let state = { data:{ ...freeState('real-org').data, contour:false } };
  const f = fixture({ handler:() => state });
  await f.controller.setOrganization({ id:'real-org', current_role:'owner' }); await flood();
  assert.equal(f.reads().length, 1); assert.equal(f.panel.hidden, true, 'non-contour organization never sees the tariff card');
  assert.equal(f.status(), '');
  await f.form.listeners.submit({ preventDefault() {} }); await flood();
  f.button('Продлить на месяц').listeners.click(); await flood();
  f.button('Повторить изменение').listeners.click(); await flood();
  assert.equal(f.confirmations.length, 0); assert.equal(f.writes().length, 0, 'non-contour organization cannot start, renew or retry a tariff');
  assert.equal(f.panel.hidden, true);
  // A late contour flag from the server is required on every response: absent contour is not enough.
  state = freeState('real-org'); delete state.data.contour;
  await f.button('Обновить состояние').listeners.click(); await flood();
  assert.match(f.status(), /не загрузилось/);
  assert.equal(f.form.hidden, true, 'a missing contour never enables test actions');
  assert.equal(f.button('Повторить изменение').hidden, true);
  state = licensedState('real-org', 'team', 2, { contour:false, mode:'expired', allowed:true });
  await f.button('Обновить состояние').listeners.click(); await flood();
  assert.equal(f.panel.hidden, true, 'even a returned expired state never renders outside the contour');
  assert.equal(f.writes().length, 0);
}

{
  // A read failure alone does not establish that the account is in the test contour.
  let response = { error:{code:'503'} };
  const f = fixture({ handler:()=>response });
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' });
  assert.equal(f.panel.children[0].textContent,'Состояние тарифа');
  const note = f.panel.children.find(n=>n.attributes.class==='org-plan-license-note');
  assert.equal(note.hidden,true);
  response = freeState('org-1');
  f.button('Обновить состояние').listeners.click(); await flood();
  assert.equal(f.panel.children[0].textContent,'Тариф в тестовом контуре');
  assert.equal(note.hidden,false);
}

{
  // If the original command did not run, retry only after a successful read.
  let response = freeState('org-1');
  const f = fixture({ handler:name => name.startsWith('get_') ? response : { error:{message:'lost'} } });
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' });
  await f.form.listeners.submit({ preventDefault() {} }); await flood();
  const retry = f.button('Повторить изменение');
  response = { error:{code:'503'} };
  retry.listeners.click(); await flood();
  assert.equal(f.writes().length, 1);
  assert.equal(retry.hidden, false);
  response = freeState('org-1');
  retry.listeners.click(); retry.listeners.click(); await flood();
  assert.deepEqual(f.calls.map(c=>c.name.split('_')[0]), ['get','change','get','get','change']);
  assert.deepEqual(f.writes()[1].params, f.writes()[0].params);
}

{
  // Reject partial, stale and cross-scope reads, including after a valid receipt.
  let result = freeState('org-1');
  const f = fixture({ handler:name => name.startsWith('get_') ? result :
    { data:{ok:true,organization_id:'org-1',plan:'master',command:'start',revision:1} } });
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' });
  await f.form.listeners.submit({ preventDefault() {} }); await flood();
  assert.doesNotMatch(f.status(), /обновлён/);
  assert.equal(f.form.hidden, true);
  const read = async value => {
    result = value;
    f.button('Обновить состояние').listeners.click(); await flood();
  };
  await read(licensedState('org-1', 'team', 3));
  assert.match(f.state(), /Команда/);
  for (const bad of [{error:{code:'503'}}, {data:null}, licensedState('other','master',4),
      licensedState('org-1','team',4,{staff_used:-1}), licensedState('org-1','master',2),
      licensedState('org-1','team',4,{until_at:undefined}), licensedState('org-1','team',4,{plans:[]})]) {
    await read(bad);
    assert.match(f.status(), /не загрузилось/);
    assert.equal(f.state(), ''); assert.equal(f.usage(), '');
    assert.equal(f.form.hidden, true); assert.equal(f.button('Продлить на месяц').hidden, true);
    await f.button('Продлить на месяц').listeners.click();
    assert.equal(f.confirmations.length, 1);
  }
  await read(licensedState('org-1', 'business', 4));
  assert.match(f.state(), /Бизнес/);
  assert.equal(f.form.hidden, false);
}

{
  // Cancelled confirmation sends nothing; read-only mode disables every write control.
  const f = fixture({ confirm:false });
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' }); await flood();
  await f.form.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.confirmations.length, 1); assert.equal(f.writes().length, 0, 'cancelled confirmation must not write');
  assert.equal(f.submit.disabled, false);
  f.options.allowed = false; f.select.listeners.change();
  assert.equal(f.submit.disabled, true, 'read-only mode disables submit');
  f.options.allowed = true; f.select.value = 'team'; f.select.listeners.change();
  f.options.allowed = false;
  await f.form.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.status(), 'Изменения сейчас недоступны.'); assert.equal(f.writes().length, 0);
}

{
  // Expired tariff: only renewal is offered; the expired form submit is refused without RPC.
  const expired = { data:{ organization_id:'org-1', contour:true, mode:'expired', plan:'team', plan_title:'Команда', started_on:'2026-11-20', until_at:'2026-12-20',
    revision:2, staff_limit:5, location_limit:1, staff_used:6, locations_used:1, allowed:false, plans:PLANS } };
  let model = expired;
  const f = fixture({ handler:(name) => name === 'get_minuta_org_plan_state_v233' ? model : { data:{ ok:true, organization_id:'org-1', command:'renew', plan:'team', revision:3 } } });
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' }); await flood();
  assert.equal(f.form.hidden, true); assert.equal(f.button('Продлить на месяц').hidden, false);
  assert.match(f.state(), /Срок тарифа «Команда» истёк 2026-12-20\. Продлите тариф, чтобы снова добавлять специалистов и филиалы\./);
  await f.form.listeners.submit({ preventDefault() {} });
  assert.equal(f.status(), 'Срок тарифа истёк: доступно только продление.'); assert.equal(f.writes().length, 0);
  model = licensedState('org-1', 'team', 3);
  await f.button('Продлить на месяц').listeners.click(); await flood();
  assert.equal(f.confirmations.length, 1); assert.match(f.confirmations[0].message, /Продлить тариф «Команда» на месяц/);
  assert.equal(f.writes().length, 1); assert.deepEqual(plain(f.writes()[0].params), { p_organization:'org-1', p_request:'10000000-0000-4000-8000-000000000001', p_command:'renew', p_plan:'team', p_expected_revision:2 });
  assert.match(f.state(), /Тариф «Команда»: с 2026-12-22 до 2027-01-22/);
}

{
  // Licensed tariff below the current composition shows the server warning; role switch invalidates a late read.
  let resolveLate = null;
  const f = fixture({ handler:(name, params) => params.p_organization === 'org-A'
    ? new Promise(resolve => { resolveLate = resolve; })
    : { data:{ ...licensedState('org-B', 'team', 2, { allowed:false, staff_used:7 }).data } } });
  const pending = f.controller.setOrganization({ id:'org-A', current_role:'owner' }); await tick();
  await f.controller.setOrganization({ id:'org-B', current_role:'admin' }); await flood();
  assert.match(f.state(), /Состав организации превышает лимиты тарифа: добавлять специалистов и филиалы нельзя, пока состав не уменьшится или тариф не станет больше\./);
  assert.equal(f.panel.hidden, false);
  const readsBefore = f.reads().length;
  resolveLate(freeState('org-A')); await pending; await flood();
  assert.equal(f.reads().length, readsBefore, 'the late response of the previous scope is ignored');
  assert.match(f.state(), /Тариф «Команда»/);
  await f.controller.setOrganization({ id:'org-B', current_role:'specialist' });
  assert.equal(f.panel.hidden, true, 'demotion hides the card');
}

{
  // Absent migration: the card hides itself and stops calling the server.
  const f = fixture({ handler:() => ({ error:{ code:'PGRST202', message:'Could not find the function public.get_minuta_org_plan_state_v233' } }) });
  await f.controller.setOrganization({ id:'org-1', current_role:'owner' }); await flood();
  assert.equal(f.panel.hidden, true); assert.equal(f.status(), ''); assert.equal(f.calls.length, 1);
  await f.controller.setOrganization({ id:'org-2', current_role:'owner' }); await flood();
  f.button('Обновить состояние').listeners.click(); await flood();
  assert.equal(f.calls.length, 1, 'hidden card never repeats the missing RPC');
}

console.log('Tariff screen: contour-only card, free access, confirmation, frozen retry, refusal codes, renewal, role/scope invalidation, hidden without migration PASS');
