import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../journal-app-developer-ui.js', import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
const tick = () => new Promise(resolve => setImmediate(resolve));
const flood = async () => { for (let i = 0; i < 12; i += 1) await tick(); };
function load(changes) {
  const context = vm.createContext({ window:{MinutaJournalAppsUI:changes}, URL });
  vm.runInContext(source, context);
  return context.window.MinutaJournalAppsDeveloperUI;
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
const DEV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APP = { id:'app-1', title:'Тестовый инструмент', url:'https://app.invalid/view', origin:'https://app.invalid', slots:['journal'], enabled:true };
function fixture(opt = {}) {
  const options = { allowed:true, confirm:true, handler:null, ...opt };
  const api = load(options.changes), doc = makeDoc(), calls = [], confirmations = [];
  let scope = { organizationId:'A', userId:'owner', generation:1, role:'owner' };
  const db = { async rpc(name, params) { calls.push({ name, params }); if (options.handler) return options.handler(name, params); throw Error('Unexpected RPC ' + name); } };
  const aHost = doc.createElement('div'), rHost = doc.createElement('div');
  const assignments = api.createAssignments({ db, container:aHost, getScope:() => scope, requireWrites:() => options.allowed,
    requestConfirmation: async o => { confirmations.push(o); return typeof options.confirm === 'function' ? options.confirm(o) : options.confirm; } });
  const report = api.createReport({ db, container:rHost, getScope:() => scope });
  const aPanel = aHost.children[0], rPanel = rHost.children[0];
  const aForm = aPanel.children.find(n => n.tag === 'form'), aSelect = aForm.children[0].children[0], aInput = aForm.children[1].children[0], aSubmit = aForm.children[2];
  const aList = aPanel.children.find(n => n.tag === 'div'), rList = rPanel.children.find(n => n.tag === 'div');
  const aStatus = () => aPanel.children.find(n => n.attributes.role === 'status').textContent;
  const rStatus = () => rPanel.children.find(n => n.attributes.role === 'status').textContent;
  const buttonIn = (panel, text) => panel.children.find(n => n.tag === 'button' && n.textContent === text);
  const of = name => calls.filter(c => c.name === name);
  return { calls, confirmations, options, assignments, report, aPanel, rPanel, aForm, aSelect, aInput, aSubmit, aList, rList, aStatus, rStatus,
    aReload:buttonIn(aPanel, 'Обновить'), rReload:buttonIn(rPanel, 'Обновить'), of, setScope(next) { scope = { ...scope, ...next }; } };
}

{
  // Absent migration: one shared probe, both panels stay hidden and the server is never asked again.
  const f = fixture({ handler:() => ({ error:{ code:'PGRST202', message:'Could not find the function public.get_minuta_journal_app_developer_reports_v234' } }) });
  assert.equal(f.aPanel.hidden, true); assert.equal(f.rPanel.hidden, true); assert.equal(f.calls.length, 0, 'panels stay silent until a scope is set');
  f.assignments.setContext(); f.report.setContext(); await flood();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].name, 'get_minuta_journal_app_developer_reports_v234');
  assert.equal(f.aPanel.hidden, true); assert.equal(f.rPanel.hidden, true); assert.equal(f.aStatus(), ''); assert.equal(f.rStatus(), '');
  f.setScope({ organizationId:'B', generation:2 }); f.assignments.setContext(); f.report.setContext(); await flood();
  f.aReload.listeners.click(); f.rReload.listeners.click(); await flood();
  assert.equal(f.calls.length, 1, 'hidden panels never repeat the missing RPC');
}

{
  // Owner: lists own apps, assigns by UUID after confirmation, sees origin drift, revokes.
  let developers = [];
  const f = fixture({ handler(name, params) {
    if (name === 'get_minuta_journal_app_developer_reports_v234') return { data:{ apps:[] } };
    if (name === 'get_minuta_journal_apps_v209') return { data:{ organization_id:'A', can_manage:true, apps:[APP] } };
    if (name === 'list_minuta_journal_app_developers_v234') return { data:{ app_id:params.p_app, organization_id:'A', origin:APP.origin, developers } };
    if (name === 'assign_minuta_journal_app_developer_v234') {
      developers = [{ developer:params.p_developer, origin:APP.origin, origin_matches:true, assigned_at:'2026-12-22T10:00:00Z' }];
      return { data:{ ok:true, app_id:params.p_app, organization_id:params.p_organization, developer:params.p_developer, origin:APP.origin } };
    }
    if (name === 'revoke_minuta_journal_app_developer_v234') {
      const removed = developers.some(d => d.developer === params.p_developer);
      developers = developers.filter(d => d.developer !== params.p_developer);
      return { data:{ ok:true, app_id:params.p_app, developer:params.p_developer, removed } };
    }
    throw Error('Unexpected RPC ' + name);
  } });
  f.assignments.setContext(); await flood();
  assert.deepEqual(f.calls.map(c => c.name), ['get_minuta_journal_app_developer_reports_v234', 'get_minuta_journal_apps_v209', 'list_minuta_journal_app_developers_v234']);
  assert.deepEqual(plain(f.of('list_minuta_journal_app_developers_v234')[0].params), { p_organization:'A', p_app:'app-1' });
  assert.equal(f.aPanel.hidden, false); assert.equal(f.aSelect.children.length, 1); assert.equal(f.aSelect.value, 'app-1');
  assert.equal(f.aList.children[1].textContent, 'Разработчик пока не назначен. Отчёт видит только назначенный пользователь.');
  assert.equal(f.rPanel.hidden, true, 'the owner without developer assignments gets no report panel');

  f.aInput.value = 'not-a-uuid';
  await f.aForm.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.aStatus(), 'Укажите ID пользователя в формате UUID.'); assert.equal(f.confirmations.length, 0); assert.equal(f.of('assign_minuta_journal_app_developer_v234').length, 0);

  f.aInput.value = '  ' + DEV.toUpperCase() + '  '; f.options.confirm = false;
  await f.aForm.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.confirmations.length, 1); assert.equal(f.confirmations[0].title, 'Назначить разработчика?'); assert.match(f.confirmations[0].message, new RegExp(DEV));
  assert.equal(f.of('assign_minuta_journal_app_developer_v234').length, 0, 'cancelled confirmation must not write');
  assert.equal(f.aSubmit.disabled, false);

  f.options.confirm = true;
  await f.aForm.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.confirmations.length, 2);
  assert.equal(f.of('assign_minuta_journal_app_developer_v234').length, 1);
  assert.deepEqual(plain(f.of('assign_minuta_journal_app_developer_v234')[0].params), { p_organization:'A', p_app:'app-1', p_developer:DEV });
  assert.equal(f.aStatus(), 'Разработчик назначен.'); assert.equal(f.aInput.value, '');
  let row = f.aList.children.find(n => n.tag === 'article');
  assert.equal(row.children[0].textContent, `${DEV} · 2026-12-22 · адрес совпадает`); assert.equal(row.children[1].textContent, 'Отозвать');

  developers = [{ developer:DEV, origin:'https://old.invalid', origin_matches:false, assigned_at:'2026-12-22T10:00:00Z' }];
  f.aSelect.listeners.change(); await flood();
  row = f.aList.children.find(n => n.tag === 'article');
  assert.match(row.children[0].textContent, /адрес изменился — назначьте заново/);

  developers = [{ developer:DEV, origin:APP.origin, origin_matches:true, assigned_at:'2026-12-22T10:00:00Z' }];
  f.aReload.listeners.click(); await flood();
  row = f.aList.children.find(n => n.tag === 'article'); assert.equal(row.children[0].textContent, `${DEV} · 2026-12-22 · адрес совпадает`);
  await row.children[1].listeners.click(); await flood();
  assert.equal(f.confirmations.at(-1).title, 'Отозвать доступ разработчика?');
  assert.equal(f.of('revoke_minuta_journal_app_developer_v234').length, 1);
  assert.deepEqual(plain(f.of('revoke_minuta_journal_app_developer_v234')[0].params), { p_organization:'A', p_app:'app-1', p_developer:DEV });
  assert.equal(f.aStatus(), 'Доступ разработчика отозван.');
  assert.equal(f.aList.children[1].textContent, 'Разработчик пока не назначен. Отчёт видит только назначенный пользователь.');
}

{
  // Refusals, transport loss, mismatched receipt and read-only mode never claim success.
  let response = null;
  const f = fixture({ handler(name) {
    if (name === 'get_minuta_journal_app_developer_reports_v234') return { data:{ apps:[] } };
    if (name === 'get_minuta_journal_apps_v209') return { data:{ organization_id:'A', can_manage:true, apps:[APP] } };
    if (name === 'list_minuta_journal_app_developers_v234') return { data:{ app_id:'app-1', organization_id:'A', origin:APP.origin, developers:[] } };
    if (name === 'assign_minuta_journal_app_developer_v234') return response;
    throw Error('Unexpected RPC ' + name);
  } });
  f.assignments.setContext(); await flood();
  for (const [next, text] of [
    [{ error:{ code:'42501', message:'integration_access_denied' } }, 'Недостаточно прав: назначить разработчика может только владелец или администратор.'],
    [{ error:{ code:'22023', message:'invalid_journal_developer' } }, 'Проверьте приложение и ID пользователя (UUID).'],
    [{ error:{ message:'transport' } }, 'Действие не подтверждено. Повторите его.'],
    [{ data:{ ok:true, app_id:'app-1', organization_id:'A', developer:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } }, 'Действие не подтверждено. Повторите его.']
  ]) {
    response = next; f.aInput.value = DEV;
    await f.aForm.listeners.submit({ preventDefault() {} }); await flood();
    assert.equal(f.aStatus(), text);
  }
  f.options.allowed = false; f.aSelect.listeners.change(); await flood();
  assert.equal(f.aSubmit.disabled, true, 'read-only mode disables the assign button'); assert.equal(f.aInput.disabled, true);
  const before = f.of('assign_minuta_journal_app_developer_v234').length;
  f.aInput.value = DEV;
  await f.aForm.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.aStatus(), 'Изменения сейчас недоступны.'); assert.equal(f.of('assign_minuta_journal_app_developer_v234').length, before);
}

{
  // Developer report: only ready apps show a form, bad period is local, server numbers are shown verbatim.
  const reports = [
    { app_id:'app-1', organization_id:'A', title:'Тестовый инструмент', origin:'https://app.invalid', link_origin:'https://app.invalid', origin_matches:true },
    { app_id:'app-2', organization_id:'A', title:'Переехавший инструмент', origin:'https://moved.invalid', link_origin:'https://old.invalid', origin_matches:false }
  ];
  let stats = null;
  const f = fixture({ handler(name) {
    if (name === 'get_minuta_journal_app_developer_reports_v234') return { data:{ apps:reports } };
    if (name === 'get_minuta_journal_app_stats_v234') return stats;
    throw Error('Unexpected RPC ' + name);
  } });
  f.report.setContext(); await flood();
  assert.equal(f.rPanel.hidden, false); assert.equal(f.rList.children.length, 2);
  const first = f.rList.children[0], form = first.children.find(n => n.tag === 'form');
  assert.equal(first.children[0].textContent, 'Тестовый инструмент');
  const from = form.children[0].children[0], to = form.children[1].children[0], submit = form.children[2], result = form.children[3];
  assert.match(from.attributes.value, /^\d{4}-\d{2}-\d{2}$/); assert.equal(from.attributes.type, 'date');
  const second = f.rList.children[1];
  assert.equal(second.children.find(n => n.tag === 'form'), undefined, 'mismatched origin has no report form');
  assert.equal(second.children[2].textContent, 'Адрес приложения изменился. Попросите владельца организации заново назначить разработчика.');

  from.value = '2026-12-22'; to.value = '2026-12-01';
  await form.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(result.textContent, 'Проверьте период: последний день не может быть раньше первого.');
  assert.equal(f.of('get_minuta_journal_app_stats_v234').length, 0, 'invalid period must not call the server');

  from.value = '2026-12-01'; to.value = '2026-12-22';
  stats = { data:{ app_id:'app-1', organization_id:'A', first_day:'2026-12-01', last_day:'2026-12-22', installs:2, uses:3, errors:1 } };
  await form.listeners.submit({ preventDefault() {} }); await flood();
  assert.deepEqual(plain(f.of('get_minuta_journal_app_stats_v234')[0].params), { p_app:'app-1', p_first_day:'2026-12-01', p_last_day:'2026-12-22' });
  assert.equal(result.textContent, 'За период 2026-12-01 — 2026-12-22: установок — 2, использований — 3, ошибок — 1. Открытие приложения использованием не считается.');
  assert.equal(submit.disabled, false);
  for (const [next, text] of [
    [{ error:{ code:'42501', message:'app_access_denied' } }, 'Доступ к отчёту не подтверждён. Обратитесь к владельцу организации.'],
    [{ error:{ code:'22023', message:'invalid_period' } }, 'Проверьте период: последний день не может быть раньше первого.'],
    [{ error:{ message:'transport' } }, 'Отчёт не загрузился. Повторите.'],
    [{ data:{ app_id:'app-2', organization_id:'A', installs:1, uses:1, errors:0 } }, 'Отчёт не загрузился. Повторите.']
  ]) {
    stats = next;
    await form.listeners.submit({ preventDefault() {} }); await flood();
    assert.equal(result.textContent, text);
  }
}

{
  // Assignment change clears the report cache; scope switch reloads both panels; destroy removes them.
  let linked = [], org = 'A';
  const f = fixture({ handler(name, params) {
    if (name === 'get_minuta_journal_app_developer_reports_v234') return { data:{ apps:org === 'B'
      ? [{ app_id:'b-app', organization_id:'B', title:'B', origin:'https://b.invalid', link_origin:'https://b.invalid', origin_matches:true }]
      : linked } };
    if (name === 'get_minuta_journal_apps_v209') return { data:{ organization_id:params.p_organization, can_manage:true, apps:org === 'B' ? [] : [APP] } };
    if (name === 'list_minuta_journal_app_developers_v234') return { data:{ app_id:'app-1', organization_id:'A', origin:APP.origin, developers:[] } };
    if (name === 'assign_minuta_journal_app_developer_v234') {
      linked = [{ app_id:'app-1', organization_id:'A', title:APP.title, origin:APP.origin, link_origin:APP.origin, origin_matches:true }];
      return { data:{ ok:true, app_id:'app-1', organization_id:'A', developer:params.p_developer } };
    }
    throw Error('Unexpected RPC ' + name);
  } });
  f.assignments.setContext(); f.report.setContext(); await flood();
  assert.equal(f.rPanel.hidden, true, 'no report until an explicit assignment exists');
  f.aInput.value = DEV;
  await f.aForm.listeners.submit({ preventDefault() {} }); await flood();
  assert.equal(f.of('get_minuta_journal_app_developer_reports_v234').length, 2, 'assignment change refreshes the developer report');
  assert.equal(f.rPanel.hidden, false); assert.equal(f.rList.children[0].children[0].textContent, APP.title);

  org = 'B'; f.setScope({ organizationId:'B' }); f.assignments.setContext(); f.report.setContext(); await flood();
  assert.equal(f.aStatus(), 'Сначала сохраните приложение в журнале или визите.');
  assert.equal(f.rPanel.hidden, false); assert.equal(f.rList.children.length, 1); assert.equal(f.rList.children[0].children[0].textContent, 'B');
  f.assignments.destroy(); f.report.destroy();
  assert.equal(f.aPanel.removed, true); assert.equal(f.rPanel.removed, true);
}

{
  const f=fixture({handler(name,p){
    if(name==='get_minuta_journal_app_developer_reports_v234')return {data:{apps:[]}};
    if(name==='get_minuta_journal_apps_v209')return {data:{organization_id:'A',can_manage:true,apps:[APP,{...APP,id:'app-2'}]}};
    if(name==='list_minuta_journal_app_developers_v234')return p.p_app==='app-2'?{error:{code:'57014'}}:
      {data:{organization_id:'A',app_id:APP.id,developers:[{developer:DEV,origin_matches:true}]}};
    throw Error(name);
  }});
  f.assignments.setContext();await flood();
  const revoke=f.aList.children.find(x=>x.tag==='article').children[1];
  f.aInput.value=DEV;
  f.aSelect.value='app-2';f.aSelect.listeners.change();
  assert.equal(f.aList.children.length,0);
  await flood();
  assert.match(f.aStatus(),/не загрузились/);
  assert.equal(f.aInput.value,'');assert.equal(f.aSubmit.disabled,true);
  await revoke.listeners.click();f.aInput.value=DEV;
  await f.aForm.listeners.submit({preventDefault(){}});await flood();
  assert.equal(f.confirmations.length,0);
  f.aSelect.value=APP.id;f.aSelect.listeners.change();await flood();
  assert.equal(f.aSubmit.disabled,false);
}

console.log('Developer screen: hidden without migration, owner assign/revoke with confirmation and origin drift, refusals, scoped report with local period check, cache refresh and scope invalidation PASS');

{
  let listener,finish,read=0;
  const f=fixture({changes:{onChange(fn){listener=fn;return ()=>{listener=null;};}},handler(name,p){
    if(name==='get_minuta_journal_app_developer_reports_v234')return {data:{apps:[]}};
    if(name==='get_minuta_journal_apps_v209'){
      if(++read===1)return new Promise(resolve=>{finish=resolve;});
      return {data:{organization_id:'A',apps:[{...APP,title:'Новое название'}]}};
    }
    if(name==='list_minuta_journal_app_developers_v234')return {data:{organization_id:'A',app_id:p.p_app,origin:APP.origin,developers:[]}};
    throw Error(name);
  }});
  f.assignments.setContext();await flood();
  listener();listener();finish({data:{organization_id:'A',apps:[APP]}});await flood();
  assert.equal(read,2);
  assert.match(f.aSelect.children[0].textContent,/Новое название/);
  assert.match(f.aList.children[0].textContent,/Новое название/);
  f.assignments.destroy();assert.equal(listener,null);
}
