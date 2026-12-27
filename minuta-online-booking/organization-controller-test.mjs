import assert from 'node:assert/strict';

globalThis.window = {};
await import('./organization.js');

const elements = new Map();
function element(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      id,
      hidden: false,
      textContent: '',
      innerHTML: '',
      value: '',
      disabled: false,
      dataset: {},
      closest() { return null; },
      setAttribute() {},
      removeAttribute() {},
      querySelector() { return element(`${id}:child`); },
      addEventListener() {},
      reset() {}
    });
  }
  return elements.get(id);
}

let rpcCalls = 0;
let writes = 0;
let readError = null;
let writeResponse = null;
let rpcPayload = { organizations: [], pending_invitations: [] };
const controller = window.MinutaOrganization.createController({
  db: {
    async rpc(name) {
      if (name === 'update_minuta_organization') {
        writes += 1;
        if (writeResponse) return writeResponse;
        return { data: rpcPayload };
      }
      assert.equal(name, 'get_minuta_workspace');
      rpcCalls += 1;
      return { data: rpcPayload, error: readError };
    }
  },
  $: selector => element(selector.replace(/^#/, '')),
  $$: () => [],
  escapeHtml: value => String(value),
  notify() {},
  requireWrites: () => true,
  getCurrentUser: () => ({ id: 'test-user' }),
  getSessionGeneration: () => 1,
  sessionIsCurrent: () => true,
  applyWriteAvailability() {}
});

controller.reset();
controller.render();
assert.equal(controller.availability, null, 'render must not turn the initial state into an error');
assert.equal(element('organizationLoading').hidden, false, 'initial view must keep loading visible');
assert.equal(element('providerBusinessName').textContent, 'Ваш бизнес', 'до загрузки кабинет должен показывать нейтральное название');
assert.equal(element('editProviderBusinessName').disabled, true, 'редактирование названия должно ждать доступной организации');

await controller.load();
assert.equal(rpcCalls, 1, 'first organization load must call get_minuta_workspace exactly once');
assert.equal(controller.availability, 'error', 'a user without a team must get a handled empty state');
assert.deepEqual(controller.getOrganizations(), [], 'пустой workspace не должен создавать фиктивные организации');
assert.equal(element('organizationUnavailable').querySelector('strong').textContent, 'Нет доступной организации');

rpcPayload = {
  organizations: [
    { id:'demo',name:'Demo',public_slug:'minuta-demo-statistics',current_role:'owner',can_manage:true,locations:[],members:[],invitations:[],audit:[] },
    { id:'work',name:'Рабочая',public_slug:'work',current_role:'owner',can_manage:true,locations:[],members:[],invitations:[],audit:[] }
  ],
  pending_invitations: []
};
await controller.load();
assert.equal(controller.getActiveOrganization()?.id, 'work', 'Рабочая организация должна выбираться вместо demo');
assert.equal(controller.getOrganizations().length, 2, 'Demo должна оставаться доступной для статистики');
assert.doesNotMatch(element('organizationSwitcher').innerHTML, /minuta-demo-statistics|>Demo ·/, 'Demo не должна смешиваться с рабочими организациями в переключателе');
assert.equal(element('providerBusinessName').textContent, 'Рабочая', 'кабинет должен показывать заданное название организации');
assert.equal(element('editProviderBusinessName').disabled, false, 'владелец должен иметь быстрый переход к изменению названия');

rpcPayload = {
  organizations: [
    { id:'auto',name:'Анна — организация',public_slug:'anna',current_role:'owner',can_manage:true,locations:[],members:[],invitations:[],audit:[] }
  ],
  pending_invitations: []
};
await controller.load();
assert.equal(element('providerBusinessName').textContent, 'Ваш бизнес', 'автоматическое техническое название не должно показываться в кабинете');

rpcPayload = {
  organizations: [
    { id:'demo',name:'Demo',public_slug:'minuta-demo-statistics',current_role:'owner',can_manage:true,locations:[],members:[],invitations:[],audit:[] }
  ],
  pending_invitations: []
};
await controller.load();
assert.equal(controller.getActiveOrganization(), null, 'Demo не должна становиться рабочей организацией даже без других организаций');
assert.equal(controller.getOrganizations().length, 1, 'Demo должна оставаться доступной источнику аналитики');
assert.equal(element('organizationWorkspace').hidden, true, 'Рабочие контроллеры должны быть скрыты при наличии только demo');
assert.equal(element('organizationUnavailable').hidden, false, 'Пользователь должен увидеть безопасное объяснение отсутствия рабочей организации');

const team = { id:'org', name:'Team', current_role:'owner', can_manage:true, members:[], locations:[] };
readError = { code:'PGRST202' };
await controller.load();
assert.equal(element('organizationUnavailable').querySelector('strong').textContent, 'Раздел пока не активирован');
readError = null;
for (const invalid of [
  { organizations:[null] },
  { organizations:[{}] },
  { workspace:{ organizations:[team, null] } },
  { organizations:[team], pending_invitations:[null] },
  ...['locations','members','invitations','audit'].map(key => ({ organizations:[{ ...team, [key]:[null] }] }))
]) {
  rpcPayload = { organizations:[team] };
  assert.equal((await controller.load()).ok, true);
  rpcPayload = invalid;
  assert.equal((await controller.load()).ok, false);
  assert.equal(controller.getActiveOrganization(), null);
  assert.equal(element('organizationLoading').hidden, true);
  assert.equal(element('organizationWorkspace').hidden, true);
  assert.equal(element('organizationUnavailable').hidden, false);
  assert.equal(element('organizationUnavailable').querySelector('strong').textContent, 'Не удалось загрузить организацию');
}

const events = {};
globalThis.document = { addEventListener(name, fn) { events[name] = fn; } };
controller.bind();
const submit = () => events.submit({ target:element('organizationForm'), preventDefault() {} });
rpcPayload = { organizations:[team] };
await controller.load();
element('organizationName').value = 'New';
rpcPayload = { workspace:{ organizations:[{ ...team, name:'New' }, null] } };
await submit();
assert.equal(controller.getActiveOrganization().name, 'Team');
assert.match(element('organizationError').textContent, /подтвердить сохранение/);
await submit();
assert.equal(writes, 1, 'An unconfirmed write needs a read before retry');
rpcPayload = { organizations:[{ ...team, name:'New' }] };
await controller.load();
assert.equal(controller.getActiveOrganization().name, 'New');
assert.equal(writes, 1, 'A read must not replay a write');

// A malformed response must not expose any organization or unlock a second write.
const snapshot = { organizations:[team] };
for (const bad of [
  { members:[{}] }, { members:[{ display_name:null }] }, { members:[{ display_name:42 }] },
  { current_role:'specialist', can_manage:'false' }
]) {
  const other = { ...team, id:'other', name:'B', ...bad };
  for (const organizations of [[other], [team, other]]) {
    rpcPayload = snapshot;
    assert.equal((await controller.load()).ok, true);
    rpcPayload = { workspace:{ organizations } };
    assert.equal((await controller.load()).ok, false);
    assert.equal(controller.getActiveOrganization(), null);
    assert.equal(element('organizationWorkspace').hidden, true);
    assert.equal(element('organizationName').disabled, true);
    assert.notEqual(element('organizationTitle').textContent, 'B');
  }
}
for (const [error, unsupported, retry] of [
  [{ code:'42883' }, true, false],
  [{ code:'42501', message:'permission denied for function get_minuta_workspace' }, false, false],
  [{ code:'57014', message:'statement timeout', details:'get_minuta_workspace' }, false, true]
]) {
  rpcPayload = snapshot;
  assert.equal((await controller.load()).ok, true);
  readError = error;
  assert.equal((await controller.load()).unsupported, unsupported);
  assert.equal(controller.getActiveOrganization(), null);
  assert.equal(element('organizationOverviewSection').dataset.retryWorkspace, String(retry));
  assert.equal(element('organizationUnavailable').querySelector('strong').textContent,
    unsupported ? 'Раздел пока не активирован' : 'Не удалось загрузить организацию');
  readError = null;
}
for (const failure of [
  ...[{}, { display_name:null }, { display_name:42 }].map(member => ({
    data:{ workspace:{ organizations:[{ ...team, name:'B', members:[member] }] } }
  })),
  { status:0, data:null, error:{ code:'', message:'TypeError: Load failed' } }
]) {
  rpcPayload = snapshot;
  await controller.load();
  const before = writes;
  element('organizationName').value = 'B';
  writeResponse = failure;
  await submit();
  await submit();
  assert.equal(writes, before + 1);
  assert.equal(controller.getActiveOrganization().name, 'Team');
  assert.match(element('organizationError').textContent, /подтвердить сохранение/);
  rpcPayload = { organizations:[{ ...team, members:[{}] }] };
  assert.equal((await controller.load()).ok, false);
  await submit();
  assert.equal(writes, before + 1);
  rpcPayload = snapshot;
  assert.equal((await controller.load()).ok, true);
  writeResponse = { status:400, error:{ code:'22023', message:'organization_name_invalid' } };
  await submit();
  assert.equal(writes, before + 2);
  writeResponse = null;
  rpcPayload = { organizations:[{ ...team, name:'Corrected', members:[{ display_name:'Анна' }] }] };
  await submit();
  assert.equal(writes, before + 3);
  assert.equal(controller.getActiveOrganization().name, 'Corrected');
}
console.log('organization controller runtime test: OK');
