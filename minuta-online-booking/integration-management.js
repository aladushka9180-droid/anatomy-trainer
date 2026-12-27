(function initMinutaIntegrations(global) {
  'use strict';

  const PROVIDERS = Object.freeze(['dikidi', 'yclients']);
  const EVENT_WINDOW = 24;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,199}$/;
  const SAFE_CODE = /^[a-z0-9_]{1,80}$/;
  const EVENT_TYPES = Object.freeze(['booking.created', 'booking.updated', 'booking.cancelled']);
  const EVENT_LABELS = Object.freeze({
    'booking.created': 'Запись создана',
    'booking.updated': 'Запись обновлена',
    'booking.cancelled': 'Запись отменена',
  });
  const STATE_LABELS = Object.freeze({
    accepted: 'Принято',
    processed: 'Обработано',
    failed: 'Ошибка',
  });
  const JOURNAL_CAVEAT = 'Журнал показывает ограниченную выборку: последние 24 события организации по времени получения, общие для всех соединений и окружений. По выбранному соединению история может быть неполной, ошибки учтены только в этой выборке.';
  const CONTOUR_KEY_PREFIX = 'minuta_provider_test_contour_v145:';
  const SELECTION_KEY_PREFIX = 'minuta_provider_selection_v145:';

  function formatMoment(value) {
    if (!value) return '';
    const moment = new Date(value);
    return Number.isNaN(moment.getTime()) ? '' : moment.toLocaleString('ru-RU', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }

  function validInstant(value) {
    if (typeof value !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
    if (!Number.isFinite(Date.parse(value))) return false;
    const calendar = new Date(`${value.slice(0, 10)}T${value.slice(11, 19)}Z`);
    return Number.isFinite(calendar.getTime())
      && calendar.toISOString().slice(0, 10) === value.slice(0, 10)
      && calendar.toISOString().slice(11, 19) === value.slice(11, 19);
  }

  function validWorkspace(value, organizationId) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || String(value.organizationId || '') !== String(organizationId || '')
      || !['owner', 'admin'].includes(String(value.currentRole || ''))
      || !Array.isArray(value.connections) || !Array.isArray(value.recentEvents)) return false;
    const connections = new Map();
    for (const item of value.connections) {
      if (!item || typeof item !== 'object' || Array.isArray(item)
        || !PROVIDERS.includes(item.provider)
        || !['testing', 'production'].includes(item.environment)
        || typeof item.connectionId !== 'string' || !UUID.test(item.connectionId)
        || connections.has(item.connectionId)
        || !ACCOUNT_ID.test(String(item.externalAccountId || ''))
        || typeof item.enabled !== 'boolean'
        || !['active', 'disabled'].includes(item.status)
        || (item.status === 'active') !== item.enabled) return false;
      connections.set(item.connectionId, item);
    }
    const eventIds = new Set();
    for (const item of value.recentEvents) {
      if (!item || typeof item !== 'object' || Array.isArray(item)
        || typeof item.eventId !== 'string' || !UUID.test(item.eventId) || eventIds.has(item.eventId)
        || typeof item.connectionId !== 'string' || !connections.has(item.connectionId)
        || !PROVIDERS.includes(item.provider)
        || item.provider !== connections.get(item.connectionId).provider
        || !EVENT_TYPES.includes(item.eventType)
        || !['accepted', 'processed', 'failed'].includes(item.state)
        || !validInstant(item.receivedAt)) return false;
      const processedAt = item.processedAt == null ? null : item.processedAt;
      const errorCode = item.errorCode == null ? null : item.errorCode;
      if (processedAt !== null && !validInstant(processedAt)) return false;
      if (errorCode !== null && (typeof errorCode !== 'string' || !SAFE_CODE.test(errorCode))) return false;
      if (item.state === 'accepted' && (processedAt !== null || errorCode !== null)) return false;
      if (item.state === 'processed' && (processedAt === null || errorCode !== null)) return false;
      if (item.state === 'failed' && (processedAt === null || errorCode === null)) return false;
      eventIds.add(item.eventId);
    }
    return true;
  }

  function createController(options) {
    const { db, $, escapeHtml, notify, requireWrites } = options;
    let organization = null;
    let payload = null;
    let available = null;
    let busy = false;
    let revision = 0;
    let contextRevision = 0;
    let bound = false;
    let pendingRetry = null;
    function releaseRetry() {
      if (!pendingRetry) return;
      pendingRetry.button.disabled = false;
      pendingRetry.button.textContent = 'Повторить';
      pendingRetry = null;
    }
    const pendingSaves = new Map();
    const saving = new Map();
    let verification = Promise.resolve();
    const lockedFor = provider => busy || saving.has(provider) || !manager();
    const contourCache = new Map();
    const selected = { dikidi: null, yclients: null };
    const selectionReady = { dikidi: false, yclients: false };
    const draftValues = { dikidi:null, yclients:null };

    function manager() {
      return ['owner', 'admin'].includes(String(payload?.currentRole || organization?.current_role || ''));
    }

    function missing(error) {
      return /PGRST202|42883|function .* does not exist/i
        .test(`${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`);
    }

    function current(requestRevision, organizationId) {
      return requestRevision === revision && organization?.id === organizationId;
    }

    function testingConnections(provider) {
      const connections = Array.isArray(payload?.connections) ? payload.connections : [];
      return connections.filter(item => item.provider === provider && item.environment === 'testing')
        .sort((left, right) => left.externalAccountId.localeCompare(right.externalAccountId)
          || left.connectionId.localeCompare(right.connectionId));
    }

    function pendingKey(organizationId, provider, accountId) {
      return `${organizationId}\u0000${provider}\u0000${accountId}`;
    }

    function pendingForProvider(organizationId, provider) {
      const prefix = `${organizationId}\u0000${provider}\u0000`;
      let latest = null;
      for (const [key, value] of pendingSaves) {
        if (key.startsWith(prefix)) latest = { accountId: key.slice(prefix.length), ...value };
      }
      return latest;
    }

    function selectionKey(organizationId, provider) {
      return `${SELECTION_KEY_PREFIX}${organizationId}:${provider}`;
    }

    function restoreSelection(organizationId, provider) {
      try {
        const value = global.sessionStorage.getItem(selectionKey(organizationId, provider));
        return typeof value === 'string' && UUID.test(value) ? value : null;
      } catch {
        return null;
      }
    }

    function persistSelection(organizationId, provider, connectionId) {
      try {
        global.sessionStorage.setItem(selectionKey(organizationId, provider), connectionId);
      } catch {
        // Selection remains valid for the current page without browser storage.
      }
    }

    function selectConnection(provider, connectionId, organizationId) {
      selected[provider] = connectionId;
      draftValues[provider] = null;
      if (organizationId && connectionId) persistSelection(organizationId, provider, connectionId);
    }

    function ensureSelections() {
      if (!organization?.id) return;
      const organizationId = organization.id;
      PROVIDERS.forEach(provider => {
        const testing = testingConnections(provider);
        const account = draftValues[provider]?.trim();
        const key = pendingKey(organizationId, provider, account);
        const pending = pendingSaves.get(key);
        if (pending && !saving.has(provider) && testing.some(item =>
          item.connectionId === pending.connectionId && item.externalAccountId === account)) {
          pendingSaves.delete(key);
          selectConnection(provider, pending.connectionId, organizationId);
          selectionReady[provider] = true;
          return;
        }
        const ids = testing.map(item => item.connectionId);
        if (!selectionReady[provider] || !ids.includes(selected[provider])) {
          const stored = selectionReady[provider] ? null : restoreSelection(organizationId, provider);
          const next = ids.includes(stored) ? stored : (ids[0] || null);
          selected[provider] = next;
          selectionReady[provider] = true;
          if (next) persistSelection(organizationId, provider, next);
        }
      });
    }

    function loadContour(connection) {
      const organizationId = organization.id;
      const cacheKey = `${organizationId}:${connection.connectionId}`;
      if (contourCache.has(cacheKey)) return contourCache.get(cacheKey);
      const storageKey = `${CONTOUR_KEY_PREFIX}${organizationId}:${connection.connectionId}`;
      const expected = {
        organizationId,
        connectionId: connection.connectionId,
        provider: connection.provider,
        accountId: connection.externalAccountId,
      };
      let entry;
      try {
        const api = global.MinutaProviderTestContour;
        if (!api || typeof api.createTestContourState !== 'function'
          || typeof api.applyTestContourCommand !== 'function'
          || typeof api.setTestContourConnection !== 'function'
          || typeof api.validateTestContourState !== 'function') {
          throw new Error('contour_module_unavailable');
        }
        const storage = global.localStorage;
        const raw = storage.getItem(storageKey);
        if (raw === null) {
          const initial = api.createTestContourState(expected);
          const serialized = JSON.stringify(initial);
          storage.setItem(storageKey, serialized);
          if (storage.getItem(storageKey) !== serialized) throw new Error('contour_storage_readback');
          entry = { ok: true, state: initial, storageKey };
        } else {
          const parsed = JSON.parse(raw);
          if (!api.validateTestContourState(parsed, expected)) throw new Error('contour_storage_invalid');
          entry = { ok: true, state: parsed, storageKey };
        }
      } catch {
        entry = { ok: false, state: null, storageKey: null };
      }
      contourCache.set(cacheKey, entry);
      return entry;
    }

    function saveContour(entry, nextState) {
      if (!entry?.ok) return false;
      try {
        const serialized = JSON.stringify(nextState);
        const storage = global.localStorage;
        storage.setItem(entry.storageKey, serialized);
        if (storage.getItem(entry.storageKey) !== serialized) return false;
        entry.state = nextState;
        return true;
      } catch {
        return false;
      }
    }

    function eventRow(item) {
      const event = EVENT_LABELS[item.eventType] || 'Событие';
      const status = STATE_LABELS[item.state] || 'Принято';
      const moment = formatMoment(item.processedAt || item.receivedAt);
      const safeFailure = item.state === 'failed' && typeof item.errorCode === 'string'
        && SAFE_CODE.test(item.errorCode) ? ` · ${item.errorCode}` : '';
      return `<article class="organization-audit-data-row"><div><strong>${escapeHtml(event)}</strong><small>${escapeHtml(moment || 'Время не указано')}</small></div><span><em>${escapeHtml(status)}${escapeHtml(safeFailure)}</em></span></article>`;
    }

    function renderContour(provider, card, connection, entry) {
      const contourStatus = card.querySelector('[data-provider-contour-status]');
      const summary = card.querySelector('[data-provider-contour-summary]');
      const errors = card.querySelector('[data-provider-contour-errors]');
      const history = card.querySelector('[data-provider-contour-history]');
      const eventList = card.querySelector('[data-provider-contour-events]');
      const toggle = card.querySelector('[data-provider-contour-toggle]');
      const direction = card.querySelector('[data-provider-contour-direction]');
      const action = card.querySelector('[data-provider-contour-action]');
      const submit = card.querySelector('[data-provider-contour-form] button[type="submit"]');
      if (!contourStatus || !summary || !errors || !history || !eventList || !toggle
        || !direction || !action || !submit) return;
      const locked = lockedFor(provider);
      const disableExchange = (value) => {
        direction.disabled = value;
        action.disabled = value;
        submit.disabled = value;
      };
      if (!connection) {
        contourStatus.textContent = 'Нет соединения';
        summary.textContent = 'Сначала сохраните выключенный черновик выбранного филиала.';
        errors.hidden = true;
        errors.textContent = '';
        history.hidden = true;
        eventList.innerHTML = '';
        toggle.disabled = true;
        delete toggle.dataset.connected;
        toggle.textContent = 'Подключить тестовый контур';
        disableExchange(true);
        return;
      }
      if (!entry?.ok) {
        contourStatus.textContent = 'Стенд недоступен';
        summary.textContent = 'Локальное хранилище недоступно — синтетический обмен заблокирован. Черновики и рабочие данные не затронуты.';
        errors.hidden = true;
        errors.textContent = '';
        history.hidden = true;
        eventList.innerHTML = '';
        toggle.disabled = true;
        delete toggle.dataset.connected;
        toggle.textContent = 'Подключить тестовый контур';
        disableExchange(true);
        return;
      }
      const state = entry.state;
      contourStatus.textContent = state.connected ? 'Подключён (синтетика)' : 'Не подключён';
      toggle.disabled = locked;
      toggle.dataset.connected = state.connected ? 'true' : 'false';
      toggle.textContent = state.connected ? 'Отключить тестовый контур' : 'Подключить тестовый контур';
      disableExchange(locked || !state.connected);
      const connectedText = state.connected
        ? 'Тестовый контур подключён (изолированный стенд)'
        : 'Тестовый контур отключён — обмен отклоняется';
      const bookingText = state.booking
        ? (state.booking.status === 'active'
          ? `активна, ${formatMoment(state.booking.startsAt)}`
          : 'отменена')
        : 'не создана';
      const successText = state.lastSuccessAt
        ? `Последний успешный синтетический обмен: ${formatMoment(state.lastSuccessAt)}.`
        : 'Успешного синтетического обмена ещё не было.';
      summary.textContent = `${connectedText}. Синтетическая запись: ${bookingText}. ${successText}`;
      if (state.errors.length) {
        const last = state.errors[state.errors.length - 1];
        errors.hidden = false;
        errors.textContent = `Отказы синтетического стенда: ${state.errors.length}. Последний код: ${last.code}.`;
      } else {
        errors.hidden = true;
        errors.textContent = '';
      }
      const exchanges = state.exchanges.slice(-8).reverse();
      history.hidden = exchanges.length === 0;
      eventList.innerHTML = exchanges.map(item => {
        const directionLabel = item.direction === 'outbound' ? 'Eldion → партнёр' : 'Партнёр → Eldion';
        const actionLabel = item.action === 'create' ? 'Создание записи'
          : item.action === 'reschedule' ? 'Перенос записи' : 'Отмена записи';
        const resultLabel = item.direction === 'outbound' ? 'Передано' : 'Применено';
        return `<article class="organization-audit-data-row"><div><strong>${escapeHtml(directionLabel)} · ${escapeHtml(actionLabel)}</strong><small>${escapeHtml(formatMoment(item.occurredAt) || 'Время не указано')} · синтетика, версия ${item.resultingVersion}</small></div><span><em>${escapeHtml(resultLabel)}</em></span></article>`;
      }).join('');
    }

    function renderProvider(provider) {
      const card = document.querySelector(`[data-provider-integration="${provider}"]`);
      if (!card || !payload || !organization?.id) return;
      const organizationId = organization.id;
      const testing = testingConnections(provider);
      const selectedId = testing.some(item => item.connectionId === selected[provider])
        ? selected[provider]
        : (testing[0]?.connectionId || null);
      if (selectedId !== selected[provider]) {
        selected[provider] = selectedId;
        if (selectedId) persistSelection(organizationId, provider, selectedId);
      }
      const connection = testing.find(item => item.connectionId === selectedId) || null;
      card.dataset.connectionId = connection ? connection.connectionId : '';

      const selectHost = card.querySelector('[data-provider-integration-connection]');
      const select = card.querySelector('[data-provider-integration-select]');
      const binding = card.querySelector('[data-provider-integration-binding]');
      if (selectHost) selectHost.hidden = testing.length === 0;
      if (select) {
        select.innerHTML = testing.map(item => `<option value="${item.connectionId}"${item.connectionId === selectedId ? ' selected' : ''}>${escapeHtml(item.externalAccountId)} — ${item.enabled ? 'включено вне стенда' : 'черновик'}</option>`).join('');
        select.disabled = lockedFor(provider) || testing.length === 0;
      }
      if (binding) {
        binding.textContent = connection ? `ID соединения: ${connection.connectionId}` : 'Соединение не выбрано';
      }

      const input = card.querySelector('[data-provider-integration-account]');
      const draft = draftValues[provider];
      const shown = draft ?? connection?.externalAccountId ?? pendingForProvider(organizationId, provider)?.accountId ?? '';
      if (input && input.value !== shown) input.value = shown;
      if (input) input.disabled = lockedFor(provider);
      const button = card.querySelector('[data-provider-integration-form] button[type="submit"]');
      if (button) {
        button.textContent = saving.get(provider) || 'Сохранить черновик';
        button.disabled = lockedFor(provider);
      }
      const state = card.querySelector('[data-provider-integration-state]');
      const note = card.querySelector('[data-provider-integration-note]');
      const caveat = card.querySelector('[data-provider-integration-caveat]');
      const history = card.querySelector('.provider-integration-history');
      const eventList = card.querySelector('[data-provider-integration-events]');
      const errorCount = card.querySelector('[data-provider-integration-error-count]');
      const errorList = card.querySelector('[data-provider-integration-error-list]');
      if (caveat) caveat.textContent = JOURNAL_CAVEAT;

      const allEvents = connection
        ? payload.recentEvents.filter(item => item.connectionId === connection.connectionId)
        : [];
      const failed = allEvents.filter(item => item.state === 'failed');
      let lastSuccess = '';
      for (const item of allEvents) {
        if (item.state !== 'processed' || !item.processedAt) continue;
        if (!lastSuccess || Date.parse(item.processedAt) > Date.parse(lastSuccess)) {
          lastSuccess = item.processedAt;
        }
      }
      if (state) {
        state.textContent = saving.has(provider) ? 'Сохраняем…' : draft !== null && draft !== (connection?.externalAccountId || '')
          ? 'ID не сохранён' : connection
          ? (connection.enabled ? 'Включено вне стенда' : 'Черновик сохранён')
          : 'Черновика нет';
      }
      if (note) {
        const lastEvent = allEvents[0]?.receivedAt ? formatMoment(allEvents[0].receivedAt) : '';
        const success = lastSuccess
          ? `Последний успешный обмен: ${formatMoment(lastSuccess)}.`
          : 'Успешного обмена ещё не было.';
        const seen = lastEvent ? ` Последнее событие в выборке: ${lastEvent}.` : '';
        let statusText;
        if (draft !== null && draft !== (connection?.externalAccountId || '')) {
          statusText = 'Изменение ID не сохранено. Тестовый контур относится к выбранному соединению.';
        } else if (!connection) {
          statusText = 'Укажите ID филиала, чтобы сохранить выключенный черновик. Серверное соединение не включается.';
        } else if (connection.enabled) {
          statusText = 'Соединение включено вне этого интерфейса: обмен может идти по серверным правилам, здесь оно не изменяется и не выключается.';
        } else {
          statusText = 'Черновик сохранён: серверное соединение выключено, обмен с внешним сервисом не идёт.';
        }
        const productionNotice = connection && payload.connections.some(item =>
          item.provider === provider && item.environment === 'production'
          && item.externalAccountId === connection.externalAccountId)
          ? ' Есть рабочее соединение с этим ID: оно не затрагивается.' : '';
        if (saving.has(provider)) statusText = 'Дождитесь проверки черновика. Повторно отправлять не нужно.';
        note.textContent = `${statusText} ${success}${seen}${productionNotice}`;
      }
      if (history) history.hidden = allEvents.length === 0;
      if (eventList) eventList.innerHTML = allEvents.map(eventRow).join('');
      if (errorCount) errorCount.textContent = String(failed.length);
      if (errorList) {
        errorList.innerHTML = failed.length
          ? failed.map(eventRow).join('')
          : `<p class="provider-integration-empty">${connection ? 'Ошибок пока нет.' : 'Соединение не выбрано.'}</p>`;
      }
      const entry = connection ? loadContour(connection) : null;
      renderContour(provider, card, connection, entry);
    }

    function render(error = null) {
      const disclosure = $('#providerIntegrationsDisclosure');
      if (!disclosure) return;
      disclosure.hidden = !organization || !manager();
      if (disclosure.hidden) return;
      const unavailable = $('#providerIntegrationsUnavailable');
      const workspace = $('#providerIntegrationsWorkspace');
      if (unavailable) unavailable.hidden = available === true;
      if (workspace) workspace.hidden = available !== true;
      if (available !== true) {
        $('#providerIntegrationsState').textContent = 'Статус не проверен';
        if ($('#providerIntegrationsUnavailableText')) {
          $('#providerIntegrationsUnavailableText').textContent = missing(error)
            ? 'Настройки появятся после обновления системы. Оплата и записи продолжают работать.'
            : 'Не удалось получить статусы. Оплата и записи продолжают работать.';
        }
        return;
      }
      ensureSelections();
      const ready = PROVIDERS.filter(provider => testingConnections(provider).length > 0).length;
      if ($('#providerIntegrationsState')) {
        $('#providerIntegrationsState').textContent = `Тестовых настроек: ${ready} из 2`;
      }
      PROVIDERS.forEach(renderProvider);
    }

    function setBusy(value) {
      busy = value;
      if (payload && available === true) {
        PROVIDERS.forEach(renderProvider);
        return;
      }
      const disclosure = $('#providerIntegrationsDisclosure');
      disclosure?.querySelectorAll('button[type="submit"],button[data-provider-contour-toggle],input,select')
        .forEach(control => { control.disabled = value || !manager(); });
    }

    async function load() {
      if (!organization?.id) return;
      const organizationId = organization.id;
      const requestRevision = ++revision;
      let result;
      try {
        result = await db.rpc('get_minuta_provider_connector_read_model_v144', {
          p_organization: organizationId,
          p_count: EVENT_WINDOW,
        });
      } catch (error) {
        if (!current(requestRevision, organizationId)) return;
        payload = null;
        available = null;
        render(error);
        return;
      }
      if (!current(requestRevision, organizationId)) return;
      if (result.error) {
        payload = null;
        available = missing(result.error) ? false : null;
        render(result.error);
        return;
      }
      if (!validWorkspace(result.data, organizationId)) {
        payload = null;
        available = null;
        render(new Error('integration_workspace_mismatch'));
        return;
      }
      payload = result.data;
      available = true;
      render();
    }

    async function setOrganization(next) {
      const nextOrganization = next?.id ? next : null;
      const organizationChanged = organization?.id !== nextOrganization?.id
        || organization?.current_role !== nextOrganization?.current_role;
      if (!organizationChanged && saving.size) return;
      revision += 1;
      contextRevision += 1;
      releaseRetry();
      organization = nextOrganization;
      payload = null;
      available = organization ? null : false;
      busy = false;
      if (organizationChanged) {
        pendingSaves.clear();
        saving.clear();
        verification = Promise.resolve();
        contourCache.clear();
        selected.dikidi = null;
        selected.yclients = null;
        selectionReady.dikidi = false;
        selectionReady.yclients = false;
        draftValues.dikidi = null;
        draftValues.yclients = null;
      }
      render();
      if (organization && manager()) await load();
    }

    function reset() {
      revision += 1;
      contextRevision += 1;
      releaseRetry();
      organization = null;
      payload = null;
      available = false;
      busy = false;
      pendingSaves.clear();
      saving.clear();
      verification = Promise.resolve();
      contourCache.clear();
      selected.dikidi = null;
      selected.yclients = null;
      selectionReady.dikidi = false;
      selectionReady.yclients = false;
      draftValues.dikidi = null;
      draftValues.yclients = null;
      render();
    }

    async function submit(event) {
      const form = event.target.closest('[data-provider-integration-form]');
      if (!form) return;
      event.preventDefault();
      if (!organization?.id || available !== true || lockedFor(form.dataset.providerIntegrationForm) || !requireWrites()) return;
      const provider = form.dataset.providerIntegrationForm;
      if (!PROVIDERS.includes(provider)) return;
      const input = form.querySelector('[data-provider-integration-account]');
      const accountId = String(input?.value || '').trim();
      draftValues[provider] = accountId;
      if (!ACCOUNT_ID.test(accountId)) {
        input?.focus();
        notify('Проверьте ID филиала');
        return;
      }
      const organizationId = organization.id;
      const existing = testingConnections(provider).find(item => item.externalAccountId === accountId);
      if (existing) {
        pendingSaves.delete(pendingKey(organizationId, provider, accountId));
        selectConnection(provider, existing.connectionId, organizationId);
        renderProvider(provider);
        notify(existing.enabled
          ? 'Соединение включено вне стенда — не изменяется.'
          : 'Черновик уже сохранён.');
        return;
      }
      const key = pendingKey(organizationId, provider, accountId);
      const pending = pendingSaves.get(key);
      if (pending) {
        const byId = payload.connections.find(item => item.connectionId === pending.connectionId);
        if (byId) {
          if (byId.provider === provider && byId.environment === 'testing'
            && byId.externalAccountId === accountId) {
            pendingSaves.delete(key);
            selectConnection(provider, byId.connectionId, organizationId);
            renderProvider(provider);
            notify(byId.enabled
              ? 'Соединение включено вне стенда — не изменяется.'
              : 'Черновик уже сохранён.');
          } else {
            pendingSaves.delete(key);
            notify('Не удалось безопасно подтвердить черновик. Повторите сохранение.');
          }
          return;
        }
      }
      const generated = global.crypto && typeof global.crypto.randomUUID === 'function'
        ? global.crypto.randomUUID() : null;
      const connectionId = pending?.connectionId || generated;
      if (!connectionId || !UUID.test(connectionId)) {
        notify('Безопасный идентификатор недоступен. Обновите браузер.');
        return;
      }
      pendingSaves.set(key, { connectionId });
      const operationContext = contextRevision;
      const isCurrent = () => operationContext === contextRevision && organization?.id === organizationId;
      saving.set(provider, 'Сохраняем черновик…');
      renderProvider(provider);
      const slow = global.setTimeout?.(() => {
        if (!isCurrent()) return;
        saving.set(provider, 'Ответ задерживается…');
        renderProvider(provider);
      }, 3000);
      let deadline;
      try {
        const request = db.rpc('configure_minuta_integration_connection_v142', {
          p_organization: organizationId,
          p_connection: connectionId,
          p_provider: provider,
          p_environment: 'testing',
          p_external_account_id: accountId,
          p_enabled: false,
        });
        const abort = global.AbortController && request.abortSignal ? new global.AbortController() : null;
        await Promise.race([abort ? request.abortSignal(abort.signal) : request, new Promise(resolve => {
          deadline = global.setTimeout?.(() => { resolve(); abort?.abort(); }, 15000);
        })]);
      } catch {
        // The server may have committed before the response was lost.
      } finally {
        global.clearTimeout?.(slow);
        global.clearTimeout?.(deadline);
      }
      if (!isCurrent()) return;
      saving.set(provider, 'Проверяем черновик…');
      renderProvider(provider);
      // Both providers share one read model. Verify their independent writes in order.
      verification = verification.then(() => isCurrent() && load());
      await verification;
      if (!isCurrent()) return;
      saving.delete(provider);
      const saved = available === true
        ? testingConnections(provider).find(item => item.connectionId === connectionId)
        : null;
      let message = 'Не удалось подтвердить сохранение черновика. Обновите статусы или повторите сохранение.';
      if (saved && saved.externalAccountId === accountId) {
        pendingSaves.delete(key);
        selectConnection(provider, connectionId, organizationId);
        message = saved.enabled
          ? 'Соединение включено вне стенда — не изменяется.'
          : `Черновик ${provider === 'dikidi' ? 'календаря 1' : 'календаря 2'} сохранён`;
      }
      if (payload) renderProvider(provider);
      else {
        // Failed readback hides the workspace. Release only this draft's pending state.
        const submit = form.querySelector('button[type="submit"]');
        if (submit) { submit.disabled = lockedFor(provider); submit.textContent = 'Сохранить черновик'; }
        if (input) input.disabled = lockedFor(provider);
      }
      notify(message);
    }

    function toggleContour(provider) {
      if (!organization?.id || lockedFor(provider)) return;
      const connection = testingConnections(provider).find(item => item.connectionId === selected[provider]);
      if (!connection) return;
      const entry = loadContour(connection);
      if (!entry.ok) {
        notify('Изолированный стенд недоступен: проверьте локальное хранилище браузера.');
        return;
      }
      const api = global.MinutaProviderTestContour;
      setBusy(true);
      let result;
      try {
        result = api.setTestContourConnection(entry.state, {
          connected: !entry.state.connected,
          occurredAt: new Date().toISOString(),
        });
      } catch {
        setBusy(false);
        renderProvider(provider);
        notify('Не удалось изменить тестовый контур.');
        return;
      }
      if (result.changed && !saveContour(entry, result.state)) {
        setBusy(false);
        renderProvider(provider);
        notify('Не удалось сохранить состояние тестового контура.');
        return;
      }
      setBusy(false);
      renderProvider(provider);
      notify(result.state.connected
        ? 'Тестовый контур подключён (изолированный стенд).'
        : 'Тестовый контур отключён.');
    }

    function submitContour(event) {
      const form = event.target.closest('[data-provider-contour-form]');
      if (!form || !organization?.id || !manager() || busy) return;
      event.preventDefault();
      const card = form.closest('[data-provider-integration]');
      const provider = card?.dataset.providerIntegration;
      if (!PROVIDERS.includes(provider) || lockedFor(provider)) return;
      const connection = testingConnections(provider).find(item => item.connectionId === selected[provider]);
      if (!connection) return;
      const entry = loadContour(connection);
      if (!entry.ok) {
        notify('Изолированный стенд недоступен: проверьте локальное хранилище браузера.');
        return;
      }
      const direction = form.querySelector('[data-provider-contour-direction]')?.value;
      const action = form.querySelector('[data-provider-contour-action]')?.value;
      const api = global.MinutaProviderTestContour;
      const idempotencyKey = global.crypto && typeof global.crypto.randomUUID === 'function'
        ? global.crypto.randomUUID() : null;
      if (!idempotencyKey) {
        notify('Безопасный идентификатор недоступен. Обновите браузер.');
        return;
      }
      setBusy(true);
      let result;
      try {
        result = api.applyTestContourCommand(entry.state, {
          direction,
          action,
          idempotencyKey,
          occurredAt: new Date().toISOString(),
        });
      } catch {
        setBusy(false);
        renderProvider(provider);
        notify('Синтетический обмен отклонён: некорректный шаг.');
        return;
      }
      if (result.state !== entry.state && !saveContour(entry, result.state)) {
        setBusy(false);
        renderProvider(provider);
        notify('Не удалось сохранить синтетический обмен.');
        return;
      }
      setBusy(false);
      renderProvider(provider);
      if (result.replayed) {
        notify('Повтор не выполнен: этот шаг уже был выполнен ранее.');
        return;
      }
      if (!result.ok) {
        notify(`Синтетический обмен отклонён: ${result.code}.`);
        return;
      }
      notify(`Синтетический обмен выполнен: ${direction === 'outbound' ? 'Eldion → партнёр' : 'Партнёр → Eldion'}.`);
    }

    function bind() {
      if (bound) return;
      bound = true;
      const disclosure = $('#providerIntegrationsDisclosure');
      if (!disclosure) return;
      disclosure.addEventListener('submit', event => {
        if (event.target.closest?.('[data-provider-integration-form]')) {
          void submit(event);
          return;
        }
        if (event.target.closest?.('[data-provider-contour-form]')) submitContour(event);
      });
      disclosure.addEventListener('input', event => {
        const target = event.target;
        if (!target?.matches?.('[data-provider-integration-account]')) return;
        const form = target.closest('[data-provider-integration-form]');
        const provider = form?.dataset.providerIntegrationForm;
        if (!PROVIDERS.includes(provider)) return;
        draftValues[provider] = target.value;
        const card = form.closest('[data-provider-integration]');
        const connection = testingConnections(provider).find(item => item.connectionId === selected[provider]);
        if (target.value === (connection?.externalAccountId || '')) {
          draftValues[provider] = null;
          renderProvider(provider);
        } else {
          card.querySelector('[data-provider-integration-state]').textContent = 'ID не сохранён';
          card.querySelector('[data-provider-integration-note]').textContent = 'Сохраните новый ID, чтобы выбрать этот филиал.';
        }
      });
      disclosure.addEventListener('change', event => {
        const select = event.target;
        if (!select?.matches?.('[data-provider-integration-select]')) return;
        const card = select.closest('[data-provider-integration]');
        const provider = card?.dataset.providerIntegration;
        if (!PROVIDERS.includes(provider)) return;
        if (lockedFor(provider) || !testingConnections(provider).some(item => item.connectionId === select.value)) {
          select.value = selected[provider] || '';
          return;
        }
        if (draftValues[provider] !== null && !global.confirm?.('ID филиала не сохранён. Отменить правку и выбрать другое соединение?')) {
          select.value = selected[provider] || '';
          return;
        }
        selectConnection(provider, select.value, organization?.id);
        renderProvider(provider);
      });
      disclosure.addEventListener('click', event => {
        const toggle = event.target.closest?.('[data-provider-contour-toggle]');
        if (!toggle) return;
        const card = toggle.closest('[data-provider-integration]');
        const provider = card?.dataset.providerIntegration;
        if (PROVIDERS.includes(provider)) toggleContour(provider);
      });
      const retry = $('#reloadProviderIntegrations');
      retry?.addEventListener('click', async () => {
        if (pendingRetry || retry.disabled || !organization || !manager()) return;
        const attempt = { button:retry, context:contextRevision };
        pendingRetry = attempt;
        retry.disabled = true;
        retry.textContent = 'Загружаем…';
        try { await load(); } finally {
          if (pendingRetry === attempt && attempt.context === contextRevision) releaseRetry();
        }
      });
    }

    return { bind, load, setOrganization, reset };
  }

  global.MinutaIntegrations = { createController };
})(window);
