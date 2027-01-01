/* Presentation only: native inputs, validation and booking actions remain owned by provider.js. */
(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const text = (node, value) => { if (node && node.textContent !== value) node.textContent = value; };
  // Device-only presentation. Do not send this preference with profile edits or drafts.
  const lookKey = 'eldion-pro:booking-look:v1';
  let look = 'soft';
  try { if (localStorage.getItem(lookKey) === 'classic') look = 'classic'; }
  catch { /* Storage may be disabled in a private window. */ }

  const pickers = [];
  function applyLook(saved = true) {
    const dashboard = $('#dashboard');
    if (dashboard) dashboard.dataset.scheduleLook = look;
    for (const picker of pickers) {
      picker.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.bookingLook === look)));
      text(picker.querySelector('small'), saved
        ? 'Расписание и окно записи · на этом устройстве'
        : 'Хранилище недоступно. Выбор действует до перезагрузки.');
    }
  }
  function installLookPicker(form, id) {
    if (!form || document.getElementById(id)) return;
    const picker = document.createElement('div');
    picker.id = id;
    picker.innerHTML = `
      <div><strong id="${id}Title">Вид расписания</strong><small role="status"></small></div>
      <div role="group" aria-labelledby="${id}Title">
        <button type="button" data-booking-look="soft">Б++</button>
        <button type="button" data-booking-look="classic">Прежнее</button>
      </div>`;
    picker.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
      look = button.dataset.bookingLook;
      try { localStorage.setItem(lookKey, look); }
      catch { applyLook(false); return; }
      applyLook();
    }));
    pickers.push(picker);
    applyLook();
    form.insertBefore(picker, form.querySelector(':scope > #providerThemeDisclosure'));
  }
  installLookPicker($('#providerDisplayForm'), 'bookingLookPicker');

  const visitDate = new Intl.DateTimeFormat('ru-RU', { day:'numeric', month:'short', year:'numeric', timeZone:'UTC' });
  function visitSummary(count, iso) {
    if (!Number.isSafeInteger(count) || count <= 0) return '';
    const word = window.PrimeTimeClientRelationship?.visitWord(count);
    const summary = word ? count + ' ' + word : 'Визитов: ' + count;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return summary;
    const date = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(+date) || !date.toISOString().startsWith(iso)) return summary;
    return summary + ' · Последний ' + visitDate.format(date).replace(/\s+г\.$/, '');
  }

  function render(options) {
    const form = $('#newBookingForm');
    if (!form) return;
    // Keep an open draft stable, including a guest restored after workspace load.
    if (!form.dataset.bookingLook) form.dataset.bookingLook = look;
    const clientMode = options.mode === 'client';
    $('#bookingSheet').classList.toggle('new-booking-card', clientMode);
    $('#bookingSheet').classList.toggle('compact-selected-booking', clientMode && Boolean(options.selected));
    if (!clientMode) {
      if ($('#newBookingWhen')) $('#newBookingWhen').hidden = true;
      if ($('#newBookingDateTimeEditor')) $('#newBookingDateTimeEditor').hidden = false;
    }
    if ($('#newBookingSelectionSummary')) $('#newBookingSelectionSummary').hidden = !clientMode;
    if (!clientMode) return;
    if (!$('#newBookingSelectedClient')) {
      const selected = document.createElement('div');
      selected.id = 'newBookingSelectedClient';
      selected.innerHTML = '<span class="new-booking-selected-avatar"></span><span class="new-booking-selected-copy"><strong></strong><small></small><span class="new-booking-visit-history"></span></span><span class="new-booking-selected-actions"><button type="button">Изменить</button><button type="button" data-open-selected-client>Карточка и история</button></span>';
      $('#newBookingClientEntry').before(selected);
      selected.querySelector('button').addEventListener('click', () => {
        delete $('#newBookingClientFields').dataset.clientLookupState;
        selected.hidden = true;
        $('#bookingSheet').classList.remove('compact-selected-booking');
        $('#newBookingClientEntry').hidden = false;
        $('#newBookingName').focus();
        $('#newBookingName').select();
      });
      const hint = document.createElement('small');
      hint.className = 'new-booking-search-hint'; hint.textContent = 'Можно последние 4 цифры';
      $('.new-booking-name-field').after(hint);
      const meta = document.createElement('small'); meta.id = 'newBookingServiceMeta';
      $('#newBookingServiceOpenName').after(meta);
      const summary = document.createElement('div'); summary.id = 'newBookingSelectionSummary';
      summary.setAttribute('aria-live', 'polite'); summary.innerHTML = '<span></span><small></small>';
      $('#newBookingSubmit').before(summary);
      const when = document.createElement('button');
      when.type = 'button'; when.id = 'newBookingWhen';
      when.setAttribute('aria-controls', 'newBookingDateTimeEditor');
      when.innerHTML = '<span><small></small><span></span></span><em>Изменить</em>';
      $('#newBookingAdvanced').before(when);
      when.addEventListener('click', event => {
        const plan = window.PrimeTimeRepeatSeries?.current(form);
        if (Number($('#newBookingOccurrences')?.value || 1) > 1 && plan?.plan().length) {
          plan.open(); void plan.edit(0); return;
        }
        form.dataset.whenExpanded = String(form.dataset.whenExpanded !== 'true');
        const open = form.dataset.whenExpanded === 'true';
        $('#newBookingDateTimeEditor').hidden = !open;
        when.setAttribute('aria-expanded', String(open));
        text(when.querySelector('em'), open ? 'Готово' : 'Изменить');
        // A tap should keep the formatted day visible. Keyboard activation still enters the date field.
        if (open && (!form.dataset.quickVisit || !event.detail)) $('#newBookingDate').focus();
      });
      form.addEventListener('click', event => {
        if (event.target.closest('[data-new-booking-time]')) form.dataset.whenExpanded = 'false';
      }, true);
    }
    $('#newBookingName').placeholder = 'Имя или телефон';
    const selected = $('#newBookingSelectedClient');
    selected.hidden = !options.selected;
    const hasCount = options.selected && Number.isSafeInteger(options.visitCount) && options.visitCount >= 0;
    selected.toggleAttribute('data-visit-count', Boolean(hasCount));
    text(selected.querySelector('.new-booking-visit-history'), hasCount ? visitSummary(options.visitCount, options.lastVisit) : '');
    $('#newBookingClientEntry').hidden = Boolean(options.selected);
    selected.querySelector('[data-open-selected-client]').hidden = !options.clientExists;
    if (options.selected) {
      text(selected.querySelector('strong'), options.name);
      text(selected.querySelector('.new-booking-selected-copy small'), options.phone);
      const avatar = selected.querySelector('.new-booking-selected-avatar');
      if (avatar.innerHTML !== options.avatar) avatar.innerHTML = options.avatar;
      // The framed avatar otherwise announces the same count a second time.
      if (hasCount) avatar.setAttribute('aria-hidden', 'true');
      else avatar.removeAttribute('aria-hidden');
    }
    const serviceMeta = `${options.duration} мин · ${options.price}`;
    text($('#newBookingServiceMeta'), serviceMeta);
    $('#newBookingServiceLabel').hidden = Boolean(options.repeat);
    const repeatPreview = $('#repeatVisitPreview');
    if (options.repeat && repeatPreview) {
      $('#newBookingModeToggle').hidden = true;
      let details = $('#compactRepeatDetails');
      if (!details) {
        details = document.createElement('details'); details.id = 'compactRepeatDetails';
        const toggle = document.createElement('summary');
        toggle.innerHTML = '<small>Услуга</small><strong></strong><span></span><em>Состав и цена</em>';
        repeatPreview.before(details); details.append(toggle, repeatPreview);
      }
      const services = repeatPreview.querySelectorAll('.repeat-visit-row');
      const title = services[0]?.querySelector('strong')?.textContent || 'Повтор визита';
      text(details.querySelector('summary strong'), title + (services.length > 1 ? ` + ещё ${services.length - 1}` : ''));
      text(details.querySelector('summary>span'), serviceMeta);
    }
    const dateLabel = $('.new-booking-date-field>.sr-only');
    text(dateLabel, 'Дата');
    const summary = $('#newBookingSelectionSummary');
    const count = Number($('#newBookingOccurrences')?.value || 1);
    const first = count > 1 ? window.PrimeTimeRepeatSeries?.current(form)?.plan()[0] : null;
    const date = first?.date || options.date, time = first?.time || options.time;
    let when = date ? new Date(`${date}T12:00:00`).toLocaleDateString('ru-RU', {day:'numeric',month:'long'}) : 'Выберите дату';
    if (time) {
      const [hour, minute] = time.split(':').map(Number);
      const end = hour * 60 + minute + options.duration;
      when += ` · ${time}–${String(Math.floor(end / 60) % 24).padStart(2,'0')}:${String(end % 60).padStart(2,'0')}${end >= 1440 ? ' (+1 день)' : ''}`;
    } else when += ' · выберите время';
    text(summary.querySelector('span'), when);
    text(summary.querySelector('small'), serviceMeta);
    const compact = Boolean(options.selected);
    const whenButton = $('#newBookingWhen');
    // Historical payment and the offline flexible-time control must remain visible.
    const specialMode = $('#newBookingHistoricalPayment')?.hidden === false || $('#newBookingFlexibleEndField')?.hidden === false;
    whenButton.hidden = !compact || specialMode;
    const open = specialMode || !compact || !options.time || form.dataset.whenExpanded === 'true';
    $('#newBookingDateTimeEditor').hidden = !open;
    whenButton.setAttribute('aria-expanded', String(open));
    text(whenButton.querySelector('small'), count > 1 ? 'Первый визит' : 'Дата и время');
    text(whenButton.querySelector('span>span'), when);
    text(whenButton.querySelector('em'), open ? 'Готово' : 'Изменить');
    summary.querySelector('span').hidden = compact && Boolean(options.time) && !specialMode;
    summary.hidden = true;
    const extra = $('#newBookingAdvancedSummary');
    if (extra) {
      extra.classList.remove('sr-only');
      const visits = count === 1 ? '1 запись' : `${count} ${[2,3,4].includes(count % 10) && ![12,13,14].includes(count) ? 'визита' : count === 21 ? 'визит' : 'визитов'}`;
      const note = $('#newBookingNote')?.value.trim() ? 'есть пожелания · ' : '';
      const color = $('[name="newBookingColor"]:checked')?.value;
      text(extra, `${note}${visits} · ${!color || color === 'auto' ? 'цвет авто' : 'цвет выбран'}`);
    }
  }
  function clearPhoneError(phone) {
    const error = $('#newBookingError');
    if (phone && error?.textContent === 'Укажите полный номер телефона.') error.hidden = true;
  }
  window.PrimeTimeNewBookingCard = Object.freeze({ render, clearPhoneError, installLookPicker });
})();
