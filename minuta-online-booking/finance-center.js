(function (global) {
  'use strict';

  const instances = new WeakMap();
  const MONEY_TYPES = new Set(['income', 'expense', 'refund', 'adjustment']);
  const PERIOD_FALLBACK = Object.freeze([{ value:'current_month', label:'Текущий месяц' }]);
  const MASTER_FALLBACK = Object.freeze([{ value:'', label:'Все мастера' }]);

  function integer(value) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : 0;
  }

  function nonnegative(value) { return Math.max(0, integer(value)); }

  function text(value, fallback = '') {
    const normalized = String(value == null ? '' : value).trim();
    return normalized || fallback;
  }

  function formatRubles(value) {
    const minor = integer(value);
    const sign = minor < 0 ? '\u2212' : '';
    const absolute = Math.abs(minor);
    const rubles = Math.floor(absolute / 100).toLocaleString('ru-RU');
    const kopecks = absolute % 100;
    return `${sign}${rubles}${kopecks ? `,${String(kopecks).padStart(2, '0')}` : ''}\u00a0\u20bd`;
  }

  function parseRubles(value) {
    const normalized = String(value || '').trim().replace(/\s+/g, '').replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return 0;
    const [whole, fraction = ''] = normalized.split('.');
    const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    return Number.isSafeInteger(minor) && minor > 0 ? minor : 0;
  }

  function requestUuid() {
    if (typeof global.crypto?.randomUUID === 'function') return global.crypto.randomUUID();
    if (typeof global.crypto?.getRandomValues !== 'function') throw new Error('secure_request_id_unavailable');
    const bytes = global.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const value = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
  }

  function todayInTimezone(timezone) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone:timezone, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function optionRows(rows, fallback) {
    const safe = Array.isArray(rows) ? rows.map(item => ({
      value:text(item?.value ?? item?.id),
      label:text(item?.label ?? item?.name)
    })).filter(item => item.label) : [];
    return safe.length ? safe : fallback.map(item => ({ ...item }));
  }

  function normalizeDashboard(raw = {}) {
    const summary = raw.summary || {};
    const knownMoney = value => (typeof value === 'number' || typeof value === 'string' && /^-?\d+$/.test(value)) && Number.isSafeInteger(Number(value));
    const receivedMinor = integer(summary.receivedMinor ?? raw.received_minor);
    const expenseMinor = integer(summary.expenseMinor ?? raw.expense_minor);
    const serviceMinor = nonnegative(summary.serviceMinor ?? raw.service_minor);
    const debtMinor = nonnegative(summary.debtMinor ?? raw.debt_minor);
    const totalVisits = nonnegative(summary.totalVisits ?? raw.total_visits);
    const paymentKnownVisits = Math.min(totalVisits, nonnegative(summary.paymentKnownVisits ?? raw.payment_known_visits));
    const unpostedVisits = Math.min(totalVisits, nonnegative(summary.unpostedVisits));
    const serviceValueUnknownVisits = Math.min(totalVisits, nonnegative(summary.serviceValueUnknownVisits));
    const movement = Array.isArray(raw.movement) ? raw.movement.map((item, index) => ({
      key:text(item?.key, String(index)),
      label:text(item?.label, '\u2014'),
      fullLabel:text(item?.fullLabel, text(item?.label, '\u2014')),
      receivedMinor:integer(item?.receivedMinor),
      expenseMinor:integer(item?.expenseMinor)
    })) : [];
    const categories = Array.isArray(raw.expenseCategories) ? raw.expenseCategories.map((item, index) => ({
      id:text(item?.id, String(index)),
      name:text(item?.name, 'Без категории'),
      amountMinor:integer(item?.amountMinor)
    })).filter(item => item.amountMinor !== 0) : [];
    const operations = Array.isArray(raw.operations) ? raw.operations.map(normalizeOperation).filter(Boolean) : [];
    const directory = Array.isArray(raw.expenseDirectory) ? raw.expenseDirectory.map(item => ({
      id:text(item?.id), name:text(item?.name)
    })).filter(item => item.id && item.name) : [];
    const paymentAccounts = Array.isArray(raw.paymentAccounts) ? raw.paymentAccounts.map(item => ({
      id:text(item?.id), name:text(item?.name)
    })).filter(item => item.id && item.name) : [];
    return {
      available:raw.available === true,
      receivedKnown:raw.receivedKnown !== false && knownMoney(summary.receivedMinor ?? raw.received_minor),
      expenseKnown:raw.expenseKnown !== false && knownMoney(summary.expenseMinor ?? raw.expense_minor),
      serviceKnown:raw.serviceKnown !== false && knownMoney(summary.serviceMinor ?? raw.service_minor),
      debtKnown:raw.debtKnown !== false && knownMoney(summary.debtMinor ?? raw.debt_minor),
      pendingPayments:raw.pendingPayments || { known:false, rows:[] },
      financeEnabled:raw.financeEnabled === true,
      resultReliable:raw.resultReliable === true,
      availabilityMessage:text(raw.availabilityMessage),
      branchFinanceUnavailable:raw.branchFinanceUnavailable === true,
      organizationId:text(raw.organizationId),
      locationId:text(raw.locationId), locationName:text(raw.locationName),
      contextToken:raw.contextToken || null,
      today:text(raw.today),
      periodLabel:text(raw.periodLabel, 'Выбранный период'),
      bounds:raw.bounds || null,
      dateBasis:text(raw.dateBasis, 'visits_and_operations'),
      cashProjectionUnavailable:Boolean(raw.cashProjectionUnavailable),
      rentCategoryId:text(raw.rentCategoryId),
      goods:raw.goods?.known ? { ...raw.goods, rows:Array.isArray(raw.goods.rows) ? raw.goods.rows : [] } : { known:false, rows:[] },
      comparison:raw.comparison || null,
      visits:raw.visits || null,
      timezone:text(raw.timezone, 'Europe/Samara'),
      summary:{ receivedMinor, expenseMinor, serviceMinor, debtMinor, totalVisits, paymentKnownVisits, unpostedVisits, serviceValueUnknownVisits, netMinor:receivedMinor - expenseMinor },
      movement,
      expenseCategories:categories,
      operations,
      expenseDirectory:directory,
      paymentAccounts,
      permissions:{ canAddExpense:Boolean(raw.permissions?.canAddExpense), canEditExpense:Boolean(raw.permissions?.canEditExpense) },
      filters:{
        periods:optionRows(raw.filters?.periods, PERIOD_FALLBACK),
        masters:optionRows(raw.filters?.masters, MASTER_FALLBACK),
        selectedPeriod:text(raw.filters?.selectedPeriod),
        selectedMaster:text(raw.filters?.selectedMaster)
      },
      completeness:{
        partial:Boolean(raw.completeness?.partial || (totalVisits > paymentKnownVisits)),
        message:text(raw.completeness?.message)
      },
      nextCursor:text(raw.nextCursor)
    };
  }

  function mergeVisitSnapshot(data, visits) {
    if (!data || !visits || visits.source !== 'own' || !data.organizationId
        || visits.organizationId !== data.organizationId || visits.masterId !== data.filters.selectedMaster
        || visits.bounds?.start !== data.bounds?.start || visits.bounds?.end !== data.bounds?.end
        || (data.contextToken && visits.contextToken !== data.contextToken)) return data;
    if (!visits.known) return { ...data, visits };
    const rows = visits.rows;
    if (!Array.isArray(rows) || rows.some(row => !Number.isSafeInteger(row.serviceMinor) || !Number.isSafeInteger(row.paymentMinor))) return data;
    const serviceMinor = rows.reduce((sum, row) => sum + row.serviceMinor, 0);
    if (!Number.isSafeInteger(serviceMinor)) return data;
    return { ...data, visits, serviceKnown:true, summary:{ ...data.summary, serviceMinor, totalVisits:rows.length,
      paymentKnownVisits:rows.filter(row => row.paymentKnown).length,
      // Old RPC counters qualify a different, manual-only visit source.
      unpostedVisits:0, serviceValueUnknownVisits:rows.filter(row => row.serviceKnown === false).length } };
  }

  function normalizeOperation(item) {
    if (!item || !MONEY_TYPES.has(item.type)) return null;
    const amountMinor = integer(item.amountMinor);
    if (!amountMinor) return null;
    return {
      id:text(item.id),
      occurredAt:text(item.occurredAt),
      datePrecision:item.datePrecision === 'day' ? 'day' : 'instant',
      type:item.type,
      label:text(item.label, 'Финансовая операция'),
      category:text(item.category),
      actorName:text(item.actorName),
      categoryId:text(item.categoryId), flow:text(item.flow, item.type === 'expense' ? 'expense' : 'received'),
      amountMinor,
      manualExpense:item.manualExpense?.id ? { id:text(item.manualExpense.id), categoryId:text(item.manualExpense.categoryId),
        paymentAccountId:text(item.manualExpense.paymentAccountId), occurredOn:text(item.manualExpense.occurredOn),
        note:text(item.manualExpense.note), amountMinor:integer(item.manualExpense.amountMinor),
        locationId:text(item.manualExpense.locationId), performerId:text(item.manualExpense.performerId), organizationId:text(item.manualExpense.organizationId) } : null
    };
  }

  function createElement(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content != null) element.textContent = content;
    return element;
  }

  function metricIcon(kind) {
    const paths = {
      profit:'<ellipse cx="15" cy="5.5" rx="7" ry="3.5"/><path d="M8 5.5V11m14-5.5v9c0 1.8-3.1 3.5-7 3.5m7-8c0 1.8-3.1 3.5-7 3.5"/><ellipse cx="8" cy="14" rx="6" ry="3"/><path d="M2 14v4c0 4 12 4 12 0v-4"/>',
      materials:'<path d="m12 2 9 5v10l-9 5-9-5V7Zm-9 5 9 5 9-5m-9 5v10M7.5 4.5l9 5"/>',
      payroll:'<circle cx="9" cy="8" r="4"/><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m1-17a4 4 0 0 1 0 8m1 3c3 .5 4 2 4 5"/>',
      other:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
      visit:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
      received:'<path d="M20 8V5a2 2 0 0 0-2-2H6a3 3 0 0 0 0 6h14v11H6a3 3 0 0 1-3-3V6"/><path d="M20 12h-5a2 2 0 0 0 0 4h5"/><path d="M16 14h.01"/>',
      expense:'<path d="M5 3l2 1 2-1 3 1 3-1 2 1 2-1v18l-2-1-2 1-3-1-3 1-2-1-2 1V3Z"/><path d="M9 8h6m-6 4h6m-6 4h4"/>',
      rent:'<path d="m3 10 9-8 9 8M5 8v13h5v-7h4v7h5V8"/>',
      goods:'<path d="M5 7h14l2 14H3L5 7Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'
    };
    return `<svg class="finance-center__metric-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[kind]}</svg>`;
  }

  function expenseIcon(id, name, rentId) {
    if (rentId && id === rentId) return 'rent';
    switch (name?.trim().toLowerCase()) {
      case 'аренда': return 'rent';
      case 'материалы': return 'materials';
      case 'зарплата': case 'выплата зарплаты': return 'payroll';
      case 'прочее': return 'other';
      default: return 'expense';
    }
  }

  function metricHeading(kind, label) {
    return `<span class="finance-center__metric-heading">${metricIcon(kind)}<span class="finance-center__metric-name">${label}</span><svg class="finance-center__chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></span>`;
  }

  function summaryShell(overview = false) {
    return `<section class="finance-center__summary${overview ? ' finance-center__overview' : ''}" aria-label="Главные финансовые показатели">
      <div class="finance-center__hero">
        <div class="finance-center__primary-totals">
          ${overview ? '<button hidden type="button" class="finance-center__visit-paid" data-finance-detail="visit-paid"><span class="finance-center__metric-name">Оплачено по визитам</span><strong data-visit-paid></strong><small data-visit-coverage></small></button>' : ""}
        <button class="finance-center__metric is-profit" type="button" data-finance-detail="profit">${metricHeading('profit','Осталось после расходов')}<strong data-finance-profit${overview ? '' : ' data-finance-net'}>—</strong><small class="finance-center__profit-note" data-finance-result-note>Получено минус расходы</small><small class="finance-center__comparison"><span data-finance-change="net"></span><span data-finance-comparison-period="net"></span></small></button>
        </div>
        <button class="finance-center__metric" type="button" data-finance-detail="received">${metricHeading('received','Получено')}<strong data-finance-received>—</strong><small data-finance-received-note>Учтённые оплаты</small><small class="finance-center__comparison"><span data-finance-change="received"></span><span data-finance-comparison-period="received"></span></small></button>
        <button class="finance-center__metric" type="button" data-finance-detail="expense">${metricHeading('expense','Расходы')}<strong data-finance-expense>—</strong>${overview ? '' : '<small>Оплаченные расходы</small>'}<small class="finance-center__comparison"><span data-finance-change="expense"></span><span data-finance-comparison-period="expense"></span></small></button>
      </div>
      <div class="finance-center__compact-metrics">
        <button type="button" data-finance-detail="rent">${metricHeading('rent','Аренда')}<strong data-finance-rent>—</strong><small data-finance-rent-note>В составе расходов</small></button>
        <button type="button" data-finance-detail="goods">${metricHeading('goods','Товары')}<strong data-finance-goods>—</strong><small data-finance-goods-note>Количество и сумма</small></button>
      </div>
      <div class="finance-center__summary-foot"><span data-finance-comparison-label></span><button class="finance-center__data-state" type="button" data-finance-detail="completeness"><span data-finance-data-state>Не рассчитано</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path class="finance-center__info" d="M12 10v6m0-9v1"/><path class="finance-center__check" d="m8 12 3 3 5-6"/></svg></button></div>
      <div class="finance-center__pending" data-finance-pending hidden><p data-finance-pending-note></p><button type="button" data-finance-detail="unposted">Проверить оплаты →</button></div>
      ${overview ? '<div class="finance-center__status finance-center__overview-status" data-finance-read-status role="status" hidden><span data-finance-read-message></span><button type="button" data-finance-retry>Повторить</button></div>' : ''}
      <p class="finance-center__date-basis" data-finance-date-basis></p>
    </section>`;
  }

  function changeLabel(current, previous) {
    if (!Number.isSafeInteger(current) || !Number.isSafeInteger(previous)) return '';
    const delta = current - previous;
    if (!Number.isSafeInteger(delta)) return '';
    const amount = `${delta > 0 ? '+' : ''}${formatRubles(delta)}`;
    return `${amount} к прошлому периоду`;
  }

  // The overview uses the same complete cash projection as its headline amount.
  // Missing days are zero only after that projection has been confirmed.
  function receiptSeries(data) {
    const unknown = { known:false, grain:'day', points:[] };
    if (!data?.available || data.receivedKnown === false || !data.financeEnabled || data.dateBasis !== 'operations' || data.cashProjectionUnavailable) return unknown;
    const dateTime = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? Date.parse(value + 'T00:00:00Z') : NaN;
    const start = dateTime(data.bounds?.start), end = dateTime(data.bounds?.end);
    const dayMs = 86400000, days = (end - start) / dayMs + 1;
    if (!Number.isInteger(days) || days < 1 || days > 36600) return unknown;
    const iso = time => new Date(time).toISOString().slice(0,10);
    if (iso(start) !== data.bounds.start || iso(end) !== data.bounds.end) return unknown;
    const grain = days <= 93 ? 'day' : days <= 366 ? 'week' : 'month';
    const points = [], groups = new Map();
    const keyFor = day => grain === 'month' ? day.slice(0,7)
      : String(Math.floor((dateTime(day) - start) / dayMs / (grain === 'week' ? 7 : 1)));
    for (let cursor = start; cursor <= end;) {
      const next = grain === 'month' ? Date.UTC(new Date(cursor).getUTCFullYear(), new Date(cursor).getUTCMonth()+1,1)
        : cursor + dayMs * (grain === 'week' ? 7 : 1);
      const point = { key:iso(cursor), start:iso(cursor), end:iso(Math.min(end,next-dayMs)), receivedMinor:0 };
      points.push(point); groups.set(keyFor(point.start), point); cursor = next;
    }
    let total = 0;
    for (const row of data.movement) {
      const time = dateTime(row.key), point = groups.get(keyFor(row.key));
      if (!Number.isFinite(time) || iso(time) !== row.key || time < start || time > end || !point || !Number.isSafeInteger(row.receivedMinor)) return unknown;
      point.receivedMinor += row.receivedMinor; total += row.receivedMinor;
      if (!Number.isSafeInteger(point.receivedMinor) || !Number.isSafeInteger(total)) return unknown;
    }
    if (total !== data.summary.receivedMinor) return unknown;
    const label = date => new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'UTC',
      ...(data.bounds.start.slice(0,4) !== data.bounds.end.slice(0,4) ? {year:'numeric'} : {})}).format(new Date(date + 'T12:00:00Z'));
    return {known:true,grain,points:points.map(point => ({...point,label:grain === 'month'
      ? new Intl.DateTimeFormat('ru-RU',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(point.start + 'T12:00:00Z'))
      : point.start === point.end ? label(point.start) : `${label(point.start)} — ${label(point.end)}`}))};
  }

  function overviewShell() {
    return `<div class="finance-dashboard" data-finance-dashboard>
      <section class="finance-dashboard__panel finance-dashboard__movement" data-finance-overview-chart aria-labelledby="financeOverviewMovementTitle">
        <div class="finance-dashboard__heading"><div><h3 id="financeOverviewMovementTitle">Поступления по дням</h3><p>После возвратов</p></div></div>
        <div data-finance-series></div>
      </section>
      <div class="finance-dashboard__lower">
        <section class="finance-dashboard__panel" aria-labelledby="financeOverviewExpenseTitle">
          <div class="finance-dashboard__heading"><h3 id="financeOverviewExpenseTitle">На что потрачено</h3><div class="finance-dashboard__expense-actions"><button type="button" data-finance-detail="expense">Подробнее <span aria-hidden="true">→</span></button></div></div>
          <div data-finance-overview-categories></div>
        </section>
        <section class="finance-dashboard__panel" aria-labelledby="financeOverviewOperationsTitle">
          <div class="finance-dashboard__heading"><h3 id="financeOverviewOperationsTitle">Последние операции</h3><button type="button" data-finance-detail="operations">Все <span aria-hidden="true">→</span></button></div>
          <div data-finance-overview-operations></div>
        </section>
      </div>
    </div>`;
  }

  function markedVisitAmount(data) {
    if (!data.visits?.known || !Array.isArray(data.visits.rows)) return null;
    const total = data.visits.rows.reduce((sum,row)=>sum+(row.paymentKnown ? row.paymentMinor : 0),0);
    return Number.isSafeInteger(total) && (data.visits.rows.length === 0 || data.visits.rows.some(row=>row.paymentKnown)) ? total : null;
  }

  function visitDifference(data, paid) {
    return paid !== null && data.available && data.receivedKnown && data.dateBasis === 'operations'
      && !data.cashProjectionUnavailable && paid !== data.summary.receivedMinor;
  }

  function rentAmount(data) {
    if (!data.available || !data.financeEnabled || !data.expenseKnown || !data.rentCategoryId) return null;
    const amounts = data.expenseCategories.filter(item=>item.id===data.rentCategoryId);
    if (!amounts.length && data.expenseCategories.reduce((sum,item)=>sum+item.amountMinor,0)!==data.summary.expenseMinor) return null;
    const total = amounts.reduce((sum,item)=>sum+item.amountMinor,0);
    return Number.isSafeInteger(total) ? total : null;
  }

  function dataReasons(data) {
    const reasons = [];
    if (!data?.available) return [data?.availabilityMessage || 'Финансовый источник пока недоступен. Попробуйте обновить данные.'];
    if (!data.financeEnabled) reasons.push('Финансовый журнал ещё не подключён. Подтверждённые расходы и операции недоступны. Его настройка находится в разделе «Продажи».');
    if (!data.receivedKnown) reasons.push('Поступления не подтверждены.');
    if (data.financeEnabled && !data.expenseKnown) reasons.push('Расходы не подтверждены.');
    if (data.cashProjectionUnavailable) reasons.push('Не удалось подтвердить движение денег по журналу за выбранные даты. Доступные суммы из отчёта по визитам сохранены. Попробуйте обновить данные.');
    if (data.dateBasis !== 'operations') reasons.push('Часть оплат учтена по датам визитов: отдельная дата денежной операции не подтверждена. Эти суммы нельзя сравнивать с движением денег по датам операций.');
    const paid = markedVisitAmount(data);
    if (visitDifference(data, paid)) {
      reasons.push(`По датам визитов отмечено ${formatRubles(paid)}. По датам операций в журнале после возвратов получено ${formatRubles(data.summary.receivedMinor)}. Суммы могут различаться из-за дат оплаты, продаж товаров, возвратов или непроведённых оплат. Складывать их нельзя.`);
    }
    if (!data.visits?.known) reasons.push('Визиты за этот период ещё не подтверждены. Известные финансовые операции сохранены; обновите данные, чтобы проверить визиты.');
    const total = data.visits && !data.visits.known ? 0 : data.summary.totalVisits, known = data.summary.paymentKnownVisits;
    if (total > known) reasons.push(`Оплата не указана у ${total - known} из ${total} визитов. Проверьте результаты визитов; неизвестная оплата не считается долгом.`);
    if (data.summary.unpostedVisits) reasons.push(`Оплата отмечена, но не проведена в журнале у ${data.summary.unpostedVisits} визитов. Отметка оплаты и финансовая проводка не являются двумя поступлениями. Список таких визитов источник не передал.`);
    if (data.summary.serviceValueUnknownVisits) reasons.push(`Визиты без стоимости: ${data.summary.serviceValueUnknownVisits}.${data.visits?.known ? ' Известные цены сохранены; откройте визиты без стоимости.' : ' Список этих визитов источник не передал.'}`);
    if (data.financeEnabled && data.dateBasis !== 'operations' && !data.resultReliable && total === known && !data.summary.unpostedVisits && !data.summary.serviceValueUnknownVisits)
      reasons.push('Полный денежный результат не подтверждён. Источник не передал отдельную причину или список проблемных данных.');
    if (Number(total > known) + Number(Boolean(data.summary.unpostedVisits)) + Number(Boolean(data.summary.serviceValueUnknownVisits)) > 1) reasons.push('Причины могут относиться к одному визиту; их количества нельзя складывать.');
    if (data.visits?.known && data.visits.rows.some(row => row.paymentKnown && row.paymentMinor))
      reasons.push('Отметки оплаты визитов относятся к дате визита. Они не заменяют финансовые операции и могут отличаться от «Получено» за те же даты.');
    if (!data.rentCategoryId && data.financeEnabled) reasons.push('Источник не подтвердил категорию «Аренда».');
    else if (data.expenseKnown && data.financeEnabled && rentAmount(data) === null) reasons.push('В разбивке по категориям учтены не все расходы. Сумма аренды пока неизвестна.');
    if (!data.pendingPayments?.known) reasons.push(data.pendingPayments?.message || 'Сверка отметок оплаты пока недоступна. Обновите данные.');
    else if (data.pendingPayments.totalCount) reasons.push('Часть оплат ещё не проведена. Нажмите «Проверить оплаты» в сводке.');
    if (!data.resultReliable && data.dateBasis === 'operations' && !data.summary.unpostedVisits && total === known && !data.summary.serviceValueUnknownVisits)
      reasons.push('Источник не подтвердил полноту сверки. Проверьте оплаты и расходы за этот период.');
    if (!data.goods.known) reasons.push('Источник продаж товаров не подтвердил количество и сумму за эти даты. Товары и абонементы учитываются отдельно.');
    reasons.push('Осталось после расходов — поступления после возвратов минус учтённые расходы. Чистая прибыль требует учёта себестоимости, налогов и всех затрат.');
    return reasons;
  }

  function renderSummary(target, data) {
    const set = (selector, value) => { const node = target.querySelector(selector); if (node) node.textContent = value; };
    const isOverview = target.id === 'reportFinanceOverview';
    const available = data?.available;
    const unavailableLabel = data?.branchFinanceUnavailable ? 'Доступно для всех филиалов' : 'Источник недоступен';
    const receivedKnown = available && data.receivedKnown;
    const expenseKnown = available && data.financeEnabled && data.expenseKnown;
    const resultKnown = receivedKnown && expenseKnown && Number.isSafeInteger(data.summary.netMinor) && data.dateBasis === 'operations' && !data.cashProjectionUnavailable;
    const receiptName = target.querySelector('[data-finance-detail="received"] .finance-center__metric-name');
    const receiptTitle = available && data.dateBasis !== 'operations' ? 'Оплаты по отчёту' : 'Получено';
    if (receiptName) receiptName.textContent = receiptTitle;
    set('[data-finance-received]', receivedKnown ? formatRubles(data.summary.receivedMinor) : '—');
    set('[data-finance-expense]', expenseKnown ? formatRubles(data.summary.expenseMinor) : '—');
    set('[data-finance-profit]', resultKnown ? formatRubles(data.summary.netMinor) : '—');
    set('[data-finance-result-note]', resultKnown ? '' : !receivedKnown ? 'Поступления не подтверждены' : !expenseKnown ? 'Расходы не подтверждены' : 'Движение денег не подтверждено');
    const rent = rentAmount(data);
    set('[data-finance-rent]', rent === null ? '—' : formatRubles(rent));
    set('[data-finance-rent-note]', rent === null ? 'Нет данных' : isOverview ? '' : 'В составе расходов');
    set('[data-finance-goods]', data?.goods.known ? `${Number(data.goods.quantity).toLocaleString('ru-RU')} шт.` : '—');
    const goodsNote = target.querySelector('[data-finance-goods-note]');
    if (goodsNote) {
      goodsNote.classList.toggle('is-amount', isOverview && data.goods.known);
      goodsNote.textContent = data.goods.known ? formatRubles(data.goods.amountMinor) + (isOverview ? '' : ' до возвратов')
        : data.locationId ? 'Для всех филиалов' : unavailableLabel;
    }
    const marks = markedVisitAmount(data);
    const differs = visitDifference(data, marks);
    const paidButton = target.querySelector('[data-finance-detail="visit-paid"]');
    if (paidButton) {
      paidButton.hidden = !data.visits?.known;
      set('[data-visit-paid]', marks === null ? '—' : formatRubles(marks));
      const unknown = data.summary.totalVisits - data.summary.paymentKnownVisits;
      set('[data-visit-coverage]', unknown ? 'Без отметки оплаты · ' + unknown : '');
    }
    const showMarks = !isOverview && marks && (!receivedKnown || data.summary.receivedMinor === 0);
    set('[data-finance-received-note]', !available ? unavailableLabel : showMarks ? 'В визитах отмечено ' + formatRubles(marks)
      : !receivedKnown ? 'Поступления не подтверждены' : data.dateBasis === 'operations' ? (isOverview ? '' : 'После возвратов')
      : data.financeEnabled ? 'Операции и отметки в визитах' : 'Отметки оплаты · по визитам');
    set('[data-finance-date-basis]', !available ? data?.availabilityMessage || 'Движение денег за эти даты не подтверждено. Обновите данные.' : data.dateBasis === 'operations'
      ? (data.locationId ? 'Показаны только операции этого филиала. Общие расходы видны при выборе «Все филиалы».' : 'Деньги — по дате операции. Визиты — по дате визита.')
      : 'Часть оплат — по датам визитов. Движение денег пока не подтверждено.');
    const pendingCount = data.pendingPayments?.known ? data.pendingPayments.totalCount : data.summary.unpostedVisits;
    const complete = marks !== null && !differs && resultKnown && data.pendingPayments?.known && !pendingCount && data.resultReliable
      && data.goods.known && rent !== null && data.visits?.known !== false && !data.summary.serviceValueUnknownVisits
      && data.summary.totalVisits === data.summary.paymentKnownVisits;
    set('[data-finance-data-state]', complete ? 'Данные полные' : differs ? 'Суммы различаются' : available && (receivedKnown || expenseKnown || data.goods.known) ? 'Учтена часть данных' : 'Не рассчитано');
    target.querySelector('.finance-center__data-state')?.classList.toggle('is-complete', complete);
    const pending = target.querySelector('[data-finance-pending]');
    if (pending) {
      pending.hidden = !available || !pendingCount;
      const sum = data.pendingPayments?.known ? ` на ${formatRubles(data.pendingPayments.totalMinor)}` : '';
      set('[data-finance-pending-note]', `Непроведённые отметки оплаты: ${pendingCount}${sum}.`);
    }
    const prior = data.comparison;
    const comparable = data.dateBasis === 'operations' && !data.cashProjectionUnavailable && prior?.bounds;
    const baseline = comparable ? comparisonPeriod(prior.bounds) : '';
    let hasDelta = false;
    for (const [kind, known] of [['received',receivedKnown], ['expense',expenseKnown], ['net',resultKnown]]) {
      const previous = kind === 'net' && Number.isSafeInteger(prior?.receivedMinor) && Number.isSafeInteger(prior?.expenseMinor)
        ? prior.receivedMinor - prior.expenseMinor : kind === 'net' ? null : prior?.[kind + 'Minor'];
      const amount = data.summary[kind + 'Minor'];
      const delta = known && comparable && previous !== amount ? changeLabel(amount, previous).replace(' к прошлому периоду', '') : '';
      const node = target.querySelector('[data-finance-change="' + kind + '"]');
      if (node) {
        node.textContent = delta;
        node.title = delta ? 'Сравнение с ' + baseline : '';
        node.classList.toggle('is-positive', Boolean(delta && kind !== 'expense' && amount > previous));
      }
      set('[data-finance-comparison-period="' + kind + '"]', known && comparable && Number.isSafeInteger(previous) ? 'к ' + baseline : '');
      hasDelta ||= Boolean(delta);
    }
    set('[data-finance-comparison-label]', hasDelta ? 'К периоду ' + baseline : '');
    set('.finance-center__breakdown summary', resultKnown ? 'Осталось после расходов · ' + formatRubles(data.summary.netMinor) : 'Сводка за период');
    target.querySelectorAll('.finance-center__summary [data-finance-detail]').forEach(button => {
      const label = [...button.querySelectorAll('.finance-center__metric-name, strong, small:not(.finance-center__comparison), [data-finance-change], [data-finance-comparison-period], [data-finance-data-state]')]
        .map(node => node.textContent.trim()).filter(Boolean).join(' ');
      const detail = button.dataset.financeDetail;
      const note = isOverview && detail === 'goods' && data.goods.known ? ' до возвратов'
        : isOverview && detail === 'rent' && rent !== null ? ' в составе расходов'
        : isOverview && detail === 'received' && receivedKnown && data.dateBasis === 'operations' ? ' после возвратов' : '';
      button.setAttribute('aria-label', `${label}${note}. Открыть детализацию`);
    });
  }

  function comparisonPeriod(bounds) {
    const format = date => new Intl.DateTimeFormat('ru-RU', {day:'numeric',month:'short',timeZone:'UTC',
      ...(bounds.start.slice(0,4) !== bounds.end.slice(0,4) ? {year:'numeric'} : {})}).format(new Date(date + 'T12:00:00Z'));
    if (bounds.start === bounds.end) return format(bounds.start);
    if (bounds.start.slice(0,7) === bounds.end.slice(0,7)) return `${Number(bounds.start.slice(8))}–${format(bounds.end)}`;
    return `${format(bounds.start)} — ${format(bounds.end)}`;
  }

  function shell() {
    return `
      <section class="finance-center" aria-labelledby="financeCenterTitle">
        <header class="finance-center__head">
          <div><h2 id="financeCenterTitle">Движение денег</h2></div>
          <button class="finance-center__primary" type="button" data-finance-add>Добавить расход</button>
        </header>
        <div class="finance-center__filters" aria-label="Фильтры финансов">
          <label><span>Период</span><select data-finance-period></select></label>
          <label><span>Мастер</span><select data-finance-master></select></label>
        </div>
        <p class="finance-center__scope" data-finance-scope hidden></p>
        <div class="finance-center__status" data-finance-status role="status" aria-live="polite"></div>
        <div class="finance-center__unavailable" data-finance-unavailable hidden><div aria-hidden="true">!</div><section><h3>Финансовый итог пока недоступен</h3><p data-finance-unavailable-message></p></section></div>
        <div data-finance-content hidden>
          ${summaryShell()}
          <aside class="finance-center__completeness" data-finance-completeness hidden aria-live="polite"></aside>
          <dl class="finance-center__trust-metrics">
            <div><dt>Оказано услуг</dt><dd><button class="finance-center__visit-value" type="button" data-finance-detail="visits"><span data-finance-services></span><span aria-hidden="true">›</span></button></dd><small data-finance-services-note>стоимость состоявшихся визитов</small></div>
            <div><dt>Долг</dt><dd data-finance-debt></dd><small>подтверждённая неоплата</small></div>
          </dl>
          <div class="finance-center__visuals">
            <section class="finance-center__panel finance-center__movement" aria-labelledby="financeMovementTitle">
              <div class="finance-center__section-head"><div><h3 id="financeMovementTitle">По дням</h3><p data-finance-period-label></p></div><div class="finance-center__legend" aria-label="Обозначения"><span class="is-income">Получено</span><span class="is-expense">\u2212 Расходы</span></div></div>
              <div class="finance-center__chart" data-finance-chart role="group" aria-describedby="financeChartHelp"></div>
              <p id="financeChartHelp" class="finance-center__chart-help">Выберите столбец или используйте стрелки, чтобы увидеть точные суммы.</p>
              <p class="finance-center__chart-detail" data-finance-chart-detail aria-live="polite"></p>
            </section>
            <section class="finance-center__panel finance-center__structure" aria-labelledby="financeStructureTitle">
              <div class="finance-center__section-head"><div><h3 id="financeStructureTitle">Структура расходов</h3><p>Только подтверждённые расходы</p></div></div>
              <div data-finance-ring></div>
            </section>
          </div>
          <section class="finance-center__panel finance-center__operations" aria-labelledby="financeOperationsTitle">
            <div class="finance-center__section-head"><div><h3 id="financeOperationsTitle">Операции</h3><p>Последние подтверждённые записи</p></div></div>
            <div data-finance-operations></div>
            <button class="finance-center__more" type="button" data-finance-more hidden>Показать ещё</button>
          </section>
        </div>
        <div class="finance-center__empty" data-finance-empty hidden>
          <div aria-hidden="true">\u20bd</div><h3>Пока нет подтверждённых операций</h3>
          <p>Полученная оплата появится после отметки результата визита или продажи. Расход можно добавить вручную.</p>
          <button class="finance-center__primary" type="button" data-finance-empty-action>Добавить расход</button>
        </div>
        <dialog class="finance-center__dialog finance-center__detail-dialog" data-finance-detail-dialog aria-labelledby="financeDetailTitle">
          <div class="finance-center__dialog-card"><div class="finance-center__dialog-head"><h3 id="financeDetailTitle"></h3><button type="button" data-finance-detail-close aria-label="Закрыть детализацию">×</button></div>
            <p class="finance-center__detail-scope" data-finance-detail-scope></p><div data-finance-detail-body></div>
          </div>
        </dialog>
        <dialog class="finance-center__dialog" data-finance-dialog aria-labelledby="financeExpenseTitle">
          <form method="dialog" class="finance-center__dialog-card" data-finance-form>
            <div class="finance-center__dialog-head"><div><p data-finance-expense-caption>Новая операция</p><h3 id="financeExpenseTitle">Добавить расход</h3></div><button type="button" data-finance-close aria-label="Закрыть">\u00d7</button></div>
            <p class="finance-center__form-note" data-expense-scope></p>
            <div class="finance-center__form-row">
              <label><span>Категория</span><select name="categoryId" required data-finance-category></select></label>
              <label><span>Списать с</span><select name="paymentAccountId" required data-finance-account></select></label>
            </div>
            <div class="finance-center__form-row">
              <label><span>Сумма</span><span class="finance-center__money-input"><input name="amount" inputmode="decimal" autocomplete="off" placeholder="0" required><b>\u20bd</b></span></label>
              <label><span>Дата</span><input name="occurredOn" type="date" required></label>
            </div>
            <label><span>Комментарий</span><input name="note" maxlength="160" autocomplete="off" placeholder="Например, расходные материалы"></label>
            <p class="finance-center__form-note" data-finance-correction-note hidden>Исправление выполняется корректировкой. Прежняя запись остаётся в истории. В итог входит только новая сумма.</p>
            <p class="finance-center__form-error" data-finance-form-error role="alert" hidden></p>
            <div class="finance-center__dialog-actions"><button type="button" data-finance-cancel>Отмена</button><button class="finance-center__primary" type="submit" data-finance-submit>Добавить расход</button></div>
          </form>
        </dialog>
      </section>`;
  }

  function init(options = {}) {
    const root = options.root;
    if (!(root instanceof Element)) throw new TypeError('finance_root_required');
    if (!options.adapter || typeof options.adapter.readDashboard !== 'function') throw new TypeError('finance_adapter_required');
    instances.get(root)?.destroy();
    root.innerHTML = shell();

    const adapter = options.adapter;
    const onNotice = typeof options.onNotice === 'function' ? options.onNotice : function () {};
    const state = {
      destroyed:false, data:null, operations:[], nextCursor:'', requestId:'', loadVersion:0, readError:'',
      editExpense:null, expenseSaving:false, expenseAttempt:null, expensePreparation:null, expenseReturn:null, expenseScopeKey:'',
      period:text(options.initialScope?.period || options.initialPeriod, 'current_month'), master:text(options.initialScope?.masterId || options.initialMaster), abort:null,
      sharedScope:options.initialScope || null,
      scopeKey:options.initialScope ? JSON.stringify(options.initialScope) : '', detail:'', detailTrigger:null, detailTriggerScope:'', detailScopeKey:'', visibleOperations:30, overviewSelection:null
    };
    let detailDialog = null, expenseDialog = null;
    const find = selector => root.querySelector(selector) || (detailDialog?.matches(selector) ? detailDialog : detailDialog?.querySelector(selector))
      || (expenseDialog?.matches(selector) ? expenseDialog : expenseDialog?.querySelector(selector));
    const elements = {
      status:find('[data-finance-status]'), content:find('[data-finance-content]'), empty:find('[data-finance-empty]'),
      period:find('[data-finance-period]'), master:find('[data-finance-master]'), add:find('[data-finance-add]'), emptyAction:find('[data-finance-empty-action]'),
      dialog:find('[data-finance-dialog]'), form:find('[data-finance-form]'), category:find('[data-finance-category]'), account:find('[data-finance-account]'), formError:find('[data-finance-form-error]'), submit:find('[data-finance-submit]'),
      chart:find('[data-finance-chart]'), chartDetail:find('[data-finance-chart-detail]'), ring:find('[data-finance-ring]'), operations:find('[data-finance-operations]'), more:find('[data-finance-more]')
    };
    detailDialog = find('[data-finance-detail-dialog]');
    expenseDialog = elements.dialog;
    // Keep the modal outside the tab-specific ancestor so Overview can open it.
    (root.closest('#analyticsView') || root).append(detailDialog);
    (root.closest('#analyticsView') || root).append(expenseDialog);
    const listeners = [];
    function listen(target, type, handler) { target?.addEventListener(type, handler); listeners.push(() => target?.removeEventListener(type, handler)); }
    let overview = null;
    function enableSharedScope() {
      if (overview || !root.closest('#analyticsView')) return;
      // Keep direct access to every amount on Money without repeating the overview.
      const summary = root.querySelector('.finance-center__summary');
      if (summary && !summary.querySelector('details')) {
        const fold = createElement('details','finance-center__breakdown');
        fold.append(createElement('summary','','Сводка за период'));
        const hero = summary.querySelector('.finance-center__hero');
        hero.before(fold);
        fold.append(hero, summary.querySelector('.finance-center__compact-metrics'));
      }
      overview = document.createElement('section');
      overview.id = 'reportFinanceOverview';
      overview.className = 'finance-center finance-center--overview';
      overview.dataset.reportSection = 'overview';
      overview.setAttribute('aria-label', 'Финансы за выбранный период');
      overview.innerHTML = summaryShell(true) + overviewShell();
      const loading = createElement('div', 'finance-placeholder');
      loading.setAttribute('role', 'status');
      loading.setAttribute('aria-label', 'Загружаем финансовые данные');
      loading.innerHTML = '<i></i><i></i><i></i><i></i><i></i>';
      overview.append(loading);
      root.before(overview);
      root.closest('#analyticsView').classList.add('report-financial-first');
      listen(overview, 'click', event => {
        if (event.target.closest('[data-finance-overview-add]')) { void openExpense(); return; }
        const button = event.target.closest('[data-finance-detail]');
        if (button) openDetail(button.dataset.financeDetail, button);
      });
      listen(overview.querySelector('[data-finance-retry]'), 'click', () => void load());
    }
    if (options.initialScope) enableSharedScope();
    if (options.initialScope) root.querySelector('.finance-center__filters').hidden = true;

    function dashboardNotice(target, message, incomplete = false) {
      target.append(createElement('p','finance-dashboard__empty',message));
      if (incomplete) {
        const button = createElement('button','finance-dashboard__notice-action','Проверить данные'); button.type='button';
        button.dataset.financeDetail='completeness'; target.append(button);
      }
    }

    function renderOverview(data) {
      if (!overview) return;
      const add = overview.querySelector('[data-finance-overview-add]');
      if (data.permissions.canAddExpense && !add) {
        const button = createElement('button', '', '+ Расход'); button.type = 'button'; button.dataset.financeOverviewAdd = '';
        button.setAttribute('aria-label','Добавить расход');
        overview.querySelector('.finance-dashboard__expense-actions').prepend(button);
      } else if (!data.permissions.canAddExpense) add?.remove();
      const chart = overview.querySelector('[data-finance-series]');
      const categories = overview.querySelector('[data-finance-overview-categories]');
      const operations = overview.querySelector('[data-finance-overview-operations]');
      const basis = overview.querySelector('[data-finance-date-basis]');
      // Only move the routine explanation below the chart. Scope and source warnings stay by the totals.
      const routine = data.available && data.dateBasis === 'operations' && !data.locationId && !data.cashProjectionUnavailable;
      overview.querySelector(routine ? '.finance-dashboard__movement' : '.finance-center__summary').append(basis);
      chart.replaceChildren(); categories.replaceChildren(); operations.replaceChildren();
      const series = receiptSeries(data);
      overview.querySelector('#financeOverviewMovementTitle').textContent = `Поступления по ${series.grain === 'month' ? 'месяцам' : series.grain === 'week' ? 'неделям' : 'дням'}`;
      if (data.branchFinanceUnavailable) dashboardNotice(chart,'График поступлений доступен для всех филиалов.');
      else if (!series.known) dashboardNotice(chart,'Движение денег по датам операций пока не подтверждено.',true);
      else {
        renderReceiptChart(chart,series,data);
        if (!series.points.some(point=>point.receivedMinor)) chart.append(createElement('p','finance-dashboard__chart-help',data.operations.some(row=>row.flow==='received') ? 'Оплаты и возвраты взаимно компенсировались.' : 'Поступлений за этот период нет.'));
      }
      const ledgerKnown = data.available && data.financeEnabled && data.dateBasis === 'operations' && !data.cashProjectionUnavailable;
      if (!ledgerKnown) {
        dashboardNotice(categories,'Категории оплаченных расходов пока не подтверждены.');
        dashboardNotice(operations,'Подтверждённые операции пока недоступны.');
        return;
      }
      const rows = [...data.expenseCategories].sort((a,b)=>b.amountMinor-a.amountMinor || a.name.localeCompare(b.name));
      if (!rows.length) dashboardNotice(categories,data.expenseKnown && data.summary.expenseMinor ? 'Разбивка расходов по категориям недоступна.' : data.expenseKnown ? 'Оплаченных расходов за этот период нет.' : 'Расходы не подтверждены.');
      const maxCost = Math.max(1,...rows.map(row=>Math.abs(row.amountMinor)));
      for (const row of rows.slice(0,4)) {
        const button = createElement('button','finance-dashboard__row'); button.type='button'; button.dataset.financeDetail=`category:${row.id}`;
        const icon = createElement('span','finance-dashboard__icon'); icon.innerHTML=metricIcon(expenseIcon(row.id,row.name,data.rentCategoryId));
        const label = createElement('span','finance-dashboard__row-copy',row.name);
        label.append(costTrack(row.amountMinor,maxCost));
        button.append(icon,label,createElement('strong','',formatRubles(row.amountMinor)),createElement('span','finance-dashboard__arrow','›'));
        categories.append(button);
      }
      if (rows.length > 4) categories.append(createElement('p','finance-dashboard__list-note',`Показаны 4 из ${rows.length} категорий. Остальные — в детализации.`));
      const recent = [...data.operations].sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt) || b.id.localeCompare(a.id)).slice(0,4);
      if (!recent.length) dashboardNotice(operations,data.receivedKnown && data.expenseKnown ? 'Операций за этот период нет.' : 'Журнал подтверждён частично.');
      for (const row of recent) {
        const button = createElement('button','finance-dashboard__row'); button.type='button'; button.dataset.financeDetail=`operation:${row.id}`;
        const icon = createElement('span','finance-dashboard__icon');
        icon.innerHTML=metricIcon(row.flow === 'expense' ? expenseIcon(row.categoryId,row.category,data.rentCategoryId)
          : row.label === 'Оплата визита' ? 'visit' : row.label === 'Продажа' ? 'goods' : 'received');
        const copy = createElement('span','finance-dashboard__row-copy');
        const name = row.label === 'Оплата расхода' && row.category ? row.category : row.label;
        copy.append(createElement('span','',name),createElement('small','',operationDate(row.occurredAt,data.timezone,row.datePrecision)));
        const amount = createElement('strong',row.amountMinor > 0 && row.flow === 'received' ? 'is-received' : '',`${row.amountMinor > 0 ? '+' : ''}${formatRubles(row.amountMinor)}`);
        button.append(icon,copy,amount,createElement('span','finance-dashboard__arrow','›')); operations.append(button);
      }
    }

    function renderReceiptChart(target,series,data) {
      const points = series.points, values = points.map(point=>point.receivedMinor);
      const low = Math.min(0,...values), high = Math.max(0,...values), flatZero = low === 0 && high === 0, ideal = flatZero ? 1 : (high-low)/2;
      const power = 10 ** Math.floor(Math.log10(ideal));
      const step = Math.max(1,[1,2,5,10].find(value=>value*power>=ideal)*power);
      const bottom = flatZero ? -step : Math.floor(low/step)*step, top = flatZero ? step : Math.ceil(high/step)*step, span = top-bottom;
      const plot = createElement('div','finance-dashboard__plot'), axis = createElement('div','finance-dashboard__axis');
      const surface = createElement('div','finance-dashboard__surface'); surface.tabIndex=0; surface.setAttribute('role','slider');
      surface.setAttribute('aria-label','Дата на графике поступлений'); surface.setAttribute('aria-valuemin','0'); surface.setAttribute('aria-valuemax',String(points.length-1));
      const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 1000 200'); svg.setAttribute('preserveAspectRatio','none'); svg.setAttribute('aria-hidden','true');
      const polyline = document.createElementNS(svg.namespaceURI,'polyline');
      polyline.setAttribute('points',points.map((point,index)=>`${points.length===1 ? 500 : index/(points.length-1)*1000},${(top-point.receivedMinor)/span*200}`).join(' '));
      svg.append(polyline); surface.append(svg);
      for (let value=bottom; value<=top; value+=step) {
        if (flatZero && value !== 0) continue;
        const position=(top-value)/span*100;
        const amount = Math.abs(value) < 1000000 ? formatRubles(value) : `${new Intl.NumberFormat('ru-RU',{notation:'compact',maximumFractionDigits:1}).format(value/100)} ₽`;
        const label=createElement('span','',amount); label.style.top=position+'%'; axis.append(label);
        const grid=createElement('i',value===0 ? 'is-zero' : ''); grid.style.top=position+'%'; surface.append(grid);
      }
      const dot=createElement('span','finance-dashboard__dot');
      dot.setAttribute('aria-hidden','true'); surface.append(dot);
      const dates=createElement('div','finance-dashboard__dates');
      const indices=[...new Set([0,Math.round((points.length-1)/4),Math.round((points.length-1)/2),Math.round((points.length-1)*3/4),points.length-1])];
      for(const index of indices) dates.append(createElement('span','',series.grain==='week' ? points[index].label.split(' — ')[0] : points[index].label));
      plot.append(axis,surface,dates); target.append(plot);
      const controls=createElement('div','finance-dashboard__chart-controls');
      const previous=createElement('button','','‹'), selected=createElement('button','finance-dashboard__selected'), next=createElement('button','','›');
      for(const button of [previous,selected,next])button.type='button';
      previous.setAttribute('aria-label','Предыдущая дата на графике'); next.setAttribute('aria-label','Следующая дата на графике');
      selected.setAttribute('aria-live','polite');
      selected.setAttribute('aria-atomic','true');
      controls.append(previous,selected,next); target.prepend(controls);
      surface.setAttribute('aria-description','Выберите дату на графике. Стрелки ← и → меняют дату.');
      if(low<0)target.append(createElement('p','finance-dashboard__chart-help','Ниже нуля — возвраты превысили поступления.'));
      const scopeKey=JSON.stringify([data.organizationId,data.contextToken,data.bounds,data.filters.selectedMaster]);
      let index=state.overviewSelection?.scopeKey===scopeKey ? Math.min(state.overviewSelection.index,points.length-1) : Math.max(0,points.findLastIndex(point=>point.receivedMinor));
      function select(value) {
        index=Math.max(0,Math.min(points.length-1,value)); const point=points[index]; state.overviewSelection={scopeKey,index};
        const x=points.length===1 ? 50 : index/(points.length-1)*100, y=(top-point.receivedMinor)/span*100;
        surface.style.setProperty('--selected-day',x+'%'); dot.style.left=x+'%'; dot.style.top=y+'%';
        surface.setAttribute('aria-valuenow',String(index)); surface.setAttribute('aria-valuetext',`${point.label}: ${formatRubles(point.receivedMinor)}`);
        selected.replaceChildren(createElement('span','',point.label + ' · '),createElement('strong','',formatRubles(point.receivedMinor)));
        selected.setAttribute('aria-label',`Открыть операции за ${point.label}, ${formatRubles(point.receivedMinor)}`);
        selected.dataset.financeDetail=`received-range:${point.start}:${point.end}`;
        previous.disabled=index===0; next.disabled=index===points.length-1;
      }
      const pointerIndex=event=>Math.round(Math.max(0,Math.min(1,(event.clientX-surface.getBoundingClientRect().left)/surface.getBoundingClientRect().width))*(points.length-1));
      surface.addEventListener('pointermove',event=>{
        if(event.pointerType!=='mouse')return;
        const nextIndex=pointerIndex(event);
        if(nextIndex!==index)select(nextIndex);
      });
      surface.addEventListener('click',event=>select(pointerIndex(event)));
      surface.addEventListener('keydown',event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault(); select(event.key==='Home' ? 0 : event.key==='End' ? points.length-1 : index+(event.key==='ArrowLeft' ? -1 : 1));
      });
      previous.addEventListener('click',()=>select(index-1)); next.addEventListener('click',()=>select(index+1)); select(index);
    }

    function fillOptions(select, rows, selected) {
      select.replaceChildren();
      rows.forEach(item => {
        const option = document.createElement('option'); option.value = item.value; option.textContent = item.label; select.append(option);
      });
      if ([...select.options].some(option => option.value === selected)) select.value = selected;
    }

    function setLoading(loading, message = '') {
      root.querySelector('.finance-center')?.setAttribute('aria-busy', String(loading));
      elements.status.textContent = message;
      elements.status.hidden = !message;
      find('[data-finance-scope]').hidden = loading || Boolean(message) || !state.data?.available;
      if (overview) {
        overview.setAttribute('aria-busy', String(loading));
        const status = overview.querySelector('[data-finance-read-status]');
        status.hidden = !state.readError;
        status.querySelector('[data-finance-read-message]').textContent = state.readError;
        status.querySelector('[data-finance-retry]').disabled = loading;
      }
    }

    function setMoney(selector, value, known = true) {
      const element = find(selector); element.textContent = known ? formatRubles(value) : '\u2014'; element.classList.toggle('is-negative', known && value < 0);
      element.classList.toggle('is-compact', known && element.textContent.length > 13);
      element.classList.toggle('is-ultra-compact', known && element.textContent.length > 18);
    }

    function renderChart(points, expensesKnown) {
      elements.chartDetail.textContent = '';
      elements.chart.replaceChildren();
      if (state.data?.receivedKnown === false || state.data?.cashProjectionUnavailable) {
        elements.chart.classList.add('is-empty'); find('#financeChartHelp').hidden = true;
        elements.chart.append(createElement('p', 'finance-center__inline-empty', 'Данные поступлений по дням недоступны.'));
        return;
      }
      const empty = !points.some(point => point.receivedMinor || expensesKnown && point.expenseMinor);
      elements.chart.classList.toggle('is-empty', empty);
      find('#financeChartHelp').hidden = empty;
      if (empty) {
        elements.chart.append(createElement('p', 'finance-center__inline-empty', state.operations.length ? 'Итог движения за период равен нулю.' : 'Нет движения денег за выбранный период.'));
        elements.chartDetail.textContent = '';
        return;
      }
      const values = points.flatMap(point => [point.receivedMinor, expensesKnown ? point.expenseMinor : 0]);
      const low = Math.min(0,...values), high = Math.max(0,...values), span = high - low;
      const makeBar = (value, kind) => {
        const bar = createElement('i', 'finance-center__bar ' + kind + (value < 0 ? ' is-negative' : value ? '' : ' is-zero'));
        bar.style.setProperty('--finance-height', Math.abs(value) / span * 100 + '%');
        return bar;
      };
      const grid = createElement('div', 'finance-center__chart-grid');
      grid.style.setProperty('--finance-points', String(points.length));
      points.forEach((point, index) => {
        const button = createElement('button', 'finance-center__chart-point');
        button.type = 'button'; button.dataset.chartIndex = String(index);
        button.setAttribute('aria-label', `${point.fullLabel}. Получено ${formatRubles(point.receivedMinor)}. ${expensesKnown ? `Расходы ${formatRubles(point.expenseMinor)}.` : 'Расходы не подключены.'}`);
        const bars = createElement('span', 'finance-center__bars');
        bars.style.setProperty('--finance-zero', high / span * 100 + '%');
        bars.append(makeBar(point.receivedMinor, 'is-income'));
        if (expensesKnown) bars.append(makeBar(point.expenseMinor, 'is-expense'));
        button.append(bars, createElement('span', 'finance-center__chart-label', point.label));
        button.addEventListener('click', () => selectChartPoint(index));
        button.addEventListener('keydown', event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const last = points.length - 1;
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? last : Math.max(0, Math.min(last, index + (event.key === 'ArrowRight' ? 1 : -1)));
          grid.querySelector(`[data-chart-index="${next}"]`)?.focus(); selectChartPoint(next);
        });
        grid.append(button);
      });
      elements.chart.append(grid);
      function selectChartPoint(index) {
        grid.querySelectorAll('.finance-center__chart-point').forEach((button, itemIndex) => button.classList.toggle('is-selected', itemIndex === index));
        const point = points[index];
        elements.chartDetail.textContent = `${point.fullLabel}: получено ${formatRubles(point.receivedMinor)}, ${expensesKnown ? `расходы ${formatRubles(point.expenseMinor)}` : 'расходы не подключены'}.`;
      }
      selectChartPoint(points.length - 1);
    }

    function costTrack(amount,max) {
      const track = createElement('span','finance-center__cost-track');
      track.setAttribute('aria-hidden','true');
      const bar = createElement('i',amount < 0 ? 'is-credit' : '');
      bar.style.width = Math.abs(amount) / max * 100 + '%';
      track.append(bar);
      return track;
    }

    function renderExpenseBars(categories, known) {
      elements.ring.replaceChildren();
      if (!known || !categories.length) {
        elements.ring.append(createElement('p','finance-center__inline-empty', known
          ? 'Расходов по категориям пока нет.' : state.data?.financeEnabled ? 'Суммы по категориям не подтверждены.' : 'Расходы появятся после подключения финансового журнала.'));
        return;
      }
      const list = createElement('ul', 'finance-center__costs');
      const max = Math.max(...categories.map(row => Math.abs(row.amountMinor)), 1);
      for (const item of [...categories].sort((a,b) => b.amountMinor - a.amountMinor)) {
        const row = createElement('li');
        const button = createElement('button', 'finance-center__cost');
        button.type = 'button'; button.dataset.financeDetail = 'category:' + item.id;
        button.append(createElement('span','',item.name), createElement('strong','',formatRubles(item.amountMinor)));
        button.append(costTrack(item.amountMinor,max)); row.append(button); list.append(row);
      }
      elements.ring.append(list);
    }

    function operationDate(value, timezone, precision = 'instant') {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return 'Дата не указана';
      return new Intl.DateTimeFormat('ru-RU', { day:'2-digit', month:'short', ...(precision === 'day' ? {} : { hour:'2-digit', minute:'2-digit' }), timeZone:timezone }).format(date);
    }

    function renderOperations(ledgerKnown = true) {
      elements.operations.replaceChildren();
      if (!ledgerKnown) {
        elements.operations.append(createElement('p', 'finance-center__inline-empty', 'Подтверждённые операции появятся после подключения финансового журнала.'));
        elements.more.hidden = true;
        return;
      }
      if (!state.operations.length) {
        elements.operations.append(createElement('p', 'finance-center__inline-empty', state.data.expenseKnown && state.data.receivedKnown ? 'Операций за выбранный период нет.' : 'Список операций пока не подтверждён.'));
      } else {
        const list = createElement('div', 'finance-center__operation-list');
        state.operations.slice(0, state.visibleOperations).forEach(operation => {
          const row = createElement('article', `finance-center__operation is-${operation.type}`);
          const sign = operation.type === 'expense' || operation.type === 'refund' || operation.amountMinor < 0 ? '\u2212' : '+';
          const copy = createElement('div');
          const meta = [operationDate(operation.occurredAt, state.data.timezone, operation.datePrecision), operation.category, operation.actorName ? `Внёс: ${operation.actorName}` : ''].filter(Boolean).join(' \u00b7 ');
          copy.append(createElement('strong', '', operation.label), createElement('small', '', meta));
          const amount = createElement('b', '', `${sign}${formatRubles(Math.abs(operation.amountMinor))}`); amount.setAttribute('aria-label', `${sign === '+' ? 'Поступление' : 'Списание'} ${formatRubles(Math.abs(operation.amountMinor))}`);
          row.append(copy, amount); addExpenseEditAction(row, operation); list.append(row);
        });
        elements.operations.append(list);
      }
      elements.more.hidden = !(state.operations.length > state.visibleOperations || state.nextCursor && typeof adapter.readOperations === 'function');
    }

    function render(data) {
      overview?.querySelector('.finance-placeholder')?.remove();
      state.data = data; state.operations = data.operations; state.nextCursor = data.nextCursor; state.visibleOperations = 30;
      state.period = data.filters.selectedPeriod || state.period; state.master = data.filters.selectedMaster || state.master;
      fillOptions(elements.period, data.filters.periods, state.period); fillOptions(elements.master, data.filters.masters, state.master);
      const scope = find('[data-finance-scope]');
      scope.textContent = data.available ? 'Финансовые данные: ' + data.periodLabel + ' · ' + (elements.master.selectedOptions[0]?.textContent || 'Все мастера') : '';
      scope.hidden = !data.available;
      renderSummary(root, data);
      if (overview) { renderSummary(overview, data); renderOverview(data); }
      const unavailable = find('[data-finance-unavailable]');
      if (!data.available) {
        unavailable.hidden = false;
        find('[data-finance-unavailable-message]').textContent = data.availabilityMessage || 'Серверный финансовый источник не подтвердил готовность. Данные и операции не подменяются расчётом в браузере.';
        elements.content.hidden = true; elements.empty.hidden = true; elements.add.hidden = true; elements.emptyAction.hidden = true;
        return;
      }
      unavailable.hidden = true;
      const ledgerKnown = data.financeEnabled;
      const netKnown = ledgerKnown && data.dateBasis === 'operations' && !data.cashProjectionUnavailable && Number.isSafeInteger(data.summary.netMinor);
      setMoney('[data-finance-net]', data.summary.netMinor, netKnown && data.receivedKnown && data.expenseKnown); setMoney('[data-finance-received]', data.summary.receivedMinor, data.receivedKnown);
      const serviceKnown = !data.visits || data.visits.known && (data.visits.rows.length === 0 || data.visits.rows.some(row => row.serviceKnown !== false));
      setMoney('[data-finance-expense]', data.summary.expenseMinor, ledgerKnown && data.expenseKnown); setMoney('[data-finance-services]', data.summary.serviceMinor, serviceKnown && data.serviceKnown); setMoney('[data-finance-debt]', data.summary.debtMinor, data.debtKnown);
      find('[data-finance-services-note]').textContent = data.summary.serviceValueUnknownVisits ? `известная стоимость · без цены: ${data.summary.serviceValueUnknownVisits}` : 'стоимость состоявшихся визитов';
      find('[data-finance-detail="visits"]').setAttribute('aria-label', `Оказано услуг: ${find('[data-finance-services]').textContent}. Открыть детализацию`);
      find('[data-finance-period-label]').textContent = data.periodLabel;
      const completeness = find('[data-finance-completeness]');
      completeness.replaceChildren();
      completeness.hidden = true;
      const canAddExpense = data.permissions.canAddExpense && ledgerKnown && typeof adapter.createExpense === 'function';
      elements.add.hidden = !canAddExpense; elements.emptyAction.hidden = true;
      elements.content.hidden = false; elements.empty.hidden = true;
      const expenseLegend = root.querySelector('.finance-center__legend .is-expense');
      expenseLegend.textContent = ledgerKnown && data.expenseKnown ? 'Расходы' : 'Расходы не подтверждены';
      renderChart(data.movement, ledgerKnown && data.expenseKnown); renderExpenseBars(data.expenseCategories, ledgerKnown && data.expenseKnown); renderOperations(ledgerKnown); fillExpenseChoices(data.expenseDirectory, data.paymentAccounts);
    }

    let detailScroll = null;
    function restoreDetailPosition() {
      if (!detailScroll || state.detailScopeKey !== state.scopeKey || detailDialog.open || elements.dialog.open) return;
      if (Math.abs(window.scrollY - detailScroll.top) > 0.5 || Math.abs(window.scrollX - detailScroll.left) > 0.5)
        window.scrollTo({ ...detailScroll, behavior:'instant' });
    }

    function closeDetail() {
      const dialog = find('[data-finance-detail-dialog]');
      if (dialog.open) { dialog.close(); restoreDetailPosition(); }
    }

    function addExpenseEditAction(container, operation) {
      const expense = operation.manualExpense;
      if (!state.data?.permissions.canEditExpense || typeof adapter.updateExpense !== 'function'
        || operation.type !== 'expense' || !expense?.id
        || expense.organizationId !== state.data.organizationId) return;
      const button = createElement('button', 'finance-center__edit-expense', 'Изменить');
      container.classList.add('has-edit-action');
      button.type = 'button'; button.dataset.financeEditExpense = expense.id;
      button.setAttribute('aria-label', `Изменить расход: ${operation.label}`);
      button.addEventListener('click', () => void openExpense(operation)); container.append(button);
    }

    function openDetail(kind, trigger) {
      const data = state.data;
      state.detail = kind; state.detailTrigger = trigger || null;
      state.detailTriggerScope=overview?.contains(trigger) ? 'overview' : 'money'; state.detailScopeKey=state.scopeKey;
      const dialog = find('[data-finance-detail-dialog]'), body = find('[data-finance-detail-body]');
      const categoryId = kind.startsWith('category:') ? kind.slice(9) : kind === 'rent' ? data?.rentCategoryId : '';
      const category = data?.expenseCategories.find(item => item.id === categoryId);
      const titles = { profit:'Осталось после расходов', received:'Получено', expense:'Расходы', rent:'Аренда', goods:'Продано товаров', completeness:'Полнота данных', visits:'Оказано услуг', 'visit-paid':'Оплачено по визитам', 'payment-unknown':'Визиты без отметки оплаты', 'service-unknown':'Визиты без стоимости', operations:'Финансовые операции', unposted:'Проверка отметок оплаты' };
      const receiptRange = /^received-range:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(kind);
      const operationId = kind.startsWith('operation:') ? kind.slice(10) : '';
      find('#financeDetailTitle').textContent = categoryId && kind.startsWith('category:') ? category?.name || 'Категория расходов' : titles[kind] || 'Детализация';
      const detailLocation = data?.locationName || (document.querySelector('#reportStatisticsLocation') ? 'Все филиалы' : '');
      find('[data-finance-detail-scope]').textContent = [data?.periodLabel || 'Выбранный период', detailLocation,
        data?.visits?.performerName || elements.master.selectedOptions[0]?.textContent || 'Вся команда'].filter(Boolean).join(' · ');
      body.replaceChildren();
      if (state.readError) body.append(createElement('p', 'finance-center__detail-note', state.readError));
      if (state.master) body.append(createElement('p', 'finance-center__detail-note', 'Показаны операции выбранного сотрудника. Общие расходы организации без назначения сотруднику сюда не входят.'));
      if (data?.available && kind === 'unposted') {
        const pending = data.pendingPayments;
        if (!pending?.known) body.append(createElement('p', 'finance-center__detail-note', pending?.message || 'Список оплат пока не подтверждён. Обновите данные.'));
        else {
          body.append(createElement('p', 'finance-center__detail-note', 'Проверьте ручные оплаты и их даты. Автоматические отметки исключены.'));
          body.append(createElement('p', 'finance-center__detail-formula', `К проверке: ${pending.totalCount} · ${formatRubles(pending.totalMinor)}`));
          if (pending.totalCount > pending.rows.length) body.append(createElement('p', 'finance-center__detail-note', `Показаны первые ${pending.rows.length} отметок. Общая сумма включает все ${pending.totalCount}.`));
          for (const row of pending.rows) {
            const item = createElement('article', 'finance-center__operation'), copy = createElement('div');
            copy.append(createElement('strong', '', row.label || 'Оплата визита'), createElement('small', '', `Дата визита: ${row.bookingDate}`));
            const button = createElement('button', 'finance-center__more', 'Проверить'); button.type = 'button';
            item.append(copy, createElement('b', '', formatRubles(row.amountMinor)), button); body.append(item);
            const choiceKey = `${data.organizationId}:${row.bookingId}:${row.sourceFingerprint}`;
            state.visitPaymentChoices ||= new Map();
            button.addEventListener('click', async () => {
              if (button.disabled) return; button.disabled = true;
              try {
                const cap = await adapter.prepareVisitPayment();
                if (state.data !== data || !dialog.open) return;
                const choice = state.visitPaymentChoices.get(choiceKey) || await confirmVisitPayment({ accounts:cap.accounts, paymentMethod:row.paymentMethod, today:cap.today, amountMinor:row.amountMinor });
                if (!choice || state.data !== data || !dialog.open) return;
                state.visitPaymentChoices.set(choiceKey, choice);
                await adapter.postVisitPayment(row, choice, cap.contextToken);
                if (state.data !== data) return;
                const trigger = state.detailTrigger;
                await load({ quiet:true });
                if (dialog.open) {
                  openDetail('unposted', trigger);
                  const outside = choice.paidOn < data.bounds?.start || choice.paidOn > data.bounds?.end;
                  find('[data-finance-detail-body]').prepend(createElement('p', 'finance-center__detail-note', `Оплата учтена по дате ${choice.paidOn}.${outside ? ' Дата оплаты вне периода; фильтры сохранены.' : ''}`));
                }
              } catch (error) {
                if (state.data === data && dialog.open && error.name !== 'AbortError') {
                  if (error.code === '40001') {
                    state.visitPaymentChoices.delete(choiceKey);
                    const trigger = state.detailTrigger;
                    await load({ quiet:true });
                    if (dialog.open) {
                      openDetail('unposted', trigger);
                      find('[data-finance-detail-body]').prepend(createElement('p', 'finance-center__form-error', 'Отметка оплаты изменилась. Проверьте обновлённый список.'));
                    }
                  } else {
                    body.append(createElement('p', 'finance-center__form-error', error.message || 'Проведение не подтверждено. Повторите.'));
                    button.textContent = 'Повторить проведение';
                  }
                }
              } finally { button.disabled = false; }
            });
          }
        }
      } else if (!data?.available || ['profit', 'completeness'].includes(kind)) {
        const reasons = dataReasons(data);
        for (const reason of reasons) body.append(createElement('p', 'finance-center__detail-note', reason));
        if (data?.visits?.known && data.summary.totalVisits > data.summary.paymentKnownVisits && kind === 'completeness') {
          const visits = createElement('button', 'finance-center__more', 'Визиты без отметки оплаты'); visits.type = 'button';
          visits.addEventListener('click', () => openDetail('payment-unknown', state.detailTrigger)); body.append(visits);
        }
        if (data?.visits?.known && data.summary.serviceValueUnknownVisits && kind === 'completeness') {
          const prices = createElement('button', 'finance-center__more', 'Визиты без стоимости'); prices.type = 'button';
          prices.addEventListener('click', () => openDetail('service-unknown', state.detailTrigger)); body.append(prices);
        }
        if (data?.available && data.financeEnabled && data.dateBasis === 'operations' && data.receivedKnown && data.expenseKnown && !data.cashProjectionUnavailable) {
          body.append(createElement('p', 'finance-center__detail-formula', `Денежный результат: ${formatRubles(data.summary.receivedMinor)} − ${formatRubles(data.summary.expenseMinor)} = ${formatRubles(data.summary.netMinor)}. Это результат по учтённым операциям; он не равен подтверждённой чистой прибыли.`));
        }
        if (kind === 'profit' && data?.financeEnabled) {
          const costs = createElement('button', 'finance-center__more', 'Проверить оплаченные расходы'); costs.type = 'button';
          costs.addEventListener('click', () => openDetail('expense', state.detailTrigger)); body.append(costs);
          const completeness = createElement('button', 'finance-center__more', 'Полнота остальных данных'); completeness.type = 'button';
          completeness.addEventListener('click', () => openDetail('completeness', state.detailTrigger)); body.append(completeness);
        }
        const needsFinanceSetup = Boolean(data?.available && !data.financeEnabled);
        const action = createElement('button', 'finance-center__more', needsFinanceSetup ? 'Открыть «Продажи»' : 'Обновить данные'); action.type = 'button';
        action.addEventListener('click', () => {
          closeDetail();
          if (needsFinanceSetup) document.querySelector('[data-section-target="commercePanel"]')?.click();
          else void load();
        });
        if (!needsFinanceSetup || document.querySelector('[data-section-target="commercePanel"]')) body.append(action);
      } else if (receiptRange || operationId || kind === 'operations') {
        const known=(!receiptRange || data.receivedKnown) && data.financeEnabled && data.dateBasis === 'operations' && !data.cashProjectionUnavailable;
        const start=receiptRange?.[1], end=receiptRange?.[2];
        const inBounds=!receiptRange || start>=data.bounds?.start && end<=data.bounds?.end && start<=end;
        const rows=known && inBounds ? state.operations.filter(row=>{
          if(operationId)return row.id===operationId;
          if(!receiptRange)return true;
          const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:data.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(row.occurredAt)).map(part=>[part.type,part.value]));
          const day=`${parts.year}-${parts.month}-${parts.day}`;
          return row.flow==='received' && day>=start && day<=end;
        }) : [];
        find('#financeDetailTitle').textContent=receiptRange ? 'Получено за выбранные даты' : operationId ? rows[0]?.label || 'Финансовая операция' : titles.operations;
        if(receiptRange)body.append(createElement('p','finance-center__detail-note',comparisonPeriod({start,end})));
        if(known && inBounds && (receiptRange || operationId))body.append(createElement('p','finance-center__detail-formula',formatRubles(rows.reduce((sum,row)=>sum+row.amountMinor,0))));
        body.append(createElement('p','finance-center__detail-note',known ? 'По дате финансовой операции. Период и сотрудник сохранены.' : 'Журнал операций пока не подтверждён. Известные суммы остаются в карточках.'));
        for(const row of rows.slice(0,state.visibleOperations)){
          const item=createElement('article','finance-center__operation'), copy=createElement('div');
          copy.append(createElement('strong','',row.label),createElement('small','',operationDate(row.occurredAt,data.timezone,row.datePrecision)),createElement('small','',row.category));
          item.append(copy,createElement('b','',`${row.amountMinor>0 ? '+' : ''}${formatRubles(row.amountMinor)}`)); addExpenseEditAction(item, row); body.append(item);
        }
        if(!rows.length && known)body.append(createElement('p','finance-center__inline-empty','Подтверждённых операций в этой выборке нет.'));
        if(rows.length>state.visibleOperations){
          const more=createElement('button','finance-center__more','Показать ещё');more.type='button';
          more.addEventListener('click',()=>{state.visibleOperations+=30;openDetail(kind,state.detailTrigger);});body.append(more);
        }
      } else if (['visit-paid','visits','payment-unknown','service-unknown'].includes(kind)) {
        if (!data.visits?.known) body.append(createElement('p', 'finance-center__detail-note', 'Выборка визитов ещё не подтверждена. Обновите данные.'));
        else {
          const rows = data.visits.rows.filter(row => (kind !== 'payment-unknown' || !row.paymentKnown) && (kind !== 'service-unknown' || row.serviceKnown === false));
          const paidView = kind === 'visit-paid';
          const amount = paidView ? markedVisitAmount(data) : rows.reduce((sum, row) => sum + row.serviceMinor, 0);
          const count = rows.length, word = count % 10 === 1 && count % 100 !== 11 ? 'визит'
            : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? 'визита' : 'визитов';
          body.append(createElement('p', 'finance-center__detail-formula', `${count} ${word} · ${amount === null ? "—" : formatRubles(amount)}`));
          body.append(createElement('p', 'finance-center__detail-note', paidView ? 'Сумма отметок оплаты по дате визита. В журнале деньги учитываются по дате операции.' : 'Стоимость услуг по дате визита, включая импортированную историю. Это не сумма поступивших денег. Неизвестная оплата не считается долгом.'));
          if (!paidView && rows.some(row => row.serviceKnown === false)) body.append(createElement('p','finance-center__detail-note','У части визитов цена не указана. Показана только известная стоимость; отсутствующая цена не заменяется нулём.'));
          for (const row of rows.slice(0,state.visibleOperations)) {
            const item = createElement('article', 'finance-center__operation'), copy = createElement('div');
            const date = new Intl.DateTimeFormat('ru-RU', {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(row.date + 'T12:00:00Z'));
            copy.append(createElement('strong','',row.label), createElement('small','',`${date}${row.time ? ' · ' + row.time : ''}`),
              createElement('small','',paidView ? '' : row.paymentKnown ? `Отмечено полученным: ${formatRubles(row.paymentMinor)}` : 'Оплата не указана'));
            item.append(copy,createElement('b','',paidView ? (row.paymentKnown ? formatRubles(row.paymentMinor) : 'Не указано') : row.serviceKnown === false ? '—' : formatRubles(row.serviceMinor))); body.append(item);
          }
          if (!rows.length) body.append(createElement('p','finance-center__inline-empty','Визитов в этой выборке нет.'));
          if (rows.length > state.visibleOperations) {
            const more = createElement('button','finance-center__more','Показать ещё'); more.type='button';
            more.addEventListener('click',()=>{state.visibleOperations+=30;openDetail(kind,state.detailTrigger);}); body.append(more);
          }
          if (rows.length && kind !== 'service-unknown' && typeof adapter.openVisitJournal === 'function') {
            const journal = createElement('button','finance-center__more','Открыть визиты в журнале'); journal.type='button';
            journal.addEventListener('click',()=>{if(adapter.openVisitJournal({snapshot:data.visits,unknownOnly:kind==='payment-unknown'}))closeDetail();}); body.append(journal);
          }
        }
        const back = createElement('button','finance-center__more',kind === 'visit-paid' ? 'Проверить суммы' : 'Назад к полноте данных'); back.type='button';
        back.addEventListener('click',()=>openDetail('completeness',state.detailTrigger)); body.append(back);
      } else if (kind === 'goods') {
        if (!data.goods.known) body.append(createElement('p', 'finance-center__detail-note', 'Количество и сумма продаж товаров пока недоступны.'));
        else {
          body.append(createElement('p', 'finance-center__detail-formula', `${Number(data.goods.quantity).toLocaleString('ru-RU')} шт. · ${formatRubles(data.goods.amountMinor)}`));
          body.append(createElement('p', 'finance-center__detail-note', 'Проданные товары по дате продажи. Абонементы исключены. Здесь показаны исходные продажи; возвраты уменьшают «Получено» по дате возврата.'));
          for (const row of data.goods.rows.slice(0, state.visibleOperations)) {
            const item = createElement('article', 'finance-center__operation');
            const copy = createElement('div'); copy.append(createElement('strong', '', row.name), createElement('small', '', `${operationDate(row.occurredAt, data.timezone)} · ${Number(row.quantity).toLocaleString('ru-RU')} шт.`));
            item.append(copy, createElement('b', '', formatRubles(row.amountMinor))); body.append(item);
          }
          if (!data.goods.rows.length) body.append(createElement('p', 'finance-center__inline-empty', 'Продаж товаров за эти даты нет.'));
          if (data.goods.rows.length > state.visibleOperations) {
            const more = createElement('button', 'finance-center__more', 'Показать ещё'); more.type = 'button';
            more.addEventListener('click', () => { state.visibleOperations += 30; openDetail(kind, state.detailTrigger); }); body.append(more);
          }
        }
      } else if (kind === 'rent' && !data.rentCategoryId) {
        body.append(createElement('p', 'finance-center__detail-note', 'Источник не подтвердил категорию «Аренда». Сумма аренды не заменяется общими расходами.'));
        const action = createElement('button', 'finance-center__more', 'Обновить данные'); action.type = 'button';
        action.addEventListener('click', () => { closeDetail(); void load(); }); body.append(action);
      } else {
        const isReceived = kind === 'received';
        const amount = isReceived ? data.summary.receivedMinor : kind === 'expense' ? data.summary.expenseMinor : category?.amountMinor || 0;
        const known = isReceived ? data.receivedKnown : kind === 'rent' ? rentAmount(data) !== null : data.financeEnabled && data.expenseKnown && (kind === 'expense' || Boolean(categoryId));
        if (isReceived && data.dateBasis !== 'operations') find('#financeDetailTitle').textContent = 'Оплаты по отчёту';
        body.append(createElement('p', 'finance-center__detail-formula', known ? formatRubles(amount) : 'Не рассчитано'));
        body.append(createElement('p', 'finance-center__detail-note', data.dateBasis === 'operations'
          ? isReceived ? 'После возвратов, по дате финансовой операции. Визиты учитываются по дате визита, поэтому суммы могут различаться.'
            : kind === 'rent' ? 'По дате оплаты. Аренда уже включена в общие расходы.' : 'По дате оплаты расхода.'
          : 'Отчёт содержит отметки оплаты по датам визитов и финансовые операции. Отдельная дата некоторых оплат не подтверждена.'));
        const marks = isReceived && markedVisitAmount(data);
        if (isReceived && marks !== null && (!known || marks !== amount)) {
          const visits = createElement('button','finance-center__more','В визитах отмечено ' + formatRubles(marks) + ' · Открыть визиты');
          visits.type='button'; visits.addEventListener('click',()=>openDetail('visit-paid',state.detailTrigger));
          body.append(createElement('p','finance-center__detail-note','Отметки относятся к дате визита. Оплата могла пройти в другой день. Отметки повторно не прибавляются.'),visits);
        }
        if (!isReceived && kind === 'expense') for (const item of data.expenseCategories) {
          const button = createElement('button', 'finance-center__detail-category', `${item.name} · ${formatRubles(item.amountMinor)}`); button.type = 'button';
          button.addEventListener('click', () => openDetail(`category:${item.id}`, state.detailTrigger)); body.append(button);
        }
        const rows = state.operations.filter(row => (isReceived ? row.flow === 'received' : row.flow === 'expense') && (!categoryId || row.categoryId === categoryId));
        for (const row of rows.slice(0, state.visibleOperations)) {
          const item = createElement('article', 'finance-center__operation'), copy = createElement('div');
          copy.append(createElement('strong', '', row.label), createElement('small', '', operationDate(row.occurredAt, data.timezone, row.datePrecision)));
          item.append(copy, createElement('b', '', `${row.amountMinor > 0 ? '+' : ''}${formatRubles(row.amountMinor)}`));
          addExpenseEditAction(item, row); body.append(item);
        }
        if (!known) {
          body.append(createElement('p','finance-center__detail-note',isReceived ? 'Сумма поступлений не подтверждена.' : kind === 'rent' ? 'Сумма аренды не подтверждена.' : 'Сумма расходов не подтверждена.'));
          const retry = createElement('button','finance-center__more','Обновить данные'); retry.type='button';
          retry.addEventListener('click', () => void load()); body.append(retry);
        }
        if (known && !rows.length && !state.nextCursor && amount !== 0) body.append(createElement('p','finance-center__detail-note','Источник подтвердил сумму без списка операций.'));
        if (known && !rows.length && !state.nextCursor && amount === 0) body.append(createElement('p', 'finance-center__inline-empty', !data.financeEnabled ? 'Список проводок недоступен до подключения журнала.' : 'Подтверждённых операций этой категории за период нет.'));
        if (state.nextCursor || rows.length > state.visibleOperations) {
          body.append(createElement('p', 'finance-center__detail-note', 'Показана часть операций. Сумма выше относится ко всему выбранному периоду.'));
          const more = createElement('button', 'finance-center__more', 'Показать ещё'); more.type = 'button';
          more.addEventListener('click', async () => { more.disabled = true; await loadMore(); if (dialog.open) openDetail(kind, state.detailTrigger); }); body.append(more);
        }
      }
      if (data?.comparison?.bounds && data.dateBasis === 'operations' && !data.cashProjectionUnavailable && (kind === 'received' && data.receivedKnown || kind === 'expense' && data.expenseKnown) && Number.isSafeInteger(data.comparison[kind+'Minor'])) body.append(createElement('p', 'finance-center__detail-note', `Сопоставимый прошлый период: ${data.comparison.bounds.start} — ${data.comparison.bounds.end}. ${changeLabel(data.summary[`${kind}Minor`], data.comparison[`${kind}Minor`])}`));
      if (!dialog.open) {
        detailScroll = { top:window.scrollY, left:window.scrollX };
        dialog.showModal();
      }
      dialog.scrollTop = 0;
      find('[data-finance-detail-close]').focus({ preventScroll:true });
    }

    function fillExpenseChoices(rows, accounts) {
      // A background refresh must not clear the selections of an open expense.
      const editing = elements.dialog.open
        && elements.form.dataset.locationId === (state.data.locationId || '')
        && elements.form.dataset.expenseOrganizationId === (state.data.organizationId || '');
      const categoryId = editing && elements.category.value;
      const accountId = editing && elements.account.value;
      const unchanged = (select, items) => select.options.length === items.length + 1
        && items.every(({ id, name }, i) => select.options[i+1].value === id && select.options[i+1].textContent === name);
      if (editing && unchanged(elements.category, rows) && unchanged(elements.account, accounts)) return;
      elements.category.replaceChildren();
      const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = rows.length ? 'Выберите категорию' : 'Категории недоступны'; elements.category.append(placeholder);
      rows.forEach(item => { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; elements.category.append(option); });
      elements.account.replaceChildren();
      const accountPlaceholder = document.createElement('option'); accountPlaceholder.value = ''; accountPlaceholder.textContent = accounts.length ? 'Выберите счёт' : 'Счета недоступны'; elements.account.append(accountPlaceholder);
      accounts.forEach(item => { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; elements.account.append(option); });
      if (categoryId && rows.some(item => item.id === categoryId)) elements.category.value = categoryId;
      if (accountId && accounts.some(item => item.id === accountId)) elements.account.value = accountId;
      if (!editing && accounts.length === 1) elements.account.value = accounts[0].id;
      elements.submit.disabled = !rows.length || !accounts.length;
    }

    function normalizeRead(raw) {
      if (raw?.available === false && state.sharedScope?.bounds) {
        const bounds = raw.bounds || state.sharedScope.bounds;
        const format = date => new Intl.DateTimeFormat('ru-RU', { day:'numeric',month:'short',year:'numeric',timeZone:'UTC' }).format(new Date(date + 'T12:00:00Z'));
        const commonMaster = document.querySelector('#reportPerformerFilter');
        const masterName = commonMaster?.value === state.master ? commonMaster.selectedOptions[0]?.textContent : 'Сотрудник';
        raw = { ...raw, bounds, periodLabel:raw.periodLabel || (bounds.start === bounds.end ? format(bounds.end) : `${format(bounds.start)} — ${format(bounds.end)}`),
          filters:{ ...raw.filters, selectedPeriod:state.period, selectedMaster:state.master,
            masters:[{ value:'',label:'Вся команда' }, ...(state.master ? [{ value:state.master,label:masterName || 'Сотрудник' }] : [])] } };
      }
      return normalizeDashboard(raw);
    }

    let refreshLayout = [];
    function holdRefreshLayout() {
      if (refreshLayout.length || !overview || !state.data) return;
      // Keep the entire chart panel stable, including its date controls and the changing date-basis note.
      const selectors = ['.finance-center__summary', '.finance-dashboard__heading', '[data-finance-overview-chart]', '[data-finance-overview-categories]', '[data-finance-overview-operations]'];
      refreshLayout = selectors.flatMap(selector => [...overview.querySelectorAll(selector)]).map(element => {
        const style = getComputedStyle(element);
        const extra = style.boxSizing === 'border-box' ? 0 : ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
          .reduce((sum, key) => sum + (parseFloat(style[key]) || 0), 0);
        const previous = element.style.minHeight, maximum = element.style.maxHeight, overflow = element.style.overflow;
        const height = element.getBoundingClientRect().height;
        if (height) {
          element.style.minHeight = Math.max(0, height - extra) + 'px';
          element.style.maxHeight = element.style.minHeight;
          element.style.overflow = 'clip';
        }
        return { element, previous, maximum, overflow };
      });
    }
    function releaseRefreshLayout() {
      refreshLayout.splice(0).forEach(({ element, previous, maximum, overflow }) => {
        element.style.minHeight = previous; element.style.maxHeight = maximum; element.style.overflow = overflow;
      });
    }

    async function load({ quiet = false } = {}) {
      const version = ++state.loadVersion;
      state.abort?.abort(); state.abort = new AbortController();
      if (!quiet) setLoading(true, state.data ? 'Обновляем данные\u2026' : 'Загружаем финансовые данные\u2026');
      try {
        const raw = await adapter.readDashboard({ period:state.period, masterId:state.master, signal:state.abort.signal });
        if (state.destroyed || version !== state.loadVersion) return;
        const normalized = normalizeRead(raw);
        if (!Array.isArray(raw?.filters?.periods)) normalized.filters.periods = optionRows(options.periods, PERIOD_FALLBACK);
        if (!Array.isArray(raw?.filters?.masters) && !(raw?.available === false && state.sharedScope?.bounds)) normalized.filters.masters = optionRows(options.masters, MASTER_FALLBACK);
        normalized.filters.selectedPeriod = normalized.filters.selectedPeriod || state.period;
        normalized.filters.selectedMaster = normalized.filters.selectedMaster || state.master;
        state.readError = '';
        render(normalized); releaseRefreshLayout(); setLoading(false);
        if (detailDialog.open && state.detail) openDetail(state.detail, state.detailTrigger);
      } catch (error) {
        if (state.destroyed || version !== state.loadVersion) return;
        if (error?.name === 'AbortError') { releaseRefreshLayout(); return; }
        state.readError = state.data?.available
          ? 'Не удалось обновить данные. Показаны последние подтверждённые суммы.'
          : 'Не удалось загрузить данные за выбранные даты. Повторите попытку.';
        setLoading(false, 'Не удалось загрузить финансовые данные.');
        if (!state.data) {
          render(normalizeRead({ available:false, availabilityMessage:'Не удалось загрузить данные за выбранные даты. Обновите данные.' }));
        }
        releaseRefreshLayout();
        if (detailDialog.open && state.detail) openDetail(state.detail, state.detailTrigger);
      }
    }

    async function openExpense(operation = null) {
      if (state.expenseSaving || state.expenseAttempt || state.expensePreparation) return;
      const editing = operation?.manualExpense || null;
      if (editing ? !state.data?.permissions.canEditExpense || typeof adapter.updateExpense !== 'function'
        || editing.organizationId !== state.data.organizationId : !state.data?.permissions.canAddExpense) return;
      const expectedScope = state.scopeKey, expectedOrganization = state.data.organizationId;
      const isContextCurrent = () => !state.destroyed && state.scopeKey === expectedScope && state.data?.organizationId === expectedOrganization;
      const needsPreparation = !state.data.expenseDirectory.length || !state.data.paymentAccounts.length;
      if (needsPreparation && typeof adapter.prepareExpense === 'function') {
        const preparation = {}; state.expensePreparation = preparation;
        const isCurrent = () => state.expensePreparation === preparation && isContextCurrent();
        elements.add.disabled = true; elements.emptyAction.disabled = true;
        setLoading(true, 'Готовим справочники расходов\u2026');
        try {
          const prepared = await adapter.prepareExpense({ period:state.period, masterId:state.master });
          if (!isCurrent()) return;
          if (prepared?.dashboard) render(normalizeDashboard(prepared.dashboard));
          else if (prepared && (Array.isArray(prepared.expenseDirectory) || Array.isArray(prepared.paymentAccounts))) {
            render(normalizeDashboard({ ...state.data, ...prepared, summary:state.data.summary, filters:state.data.filters }));
          } else await load({ quiet:true });
          if (!isCurrent()) return;
        } catch (error) {
          if (!isCurrent()) return;
          setLoading(false, text(error?.userMessage, 'Не удалось подготовить добавление расхода.'));
          return;
        } finally {
          if (state.expensePreparation === preparation) {
            state.expensePreparation = null;
            if (isContextCurrent()) { elements.add.disabled = false; elements.emptyAction.disabled = false; }
          }
        }
        if (isContextCurrent()) setLoading(false);
      }
      if (!isContextCurrent()) return;
      if (!state.data?.expenseDirectory.length || !state.data?.paymentAccounts.length) {
        setLoading(false, 'Для добавления расхода нужны доступная категория и счёт списания.');
        return;
      }
      elements.form.dataset.locationId = state.data.locationId || '';
      elements.form.dataset.expenseOrganizationId = state.data.organizationId || '';
      const performerId = editing ? editing.performerId : state.master;
      const performer = state.data.filters.masters.find(row => row.id === performerId || row.value === performerId);
      const location = state.data.locationId ? 'Филиал — ' + state.data.locationName
        : editing?.locationId ? 'Исходный филиал сохраняется' : 'Вся организация · без филиала';
      elements.form.querySelector('[data-expense-scope]').textContent = location + ' · ' +
        (performerId ? performer?.label || performer?.name || 'Назначенный сотрудник' : 'Без сотрудника');
      find('[data-finance-close]').disabled = false; find('[data-finance-cancel]').disabled = false;
      elements.formError.hidden = true; elements.formError.textContent = '';
      state.editExpense = editing; state.expenseScopeKey = state.scopeKey; state.requestId = ''; elements.form.reset();
      find('#financeExpenseTitle').textContent = editing ? 'Изменить расход' : 'Добавить расход';
      find('[data-finance-correction-note]').hidden = !editing;
      find('[data-finance-expense-caption]').textContent = editing ? 'Исправление операции' : 'Новая операция';
      elements.submit.textContent = editing ? 'Сохранить изменения' : 'Добавить расход';
      if (editing) {
        elements.category.value = editing.categoryId; elements.account.value = editing.paymentAccountId;
        elements.form.elements.amount.value = (editing.amountMinor / 100).toFixed(2).replace('.', ',');
        elements.form.elements.occurredOn.value = editing.occurredOn; elements.form.elements.note.value = editing.note;
      } else if (state.data.paymentAccounts.length === 1) elements.account.value = state.data.paymentAccounts[0].id;
      state.expenseReturn = detailDialog.open ? { kind:state.detail, trigger:state.detailTrigger, scope:state.scopeKey } : null;
      if (detailDialog.open) closeDetail();
      if (!elements.form.elements.occurredOn.value) elements.form.elements.occurredOn.value = state.data.today || (typeof options.today === 'function' ? options.today() : todayInTimezone(state.data.timezone));
      if (typeof elements.dialog.showModal === 'function') elements.dialog.showModal(); else elements.dialog.setAttribute('open', '');
      elements.category.focus();
    }

    function closeExpense({ saved = false } = {}) {
      if (state.expenseSaving || (state.expenseAttempt && !state.editExpense)) return;
      const needsRefresh = Boolean(state.expenseAttempt);
      state.expenseAttempt = null;
      if (elements.dialog.open && typeof elements.dialog.close === 'function') elements.dialog.close(); else elements.dialog.removeAttribute('open');
      state.editExpense = null; state.requestId = '';
      if (needsRefresh) { onNotice('Сохранение не подтверждено. Проверьте расход в журнале.'); void load({quiet:true}); }
      const back = state.expenseReturn; state.expenseReturn = null;
      if (!saved && back && back.scope === state.scopeKey && !state.destroyed) openDetail(back.kind, back.trigger);
    }

    function expensePayload() {
      const fields = new FormData(elements.form); return {
        locationId:elements.form.dataset.locationId, expenseOrganizationId:elements.form.dataset.expenseOrganizationId,
        requestId:state.requestId || requestUuid(),
        categoryId:text(fields.get('categoryId')), paymentAccountId:text(fields.get('paymentAccountId')), amountMinor:parseRubles(fields.get('amount')),
        occurredOn:text(fields.get('occurredOn')), note:text(fields.get('note')),
        ...(state.editExpense ? { expenseId:state.editExpense.id, organizationId:state.editExpense.organizationId,
          performerId:state.editExpense.performerId } : {})
      };
    }

    function ambiguous(error) { return Boolean(error?.ambiguous || ['AMBIGUOUS_RESULT', 'NETWORK_ERROR', 'TIMEOUT'].includes(error?.code)); }

    async function submitExpense(event) {
      event.preventDefault();
      if (state.expenseSaving || !elements.dialog.open) return;
      if (state.expenseScopeKey !== state.scopeKey || state.editExpense && state.editExpense.organizationId !== state.data?.organizationId) {
        elements.formError.textContent = 'Период или кабинет изменился. Откройте расход снова.'; elements.formError.hidden = false; return;
      }
      const payload = expensePayload(); state.requestId = payload.requestId;
      if (!payload.categoryId || !payload.paymentAccountId || !payload.amountMinor || !/^\d{4}-\d{2}-\d{2}$/.test(payload.occurredOn)) {
        elements.formError.textContent = 'Проверьте категорию, счёт списания, дату и сумму расхода.'; elements.formError.hidden = false; return;
      }
      if (state.expenseAttempt && JSON.stringify(state.expenseAttempt) !== JSON.stringify(payload)) {
        elements.formError.textContent = 'Сначала повторите сохранение с прежними значениями: результат прошлого запроса ещё не подтверждён.';
        elements.formError.hidden = false; return;
      }
      const editing = Boolean(state.editExpense), expectedScope = state.scopeKey;
      state.expenseSaving = true;
      find('[data-finance-close]').disabled = true; find('[data-finance-cancel]').disabled = true;
      elements.submit.disabled = true; elements.submit.textContent = 'Сохраняем\u2026'; elements.formError.hidden = true;
      try {
        await (editing ? adapter.updateExpense(payload) : adapter.createExpense(payload));
        state.expenseSaving = false; state.expenseAttempt = null; state.requestId = '';
        const back = state.expenseReturn; state.expenseReturn = null; elements.form.reset(); closeExpense({ saved:true });
        if (state.destroyed || expectedScope !== state.scopeKey) return;
        onNotice(editing ? 'Расход изменён' : 'Расход добавлен'); await load({ quiet:true });
        if (back && back.scope === state.scopeKey && !elements.dialog.open) openDetail(back.kind, back.trigger);
      } catch (error) {
        if (state.destroyed || expectedScope !== state.scopeKey) return;
        if (ambiguous(error)) {
          state.expenseAttempt = { ...payload };
          let found = null;
          const findRequest = editing ? adapter.findExpenseEditByRequestId : adapter.findExpenseByRequestId;
          if (typeof findRequest === 'function') {
            try { found = await findRequest(payload.requestId); } catch (_) { found = null; }
          }
          if (state.destroyed || expectedScope !== state.scopeKey) return;
          if (found) {
            state.expenseSaving = false; state.expenseAttempt = null; state.requestId = ''; elements.form.reset();
            const back = state.expenseReturn; state.expenseReturn = null; closeExpense({ saved:true });
            if (state.destroyed || expectedScope !== state.scopeKey) return;
            onNotice('Расход уже сохранён'); await load({ quiet:true });
            if (back && back.scope === state.scopeKey && !elements.dialog.open) openDetail(back.kind, back.trigger);
          } else {
            elements.formError.textContent = 'Не удалось подтвердить результат. Повтор использует тот же номер запроса и не создаст дубль.' + (editing ? ' Если закроете окно, проверьте расход в журнале.' : ''); elements.formError.hidden = false;
          }
        } else {
          state.expenseAttempt = null;
          elements.formError.textContent = text(error?.userMessage, 'Не удалось сохранить расход. Данные сохранены в форме.'); elements.formError.hidden = false;
        }
      } finally {
        state.expenseSaving = false;
        const holdCreate = Boolean(state.expenseAttempt && !state.editExpense);
        find('[data-finance-close]').disabled = holdCreate; find('[data-finance-cancel]').disabled = holdCreate;
        elements.submit.disabled = !state.data?.expenseDirectory.length || !state.data?.paymentAccounts.length;
        elements.submit.textContent = state.expenseAttempt ? 'Повторить безопасно' : state.editExpense ? 'Сохранить изменения' : 'Добавить расход';
      }
    }

    async function loadMore() {
      if (state.operations.length > state.visibleOperations) { state.visibleOperations += 30; renderOperations(state.data?.financeEnabled); return; }
      if (!state.nextCursor || typeof adapter.readOperations !== 'function') return;
      elements.more.disabled = true; elements.more.textContent = 'Загружаем\u2026';
      try {
        const result = await adapter.readOperations({ period:state.period, masterId:state.master, cursor:state.nextCursor });
        const incoming = Array.isArray(result?.operations) ? result.operations.map(normalizeOperation).filter(Boolean) : [];
        const seen = new Set(state.operations.map(item => item.id).filter(Boolean));
        state.operations.push(...incoming.filter(item => !item.id || !seen.has(item.id)));
        state.visibleOperations = state.operations.length;
        state.nextCursor = text(result?.nextCursor); renderOperations();
      } catch (_) { onNotice('Не удалось загрузить следующие операции'); }
      finally { elements.more.disabled = false; elements.more.textContent = 'Показать ещё'; }
    }

    listen(root, 'click', event => {
      const button = event.target.closest('[data-finance-detail]');
      if (button) openDetail(button.dataset.financeDetail, button);
    });
    listen(find('[data-finance-detail-close]'), 'click', closeDetail);
    listen(detailDialog, 'click', event => { if (event.target === detailDialog) closeDetail(); });
    listen(detailDialog, 'close', () => {
      if(detailDialog.open || elements.dialog.open || state.detailScopeKey!==state.scopeKey)return;
      const trigger=state.detailTrigger, container=state.detailTriggerScope==='overview' ? overview : root;
      const current=trigger?.isConnected ? trigger : [...(container?.querySelectorAll('[data-finance-detail]') || [])]
        .find(button=>button.dataset.financeDetail===trigger?.dataset.financeDetail);
      if(current?.getClientRects().length){ current.focus({preventScroll:true}); restoreDetailPosition(); }
    });
    listen(elements.period, 'change', () => { state.period = elements.period.value; void load(); });
    listen(elements.master, 'change', () => { state.master = elements.master.value; void load(); });
    listen(elements.add, 'click', () => void openExpense()); listen(elements.emptyAction, 'click', () => void openExpense());
    listen(find('[data-finance-close]'), 'click', closeExpense); listen(find('[data-finance-cancel]'), 'click', closeExpense);
    listen(elements.form, 'submit', event => void submitExpense(event)); listen(elements.more, 'click', () => void loadMore());
    listen(elements.dialog, 'click', event => { if (event.target === elements.dialog) closeExpense(); });
    listen(elements.dialog, 'cancel', event => { event.preventDefault(); closeExpense(); });

    fillOptions(elements.period, optionRows(options.periods, PERIOD_FALLBACK), state.period);
    fillOptions(elements.master, optionRows(options.masters, MASTER_FALLBACK), state.master);
    const controller = {
      root,
      ready:load(),
      reload:() => load(),
      refreshVisits(visits) {
        if (!state.data) return;
        const updated = mergeVisitSnapshot(state.data, visits);
        if (updated !== state.data) render(updated);
      },
      setScope(scope) {
        const key = JSON.stringify(scope);
        if (key === state.scopeKey) return Promise.resolve();
        holdRefreshLayout();
        state.expensePreparation = null;
        state.expenseReturn = null; state.expenseAttempt = null;
        if (elements.dialog.open) elements.dialog.close();
        state.scopeKey = key; state.sharedScope = scope; state.period = scope.period; state.master = scope.masterId || '';
        state.data = null; state.operations = []; state.nextCursor = ''; state.readError = ''; elements.content.hidden = true;
        if (detailDialog.open) {
          find('[data-finance-detail-scope]').textContent = 'Проверяем выбранные данные';
          find('[data-finance-detail-body]').replaceChildren(createElement('p', 'finance-center__detail-note', 'Обновляем данные…'));
        }
        enableSharedScope(); root.querySelector('.finance-center__filters').hidden = true;
        const unavailable = normalizeDashboard({ available:false });
        renderSummary(root, unavailable); renderSummary(overview, unavailable); renderOverview(unavailable);
        if (refreshLayout.length) overview.querySelector('[data-finance-date-basis]').textContent = 'Обновляем данные…';
        return load();
      },
      openExpense,
      getState:() => ({ period:state.period, master:state.master, nextCursor:state.nextCursor, pendingRequestId:state.requestId }),
      destroy() {
        if (state.destroyed) return;
        state.destroyed = true; state.abort?.abort(); releaseRefreshLayout(); listeners.splice(0).forEach(remove => remove());
        closeDetail(); detailDialog.remove(); expenseDialog.remove(); overview?.remove();
        const visits = document.querySelector('#reportVisitOverview');
        if (typeof global.MinutaStatisticsAuditProvider?.restoreVisitOverview === 'function') {
          global.MinutaStatisticsAuditProvider.restoreVisitOverview();
        } else if (visits) {
          const command = visits.querySelector('#reportCommandCenter'), insight = visits.querySelector('.report-period-details');
          if (command) visits.before(command);
          if (insight) visits.before(insight);
          visits.remove();
        }
        root.closest('#analyticsView')?.classList.remove('report-financial-first');
        if (elements.dialog.open) closeExpense(); root.replaceChildren(); instances.delete(root);
      }
    };
    instances.set(root, controller);
    return controller;
  }

  function destroy(target) {
    if (target?.destroy && typeof target.destroy === 'function') target.destroy();
    else if (target instanceof Element) instances.get(target)?.destroy();
  }

  function confirmVisitPayment({ accounts = [], paymentMethod, today, defaultPaidOn = '', amountMinor, title = 'Проверить оплату', submitLabel = 'Провести оплату' }) {
    return new Promise(resolve => {
      const previousFocus = document.activeElement;
      const dialog = createElement('dialog', 'finance-center__dialog finance-center__payment-dialog');
      dialog.setAttribute('aria-label', title);
      const form = createElement('form', 'finance-center__payment-form');
      form.append(createElement('h3', '', title), createElement('p', '', `${formatRubles(amountMinor)} · ${paymentMethod === 'cash' ? 'Наличные' : 'Перевод'}`));
      const dateLabel = createElement('label', '', 'Дата оплаты'), date = createElement('input');
      date.type = 'date'; date.name = 'paidOn'; date.required = true; date.max = today; date.min = '2000-01-01'; date.value = defaultPaidOn;
      dateLabel.append(date);
      const accountLabel = createElement('label', '', 'Куда получены деньги'), account = createElement('select');
      account.name = 'destinationAccount'; account.required = true;
      const placeholder = createElement('option', '', 'Выберите счёт'); placeholder.value = ''; account.append(placeholder);
      for (const row of accounts.filter(row => row.type === (paymentMethod === 'cash' ? 'cash' : 'bank'))) {
        const option = createElement('option', '', row.name); option.value = row.id; account.append(option);
      }
      if (account.options.length === 2) account.selectedIndex = 1;
      accountLabel.append(account); form.append(dateLabel, accountLabel);
      form.append(createElement('p', 'finance-center__detail-note', 'Подтвердите дату оплаты.'));
      const submit = createElement('button', 'finance-center__submit', submitLabel); submit.type = 'submit';
      const cancel = createElement('button', 'finance-center__cancel', 'Отмена'); cancel.type = 'button';
      if (account.options.length === 1) { submit.disabled = true; form.append(createElement('p', 'finance-center__form-error', 'Добавьте активный счёт для этого способа оплаты.')); }
      form.append(submit, cancel); dialog.append(form); document.body.append(dialog);
      let settled = false;
      function finish(value) {
        if (settled) return; settled = true;
        if (dialog.open && typeof dialog.close === 'function') dialog.close();
        dialog.remove(); if (previousFocus?.isConnected) previousFocus.focus({ preventScroll:true }); resolve(value);
      }
      cancel.addEventListener('click', () => finish(null));
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
      dialog.addEventListener('close', () => finish(null));
      form.addEventListener('submit', event => {
        event.preventDefault(); if (!form.reportValidity()) return;
        finish({ paidOn:date.value, destinationAccount:account.value, requestId:requestUuid() });
      });
      if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
      date.focus();
    });
  }

  global.MinutaFinanceCenter = Object.freeze({ init, destroy, formatRubles, parseRubles, changeLabel, normalizeDashboard, mergeVisitSnapshot, receiptSeries, confirmVisitPayment });
})(globalThis);
