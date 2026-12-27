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
    price.textContent = money(item.price_rub) + (minute ? '/мин' : '');
    const time = document.createElement('span');
    time.textContent = (minute ? 'Обычно ' + duration(item.id) : item.duration_minutes) + ' мин';
    const ready = meta.textContent.endsWith('Карточка заполнена');
    meta.replaceChildren(price,time);
    if (ready) meta.append('Карточка заполнена');
    row.classList.add('service-card');
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-checked',String(Boolean(item.active)));
    toggle.setAttribute('aria-label','Доступна для записи — ' + row.querySelector('strong').textContent);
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
      const neighbor = () => down ? row.nextElementSibling : row.previousElementSibling;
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
}

window.MinutaServiceActions = { bind, close, open, position, renderCards, beginVisibility, visibilityRead };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
else bind();
})();
