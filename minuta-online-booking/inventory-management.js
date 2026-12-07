(function () {
  'use strict';

  const unitLabels = { piece:'шт.', ml:'мл', g:'г', kg:'кг', l:'л', pack:'упак.' };
  const movementLabels = { receipt:'Приход', write_off:'Списание', inventory:'Инвентаризация', service_use:'Завершённый визит', transfer_out:'Перемещение: отправлено', transfer_in:'Перемещение: получено' };

  function createController(options) {
    const { db, escapeHtml, notify, requireWrites, getCurrentUser, getSessionGeneration, sessionIsCurrent, applyWriteAvailability } = options;
    const requestConfirmation = options.requestConfirmation || (() => Promise.resolve(false));
    const select = typeof options.$ === 'function' ? options.$ : selector => document.querySelector(selector);
    function $(selector) { return select(selector); }
    let organization = null;
    let payload = null;
    let availability = null;
    let revision = 0;
    let scopeRevision = 0;
    let writing = false;
    let mutationOwner = null;
    let confirming = false;
    let pendingOrganization;
    // Persist BEFORE sending. An unresolved request survives reload/close and
    // stays isolated by backend, actor and organization. Web Locks serialize
    // stock submissions across tabs; unavailable storage/locks fail closed.
    const movementIntents = new Map();
    const transferIntents = new Map();
    const recoveryFaults = new Map();
    let stockSubmission = null;
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const recoveryMessage = 'Не удалось прочитать или сохранить исходный запрос. Операция не отправлена. Восстановите доступ к хранилищу браузера; не очищайте незавершённые запросы.';
    function recoveryStorage() { return options.recoveryStorage || window.localStorage; }
    function recoveryKey(scope) {
      return 'minuta.inventory.pending.v1:' + JSON.stringify([window.MINUTA_CONFIG?.supabaseUrl || window.location?.origin || 'fixture', scope]);
    }
    function validAmount(value) {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0
        && value <= 99999999999.999 && /^\d+(?:\.\d{1,3})?$/.test(String(value));
    }
    function parseQuantity(value) {
      const raw = String(value).trim();
      const decimal = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(raw);
      if (!decimal) return NaN;
      const fraction = decimal[3] ?? decimal[4] ?? '';
      const digits = (decimal[2] || '') + fraction;
      if (/[1-9]/.test(digits)) {
        const trailingZeroes = digits.length - digits.replace(/0+$/, '').length;
        // Exact decimal scale, before binary64 can erase precision/underflow.
        const scale = BigInt(fraction.length - trailingZeroes) - BigInt(decimal[5] || '0');
        if (scale > 3n) return NaN;
      }
      return Number(raw);
    }
    function validRecovery(record, scope) {
      const p = record?.parameters;
      if (record?.version !== 1 || record.scope !== scope || !p || Array.isArray(p)
        || p.p_organization !== JSON.parse(scope)[1] || !uuidPattern.test(p.p_request_id)
        || !uuidPattern.test(p.p_item) || typeof p.p_reason !== 'string') return false;
      const keys = record.kind === 'movement'
        ? ['p_organization','p_warehouse','p_item','p_kind','p_quantity','p_counted_quantity','p_reason','p_request_id']
        : ['p_organization','p_source_warehouse','p_destination_warehouse','p_item','p_quantity','p_reason','p_request_id'];
      if (Object.keys(p).length !== keys.length || !keys.every(key => Object.hasOwn(p, key))) return false;
      if (record.kind === 'movement') return ['apply_minuta_stock_movement', 'apply_minuta_stock_movement_v130'].includes(record.rpc)
        && uuidPattern.test(p.p_warehouse) && ['receipt', 'write_off', 'inventory'].includes(p.p_kind)
        && (p.p_kind === 'inventory' ? p.p_quantity === null && validAmount(p.p_counted_quantity)
          : p.p_counted_quantity === null && validAmount(p.p_quantity) && p.p_quantity > 0);
      return record.kind === 'transfer' && record.rpc === 'transfer_minuta_inventory_stock_v130'
        && uuidPattern.test(p.p_source_warehouse) && uuidPattern.test(p.p_destination_warehouse)
        && p.p_source_warehouse !== p.p_destination_warehouse && validAmount(p.p_quantity) && p.p_quantity > 0;
    }
    function readRecovery(scope) {
      try {
        const raw = recoveryStorage().getItem(recoveryKey(scope));
        if (raw === null) {
          if (movementIntents.has(scope) || transferIntents.has(scope)) throw new Error('pending_request_missing');
        } else {
          const record = JSON.parse(raw);
          if (!validRecovery(record, scope)) throw new Error('pending_request_invalid');
          const intents = record.kind === 'movement' ? movementIntents : transferIntents;
          const other = record.kind === 'movement' ? transferIntents : movementIntents;
          if (other.has(scope)) throw new Error('pending_request_conflict');
          const existing = intents.get(scope);
          if (existing && (existing.parameters.p_request_id !== record.parameters.p_request_id
            || existing.rpc !== record.rpc || !sameMovement(existing.parameters, record.parameters))) throw new Error('pending_request_changed');
          if (!existing) intents.set(scope, { parameters:Object.freeze(record.parameters), rpc:record.rpc, ambiguous:true,
            itemName:item(record.parameters.p_item)?.name || record.parameters.p_item,
            warehouseName:warehouse(record.parameters.p_warehouse)?.name || record.parameters.p_warehouse,
            sourceName:warehouse(record.parameters.p_source_warehouse)?.name || record.parameters.p_source_warehouse,
            destinationName:warehouse(record.parameters.p_destination_warehouse)?.name || record.parameters.p_destination_warehouse });
        }
        recoveryFaults.delete(scope); return true;
      } catch { recoveryFaults.set(scope, recoveryMessage); return false; }
    }
    function persistRecovery(scope, kind, intent) {
      const record = { version:1, scope, kind, rpc:intent.rpc, parameters:intent.parameters };
      try {
        if (!validRecovery(record, scope) || recoveryStorage().getItem(recoveryKey(scope)) !== null) throw new Error('pending_request_exists');
        const raw = JSON.stringify(record);
        recoveryStorage().setItem(recoveryKey(scope), raw);
        if (recoveryStorage().getItem(recoveryKey(scope)) !== raw) throw new Error('pending_request_not_saved');
        return true;
      } catch { recoveryFaults.set(scope, recoveryMessage); return false; }
    }
    function clearRecovery(scope, intent, intents) {
      try {
        const record = JSON.parse(recoveryStorage().getItem(recoveryKey(scope)));
        if (!validRecovery(record, scope) || record.parameters.p_request_id !== intent.parameters.p_request_id
          || record.rpc !== intent.rpc || !sameMovement(intent.parameters, record.parameters)) throw new Error('pending_request_changed');
        recoveryStorage().removeItem(recoveryKey(scope));
        if (recoveryStorage().getItem(recoveryKey(scope)) !== null) throw new Error('pending_request_not_removed');
        intents.delete(scope); return true;
      } catch { intent.ambiguous = true; recoveryFaults.set(scope, recoveryMessage); return false; }
    }
    let movementOperation = null;
    let movementErrorScope = null;
    let movementReadRecovery = null;
    let movementFormScope = null;
    const movementFieldIds = ['inventoryMovementWarehouse', 'inventoryMovementItem', 'inventoryMovementKind',
      'inventoryMovementQuantity', 'inventoryCountedQuantity', 'inventoryMovementReason'];
    function movementDraft() { return movementFieldIds.map(id => [id, $('#' + id).value]); }
    function restoreMovementDraft(draft) {
      for (const [id, value] of draft) $('#' + id).value = value;
      updateMovementKind();
    }
    function rememberMovementDraft() {
      const intent = movementIntents.get(movementFormScope);
      if (intent) intent.draft = movementDraft();
    }

    function unsupported(error, functionName = 'get_minuta_inventory_workspace') {
      const text = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`;
      return /PGRST202|42883|function .* does not exist/i.test(text) && text.includes(functionName);
    }
    function scopeMatches(data, id) { return Boolean(data && String(data.organization_id || '') === String(id)); }
    function empty(title, text) { return `<div class="provider-empty compact-empty"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(text)}</small></div>`; }
    function quantity(value) { return new Intl.NumberFormat('ru-RU', { maximumFractionDigits:3 }).format(Number(value || 0)); }
    function item(id) { return payload?.items?.find(row => row.id === id); }
    function warehouse(id) { return payload?.warehouses?.find(row => row.id === id); }
    function location(id) { return payload?.locations?.find(row => row.id === id); }
    function service(id) { return payload?.services?.find(row => row.id === id); }
    function optionRows(rows, label) { return rows.map(row => `<option value="${escapeHtml(row.id)}">${escapeHtml(label(row))}</option>`).join(''); }
    function requestId() {
      if (crypto.randomUUID) return crypto.randomUUID();
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
      const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
    }

    function setBusy(value) {
      $('#inventoryPanel')?.querySelectorAll('[data-inventory-write]').forEach(control => {
        if (value && !control.disabled) { control.disabled = true; control.dataset.inventoryBusy = 'true'; }
        else if (!value && control.dataset.inventoryBusy === 'true') { control.disabled = false; delete control.dataset.inventoryBusy; }
      });
    }

    function reset() {
      scopeRevision += 1;
      if (mutationOwner?.button) mutationOwner.button.textContent = mutationOwner.caption;
      stockSubmission = null;
      rememberMovementDraft(); movementFormScope = null;
      revision += 1; organization = null; payload = null; availability = null; writing = false; mutationOwner = null; pendingOrganization = undefined; movementOperation = null;
      movementErrorScope = null; $('#inventoryMovementError').hidden = true; $('#inventoryMovementError').textContent = '';
      $('#inventoryTransferError').hidden = true; $('#inventoryTransferError').textContent = '';
      movementReadRecovery = null;
      $('#inventoryPanel').hidden = true; $('#inventoryLoading').hidden = true; $('#inventoryUnavailable').hidden = true; $('#inventoryWorkspace').hidden = true;
      window.MinutaInventorySoftUI?.reset();
    }

    async function setOrganization(next) {
      const normalized = next?.id ? { ...next } : null;
      if (normalized?.id !== organization?.id || normalized?.current_role !== organization?.current_role) scopeRevision += 1;
      window.MinutaInventorySoftUI?.setScope(normalized?.id || null);
      // Returning to A after queued B is a new choice, not a same-scope no-op.
      if (pendingOrganization === undefined && movementOperation && sessionIsCurrent(movementOperation.userId, movementOperation.generation)
        && normalized?.id === organization?.id && normalized?.current_role === organization?.current_role)
        return { ok:false, optional:true, pending:true };
      if (writing) { pendingOrganization = normalized; revision += 1; $('#inventoryPanel').hidden = !normalized; $('#inventoryWorkspace').hidden = true; return { ok:false, optional:true, pending:true }; }
      if (!normalized) { reset(); return { ok:false, optional:true }; }
      if (!['owner', 'admin'].includes(normalized.current_role)) { reset(); return { ok:false, optional:true, forbidden:true }; }
      organization = normalized; pendingOrganization = undefined; return load();
    }

    async function load({ movementRecovery = null } = {}) {
      if (writing) return { ok:false, optional:true, pending:true };
      const userId = getCurrentUser()?.id, generation = getSessionGeneration(), organizationId = organization?.id, current = ++revision;
      if (!userId || !organizationId) { reset(); return { ok:false, optional:true }; }
      const scope = movementScope();
      readRecovery(scope);
      if (movementFormScope !== scope) rememberMovementDraft();
      if (movementReadRecovery?.scope !== scope) movementReadRecovery = null;
      if (movementRecovery) movementReadRecovery = { ...movementRecovery, scope };
      const recovery = movementReadRecovery || (movementIntents.has(scope) ? {
        preserve:true, message:'Результат движения ещё не подтверждён, и журнал не удалось обновить. Нажмите «Повторить» для чтения склада; новая операция не отправляется.'
      } : null);
      const readIsCurrent = () => sessionIsCurrent(userId, generation) && current === revision && organization?.id === organizationId;
      const readFailed = () => {
        availability = 'error'; $('#inventoryLoading').hidden = true; $('#inventoryUnavailable').hidden = false;
        $('#inventoryUnavailableText').textContent = recovery.message;
        if (recovery.notifyFailure) notify(recovery.message);
        return { ok:false, optional:true };
      };
      if (movementErrorScope && movementErrorScope !== movementScope()) {
        movementErrorScope = null; $('#inventoryMovementError').hidden = true; $('#inventoryMovementError').textContent = '';
      }
      availability = 'loading'; payload = null; $('#inventoryPanel').hidden = false; $('#inventoryLoading').hidden = false; $('#inventoryUnavailable').hidden = true; $('#inventoryWorkspace').hidden = true;
      let result;
      try {
        result = await db.rpc('get_minuta_inventory_workspace_v130', { p_organization:organizationId });
        if (result?.error && unsupported(result.error, 'get_minuta_inventory_workspace_v130'))
          result = await db.rpc('get_minuta_inventory_workspace', { p_organization:organizationId });
      }
      catch (error) {
        if (!readIsCurrent()) return { ok:false, optional:true, stale:true };
        if (recovery) return readFailed();
        throw error;
      }
      if (!readIsCurrent()) return { ok:false, optional:true, stale:true };
      const { data, error } = result || {};
      $('#inventoryLoading').hidden = true;
      if (recovery && (error || !scopeMatches(data, organizationId))) return readFailed();
      if (error) {
        availability = unsupported(error) ? 'unsupported' : 'error';
        if (availability === 'unsupported') { $('#inventoryPanel').hidden = true; return { ok:false, optional:true, unsupported:true }; }
        $('#inventoryUnavailable').hidden = false; $('#inventoryUnavailableText').textContent = 'Записи клиентов не затронуты. Не удалось загрузить только склад.';
        return { ok:false, optional:true };
      }
      if (!scopeMatches(data, organizationId)) { availability = 'error'; $('#inventoryUnavailable').hidden = false; $('#inventoryUnavailableText').textContent = 'Сервер вернул данные другой организации. Изменения заблокированы.'; return { ok:false, optional:true }; }
      payload = data;
      for (const key of ['locations', 'services', 'items', 'warehouses', 'balances', 'usage', 'movements', 'audit', 'transfer_documents']) if (!Array.isArray(payload[key])) payload[key] = [];
      // Read reconciliation must not change the pending intent or overwrite
      // edits made while this read was in flight. Capture immediately at render.
      const sameFormScope = movementFormScope === scope;
      if (!sameFormScope) { $('#inventoryTransferError').hidden = true; $('#inventoryTransferError').textContent = ''; }
      const intent = movementIntents.get(scope);
      const original = intent?.parameters;
      const draft = recovery?.preserve && sameFormScope ? movementDraft()
        : intent?.draft || (original ? [
          ['inventoryMovementWarehouse', original.p_warehouse], ['inventoryMovementItem', original.p_item],
          ['inventoryMovementKind', original.p_kind], ['inventoryMovementQuantity', original.p_quantity ?? ''],
          ['inventoryCountedQuantity', original.p_counted_quantity ?? '0'], ['inventoryMovementReason', original.p_reason]
        ] : null);
      availability = 'ready'; render();
      if (draft) restoreMovementDraft(draft);
      else if (!sameFormScope) {
        // Fresh context must not inherit another actor/organization's form.
        restoreMovementDraft([['inventoryMovementKind', 'receipt'], ['inventoryMovementQuantity', ''],
          ['inventoryCountedQuantity', ''], ['inventoryMovementReason', '']]);
      }
      movementFormScope = scope;
      const pendingTransfer = transferIntents.get(scope);
      if (pendingTransfer) { restoreTransfer(pendingTransfer); transferError('Результат исходного перемещения ещё не подтверждён. Повтор использует тот же запрос.', pendingTransfer); }
      if (intent && (!sameFormScope || $('#inventoryMovementError').hidden))
        movementError('Результат исходной операции ещё не подтверждён. Проверьте журнал или восстановите исходные поля для проверки тем же запросом.', intent);
      if (recoveryFaults.has(scope)) movementError(recoveryFaults.get(scope), null);
      movementReadRecovery = null;
      return { ok:true, optional:true };
    }

    function balanceFor(warehouseId, itemId) { return Number(payload.balances.find(row => row.warehouse_id === warehouseId && row.inventory_item_id === itemId)?.quantity || 0); }
    function totalFor(itemId) { return payload.balances.filter(row => row.inventory_item_id === itemId).reduce((sum, row) => sum + Number(row.quantity || 0), 0); }

    function itemCard(row) {
      const total = totalFor(row.id), low = row.active && total <= Number(row.low_stock_threshold || 0);
      return `<article class="organization-row ${low ? 'inventory-low' : ''}"><div class="organization-row-main"><strong>${escapeHtml(row.name)} · ${escapeHtml(quantity(total))} ${escapeHtml(unitLabels[row.unit] || row.unit)}</strong><small>${row.sku ? `Артикул ${escapeHtml(row.sku)} · ` : ''}минимум ${escapeHtml(quantity(row.low_stock_threshold))} ${escapeHtml(unitLabels[row.unit] || row.unit)}</small></div><span class="organization-tags"><span class="organization-status ${row.active ? 'is-active' : ''}">${low ? 'Ниже минимума' : row.active ? 'Активен' : 'Скрыт'}</span><button class="secondary-button" type="button" data-inventory-edit-item="${escapeHtml(row.id)}" data-inventory-write>Изменить</button></span></article>`;
    }

    function warehouseCard(row) {
      const stocks = payload.balances.filter(balance => balance.warehouse_id === row.id && Number(balance.quantity) > 0).length;
      return `<article class="organization-row"><div class="organization-row-main"><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(location(row.location_id)?.name || 'Филиал')} · ${stocks} позиций с остатком</small></div><span class="organization-tags"><span class="organization-status ${row.active ? 'is-active' : ''}">${row.active ? 'Активен' : 'Закрыт'}</span><button class="secondary-button" type="button" data-inventory-edit-warehouse="${escapeHtml(row.id)}" data-inventory-write>Изменить</button></span></article>`;
    }

    function balanceCard(row) {
      const warehouseItems = payload.items.filter(entry => entry.active || balanceFor(row.id, entry.id) > 0);
      return `<article class="inventory-balance-card"><div><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(location(row.location_id)?.name || 'Филиал')}</small></div><ul>${warehouseItems.length ? warehouseItems.map(entry => { const value = balanceFor(row.id, entry.id); return `<li class="${value <= Number(entry.low_stock_threshold || 0) ? 'is-low' : ''}"><span>${escapeHtml(entry.name)}</span><b>${escapeHtml(quantity(value))} ${escapeHtml(unitLabels[entry.unit] || entry.unit)}</b></li>`; }).join('') : '<li><span>Остатков пока нет</span></li>'}</ul></article>`;
    }

    function usageCard(row) {
      const inventoryItem = item(row.inventory_item_id);
      return `<article class="organization-row"><div class="organization-row-main"><strong>${escapeHtml(service(row.service_id)?.name || 'Услуга')}</strong><small>${escapeHtml(inventoryItem?.name || 'Материал')} · ${escapeHtml(quantity(row.quantity))} ${escapeHtml(unitLabels[inventoryItem?.unit] || '')} за визит</small></div><button class="secondary-button" type="button" data-inventory-delete-usage="${escapeHtml(row.service_id)}" data-inventory-item="${escapeHtml(row.inventory_item_id)}" data-inventory-write>Удалить</button></article>`;
    }

    function movementCard(row) {
      const inventoryItem = item(row.inventory_item_id), delta = Number(row.quantity_delta || 0);
      const date = new Date(row.created_at).toLocaleString('ru-RU', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
      return `<article class="organization-audit-row"><span></span><div><strong>${escapeHtml(movementLabels[row.movement_type] || row.movement_type)} · ${escapeHtml(inventoryItem?.name || 'Материал')}</strong><small>${escapeHtml(warehouse(row.warehouse_id)?.name || 'Склад')} · ${delta > 0 ? '+' : ''}${escapeHtml(quantity(delta))} ${escapeHtml(unitLabels[inventoryItem?.unit] || '')} · остаток ${escapeHtml(quantity(row.quantity_after))}${row.reason ? ` · ${escapeHtml(row.reason)}` : ''}</small></div><time>${escapeHtml(date)}</time></article>`;
    }

    function transferCard(row) {
      const inventoryItem = item(row.inventory_item_id);
      const date = new Date(row.created_at).toLocaleString('ru-RU', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
      const cost = row.cost_complete === false ? ' · себестоимость требует сверки'
        : Number.isFinite(Number(row.total_cost_kopecks)) ? ` · ${escapeHtml(quantity(Number(row.total_cost_kopecks) / 100))} ₽` : '';
      return `<article class="organization-audit-row inventory-transfer-document"><span></span><div><strong>Перемещение · ${escapeHtml(inventoryItem?.name || 'Материал')}</strong><small>${escapeHtml(warehouse(row.source_warehouse_id)?.name || 'Склад')} → ${escapeHtml(warehouse(row.destination_warehouse_id)?.name || 'Склад')} · ${escapeHtml(quantity(row.quantity))} ${escapeHtml(unitLabels[inventoryItem?.unit] || '')}${cost} · ${escapeHtml(row.reason || '')}</small></div><time>${escapeHtml(date)}</time></article>`;
    }

    function updateTransferBalance() {
      const source = $('#inventoryMovementWarehouse')?.value, itemId = $('#inventoryMovementItem')?.value;
      if (!$('#inventoryTransferBalance')) return;
      $('#inventoryTransferBalance').textContent = source && itemId
        ? `Доступно на исходном складе: ${quantity(balanceFor(source, itemId))} ${unitLabels[item(itemId)?.unit] || ''}`
        : 'Выберите исходный склад и позицию.';
    }

    function updateUsageQuantityLabel() {
      const label = $('#inventoryUsageQuantity')?.closest?.('label');
      const unit = unitLabels[item($('#inventoryUsageItem')?.value)?.unit];
      if (label?.firstChild?.nodeType === 3) label.firstChild.textContent = `Расход на один визит${unit ? `, ${unit}` : ''}`;
    }

    function movementImpact(kind, parameters) {
      const itemId = parameters.p_item, sourceId = parameters.p_warehouse || parameters.p_source_warehouse;
      const selectedItem = item(itemId), source = warehouse(sourceId);
      if (!selectedItem || !source) return null;
      const unit = unitLabels[selectedItem.unit] || selectedItem.unit;
      const before = balanceFor(sourceId, itemId);
      if (kind === 'inventory') {
        const counted = String($('#inventoryCountedQuantity').value).trim();
        if (!/^\d+(?:\.\d{1,3}0*)?$/.test(counted)) return null;
        return `По загруженным данным: ${source.name}, ${selectedItem.name}: ${quantity(before)} → ${quantity(parameters.p_counted_quantity)} ${unit}.`;
      }
      const raw = String($('#inventoryMovementQuantity').value).trim();
      if (!/^\d+(?:\.\d{1,3}0*)?$/.test(raw) || parameters.p_quantity <= 0) return null;
      if (kind === 'write_off') return parameters.p_quantity > before
        ? `По загруженным данным на складе ${source.name} недостаточно ${selectedItem.name}: ${quantity(before)} ${unit}.`
        : `По загруженным данным: ${source.name}, ${selectedItem.name}: ${quantity(before)} → ${quantity(before - parameters.p_quantity)} ${unit}.`;
      if (kind === 'transfer') {
        const destination = warehouse(parameters.p_destination_warehouse);
        if (!destination || destination.id === source.id) return null;
        const destinationBefore = balanceFor(destination.id, itemId);
        return `По загруженным данным: ${selectedItem.name}, ${source.name} ${quantity(before)} → ${quantity(before - parameters.p_quantity)} ${unit}; ${destination.name} ${quantity(destinationBefore)} → ${quantity(destinationBefore + parameters.p_quantity)} ${unit}.`;
      }
      return null;
    }

    function updateMovementImpact() {
      const holder = $('#inventoryMovementImpact');
      if (!holder) return;
      const kind = $('#inventoryMovementKind')?.value;
      holder.hidden = !['write_off', 'inventory', 'transfer'].includes(kind);
      if (holder.hidden) return;
      const parameters = kind === 'transfer' ? transferParameters() : movementParameters();
      holder.textContent = (payload && movementImpact(kind, parameters) || 'Укажите склад, позицию и количество для предварительного расчёта.')
        + ' Перед проведением проверим доступный остаток.';
    }

    function render() {
      if (availability !== 'ready' || !payload) return;
      const enabled = Boolean(payload.enabled), isOwner = payload.current_role === 'owner';
      $('#inventoryWorkspace').hidden = false; $('#inventoryUnavailable').hidden = true;
      const hasItems = payload.items.some(row => row.active);
      const hasWarehouses = payload.warehouses.some(row => row.active);
      const hasStockOrHistory = payload.balances.some(row => Number(row.quantity) > 0) || payload.movements.length > 0;
      const firstRun = !hasItems || !hasWarehouses || !hasStockOrHistory;
      $('#inventoryFirstRun').hidden = !firstRun;
      if (firstRun) {
        const next = !hasItems || !hasWarehouses ? 'catalog' : 'operations';
        const action = $('#inventoryFirstRunAction');
        action.hidden = !enabled;
        action.dataset.inventoryTarget = next;
        action.textContent = next === 'catalog' ? 'К каталогу и складам' : 'Оформить приход';
        $('#inventoryFirstRunHint').textContent = !enabled
          ? isOwner ? 'Сначала включите складской учёт переключателем ниже.' : 'Сначала владелец должен включить складской учёт.'
          : !hasItems ? 'Следующий шаг: добавьте материал в каталог.'
            : !hasWarehouses ? 'Следующий шаг: создайте склад для филиала.'
              : 'Следующий шаг: оформите приход материала.';
      }
      $('#inventoryEnabled').checked = enabled; $('#inventoryEnabled').disabled = !isOwner;
      $('#inventoryAutoDeduct').checked = Boolean(payload.auto_deduct_completed_visits); $('#inventoryAutoDeduct').disabled = !isOwner || !enabled;
      $('#inventoryEnabledHint').textContent = isOwner
        ? enabled ? 'Учёт включён. Старые визиты не списываются.' : 'Учёт выключен. Включение не спишет материалы за старые визиты.'
        : enabled ? 'Учёт включён. Изменить настройку может только владелец.' : 'Учёт выключен. Включить его может только владелец.';
      $('#inventoryItemsCount').textContent = String(payload.items.length); $('#inventoryWarehousesCount').textContent = String(payload.warehouses.length);
      $('#inventoryItemsList').innerHTML = payload.items.length ? payload.items.map(itemCard).join('') : empty('Товаров и материалов пока нет', 'Добавьте первую складскую позицию.');
      $('#inventoryWarehousesList').innerHTML = payload.warehouses.length ? payload.warehouses.map(warehouseCard).join('') : empty('Склады не созданы', 'Создайте по одному складу для нужных филиалов.');
      $('#inventoryBalances').innerHTML = payload.warehouses.filter(row => row.active).length ? payload.warehouses.filter(row => row.active).map(balanceCard).join('') : empty('Нет активных складов', 'Создайте склад филиала, затем оформите приход.');
      $('#inventoryUsageList').innerHTML = payload.usage.length ? payload.usage.map(usageCard).join('') : empty('Нормы не настроены', 'Для автоматического списания задайте расход материала на один визит.');
      const ordinaryMovements = payload.movements.filter(row => !['transfer_out', 'transfer_in'].includes(row.movement_type));
      $('#inventoryMovementsCount').textContent = String(ordinaryMovements.length + payload.transfer_documents.length);
      $('#inventoryMovementsList').innerHTML = ordinaryMovements.length ? ordinaryMovements.map(movementCard).join('') : empty('Операций пока нет', 'Приходы, списания, инвентаризации и перемещения появятся здесь.');
      $('#inventoryTransferDocumentsList').innerHTML = payload.transfer_documents.length ? payload.transfer_documents.map(transferCard).join('') : '';
      $('#inventoryControls').hidden = !enabled;
      const activeItems = payload.items.filter(row => row.active), activeWarehouses = payload.warehouses.filter(row => row.active), activeServices = payload.services.filter(row => row.active !== false);
      $('#inventoryMovementWarehouse').innerHTML = optionRows(activeWarehouses, row => `${row.name} · ${location(row.location_id)?.name || 'Филиал'}`);
      $('#inventoryMovementItem').innerHTML = activeItems.map(row => `<option value="${escapeHtml(row.id)}" data-code="${escapeHtml(row.sku || '')}" data-sku="${escapeHtml(row.sku || '')}">${escapeHtml(`${row.name} · ${unitLabels[row.unit] || row.unit}${row.sku ? ` · ${row.sku}` : ''}`)}</option>`).join('');
      $('#inventoryUsageService').innerHTML = optionRows(activeServices, row => row.name);
      $('#inventoryUsageItem').innerHTML = optionRows(activeItems, row => `${row.name} · ${unitLabels[row.unit] || row.unit}`);
      updateUsageQuantityLabel();
      $('#inventoryWarehouseLocation').innerHTML = optionRows(payload.locations.filter(row => row.active), row => row.name);
      const transferAvailable = Number(payload.transfer_version) === 130;
      $('#inventoryTransfersSetting').hidden = !transferAvailable;
      const movementKind = $('#inventoryMovementKind');
      const transferOption = typeof movementKind?.querySelector === 'function' ? movementKind.querySelector('option[value="transfer"]') : null;
      if (transferOption) { transferOption.hidden = !transferAvailable; transferOption.disabled = !transferAvailable; }
      if (!transferAvailable && movementKind?.value === 'transfer') movementKind.value = 'receipt';
      if (transferAvailable) {
        const initialized = Boolean(payload.transfers_initialized_at), suspended = Boolean(payload.transfers_suspended_at);
        $('#inventoryTransfersEnabled').checked = Boolean(payload.transfers_enabled);
        $('#inventoryTransfersEnabled').hidden = !initialized;
        $('#inventoryTransfersEnabled').disabled = !isOwner || suspended;
        $('#enableInventoryTransfers').hidden = initialized || !isOwner || suspended;
        $('#enableInventoryTransfers').disabled = !enabled;
        $('#inventoryTransfersHint').textContent = suspended ? 'Перемещения остановлены автоматической сверкой. Проверьте историю и себестоимость.'
          : isOwner ? initialized ? payload.transfers_enabled ? 'Перемещения включены. Выключение сохранит историю и остатки.' : 'Перемещения выключены. Включение сохранит историю и остатки.' : enabled ? 'Подготовим учёт текущих остатков для перемещений.' : 'Сначала включите складской учёт.'
            : 'Режим перемещений может менять только владелец.';
        $('#inventoryTransfersState').textContent = suspended ? 'Перемещения заблокированы до сверки.'
          : payload.transfers_enabled ? activeWarehouses.length < 2 ? 'Нужно не менее двух активных складов.' : 'Доступно администраторам и владельцу.'
            : 'Перемещения выключены.';
        $('#enableInventoryTransfers').textContent = 'Включить перемещения';
        $('#inventoryTransferDestination').innerHTML = optionRows(activeWarehouses, row => `${row.name} · ${location(row.location_id)?.name || 'Филиал'}`);
        updateTransferBalance();
      }
      updateMovementKind(); setBusy(false); window.MinutaInventorySoftUI?.sync(payload); applyWriteAvailability();
    }

    function messageFor(error) {
      const text = `${error?.message || ''} ${error?.details || ''}`;
      const rows = [['inventory_disabled','Сначала включите складской учёт.'],['inventory_transfer_owner_required','Изменить режим перемещений может только владелец.'],['inventory_owner_required','Изменить режим склада может только владелец.'],['inventory_transfer_not_initialized','Сначала подготовьте и включите перемещения.'],['inventory_transfer_reactivation_requires_reconciliation','Перемещения остановлены до сверки.'],['inventory_transfers_disabled','Перемещения выключены.'],['inventory_transfer_warehouses_invalid','Выберите два разных активных склада.'],['invalid_inventory_transfer_quantity','Укажите количество больше нуля, не более трёх знаков после запятой.'],['inventory_transfer_reason_required','Укажите основание перемещения.'],['inventory_transfer_request_conflict','Параметры перемещения отличаются от исходного запроса.'],['inventory_transfer_pair_incomplete','Сервер не подтвердил обе связанные проводки.'],['inventory_transfer_target_inactive','Выберите активные склады и материал.'],['inventory_transfer_destination_overflow','Остаток склада-получателя превысит допустимый предел.'],['inventory_transfer_cost_snapshot_missing','Не удалось подтвердить себестоимость перемещения.'],['inventory_transfer_cost_layers_incomplete','Себестоимость исходного остатка требует сверки.'],['insufficient_inventory_stock','Недостаточно остатка на исходном складе.'],['inventory_reason_required','Для списания или инвентаризации укажите причину.'],['inventory_target_inactive','Выберите активный склад и материал.'],['inventory_request_conflict','Операция была изменена после отправки. Обновите данные.'],['inventory_unit_locked_by_ledger','Нельзя изменить единицу материала после первой операции. Создайте новую позицию.'],['inventory_warehouse_location_locked_by_ledger','Нельзя перенести склад в другой филиал после первой операции. Создайте новый склад.'],['inventory_warehouse_missing_for_location','Для филиала записи не создан активный склад.'],['insufficient_inventory_stock_for_completed_visit','На складе недостаточно материалов для завершения визита.'],['duplicate key','Для филиала уже создан склад или артикул занят.']];
      return rows.find(([key]) => text.includes(key))?.[1] || 'Изменение не сохранено. Записи и остатки не изменены.';
    }

    async function mutate(rpc, parameters, button, success, errorHolder) {
      if (!requireWrites() || writing || availability !== 'ready' || !scopeMatches(payload, organization?.id)) return false;
      const userId = getCurrentUser()?.id, generation = getSessionGeneration(), organizationId = organization.id, current = ++revision;
      const scope = scopeRevision, role = organization.current_role;
      const isContextCurrent = () => scope === scopeRevision && sessionIsCurrent(userId,generation) && organization?.id === organizationId && organization?.current_role === role;
      const owner = { button, caption:button?.textContent }; mutationOwner = owner; writing = true; setBusy(true); if (errorHolder) { $(errorHolder).hidden = true; $(errorHolder).textContent = ''; }
      const old = button?.textContent; if (button) { button.disabled = true; button.textContent = 'Сохраняем…'; }
      let data = null, error = null, responseMissing = false;
      try { ({ data, error } = await db.rpc(rpc, parameters)); }
      catch (reason) { responseMissing = true; error = reason && typeof reason === 'object' ? reason : { message: String(reason || '') }; }
      if (mutationOwner !== owner) return false;
      mutationOwner = null; if (button) button.textContent = old;
      const stale = !isContextCurrent() || current !== revision; writing = false;
      if (stale) { const next = pendingOrganization; pendingOrganization = undefined; if (next !== undefined) await setOrganization(next); return false; }
      if (error) { const message = responseMissing ? 'Не удалось подтвердить сохранение. Проверьте обновлённый список перед повтором.' : messageFor(error); if (!errorHolder) notify(message); await load(); if (!isContextCurrent()) return false; if (errorHolder) { $(errorHolder).textContent = message; $(errorHolder).hidden = false; } return false; }
      if (!scopeMatches(data, organizationId)) { notify('Ответ другой организации заблокирован.'); await load(); return false; }
      notify(success); await load(); return isContextCurrent();
    }

    function updateMovementKind() {
      const kind = $('#inventoryMovementKind')?.value;
      const inventory = kind === 'inventory', transfer = kind === 'transfer';
      if ($('#inventoryMovementQuantityField')) $('#inventoryMovementQuantityField').hidden = inventory;
      if ($('#inventoryCountedQuantityField')) $('#inventoryCountedQuantityField').hidden = !inventory;
      if ($('#inventoryMovementQuantity')) $('#inventoryMovementQuantity').required = !inventory;
      if ($('#inventoryCountedQuantity')) $('#inventoryCountedQuantity').required = inventory;
      if ($('#inventoryTransferDestinationField')) $('#inventoryTransferDestinationField').hidden = !transfer;
      if ($('#inventoryTransferDestination')) $('#inventoryTransferDestination').required = transfer;
      if ($('#inventoryTransferBalance')) $('#inventoryTransferBalance').hidden = !transfer;
      if ($('#inventoryMovementReason')) $('#inventoryMovementReason').required = inventory || kind === 'write_off' || transfer;
      if ($('#inventoryTransfersState')) $('#inventoryTransfersState').hidden = !transfer;
      if ($('#inventoryMovementWarehouseLabel')) $('#inventoryMovementWarehouseLabel').textContent = transfer ? 'Со склада' : 'Склад';
      const movementSubmit = $('#inventoryMovementForm')?.querySelector?.('button[type="submit"]');
      if (movementSubmit) movementSubmit.textContent = {
        receipt:'Оформить приход', write_off:'Списать материал', inventory:'Сохранить остаток', transfer:'Переместить материал'
      }[kind] || 'Провести операцию';
      if ($('#inventoryMovementScan')) {
        $('#inventoryMovementScan').textContent = 'Сканировать товар';
        $('#inventoryMovementScan').dataset.codeScanMode = transfer ? 'inventory' : 'sale';
        $('#inventoryMovementScan').dataset.codeScanTitle = transfer ? 'Позиция для перемещения' : 'Товар для операции';
      }
      if (transfer) updateTransferBalance();
      updateMovementImpact();
    }

    function clearItemForm() { $('#inventoryItemId').value = ''; $('#inventoryItemForm').reset(); $('#inventoryItemActive').checked = true; $('#inventoryItemCreator').open = false; }
    function clearWarehouseForm() { $('#inventoryWarehouseId').value = ''; $('#inventoryWarehouseForm').reset(); $('#inventoryWarehouseActive').checked = true; $('#inventoryWarehouseCreator').open = false; }

    function movementScope() { return JSON.stringify([getCurrentUser()?.id || '', organization?.id || '']); }
    function movementParameters() {
      const kind = $('#inventoryMovementKind').value;
      return { p_organization:organization?.id, p_warehouse:$('#inventoryMovementWarehouse').value,
        p_item:$('#inventoryMovementItem').value, p_kind:kind,
        p_quantity:kind === 'inventory' ? null : parseQuantity($('#inventoryMovementQuantity').value),
        p_counted_quantity:kind === 'inventory' ? parseQuantity($('#inventoryCountedQuantity').value) : null,
        p_reason:$('#inventoryMovementReason').value.trim() };
    }
    function sameMovement(left, right) {
      return Object.keys(left).every(key => key === 'p_request_id' || left[key] === right[key]);
    }
    // Required blank fields must not make recovery depend on a form submit.
    function movementError(message, intent = movementIntents.get(movementScope()) || null) {
      const holder = $('#inventoryMovementError');
      movementErrorScope = movementScope();
      holder.hidden = false;
      if (!intent) { holder.textContent = message; return; }
      const original = intent.parameters;
      const summary = `${movementLabels[original.p_kind]} · ${intent.itemName} · ${intent.warehouseName} · ${quantity(original.p_kind === 'inventory' ? original.p_counted_quantity : original.p_quantity)} · ${original.p_reason}`;
      holder.innerHTML = `${escapeHtml(message)} ${escapeHtml(summary)} <button type="button" data-inventory-restore-movement>Вернуть исходные поля</button>`;
    }
    function validMovementAcknowledgement(data, organizationId) {
      return data && !Array.isArray(data) && typeof data === 'object' && data.organization_id === organizationId
        && Number.isSafeInteger(data.id) && data.id > 0
        && typeof data.quantity_after === 'number' && Number.isFinite(data.quantity_after)
        && data.quantity_after >= 0 && data.quantity_after <= 99999999999.999
        && /^\d+(?:\.\d{1,3})?$/.test(String(data.quantity_after));
    }
    function definiteMovementRefusal(error) {
      const codes = {
        '42501':['authentication_required', 'inventory_management_denied'],
        '55000':['inventory_disabled', 'inventory_target_inactive', 'insufficient_inventory_stock'],
        '22023':['inventory_request_id_required', 'invalid_inventory_movement', 'invalid_inventory_count', 'invalid_inventory_quantity', 'inventory_reason_required'],
        '23505':['inventory_request_conflict']
      };
      return Boolean(error && codes[error.code]?.includes(error.message));
    }
    async function submitMovement(event) {
      if (!requireWrites() || writing || confirming || availability !== 'ready' || !scopeMatches(payload, organization?.id)) return;
      const userId = getCurrentUser()?.id, generation = getSessionGeneration(), organizationId = organization.id;
      if (!userId) return;
      const scope = movementScope(), parameters = movementParameters();
      if (!['receipt','write_off','inventory'].includes(parameters.p_kind)
        || !(parameters.p_kind === 'inventory' ? validAmount(parameters.p_counted_quantity) : validAmount(parameters.p_quantity) && parameters.p_quantity > 0)) {
        movementError('Укажите корректное количество: не более трёх знаков после запятой. Для прихода и списания количество должно быть больше нуля.', null); return;
      }
      let intent = movementIntents.get(scope);
      if (intent && !sameMovement(intent.parameters, parameters)) {
        movementError('Результат исходной операции ещё не подтверждён. Изменённые данные не отправлены. Восстановите поля для проверки тем же запросом.', intent);
        return;
      }
      if (!intent && ['write_off', 'inventory'].includes(parameters.p_kind)) {
        const snapshot = payload, before = revision, impact = movementImpact(parameters.p_kind, parameters);
        if (!impact || parameters.p_kind === 'write_off' && parameters.p_quantity > balanceFor(parameters.p_warehouse, parameters.p_item)) {
          movementError('Проверьте количество и предварительный остаток. Операция не отправлена.', null); return;
        }
        confirming = true;
        let confirmed = false;
        try { confirmed = await requestConfirmation({ title:`Подтвердите ${parameters.p_kind === 'write_off' ? 'списание' : 'инвентаризацию'}`,
          message:`${impact} Причина: ${parameters.p_reason || 'не указана'}. Остаток мог измениться; сервер проверит его перед проведением.`,
          confirmLabel:parameters.p_kind === 'write_off' ? 'Списать материал' : 'Сохранить остаток', initialFocus:'cancel' }); }
        finally { confirming = false; }
        if (!confirmed) return;
        if (snapshot !== payload || before !== revision || !sessionIsCurrent(userId, generation)
          || organization?.id !== organizationId || !sameMovement(parameters, movementParameters())) {
          movementError('Данные изменились во время подтверждения. Проверьте операцию заново.', null); return;
        }
      }
      if (!intent) {
        intent = { parameters:Object.freeze({ ...parameters, p_request_id:requestId() }), ambiguous:false,
          rpc:Number(payload?.transfer_version) === 130 && Boolean(payload?.transfers_initialized_at) ? 'apply_minuta_stock_movement_v130' : 'apply_minuta_stock_movement',
          itemName:item(parameters.p_item)?.name || parameters.p_item,
          warehouseName:warehouse(parameters.p_warehouse)?.name || parameters.p_warehouse };
        if (!persistRecovery(scope, 'movement', intent)) { movementError(recoveryMessage, null); return; }
        movementIntents.set(scope, intent);
      }
      const current = ++revision, token = { userId, generation };
      movementOperation = token; writing = true; setBusy(true);
      const button = event.submitter, oldText = button?.textContent;
      if (button) { button.disabled = true; button.textContent = 'Сохраняем…'; }
      $('#inventoryMovementError').hidden = true; $('#inventoryMovementError').textContent = '';
      const isCurrent = () => movementOperation === token && sessionIsCurrent(userId, generation)
        && organization?.id === organizationId && revision === current && movementIntents.get(scope) === intent;
      let acknowledged = false;
      try {
        const useCostLedger = intent.rpc === 'apply_minuta_stock_movement_v130';
        const result = await db.rpc(intent.rpc,
          useCostLedger ? { ...intent.parameters, p_purchase_total_cost_kopecks:null } : { ...intent.parameters });
        if (!isCurrent()) { intent.ambiguous = true; return; }
        if (result?.error) {
          // A refusal of a replay cannot disprove an earlier unknown commit:
          // v82 enabled/target checks run BEFORE its request-key lookup.
          if (!intent.ambiguous && definiteMovementRefusal(result.error)) {
            const cleared = clearRecovery(scope, intent, movementIntents);
            movementError(cleared ? 'Сервер отклонил эту операцию. ' + messageFor(result.error) : recoveryMessage);
          } else {
            intent.ambiguous = true;
            movementError('Не удалось подтвердить движение. Остаток мог измениться. Проверьте журнал; повтор исходных данных использует тот же запрос.');
          }
          return;
        }
        if (!result || result.error !== null || !validMovementAcknowledgement(result.data, organizationId)) {
          intent.ambiguous = true;
          movementError('Сервер не вернул подтверждение движения. Остаток мог измениться. Повтор исходных данных использует тот же запрос.');
          return;
        }
        acknowledged = true;
        if (!clearRecovery(scope, intent, movementIntents)) {
          movementError('Движение подтверждено, но локальный запрос не очищен. Повтор проверит тот же запрос.', intent); return;
        }
        event.target.reset(); updateMovementKind();
        notify(movementLabels[intent.parameters.p_kind] + ' сохранён');
      } catch {
        if (!isCurrent()) { intent.ambiguous = true; return; }
        intent.ambiguous = true;
        movementError('Не удалось подтвердить движение. Остаток мог измениться. Повтор исходных данных использует тот же запрос.');
      } finally {
        // Only this operation may release its busy state; reset/new context can
        // already own a different write. Other inventory mutation paths unchanged.
        if (movementOperation === token) {
          movementOperation = null; writing = false;
          if (sessionIsCurrent(userId, generation) && organization?.id === organizationId && revision === current) {
            if (button) button.textContent = oldText;
            setBusy(false); applyWriteAvailability();
          }
          const next = pendingOrganization; pendingOrganization = undefined;
          if (next !== undefined) {
            // The queued organization owns its load/error UI, not the old form.
            const queuedRevision = revision, queuedUserId = getCurrentUser()?.id, queuedGeneration = getSessionGeneration();
            try { await setOrganization(next); }
            catch {
              if (sessionIsCurrent(queuedUserId, queuedGeneration) && organization?.id === next?.id && revision === queuedRevision + 1 && movementOperation === null) {
                availability = 'error'; $('#inventoryLoading').hidden = true; $('#inventoryUnavailable').hidden = false;
                $('#inventoryUnavailableText').textContent = 'Не удалось загрузить склад выбранной организации. Обновите склад.';
              }
            }
          }
          else if (sessionIsCurrent(userId, generation) && organization?.id === organizationId && revision === current) {
            await load({ movementRecovery:{ preserve:!acknowledged, notifyFailure:acknowledged,
              message:acknowledged
                ? 'Движение сохранено, но обновление журнала не подтверждено. Нажмите «Повторить» для чтения склада.'
                : movementIntents.has(scope)
                  ? 'Результат движения ещё не подтверждён, и журнал не удалось обновить. Нажмите «Повторить» для чтения склада; новая операция не отправляется.'
                  : 'Сервер отклонил движение, но журнал не удалось обновить. Нажмите «Повторить» для чтения склада; новая операция не отправляется.' } });
          }
        }
      }
    }

    function transferScope() { return movementScope(); }
    function transferParameters() {
      return { p_organization:organization?.id, p_source_warehouse:$('#inventoryMovementWarehouse').value,
        p_destination_warehouse:$('#inventoryTransferDestination').value, p_item:$('#inventoryMovementItem').value,
        p_quantity:parseQuantity($('#inventoryMovementQuantity').value), p_reason:$('#inventoryMovementReason').value.trim() };
    }
    function sameTransfer(left, right) {
      return Object.keys(left).every(key => key === 'p_request_id' || left[key] === right[key]);
    }
    function transferError(message, intent = transferIntents.get(transferScope()) || null) {
      const holder = $('#inventoryTransferError'); holder.hidden = false;
      if (!intent) { holder.textContent = message; return; }
      const original = intent.parameters;
      holder.innerHTML = `${escapeHtml(message)} ${escapeHtml(`${intent.itemName}: ${intent.sourceName} → ${intent.destinationName}, ${quantity(original.p_quantity)} · ${original.p_reason}`)} <button type="button" data-inventory-restore-transfer>Вернуть исходные поля</button>`;
    }
    function validTransferAcknowledgement(data, organizationId) {
      return data && !Array.isArray(data) && typeof data === 'object' && data.organization_id === organizationId
        && typeof data.document_id === 'string' && uuidPattern.test(data.document_id)
        && ['source_movement_id','destination_movement_id'].every(key => Number.isSafeInteger(data[key]) && data[key] > 0)
        && ['source_quantity_after','destination_quantity_after'].every(key => typeof data[key] === 'number' && Number.isFinite(data[key]) && data[key] >= 0);
    }
    function definiteTransferRefusal(error) {
      const codes = {
        '42501':['authentication_required','inventory_management_denied','inventory_transfer_owner_required'],
        '55000':['inventory_disabled','inventory_transfer_not_initialized','inventory_transfer_reactivation_requires_reconciliation','inventory_transfers_disabled','inventory_transfer_target_inactive','insufficient_inventory_stock','inventory_transfer_destination_overflow','inventory_transfer_cost_snapshot_missing','inventory_transfer_cost_layers_incomplete'],
        '22023':['inventory_transfer_request_id_required','inventory_transfer_warehouses_invalid','invalid_inventory_transfer_quantity','inventory_transfer_reason_required'],
        '23505':['inventory_transfer_request_conflict']
      };
      return Boolean(error && codes[error.code]?.includes(error.message));
    }
    function restoreTransfer(intent) {
      const original = intent.parameters;
      $('#inventoryMovementWarehouse').value = original.p_source_warehouse;
      $('#inventoryTransferDestination').value = original.p_destination_warehouse;
      $('#inventoryMovementItem').value = original.p_item;
      $('#inventoryMovementKind').value = 'transfer';
      $('#inventoryMovementQuantity').value = String(original.p_quantity);
      $('#inventoryMovementReason').value = original.p_reason;
      updateMovementKind();
      updateTransferBalance();
    }
    async function submitTransfer(event) {
      if (!requireWrites() || writing || availability !== 'ready' || !scopeMatches(payload, organization?.id) || !payload.transfers_enabled) return;
      const userId = getCurrentUser()?.id, generation = getSessionGeneration(), organizationId = organization.id;
      if (!userId) return;
      const scope = transferScope(), parameters = transferParameters();
      const rawQuantity = $('#inventoryMovementQuantity').value.trim();
      if (!parameters.p_source_warehouse || !parameters.p_destination_warehouse || parameters.p_source_warehouse === parameters.p_destination_warehouse) {
        transferError('Выберите два разных активных склада.', null); return;
      }
      if (!parameters.p_item || !/^\d+(?:\.\d{1,3}0*)?$/.test(rawQuantity) || parameters.p_quantity <= 0 || parameters.p_quantity > 99999999999.999) {
        transferError('Укажите корректное количество: больше нуля и не более трёх знаков после запятой.', null); return;
      }
      if (parameters.p_reason.length < 2 || parameters.p_reason.length > 500) { transferError('Укажите основание перемещения от 2 до 500 символов.', null); return; }
      let intent = transferIntents.get(scope);
      if (intent && !sameTransfer(intent.parameters, parameters)) {
        transferError('Результат исходного перемещения ещё не подтверждён. Изменённые данные не отправлены.', intent); return;
      }
      if (!intent) {
        if (parameters.p_quantity > balanceFor(parameters.p_source_warehouse, parameters.p_item)) { transferError('На исходном складе недостаточно остатка.', null); return; }
        const snapshot = payload, before = revision, impact = movementImpact('transfer', parameters);
        confirming = true;
        let confirmed = false;
        try { confirmed = await requestConfirmation({ title:'Подтвердите перемещение',
          message:`${impact} Причина: ${parameters.p_reason}. Остатки могли измениться; сервер проверит их перед проведением.`,
          confirmLabel:'Переместить', initialFocus:'cancel' }); }
        finally { confirming = false; }
        if (!confirmed) return;
        if (snapshot !== payload || before !== revision || !sessionIsCurrent(userId, generation)
          || organization?.id !== organizationId || !sameTransfer(parameters, transferParameters())) {
          transferError('Данные изменились во время подтверждения. Проверьте перемещение заново.', null); return;
        }
      }
      if (!intent) {
        intent = { parameters:Object.freeze({ ...parameters, p_request_id:requestId() }), ambiguous:false,
          rpc:'transfer_minuta_inventory_stock_v130',
          itemName:item(parameters.p_item)?.name || parameters.p_item,
          sourceName:warehouse(parameters.p_source_warehouse)?.name || parameters.p_source_warehouse,
          destinationName:warehouse(parameters.p_destination_warehouse)?.name || parameters.p_destination_warehouse };
        if (!persistRecovery(scope, 'transfer', intent)) { transferError(recoveryMessage, null); return; }
        transferIntents.set(scope, intent);
      }
      const current = ++revision, token = { userId, generation };
      movementOperation = token; writing = true; setBusy(true); $('#inventoryTransferError').hidden = true; $('#inventoryTransferError').textContent = '';
      const button = event.submitter, oldText = button?.textContent;
      if (button) { button.disabled = true; button.textContent = 'Перемещаем…'; }
      const isCurrent = () => movementOperation === token && sessionIsCurrent(userId, generation) && organization?.id === organizationId
        && revision === current && transferIntents.get(scope) === intent;
      let acknowledged = false;
      try {
        const result = await db.rpc('transfer_minuta_inventory_stock_v130', { ...intent.parameters });
        if (!isCurrent()) { intent.ambiguous = true; return; }
        if (result?.error) {
          if (!intent.ambiguous && definiteTransferRefusal(result.error)) {
            const cleared = clearRecovery(scope, intent, transferIntents);
            transferError(cleared ? messageFor(result.error) : recoveryMessage, cleared ? null : intent);
          } else {
            intent.ambiguous = true; transferError('Не удалось подтвердить перемещение. Повтор исходных данных использует тот же запрос.', intent);
          }
          return;
        }
        if (!result || result.error !== null || !validTransferAcknowledgement(result.data, organizationId)) {
          intent.ambiguous = true; transferError('Сервер не вернул подтверждение обеих проводок. Повтор исходных данных использует тот же запрос.', intent); return;
        }
        acknowledged = true;
        if (!clearRecovery(scope, intent, transferIntents)) {
          transferError('Перемещение подтверждено, но локальный запрос не очищен. Повтор проверит тот же запрос.', intent); return;
        }
        event.target.reset(); updateMovementKind();
        notify(result.data.cost_complete === false ? 'Перемещение сохранено. Себестоимость требует сверки.' : 'Перемещение сохранено');
      } catch {
        intent.ambiguous = true;
        if (isCurrent()) transferError('Не удалось подтвердить перемещение. Повтор исходных данных использует тот же запрос.', intent);
      } finally {
        if (movementOperation === token) {
          movementOperation = null; writing = false;
          if (sessionIsCurrent(userId, generation) && organization?.id === organizationId && revision === current) {
            if (button) button.textContent = oldText;
            setBusy(false); applyWriteAvailability();
          }
          const next = pendingOrganization; pendingOrganization = undefined;
          if (next !== undefined) await setOrganization(next);
          else if (sessionIsCurrent(userId, generation) && organization?.id === organizationId && revision === current) {
            try { await load(); }
            catch { $('#inventoryUnavailable').hidden = false; $('#inventoryUnavailableText').textContent = acknowledged ? 'Перемещение сохранено, но журнал не обновился. Нажмите «Повторить».' : 'Не удалось обновить журнал. Повторите только чтение склада.'; }
            const pending = transferIntents.get(scope);
            if (pending && organization?.id === organizationId) { restoreTransfer(pending); transferError('Результат исходного перемещения ещё не подтверждён. Проверьте журнал перед повтором.', pending); }
          }
        }
      }
    }

    async function submit(event) {
      if (!event.target.closest('#inventoryPanel')) return;
      if (event.target.id === 'inventoryItemForm') {
        event.preventDefault();
        const metadata = Number(payload?.item_metadata_version) === 193;
        if (metadata && (!$('#inventoryItemCategory') || !$('#inventoryItemIcon'))) {
          $('#inventoryItemError').textContent = 'Не удалось полностью загрузить форму. Обновите страницу перед сохранением.';
          $('#inventoryItemError').hidden = false;
          return;
        }
        if (!metadata && $('#inventoryItemForm')?.dataset?.itemMetadata === '193') {
          $('#inventoryItemError').textContent = 'Категория и иконка ещё не сохранены. Повторите загрузку склада перед сохранением.';
          $('#inventoryItemError').hidden = false;
          return;
        }
        const parameters = { p_organization:organization.id,p_item:$('#inventoryItemId').value || null,p_name:$('#inventoryItemName').value.trim(),p_sku:$('#inventoryItemSku').value.trim(),p_unit:$('#inventoryItemUnit').value,p_low_stock:Number($('#inventoryItemLow').value || 0),p_active:$('#inventoryItemActive').checked };
        if (metadata) Object.assign(parameters, { p_category:$('#inventoryItemCategory')?.value.trim() || '',p_icon_key:$('#inventoryItemIcon')?.value || '' });
        // A failed v193 write must never fall back and silently discard metadata.
        const ok = await mutate(metadata ? 'upsert_minuta_inventory_item_v193' : 'upsert_minuta_inventory_item', parameters, event.submitter, 'Складская позиция сохранена', '#inventoryItemError');
        if (ok) clearItemForm(); return;
      }
      if (event.target.id === 'inventoryWarehouseForm') {
        event.preventDefault(); const ok = await mutate('upsert_minuta_inventory_warehouse', { p_organization:organization.id,p_warehouse:$('#inventoryWarehouseId').value || null,p_location:$('#inventoryWarehouseLocation').value,p_name:$('#inventoryWarehouseName').value.trim(),p_active:$('#inventoryWarehouseActive').checked }, event.submitter, 'Склад сохранён', '#inventoryWarehouseError'); if (ok) clearWarehouseForm(); return;
      }
      if (event.target.id === 'inventoryMovementForm') {
        event.preventDefault();
        if (stockSubmission || writing || confirming || availability !== 'ready' || !requireWrites()) return;
        const userId = getCurrentUser()?.id, generation = getSessionGeneration(), scope = movementScope();
        const locks = options.recoveryLocks || window.navigator?.locks;
        if (!locks?.request) { movementError('Безопасная запись недоступна: браузер не поддерживает блокировку складских запросов. Используйте актуальный браузер.', null); return; }
        const submission = {}; stockSubmission = submission;
        try {
          await locks.request(recoveryKey(scope), { ifAvailable:true }, async lock => {
            if (!sessionIsCurrent(userId, generation) || movementScope() !== scope) return;
            if (!lock) { movementError('В другой вкладке уже выполняется складская операция. Дождитесь результата и обновите склад.', null); return; }
            if (!readRecovery(scope)) { movementError(recoveryMessage, null); return; }
            const transfer = $('#inventoryMovementKind').value === 'transfer';
            if (transfer && movementIntents.has(scope)) {
              movementError('Сначала подтвердите исходную складскую операцию. Новое перемещение не отправлено.', movementIntents.get(scope));
            } else if (!transfer && transferIntents.has(scope)) {
              transferError('Сначала подтвердите исходное перемещение. Новая операция не отправлена.', transferIntents.get(scope));
            } else if (transfer) await submitTransfer(event); else await submitMovement(event);
          });
        } catch { if (stockSubmission === submission && movementScope() === scope) movementError(recoveryMessage, null); }
        finally { if (stockSubmission === submission) stockSubmission = null; }
        return;
      }
      if (event.target.id === 'inventoryUsageForm') {
        event.preventDefault(); const ok = await mutate('set_minuta_inventory_service_usage', { p_organization:organization.id,p_service:$('#inventoryUsageService').value,p_item:$('#inventoryUsageItem').value,p_quantity:Number($('#inventoryUsageQuantity').value) }, event.submitter, 'Норма расхода сохранена', '#inventoryUsageError'); if (ok) event.target.reset();
      }
    }

    async function click(event) {
      if (event.target.closest('#inventoryFirstRunAction')) {
        const target = $('#inventoryFirstRunAction').dataset.inventoryTarget;
        $('#inventoryControls')?.querySelector(`[data-inventory-section="${target}"]`)?.click();
        return;
      }
      if (event.target.closest('[data-inventory-restore-transfer]')) {
        const intent = transferIntents.get(transferScope());
        if (!intent || writing || availability !== 'ready' || !scopeMatches(payload, organization?.id)) return;
        restoreTransfer(intent);
        transferError(sameTransfer(intent.parameters, transferParameters())
          ? 'Исходные поля восстановлены. Повтор использует тот же запрос, без нового перемещения.'
          : 'Исходный склад или материал недоступен. Проверьте журнал; данные не отправлены.', intent);
        return;
      }
      if (event.target.closest('#enableInventoryTransfers')) {
        await mutate('enable_minuta_inventory_transfers_v130', { p_organization:organization.id }, event.target.closest('#enableInventoryTransfers'), 'Перемещения подготовлены и включены');
        return;
      }
      if (event.target.closest('[data-inventory-restore-movement]')) {
        const intent = movementIntents.get(movementScope());
        if (!intent || writing || availability !== 'ready' || !scopeMatches(payload, organization?.id)) return;
        const original = intent.parameters;
        $('#inventoryMovementWarehouse').value = original.p_warehouse; $('#inventoryMovementItem').value = original.p_item;
        $('#inventoryMovementKind').value = original.p_kind; $('#inventoryMovementQuantity').value = original.p_quantity ?? '';
        $('#inventoryCountedQuantity').value = original.p_counted_quantity ?? '0'; $('#inventoryMovementReason').value = original.p_reason;
        updateMovementKind();
        movementError(sameMovement(original, movementParameters())
          ? 'Исходные поля восстановлены. Повтор использует тот же запрос, без новой операции.'
          : 'Исходный склад или материал недоступен. Проверьте журнал; изменённые данные не отправлены.');
        return;
      }
      if (event.target.closest('#reloadInventory')) { await load(); return; }
      const editItem = event.target.closest('[data-inventory-edit-item]');
      if (editItem) { const row = item(editItem.dataset.inventoryEditItem); if (!row) return; $('#inventoryItemId').value=row.id; $('#inventoryItemName').value=row.name; $('#inventoryItemSku').value=row.sku || ''; $('#inventoryItemUnit').value=row.unit; $('#inventoryItemLow').value=row.low_stock_threshold; $('#inventoryItemActive').checked=Boolean(row.active); if ($('#inventoryItemCategory')) $('#inventoryItemCategory').value=row.category || ''; if ($('#inventoryItemIcon')) $('#inventoryItemIcon').value=row.icon_key || ''; $('#inventoryItemCreator').open=true; $('#inventoryItemName').focus(); window.MinutaInventorySoftUI?.openEditor('item', editItem); return; }
      const editWarehouse = event.target.closest('[data-inventory-edit-warehouse]');
      if (editWarehouse) { const row=warehouse(editWarehouse.dataset.inventoryEditWarehouse); if (!row) return; $('#inventoryWarehouseId').value=row.id; $('#inventoryWarehouseLocation').value=row.location_id; $('#inventoryWarehouseName').value=row.name; $('#inventoryWarehouseActive').checked=Boolean(row.active); $('#inventoryWarehouseCreator').open=true; $('#inventoryWarehouseName').focus(); window.MinutaInventorySoftUI?.openEditor('warehouse', editWarehouse); return; }
      if (event.target.closest('[data-inventory-cancel-item]')) { clearItemForm(); return; }
      if (event.target.closest('[data-inventory-cancel-warehouse]')) { clearWarehouseForm(); return; }
      const remove = event.target.closest('[data-inventory-delete-usage]');
      if (remove) await mutate('set_minuta_inventory_service_usage', { p_organization:organization.id,p_service:remove.dataset.inventoryDeleteUsage,p_item:remove.dataset.inventoryItem,p_quantity:0 }, remove, 'Норма расхода удалена');
    }

    async function change(event) {
      if (event.target.id === 'inventoryEnabled' || event.target.id === 'inventoryAutoDeduct') {
        const enabled = $('#inventoryEnabled').checked, automatic = $('#inventoryAutoDeduct').checked;
        const ok = await mutate('set_minuta_inventory_settings', { p_organization:organization.id,p_enabled:enabled,p_auto_deduct:automatic }, event.target, enabled ? 'Складской учёт включён' : 'Складской учёт выключен');
        if (!ok && payload) { $('#inventoryEnabled').checked=Boolean(payload.enabled); $('#inventoryAutoDeduct').checked=Boolean(payload.auto_deduct_completed_visits); }
      }
      if (event.target.id === 'inventoryTransfersEnabled') {
        const next = event.target.checked;
        const ok = await mutate('set_minuta_inventory_transfers_enabled_v130', { p_organization:organization.id,p_enabled:next }, event.target, next ? 'Перемещения включены' : 'Перемещения выключены');
        if (!ok && payload) event.target.checked = Boolean(payload.transfers_enabled);
      }
      if (event.target.id === 'inventoryMovementKind') updateMovementKind();
      if (event.target.id === 'inventoryUsageItem') updateUsageQuantityLabel();
      if (event.target.id === 'inventoryMovementWarehouse' || event.target.id === 'inventoryMovementItem') updateTransferBalance();
      if (['inventoryMovementWarehouse','inventoryMovementItem','inventoryTransferDestination','inventoryMovementQuantity','inventoryCountedQuantity'].includes(event.target.id)) updateMovementImpact();
    }

    function input(event) {
      if (['inventoryMovementQuantity','inventoryCountedQuantity'].includes(event.target.id)) updateMovementImpact();
    }
    function bind() { document.addEventListener('submit', submit); document.addEventListener('click', click); document.addEventListener('change', change); document.addEventListener('input', input); }
    return { bind, load, reset, setOrganization, get availability() { return availability; }, get payload() { return payload; } };
  }

  window.MinutaInventory = { createController };
})();
