(function () {
  'use strict';

  const steps = [
    { name: 'Филиал', title: 'Укажите место приёма', description: 'Добавьте активный филиал с адресом для клиентов.', action: 'Добавить филиал', section: 'organizationPeopleSection', target: 'locationCreator' },
    { name: 'Сотрудник', title: 'Выберите, кто принимает клиентов', description: 'Нужен действующий сотрудник с включённым приёмом клиентов. Приглашение ещё не означает, что он присоединился.', action: 'Настроить сотрудников', section: 'organizationPeopleSection', target: 'membersList' },
    { name: 'Услуги', title: 'Настройте услуги сотрудников', description: 'У каждого принимающего сотрудника должна быть активная услуга с продолжительностью. В разделе «Услуги» вы редактируете свой профиль.', action: 'Открыть услуги', view: 'services' },
    { name: 'Рабочее время', title: 'Заполните график команды', description: 'Проверяем активные смены сотрудников в филиалах на ближайшие 14 дней. Учёт смен и онлайн-запись включаются отдельно.', action: 'Открыть график команды', section: 'shiftsPanel' }
  ];
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const clock = value => /^(?:([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?|24:00(?::00)?)$/.test(String(value || ''));
  const timeMinutes = value => Number(String(value).slice(0, 2)) * 60 + Number(String(value).slice(3, 5));
  const day = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Samara', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  const addDays = (iso, count) => new Date(Date.parse(`${iso}T12:00:00Z`) + count * 86400000).toISOString().slice(0, 10);

  // A checklist describes confirmed configuration, never a promise of bookable slots.
  function configuration(organization, response, state, start, end) {
    const locations = (organization?.locations || []).filter(item => item.active === true && String(item.address || '').trim());
    const members = (organization?.members || []).filter(item => item.active === true && item.is_bookable === true);
    const scoped = state === 'ready' && String(response?.organization_id || '') === String(organization?.id || '');
    const manager = role => ['owner', 'admin'].includes(role);
    const limited = scoped && (!manager(organization.current_role) || response.can_manage_team === false
      || (response.current_role != null && !manager(response.current_role)));
    const memberIds = new Set(members.map(member => member.user_id));
    const locationIds = new Set(locations.map(location => location.id));
    const absences = new Map();
    for (const absence of scoped ? response.absences || [] : []) {
      if (absence.active !== true || !memberIds.has(absence.performer_id)) continue;
      if (!absences.has(absence.performer_id)) absences.set(absence.performer_id, []);
      absences.get(absence.performer_id).push(absence);
    }
    const services = scoped ? (response.services || []).filter(item => item.active !== false && memberIds.has(item.performer_id) && Number(item.duration_minutes) > 0 && String(item.name || '').trim()) : [];
    const shifts = scoped ? (response.shifts || []).filter(item => item.active === true && item.shift_date >= start && item.shift_date <= end && locationIds.has(item.location_id) && memberIds.has(item.performer_id) && clock(item.start_time) && clock(item.end_time) && timeMinutes(item.end_time) > timeMinutes(item.start_time) && !absences.get(item.performer_id)?.some(absence => item.shift_date >= absence.starts_on && item.shift_date <= absence.ends_on)) : [];
    const withService = new Set(services.map(item => item.performer_id));
    const withShift = new Set(shifts.map(item => item.performer_id));
    const servicesMissing = members.length - withService.size;
    const shiftsMissing = members.length - withShift.size;
    return [
      { done: locations.length > 0, detail: locations.length ? `${locations[0].name} · ${locations[0].address}` : 'Активный филиал с адресом', id: locations[0]?.id },
      { done: members.length > 0, detail: members.length ? members.map(item => item.display_name || 'Сотрудник').join(', ') : 'Действующий сотрудник, принимающий клиентов', id: members[0]?.user_id },
      { done: scoped && !limited ? members.length > 0 && servicesMissing === 0 : null, detail: limited ? 'Полную проверку команды выполнит владелец' : !scoped ? state === 'loading' ? 'Проверяем сохранённые услуги…' : 'Услуги не удалось проверить' : !members.length ? 'Сначала выберите принимающего сотрудника' : servicesMissing ? `Без активной услуги: ${servicesMissing}` : `${services.length} · у всех принимающих сотрудников` },
      { done: scoped && !limited ? members.length > 0 && shiftsMissing === 0 : null, detail: limited ? 'Полную проверку команды выполнит владелец' : !scoped ? state === 'loading' ? 'Проверяем сохранённые смены…' : 'Смены не удалось проверить' : !members.length ? 'Сначала выберите принимающего сотрудника' : shiftsMissing ? `Без смен в ближайшие 14 дней: ${shiftsMissing}` : `${shifts.length} смен · ближайшие 14 дней` }
    ];
  }

  function createController(options) {
    const { db, getCurrentUser, getSessionGeneration, sessionIsCurrent, requireWrites, notify = () => {}, now = () => new Date(), loadTimeoutMs = 12000 } = options;
    const root = document.getElementById('organizationOverviewSection');
    let organization = null, payload = null, state = 'idle', revision = 0, selected = null, expanded = false, wasVisible = false, disposed = false, hadComplete = false;
    let request = null, form, observer, draft = null, submitted = null, scopeId = '', sessionKey = '';
    let start = '', end = '', dayTimer, copyRevision = 0;
    const drafts = new Map();
    let retryDraft = null;
    const find = selector => root?.querySelector(selector);
    const visible = () => Boolean(root && !root.closest('[hidden]') && root.getAttribute('aria-hidden') !== 'true');

    function mount() {
      if (!root || root.dataset.orgFlow) return;
      const avatar = find('#organizationAvatar'), title = find('#organizationTitle'), status = find('#organizationPublicState'), support = find('.organization-system-details'), help = find('[data-contextual-help]');
      form = find('#organizationForm');
      const error = find('#organizationError');
      root.dataset.orgFlow = 'true';
      root.innerHTML = `<div class="of-org-header"><div class="of-identity"><div class="of-avatar-slot"></div><div class="of-identity-text"><div class="of-title-slot"></div><button class="of-edit" type="button" data-org-action="rename">Изменить название</button></div></div><div class="of-status"><span class="of-dot" aria-hidden="true"></span><span class="of-status-slot"></span></div><div class="of-rename-slot"></div></div><section class="of-setup" aria-label="Основные настройки организации"><div class="of-title-row"><h4>Подготовка к онлайн-записи</h4><span class="of-count" aria-live="polite"></span></div><div class="of-track" role="progressbar" aria-label="Подтверждённые шаги настройки" aria-valuemin="0" aria-valuemax="4"><div class="of-progress"></div></div><div class="of-read-state" role="status" aria-live="polite"></div><div class="of-ready" hidden><div class="of-ready-copy"><span class="of-ready-mark" aria-hidden="true">✓</span><div><h4>Основные настройки заполнены</h4><p>Проверены услуги и смены на ближайшие 14 дней.</p></div></div><button class="of-primary" type="button" data-org-action="manage" aria-controls="organizationFlowSteps" aria-expanded="false">Управлять организацией</button></div><ol class="of-steps" id="organizationFlowSteps"></ol><p class="of-booking-note"></p><p class="of-notice" role="status" aria-live="polite"></p></section><div class="of-footer"><div class="of-support-slot"></div><details class="of-help"><summary>Помощь по настройке</summary><p>Каждый пункт открывает настоящий редактор. Прогресс меняется после успешного сохранения и повторной проверки. Заполненные шаги можно изменить.</p><div class="of-help-slot"></div></details></div>`;
      avatar.className = 'of-avatar'; title.className = 'of-name';
      find('.of-avatar-slot').append(avatar); find('.of-title-slot').append(title); find('.of-status-slot').append(status);
      form.classList.add('of-inline-form', 'of-rename-form'); form.hidden = true;
      // The theme's legacy .primary fill depends on the old overview structure.
      const saveButton = form.querySelector('button[type="submit"]');
      saveButton.classList.remove('primary', 'compact-button'); saveButton.classList.add('of-primary');
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'of-link'; cancel.dataset.orgAction = 'cancel-rename'; cancel.textContent = 'Отмена'; form.append(cancel);
      find('.of-rename-slot').append(form, error);
      support.classList.add('of-support');
      const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'of-link'; copy.dataset.orgAction = 'copy'; copy.textContent = 'Копировать код'; support.append(copy);
      find('.of-support-slot').append(support);
      if (help) find('.of-help-slot').append(help);
      root.addEventListener('click', handleClick);
      root.addEventListener('minuta:workspace-verified', resumeCheck);
      root.addEventListener('minuta:workspace-read-interrupted', resumeCheck);
      form.addEventListener('input', () => { draft = find('#organizationName').value; });
      form.addEventListener('submit', event => {
        if (saveButton.disabled || !organization?.can_manage) { event.preventDefault(); event.stopPropagation(); return; }
        submitted = { id: organization?.id, name: find('#organizationName').value.trim() };
      }, true);
      document.addEventListener('click', handleBrandClick, true);
      document.addEventListener('visibilitychange', checkDay);
      observer = new MutationObserver(checkVisibility);
      [root, root.closest('[data-provider-panel]'), document.getElementById('organizationWorkspace'), document.getElementById('dashboard')].filter(Boolean).forEach(node => observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'class'] }));
    }

    function resumeCheck(event) {
      if (event.type === 'minuta:workspace-read-interrupted') submitted = null;
      if (organization && visible() && !request) void load();
    }

    function checkVisibility() {
      const shown = visible();
      if (!shown) clearTimeout(dayTimer);
      if (shown && !wasVisible && organization?.id) {
        if(globalThis.offlineWorkspace?.offline()){wasVisible=true;void load();return;}
        // The shift RPC alone cannot refresh the address, role or public booking flag.
        const refresh = new Event('minuta:refresh-organization', { cancelable: true });
        if (root.dispatchEvent(refresh)) void load();
        else {
          revision++; request = null;
          if (!payload || start !== day(now())) { payload = null; state = 'loading'; render(); }
        }
      }
      wasVisible = shown;
    }
    function checkDay() {
      if (!organization || disposed || document.hidden || !visible()) return;
      if (day(now()) !== start) void load();
      else scheduleDayCheck();
    }
    function scheduleDayCheck() {
      clearTimeout(dayTimer);
      // Project calendar: midnight in Samara (UTC+4).
      const midnight = Date.parse(addDays(start, 1) + 'T00:00:00+04:00');
      dayTimer = setTimeout(checkDay, Math.max(100, midnight - now().getTime() + 50));
    }
    function handleBrandClick(event) {
      if (event.target.closest('[data-edit-provider-business]') && organization?.can_manage) openRename();
    }
    function openRename() {
      if (!organization?.can_manage || !requireWrites()) return;
      form.hidden = false; find('#organizationName').focus();
    }

    function render() {
      if (!root?.dataset.orgFlow || !organization) return;
      const focusedButton = document.activeElement?.closest('[data-org-index]');
      const focusedIndex = focusedButton && root.contains(focusedButton) ? Number(focusedButton.dataset.orgIndex) : null;
      const snapshots = configuration(organization, payload, state, start, end);
      const completed = snapshots.filter(item => item.done === true).length;
      const allDone = completed === 4;
      if (allDone && !hadComplete) { selected = null; expanded = false; }
      hadComplete = allDone;
      const active = selected ?? snapshots.findIndex(item => item.done !== true);
      const checking = state === 'loading' || state === 'idle';
      find('.of-setup').classList.toggle('is-checking', checking);
      find('.of-count').textContent = checking ? 'Проверяем…' : `${completed} из 4${snapshots.some(item => item.done === null) ? ' · проверка неполная' : ''}`;
      find('.of-track').setAttribute('aria-valuenow', String(completed)); find('.of-progress').style.width = `${completed * 25}%`;
      find('.of-ready').hidden = !allDone && !checking;
      find('[data-org-action="manage"]').setAttribute('aria-expanded', String(expanded));
      find('.of-steps').hidden = checking || (allDone && !expanded);
      find('.of-steps').classList.toggle('is-summary', allDone && selected === null);
      find('.of-read-state').innerHTML = state === 'error' ? 'Не удалось проверить услуги и смены. Прогресс по ним не подтверждён. <button class="of-secondary" type="button" data-org-action="retry">Повторить проверку</button>' : '';
      find('.of-read-state').hidden = state !== 'error';
      find('.of-status').classList.toggle('is-on', organization.public_booking_enabled === true);
      find('.of-booking-note').textContent = organization.public_booking_enabled === true ? 'Онлайн-запись команды включена. Доступное время зависит от услуг, смен и правил записи.' : 'Онлайн-запись команды выключена. Заполнение шагов её не включает; самостоятельное включение пока недоступно.';
      find('[data-org-action="rename"]').hidden = !organization.can_manage;
      find('.of-steps').innerHTML = steps.map((step, index) => {
        const item = snapshots[index], chosen = active === index && (!allDone || selected !== null);
        const done = item.done === true;
        const editLabel = index < 2 && !organization.can_manage ? 'Посмотреть' : done ? 'Изменить' : step.action;
        return `<li class="of-step ${done ? 'is-done' : ''} ${chosen ? 'is-active' : ''}" data-org-step="${index}" style="${!allDone || selected !== null ? chosen ? 'grid-column:1;grid-row:1 / span 3' : `grid-column:2;grid-row:${index < active ? index + 1 : index}` : ''}">${chosen ? `<div class="of-active-heading"><span class="of-step-number" aria-hidden="true">${done ? '✓' : index + 1}</span><h4>${done ? step.name : step.title}</h4></div><p class="of-active-desc">${escape(done ? item.detail : step.description)}</p><button class="of-primary of-step-action" type="button" data-org-action="open" data-org-index="${index}">${escape(editLabel)} <span aria-hidden="true">→</span></button>` : `<button class="of-step-open" type="button" data-org-action="select" data-org-index="${index}" aria-label="${escape(step.name)}: ${done ? 'заполнено' : item.done === null ? 'не проверено' : 'нужно настроить'}"><span class="of-step-number" aria-hidden="true">${done ? '✓' : index + 1}</span><span class="of-step-label"><span class="of-step-title">${step.name}</span><span class="of-step-desc">${escape(item.detail)}</span></span><span class="of-step-arrow" aria-hidden="true">›</span></button>`}</li>`;
      }).join('');
      if (focusedIndex !== null && visible()) {
        const replacement = find(`[data-org-index="${focusedIndex}"]`) || (allDone ? find('[data-org-action="manage"]') : null);
        replacement?.focus({ preventScroll: true });
      }
    }

    async function load() {
      if (disposed || !organization?.id || !getCurrentUser()?.id) return { ok: false };
      if (globalThis.offlineWorkspace?.offline()) {
        const copy=globalThis.offlineWorkspace.panelData('organization')?.[0];
        ++revision; request=null;
        start=day(now());end=addDays(start,13);
        payload=copy?.organization_id===organization.id && copy.start===start?copy:null;
        state=payload?'ready':'error';render();return {ok:false,cached:!!payload};
      }
      if (request && start === day(now())) return request;
      if (find('.of-notice').textContent === 'Настройки проверены') find('.of-notice').textContent = '';
      const id = organization.id, user = getCurrentUser().id, generation = getSessionGeneration(), token = ++revision;
      if (!payload || start !== day(now())) { payload = null; state = 'loading'; render(); }
      start = day(now()); end = addDays(start, 13); scheduleDayCheck();
      const operation = (async () => {
        let timer, response;
        try {
          response = await Promise.race([db.rpc('get_minuta_shift_workspace', { p_organization: id, p_start: start, p_end: end }), new Promise(resolve => { timer = setTimeout(() => resolve({ error: { code: 'TIMEOUT' } }), loadTimeoutMs); })]);
        } catch (error) { response = { error }; }
        finally { clearTimeout(timer); }
        if (disposed || token !== revision || organization?.id !== id || !sessionIsCurrent(user, generation)) return { ok: false, stale: true };
        const data = response?.data;
        if (response?.error || String(data?.organization_id || '') !== String(id) || !['services', 'shifts', 'absences'].every(key => Array.isArray(data?.[key]) && data[key].every(item => item && typeof item === 'object' && !Array.isArray(item)))) { state = 'error'; payload = null; }
        else { state = 'ready'; payload = data; }
        render(); return { ok: state === 'ready' };
      })();
      request = operation;
      try { return await operation; } finally { if (request === operation) request = null; }
    }

    function setOrganization(next) {
      const nextSessionKey = `${getCurrentUser()?.id || ''}:${getSessionGeneration()}`;
      if (sessionKey !== nextSessionKey || !next) {
        const retry = !next && sessionKey === nextSessionKey && root?.dataset.retryWorkspace === 'true';
        if (!retry) { drafts.clear(); retryDraft = null; }
        else if (scopeId && organization?.can_manage && draft !== null && draft !== organization.name) {
          retryDraft = { id: scopeId, text: draft };
        }
        clearTimeout(dayTimer);
        scopeId = ''; draft = null; submitted = null;
        if (form) form.hidden = true;
      }
      sessionKey = nextSessionKey;
      const changed = Boolean(next && scopeId !== next.id);
      if (changed && scopeId && draft !== null && draft !== organization?.name) drafts.set(scopeId, draft);
      if (changed || !next?.can_manage) {
        copyRevision++;
        find('.of-notice').textContent = '';
        find('#organizationError').hidden = true;
        find('#organizationError').textContent = '';
      }
      revision += 1; request = null; payload = null; state = 'idle';
      organization = next ? { ...next, locations: (next.locations || []).map(item => ({ ...item })), members: (next.members || []).map(item => ({ ...item })) } : null;
      if (changed) { selected = null; expanded = false; hadComplete = false; draft = null; submitted = null; if (form) form.hidden = true; }
      if (!next) { wasVisible = false; return; }
      // Only the first successful recovery can restore this temporary draft.
      if (retryDraft?.id === next.id && next.can_manage) drafts.set(next.id, retryDraft.text);
      retryDraft = null;
      scopeId = next.id;
      if (!next.can_manage) {
        draft = null; submitted = null; form.hidden = true;
      } else if (changed && drafts.has(scopeId)) {
        draft = drafts.get(scopeId);
        find('#organizationName').value = draft;
        form.hidden = false;
      }
      drafts.delete(scopeId);
      find('[data-org-action="copy"]').disabled = !next.public_slug;
      if (submitted?.id === next.id) {
        if (next.name === submitted.name) {
          const changedWhileSaving = draft !== null && draft.trim() !== submitted.name;
          form.hidden = !changedWhileSaving;
          if (changedWhileSaving) find('#organizationName').value = draft; else draft = null;
          submitted = null;
          find('.of-notice').textContent = changedWhileSaving ? 'Название сохранено. Новое изменение ещё не сохранено.' : 'Название сохранено';
        }
        else if (draft !== null) find('#organizationName').value = draft;
      } else if (!changed && !form.hidden && draft !== null) find('#organizationName').value = draft;
      render();
      wasVisible = visible();
      if (wasVisible) return load();
      return Promise.resolve({ ok: false, pending: true });
    }

    function navigate(index) {
      const step = steps[index];
      if (!step) return;
      if (options.navigate) return options.navigate({ ...step, index, snapshot: configuration(organization, payload, state, start, end)[index] });
      if (step.view) { document.querySelector(`[data-provider-view="${step.view}"]`)?.click(); return; }
      document.querySelector(`#organizationSectionNav [data-section-target="${step.section}"]`)?.click();
      let target = document.getElementById(step.target || step.section);
      const id = configuration(organization, payload, state, start, end)[index]?.id;
      if (index === 0 && id) target = Array.from(document.querySelectorAll('[data-location-card], [data-people-location]')).find(node => (node.dataset.locationCard || node.dataset.peopleLocation) === id) || target;
      if (index === 1 && id) target = Array.from(document.querySelectorAll('[data-member-card], [data-people-member]')).find(node => (node.dataset.memberCard || node.dataset.peopleMember) === id) || target;
      if (target?.tagName === 'DETAILS') target.open = true;
      if (index < 2 && target) {
        const targetOrg = organization.id;
        // Let the host navigation focus its section and mobile details finish closing.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (disposed || targetOrg !== organization?.id || !target.isConnected || target.closest('[hidden]')) return;
          const field = target.querySelector('input:not([type="hidden"]):not(:disabled),select:not(:disabled),button:not(:disabled)');
          const nav = document.getElementById('organizationSectionNav');
          const bar = nav?.closest('.organization-group-navigation') || nav;
          const top = (bar?.getBoundingClientRect().height || 0) + 24;
          window.scrollBy({ top: target.getBoundingClientRect().top - top, behavior: 'instant' });
          field?.focus({ preventScroll: true });
        }));
        return;
      }
      target?.scrollIntoView({ block: 'start', behavior: 'auto' });
      target?.querySelector('input:not([type="hidden"]),select,button')?.focus({ preventScroll: true });
    }

    async function handleClick(event) {
      const button = event.target.closest('[data-org-action]');
      if (!button || !root.contains(button)) return;
      const action = button.dataset.orgAction;
      if (action === 'rename') openRename();
      if (action === 'cancel-rename') { if (form.querySelector('button[type="submit"]')?.disabled) return; form.hidden = true; draft = null; submitted = null; find('#organizationName').value = organization.name; find('[data-org-action="rename"]').focus(); }
      if (action === 'manage') { expanded = !expanded; selected = null; render(); }
      if (action === 'select') { selected = Number(button.dataset.orgIndex); expanded = true; render(); find(`[data-org-step="${selected}"] button`)?.focus(); }
      if (action === 'open') navigate(Number(button.dataset.orgIndex));
      if (action === 'retry') { const result = await load(); if (result.ok) find('.of-notice').textContent = 'Настройки проверены'; }
      if (action === 'copy') {
        const token = ++copyRevision;
        find('.of-notice').textContent = '';
        if (!organization?.public_slug) return;
        try {
          await navigator.clipboard.writeText(String(organization.public_slug));
          if (token === copyRevision) find('.of-notice').textContent = 'Код скопирован';
        }
        catch { if (token === copyRevision) notify('Не удалось скопировать код. Его можно выделить в данных для поддержки.'); }
      }
    }
    function reset() { clearTimeout(dayTimer); drafts.clear(); retryDraft = null; copyRevision++; revision += 1; request = null; organization = null; payload = null; state = 'idle'; selected = null; expanded = false; hadComplete = false; draft = null; submitted = null; scopeId = ''; if (form) form.hidden = true; }
    function dispose() { reset(); disposed = true; document.removeEventListener('visibilitychange', checkDay); observer?.disconnect(); root?.removeEventListener('click', handleClick); root?.removeEventListener('minuta:workspace-verified', resumeCheck); root?.removeEventListener('minuta:workspace-read-interrupted', resumeCheck); document.removeEventListener('click', handleBrandClick, true); }
    return { bind: mount, setOrganization, load, reset, dispose };
  }
  window.MinutaOrganizationFlow = { createController, configuration };
})();
