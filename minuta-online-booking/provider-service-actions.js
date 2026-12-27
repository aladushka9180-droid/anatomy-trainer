(() => {
const PANEL_SELECTOR = '[data-provider-panel="services"]';
const LIST_SELECTOR = `${PANEL_SELECTOR} #serviceManageList`;
const DETAILS_SELECTOR = '.managed-service .service-more';
const MOBILE_MAX_WIDTH = 760;
const VIEWPORT_GAP = 12;
const POPOVER_GAP = 8;
let activeDetails = null;
let layer = null;
let sequence = 0;
const owners = new WeakMap();

function menuFor(details) {
return details?.querySelector(':scope > .service-actions-menu, :scope > div')
|| [...(layer?.querySelectorAll(':scope > .service-actions-menu') || [])].find(candidate => owners.get(candidate) === details)
|| null;
}

function backdropFor(details) {
return details?.querySelector(':scope > .service-actions-backdrop')
|| [...(layer?.querySelectorAll(':scope > .service-actions-backdrop') || [])].find(candidate => owners.get(candidate) === details)
|| null;
}

function summaryFor(details) {
return details?.querySelector(':scope > summary') || null;
}

function visibleActions(details) {
return [...(menuFor(details)?.querySelectorAll('button:not([hidden]), a:not([hidden])') || [])]
.filter(item => item.getClientRects().length && !item.disabled);
}

function ensureLayer() {
if (layer?.isConnected) return layer;
layer = document.createElement('div');
layer.className = 'service-actions-layer';
layer.setAttribute('aria-live', 'off');
document.body.append(layer);
return layer;
}

function ownerForNode(node) {
return owners.get(node?.closest?.('.service-actions-menu, .service-actions-backdrop'))
|| node?.closest?.(DETAILS_SELECTOR)
|| null;
}

function prepareDetails(details) {
if (!(details instanceof HTMLDetailsElement) || !details.matches(DETAILS_SELECTOR)) return null;
const summary = summaryFor(details);
const menu = menuFor(details);
if (!summary || !menu) return null;
menu.classList.add('service-actions-menu');
if (!menu.id) {
const serviceId = menu.querySelector('[data-delete-service]')?.dataset.deleteService || `item-${++sequence}`;
const safeId = serviceId.replace(/[^a-zA-Z0-9_-]/g, '-');
menu.id = `service-actions-${safeId}`;
}
menu.setAttribute('role', 'menu');
menu.setAttribute('aria-label', 'Действия с услугой');
summary.setAttribute('aria-haspopup', 'menu');
summary.setAttribute('aria-controls', menu.id);
summary.setAttribute('aria-expanded', String(details.open));
menu.querySelector('[data-delete-service]')?.setAttribute('role', 'menuitem');
if (!menu.querySelector('[data-close-service-actions]')) {
const cancel = document.createElement('button');
cancel.type = 'button';
cancel.className = 'service-actions-cancel';
cancel.dataset.closeServiceActions = '';
cancel.setAttribute('role', 'menuitem');
cancel.textContent = 'Отмена';
menu.append(cancel);
}
if (!backdropFor(details)) {
const backdrop = document.createElement('span');
backdrop.className = 'service-actions-backdrop';
backdrop.dataset.closeServiceActions = '';
backdrop.setAttribute('aria-hidden', 'true');
details.insertBefore(backdrop, menu);
}
owners.set(menu, details);
owners.set(backdropFor(details), details);
return details;
}

function mount(details) {
const menu = menuFor(details);
const backdrop = backdropFor(details);
if (!menu || !backdrop) return;
const host = ensureLayer();
host.append(backdrop, menu);
menu.classList.add('is-open');
}

function unmount(details) {
const menu = [...document.querySelectorAll('.service-actions-layer > .service-actions-menu')]
.find(candidate => owners.get(candidate) === details) || menuFor(details);
const backdrop = [...document.querySelectorAll('.service-actions-layer > .service-actions-backdrop')]
.find(candidate => owners.get(candidate) === details) || details.querySelector(':scope > .service-actions-backdrop');
menu?.classList.remove('is-open');
if (!details.isConnected) {
backdrop?.remove();
menu?.remove();
return;
}
if (backdrop) details.append(backdrop);
if (menu) details.append(menu);
}

function clearPosition(details) {
const menu = menuFor(details);
if (!menu) return;
menu.style.removeProperty('--service-actions-left');
menu.style.removeProperty('--service-actions-top');
menu.style.removeProperty('--service-actions-width');
menu.style.removeProperty('--service-actions-nav-offset');
details.removeAttribute('data-service-actions-placement');
}

function close(details = activeDetails, { returnFocus = false } = {}) {
if (!details) return;
const summary = summaryFor(details);
details.open = false;
summary?.setAttribute('aria-expanded', 'false');
clearPosition(details);
unmount(details);
if (activeDetails === details) activeDetails = null;
if (returnFocus && summary?.isConnected) requestAnimationFrame(() => summary.focus());
}

function viewportBounds() {
const visual = window.visualViewport;
const left = visual?.offsetLeft || 0;
const top = visual?.offsetTop || 0;
return {
left,
top,
width: visual?.width || window.innerWidth,
height: visual?.height || window.innerHeight,
right: left + (visual?.width || window.innerWidth),
bottom: top + (visual?.height || window.innerHeight)
};
}

function visibleBottomNavTop(bounds) {
const nav = document.querySelector('.provider-mobile-nav, .provider-bottom-nav');
if (!nav || getComputedStyle(nav).display === 'none') return bounds.bottom;
const rect = nav.getBoundingClientRect();
if (rect.height < 1 || rect.bottom <= bounds.top || rect.top >= bounds.bottom) return bounds.bottom;
return Math.max(bounds.top, rect.top);
}

function position(details = activeDetails) {
if (!details?.open) return;
const summary = summaryFor(details);
const menu = menuFor(details);
if (!summary || !menu) return;
const bounds = viewportBounds();
const navTop = visibleBottomNavTop(bounds);
if (bounds.width <= MOBILE_MAX_WIDTH) {
const navOffset = Math.max(VIEWPORT_GAP, bounds.bottom - navTop + VIEWPORT_GAP);
menu.style.setProperty('--service-actions-nav-offset', `${navOffset}px`);
details.dataset.serviceActionsPlacement = 'sheet';
return;
}
menu.style.removeProperty('--service-actions-nav-offset');
const summaryRect = summary.getBoundingClientRect();
const measured = menu.getBoundingClientRect();
const width = Math.min(Math.max(measured.width, 176), Math.max(176, bounds.width - VIEWPORT_GAP * 2));
menu.style.setProperty('--service-actions-width', `${width}px`);
const height = menu.getBoundingClientRect().height;
const bottomLimit = Math.min(bounds.bottom - VIEWPORT_GAP, navTop - VIEWPORT_GAP);
const roomBelow = bottomLimit - summaryRect.bottom - POPOVER_GAP;
const roomAbove = summaryRect.top - bounds.top - VIEWPORT_GAP;
const placeAbove = roomBelow < height && roomAbove >= height + POPOVER_GAP;
const idealTop = placeAbove ? summaryRect.top - height - POPOVER_GAP : summaryRect.bottom + POPOVER_GAP;
const maxTop = Math.max(bounds.top + VIEWPORT_GAP, bottomLimit - height);
const top = Math.min(Math.max(idealTop, bounds.top + VIEWPORT_GAP), maxTop);
const maxLeft = Math.max(bounds.left + VIEWPORT_GAP, bounds.right - width - VIEWPORT_GAP);
const left = Math.min(Math.max(summaryRect.right - width, bounds.left + VIEWPORT_GAP), maxLeft);
menu.style.setProperty('--service-actions-left', `${left}px`);
menu.style.setProperty('--service-actions-top', `${top}px`);
details.dataset.serviceActionsPlacement = placeAbove ? 'top' : 'bottom';
}

function open(details, { focus = true } = {}) {
details = prepareDetails(details);
if (!details) return;
if (activeDetails && activeDetails !== details) close(activeDetails);
activeDetails = details;
details.open = true;
mount(details);
summaryFor(details)?.setAttribute('aria-expanded', 'true');
position(details);
if (focus) requestAnimationFrame(() => visibleActions(details)[0]?.focus());
}

function handleToggle(event) {
const details = event.target;
if (!(details instanceof HTMLDetailsElement) || !details.matches(DETAILS_SELECTOR)) return;
prepareDetails(details);
if (!details.open) {
close(details);
return;
}
open(details);
}

function handleClick(event) {
const summary = event.target.closest(`${DETAILS_SELECTOR} > summary`);
if (summary) {
const details = prepareDetails(summary.parentElement);
if (details && !details.open && activeDetails && activeDetails !== details) close(activeDetails);
return;
}
const closeButton = event.target.closest('[data-close-service-actions]');
if (closeButton) {
event.preventDefault();
event.stopPropagation();
close(ownerForNode(closeButton), { returnFocus: true });
return;
}
const deleteButton = event.target.closest(`${DETAILS_SELECTOR} [data-delete-service], .service-actions-layer [data-delete-service]`);
if (deleteButton) close(ownerForNode(deleteButton), { returnFocus: true });
}

function handlePointerDown(event) {
if (!activeDetails?.open) return;
if (event.target.closest('.service-actions-backdrop')) {
event.preventDefault();
event.stopPropagation();
close(activeDetails, { returnFocus: true });
return;
}
const activeMenu = [...document.querySelectorAll('.service-actions-layer > .service-actions-menu')]
.find(candidate => owners.get(candidate) === activeDetails);
if (!activeDetails.contains(event.target) && !activeMenu?.contains(event.target)) close(activeDetails, { returnFocus: true });
}

function handleKeydown(event) {
if (!activeDetails?.open) return;
if (event.key === 'Escape') {
event.preventDefault();
event.stopImmediatePropagation();
close(activeDetails, { returnFocus: true });
return;
}
const actions = visibleActions(activeDetails);
const activeMenu = menuFor(activeDetails) || [...document.querySelectorAll('.service-actions-layer > .service-actions-menu')]
.find(candidate => owners.get(candidate) === activeDetails);
if (!actions.length || (!activeDetails.contains(event.target) && !activeMenu?.contains(event.target))) return;
let next = -1;
const current = actions.indexOf(document.activeElement);
if (event.key === 'ArrowDown') next = (current + 1 + actions.length) % actions.length;
else if (event.key === 'ArrowUp') next = (current - 1 + actions.length) % actions.length;
else if (event.key === 'Home') next = 0;
else if (event.key === 'End') next = actions.length - 1;
else if (event.key === 'Tab' && window.innerWidth <= MOBILE_MAX_WIDTH) {
next = event.shiftKey ? (current - 1 + actions.length) % actions.length : (current + 1 + actions.length) % actions.length;
}
if (next < 0) return;
event.preventDefault();
actions[next].focus();
}

function bind() {
const list = document.querySelector(LIST_SELECTOR);
if (!list || list.dataset.serviceActionsBound === 'true') return false;
list.dataset.serviceActionsBound = 'true';
list.querySelectorAll(DETAILS_SELECTOR).forEach(prepareDetails);
list.addEventListener('toggle', handleToggle, true);
document.addEventListener('click', handleClick);
const observer = new MutationObserver(() => {
list.querySelectorAll(DETAILS_SELECTOR).forEach(prepareDetails);
if (activeDetails && !activeDetails.isConnected) {
unmount(activeDetails);
activeDetails = null;
}
if (!list.querySelector('.service-card')) {
  const panel=list.closest?.(PANEL_SELECTOR);
  if (panel?.classList.contains('sig-catalog')) {
    panel.classList.remove('sig-catalog');
    panel.querySelectorAll('.sig-lotus,.sig-head,.sig-tools,.sig-none,.sig-ico,.sig-more,.service-sort').forEach(el=>el.remove());
    const mark=panel.querySelector('.sig-brand');
    if (mark) {mark.textContent='Каталог';mark.classList.remove('sig-brand');}
  }
}
});
observer.observe(list, { childList: true, subtree: true });
document.addEventListener('pointerdown', handlePointerDown, true);
document.addEventListener('keydown', handleKeydown, true);
window.addEventListener('resize', () => position(), { passive: true });
window.addEventListener('scroll', () => position(), { passive: true, capture: true });
window.visualViewport?.addEventListener('resize', () => position(), { passive: true });
window.visualViewport?.addEventListener('scroll', () => position(), { passive: true });
return true;
}

// A render can replace every button while a write is in flight. Only a
// server read started after settlement may clear the account's locks.
const visibilityByAccount = new Map();
function visibilityFor(userId) {
  if (!visibilityByAccount.has(userId)) visibilityByAccount.set(userId,{revision:0, locks:new Map()});
  return visibilityByAccount.get(userId);
}
function reflectVisibility(button, state) {
  if (!state) return;
  delete button.dataset.reliabilityDisabled;
  button.disabled = true;
  button.setAttribute('aria-busy','true');
  button.querySelector('span').textContent = state === 'writing' ? 'Сохраняем…' : 'Проверяем…';
}
function beginVisibility(button, userId) {
  const id = button.dataset.toggleService;
  const account = visibilityFor(userId);
  if (!button.isConnected || button.disabled || account.locks.has(id)) return null;
  account.locks.set(id,'writing');
  reflectVisibility(button,'writing');
  return () => {
    account.locks.set(id,'checking');
    account.revision++;
  };
}
function visibilityRead(userId) {
  const account = visibilityFor(userId);
  const revision = account.revision;
  return {
    valid:() => account.revision === revision,
    confirm() {
      if (account.revision !== revision) return;
      // loadOwnServices publishes its verified rows synchronously after confirm().
      account.fresh = true;
      queueMicrotask(() => { account.fresh = false; });
      for (const [id,state] of account.locks) {
        if (state === 'checking') account.locks.delete(id);
      }
    }
  };
}

// Reorder only the provider's presentation, never the booking or client catalog.
function renderCards(list, userId, services, money, duration, writable) {
  const panel = list.closest(PANEL_SELECTOR);
  const heading = panel?.querySelector('.view-title-actions');
  if (!heading) return;
  heading.querySelector('.service-sort')?.remove();
  list.classList.remove('is-sorting');
  const rows = [...list.querySelectorAll(':scope > .managed-service')];
  const key = userId && 'eldion.serviceOrder.v1.' + userId;
  const canSort = rows.length > 1 && key;
  const ids = new Map(rows.map((row,i) => [row,String(services[i].id)]));
  const sort = document.createElement('button');
  sort.type = 'button';
  sort.className = 'service-sort';
  sort.setAttribute('aria-pressed','false');
  sort.textContent = 'Порядок';
  if (canSort) {
    heading.append(sort);
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(saved) && saved.length) {
        const rank = new Map(saved.map((id,i) => [id,i]));
        const order = row => rank.get(ids.get(row)) ?? saved.length;
        list.append(...rows.slice().sort((a,b) => order(a)-order(b)));
      }
    } catch { /* Keep server order when storage is unavailable. */ }
  }
  function setMode(active) {
    list.classList.toggle('is-sorting',active);
    sort.setAttribute('aria-pressed',String(active));
    sort.textContent = active ? 'Готово' : 'Порядок';
  }
  sort.onclick = () => setMode(!list.classList.contains('is-sorting'));
  function move(row,target,down) {
    if (!target || !ids.has(target) || row.parentNode !== list || target.parentNode !== list) return;
    if (down) target.after(row);
    else target.before(row);
    try {
      localStorage.setItem(key,JSON.stringify([...list.children].map(el => ids.get(el))));
    } catch {
      if (typeof notify === 'function') notify('Порядок изменён только до обновления списка. Браузер не сохранил настройку.');
    }
  }
  const signature = signatureCatalog(panel,list,userId,services,ids,sort,duration);
  rows.forEach((row,i) => {
    const item = services[i];
    const meta = row.querySelector('.service-info small');
    const toggle = row.querySelector('[data-toggle-service]');
    if (!writable) {
      toggle.disabled = true;
      toggle.dataset.reliabilityDisabled = 'true';
    }
    reflectVisibility(toggle,visibilityByAccount.get(userId)?.locks.get(toggle.dataset.toggleService));
    const details = row.querySelector('.service-more');
    const minute = Number(item.duration_minutes) === 1;
    const price = document.createElement('b');
    const amount = money(item.price_rub);
    price.textContent = amount.replace(/₽$/, '');
    if (amount.endsWith('₽')) {
      const unit = document.createElement('em');
      unit.textContent = '₽';
      price.append(unit);
    }
    if (minute) price.append('/мин');
    const time = document.createElement('span');
    const minutes = Number(item.duration_minutes);
    time.textContent = minute ? 'Обычно ' + duration(item.id) + ' мин' :
      [minutes>=60?Math.floor(minutes/60)+' ч':'',minutes%60?minutes%60+' мин':''].filter(Boolean).join(' ');
    const ready = meta.textContent.endsWith('Карточка заполнена');
    meta.replaceChildren(price,time);
    if (ready) {
      const badge = document.createElement('div');
      badge.textContent = 'Карточка заполнена';
      meta.append(badge);
    }
    row.classList.add('service-card');
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-checked',String(Boolean(item.active)));
    toggle.setAttribute('aria-label','Доступна для записи — ' + row.querySelector('strong').textContent);
    signature.decorate(row,item,details,toggle);
    if (!canSort) return;
    const grip = document.createElement('button');
    grip.type = 'button';
    grip.className = 'service-grip';
    grip.setAttribute('aria-label','Переместить — ' + row.querySelector('strong').textContent);
    grip.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown');
    row.append(grip);
    const menu = menuFor(details);
    for (const down of [false,true]) {
      const action = document.createElement('button');
      action.type = 'button';
      action.textContent = down ? 'Ниже' : 'Выше';
      action.setAttribute('role','menuitem');
      action.className = 'service-shift';
      const neighbor = () => signature.filtered() ? null : down ? row.nextElementSibling : row.previousElementSibling;
      details.addEventListener('toggle',() => { action.disabled = !neighbor(); });
      action.onclick = () => {
        close(details,{returnFocus:true});
        move(row,neighbor(),down);
      };
      menu.insertBefore(action,menu.querySelector('[data-delete-service]'));
    }
    grip.onkeydown = event => {
      if (event.key === 'Escape') { setMode(false); sort.focus(); return; }
      if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      move(row,down ? row.nextElementSibling : row.previousElementSibling,down);
      grip.focus();
    };
    let drag;
    grip.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      grip.setPointerCapture(event.pointerId);
      drag = { id:event.pointerId, y:event.clientY };
    };
    grip.onpointermove = event => {
      if (drag?.id !== event.pointerId) return;
      const dy = event.clientY - drag.y;
      row.classList.add('service-drag');
      row.style.transform = 'translateY(' + dy + 'px)';
      drag.target?.classList.remove('shift-up','shift-down');
      drag.down = dy > 0;
      drag.target = null;
      const next = el => drag.down ? el.nextElementSibling : el.previousElementSibling;
      for (let el = next(row); el; el = next(el)) {
        const box = el.getBoundingClientRect();
        if (drag.down ? event.clientY < box.top : event.clientY > box.bottom) break;
        drag.target = el;
      }
      drag.target?.classList.add(drag.down ? 'shift-down' : 'shift-up');
    };
    grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = event => {
      if (drag?.id !== event.pointerId) return;
      const {target,down} = drag;
      drag = null;
      row.classList.remove('service-drag');
      row.style.removeProperty('transform');
      target?.classList.remove('shift-up','shift-down');
      if (event.type === 'pointerup') move(row,target,down);
    };
  });
  signature.refresh();
}

// Keep the provider's original controls, write locks and account-specific manual order.
const catalogViews = new WeakMap();
function signatureCatalog(panel,list,userId,services,ids,sort,duration) {
  if (!catalogViews.has(list)) setupServiceDrawer();
  const title = panel.querySelector('.view-title');
  const box = list.parentElement;
  const previous = catalogViews.get(list);
  const state = previous?.userId === userId ? previous : {userId,filter:'all',query:'',sort:'',direction:1};
  catalogViews.set(list,state);
  const archiveKey = 'eldion.serviceArchive.v1.' + userId;
  const byRow = new Map([...ids.keys()].map((row,i)=>[row,services[i]]));
  let archive = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(archiveKey) || '[]');
    if (Array.isArray(saved)) archive = new Set(saved);
  } catch { /* Storage is optional for viewing the catalog. */ }
  const account=visibilityFor(userId);
  const previousSize=archive.size;
  for (const item of services) if (item.active) archive.delete(String(item.id));
  if (account.fresh && archive.size!==previousSize) {
    try { localStorage.setItem(archiveKey,JSON.stringify([...archive])); }
    catch {
      if (typeof notify==='function') notify('Не удалось обновить архив на этом устройстве.');
    }
  }
  const archived = row => archive.has(ids.get(row));
  const filtered = () => Boolean(state.query || state.filter !== 'all' || state.sort);
  panel.classList.add('sig-catalog');
  if (!title.querySelector('.sig-lotus')) {
    title.querySelector('h2')?.insertAdjacentHTML('afterbegin','<svg class="sig-lotus" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"><path d="M12 20C7 15 7 8 12 2c5 6 5 13 0 18ZM12 20C4 20 2 15 1 9c5 1 9 5 11 11Zm0 0c8 0 10-5 11-11-5 1-9 5-11 11ZM5 10 4 5q3 1 5 4m10 1 1-5q-3 1-5 4M8 22q4 1 8 0"/></svg>');
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'sig-more';
    more.setAttribute('aria-label','Действия каталога');
    more.setAttribute('aria-expanded','false');
    more.textContent = '•••';
    more.onclick = () => more.setAttribute('aria-expanded',String(more.getAttribute('aria-expanded')!=='true'));
    title.querySelector('.view-title-actions').prepend(more);
    for (const [selector,path] of [['#openPriceList','M8 10l8-5M8 14l8 5M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0'],['#openServiceOffers','M3 3h9l10 10-9 9L3 12ZM8 8h1']]) {
      title.querySelector(selector)?.insertAdjacentHTML('afterbegin','<svg class="sig-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="'+path+'"/></svg>');
    }
    const mark = title.querySelector(':scope > div:first-child > span');
    if (mark) {
      mark.classList.add('sig-brand');
      mark.innerHTML = '<svg width="26" height="26" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.35" aria-hidden="true"><path d="M16 28Q3 27 2 12Q15 14 16 28ZM16 28Q29 27 30 12Q17 14 16 28ZM10 15Q10 9 16 3Q22 9 22 15M16 10V28"/></svg> Eldion · Signature';
    }
  }
  title.querySelector('.sig-more')?.setAttribute('aria-expanded','false');
  panel.querySelector('.sig-tools')?.remove();
  box.querySelectorAll('.sig-head,.sig-none').forEach(el=>el.remove());
  title.insertAdjacentHTML('afterend','<div class="sig-tools"><div class="sig-tabs"></div><label class="sig-search"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="10" r="7"/><path d="m15 15 7 7"/></svg><input type="search" placeholder="Найти услугу" aria-label="Найти услугу"></label></div>');
  const tools = title.nextElementSibling;
  if (sort.parentNode) tools.append(sort);
  const search = tools.querySelector('input');
  search.value = state.query;
  list.insertAdjacentHTML('beforebegin','<div class="sig-head"><button type="button" data-key="name">Услуга</button><button type="button" data-key="duration_minutes">Время</button><button type="button" data-key="price_rub">Цена</button><span>Онлайн-запись</span></div>');
  const head = list.previousElementSibling;
  list.insertAdjacentHTML('afterend','<p class="sig-none" role="status" hidden>Услуг не найдено</p>');
  let manual = [...list.children];
  function refresh() {
    const all = manual.filter(r=>!archived(r));
    const active = all.filter(r=>byRow.get(r).active).length;
    const counts = {all:all.length,on:active,off:all.length-active,archive:manual.length-all.length};
    if (!counts.archive && state.filter==='archive') state.filter='all';
    const tabs = tools.querySelector('.sig-tabs');
    for (const [k,label] of Object.entries({all:'Все',on:'Доступные',off:'Скрытые',archive:'Архив'})) {
      let tab = tabs.querySelector('[data-tab="'+k+'"]');
      if (!tab) {
        tab = document.createElement('button');
        tab.type='button';
        tab.dataset.tab=k;
        tab.onclick=()=>{state.filter=k;refresh();};
        tabs.append(tab);
      }
      tab.hidden=k==='archive' && !counts.archive;
      tab.textContent=label+'  '+counts[k];
      tab.setAttribute('aria-pressed',String(state.filter===k));
    }
    const query=state.query.trim().toLowerCase();
    let shown=0;
    for (const row of manual) {
      const item=byRow.get(row);
      const group=archived(row)?'archive':item.active?'on':'off';
      row.hidden=!(state.filter===group || (state.filter==='all' && group!=='archive'))
        || !row.querySelector('strong').textContent.toLowerCase().includes(query);
      if (!row.hidden) shown++;
      row.classList.toggle('sig-archived',archived(row));
      const grip=row.querySelector('.service-grip');
      if (grip) grip.disabled=filtered();
    }
    list.nextElementSibling.hidden=shown!==0;
    panel.classList.toggle('sig-filtered',filtered());
    for (const button of head.querySelectorAll('button')) {
      button.dataset.dir=button.dataset.key===state.sort?(state.direction===1?'↑':'↓'):'⇅';
    }
    if (state.sort) {
      const key=state.sort;
      const value=item=>key==='duration_minutes' && Number(item[key])===1 ? duration(item.id) : item[key];
      list.append(...manual.slice().sort((a,b)=>{
        const x=value(byRow.get(a)), y=value(byRow.get(b));
        return state.direction*(key==='name'?String(x).localeCompare(String(y),'ru'):Number(x)-Number(y));
      }));
    }
  }
  search.oninput=()=>{state.query=search.value;refresh();};
  head.onclick=e=>{
    const key=e.target.dataset.key;
    if (!key) return;
    if (!state.sort) manual=[...list.children];
    if (key!==state.sort) {state.sort=key;state.direction=1;}
    else if (state.direction===1) state.direction=-1;
    else {state.sort='';list.append(...manual);}
    refresh();
  };
  sort.addEventListener('click',()=>{
    if (!filtered()) return;
    if (state.sort) list.append(...manual);
    state.sort='';state.query=search.value='';state.filter='all';refresh();
  });
  function decorate(row,item,details,toggle) {
    const id=ids.get(row);
    const menu=menuFor(details);
    const edit=row.querySelector('[data-edit-service]');
    const pencil=document.createElement('button');
    pencil.type='button';
    pencil.className='sig-pencil';
    pencil.setAttribute('aria-label',edit.getAttribute('aria-label'));
    pencil.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4"/></svg>';
    pencil.onclick=()=>edit.click();
    details.before(pencil);
    const action=(label,fn)=>{
      const button=document.createElement('button');
      button.type='button';button.textContent=label;button.setAttribute('role','menuitem');
      button.className='sig-action';
      button.onclick=()=>{
        close(details,{returnFocus:true});
        if (row.isConnected && catalogViews.get(list)===state) fn();
      };
      menu.insertBefore(button,menu.querySelector('[data-delete-service]'));
      return button;
    };
    const copy=action('Дублировать',()=>duplicateService(panel,item,userId));
    action('Поделиться услугой',()=>shareService(edit));
    const archiveAction=action(archived(row)?'Вернуть из архива':'Архивировать',async()=>{
      if (toggle.disabled || currentUser?.id!==userId || !writesAllowed) return;
      const restore=archived(row);
      if (!restore && item.active) {
        if (typeof toggleServiceVisibility!=='function') return;
        if (!confirm('Скрыть услугу от клиентов и поместить в архив на этом устройстве?')) return;
        if (!await toggleServiceVisibility(toggle)) return;
        if (catalogViews.get(list)!==state || currentUser?.id!==userId) return;
        const live=[...list.querySelectorAll('[data-toggle-service]')].find(el=>el.dataset.toggleService===id);
        if (!writesAllowed || account.locks.has(id) || !live || live.disabled || live.dataset.active!=='false') {
          notify('Архив не подтверждён. Обновите список и проверьте видимость услуги.');
          return;
        }
      }
      try {
        const saved=JSON.parse(localStorage.getItem(archiveKey)||'[]');
        const next=new Set(Array.isArray(saved)?saved:[]);
        if (restore) next.delete(id); else next.add(id);
        localStorage.setItem(archiveKey,JSON.stringify([...next]));
      } catch {
        if (typeof notify==='function') notify('Не удалось сохранить архив на устройстве. Проверьте видимость услуги.');
        return;
      }
      if (typeof renderOwnServices==='function') renderOwnServices();
      if (typeof notify==='function') notify(restore?'Возвращено в скрытые услуги':'В архиве на этом устройстве');
    });
    const syncActions=()=>{
      archiveAction.disabled=toggle.disabled;
      copy.disabled=!panel.querySelector('[data-open-service-creator]:enabled');
    };
    const availability=new MutationObserver(syncActions);
    details.addEventListener('toggle',()=>{
      availability.disconnect();
      if (details.open) availability.observe(toggle,{attributes:true,attributeFilter:['disabled']});
      syncActions();
    });
  }
  return {decorate,refresh,filtered};
}

function lotus() {
  const petals=[-77,-53,-28,0,28,53,77].map((angle,j)=>{
    const h=[128,119,132,146,132,119,128][j];
    const veins=Array.from({length:13},(_,i)=>{
      const w=(i-6)*5.4;
      return '<path d="M0 0 C'+w+' -40 '+(w*1.43)+' '+(-h*.65)+' 0 '+(-h)+'" stroke-width="'+(i===0 || i===12 ? 0.88 : 0.44)+'"/>';
    }).join('');
    return '<g transform="rotate('+angle+')">'+veins+'</g>';
  }).join('');
  return '<svg class="sig-lotus" aria-hidden="true" viewBox="0 0 300 184" fill="none" stroke="currentColor"><g transform="translate(150 161) rotate(-9)">'+petals+'</g></svg>';
}

function duplicateService(panel,item,userId) {
  const create=panel.querySelector('[data-open-service-creator]');
  if (!create || create.matches(':disabled') || typeof currentUser==='undefined' || currentUser?.id!==userId ||
      typeof prepareServiceCreator!=='function' || !window.MinutaServicePresets) return;
  window.MinutaServicePresets.open({
    user:currentUser,existingServices:typeof ownServices==='undefined'?[]:ownServices,
    db:typeof db==='undefined'?null:db,
    isCurrentUser:()=>currentUser?.id===userId,
    prepareCustom:prepareServiceCreator,
    onCustomClose:()=>resetServicePublicCardPhotoPreview('create'),
    onSaved:()=>refreshAfterWrite(),
    onExisting:existing=>openServiceEditor(existing.id)
  });
  document.querySelector('dialog[open] [data-start-custom-service]')?.click();
  const form=document.querySelector('dialog[open] #serviceForm');
  if (!form || form.dataset.ownerId!==String(userId)) return;
  const name=form.querySelector('#serviceName');
  name.value=item.name.slice(0,110)+' (копия)';
  name.dispatchEvent(new Event('input',{bubbles:true}));
  const duration=form.querySelector('#serviceDuration');
  if (![...duration.options].some(o=>o.value===String(item.duration_minutes))) {
    duration.add(new Option(item.duration_minutes+' мин',item.duration_minutes));
  }
  duration.value=String(item.duration_minutes);
  duration.dispatchEvent(new Event('change',{bubbles:true}));
  form.querySelector('#servicePrice').value=item.price_rub;
  if (Number(item.duration_minutes)===1) form.querySelector('#serviceDefaultDuration').value=serviceDefaultDuration(item.id);
  name.select();
}

async function shareService(edit) {
  const text=['strong','small span','small b'].map(s=>edit.querySelector(s).textContent).join(' · ');
  try {
    if (navigator.share) await navigator.share({text});
    else {
      await navigator.clipboard.writeText(text);
      if (typeof notify==='function') notify('Название, время и цена скопированы');
    }
  } catch (error) {
    if (error.name!=='AbortError') window.prompt('Скопируйте информацию об услуге',text);
  }
}

// Enhance only the service editor. Other booking sheets retain their native close flow.
function setupServiceDrawer() {
  const sheet=document.querySelector('#bookingSheet');
  const content=sheet?.querySelector('#bookingSheetContent');
  if (!sheet || !content) return;
  let guard;
  const release=()=>{
    guard?.abort();
    guard=null;
    document.querySelector('.sig-selected')?.classList.remove('sig-selected');
  };
  function update() {
    const form=content.querySelector('#serviceEditForm');
    if (!form || sheet.hidden) {release();return;}
    if (guard && form.querySelector('.sig-dirty')) return;
    release();
    guard=new AbortController();
    const signal=guard.signal;
    const field=id=>form.querySelector('#editService'+id);
    const heading=content.querySelector('#bookingSheetTitle');
    const card=form.querySelector('.service-public-card-editor');
    if (card && !card.parentElement.matches('details')) {
      const more=document.createElement('details');
      more.className='sig-extra';
      more.innerHTML='<summary>Карточка для клиента · фото и описание</summary>';
      card.before(more);more.append(card);
      card.addEventListener('invalid',()=>{more.open=true;},true);
    }
    const row=[...document.querySelectorAll(LIST_SELECTOR+' [data-edit-service]')].find(el=>el.dataset.editService===form.dataset.serviceId);
    row?.closest('article')?.classList.add('sig-selected');
    const note=document.createElement('p');
    note.className='sig-dirty';note.setAttribute('role','status');
    form.querySelector('.service-edit-actions').before(note);
    const summary=document.createElement('div');
    summary.className='sig-preview';
    heading.after(summary);
    heading.insertAdjacentHTML('beforebegin',lotus());
    const snapshot=()=>JSON.stringify([...form.querySelectorAll('input,select,textarea')].map(el=>el.type==='checkbox'?el.checked:el.value));
    const initial=snapshot();
    function sync(){
      heading.textContent=field('Name').value.trim() || 'Настройте услугу';
      const min=field('Duration').value;
      summary.textContent=(min==='1'?'Поминутно':min+' мин')+' · '+Number(field('Price').value).toLocaleString('ru-RU')+' ₽'+(min==='1'?'/мин':'');
      note.hidden=initial===snapshot();
      note.textContent='Есть несохранённые изменения';
    }
    sync();
    form.addEventListener('input',sync,{signal});
    form.addEventListener('change',sync,{signal});
    form.addEventListener('click',event=>{
      if (event.target.closest('[data-edit-service-default-duration]')) sync();
    },{signal});
    const check=event=>{
      if (sheet.hidden || !form.isConnected || initial===snapshot() || document.querySelector('dialog[open]')) return;
      if (event.type==='keydown'?event.key!=='Escape':!event.target.closest('[data-close-booking-sheet]')) return;
      if (!confirm('Закрыть услугу без сохранения изменений?')) {
        event.preventDefault();event.stopImmediatePropagation();
      }
    };
    sheet.addEventListener('click',check,{capture:true,signal});
    window.addEventListener('keydown',check,{capture:true,signal});
  }
  const watcher=new MutationObserver(update);
  watcher.observe(sheet,{attributes:true,attributeFilter:['hidden']});
  watcher.observe(content,{childList:true});
}

window.MinutaServiceActions = { bind, close, open, position, renderCards, beginVisibility, visibilityRead };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
else bind();
})();
