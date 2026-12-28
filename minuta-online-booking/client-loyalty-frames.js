(function () {
  'use strict';
  const thresholds = Object.freeze([0, 3, 6, 9, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  const integer = value => Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0;
  let current = null;
  function level(value) {
    const total = integer(value);
    const index = thresholds.findLastIndex(value => value <= total);
    const threshold = thresholds[index];
    const next = thresholds[index + 1] ?? null;
    return { total, index, threshold, next, remaining:next === null ? 0 : next - total };
  }
  function count(client, outcome) {
    const visits = new Map();
    for (const item of client?.bookings || []) {
      if (!item?.id) continue;
      visits.set(String(item.id), item);
    }
    let native = 0, imported = 0, pending = false;
    for (const item of visits.values()) {
      const result = outcome(item);
      pending ||= Boolean(result?._sync_pending);
      if (item.status === 'cancelled' || item.automatic_break || item.booking_source === 'schedule_block'
          || result?.visit_status !== 'completed') continue;
      if (item.is_imported_history) imported++; else native++;
    }
    // An imported aggregate and its detailed rows describe the same old history.
    const history = Math.max(imported, integer(client?.imported?.visit_count));
    return { total:native + history, native, imported:history, pending };
  }
  // Content is already escaped by the provider's shared avatar renderer.
  function compact({ total = 0, content = '', size = 76 } = {}) {
    const sessions = integer(total), extent = Math.max(64, Math.min(112, integer(size)));
    return `<span class="client-framed-avatar" role="img" aria-label="Завершённых сеансов: ${sessions}" style="--compact-size:${extent}px"><span class="client-framed-stage"><span class="client-framed-photo">${content}</span></span><span class="client-framed-count">${sessions}</span></span>`;
  }
  function ensureUI(orbit) {
    if (orbit.querySelector('.client-profile-photo-open')) return;
    orbit.removeAttribute('role');
    orbit.removeAttribute('aria-label');
    orbit.insertAdjacentHTML('beforeend', '<span class="loyalty-frame-decoration" aria-hidden="true"><span class="loyalty-frame-count"></span></span><button type="button" class="client-profile-photo-open" aria-label="Добавить или сменить фото клиента"></button>');
    orbit.querySelector('.client-profile-photo-open').addEventListener('click', () => {
      const input = orbit.querySelector('[data-client-avatar-input]');
      if (input && !input.disabled && !input.closest('.client-avatar-picker')?.hidden) input.click();
    });
    const row = document.createElement('button');
    row.id = 'clientLoyaltyLevel'; row.type = 'button'; row.className = 'loyalty-level-row';
    row.setAttribute('aria-haspopup', 'dialog');
    row.addEventListener('click', open);
    document.querySelector('.client-profile-head')?.after(row);
  }
  function dialog() {
    let element = document.getElementById('clientLoyaltyLevelsDialog');
    if (element) return element;
    element = document.createElement('dialog');
    element.id = 'clientLoyaltyLevelsDialog'; element.className = 'loyalty-level-dialog';
    element.setAttribute('aria-labelledby', 'clientLoyaltyLevelsTitle');
    element.innerHTML = '<header><h3 id="clientLoyaltyLevelsTitle">Завершённые сеансы</h3><button type="button" aria-label="Закрыть">×</button></header><div class="loyalty-level-content"></div>';
    element.querySelector('button').addEventListener('click', () => element.close());
    element.addEventListener('click', event => { if (event.target === element) { const r=element.getBoundingClientRect(); if (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) element.close(); } });
    document.body.append(element);
    return element;
  }
  function sessionCount(total) {
    const last = total % 10, pair = total % 100;
    const word = pair >= 11 && pair <= 14 ? 'сеансов'
      : last === 1 ? 'сеанс' : last >= 2 && last <= 4 ? 'сеанса' : 'сеансов';
    return `${total} ${word}`;
  }
  function fillDialog() {
    const element = document.getElementById('clientLoyaltyLevelsDialog');
    if (!element || !current) return;
    const { facts, incomplete } = current;
    element.querySelector('.loyalty-level-content').innerHTML = `<p class="loyalty-level-total">${sessionCount(facts.total)}</p>
      <p>${incomplete ? 'По доступной истории. Итог уточнится после загрузки и синхронизации.' : 'Завершённые сеансы за всё время.'}</p>
      <p class="loyalty-level-rules">Один завершённый визит — один сеанс, независимо от числа услуг. Отмены и неявки не учитываются. Исправление результата обновляет число сеансов.</p>
      ${facts.imported ? `<p class="loyalty-level-rules">Из импортированной истории: ${facts.imported}. Сводное число и строки этой истории не складываются повторно.</p>` : ''}
      <p class="loyalty-level-rules">Награды настраиваются отдельно. Использование награды не сбрасывает общее число сеансов.</p>`;
  }
  function open() {
    if (!current) return;
    const element = dialog(); fillDialog();
    if (!element.open) element.showModal();
  }
  function render({ client, outcome, complete = true }) {
    const orbit = document.getElementById('clientProfileOrbit');
    if (!orbit || !client) return;
    ensureUI(orbit);
    orbit.removeAttribute('aria-label');
    const facts = count(client, outcome);
    const incomplete = !complete || facts.pending;
    current = { facts, incomplete };
    orbit.classList.add('has-session-frame');
    orbit.querySelector('.loyalty-frame-count').textContent = String(facts.total);
    const avatarInput = orbit.querySelector('[data-client-avatar-input]');
    orbit.querySelector('.client-profile-photo-open').disabled = !avatarInput || avatarInput.disabled || Boolean(avatarInput.closest('.client-avatar-picker')?.hidden);
    const row = document.getElementById('clientLoyaltyLevel');
    if (row) row.innerHTML = `<span><strong>${sessionCount(facts.total)}</strong><small>${incomplete ? 'По доступной истории · ожидает сверки' : 'Как считаются сеансы'}</small></span><span aria-hidden="true">›</span>`;
    fillDialog();
  }
  function reset() { current = null; document.getElementById('clientLoyaltyLevelsDialog')?.close(); }
  window.addEventListener('minuta:provider-session-reset', reset);
  window.PrimeTimeLoyaltyFrames = Object.freeze({ thresholds, level, count, compact, render, reset });
})();
