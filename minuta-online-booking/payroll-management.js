(function () {
  'use strict';

  const RPC = Object.freeze({
    workspace: 'get_minuta_payroll_ledger_workspace_v136', enabled: 'set_minuta_payroll_ledger_enabled_v136',
    adjustment: 'record_minuta_payroll_adjustment_v136', accrue: 'accrue_minuta_payroll_period_v136',
    payment: 'pay_minuta_payroll_debt_v136', advance: 'create_minuta_payroll_advance_v136',
    offset: 'offset_minuta_payroll_advance_v136', reverse: 'reverse_minuta_payroll_transaction_v136'
  });
  const transactionLabels = Object.freeze({
    payroll_accrual: 'Начисление зарплаты', accrual: 'Начисление зарплаты',
    payroll_bonus: 'Премия', bonus: 'Премия', payroll_deduction: 'Удержание', deduction: 'Удержание',
    payroll_payment: 'Выплата зарплаты', payment: 'Выплата зарплаты', payroll_advance: 'Аванс', advance: 'Аванс',
    payroll_advance_offset: 'Зачёт аванса', advance_offset: 'Зачёт аванса', offset: 'Зачёт аванса',
    payroll_reversal: 'Отмена операции', reversal: 'Отмена операции',
    payroll_ledger_enabled_changed: 'Изменение учёта зарплаты', payroll_enabled_changed: 'Изменение учёта зарплаты',
    payroll_plan_saved: 'Правило начисления сохранено', payroll_period_calculated: 'Расчёт подготовлен',
    payroll_period_status_changed: 'Статус расчёта изменён', payroll_adjustment_added: 'Корректировка начисления',
    payroll_financial_transaction_reversed: 'Операция отменена'
  });

  function localIso(date) { const copy = new Date(date); copy.setMinutes(copy.getMinutes() - copy.getTimezoneOffset()); return copy.toISOString().slice(0, 10); }
  function monthBounds() { const now = new Date(); return { start: localIso(new Date(now.getFullYear(), now.getMonth(), 1)), end: localIso(new Date(now.getFullYear(), now.getMonth() + 1, 0)) }; }
  function localDateTime(date = new Date()) { const copy = new Date(date); copy.setMinutes(copy.getMinutes() - copy.getTimezoneOffset()); return copy.toISOString().slice(0, 16); }

  function createController(options) {
    const { db, escapeHtml, notify, requireWrites, getCurrentUser, getSessionGeneration, sessionIsCurrent, applyWriteAvailability } = options;
    const select = options.$;
    const confirmAction = typeof options.confirmAction === 'function' ? options.confirmAction : message => typeof window.confirm === 'function' && window.confirm(message);
    const wholeMoneyFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const fractionalMoneyFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const numberFormat = new Intl.NumberFormat('ru-RU');
    const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
    const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    function $(selector) { return select(selector); }
    let organization = null, payload = null, availability = null, requestRevision = 0, writePending = false, pendingOrganization, restoredFinancialScope = null, activeFinancialWrite = null;
    const disclosureSelector = '#payrollPlanCreator, #payrollPeriodCreator, .payroll-action-card, .payroll-items, #payrollAuditPanel';
    let disclosureBaselines = new WeakMap();
    const adjustmentIntents = new Map();
    let activeAdjustmentWrite = null, adjustmentErrorKey = null;
    const adjustmentUnknownMessage = 'Результат корректировки не подтверждён. Не повторяйте её: сначала обновите журнал для сверки.';

    function validRequestId(value) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || '')); }
    function createRequestId() { if (!window.crypto?.randomUUID) throw new Error('secure_request_id_unavailable'); return window.crypto.randomUUID(); }
    function rememberedIntent() {
      try {
        const value = window.history?.state?.minutaPayrollLedgerIntent;
        if (!value || typeof value !== 'object' || !validRequestId(value.requestId) || !validRequestId(value.organizationId)
          || !validRequestId(value.userId) || typeof value.rpc !== 'string' || !value.parameters || typeof value.parameters !== 'object') return null;
        return value;
      } catch { return null; }
    }
    function rememberIntent(value) {
      try {
        const state = window.history?.state && typeof window.history.state === 'object' ? window.history.state : {};
        const next = { ...state };
        if (value) next.minutaPayrollLedgerIntent = value; else delete next.minutaPayrollLedgerIntent;
        window.history?.replaceState?.(next, '');
      } catch {}
    }
    function adjustmentKey(userId = getCurrentUser()?.id, organizationId = organization?.id) { return JSON.stringify([userId || '', organizationId || '']); }
    function financialIntent(userId, organizationId) {
      try {
        const state = window.history?.state;
        const saved = state?.minutaPayrollFinancialIntents?.[adjustmentKey(userId, organizationId)]
          || (state?.minutaPayrollLedgerIntent?.rpc !== RPC.adjustment ? state?.minutaPayrollLedgerIntent : null);
        if (!saved || saved.userId !== userId || saved.organizationId !== organizationId) return null;
        return validRequestId(saved.requestId) && [RPC.payment, RPC.advance, RPC.offset, RPC.accrue, RPC.reverse].includes(saved.rpc)
          && saved.parameters && typeof saved.parameters === 'object' && !Array.isArray(saved.parameters)
          && saved.parameters.p_request_id === saved.requestId && saved.parameters.p_organization === organizationId ? saved : { invalid:true };
      } catch { return { invalid:true }; }
    }
    function saveFinancialIntent(value, userId, organizationId, requestId) {
      try {
        const history = window.history, state = history?.state && typeof history.state === 'object' ? history.state : {};
        if (typeof history?.replaceState !== 'function') return false;
        const next = { ...state }, intents = { ...state.minutaPayrollFinancialIntents }, key = adjustmentKey(userId, organizationId);
        if (value) intents[key] = value;
        else if (intents[key]?.requestId === requestId) delete intents[key];
        if (Object.keys(intents).length) next.minutaPayrollFinancialIntents = intents; else delete next.minutaPayrollFinancialIntents;
        const legacy = next.minutaPayrollLedgerIntent;
        if (legacy?.rpc !== RPC.adjustment && legacy?.userId === userId && legacy?.organizationId === organizationId
          && legacy?.requestId === requestId) delete next.minutaPayrollLedgerIntent;
        history.replaceState(next, '');
        return value ? financialIntent(userId, organizationId)?.requestId === requestId : !financialIntent(userId, organizationId);
      } catch { return false; }
    }
    function sameFinancialRequest(rpc, previous, next) {
      const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
      return [...keys].every(key => key === 'p_request_id' || rpc === RPC.accrue && key === 'p_occurred_at' || previous[key] === next[key]);
    }
    function restoreFinancialForm() {
      const userId = getCurrentUser()?.id, organizationId = organization?.id, key = adjustmentKey(userId, organizationId);
      if (restoredFinancialScope === key) return;
      restoredFinancialScope = key;
      const intent = financialIntent(userId, organizationId);
      if (!intent || intent.invalid) return;
      const p = intent.parameters;
      const fields = intent.rpc === RPC.payment ? {
        payrollPaymentDebt:`${p.p_accrual_source}|${p.p_performer}`, payrollPaymentAccount:p.p_cash_or_bank_account, payrollPaymentAmount:p.p_amount_minor / 100
      } : intent.rpc === RPC.advance ? {
        payrollAdvancePerformer:p.p_performer, payrollAdvanceAccount:p.p_cash_or_bank_account, payrollAdvanceAmount:p.p_amount_minor / 100,
        payrollAdvancePaidAt:Number.isNaN(new Date(p.p_occurred_at).getTime()) ? '' : localDateTime(new Date(p.p_occurred_at))
      } : intent.rpc === RPC.offset ? {
        payrollOffsetAdvance:p.p_advance_source, payrollOffsetDebt:`${p.p_accrual_source}|${payload.advances.find(item => String(item.id) === String(p.p_advance_source))?.performer_id || ''}`,
        payrollOffsetAmount:p.p_amount_minor / 100
      } : {};
      for (const [id, value] of Object.entries(fields)) if ($(`#${id}`)) $(`#${id}`).value = value;
      const selector = intent.rpc === RPC.payment ? '#payrollPaymentError' : intent.rpc === RPC.advance ? '#payrollAdvanceError' : intent.rpc === RPC.offset ? '#payrollOffsetError' : null;
      if (selector) showError(selector, 'Результат операции не подтверждён. Восстановлены прежние данные; повтор проверит тот же запрос.');
    }
    function financialRecoveryDetails(intent) {
      const p = intent.parameters, labels = { [RPC.payment]:'Выплата зарплаты', [RPC.advance]:'Аванс', [RPC.offset]:'Зачёт аванса', [RPC.accrue]:'Начисление зарплаты', [RPC.reverse]:'Отмена операции' };
      return [labels[intent.rpc], p.p_performer && memberName(p.p_performer), p.p_period && periodName(p.p_period),
        Number.isSafeInteger(p.p_amount_minor) && moneyMinor(p.p_amount_minor), p.p_reason].filter(Boolean).join(' · ');
    }
    function renderFinancialRecovery(canManage) {
      const intent = financialIntent(getCurrentUser()?.id, organization?.id);
      let holder = $('#payrollFinancialRecovery');
      if (!intent || intent.invalid) { holder?.remove?.(); return; }
      if (!holder) {
        $('#payrollWorkspace').insertAdjacentHTML('afterbegin', '<div class="resource-inline-error" id="payrollFinancialRecovery" role="status"><div><strong>Результат операции не подтверждён</strong><small></small></div><button class="secondary-button" type="button" data-payroll-retry-financial data-payroll-write>Проверить и завершить</button></div>');
        holder = $('#payrollFinancialRecovery');
      }
      holder.querySelector('small').textContent = financialRecoveryDetails(intent);
      const button = holder.querySelector('[data-payroll-retry-financial]');
      button.dataset.payrollRequestId = intent.requestId; button.disabled = !canManage;
    }
    function financialReplyMatches(rpc, parameters, result) {
      const data = result?.data;
      if (result?.error !== null || !data || Array.isArray(data) || !validRequestId(data.id)
        || data.organization_id !== parameters.p_organization || data.request_id !== parameters.p_request_id) return false;
      if (rpc === RPC.reverse) return data.reversal_of === parameters.p_transaction;
      if (rpc === RPC.accrue) return validRequestId(data.transaction_id) && data.period_id === parameters.p_period
        && Number.isSafeInteger(data.amount_minor) && data.amount_minor > 0;
      if (!validRequestId(data.source_id) || data.amount_minor !== parameters.p_amount_minor) return false;
      if (parameters.p_performer && data.performer_id !== parameters.p_performer) return false;
      if (parameters.p_accrual_source && data.accrual_source_id !== parameters.p_accrual_source) return false;
      if (parameters.p_advance_source && data.advance_source_id !== parameters.p_advance_source) return false;
      return true;
    }
    function financialRefused(error) {
      const refusals = {
        '42501':['authentication_required','organization_access_denied','payroll_manager_role_required','owner_required'],
        '22023':['invalid_payroll_payment','invalid_payroll_advance','invalid_payroll_advance_offset','invalid_payroll_accrual','invalid_payroll_reversal',
          'payroll_payment_performer_mismatch','payroll_advance_performer_mismatch','payroll_payment_exceeds_debt','payroll_offset_exceeds_debt','payroll_offset_exceeds_advance','cash_or_bank_account_required'],
        '23503':['payroll_performer_not_in_organization'],
        '55000':['payroll_ledger_disabled','payroll_disabled','payroll_accrual_reversed','payroll_offset_source_reversed','payroll_settlements_must_be_reversed_first','payroll_advance_offsets_must_be_reversed_first']
      };
      return Boolean(refusals[String(error?.code || '')]?.includes(String(error?.message || '')));
    }
    function syncAdjustmentLock() {
      const key = adjustmentKey(), intent = adjustmentIntents.get(key);
      if (adjustmentErrorKey && adjustmentErrorKey !== key) clearError('#payrollAdjustmentError');
      if (intent?.state === 'unknown') showError('#payrollAdjustmentError', adjustmentUnknownMessage);
      const form = $('#payrollAdjustmentForm'), button = $('#payrollAdjustmentForm button[type="submit"]');
      if (!form || !button) return;
      if (intent?.state === 'pending' || intent?.state === 'unknown') {
        form.dataset.adjustmentState = intent.state;
        if (!button.dataset.adjustmentLabel) button.dataset.adjustmentLabel = button.textContent;
        if (!button.disabled) { button.disabled = true; button.dataset.adjustmentLocked = 'true'; }
        button.textContent = intent.state === 'pending' ? 'Сохраняем…' : 'Результат не подтверждён';
      } else {
        delete form.dataset.adjustmentState;
        if (button.dataset.adjustmentLocked === 'true') { button.disabled = false; delete button.dataset.adjustmentLocked; }
        if (button.dataset.adjustmentLabel) { button.textContent = button.dataset.adjustmentLabel; delete button.dataset.adjustmentLabel; }
      }
    }
    function unsupported(error) { return /PGRST202|42883|get_minuta_payroll_ledger_workspace_v136|function .* does not exist/i.test(`${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`); }
    function scopeMatches(data, organizationId) { return Boolean(data && typeof data === 'object' && String(data.organization_id || '') === String(organizationId)); }
    function responseScopeMismatch(data, organizationId) { return Boolean(data && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, 'organization_id') && String(data.organization_id || '') !== String(organizationId)); }
    function settingReplyMatches(result, organizationId, enabled) { return result?.error === null && scopeMatches(result.data, organizationId) && result.data.enabled === enabled; }
    function setBusy(value) {
      $('#payrollPanel')?.querySelectorAll('[data-payroll-write]').forEach(control => {
        if (value && !control.disabled) { control.disabled = true; control.dataset.payrollBusy = 'true'; }
        else if (!value && control.dataset.payrollBusy === 'true') { control.disabled = false; delete control.dataset.payrollBusy; }
      });
    }
    function clearError(selector) { const holder = selector ? $(selector) : null; if (holder) { if (selector === '#payrollAdjustmentError') adjustmentErrorKey = null; holder.textContent = ''; holder.hidden = true; } }
    function showError(selector, message) { const holder = selector ? $(selector) : null; if (holder) { if (selector === '#payrollAdjustmentError') adjustmentErrorKey = adjustmentKey(); holder.textContent = message; holder.hidden = false; } }
    function disclosureState(details) {
      return JSON.stringify([...details.querySelectorAll('input, select, textarea')].map(control => [control.value, control.checked]));
    }
    function handleDisclosureToggle(event) {
      const opened = event.target;
      if (!opened?.matches?.(disclosureSelector) || !opened.open || !$('#payrollPanel')?.contains(opened)) return;
      for (const other of $('#payrollPanel').querySelectorAll(disclosureSelector)) {
        if (other === opened || !other.open) continue;
        const baseline = disclosureBaselines.get(other) ?? disclosureState(other);
        if (disclosureState(other) !== baseline) {
          opened.open = false;
          notify('В другой зарплатной форме есть несохранённые данные. Завершите её или закройте перед переходом.');
          other.querySelector('summary')?.focus();
          return;
        }
        other.open = false;
      }
      if (!disclosureBaselines.has(opened)) disclosureBaselines.set(opened, disclosureState(opened));
    }
    let renderedScope = null;
    let populatedSelects = new WeakSet();
    function clearDrafts() {
      renderedScope = null;
      showRangeOnly(false);
      for (const form of $('#payrollWorkspace')?.getElementsByTagName?.('form') || []) form.reset();
      // Hidden form fields keep their current value across a native reset.
      if ($('#payrollPlanId')) $('#payrollPlanId').value = '';
      for (const field of ['AdjustmentReason', 'AdjustmentAmount', 'AdvanceAmount', 'PaymentAmount', 'OffsetAmount']) {
        const input = $('#payroll' + field);
        if (input) input.value = '';
      }
      for (const error of $('#payrollWorkspace')?.getElementsByClassName?.('form-error') || []) {
        error.hidden = true;
        error.textContent = '';
      }
      restoredFinancialScope = null;
      disclosureBaselines = new WeakMap();
    }
    function reset() {
      clearDrafts();
      requestRevision += 1; organization = null; payload = null; availability = null; writePending = false; pendingOrganization = undefined; activeAdjustmentWrite = null; activeFinancialWrite = null;
      disclosureBaselines = new WeakMap(); restoredFinancialScope = null;
      clearError('#payrollEnabledError');
      $('#payrollPanel').hidden = true; $('#payrollLoading').hidden = true; $('#payrollUnavailable').hidden = true; $('#payrollWorkspace').hidden = true;
    }
    async function setOrganization(next) {
      const normalized = next?.id ? { ...next } : null;
      if (writePending) {
        pendingOrganization = normalized; requestRevision += 1; payload = null; availability = normalized ? 'loading' : null;
        $('#payrollPanel').hidden = !normalized; $('#payrollLoading').hidden = !normalized; $('#payrollWorkspace').hidden = true;
        return { ok: false, optional: true, pending: true };
      }
      if (!normalized) { reset(); return { ok: false, optional: true }; }
      if (organization && organization.id !== normalized.id) clearDrafts();
      if (organization?.id !== normalized.id) { disclosureBaselines = new WeakMap(); clearError('#payrollEnabledError'); clearError('#payrollPeriodError'); }
      organization = normalized; pendingOrganization = undefined;
      const bounds = monthBounds();
      if (!$('#payrollStartDate').value) $('#payrollStartDate').value = bounds.start;
      if (!$('#payrollEndDate').value) $('#payrollEndDate').value = bounds.end;
      if ($('#payrollAdvancePaidAt') && !$('#payrollAdvancePaidAt').value) $('#payrollAdvancePaidAt').value = localDateTime();
      return load();
    }
    function validRange() {
      const start = $('#payrollStartDate').value, end = $('#payrollEndDate').value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) return null;
      const span = (new Date(`${end}T12:00:00`) - new Date(`${start}T12:00:00`)) / 86400000;
      return span >= 0 && span <= 366 ? { start, end } : null;
    }
    function asArray(value) { return Array.isArray(value) ? value : []; }
    function normalize(data) {
      const result = data && typeof data === 'object' ? { ...data } : {};
      for (const key of ['members', 'locations', 'plans', 'periods', 'items', 'adjustments', 'typed_adjustments', 'accruals', 'payments', 'advances', 'advance_offsets', 'debts', 'ledger_accounts', 'payment_accounts', 'cash_accounts', 'transactions', 'history', 'audit']) result[key] = asArray(result[key]);
      const accrualById = new Map(result.accruals.map(item => [String(item.id), item]));
      result.periods = result.periods.map(period => {
        const accrual = result.accruals.find(item => String(item.period_id) === String(period.id) && !item.reversed);
        const debts = accrual ? result.debts.filter(item => String(item.accrual_source_id) === String(accrual.id)) : [];
        return accrual ? {
          ...period, accrual_source_id: accrual.id, accrual_transaction_id: accrual.transaction_id,
          accrual_recorded: true, accrued_minor: Number(accrual.amount_minor || 0),
          paid_minor: debts.reduce((sum, item) => sum + Math.max(0, Number(item.original_minor || 0) - Number(item.debt_minor || 0)), 0),
          debt_minor: debts.reduce((sum, item) => sum + Math.max(0, Number(item.debt_minor || 0)), 0)
        } : period;
      });
      const reversals = new Map(result.audit
        .filter(event => event.action === 'payroll_financial_transaction_reversed' && event.details?.reversal_of)
        .map(event => [event.details.reversal_of, event.details.reason]));
      const typedHistory = result.typed_adjustments.map(item => ({ ...item, operation_type: item.kind, reversible: false }));
      const accrualHistory = result.accruals.map(item => ({ ...item, id: item.transaction_id, source_id: item.id, operation_type: 'payroll_accrual' }));
      const paymentHistory = result.payments.map(item => ({ ...item, id: item.transaction_id, source_id: item.id, period_id: accrualById.get(String(item.accrual_source_id))?.period_id, operation_type: 'payroll_payment' }));
      const advanceHistory = result.advances.map(item => ({ ...item, id: item.transaction_id, source_id: item.id, operation_type: 'payroll_advance' }));
      const offsetHistory = result.advance_offsets.map(item => ({ ...item, id: item.transaction_id, source_id: item.id, period_id: accrualById.get(String(item.accrual_source_id))?.period_id, operation_type: 'payroll_advance_offset' }));
      result.transactions = [...typedHistory, ...accrualHistory, ...paymentHistory, ...advanceHistory, ...offsetHistory, ...result.transactions]
        .sort((left, right) => String(right.occurred_at || right.created_at || '').localeCompare(String(left.occurred_at || left.created_at || '')));
      for (const entry of result.transactions) {
        if (entry.reversed && reversals.has(entry.id)) entry.reversalReason = reversals.get(entry.id);
      }
      if (!result.transactions.length) result.transactions = result.history.length ? result.history : result.audit;
      const accountCandidates = [...result.payment_accounts, ...result.cash_accounts, ...result.ledger_accounts];
      result.payment_accounts = accountCandidates.filter((item, index) => item?.active !== false
        && ['cash', 'bank'].includes(String(item.account_type || item.system_key || '').toLowerCase())
        && accountCandidates.findIndex(candidate => String(candidate.id) === String(item.id)) === index);
      result.summary = result.summary && typeof result.summary === 'object' ? result.summary : (result.totals && typeof result.totals === 'object' ? result.totals : {});
      result.enabled = Boolean(result.ledger_enabled ?? result.enabled);
      return result;
    }
    function transactionRequestId(item) { return String(item?.request_id || item?.source_request_id || ''); }
    function reconcileIntent() {
      const key = adjustmentKey(), active = adjustmentIntents.get(key), intent = rememberedIntent();
      if (active || !intent || intent.rpc !== RPC.adjustment || intent.organizationId !== organization?.id || intent.userId !== getCurrentUser()?.id) return false;
      if (!payload?.transactions.some(item => transactionRequestId(item) === intent.requestId)) return false;
      rememberIntent(null); clearError('#payrollAdjustmentError'); notify('Корректировка подтверждена по журналу зарплат'); return true;
    }
    // The presentation observer owns the hidden flags of the period and setup cards.
    const rangeDisplay = new Map();
    function showRangeOnly(invalid) {
      if (!invalid) {
        for (const [node, display] of rangeDisplay) node.style.display = display;
        rangeDisplay.clear();
        return;
      }
      const workspace = $('#payrollWorkspace');
      for (const child of [...(workspace?.children || []), $('#payrollEnabledField')]) {
        if (!child?.style || child.classList?.contains('payroll-toolbar') || rangeDisplay.has(child)) continue;
        rangeDisplay.set(child, child.style.display);
        child.style.setProperty('display', 'none', 'important');
      }
    }
    async function load({ reconcile = true, preserveWorkspace = false } = {}) {
      if (writePending) return { ok: false, optional: true, pending: true };
      const userId = getCurrentUser()?.id, generation = getSessionGeneration(), organizationId = organization?.id, range = validRange(), revision = ++requestRevision;
      if (!userId || !organizationId) { reset(); return { ok: false, optional: true }; }
      if (!range) {
        availability = 'error'; payload = null;
        $('#payrollPanel').hidden = false;
        $('#payrollLoading').hidden = true;
        $('#payrollUnavailable').hidden = false;
        showRangeOnly(true);
        $('#payrollWorkspace').hidden = false;
        $('#payrollUnavailableText').textContent = 'Проверьте обе даты. Конец периода должен быть не раньше начала, разница — не более 366 дней.';
        return { ok: false, optional: true, validation: true };
      }
      showRangeOnly(false);
      const keepWorkspace = preserveWorkspace && availability === 'ready' && scopeMatches(payload, organizationId);
      const planPerformer = keepWorkspace ? $('#payrollPlanPerformer').value : null;
      availability = 'loading'; payload = null; $('#payrollPanel').hidden = false; $('#payrollLoading').hidden = keepWorkspace; $('#payrollUnavailable').hidden = true; $('#payrollWorkspace').hidden = !keepWorkspace;
      if (keepWorkspace) setBusy(true);
      let result;
      try { result = await db.rpc(RPC.workspace, { p_organization: organizationId, p_start: range.start, p_end: range.end }); }
      catch (error) { result = { data:null, error }; }
      const { data, error } = result || {};
      if (!sessionIsCurrent(userId, generation) || revision !== requestRevision || organization?.id !== organizationId) return { ok: false, optional: true, stale: true };
      $('#payrollLoading').hidden = true;
      if (error) {
        $('#payrollWorkspace').hidden = true;
        availability = unsupported(error) ? 'unsupported' : 'error';
        if (availability === 'unsupported') { $('#payrollPanel').hidden = true; return { ok: false, optional: true, unsupported: true }; }
        $('#payrollUnavailable').hidden = false;
        $('#payrollUnavailableText').textContent = ['financial_manager_role_required', 'payroll_manager_role_required'].includes(error.message)
          ? 'Журнал зарплат доступен владельцу и администратору организации.'
          : 'Команда и записи продолжают работать. Не удалось загрузить только зарплаты.'; return { ok: false, optional: true };
      }
      if (!scopeMatches(data, organizationId)) {
        $('#payrollWorkspace').hidden = true;
        availability = 'error'; $('#payrollUnavailable').hidden = false; $('#payrollUnavailableText').textContent = 'Сервер вернул расчёты другой организации. Изменения заблокированы.';
        return { ok: false, optional: true, scopeMismatch: true };
      }
      payload = normalize(data); availability = 'ready'; render(reconcile);
      if (planPerformer !== null && payload.members.some(member => String(member.id) === planPerformer)) $('#payrollPlanPerformer').value = planPerformer;
      return { ok: true, optional: true };
    }

    function memberName(id) { return payload.members.find(item => String(item.id) === String(id))?.display_name || 'Специалист'; }
    function locationName(id) { return payload.locations.find(item => String(item.id) === String(id))?.name || 'Все филиалы'; }
    function periodName(id) { return payload.periods.find(item => String(item.id) === String(id))?.name || 'Расчётный период'; }
    function accountName(id) { return payload.payment_accounts.find(item => String(item.id) === String(id))?.name || 'Источник не выбран'; }
    function periodRecipients(id) {
      const ids = new Set([...payload.items, ...payload.adjustments, ...payload.typed_adjustments]
        .filter(item => String(item.period_id) === String(id) && item.performer_id).map(item => String(item.performer_id)));
      return [...ids].map(memberName).join(', ');
    }
    function minor(item, ...keys) { for (const key of keys) { const value = Number(item?.[key]); if (Number.isFinite(value)) return Math.round(value); } return 0; }
    function moneyMinor(value) { const amount = Number(value || 0) / 100; return `${(Number.isInteger(amount) ? wholeMoneyFormat : fractionalMoneyFormat).format(amount)} ₽`; }
    function rubles(value) { return `${numberFormat.format(Number(value || 0))} ₽`; }
    function percent(bps) { return `${numberFormat.format(Number(bps || 0) / 100)}%`; }
    function dateLabel(value) { const date = new Date(value?.includes?.('T') ? value : `${value}T12:00:00`); return Number.isNaN(date.getTime()) ? String(value || '') : dateFormat.format(date); }
    function dateTimeLabel(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : dateTimeFormat.format(date); }
    function optionList(items, selected, label) { return items.map(item => `<option value="${escapeHtml(item.id)}" ${String(item.id) === String(selected) ? 'selected' : ''}>${escapeHtml(label(item))}</option>`).join(''); }
    function empty(title, text) { return `<div class="provider-empty compact-empty"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(text)}</small></div>`; }
    function periodAmounts(period) {
      const accrued = minor(period, 'accrued_minor', 'total_accrued_minor', 'payroll_accrued_minor') || Math.round(Number(period.total_payroll_rub || 0) * 100);
      const paid = minor(period, 'paid_minor', 'total_paid_minor', 'payroll_paid_minor');
      const debtValue = period.debt_minor ?? period.outstanding_minor ?? period.payroll_debt_minor;
      const debt = Number.isFinite(Number(debtValue)) ? Math.max(0, Math.round(Number(debtValue))) : Math.max(0, accrued - paid);
      const accruedRecorded = Boolean(period.accrual_transaction_id || period.ledger_accrued || period.accrued_at || period.accrual_recorded);
      return { accrued, paid, debt, accruedRecorded };
    }
    function planCard(plan, canManage) {
      const tiers = Array.isArray(plan.tiers) && plan.tiers.length ? plan.tiers.map(tier => `от ${rubles(tier.threshold_rub)} — ${percent(tier.rate_bps)}`).join(' · ') : 'без ступеней';
      const dates = `${dateLabel(plan.effective_from)}${plan.effective_to ? ` — ${dateLabel(plan.effective_to)}` : ''}`;
      return `<article class="organization-row payroll-plan-row ${plan.active === false ? 'is-muted' : ''}"><div class="organization-row-main"><strong>${escapeHtml(plan.name || 'Правило начисления')} · базовая ставка ${escapeHtml(percent(plan.base_rate_bps))}</strong><small>${escapeHtml(memberName(plan.performer_id))} · ${escapeHtml(dates)} · ${escapeHtml(tiers)}</small></div>${canManage ? `<button class="secondary-button payroll-edit-plan" type="button" data-edit-payroll-plan="${escapeHtml(plan.id)}" data-payroll-write>Изменить</button>` : ''}</article>`;
    }
    function periodCard(period, canManage, enabled) {
      const amounts = periodAmounts(period);
      const isDraft = period.status === 'draft' && !amounts.accruedRecorded;
      let status = isDraft ? 'Черновик · ещё не начислено' : 'Готов к начислению';
      if (amounts.accruedRecorded && amounts.debt > 0 && amounts.paid > 0) status = 'Частично выплачено'; else if (amounts.accruedRecorded && amounts.debt > 0) status = 'К выплате'; else if (amounts.accruedRecorded) status = 'Выплачено';
      if (!amounts.accruedRecorded && period.status === 'approved') status = 'Нужно восстановить начисление';
      if (canManage && enabled && isDraft && payload.current_role === 'admin') status = 'Черновик · утверждает владелец';
      const action = canManage && enabled && isDraft && payload.current_role === 'owner'
        ? `<button class="secondary-button payroll-accrue-button" type="button" data-payroll-approve-accrue="${escapeHtml(period.id)}" data-payroll-write>Утвердить и начислить</button>`
        : (canManage && enabled && !amounts.accruedRecorded && period.status === 'approved'
          ? `<button class="secondary-button payroll-accrue-button" type="button" data-payroll-accrue="${escapeHtml(period.id)}" data-payroll-write>Восстановить начисление</button>` : '');
      return `<article class="organization-row payroll-period-row" data-period-id="${escapeHtml(period.id)}"><div class="organization-row-main"><strong>${escapeHtml(period.name || 'Расчёт')}</strong><small>${escapeHtml(locationName(period.location_id))} · ${escapeHtml(dateLabel(period.starts_on))} — ${escapeHtml(dateLabel(period.ends_on))}</small><span class="payroll-period-totals"><span>${isDraft ? 'Рассчитано' : 'Начислено'} <b>${escapeHtml(moneyMinor(amounts.accrued))}</b></span><span>Выплачено <b>${escapeHtml(moneyMinor(amounts.paid))}</b></span><span>${isDraft ? 'К начислению' : 'Долг'} <b>${escapeHtml(moneyMinor(amounts.debt))}</b></span></span></div><span class="organization-tags"><span class="organization-status ${amounts.accruedRecorded && amounts.debt === 0 ? 'is-active' : ''}">${escapeHtml(status)}</span>${action}</span></article>`;
    }
    function itemCard(item) {
      const value = minor(item, 'payroll_minor', 'amount_minor') || Math.round(Number(item.payroll_rub || 0) * 100);
      return `<article class="organization-row payroll-item-row"><div class="organization-row-main"><strong>${escapeHtml(item.service_name || 'Услуга')} · ${escapeHtml(moneyMinor(value))}</strong><small>${escapeHtml(memberName(item.performer_id))} · ${escapeHtml(dateLabel(item.booking_date))}${item.rate_bps ? ` · ${escapeHtml(percent(item.rate_bps))}` : ''}</small></div></article>`;
    }
    function itemList(items) {
      if (items.length <= 200) return items.map(itemCard).join('');
      // Keep all detail rows searchable, but skip layout for offscreen groups.
      const groups = [];
      for (let start = 0; start < items.length; start += 40) {
        const chunk = items.slice(start, start + 40);
        groups.push('<div class="organization-list" style="content-visibility:auto;contain-intrinsic-block-size:auto ' +
          (chunk.length * 88) + 'px">' + chunk.map(itemCard).join('') + '</div>');
      }
      return groups.join('');
    }
    function transactionType(item) { return String(item.transaction_type || item.operation_type || item.kind || item.type || item.action || 'payroll_operation').toLowerCase(); }
    function transactionCard(item, canManage) {
      const type = transactionType(item), audit = Boolean(item.action), auditDetails = item.details && typeof item.details === 'object' ? item.details : {};
      const amount = audit && type === 'payroll_adjustment_added'
        ? (Number.isFinite(Number(auditDetails.amount_minor)) ? Number(auditDetails.amount_minor) : Math.round(Number(auditDetails.amount_rub || 0) * 100))
        : minor(item, 'amount_minor', 'gross_minor', 'payroll_minor');
      const performer = item.performer_id || auditDetails.performer_id, period = item.period_id || auditDetails.period_id;
      const context = type === 'payroll_ledger_enabled_changed' || type === 'payroll_enabled_changed'
        ? (auditDetails.enabled === true ? 'Учёт включён' : auditDetails.enabled === false ? 'Учёт выключен' : '')
        : type === 'payroll_period_status_changed'
          ? (auditDetails.to === 'approved' ? 'Расчёт утверждён' : auditDetails.to === 'draft' ? 'Черновик расчёта' : '')
          : '';
      const account = item.cash_or_bank_account_id && payload.payment_accounts.find(row => row.id === item.cash_or_bank_account_id);
      const details = [performer ? memberName(performer) : '', period ? periodName(period) : '', context,
        account?.name, item.reversalReason && 'Причина отмены: ' + item.reversalReason,
        dateTimeLabel(item.occurred_at || item.paid_at || item.created_at), item.reason || item.note || auditDetails.reason].filter(Boolean).join(' · ');
      const reversed = Boolean(item.reversed || item.reversed_at || item.reversal_transaction_id || item.reversed_by_transaction_id), isReversal = type.includes('reversal');
      const canReverse = canManage && payload.enabled && !audit && item.id && item.reversible !== false && !reversed && !isReversal;
      const reverse = canReverse ? `<details class="payroll-reverse"><summary>Отменить запись</summary><form data-payroll-reversal-form data-transaction="${escapeHtml(item.id)}"><label>Причина отмены<input name="reason" maxlength="500" required></label><p class="form-error" hidden></p><button class="secondary-button" type="submit" data-payroll-write>Создать обратную операцию</button></form></details>` : '';
      const label = type === 'payroll_adjustment_added' && auditDetails.kind === 'bonus' ? 'Премия добавлена'
        : type === 'payroll_adjustment_added' && auditDetails.kind === 'deduction' ? 'Удержание добавлено'
          : transactionLabels[type] || 'Событие учёта зарплаты';
      const amountText = !audit || type === 'payroll_adjustment_added' && (auditDetails.amount_minor != null || auditDetails.amount_rub != null)
        ? `<strong>${escapeHtml(moneyMinor(amount))}</strong>` : '';
      return `<article class="payroll-history-row ${reversed ? 'is-reversed' : ''}"><span class="payroll-history-kind">${escapeHtml(label)}</span><div>${amountText}<small style="white-space:normal;overflow-wrap:anywhere">${escapeHtml(details || 'Системная запись')}</small></div>${reversed ? '<span class="organization-status">Отменено</span>' : reverse}</article>`;
    }
    function summaryTotals() {
      const summary = payload.summary || {};
      const periodTotals = payload.periods.reduce((totals, period) => { const value = periodAmounts(period); totals.accrued += value.accruedRecorded ? value.accrued : 0; totals.paid += value.paid; totals.debt += value.accruedRecorded ? value.debt : 0; return totals; }, { accrued: 0, paid: 0, debt: 0 });
      const openAdvances = payload.advances.reduce((sum, advance) => advance.reversed ? sum : sum + Math.max(0, minor(advance, 'remaining_minor', 'open_minor', 'amount_remaining_minor')), 0);
      return { accrued: minor(summary, 'accrued_minor', 'total_accrued_minor') || periodTotals.accrued, paid: minor(summary, 'paid_minor', 'total_paid_minor') || periodTotals.paid, debt: minor(summary, 'debt_minor', 'outstanding_minor', 'total_debt_minor') || periodTotals.debt, advance: Number(summary.advance_open_minor ?? summary.open_advance_minor ?? summary.advances_minor ?? openAdvances) };
    }
    // A gap matters only if a visit occurred on that date. Never block preparation here.
    function planWarning({ start, end }) {
      const byMember = new Map();
      for (const plan of payload.plans) {
        if (plan.active === false || !plan.effective_from || plan.effective_from > end || (plan.effective_to && plan.effective_to < start)) continue;
        if (!byMember.has(plan.performer_id)) byMember.set(plan.performer_id, []);
        byMember.get(plan.performer_id).push(plan);
      }
      const gaps = [];
      for (const member of payload.members) {
        if (member.is_bookable === false) continue;
        let day = start;
        const plans = byMember.get(member.id) || [];
        plans.sort((a, b) => a.effective_from.localeCompare(b.effective_from));
        for (const plan of plans) {
          if (plan.effective_from > day) break;
          if (!plan.effective_to || plan.effective_to >= end) { day = null; break; }
          if (plan.effective_to >= day) day = new Date(Date.parse(plan.effective_to) + 86400000).toISOString().slice(0, 10);
        }
        if (day) gaps.push((member.display_name || 'Специалист') + ' — ' + dateLabel(day));
      }
      if (!gaps.length) return '';
      const names = escapeHtml(gaps.slice(0, 3).join(' · '));
      const rest = gaps.length > 3
        ? '<details><summary>Ещё ' + (gaps.length - 3) + '</summary><small>' + escapeHtml(gaps.slice(3).join(' · ')) + '</small></details>'
        : '';
      return '<div role="status" class="provider-empty compact-empty" data-payroll-plan-warning><strong>Есть дни без правила начисления</strong><small>Первый день без правила: ' +
        names + '<br>Проверьте «Правила начисления» на даты визитов.</small>' + rest + '</div>';
    }

    function render(reconcile = true) {
      if (availability !== 'ready' || !payload) return;
      const role = payload.current_role || '', canManage = Boolean(payload.can_manage) && (role === 'owner' || role === 'admin'), owner = role === 'owner', enabled = Boolean(payload.enabled), totals = summaryTotals();
      const accruedPeriods = payload.periods.filter(period => periodAmounts(period).accruedRecorded), debtRows = payload.debts.filter(item => Number(item.debt_minor || 0) > 0), openAdvances = payload.advances.filter(item => !item.reversed && minor(item, 'remaining_minor', 'open_minor', 'amount_remaining_minor') > 0);
      $('#payrollPanel').hidden = false; $('#payrollUnavailable').hidden = true; $('#payrollWorkspace').hidden = false;
      $('#payrollEnabled').checked = enabled; $('#payrollEnabled').disabled = !owner; $('#payrollEnabledField').title = owner ? '' : 'Включить учёт зарплаты может только владелец';
      $('#payrollEnabledHint').textContent = `${enabled ? 'Учёт включён.' : 'Учёт выключен.'} Включение само по себе не создаёт начислений и выплат.`;
      $('#payrollAccruedTotal').textContent = moneyMinor(totals.accrued); $('#payrollPaidTotal').textContent = moneyMinor(totals.paid); $('#payrollDebtTotal').textContent = moneyMinor(totals.debt); $('#payrollAdvanceTotal').textContent = moneyMinor(totals.advance);
      $('#payrollPlansCount').textContent = String(payload.plans.filter(item => item.active !== false).length); $('#payrollPeriodsCount').textContent = String(payload.periods.length);
      $('#payrollPlansList').innerHTML = payload.plans.length ? payload.plans.map(item => planCard(item, canManage)).join('') : empty('Правил начисления пока нет', canManage ? 'Укажите процент сотрудника.' : 'Владелец ещё не добавил правила начисления.');
      const emptyPeriodHint = !enabled
        ? payload.plans.length
          ? 'Учёт зарплаты выключен. Включите его выше, затем подготовьте расчёт.'
          : 'Учёт зарплаты выключен. Сначала включите его выше, затем добавьте правило начисления для сотрудника и подготовьте расчёт.'
        : 'Выберите даты выше и подготовьте расчёт. Начисление и выплата — отдельные действия.';
      const periodRange = validRange();
      const warning = canManage && enabled && periodRange ? planWarning(periodRange) : '';
      const cards = payload.periods.map(item => periodCard(item, canManage, enabled)).join('');
      $('#payrollPeriodsList').innerHTML = (warning + cards) || empty('Расчётов пока нет', emptyPeriodHint);
      $('#payrollItemsList').innerHTML = payload.items.length ? itemList(payload.items) : empty('Начислений по визитам нет', 'Детализация появится после подготовки расчёта.');
      $('#payrollPlanCreator').hidden = !canManage; $('#payrollPeriodCreator').hidden = !canManage || !enabled; $('#payrollLedgerActions').hidden = !canManage || !enabled;
      // A background refresh must not redirect an entered amount to the first option.
      const scope = adjustmentKey();
      if (scope !== renderedScope) populatedSelects = new WeakSet();
      const selections = scope !== renderedScope ? [] : Array.from($('#payrollWorkspace').getElementsByTagName?.('select') || [])
        .filter(field => field.options?.length || populatedSelects.has(field))
        .map(field => [field, field.value]);
      $('#payrollPlanPerformer').innerHTML = optionList(payload.members.filter(item => item.is_bookable !== false), '', item => item.display_name); $('#payrollPeriodLocation').innerHTML = `<option value="">Все филиалы</option>${optionList(payload.locations, '', item => item.name)}`;
      $('#payrollPeriodScope').textContent = `Период: ${dateLabel(periodRange.start)} — ${dateLabel(periodRange.end)}. Кнопка создаст или пересчитает черновик в журнале; начисление и выплата выполняются отдельно.`;
      $('#payrollAdjustmentPeriod').innerHTML = optionList(payload.periods, '', item => item.name || `${item.starts_on} — ${item.ends_on}`); $('#payrollAdjustmentPerformer').innerHTML = optionList(payload.members, '', item => item.display_name);
      $('#payrollAdvancePerformer').innerHTML = optionList(payload.members, '', item => item.display_name); $('#payrollAdvanceAccount').innerHTML = optionList(payload.payment_accounts, '', item => item.name || item.system_key || 'Счёт');
      const debtOptions = debtRows.map(item => ({ id: `${item.accrual_source_id}|${item.performer_id}`, ...item }));
      $('#payrollPaymentDebt').innerHTML = optionList(debtOptions, '', item => `${memberName(item.performer_id)} · ${periodName(item.period_id)} · долг ${moneyMinor(item.debt_minor)}`); $('#payrollPaymentAccount').innerHTML = optionList(payload.payment_accounts, '', item => item.name || item.system_key || 'Счёт');
      $('#payrollOffsetAdvance').innerHTML = optionList(openAdvances, '', item => `${memberName(item.performer_id)} · остаток ${moneyMinor(minor(item, 'remaining_minor', 'open_minor', 'amount_remaining_minor'))}`); $('#payrollOffsetDebt').innerHTML = optionList(debtOptions, '', item => `${memberName(item.performer_id)} · ${periodName(item.period_id)} · долг ${moneyMinor(item.debt_minor)}`);
      for (const [field, value] of selections) {
        // Once a list had options, preserve even a blank choice across empty responses.
        populatedSelects.add(field);
        field.value = value;
      }
      renderedScope = scope;
      $('#payrollAdvancePanel').hidden = !payload.payment_accounts.length; $('#payrollPaymentPanel').hidden = !debtRows.length || !payload.payment_accounts.length; $('#payrollOffsetPanel').hidden = !debtRows.length || !openAdvances.length; $('#payrollAuditPanel').hidden = !canManage;
      $('#payrollAuditCount').textContent = String(payload.transactions.length); $('#payrollAuditList').innerHTML = payload.transactions.length ? payload.transactions.map(item => transactionCard(item, canManage)).join('') : empty('Операций пока нет', 'Начисления, выплаты, авансы и отмены появятся здесь.');
      window.MinutaPayrollPresentation?.refresh?.();
      if (reconcile) reconcileIntent();
      restoreFinancialForm(); setBusy(false); renderFinancialRecovery(canManage); syncAdjustmentLock(); applyWriteAvailability(); syncAdjustmentLock();
    }

    function userError(error) {
      const source = `${error?.message || ''} ${error?.details || ''}`;
      if (source.includes('finance_disabled')) return 'Сначала включите единый финансовый учёт в разделе «Продажи», затем повторите включение зарплат.';
      if (source.includes('payroll_ledger_historical_reconciliation_required')) return 'Для включения нужна сверка ранее утверждённых расчётов. Обратитесь к владельцу организации.';
      if (source.includes('payroll_setting_unconfirmed')) return 'Результат изменения настройки не подтверждён. Обновите данные и проверьте положение переключателя.';
      if (source.includes('payroll_source_changed_recalculate_required')) return 'После расчёта изменились данные. Подготовьте черновик заново за те же даты и по тому же филиалу, затем проверьте сумму.';
      if (source.includes('payroll_period_immutable')) return 'Этот расчёт уже утверждён. Пересчитать можно только черновик.';
      const messages = [['payroll_ledger_disabled','Сначала включите учёт зарплаты.'],['payroll_disabled','Сначала включите учёт зарплаты.'],['payroll_period_not_accrued','Сначала зафиксируйте начисление этого периода.'],['payroll_period_already_accrued','Этот период уже начислен. Повторная запись не создана.'],['payroll_debt_exceeded','Сумма выплаты больше текущего долга.'],['payroll_advance_exceeded','Сумма зачёта больше остатка аванса или долга.'],['payroll_adjustment_kind_invalid','Выберите премию или удержание.'],['payroll_amount_invalid','Введите положительную сумму в целых рублях.'],['payroll_transaction_not_reversible','Эту запись нельзя отменить. История не изменена.'],['payroll_period_overlap','Для этого филиала уже есть пересекающийся расчёт.'],['payroll_plan_overlap','У сотрудника уже действует правило начисления на этот период.'],['payroll_plan_missing_for_completed_booking','Для завершённого визита нет правила. Проверьте сотрудника и срок действия правила на дату визита.'],['payroll_requires_completed_bookings','Сервер не нашёл завершённых визитов. Проверьте даты и филиал. В «Записях» откройте «Результат и оплата» и проверьте статус визита и синхронизацию.'],['owner_required','Это действие доступно только владельцу.'],['organization_access_denied','Недостаточно прав для этой организации.']];
      return messages.find(([key]) => source.includes(key))?.[1] || 'Операция не записана. Проверьте данные и повторите.';
    }
    async function mutateAdjustment(parameters, button, errorSelector) {
      if (!requireWrites() || writePending || availability !== 'ready' || !payload || !organization?.id || String(payload.organization_id) !== String(organization.id)) return false;
      const userId = getCurrentUser()?.id, generation = getSessionGeneration(), organizationId = organization.id, key = adjustmentKey(userId, organizationId);
      if (!userId || adjustmentIntents.has(key)) { syncAdjustmentLock(); return false; }
      let intent;
      const recovered = rememberedIntent();
      if (recovered?.rpc === RPC.adjustment && recovered.organizationId === organizationId && recovered.userId === userId) {
        parameters = Object.freeze({ ...recovered.parameters });
        intent = { state:'pending', requestId:recovered.requestId, parameters };
      } else {
        let requestId;
        try { requestId = createRequestId(); }
        catch { showError(errorSelector, 'Безопасный идентификатор запроса недоступен. Обновите браузер и повторите.'); return false; }
        parameters = Object.freeze({ ...parameters, p_request_id:requestId });
        rememberIntent({ rpc:RPC.adjustment, requestId, organizationId, userId, parameters });
        intent = { state:'pending', requestId, parameters };
      }
      adjustmentIntents.set(key, intent); activeAdjustmentWrite = intent;
      const revision = ++requestRevision, contextIsCurrent = () => sessionIsCurrent(userId, generation) && organization?.id === organizationId;
      writePending = true; clearError(errorSelector); syncAdjustmentLock(); setBusy(true);
      let result, transportThrown = false;
      try { result = await db.rpc(RPC.adjustment, intent.parameters); }
      catch (error) { transportThrown = true; result = { data:null, error }; }
      const data = result?.data, error = result?.error;
      const confirmed = error === null && data && typeof data.id === 'string' && validRequestId(data.id)
        && String(data.organization_id || '') === organizationId && String(data.period_id || '') === String(intent.parameters.p_period)
        && String(data.performer_id || '') === String(intent.parameters.p_performer) && data.kind === intent.parameters.p_kind
        && data.amount_minor === intent.parameters.p_amount_minor && data.request_id === intent.requestId;
      const refusals = {
        '42501':['authentication_required','organization_access_denied','payroll_manager_role_required','owner_required'],
        '55000':['payroll_ledger_disabled','payroll_disabled','payroll_period_not_draft'],
        '22023':['invalid_payroll_adjustment_v136','payroll_adjustment_kind_invalid','payroll_amount_invalid'],
        '23503':['payroll_performer_not_in_organization'],
        '23505':['payroll_adjustment_request_conflict']
      };
      const refused = !transportThrown && !confirmed && refusals[String(error?.code || '')]?.includes(String(error?.message || ''));
      if (confirmed || refused) { adjustmentIntents.delete(key); rememberIntent(null); }
      else intent.state = 'unknown';
      if (activeAdjustmentWrite !== intent) return false;
      activeAdjustmentWrite = null; writePending = false;
      if (!contextIsCurrent() || revision !== requestRevision) {
        const next = pendingOrganization; pendingOrganization = undefined;
        if (next !== undefined) {
          const nextUserId = getCurrentUser()?.id, nextGeneration = getSessionGeneration(), nextRevision = requestRevision + 1;
          try { await setOrganization(next); }
          catch {
            if (next?.id && sessionIsCurrent(nextUserId, nextGeneration) && organization?.id === next.id && requestRevision === nextRevision && !writePending) {
              availability = 'error'; $('#payrollLoading').hidden = true; $('#payrollWorkspace').hidden = true; $('#payrollUnavailable').hidden = false;
              $('#payrollUnavailableText').textContent = 'Не удалось загрузить расчёт. Повторите обновление данных перед новой корректировкой.';
            }
          }
        }
        return false;
      }
      setBusy(false); syncAdjustmentLock(); applyWriteAvailability(); syncAdjustmentLock();
      if (confirmed) notify('Корректировка записана');
      else if (refused) showError(errorSelector, userError(error));
      else showError(errorSelector, adjustmentUnknownMessage);
      const reloadRevision = requestRevision + 1;
      try { await load({ reconcile:false }); }
      catch {
        if (contextIsCurrent() && requestRevision === reloadRevision && !writePending) {
          availability = 'error'; $('#payrollLoading').hidden = true; $('#payrollWorkspace').hidden = true; $('#payrollUnavailable').hidden = false;
          $('#payrollUnavailableText').textContent = 'Не удалось обновить расчёт. Проверьте данные перед новой корректировкой.';
        }
      }
      return Boolean(confirmed);
    }
    async function mutate(rpc, parameters, button, success, errorSelector, withRequestId = false) {
      if (rpc === RPC.adjustment) return mutateAdjustment(parameters, button, errorSelector);
      if (!requireWrites() || writePending || availability !== 'ready' || !payload || !organization?.id || String(payload.organization_id) !== String(organization.id)) return false;
      if (rpc === RPC.enabled && payload.current_role !== 'owner') return false;
      const userId = getCurrentUser()?.id, generation = getSessionGeneration(), organizationId = organization.id;
      if (!userId) return false;
      const recovered = financialIntent(userId, organizationId);
      if (recovered && (!withRequestId || recovered.invalid || recovered.rpc !== rpc || !sameFinancialRequest(rpc, recovered.parameters, parameters))) {
        const message = 'Есть операция с неподтверждённым результатом. Сначала проверьте её повтором с прежними данными; новая операция пока заблокирована.';
        if (errorSelector) showError(errorSelector, message); else notify(message); return false;
      }
      if (withRequestId) {
        if (recovered) parameters = { ...recovered.parameters };
        else {
          let requestId; try { requestId = createRequestId(); } catch { showError(errorSelector, 'Безопасный идентификатор запроса недоступен. Обновите браузер и повторите.'); return false; }
          parameters = { ...parameters, p_request_id: requestId };
          if (!saveFinancialIntent({ rpc, requestId, organizationId, userId, parameters }, userId, organizationId, requestId)) {
            const message = 'Не удалось безопасно сохранить запрос. Операция не отправлена. Обновите браузер и повторите.';
            if (errorSelector) showError(errorSelector, message); else notify(message); return false;
          }
        }
      }
      const revision = ++requestRevision; writePending = true; setBusy(true); clearError(errorSelector);
      const refresh = () => load({ preserveWorkspace: rpc === RPC.enabled || rpc === 'upsert_minuta_payroll_plan' });
      const oldText = button?.textContent; if (button) { button.disabled = true; button.textContent = 'Сохраняем…'; }
      const write = {}; activeFinancialWrite = write;
      let result;
      try {
        result = await db.rpc(rpc, parameters);
        // v136 checks finance readiness before the separate v72 payroll setting.
        // Complete only this owner's requested enable, never enable finance implicitly.
        if (rpc === RPC.enabled && parameters.p_enabled === true && result?.error?.code === '55000' && result.error.message === 'payroll_disabled'
          && activeFinancialWrite === write && sessionIsCurrent(userId, generation) && organization?.id === organizationId && revision === requestRevision && requireWrites()) {
          result = await db.rpc('set_minuta_payroll_enabled', parameters);
          if (!result?.error) {
            if (!settingReplyMatches(result, organizationId, true)) result = { data:null, error:{ message:'payroll_setting_unconfirmed' } };
            else if (activeFinancialWrite === write && sessionIsCurrent(userId, generation) && organization?.id === organizationId && revision === requestRevision && requireWrites()) result = await db.rpc(rpc, parameters);
            else result = { data:null, error:{ message:'payroll_setting_unconfirmed' } };
          }
        }
      } catch (error) { result = { data: null, error, transport: true }; }
      if (activeFinancialWrite !== write) return false;
      activeFinancialWrite = null;
      if (button) button.textContent = oldText;
      const stale = !sessionIsCurrent(userId, generation) || organization?.id !== organizationId || revision !== requestRevision; writePending = false;
      if (stale) { const next = pendingOrganization; pendingOrganization = undefined; if (next !== undefined) await setOrganization(next); return false; }
      if (result?.error) {
        if (!withRequestId) {
          const message = rpc === RPC.enabled && (result.transport || result.status === 0)
            ? userError({ message:'payroll_setting_unconfirmed' })
            : result.transport ? 'Ответ сервера не получен. Не повторяйте операцию: сначала обновите журнал для сверки.' : userError(result.error);
          if (errorSelector) showError(errorSelector, message); else notify(message); await refresh(); return false;
        }
        const refused = !result.transport && financialRefused(result.error);
        if (withRequestId && refused && !recovered) saveFinancialIntent(null, userId, organizationId, parameters.p_request_id);
        const message = refused && !recovered ? userError(result.error)
          : 'Результат операции не подтверждён. Повтор с прежними данными проверит тот же запрос и не создаст новую операцию.';
        if (errorSelector) showError(errorSelector, message); else notify(message); await refresh(); return false;
      }
      if (withRequestId && !financialReplyMatches(rpc, parameters, result)) {
        const message = 'Результат операции не подтверждён. Повтор с прежними данными проверит тот же запрос и не создаст новую операцию.';
        if (errorSelector) showError(errorSelector, message); else notify(message); await refresh(); return false;
      }
      if (rpc === RPC.enabled && !settingReplyMatches(result, organizationId, parameters.p_enabled)) { showError(errorSelector, userError({ message:'payroll_setting_unconfirmed' })); await refresh(); return false; }
      if (responseScopeMismatch(result?.data, organizationId)) { notify('Ответ сервера относится к другой организации. Новая операция заблокирована.'); await refresh(); return false; }
      if (withRequestId) saveFinancialIntent(null, userId, organizationId, parameters.p_request_id); notify(success); const refreshed = await refresh();
      if (!sessionIsCurrent(userId, generation) || organization?.id !== organizationId || refreshed?.stale) return false;
      const next = pendingOrganization; pendingOrganization = undefined; if (next !== undefined) await setOrganization(next); return true;
    }
    function rublesToMinor(input, errorSelector) {
      const rubleValue = Number(input?.value);
      if (!Number.isSafeInteger(rubleValue) || rubleValue <= 0 || rubleValue > 1000000) { showError(errorSelector, 'Введите положительную сумму в целых рублях.'); return null; }
      return rubleValue * 100;
    }
    function parseTiers(text) {
      if (!String(text || '').trim()) return [];
      const seen = new Set();
      return String(text).split(/\r?\n/).filter(line => line.trim()).map(line => {
        const match = line.trim().match(/^(\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]0+)?\s*(?:=|—|-)\s*(\d+)(?:[.,](\d{1,2}))?$/);
        if (!match) throw new Error('invalid_tier');
        const threshold = Number(match[1].replace(/\s/g, ''));
        const rate = Number(match[2]) * 100 + Number((match[3] || '').padEnd(2, '0'));
        if (threshold > 1000000000 || rate > 10000 || seen.has(threshold)) throw new Error('invalid_tier');
        seen.add(threshold);
        return { threshold_rub: threshold, rate_bps: rate };
      }).sort((a, b) => a.threshold_rub - b.threshold_rub);
    }
    async function handleSubmit(event) {
      if (!event.target.closest('#payrollPanel')) return;
      if (event.target.id === 'payrollPlanForm') {
        event.preventDefault(); let tiers; try { tiers = parseTiers($('#payrollPlanTiers').value); } catch { showError('#payrollPlanError', 'Укажите на каждой строке уникальный порог в целых рублях и ставку от 0 до 100% с точностью до сотых. Например, 100000 — 45.'); return; }
        const saved = await mutate('upsert_minuta_payroll_plan', { p_organization: organization.id, p_plan: $('#payrollPlanId').value || null, p_performer: $('#payrollPlanPerformer').value, p_name: $('#payrollPlanName').value.trim(), p_effective_from: $('#payrollPlanFrom').value, p_effective_to: $('#payrollPlanTo').value || null, p_base_rate_bps: Math.round(Number($('#payrollPlanRate').value) * 100), p_tiers: tiers }, event.submitter, 'Правило начисления сохранено', '#payrollPlanError');
        if (saved) { event.target.reset(); $('#payrollPlanId').value = ''; disclosureBaselines.delete($('#payrollPlanCreator')); $('#payrollPlanCreator').open = false; } return;
      }
      if (event.target.id === 'payrollPeriodForm') {
        event.preventDefault(); const range = validRange(); if (!range) { showError('#payrollPeriodError', 'Проверьте даты периода.'); return; }
        await mutate('calculate_minuta_payroll_period', { p_organization: organization.id, p_period: null, p_location: $('#payrollPeriodLocation').value || null, p_starts_on: range.start, p_ends_on: range.end, p_name: $('#payrollPeriodName').value.trim() }, event.submitter, 'Расчёт подготовлен. Проверьте сумму и зафиксируйте начисление.', '#payrollPeriodError'); return;
      }
      if (event.target.id === 'payrollAdjustmentForm') {
        event.preventDefault();
        if (adjustmentIntents.has(adjustmentKey())) { syncAdjustmentLock(); return; }
        const amount = rublesToMinor($('#payrollAdjustmentAmount'), '#payrollAdjustmentError'); if (amount === null) return;
        await mutate(RPC.adjustment, { p_organization: organization.id, p_period: $('#payrollAdjustmentPeriod').value, p_performer: $('#payrollAdjustmentPerformer').value, p_kind: $('#payrollAdjustmentKind').value, p_amount_minor: amount, p_reason: $('#payrollAdjustmentReason').value.trim() }, event.submitter, 'Корректировка записана', '#payrollAdjustmentError', true); return;
      }
      if (event.target.id === 'payrollAdvanceForm') {
        event.preventDefault(); const amount = rublesToMinor($('#payrollAdvanceAmount'), '#payrollAdvanceError'), paidAt = new Date($('#payrollAdvancePaidAt').value); if (amount === null) return; if (Number.isNaN(paidAt.getTime())) { showError('#payrollAdvanceError', 'Укажите дату и время аванса.'); return; }
        await mutate(RPC.advance, { p_organization: organization.id, p_performer: $('#payrollAdvancePerformer').value, p_cash_or_bank_account: $('#payrollAdvanceAccount').value, p_amount_minor: amount, p_occurred_at: paidAt.toISOString() }, event.submitter, 'Аванс записан', '#payrollAdvanceError', true); return;
      }
      if (event.target.id === 'payrollPaymentForm') {
        event.preventDefault(); const amount = rublesToMinor($('#payrollPaymentAmount'), '#payrollPaymentError'); if (amount === null) return;
        const [accrualSource, performer] = String($('#payrollPaymentDebt').value || '').split('|');
        const debt = payload?.debts.find(item => String(item.accrual_source_id) === String(accrualSource) && String(item.performer_id) === String(performer));
        const period = debt && payload.periods.find(item => String(item.id) === String(debt.period_id));
        if (!period || !payload.payment_accounts.some(item => String(item.id) === String($('#payrollPaymentAccount').value))) { showError('#payrollPaymentError', 'Обновите зарплатный журнал и выберите долг и источник выплаты.'); return; }
        const review = `Записать учётную выплату?\n\nПолучатель: ${memberName(performer)}\nПериод: ${periodName(period.id)} · ${dateLabel(period.starts_on)} — ${dateLabel(period.ends_on)}\nСумма: ${moneyMinor(amount)}\nИсточник: ${accountName($('#payrollPaymentAccount').value)}\n\nПосле подтверждения выплата появится в неизменяемом журнале и уменьшит долг. Для отмены потребуется обратная операция.`;
        if (!confirmAction(review)) return;
        await mutate(RPC.payment, { p_organization: organization.id, p_accrual_source: accrualSource, p_performer: performer, p_cash_or_bank_account: $('#payrollPaymentAccount').value, p_amount_minor: amount }, event.submitter, 'Выплата записана, долг обновлён', '#payrollPaymentError', true); return;
      }
      if (event.target.id === 'payrollOffsetForm') {
        event.preventDefault(); const amount = rublesToMinor($('#payrollOffsetAmount'), '#payrollOffsetError'); if (amount === null) return;
        const [accrualSource, performer] = String($('#payrollOffsetDebt').value || '').split('|');
        const advance = payload?.advances.find(row => String(row.id) === $('#payrollOffsetAdvance').value);
        const debt = payload?.debts.find(row => String(row.accrual_source_id) === accrualSource && String(row.performer_id) === performer);
        if (!advance || advance.reversed || !debt || !performer || String(advance.performer_id) !== performer) {
          showError('#payrollOffsetError', 'Выберите аванс и долг одного сотрудника.');
          return;
        }
        await mutate(RPC.offset, { p_organization: organization.id, p_advance_source: $('#payrollOffsetAdvance').value, p_accrual_source: accrualSource, p_amount_minor: amount }, event.submitter, 'Аванс зачтён, долг обновлён', '#payrollOffsetError', true); return;
      }
      const reversal = event.target.closest('[data-payroll-reversal-form]');
      if (reversal) {
        event.preventDefault(); const error = reversal.querySelector('.form-error'), reason = reversal.querySelector('[name="reason"]')?.value.trim() || '';
        if (!reason) { if (error) { error.textContent = 'Укажите причину отмены.'; error.hidden = false; } return; }
        await mutate(RPC.reverse, { p_organization: organization.id, p_transaction: reversal.dataset.transaction, p_reason: reason }, event.submitter, 'Обратная операция добавлена в журнал', null, true);
      }
    }
    async function handleClick(event) {
      const retry = event.target.closest('[data-payroll-retry-financial]');
      if (retry) {
        const userId = getCurrentUser()?.id, organizationId = organization?.id, generation = getSessionGeneration(), intent = financialIntent(userId, organizationId);
        if (!intent || intent.invalid || retry.dataset.payrollRequestId !== intent.requestId || !payload?.can_manage || !['owner','admin'].includes(payload.current_role)) return;
        const review = `Проверить и завершить исходную операцию?\n\n${financialRecoveryDetails(intent)}\n\nЕсли запись уже сохранена, она будет подтверждена. Если запись не была сохранена, будет выполнена исходная операция с прежними данными.`;
        if (!confirmAction(review) || !sessionIsCurrent(userId, generation) || organization?.id !== organizationId
          || financialIntent(userId, organizationId)?.requestId !== intent.requestId) return;
        const success = { [RPC.payment]:'Выплата записана, долг обновлён', [RPC.advance]:'Аванс записан', [RPC.offset]:'Аванс зачтён, долг обновлён',
          [RPC.accrue]:'Начисление записано. Теперь доступны частичные выплаты.', [RPC.reverse]:'Обратная операция добавлена в журнал' };
        await mutate(intent.rpc, { ...intent.parameters }, retry, success[intent.rpc], null, true); return;
      }
      if (event.target.closest('#reloadPayroll')) { await load(); return; }
      const edit = event.target.closest('[data-edit-payroll-plan]');
      if (edit) {
        const plan = payload?.plans.find(item => String(item.id) === edit.dataset.editPayrollPlan); if (!plan) return;
        $('#payrollPlanId').value = plan.id; $('#payrollPlanPerformer').value = plan.performer_id; $('#payrollPlanName').value = plan.name || ''; $('#payrollPlanFrom').value = plan.effective_from || ''; $('#payrollPlanTo').value = plan.effective_to || ''; $('#payrollPlanRate').value = Number(plan.base_rate_bps || 0) / 100; $('#payrollPlanTiers').value = (plan.tiers || []).map(tier => `${tier.threshold_rub} — ${Number(tier.rate_bps || 0) / 100}`).join('\n'); disclosureBaselines.set($('#payrollPlanCreator'), disclosureState($('#payrollPlanCreator'))); $('#payrollPlanCreator').open = true; return;
      }
      const accrue = event.target.closest('[data-payroll-accrue]');
      if (accrue) {
        const period = payload?.periods.find(item => String(item.id) === String(accrue.dataset.payrollAccrue));
        if (!period || !periodRecipients(period.id)) { notify('Состав расчёта недоступен. Обновите зарплатный журнал.'); return; }
        const review = `Восстановить начисление?\n\nПолучатели: ${periodRecipients(period.id)}\nПериод: ${periodName(period.id)} · ${dateLabel(period.starts_on)} — ${dateLabel(period.ends_on)}\nСумма: ${moneyMinor(periodAmounts(period).accrued)}\n\nПосле подтверждения начисление появится в неизменяемом журнале и сформирует долг. Для отмены потребуется обратная операция.`;
        if (!confirmAction(review)) return;
        await mutate(RPC.accrue, { p_organization: organization.id, p_period: accrue.dataset.payrollAccrue, p_occurred_at: new Date().toISOString() }, accrue, 'Начисление записано. Теперь доступны частичные выплаты.', null, true);
      }
      const approve = event.target.closest('[data-payroll-approve-accrue]');
      if (approve) {
        if (!payload?.can_manage || payload.current_role !== 'owner' || !payload.enabled) return;
        const period = payload?.periods.find(item => String(item.id) === String(approve.dataset.payrollApproveAccrue));
        if (!period || !periodRecipients(period.id)) { notify('Состав расчёта недоступен. Обновите зарплатный журнал.'); return; }
        const review = `Утвердить расчёт и начислить зарплату?\n\nПолучатели: ${periodRecipients(period.id)}\nПериод: ${periodName(period.id)} · ${dateLabel(period.starts_on)} — ${dateLabel(period.ends_on)}\nСумма: ${moneyMinor(periodAmounts(period).accrued)}\n\nПосле подтверждения расчёт будет утверждён, начисление появится в неизменяемом журнале и сформирует долг. Для отмены потребуется обратная операция.`;
        if (!confirmAction(review)) return;
        await mutate('set_minuta_payroll_period_status', { p_organization: organization.id, p_period: approve.dataset.payrollApproveAccrue, p_status: 'approved' }, approve, 'Расчёт утверждён, начисление записано.');
      }
    }
    async function handleChange(event) {
      if (['payrollStartDate', 'payrollEndDate', 'payrollPeriodLocation'].includes(event.target.id)) {
        clearError('#payrollPeriodError');
        if (event.target.id !== 'payrollPeriodLocation') await load();
      }
      if (event.target.id === 'payrollEnabled') {
        if (!$('#payrollEnabledError')) {
          const error = document.createElement('small'); error.id = 'payrollEnabledError'; error.className = 'form-error'; error.hidden = true; error.setAttribute('role', 'status');
          $('#payrollEnabledField').querySelector('span').append(error);
        }
        const desired = event.target.checked, ok = await mutate(RPC.enabled, { p_organization: organization?.id, p_enabled: desired }, event.target, desired ? 'Учёт зарплаты включён' : 'Учёт зарплаты выключен', '#payrollEnabledError');
        if (!ok && payload) {
          event.target.checked = Boolean(payload.enabled);
          window.MinutaPayrollPresentation?.refresh?.();
        }
      }
    }
    function bind() { document.addEventListener('submit', handleSubmit); document.addEventListener('click', handleClick); document.addEventListener('change', handleChange); document.addEventListener('toggle', handleDisclosureToggle, true); }
    return { bind, load, reset, setOrganization, get availability() { return availability; }, get payload() { return payload; } };
  }
  window.MinutaPayroll = { createController };
})();
