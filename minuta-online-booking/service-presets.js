(() => {
  'use strict';

  const catalog = window.MinutaServicePresetCatalog;
  if (!catalog) return;

  let dialog = null;
  let state = null;
  let context = null;
  let busy = false;
  let opening = null;
  let customSubmit = null;
  let savingCustom = false;

  const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, symbol => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' })[symbol]);
  const requestId = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const selectedDrafts = () => [...state.drafts.values()];
  const existingByName = () => new Map((context?.existingServices || []).map(item => [catalog.normalizeName(item.name), item]));
  const existingFor = (name, index = existingByName()) => index.get(catalog.normalizeName(name)) || null;
  const rubles = value => `${Number(value || 0).toLocaleString('ru-RU')} ₽`;
  const customSaving = () => state?.custom && savingCustom;

  function newState(professionIds = []) {
    return {
      step: 1,
      professionIds: [...new Set(professionIds.filter(id => catalog.profession(id)))],
      drafts: new Map(),
      expanded: new Set(),
      search: '',
      professionSearch: '',
      custom: false,
      customPrepared: false,
      requestId: requestId(),
      error: ''
    };
  }

  function mount() {
    if (dialog) return;
    dialog = document.createElement('dialog');
    dialog.id = 'servicePresetsDialog';
    dialog.className = 'service-presets-dialog';
    dialog.setAttribute('aria-labelledby', 'servicePresetsTitle');
    dialog.addEventListener('click', handleClick);
    dialog.addEventListener('input', handleInput);
    dialog.addEventListener('change', handleInput);
    dialog.addEventListener('cancel', event => {
      if (busy || customSaving()) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      // A queued close event may arrive after the next account has opened this dialog.
      if (dialog.open || !context) return;
      context?.onCustomClose?.();
      context?.onClose?.();
    });
    document.body.append(dialog);
  }

  window.addEventListener('minuta:provider-session-reset', () => {
    if (opening) opening.button.disabled = false;
    opening = null;
    context = state = null;
    busy = savingCustom = false;
    if (!dialog) return;
    const form = document.querySelector('#serviceForm');
    if (form) {
      window.MinutaServiceStudio?.reset?.(form);
      if (customSubmit && !form.contains(customSubmit)) form.append(customSubmit);
      if (dialog.contains(form)) document.querySelector('#serviceCreatorContent').append(form);
    }
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
    dialog.classList.remove('service-studio');
  });

  const professionIcons = {
    massage_therapist: 'M3 16h18M4 20h16M6 12c1-3 3-4 6-4s5 1 6 4zM9 7c0-2 1-3 3-3s3 1 3 3',
    nail_artist: 'M7 21V8a5 5 0 0 1 10 0v13M9 11V8a3 3 0 0 1 6 0v3zM19 3v4m-2-2h4',
    hair_stylist: 'M9 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 9l13 10M8 15 21 5',
    barber: 'M7 3h10v10l-2 3H9l-2-3zM7 7h10M10 3v4m4-4v4M9 16v5h6v-5',
    brow_artist: 'M2 10Q7 4 14 7l8 4Q10 7 2 13zM5 16q6 4 13-1',
    lash_artist: 'M2 10Q12 20 22 10M5 13l-2 3m6-1-1 4m6-4 1 4m4-6 2 3',
    esthetician: 'M5 8q0 12 7 13 7-1 7-13Q12 0 5 8M8 12h1m6 0h1m-6 4q2 2 4 0M19 2v5m-2-3h4',
    makeup_artist: 'M6 21h12v-8H6zM8 13V6l8-4v11M8 9h8',
    depilation_artist: 'M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-13M9 15q0 3 3 3',
    tattoo_piercing_artist: 'M3 21l4-7L17 4l3 3-10 10zM7 14l3 3M5 4v6M2 7h6M17 14v6m-3-3h6',
    spa_body_care: 'M12 20Q4 11 12 3q8 8 0 17M12 20Q2 20 2 9q4 0 7 4m3 7q10 0 10-11-4 0-7 4',
    fitness_yoga_coach: 'M2 10v4m20-4v4M5 6h3v12H5zm11 0h3v12h-3zM8 12h8',
    tire_fitter: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 11v2',
    auto_mechanic: 'M21 7a6 6 0 0 1-8 7l-7 7-3-3 7-7a6 6 0 0 1 7-8l-4 4 4 4z',
    auto_detailer: 'M3 17V11l3-6h12l3 6v6H3zm1-7h16M6 14h2m8 0h2M5 17v3m14-3v3',
    pet_groomer: 'M6 16Q12 5 18 16q3 6-6 3-9 3-6-3M5 9a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0M10 5a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0M17 5a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0M22 9a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0',
    tutor: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
    photographer: 'M2 8h5l2-3h6l2 3h5v12H2zM16 14a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    device_repair: 'M4 5h16v12H4zM2 20h20M9 11h6m-3-3v6',
    cleaner: 'M11 3q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9M19 2v5m-2-2h4'
  };
  const pickerIcon = path => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;

  function professionStep() {
    return `
      <h2 id="servicePresetsTitle">Чем вы занимаетесь?</h2>
      <p>Можно выбрать несколько профессий</p>
      <div class="profession-tools">
        <label>${pickerIcon('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6')}<input aria-label="Поиск профессии" type="search" value="${escapeHtml(state.professionSearch)}" placeholder="Найти профессию" data-service-professions-search></label>
        <button type="button" data-start-custom-service>${pickerIcon('M5 12h14M12 5v14')}Своя услуга</button>
      </div>
      ${professionResults()}`;
  }

  function professionResults() {
    const matches = catalog.searchProfessions(state.professionSearch);
    return `<div class="profession-results"><strong>${state.professionSearch ? 'Результаты поиска' : 'Все профессии'}</strong><span>${matches.length} из ${catalog.professions.length}</span></div>
      <fieldset class="service-profession-grid">
        <legend class="sr-only">Направления работы</legend>
        ${matches.map(item => {
          const selected = state.professionIds.includes(item.id);
          return `<label class="service-profession-chip${selected ? ' is-selected' : ''}"><input type="checkbox" value="${item.id}" data-service-profession ${selected ? 'checked' : ''}>${pickerIcon(professionIcons[item.id] || "M5 12h14M12 5v14")}<span>${escapeHtml(item.label)}</span><i aria-hidden="true">✓</i></label>`;
        }).join('')}
      </fieldset>${matches.length ? '' : '<p class="service-presets-empty">Профессия не найдена. Можно создать свою услугу выше.</p>'}`;
  }

  function presetButton(item, index) {
    const existing = existingFor(item.name, index);
    const selected = state.drafts.has(item.id);
    const status = existing ? 'Уже добавлено' : selected ? 'Выбрано' : `${item.defaultDuration} мин`;
    return `<button class="service-preset-option${selected ? ' is-selected' : ''}${existing ? ' is-existing' : ''}" type="button" data-service-preset="${item.id}" aria-pressed="${selected}" ${existing ? `data-existing-service="${escapeHtml(existing.id)}"` : ''}>
      <span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.category)}</small></span><b>${status}</b>
    </button>`;
  }

  function presetGroups(index = existingByName()) {
    const button = item => presetButton(item, index);
    const search = state.search.trim();
    if (search) {
      const results = catalog.search(search, state.professionIds);
      return `<section class="service-preset-group"><div class="service-preset-group-head"><h3>Результаты</h3><span>${results.length}</span></div><div class="service-preset-options">${results.length ? results.map(button).join('') : '<p class="service-presets-empty">Ничего не найдено. Добавьте свою услугу.</p>'}</div></section>`;
    }
    return state.professionIds.map(id => {
      const profession = catalog.profession(id);
      const expanded = state.expanded.has(id);
      const visible = expanded ? profession.services : profession.services.slice(0, 6);
      return `<section class="service-preset-group"><div class="service-preset-group-head"><h3>${escapeHtml(profession.label)}</h3><span>${profession.services.length}</span></div><div class="service-preset-options">${visible.map(button).join('')}</div>${profession.services.length > 6 ? `<button class="service-presets-more" type="button" data-service-presets-more="${id}" aria-expanded="${expanded}">${expanded ? 'Скрыть дополнительные' : `Показать ещё · ${profession.services.length - 6}`}</button>` : ''}</section>`;
    }).join('');
  }

  function draftCard(item, index) {
    const existing = existingFor(item.name, index);
    return `<article class="service-preset-draft" data-service-draft="${escapeHtml(item.itemId)}">
      <div class="service-preset-draft-head"><strong>${item.presetId ? 'Черновик услуги' : 'Своя услуга'}</strong><button type="button" data-remove-service-draft="${escapeHtml(item.itemId)}" aria-label="Убрать услугу">Убрать</button></div>
      <label><span>Название</span><input maxlength="120" value="${escapeHtml(item.name)}" data-draft-name required></label>
      <div><label><span>Длительность, мин</span><input type="number" inputmode="numeric" min="5" max="480" step="1" value="${escapeHtml(item.duration)}" data-draft-duration required></label><label><span>Цена, ₽</span><input type="number" inputmode="numeric" min="0" max="1000000" step="1" placeholder="Введите свою" value="${escapeHtml(item.price)}" data-draft-price required></label></div>
      ${existing ? `<p class="service-preset-duplicate">Услуга с таким названием уже добавлена.</p>` : ''}
    </article>`;
  }

  function serviceStep() {
    const index = existingByName();
    const drafts = selectedDrafts();
    return `
      <div class="service-presets-heading compact">
        <small>Выберите нужное</small>
        <h2 id="servicePresetsTitle">Типичные услуги</h2>
        <p>Одно нажатие добавляет черновик. Название и длительность можно изменить, цену укажите свою.</p>
      </div>
      <label class="service-presets-search"><span class="sr-only">Поиск услуг</span><input type="search" value="${escapeHtml(state.search)}" placeholder="Найти услугу" data-service-presets-search></label>
      <div class="service-preset-groups">${presetGroups(index)}</div>
      <button class="service-presets-own" type="button" data-add-custom-service>+ Своя услуга</button>
      <section class="service-preset-drafts" aria-live="polite"><div class="service-preset-drafts-title"><h3>Выбрано</h3><span>${drafts.length}</span></div>${drafts.length ? drafts.map(item => draftCard(item, index)).join('') : '<p class="service-presets-empty">Выберите одну или несколько услуг выше.</p>'}</section>`;
  }

  function serviceCount(count) {
    const form = new Intl.PluralRules('ru').select(count);
    return count + ' ' + (form === 'one' ? 'услугу' : form === 'few' ? 'услуги' : 'услуг');
  }

  function reviewStep() {
    if (state.saved) return '<div class="service-presets-heading compact"><h2 id="servicePresetsTitle">Услуги сохранены</h2></div>';
    const drafts = selectedDrafts();
    return `
      <div class="service-presets-heading compact">
        <small>Проверка</small>
        <h2 id="servicePresetsTitle">Добавить ${serviceCount(drafts.length)}?</h2>
        <p>Они появятся у клиентов только после нажатия кнопки. Существующие услуги не изменятся.</p>
      </div>
      <div class="service-preset-review">${drafts.map(item => `<article><div><strong>${escapeHtml(item.name)}</strong><small>${item.duration} мин</small></div><b>${rubles(item.price)}</b></article>`).join('')}</div>`;
  }

  function validationMessage() {
    const drafts = selectedDrafts();
    if (!drafts.length) return 'Выберите хотя бы одну услугу или добавьте свою.';
    if (drafts.length > 100) return 'За один раз можно добавить до 100 услуг. Уберите лишние строки.';
    const names = drafts.map(item => catalog.normalizeName(item.name));
    if (names.some(name => name.length < 2)) return 'Укажите название каждой услуги.';
    if (new Set(names).size !== names.length) return 'Названия выбранных услуг должны различаться.';
    const index = existingByName();
    if (drafts.some(item => existingFor(item.name, index))) return 'Одна из услуг уже добавлена. Уберите её или измените название.';
    if (drafts.some(item => !Number.isInteger(Number(item.duration)) || Number(item.duration) < 5 || Number(item.duration) > 480)) return 'Длительность должна быть от 5 до 480 минут.';
    if (drafts.some(item => item.price === '' || !Number.isInteger(Number(item.price)) || Number(item.price) < 0 || Number(item.price) > 1000000)) return 'Укажите свою цену в целых рублях для каждой услуги.';
    return '';
  }

  function shell() {
    const customForm = document.querySelector('#serviceForm');
    customSubmit ||= customForm?.querySelector('button[type="submit"]');
    if (customForm && customSubmit && !customForm.contains(customSubmit)) customForm.append(customSubmit);
    // Keep the original form node, file input and event listeners through wizard renders.
    if (customForm && dialog.contains(customForm)) document.querySelector('#serviceCreatorContent').append(customForm);
    const first = state.step === 1 && !state.custom;
    const last = state.step === 3;
    const nextLabel = state.saved ? 'Закрыть' : last ? 'Добавить услуги' : 'Продолжить';
    dialog.classList.toggle("profession-picker", first);
    const studio = state.custom && customForm && customSubmit && window.MinutaServiceStudio;
    dialog.classList.toggle('service-studio', Boolean(studio));
    if (studio) {
      studio.mount(dialog, customForm, customSubmit);
      return;
    }
    dialog.innerHTML = `<div class="service-presets-shell">
      ${first ? `<header class="profession-head">
        <strong>Добавить услугу</strong>
        <ol aria-label="Этапы добавления"><li aria-current="step">Профессия</li><li>Услуги</li><li>Проверка</li></ol>
        <button type="button" data-close-service-presets aria-label="Закрыть">${pickerIcon('M6 6l12 12M18 6 6 18')}</button>
      </header>` : `<header class="service-presets-top"><button type="button" data-service-presets-back ${first || state.saved ? 'hidden' : ''} aria-label="Назад">←</button><span>${state.custom ? 'Своя услуга' : `Шаг ${state.step} из 3`}</span><button type="button" data-close-service-presets aria-label="Закрыть">×</button></header>`}
      <main>${state.custom ? '<div class="service-presets-heading compact"><h2 id="servicePresetsTitle">Своя услуга</h2><p>Укажите название, длительность и цену. Дополнения к карточке — по желанию.</p></div><div data-custom-service-slot></div>' : first ? professionStep() : state.step === 2 ? serviceStep() : reviewStep()}</main>
      ${state.custom ? '<footer data-custom-service-footer><span></span></footer>' : `<footer>${state.error ? `<p role="alert" tabindex="-1">${escapeHtml(state.error)}</p>` : first ? `<span aria-live="polite" data-profession-count>Выбрано: ${state.professionIds.length}</span>` : '<span></span>'}<button class="primary" type="button" data-service-presets-next ${busy ? 'disabled' : ''}>${busy ? 'Добавляем…' : nextLabel}${first ? pickerIcon('M3 12h17m-7-7 7 7-7 7') : ''}</button></footer>`}
    </div>`;
    if (state.custom && customForm) dialog.querySelector('[data-custom-service-slot]').append(customForm);
    if (state.custom && customSubmit) {
      customSubmit.setAttribute('form', 'serviceForm');
      dialog.querySelector('[data-custom-service-footer]').append(customSubmit);
    }
  }

  function render(focusSelector = '') {
    if (!dialog || !state) return;
    shell();
    if (focusSelector) dialog.querySelector(focusSelector)?.focus();
  }

  function togglePreset(id) {
    const preset = catalog.preset(id);
    if (!preset) return;
    const existing = existingFor(preset.name);
    if (existing) {
      dialog.close();
      context?.onExisting?.(existing);
      return;
    }
    if (state.drafts.has(id)) state.drafts.delete(id);
    else state.drafts.set(id, { itemId:id, presetId:id, professionId:preset.professionId, name:preset.name, duration:preset.defaultDuration, price:'' });
  }

  function customDraft() {
    const itemId = `custom-${requestId()}`;
    state.drafts.set(itemId, { itemId, presetId:null, professionId:null, name:'', duration:60, price:'' });
    return itemId;
  }

  async function save() {
    const owner = state;
    if (context.isCurrentUser && !context.isCurrentUser()) { state.error = 'Аккаунт изменился. Закройте окно и откройте добавление заново.'; render('[role="alert"]'); return; }
    const error = validationMessage();
    if (error) { state.error = error; state.step = 2; render('[data-draft-price]'); return; }
    if (!navigator.onLine) { state.error = 'Нет соединения. Черновик сохранён в этом окне — повторите после подключения.'; render(); return; }
    busy = true;
    state.error = '';
    render();
    const payload = selectedDrafts().map(item => ({
      item_id:item.itemId,
      preset_id:item.presetId,
      name:item.name.trim().replace(/\s+/g, ' '),
      duration_minutes:Number(item.duration),
      price_rub:Number(item.price)
    }));
    try {
      const result = await context.db.rpc('create_provider_services_from_presets_v160', {
        p_request:state.requestId,
        p_catalog_version:catalog.version,
        p_professions:state.professionIds,
        p_services:payload
      });
      if (state !== owner) return;
      if (context.isCurrentUser && !context.isCurrentUser()) { busy = false; dialog.close(); return; }
      if (result.error) throw result.error;
      try {
        const refreshed = await context.onSaved?.(result.data);
        if (state !== owner) return;
        if (refreshed === false) throw new Error('service_refresh_unconfirmed');
      } catch {
        if (state !== owner) return;
        busy = false;
        state.saved = true;
        state.error = 'Не удалось подтвердить обновление списка. Обновите страницу.';
        render('[role="alert"]');
        return;
      }
      if (state !== owner) return;
      busy = false;
      dialog.close();
    } catch (error) {
      if (state !== owner) return;
      busy = false;
      const message = String(error?.message || error || '');
      state.error = /service_preset_request_conflict/.test(message)
        ? 'Черновик изменился после прошлой попытки. Закройте окно и откройте его снова.'
        : /duplicate_service_name/.test(message)
          ? 'Одна из услуг уже добавлена. Обновите список и проверьте названия.'
          : /invalid_service_preset|invalid_profession/.test(message)
            ? 'Каталог обновился. Закройте окно, обновите страницу и выберите услуги снова.'
            : /42501|permission|auth/i.test(message)
              ? 'Недостаточно прав. Войдите в кабинет заново.'
              : 'Результат не подтверждён. Повторите без изменения списка или обновите страницу.';
      render('[role="alert"]');
    }
  }

  function handleClick(event) {
    const button = event.target.closest('button');
    if (!button || busy || customSaving()) return;
    if (state.saved || button.matches('[data-close-service-presets]')) { dialog.close(); return; }
    if (button.matches('[data-service-presets-back]')) { if (state.custom) state.custom = false; else state.step = Math.max(1, state.step - 1); state.error = ''; render(); return; }
    if (button.matches('[data-start-custom-service]')) {
      if (context.prepareCustom && document.querySelector('#serviceForm')) {
        if (!state.customPrepared) { context.prepareCustom(); state.customPrepared = true; }
        state.custom = true;
        render(window.MinutaServiceStudio ? '' : '#serviceName');
      } else { const id = customDraft(); state.step = 2; render(`[data-service-draft="${id}"] input`); }
      return;
    }
    if (button.matches('[data-service-preset]')) { togglePreset(button.dataset.servicePreset); state.error = ''; render(`[data-service-preset="${button.dataset.servicePreset}"]`); return; }
    if (button.matches('[data-service-presets-more]')) {
      const id = button.dataset.servicePresetsMore;
      state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id);
      render(`[data-service-presets-more="${id}"]`);
      return;
    }
    if (button.matches('[data-add-custom-service]')) { const id = customDraft(); render(`[data-service-draft="${id}"] input`); return; }
    if (button.matches('[data-remove-service-draft]')) { state.drafts.delete(button.dataset.removeServiceDraft); state.error = ''; render('[data-add-custom-service]'); return; }
    if (button.matches('[data-service-presets-next]')) {
      if (state.step === 1) {
        if (!state.professionIds.length) { state.error = 'Выберите хотя бы одно направление.'; render(); return; }
        state.step = 2; state.error = ''; render('[data-service-presets-search]'); return;
      }
      if (state.step === 2) {
        const error = validationMessage();
        if (error) { state.error = error; render(); return; }
        state.step = 3; state.error = ''; render('[data-service-presets-next]'); return;
      }
      void save();
    }
  }

  function handleInput(event) {
    if (!state || busy) return;
    const target = event.target;
    if (target.matches('[data-service-profession]')) {
      const chosen = new Set(state.professionIds);
      target.checked ? chosen.add(target.value) : chosen.delete(target.value);
      state.professionIds = [...chosen];
      for (const [id, draft] of state.drafts) {
        if (draft.professionId && !state.professionIds.includes(draft.professionId)) state.drafts.delete(id);
      }
      for (const id of state.expanded) {
        if (!state.professionIds.includes(id)) state.expanded.delete(id);
      }
      state.error = '';
      const footer = dialog.querySelector('footer');
      footer.querySelector('[role="alert"]')?.remove();
      if (!footer.querySelector('[data-profession-count]')) footer.insertAdjacentHTML('afterbegin', '<span aria-live="polite" data-profession-count></span>');
      footer.querySelector('[data-profession-count]').textContent = 'Выбрано: ' + chosen.size;
      target.closest('label')?.classList.toggle('is-selected', target.checked);
      return;
    }
    if (target.matches('[data-service-presets-search], [data-service-professions-search]')) {
      // Keep the active input mounted: removing it can fire change during blur.
      if (event.type !== 'input') return;
      if (target.matches('[data-service-professions-search]')) {
        state.professionSearch = target.value;
        const main = target.closest('main');
        main.querySelectorAll(':scope > .profession-results, :scope > .service-profession-grid, :scope > .service-presets-empty').forEach(node => node.remove());
        main.insertAdjacentHTML('beforeend', professionResults());
      } else {
        state.search = target.value;
        dialog.querySelector('.service-preset-groups').innerHTML = presetGroups();
      }
      return;
    }
    const card = target.closest('[data-service-draft]');
    const draft = card ? state.drafts.get(card.dataset.serviceDraft) : null;
    if (!draft) return;
    if (target.matches('[data-draft-name]')) draft.name = target.value;
    if (target.matches('[data-draft-duration]')) draft.duration = Number(target.value);
    if (target.matches('[data-draft-price]')) draft.price = target.value;
    state.error = '';
    card.querySelector('.service-preset-duplicate')?.remove();
    if (target.matches('[data-draft-name]') && existingFor(target.value)) {
      card.insertAdjacentHTML('beforeend', '<p class="service-preset-duplicate">Услуга с таким названием уже добавлена.</p>');
    }
  }

  function open(options = {}) {
    mount();
    context = options;
    state = newState(options.professionIds || []);
    busy = false;
    render();
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('[data-close-service-presets]')?.focus({ preventScroll:true });
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-open-service-presets], [data-open-service-creator]');
    if (!button || opening) return;
    if (typeof currentUser === 'undefined' || !currentUser?.id || typeof db === 'undefined') return;
    const user = currentUser;
    const request = {button};
    opening = request;
    button.disabled = true;
    let professionIds = Array.isArray(currentUser.user_metadata?.minuta_profession_ids) ? currentUser.user_metadata.minuta_profession_ids : [];
    try {
      const { data, error } = await db.rpc('get_provider_service_preset_state_v160');
      if (!error && data?.catalog_version && Array.isArray(data?.profession_ids)) professionIds = data.profession_ids;
    } catch {}
    if (opening !== request) return;
    opening = null;
    button.disabled = false;
    if (typeof currentUser === 'undefined' || currentUser?.id !== user.id) return;
    open({
      db,
      user,
      existingServices:typeof ownServices === 'undefined' ? [] : ownServices,
      professionIds,
      isCurrentUser:() => typeof currentUser !== 'undefined' && currentUser?.id === user.id,
      prepareCustom:typeof prepareServiceCreator === 'function' ? prepareServiceCreator : null,
      onCustomClose:() => { if (typeof resetServicePublicCardPhotoPreview === 'function') resetServicePublicCardPhotoPreview('create'); },
      onSaved:async result => {
        if (typeof refreshAfterWrite === 'function' && await refreshAfterWrite() === false) return false;
        if (context?.user !== user || typeof currentUser === 'undefined' || currentUser?.id !== user.id) return;
        if (typeof notify === 'function') notify(result?.created_count ? `Добавлено услуг: ${result.created_count}` : 'Услуги уже были добавлены');
      },
      onExisting:item => {
        if (typeof openServiceEditor === 'function' && item?.id) openServiceEditor(item.id);
      }
    });
  });

  // A reset invalidates the attempt even if the same account signs back in.
  function setCustomSaving(value) {
    if (!value) { savingCustom = false; return; }
    const id = currentUser.id;
    const generation = typeof sessionGeneration === 'undefined' ? null : sessionGeneration;
    const valid = () => savingCustom === valid && currentUser?.id === id
      && (generation === null || sessionGeneration === generation);
    savingCustom = valid;
    return valid;
  }
  window.MinutaServicePresets = Object.freeze({ open, validationMessage, catalog, close:() => dialog?.close(), isCustomSaving:() => Boolean(savingCustom), setCustomSaving });
})();
