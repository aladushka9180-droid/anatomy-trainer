(function () {
'use strict';

function uuid() {
if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
const bytes = crypto.getRandomValues(new Uint8Array(16));
bytes[6] = (bytes[6] & 15) | 64;
bytes[8] = (bytes[8] & 63) | 128;
const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

function localIso(date) {
return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function missingRpc(error, name) {
const text = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`;
return /PGRST202|42883/i.test(text) || new RegExp(`function\\s+[^\\n]*${name}[^\\n]*does not exist`, 'i').test(text);
}

function createController(options) {
const { db, $, escapeHtml, notify, requireWrites, getCurrentUser, getSessionGeneration, sessionIsCurrent, applyWriteAvailability, onCreated } = options;
const { normalizePhone = String, phoneMoveLocked } = options;
let organization = null;
let client = null;
let workspace = null;
let availability = null;
let revision = 0;
let settingsSaveTimer = null;
let queuedSettings = null;
let settingsRevision = 0;
let actor = null;
let generationAtOpen = null;
let requestId = uuid();
let bound = false;

// Never rebuild an unresolved RPC from editable fields or refreshed client metadata.
// Memory only. A different session must never inherit a prior operator's requests.
const pendingBatches = new Map();
function batchScope() {
return JSON.stringify([organization?.id, organization?.current_role, client?.phone, client?.clientAccountId || '']);
}

// Like v134's identity lock, check both ends by operator and canonical phone.
// Only the existence of a reservation crosses organization boundaries.
function hasPendingForPhone(phone,userId,generation) {
if (actor !== userId || generationAtOpen !== generation || !sessionIsCurrent(userId,generation)) return false;
const key = normalizePhone(phone);
if (!key) return false;
for (const pending of pendingBatches.values()) {
if (pending.phone === key || normalizePhone(pending.args.p_client_phone) === key) return true;
}
return false;
}

function newDraftIdentity() {
if (pendingBatches.has(batchScope())) return;
requestId = uuid();
$('#batchBookingRows')?.querySelectorAll('[data-batch-row]').forEach(row => { row.dataset.requestId = uuid(); });
}

function dateAfter(days) {
const date = new Date();
date.setDate(date.getDate() + days);
return localIso(date);
}

function rowMarkup(position, item = {}) {
const date = item.date || dateAfter(position * 7);
return `<div class="batch-booking-row" data-batch-row data-request-id="${escapeHtml(item.request_id || uuid())}">
        <span class="batch-booking-number" aria-hidden="true">${position}</span>
        <label>Дата<input type="date" data-batch-date min="${escapeHtml(localIso(new Date()))}" value="${escapeHtml(date)}" required></label>
        <label>Время<input type="time" data-batch-time value="${escapeHtml(String(item.time || '10:00').slice(0,5))}" required></label>
        <label class="batch-booking-comment">Комментарий к визиту<input type="text" data-batch-comment maxlength="500" value="${escapeHtml(item.comment || '')}" placeholder="Необязательно"></label>
        <button type="button" class="batch-booking-remove" data-remove-batch-row aria-label="Удалить дату">×</button>
      </div>`;
}

function renumberRows() {
const rows = [...$('#batchBookingRows').querySelectorAll('[data-batch-row]')];
rows.forEach((row, index) => { row.querySelector('.batch-booking-number').textContent = String(index + 1); });
rows.forEach(row => { row.querySelector('[data-remove-batch-row]').disabled = rows.length <= 2; });
$('#batchBookingCount').textContent = `${rows.length} из ${Number(workspace?.max_items || 12)}`;
$('#addBatchBookingRow').disabled = rows.length >= Number(workspace?.max_items || 12);
applyWriteAvailability?.();
}

function resetRows() {
const holder = $('#batchBookingRows');
if (!holder) return;
holder.innerHTML = rowMarkup(1) + rowMarkup(2);
requestId = uuid();
renumberRows();
}

function renderRecent() {
const holder = $('#batchBookingRecentList');
if (!holder) return;
const batches = Array.isArray(workspace?.recent_batches) ? workspace.recent_batches : [];
holder.innerHTML = batches.length ? batches.map(batch => {
const created = new Date(batch.created_at).toLocaleString('ru-RU', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });
const items = Array.isArray(batch.items) ? batch.items : [];
return `<article class="batch-booking-history"><div><strong>${escapeHtml(batch.client_name)}</strong><small>${escapeHtml(created)} · ${Number(batch.item_count || items.length)} записей</small></div><ul>${items.map(item => `<li>${escapeHtml(new Date(`${item.date}T12:00:00`).toLocaleDateString('ru-RU',{day:'numeric',month:'short'}))}, ${escapeHtml(String(item.time).slice(0,5))}${item.comment ? ` — ${escapeHtml(item.comment)}` : ''}</li>`).join('')}</ul></article>`;
}).join('') : '<p class="batch-booking-empty">Пакетов пока нет.</p>';
}

function render() {
const settings = $('#batchBookingSettingsCard');
const composer = $('#batchBookingComposer');
if (!settings || !composer) return;
const supported = Boolean(organization && ['loading','ready','error'].includes(availability));
settings.hidden = !supported;
const settingsNav = $('#batchBookingSettingsNav');
if (settingsNav) settingsNav.hidden = !supported;
composer.hidden = !(supported && availability === 'ready' && workspace?.enabled && client);
if (!supported) return;
const loading = availability === 'loading';
const enabled = queuedSettings?.p_enabled ?? (workspace?.enabled === true);
$('#batchBookingsEnabled').checked = enabled;
$('#batchBookingsEnabled').disabled = loading || workspace?.current_role !== 'owner';
$('#batchBookingsMaxItems').value = String(queuedSettings?.p_max_items ?? workspace?.max_items ?? 12);
$('#batchBookingsMaxItems').disabled = loading || workspace?.current_role !== 'owner' || !enabled;
const saveStatus = $('#batchBookingSaveStatus');
if (saveStatus) saveStatus.textContent = loading ? 'Загружаем настройки…'
: workspace?.current_role !== 'owner' ? 'Изменять настройки может только владелец'
: queuedSettings ? 'Ожидает сохранения…' : 'Изменения сохраняются автоматически';
$('#batchBookingSettingNote').textContent = loading ? 'Проверяем доступность…'
: availability === 'error' ? 'Не удалось загрузить пакетные записи. Обычные записи продолжают работать.'
: enabled ? 'Можно создавать несколько визитов на произвольные даты одной атомарной операцией.'
: 'Функция выключена. Обычные и повторяющиеся записи не изменяются.';
if (availability !== 'ready') return;
const locations = Array.isArray(workspace.locations) ? workspace.locations : [];
const services = Array.isArray(workspace.services) ? workspace.services : [];
const locationSelect = $('#batchBookingLocation');
const serviceSelect = $('#batchBookingService');
const pending = pendingBatches.get(batchScope());
const previousLocation = locationSelect.value || pending?.args.p_location;
const previousService = serviceSelect.value || pending?.args.p_service;
locationSelect.innerHTML = locations.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
serviceSelect.innerHTML = services.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)} · ${escapeHtml(item.performer_name)} · ${Number(item.duration_minutes)} мин</option>`).join('');
if (locations.some(item => item.id === previousLocation)) locationSelect.value = previousLocation;
if (services.some(item => item.id === previousService)) serviceSelect.value = previousService;
const submit = $('#createBatchBookings');
submit.disabled = Boolean(submit.dataset.batchRequestId) || !locations.length || !services.length;
if (!$('#batchBookingRows').children.length) resetRows();
else renumberRows();
renderRecent();
}

function forgetOrganizationRequests(id, keepRole) {
for (const [scope,pending] of pendingBatches) {
if (pending.args.p_organization === id && (!keepRole || pending.role !== keepRole)) pendingBatches.delete(scope);
}
}

async function load() {
const userId = getCurrentUser()?.id;
const generation = getSessionGeneration();
const currentRevision = ++revision;
if (!userId || !organization?.id) return { ok:false, optional:true };
availability = 'loading';
render();
let reply;
try { reply = await db.rpc('get_minuta_batch_booking_workspace', { p_organization:organization.id }); }
catch (error) { reply = { error }; }
const { data, error } = reply || { error:new Error('missing_workspace') };
if (!sessionIsCurrent(userId,generation) || currentRevision !== revision) return { ok:false, optional:true, stale:true };
const wrongOrg = data?.organization_id != null && data.organization_id !== organization.id;
const changedRole = data?.current_role && data.current_role !== organization.current_role;
if (error || wrongOrg || !data?.current_role || changedRole) {
const denied = [401,403].includes(reply?.status) || ['42501','PGRST301','PGRST302','PGRST303'].includes(error?.code);
if (denied || (!wrongOrg && changedRole)) {
forgetOrganizationRequests(organization.id);
resetClientDraft();
}
queuedSettings = null;
workspace = null;
availability = missingRpc(error,'get_minuta_batch_booking_workspace') ? 'unsupported' : 'error';
render();
return { ok:false, optional:true, unsupported:availability === 'unsupported' };
}
workspace = data || {};
if (workspace.current_role !== 'owner') queuedSettings = null;
availability = 'ready';
if (pendingBatches.get(batchScope())?.restoreAfterRead) resetClientDraft();
render();
// If a refresh outlasted the debounce, only the current owner can finish its saved intent.
if (queuedSettings && settingsSaveTimer === null) void saveSettings();
return { ok:true, optional:true };
}

function resetClientDraft() {
$('#batchBookingComment').value = '';
$('#batchBookingResult').hidden = true;
$('#batchBookingResult').innerHTML = '';
$('#batchBookingError').hidden = true;
$('#batchBookingError').textContent = '';
const button = $('#createBatchBookings');
delete button.dataset.batchRequestId;
button.textContent = 'Создать весь пакет';
const pending = pendingBatches.get(batchScope());
if (!pending || !sessionIsCurrent(actor,generationAtOpen)) return resetRows();
// A client can be selected before the batch workspace confirms membership.
pending.restoreAfterRead = availability !== 'ready';
if (pending.restoreAfterRead) return resetRows();
const { args, busy } = pending;
requestId = args.p_request_id;
$('#batchBookingComment').value = args.p_comment;
$('#batchBookingRows').innerHTML = args.p_items.map((item, i) => rowMarkup(i+1, item)).join('');
$('#batchBookingLocation').value = args.p_location;
$('#batchBookingService').value = args.p_service;
if (busy) {
button.dataset.batchRequestId = requestId;
button.textContent = 'Проверяем все окна…';
} else showUnconfirmed();
}

function setOrganization(next) {
const userId = getCurrentUser()?.id;
const generation = getSessionGeneration();
const sessionChanged = actor !== userId || generationAtOpen !== generation;
const changed = next?.id !== organization?.id || next?.current_role !== organization?.current_role || sessionChanged;
// organization.js sets this marker synchronously before emitting null. A later
// denial/reset can also emit null, so process it even when the scope is unchanged.
const temporary = !next && $('#organizationOverviewSection')?.dataset?.retryWorkspace === 'true';
if (sessionChanged || !userId || (!next && !temporary)) pendingBatches.clear();
else if (next) forgetOrganizationRequests(next.id, next.current_role);
organization = next || null;
if (changed) {
queuedSettings = null;
actor = userId;
generationAtOpen = generation;
clearTimeout(settingsSaveTimer);
settingsRevision += 1;
linkPanel?.remove();
linkPanel = null;
workspace = null;
availability = null;
$('#batchBookingRecentList').innerHTML = '';
$('#batchBookingLocation').innerHTML = '';
$('#batchBookingService').innerHTML = '';
client = null;
$('#batchBookingClientName').textContent = 'Клиент';
resetClientDraft();
render();
}
if (!organization) {
revision += 1;
return render();
}
load();
}

function setClient(next) {
const changed = (next?.phone || '') !== (client?.phone || '')
|| (next?.clientAccountId || '') !== (client?.clientAccountId || '');
client = next || null;
if (changed) resetClientDraft();
$('#batchBookingClientName').textContent = client?.name || 'Клиент';
render();
}

function settingsValues() {
return {
p_organization:organization?.id,
p_enabled:$('#batchBookingsEnabled').checked,
p_max_items:Number($('#batchBookingsMaxItems').value)
};
}

async function saveSettings(event) {
event?.preventDefault();
clearTimeout(settingsSaveTimer);
settingsSaveTimer = null;
if (!event && availability === 'loading') return;
const values = event ? settingsValues() : queuedSettings;
queuedSettings = null;
if (!values || values.p_organization !== organization?.id) return;
if (!requireWrites() || !organization || workspace?.current_role !== 'owner'
|| availability !== 'ready' || !sessionIsCurrent(actor, generationAtOpen)) return;
const attempt = ++settingsRevision;
const current = () => attempt === settingsRevision && sessionIsCurrent(actor, generationAtOpen);
const enabledInput = $('#batchBookingsEnabled');
const maxItemsInput = $('#batchBookingsMaxItems');
if (!maxItemsInput.reportValidity()) return;
const saveStatus = $('#batchBookingSaveStatus');
enabledInput.disabled = true;
maxItemsInput.disabled = true;
if (saveStatus) saveStatus.textContent = 'Сохраняем…';
let reply;
try {
reply = await db.rpc('set_minuta_batch_bookings_enabled', values);
} catch (error) { reply = { error }; }
if (!current()) return;
const error = reply?.error || !reply;
enabledInput.disabled = false;
maxItemsInput.disabled = !enabledInput.checked;
if (error) {
if (saveStatus) saveStatus.textContent = 'Не удалось сохранить — повторите изменение';
notify('Не удалось сохранить пакетные записи');
return;
}
const refreshed = await load();
if (current() && refreshed.ok && saveStatus) saveStatus.textContent = 'Сохранено автоматически';
}

function scheduleSettingsSave() {
clearTimeout(settingsSaveTimer);
queuedSettings = settingsValues();
settingsRevision += 1;
const saveStatus = $('#batchBookingSaveStatus');
if (saveStatus) saveStatus.textContent = 'Ожидает сохранения…';
settingsSaveTimer = setTimeout(() => saveSettings(), 350);
}

function addRow() {
const holder = $('#batchBookingRows');
const count = holder.querySelectorAll('[data-batch-row]').length;
if (count >= Number(workspace?.max_items || 12)) return;
holder.insertAdjacentHTML('beforeend',rowMarkup(count + 1));
newDraftIdentity();
renumberRows();
}

function rejectionMessage(error, retry) {
const reason = error?.message || '';
if (error?.status === 0 || error?.code === '') return '';
if (!retry && /^invalid_batch_booking(_item)?$/.test(error?.message)) return 'Проверьте данные клиента, даты и комментарии пакета.';
if (/^batch_booking_(location|service)_denied$/i.test(reason)) return 'Проверьте доступность филиала и услуги.';
if (/^((batch_)?slot_unavailable|batch_booking_conflict|batch_booking_items_overlap|overlap|resource_unavailable|shift_required|slot_reserved_for_group_event)$/i.test(reason)) return 'Одно из времён недоступно. Ничего не создано — измените дату или время.';
if (/^duplicate_batch_booking_item$/i.test(reason)) return 'В пакете есть одинаковые или пересекающиеся строки.';
if (/^batch_booking_size_invalid$/i.test(reason)) return `Добавьте от 2 до ${Number(workspace?.max_items || 12)} записей.`;
if (/^batch_bookings_disabled$/i.test(reason)) return 'Пакетные записи выключены в настройках организации.';
return '';
}

function showUnconfirmed() {
const error = $('#batchBookingError');
error.textContent = 'Не удалось подтвердить создание пакета. Сверьте журнал. Повтор возможен только с исходными данными.';
error.hidden = false;
$('#createBatchBookings').textContent = 'Повторить исходный пакет';
}

function batchValues() {
const rows = [...$('#batchBookingRows').querySelectorAll('[data-batch-row]')];
const items = rows.map(row => ({
request_id:row.dataset.requestId,
date:row.querySelector('[data-batch-date]').value,
time:`${row.querySelector('[data-batch-time]').value}:00`,
comment:row.querySelector('[data-batch-comment]').value.trim()
}));
return {
p_organization:organization.id,
p_location:$('#batchBookingLocation').value,
p_service:$('#batchBookingService').value,
p_client_name:client.name,
p_client_phone:client.displayPhone || client.phone,
p_items:items,
p_request_id:requestId,
p_comment:$('#batchBookingComment').value.trim()
};
}

function sameDraft(a,b) {
return a.p_location === b.p_location && a.p_service === b.p_service && a.p_comment === b.p_comment
&& a.p_items.length === b.p_items.length && a.p_items.every((item,i) => {
const other = b.p_items[i];
return item.date === other.date && item.time === other.time && item.comment === other.comment;
});
}

async function createBatch(event) {
event.preventDefault();
if (!requireWrites() || !organization || !client || !sessionIsCurrent(actor, generationAtOpen)
|| availability !== 'ready' || !workspace?.enabled) return;
const button = $('#createBatchBookings');
const scope = batchScope();
const previous = pendingBatches.get(scope);
if (button.dataset.batchRequestId || previous?.busy) return;
const draft = batchValues();
// Consult the shared move lock at submit time, including a replay from a reopened form.
const phone = normalizePhone(client.phone);
const destination = normalizePhone(previous?.args.p_client_phone || draft.p_client_phone);
if (phoneMoveLocked?.(phone) || (destination !== phone && phoneMoveLocked?.(destination))) {
const errorNode = $('#batchBookingError');
errorNode.textContent = 'Смена номера ещё не подтверждена. Новая отправка приостановлена. Сверьте номер клиента.';
errorNode.hidden = false;
return;
}
if (previous && !sameDraft(previous.args,draft)) return showUnconfirmed();
const pending = previous || { args:draft, phone, role:organization.current_role };
pending.busy = true;
pendingBatches.set(scope,pending);
const { args } = pending;
const items = args.p_items;
const userId = actor;
const generation = generationAtOpen;
const contextIsCurrent = () => sessionIsCurrent(userId,generation) && scope === batchScope()
&& pendingBatches.get(scope) === pending;
const errorNode = $('#batchBookingError');
errorNode.hidden = true;
$('#batchBookingResult').hidden = true;
button.dataset.batchRequestId = args.p_request_id;
button.disabled = true;
button.textContent = 'Проверяем все окна…';
let resolved = false;
try {
let reply;
try { reply = await db.rpc('create_minuta_batch_bookings', args); }
catch { if (contextIsCurrent()) showUnconfirmed(); return; }
const { data,error } = reply || {};
if (error) {
const rejection = rejectionMessage(error, Boolean(previous));
resolved = Boolean(rejection);
if (!contextIsCurrent()) return;
if (!resolved) return showUnconfirmed();
errorNode.textContent = rejection;
errorNode.hidden = false;
return;
}
const created = Array.isArray(data?.created) ? data.created : [];
// Both the original receipt and an idempotent replay must describe this entire draft.
if (!data?.batch_id || items.length < 2 || data.created_count !== items.length
|| created.length !== items.length || new Set(created.map(item => item?.booking_id)).size !== items.length
|| !created.every((item, index) => item?.booking_id && item.position === index + 1
&& item.date === items[index].date && item.time === items[index].time)) {
if (contextIsCurrent()) showUnconfirmed();
return;
}
resolved = true;
if (!contextIsCurrent() || requestId !== args.p_request_id) return;
$('#batchBookingResult').hidden = false;
$('#batchBookingResult').innerHTML = `<strong>${Number(data?.created_count || created.length)} записей создано</strong><ul>${created.map(item => `<li>${escapeHtml(new Date(`${item.date}T12:00:00`).toLocaleDateString('ru-RU',{day:'numeric',month:'long'}))}, ${escapeHtml(String(item.time).slice(0,5))}</li>`).join('')}</ul>`;
notify(`Пакет из ${Number(data?.created_count || created.length)} записей создан`);
let refreshed;
try { refreshed = await onCreated?.(data); } catch { refreshed = false; }
if (!contextIsCurrent() || requestId !== args.p_request_id) return;
await load();
if (!contextIsCurrent() || requestId !== args.p_request_id) return;
if (sameDraft(args,batchValues())) {
$('#batchBookingComment').value = '';
resetRows();
}
if (refreshed === false) {
errorNode.textContent = 'Пакет создан. Обновление журнала не завершено. Проверьте записи, не создавая пакет повторно.';
errorNode.hidden = false;
}
} finally {
pending.busy = false;
const active = contextIsCurrent();
if (resolved && pendingBatches.get(scope) === pending) pendingBatches.delete(scope);
if (active) {
if (resolved && requestId === args.p_request_id) newDraftIdentity();
delete button.dataset.batchRequestId;
button.disabled = !workspace?.enabled || !workspace?.locations?.length || !workspace?.services?.length;
button.textContent = resolved ? 'Создать весь пакет' : 'Повторить исходный пакет';
applyWriteAvailability?.();
}
}
}

function bind() {
if (bound) return;
bound = true;
$('#batchBookingSettingsForm')?.addEventListener('submit',saveSettings);
$('#batchBookingsEnabled')?.addEventListener('change',event=>{
const limit=$('#batchBookingsMaxItems');
if(limit) limit.disabled=event.target.disabled||!event.target.checked;
scheduleSettingsSave();
});
$('#batchBookingsMaxItems')?.addEventListener('change',scheduleSettingsSave);
$('#addBatchBookingRow')?.addEventListener('click',addRow);
$('#batchBookingRows')?.addEventListener('click',event => {
const remove = event.target.closest('[data-remove-batch-row]');
if (!remove) return;
const rows = $('#batchBookingRows').querySelectorAll('[data-batch-row]');
if (rows.length <= 2) return;
remove.closest('[data-batch-row]').remove();
newDraftIdentity();
renumberRows();
});
$('#batchBookingForm')?.addEventListener('input',newDraftIdentity);
$('#batchBookingForm')?.addEventListener('submit',createBatch);
}

let linkPanel;

function attachLinks(item,root) {
  const orgId = organization?.id, role = organization?.current_role;
  const uid = getCurrentUser()?.id, generation = getSessionGeneration();
  if (!uid || !orgId || item?.organization_id !== orgId || !item.id || !root || !['owner','admin'].includes(role)) return;
  const panel = document.createElement('details');
  linkPanel = panel;
  panel.className = 'client-fields-settings visit-links-panel';
  panel.innerHTML = '<summary>Записи одного визита</summary><div class="client-fields-settings-body"></div>';
  root.insertBefore(panel,root.querySelector(':scope > .booking-delete-zone'));
  const box = panel.lastElementChild;
  const valid = () => panel === linkPanel && panel.isConnected && !$('#bookingSheet').hidden
    && organization?.id === orgId && organization.current_role === role && sessionIsCurrent(uid,generation);
  const scope = {p_organization:orgId,p_booking:item.id};
  let busy = false, pending;
  function add(host,tag,label) {
    const node = document.createElement(tag);
    if (label) node.textContent = label;
    host.append(node);
    return node;
  }
  async function loadLinks() {
    if (busy || !valid()) return;
    busy = true;
    box.textContent = 'Проверяем записи…';
    try {
      const {data,error} = await db.rpc('get_minuta_visit_links',scope);
      if (!valid()) return;
      if (error || data?.organization_id !== orgId || data.booking_id !== item.id || !Array.isArray(data.visits)) throw Error('visit_links_scope');
      renderLinks(data);
    } catch {
      if (valid()) box.textContent = 'Не удалось прочитать записи. Откройте раздел ещё раз.';
    } finally { busy = false; }
  }
  function renderLinks({visits,group_id:groupId,stale}) {
    box.replaceChildren();
    if (!groupId && visits.length < 2) {
      add(box,'p','Других подходящих записей этого клиента или гостя на день визита нет.');
      return;
    }
    const selected = new Set([item.id]);
    if (groupId) for (const visit of visits) selected.add(visit.id);
    add(box,'strong',stale ? 'Состав изменился. Разъедините записи и выберите их заново.' :
      groupId ? 'Общий расчёт по визиту' : 'Выберите записи за этот день');
    const format = n => new Intl.NumberFormat('ru-RU').format(n)+' ₽';
    const list = add(box,'div');
    for (const visit of visits) {
      const label = add(list,'label');
      label.className = 'visit-link-item';
      const check = add(label,'input');
      check.type = 'checkbox';
      check.value = visit.id;
      check.checked = selected.has(visit.id);
      check.disabled = Boolean(groupId) || visit.id === item.id;
      if (groupId) check.hidden = true;
      const title = add(label,'span');
      add(title,'strong',String(visit.booking_time).slice(0,5)+' · '+visit.service_name);
      add(title,'small',[visit.performer_name,visit.price_rub == null ? 'Нет цены' : format(visit.price_rub)].join(' · '));
      check.addEventListener('change',() => {
        if (check.checked) selected.add(visit.id); else selected.delete(visit.id);
        update();
      });
    }
    const sum = add(box,'p');
    const status = add(box,'small','Расписание, платежи и начисления по каждой записи сохранятся.');
    status.setAttribute('role','status');
    const button = add(box,'button',groupId ? 'Разъединить записи' : 'Объединить записи');
    button.type = 'button';
    button.className = 'secondary-button';
    function update() {
      const items = visits.filter(v => selected.has(v.id));
      const total = items.some(v=>v.price_rub==null) ? 'Цена уточняется' : format(items.reduce((s,v)=>s+Number(v.price_rub),0));
      const received = items.some(v=>v.completed && v.received_rub==null) ? 'Нет полных данных' :
        format(items.reduce((s,v)=>s+Number(v.received_rub||0),0));
      sum.textContent = stale ? '' : 'Сумма · '+total+' · Получено · '+received;
      button.disabled = Boolean(busy && pending) || (!groupId && (items.length < 2 || items.length > 50));
    }
    button.addEventListener('click',async () => {
      if (busy || !valid() || !requireWrites()) return;
      const members = groupId ? null : [...selected].sort();
      const key = JSON.stringify([groupId,members]);
      if (pending?.key !== key) pending = {key,id:uuid()};
      busy = true;
      button.disabled = true;
      for (const input of list.querySelectorAll('input')) input.disabled = true;
      try {
        const {data,error} = await db.rpc('set_minuta_visit_links',{...scope,p_members:members,p_detach:groupId,p_request:pending.id});
        if (!valid()) return;
        if (error || !data?.group_id || data.booking_id !== item.id || data.organization_id !== orgId ||
          data.request_id !== pending.id || data.linked !== !groupId || (groupId && data.group_id !== groupId))
          throw error || Error('visit_link_receipt');
        pending = null;
        notify(groupId ? 'Записи разъединены' : 'Записи объединены в один визит');
      } catch {
        if (valid()) status.textContent = 'Изменение не подтверждено. Повторите действие или откройте раздел заново.';
        return;
      } finally {
        busy = false;
        for (const input of list.querySelectorAll('input')) input.disabled = Boolean(groupId) || input.value === item.id;
        update();
      }
      await loadLinks();
    });
    update();
  }
  panel.addEventListener('toggle',() => { if (panel.open) void loadLinks(); });
}

return { bind,load,setOrganization,setClient,attachLinks,hasPendingForPhone };
}

window.MinutaBatchBookings = Object.freeze({ createController });
})();
