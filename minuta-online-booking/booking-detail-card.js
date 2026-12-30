/* Presentation only: keep the existing controls, form values and delegated actions. */
(() => {
  'use strict';
  const sharedSheet = document.getElementById('bookingSheet');
  if (sharedSheet) {
    let source, touch;
    document.addEventListener('click', event => {
      const trigger = event.target.closest?.('#newBookingButton,#mobileNewBookingButton,[data-edit-service],.sig-pencil,.profile-card-visit-open');
      if (trigger && sharedSheet.hidden) {
        source = trigger;
        touch = event.pointerType === 'touch' && trigger.matches('#newBookingButton,#mobileNewBookingButton')
          ? {x:event.clientX, y:event.clientY, time:event.timeStamp} : null;
        setTimeout(() => { if (sharedSheet.hidden) source = touch = null; }, 0);
      }
    }, true);
    sharedSheet.addEventListener('click', event => {
      const first = touch;
      touch = null;
      if (first && event.pointerType === 'touch' && event.target.matches('.booking-sheet-backdrop')
          && sharedSheet.classList.contains('new-booking-sheet')
          && event.timeStamp - first.time < 350 && Math.hypot(event.clientX-first.x,event.clientY-first.y) < 24) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
    new MutationObserver(() => {
      if (!sharedSheet.hidden) return;
      const trigger = source;
      source = touch = null;
      if (trigger?.isConnected && !document.querySelector('dialog[open]')
          && (document.activeElement === document.body || sharedSheet.contains(document.activeElement))) {
        trigger.focus({preventScroll:true});
      }
    }).observe(sharedSheet, {attributes:true,attributeFilter:['hidden']});
  }
  const paths = {
    send:'<path d="M21 3 3 10.5l7.5 3L13.5 21 21 3Zm0 0L10.5 13.5"/>',
    down:'<path d="m5 9 7 7 7-7"/>',
    pump:'<path d="M8.5 2.5h8l3 1.8M12 2.5v3.2M9.3 9V5.8h5.4V9M9 9h6a3 3 0 0 1 3 3v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20v-8a3 3 0 0 1 3-3Z"/><path d="M12 12.2s-2.1 2.6-2.1 3.9a2.1 2.1 0 0 0 4.2 0c0-1.3-2.1-3.9-2.1-3.9Z"/>',
    fields:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h.1M11 8h5M8 12h.1M11 12h5M8 16h.1M11 16h5"/>',
    history:'<path d="M3 4v5h5M3.3 8.6A9 9 0 1 1 3.4 15M12 7v5l3.5 2"/>',
    link:'<path d="M10 13.8a4.6 4.6 0 0 0 6.7.15l3-3a4.65 4.65 0 0 0-6.57-6.57l-1.6 1.6M14 10.2a4.6 4.6 0 0 0-6.7-.15l-3 3a4.65 4.65 0 0 0 6.57 6.57l1.6-1.6"/>',
    chevron:'<path d="m9 5 7 7-7 7"/>',
    message:'<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 10 10 0 0 1-4-.8L3 21l1.8-5.5a10 10 0 0 1-.8-4A8.5 8.5 0 1 1 21 11.5Z"/>',
    phone:'<path d="m7 3 3 5-2.5 2a15 15 0 0 0 6.5 6.5l2-2.5 5 3c.2 2.5-1.5 4-4 4C10 20 4 14 3 7c0-2.5 1.5-4.2 4-4Z"/>',
    layers:'<path d="m3 8 9-5 9 5-9 5-9-5Zm0 5 9 5 9-5M3 18l9 5 9-5"/>',
    card:'<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 10h18m-6 5h4"/>',
    tag:'<path d="M3 4h8l10 10-8 8L3 12V4Z"/><circle cx="7.5" cy="8" r=".8"/>',
    note:'<path d="M6 3h8l5 5v13H6V3Zm8 0v6h5M9 13h7m-7 4h5"/>',
    image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="2"/><path d="m3 17 6-6 5 5 3-3 4 4"/>',
    palette:'<path d="M12 3a9 9 0 1 0 0 18h1c2 0 3-2 1-3-1-.7-.5-2 1-2h2a5 5 0 0 0 4-5c0-4-4-8-9-8Z"/><path d="M7 9h.1M11 6h.1M16 8h.1M6 14h.1"/>',
    cloud:'<path d="M7 19a5 5 0 0 1-1-10 6 6 0 0 1 11-2 6 6 0 0 1 1 12H7Z"/>',
    trash:'<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
    check:'<path d="m5 12 4 4L19 6"/>'
  };
  function icon(name) {
    const host = document.createElement('span');
    host.innerHTML = `<svg class="detail-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.chevron}</svg>`;
    return host.firstElementChild;
  }
  function textElement(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }
  function detailRow(details, title, iconName, value) {
    if (!details) return;
    const summary = details.querySelector(':scope > summary');
    if (!summary) return;
    const copy = document.createElement('span');
    copy.className = 'detail-card-row-copy';
    copy.append(textElement('strong', '', title));
    if (value) {
      value.classList.add('detail-card-row-value');
      copy.append(value);
    }
    summary.replaceChildren(icon(iconName), copy, icon('chevron'));
    details.classList.add('detail-card-row');
    details.open = false;
  }
  function renderSync(paymentCopy, outcome) {
    if (!paymentCopy || !outcome) return;
    paymentCopy.querySelector('.detail-card-sync, .detail-card-automatic')?.remove();
    if (outcome._sync_pending) {
      const sync = textElement('span', 'detail-card-sync', '');
      const syncCopy = textElement('span', '', 'Сохранено на устройстве');
      const error = String(outcome._sync_error || '');
      const reason = /insufficient_inventory_stock/.test(error) ? 'Недостаточно материалов на складе. Проверьте остатки и нормы расхода.'
        : /manual_outcome_conflict/.test(error) ? 'На сервере другой результат. Проверьте его перед сохранением.'
        : /actual_duration_required/.test(error) ? 'Укажите фактическую длительность визита.'
        : /42501|access_denied|permission denied/i.test(error) ? 'Недостаточно прав для сохранения визита.'
        : /offline|failed to fetch|networkerror|timeout/i.test(error) ? 'Нет связи с сервером.'
        : error ? 'Сервер не подтвердил сохранение. Проверьте результат визита.' : '';
      syncCopy.append(textElement('span', '', 'Ожидает синхронизации'));
      if (reason) syncCopy.append(textElement('span', '', reason));
      sync.append(icon('cloud'), syncCopy);
      paymentCopy.append(sync);
    } else if (outcome.completion_source === 'auto') {
      paymentCopy.append(textElement('span', 'detail-card-automatic', 'Учтён автоматически'));
    }
  }
  function refreshSync(sheet, outcome) {
    resumeVisit?.(sheet);
    renderSync(sheet?.querySelector('.booking-outcome-disclosure .detail-card-row-copy'), outcome);
  }
  function render({ sheet, item, outcome, dateLabel, receivedLabel }) {
    if (!sheet || item?.is_imported_history) return;
    const content = sheet.querySelector('#bookingSheetContent');
    if (!content || !content.querySelector('.booking-repeat-actions')) return;
    sheet.classList.add('booking-sheet-reference');
    const find = selector => content.querySelector(selector);
    find('.booking-sheet-kicker').textContent = dateLabel;
    const status = find('.booking-detail-heading .booking-status');
    if (outcome.visit_status === 'completed' && item.status !== 'cancelled') {
      status.title = status.getAttribute('aria-label') || status.textContent;
      status.textContent = 'Состоялся';
      status.prepend(icon('check'));
      status.classList.add('detail-card-completed');
    }
    const awaiting = status.classList.contains('status-needs-result') && outcome.visit_status === 'scheduled';
    if (awaiting) {
      status.textContent = 'Визит не отмечен';
      status.removeAttribute('aria-label');
      status.removeAttribute('title');
    }
    const copy = find('.booking-sheet-client-copy');
    const profile = find('[data-open-client-profile]');
    const clientName = find('.booking-sheet-client-name > strong');
    if (profile && clientName) {
      profile.classList.remove('primary','secondary-button');
      profile.classList.add('detail-card-profile');
      profile.setAttribute('aria-label', `Открыть карточку клиента: ${item.client_name || 'Клиент'}`);
      profile.replaceChildren(clientName.cloneNode(true), icon('chevron'));
      clientName.replaceWith(profile);
    }
    const overview = find('.booking-client-overview');
    if (overview && copy) {
      const summary = overview.querySelector('summary');
      const facts = summary.querySelector('strong')?.textContent || '';
      copy.append(textElement('div', 'detail-card-client-facts', facts.replace(/^История клиента · /, '').replace(/ · Оплата неизвестна$/, '')));
      summary.replaceChildren(textElement('span', '', 'История посещений'), icon('chevron'));
      copy.append(overview);
    }
    const actions = find('.booking-repeat-actions');
    const message = find('[data-message-client]');
    if (message) {
      message.prepend(icon('send'));
      actions.prepend(message);
      const call = document.createElement('a');
      call.className = 'secondary-button detail-card-call';
      call.href = `tel:${String(item.client_phone || '').replace(/[^+\d]/g, '')}`;
      call.append(icon('phone'), document.createTextNode('Позвонить'));
      message.after(call);
    }
    const repeat = find('[data-repeat-booking]');
    if (repeat && !find('[data-booking-status="confirmed"]')) {
      repeat.classList.remove('secondary-button');
      repeat.classList.add('primary');
      if (message && find('[data-commerce-booking-sale]')) {
        actions.classList.add('detail-card-quick-actions');
        actions.prepend(repeat);
        message.setAttribute('aria-label', 'Написать клиенту');
        message.setAttribute('aria-haspopup','dialog');
        message.append(icon('down'));
        for (const node of message.childNodes) {
          if (node.nodeType === 3 && node.textContent.trim() === 'Написать клиенту') node.textContent = 'Написать';
        }
      }
    }
    const secondary = find('.booking-sheet-secondary');
    const services = find('.booking-session-summary');
    if (services) {
      services.classList.add('detail-card-services');
      const heading = services.querySelector('.booking-session-heading');
      const labels = heading.querySelector('div');
      const count = labels.querySelector('strong').textContent.split(' · ')[0];
      labels.replaceChildren(textElement('strong', '', 'Услуги'), textElement('span', 'detail-card-row-value', count));
      heading.prepend(icon('layers'));
      const editIcon = heading.querySelector('button .ui-icon');
      if (editIcon) editIcon.replaceWith(icon('chevron'));
    }
    const payment = find('.booking-outcome-disclosure');
    if (payment) {
      const state = outcome.visit_status === 'no_show' ? 'Клиент не пришёл'
        : awaiting ? 'Изменить оплату или отметить неявку'
        : outcome.visit_status !== 'completed' ? 'Запланирован'
        : outcome.payment_method === 'unpaid' ? 'Не оплачено'
        : `Получено ${receivedLabel} · ${{cash:'Наличные',transfer:'Перевод',card:'Карта'}[outcome.payment_method] || 'Оплата'}`;
      const value = textElement('span', '', state);
      detailRow(payment, 'Результат и оплата', 'card', value);
      const paymentCopy = payment.querySelector('.detail-card-row-copy');
      renderSync(paymentCopy, outcome);
      services ? services.after(payment) : secondary.prepend(payment);
    }
    const labels = find('.booking-labels-disclosure');
    const note = find('.booking-note-disclosure');
    const result = find('.booking-client-result-disclosure');
    const color = find('.booking-color-compact');
    detailRow(labels, 'Метки клиента', 'tag', labels?.querySelector('.booking-labels-summary'));
    detailRow(note, 'Заметка о клиенте', 'note', note?.querySelector('.booking-note-state'));
    detailRow(result, 'Фото и результат услуги', 'image', result?.querySelector('[data-booking-result-summary]'));
    const colorValue = color?.querySelector('summary > strong');
    if (colorValue && colorValue.textContent.trim() === 'Авто') colorValue.textContent = 'Автоматически';
    detailRow(color, 'Цвет записи', 'palette', colorValue);
    const extras = document.createElement('section');
    extras.className = 'detail-card-extras';
    extras.setAttribute('aria-label', 'Дополнительно');
    extras.append(textElement('h3', '', 'Дополнительно'));
    for (const row of [labels,note,result,color]) if (row) extras.append(row);
    secondary.append(extras);
    const conversation = find('[data-open-message-booking]');
    if (conversation) {
      const caption = textElement('span','detail-card-row-copy','');
      caption.append(textElement('strong','','Чат в Eldion'),
        textElement('span','detail-card-row-value','Открыть переписку'));
      conversation.classList.remove('primary','client-message-action');
      conversation.classList.add('detail-card-chat');
      conversation.replaceChildren(icon('message'),caption,icon('chevron'));
      extras.append(conversation);
    }
    for (const group of content.querySelectorAll('.booking-message-actions')) if (!group.children.length) group.remove();
    find('.booking-delete-action')?.prepend(icon('trash'));
  }
  // These rows reuse the native disclosures, listeners and role checks. Only read
  // a summary once its row approaches the viewport; never open a chat to count it.
  const plural = new Intl.PluralRules('ru-RU');
  function counted(n, one, few, many) {
    return n + ' ' + ({one,few}[plural.select(n)] || many);
  }
  async function result(request) {
    const {data,error} = await request;
    if (error || !data) throw Error('summary unavailable');
    return data;
  }
  async function chatSummary(db, org, item) {
    const code = item.booking_code;
    if (!/^MIN-[0-9A-F]{8,12}$/i.test(code)) return;
    const {items} = await result(db.rpc('list_minuta_provider_conversations_v162',{
      p_organization:org.id, p_query:code, p_limit:5
    }));
    const chat = items.find(row => row.kind === 'client' && row.booking_id === item.id);
    if (!chat) return !items.length ? 'Начать переписку' : null;
    const n = chat.unread_count;
    if (Number.isSafeInteger(n) && n > 0) return counted(n,'непрочитанное сообщение','непрочитанных сообщения','непрочитанных сообщений');
    return chat.last_sequence === 0 ? 'Начать переписку' : 'Открыть переписку';
  }
  async function linksSummary(db, org, item) {
    const data = await result(db.rpc('get_minuta_visit_links',{p_organization:org.id,p_booking:item.id}));
    if (data.organization_id !== org.id || data.booking_id !== item.id || !Array.isArray(data.visits)) return;
    if (data.stale) return 'Состав изменился · Проверить';
    if (!data.group_id) return 'Объединить для общего расчёта';
    if (!data.visits.some(row => row.id === item.id)) return;
    return counted(data.visits.length,'запись','записи','записей') + ' · Общий расчёт';
  }
  async function materialSummary(db, org, item, current) {
    const data = await result(db.rpc('visit_material_state',{p_booking:item.id}));
    if (!current() || data.booking !== item.id || data.organization !== org.id || !Array.isArray(data.items)) return;
    const actual = data.items.filter(row => row.actual > 0);
    const count = new Set(actual.map(row => row.id)).size;
    if (!count) {
      const planned = data.items.filter(row => row.actual == null && row.norm > 0).length;
      return planned ? 'По норме · ' + counted(planned,'материал','материала','материалов') : 'Не добавлены';
    }
    const label = counted(count,'материал','материала','материалов');
    // Only complete, authorized FIFO snapshots can support a cost. Subtract
    // returns. Never use a service price or a planned norm as a paid amount.
    const history = data.history;
    if (!history?.length || history.length > 100) return label;
    const deltas = new Map(history.map(row => [String(row.id),Number(row.delta)]));
    if (deltas.size !== history.length || [...deltas.keys()].some(id => !/^\d+$/.test(id))) return label;
    try {
      const snapshots = await result(db.from('inventory_movement_cost_snapshots')
        .select('organization_id,movement_id,total_cost_kopecks,cost_complete')
        .eq('organization_id',org.id).in('movement_id',[...deltas.keys()]));
      let total = 0;
      for (const row of snapshots) {
        const id = String(row.movement_id), delta = deltas.get(id);
        const cost = Number(row.total_cost_kopecks);
        if (row.organization_id !== org.id || !Number.isFinite(delta) || !delta || row.cost_complete !== true ||
            row.total_cost_kopecks == null || !Number.isSafeInteger(cost) || cost < 0) return label;
        deltas.delete(id);
        total -= Math.sign(delta) * cost;
      }
      if (!deltas.size && Number.isSafeInteger(total) && total >= 0)
        return label + ' · ' + (total / 100).toLocaleString('ru-RU',{maximumFractionDigits:2}) + ' ₽';
    } catch { /* Cost snapshots may be unavailable to this account. */ }
    return label;
  }
  async function historySummary(db,org,item) {
    const latest = q => result(q.limit(1));
    const [events,changes] = await Promise.all([
      latest(db.from('booking_events').select('occurred_at').eq('organization_id',org.id)
        .eq('booking_id',item.id).not('event_type','in','(booking_created_manual,booking_created_admin,booking_created_online)')
        .order('occurred_at',{ascending:false})),
      org.current_role === 'specialist' ? [] : latest(db.from('staff_schedule_audit_log').select('created_at')
        .eq('organization_id',org.id).eq('subject_id',item.id).eq('action','booking_substituted').order('created_at',{ascending:false}))
    ]);
    if (!events.length && !changes.length) return 'Изменений пока нет';
    const date = new Date(Math.max(Date.parse(events[0]?.occurred_at) || 0,Date.parse(changes[0]?.created_at) || 0));
    if (!date.getTime()) return;
    const zone = {timeZone:window.visitZone?.(item) || 'Europe/Samara'};
    const day = d => d.toLocaleDateString('ru-RU',zone);
    return 'Изменено ' + (day(date) === day(new Date()) ? 'сегодня' : day(date)) + ' в ' +
      date.toLocaleTimeString('ru-RU',{...zone,hour:'2-digit',minute:'2-digit'});
  }

  let clearVisit, resumeVisit;
  function reset() {
    clearVisit?.();
    clearVisit = resumeVisit = null;
  }
  function visit(root,item,db,org,ready) {
    const sheet = root.closest('#bookingSheet.booking-sheet-reference');
    if (!sheet || !org?.id || org.id !== item.organization_id || item.is_imported_history) return;
    const manager = ['owner','admin'].includes(org.current_role);
    const rows = new Map(), pending = new Set();
    const current = () => clearVisit === dispose && !sheet.hidden && sheet.dataset.bookingId === String(item.id) &&
      !item.is_offline && navigator.onLine && ready();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting && pending.has(entry.target)) {
        rows.get(entry.target)?.load();
      }
    },{root:sheet.querySelector('.booking-sheet-panel')});
    // A row may already be visible when synchronization finishes. Ask the
    // observer for fresh geometry, never start reads for hidden rows here.
    resumeVisit = target => {
      if (target !== sheet || !pending.size || !current()) return;
      observer.disconnect();
      for (const panel of pending) observer.observe(panel);
    };
    function dispose() {
      observer.disconnect();
      for (const [panel,row] of rows) {
        if (row.cleanup) row.cleanup();
        else panel.removeEventListener('toggle',row.refresh);
        row.value.textContent = row.fallback;
        row.value.classList.remove('detail-unread');
      }
    }
    clearVisit = dispose;
    function bind(selector,title,glyph,fallback,read) {
      const panel = root.querySelector(selector);
      if (!panel) return;
      const value = textElement('span','detail-card-row-value',fallback);
      if (title) detailRow(panel,title,glyph,value);
      else panel.querySelector('.detail-card-row-value').replaceWith(value);
      let token = 0;
      const load = async () => {
        if (!current() || !value.isConnected) return;
        pending.delete(panel);
        observer.unobserve(panel);
        const version = ++token;
        const valid = () => current() && version === token && value.isConnected;
        try {
          const label = await read(db,org,item,valid);
          if (!valid()) return;
          value.textContent = label || fallback;
          value.classList.toggle('detail-unread',read === chatSummary && /^\d/.test(label));
        } catch { if (valid()) value.textContent = fallback; }
        finally {
          if (clearVisit === dispose && version === token && value.isConnected && !current()) pending.add(panel);
        }
      };
      const refresh = () => { if (!panel.open) void load(); };
      rows.set(panel,{value,fallback,load,refresh});
      if (title) panel.addEventListener('toggle',refresh);
      pending.add(panel);
      observer.observe(panel);
    }
    bind('[data-open-message-booking]',null,null,'Открыть переписку',chatSummary);
    if (manager) bind('.visit-materials-panel','Материалы визита','pump','Посмотреть расход',materialSummary);
    bind('.visit-history-panel','История визита','history','Посмотреть изменения',historySummary);
    if (manager) bind('.visit-links-panel','Связанные записи','link','Проверить связи',linksSummary);
    const fields = root.querySelector('.visit-fields-panel');
    if (fields && ['owner','admin','specialist'].includes(org.current_role)) {
      const fallback = 'Открыть сведения';
      const value = textElement('span','detail-card-row-value',fallback);
      detailRow(fields,'Дополнительные сведения','fields',value);
      const read = fields.readVisit;
      if (!read) return;
      const valid = () => current() && value.isConnected;
      let inFlight;
      // The editor and the visible summary can request the same visit together.
      // Share only the pending read. Opening the editor later gets a fresh revision.
      fields.readVisit = () => {
        if (inFlight) return inFlight;
        if (valid()) {
          pending.delete(fields);
          observer.unobserve(fields);
        }
        inFlight = Promise.resolve(read()).then(info => {
          if (!info || !valid()) return info;
          const {definitions,values} = info;
          fields.hidden = definitions.length === 0;
          const update = answers => {
            if (!valid()) return;
            const count = definitions.filter(({id}) => {
              const answer = answers?.[id];
              return answer != null && String(answer).trim() !== '';
            }).length;
            value.textContent = `Заполнено ${count} из ${definitions.length}`;
          };
          if (!fields.hidden) {
            update(values);
            fields.onSaved = update;
          }
          return info;
        }).catch(error => {
          if (valid()) value.textContent = fallback;
          throw error;
        }).finally(() => {
          inFlight = null;
          if (clearVisit === dispose && value.isConnected && !current()) pending.add(fields);
        });
        return inFlight;
      };
      const load = () => {
        if (valid()) fields.readVisit().catch(() => {});
      };
      const cleanup = () => {
        fields.readVisit = read;
        delete fields.onSaved;
      };
      rows.set(fields,{value,fallback,load,cleanup});
      pending.add(fields);
      observer.observe(fields);
    }
  }
  window.PrimeTimeBookingDetailCard = Object.freeze({ render, refreshSync, visit, reset });
})();
