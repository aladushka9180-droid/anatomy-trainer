// The service wizard owns navigation and persistence. Keep its actual form, controls and listeners.
(() => {
  'use strict';
  const paths = {
    edit:'m4 16 12-12a2.83 2.83 0 0 1 4 4L8 20l-5 1ZM14 6l4 4',
    trash:'M3 6h18M9 6V3h6v3M5 6l1 14q0 2 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7',
    info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 8h.01',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
    close:'M5 5l14 14m0-14L5 19', add:'M4 12h16M12 4v16', go:'m9 6 6 6-6 6',
    down:'m6 9 6 6 6-6', check:'m4 13 5 5L20 6',
    back:'M20 12H4m7-7-7 7 7 7',
    panel:'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3ZM3 10h18M8 15h7',
    list:'M8 6h12M8 12h12M8 18h12M3 6h.6M3 12h.6M3 18h.6',
    lock:'M7 10V7a5 5 0 0 1 10 0v3M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM12 14v3',
    eye:'M2 12Q12 -3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    camera:'M5 7h2l2-3h6l2 3h2q3 0 3 3v7q0 3-3 3H5q-3 0-3-3v-7q0-3 3-3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    pic:'M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4ZM4 17l4-4q1-1 2 0l2 2 4-4q1-1 2 0l3 3M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0'
  };
  const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  const mark = `<path fill="#d53e79" d="M1 17C1 7 11 1 22 2L30 2C27 9 22 11 15 11Q9 11 7 20L5 25Q1 23 1 17Z"/><path fill="#f589b3" d="M7 23Q9 13 17 13H27Q25 20 17 20H13Q9 20 7 23Z"/><path fill="#a22158" d="M6 26Q10 22 16 22H30Q25 31 16 30Q10 30 6 26Z"/>`;
  const logo = `<svg viewBox="0 0 32 32" aria-hidden="true">${mark}</svg>`;

  const instances = new WeakMap();
  const format = new Intl.NumberFormat('ru-RU');
  const saving = () => window.MinutaServicePresets.isCustomSaving();
  const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  const titleOf = name => typeof window.serviceName === 'function' ? window.serviceName(name) : name;

  function durationLabel(minutes) {
    if (minutes === 1) return 'Поминутная оплата';
    if (minutes < 60) return minutes + ' мин';
    const hours = Math.floor(minutes / 60);
    if (minutes % 60) return hours + ' ч ' + minutes % 60 + ' мин';
    return hours + (hours === 1 ? ' час' : hours < 5 ? ' часа' : ' часов');
  }

  // The existing save path reads 1 for billing by minute, and a separate booking length.
  function setupTiming(form, select, price) {
    const usual = form.querySelector('#serviceDefaultDuration');
    const holder = form.querySelector('#serviceDefaultDurationField');
    const fixed = select.closest('label');
    const block = document.createElement('div');
    fixed.before(block);
    block.className = 'ss-timing';
    block.innerHTML = `<div class="ss-field">Оплата
      <div class="ss-segment" role="group" aria-label="Оплата">
        <button type="button" data-rate="fixed">Фиксированная</button>
        <button type="button" data-rate="minute">За минуту</button>
      </div>
    </div>
    <div class="ss-field ss-time" role="group" aria-labelledby="studioDurationLabel">
      <span id="studioDurationLabel"></span>
      <div class="ss-picks">${[30,60,90].map(n =>
        `<button type="button" data-ss-minutes="${n}">${icon('check')}${n} мин</button>`).join('')}</div>
    </div>`;
    const row = block.querySelector('.ss-picks');
    const rates = [...block.querySelectorAll('[data-rate]')];
    const buttons = [...row.querySelectorAll('button')];
    const custom = document.createElement('label');
    const menu = document.createElement('select');
    menu.className = 'ss-usual-menu';
    menu.add(new Option('Указать минуты','custom'));
    menu.add(new Option('1 мин','1'));
    for (const option of [...select.options]) {
      if (option.value !== '1') menu.add(new Option(option.text,option.value));
    }
    menu.add(new Option('45 мин','45'),menu.querySelector('option[value="60"]'));
    custom.append(menu);
    select.querySelector('option[value="1"]').hidden = true;
    if (!select.querySelector('option[value="45"]')) select.add(new Option('45 мин','45'),select.querySelector('option[value="60"]'));
    if (fixed.firstChild?.nodeType === Node.TEXT_NODE) fixed.firstChild.remove();
    [fixed,custom].forEach((label,i) => {
      label.className = 'ss-other';
      label.querySelector('select').setAttribute('aria-label', i ? 'Обычная длительность' : 'Другая длительность');
      label.insertAdjacentHTML('beforeend',`<span aria-hidden="true"></span>${icon('down')}`);
      row.append(label);
    });
    block.lastElementChild.append(holder);
    usual.setAttribute('aria-label','Обычная длительность в минутах');
    usual.insertAdjacentHTML('afterend','<span>мин</span>');
    const isMinute = () => select.value === '1';
    const prices = { fixed:'', minute:'' };
    let fixedTime = '60';
    let editing = false;
    form.addEventListener('reset', () => {
      fixedTime = '60';
      prices.fixed = prices.minute = '';
      editing = false;
    });
    function change(target, value) {
      target.value = value;
      target.dispatchEvent(new Event('input',{bubbles:true}));
      target.dispatchEvent(new Event('change',{bubbles:true}));
    }
    for (const button of rates) button.onclick = () => {
      const minute = button.dataset.rate === 'minute';
      if (saving() || select.disabled || minute === isMinute()) return;
      if (!minute) prices.minute = price.value;
      else {
        prices.fixed = price.value;
        fixedTime = select.value;
      }
      editing = false;
      price.value = prices[button.dataset.rate];
      change(select,minute ? '1' : fixedTime);
    };
    for (const button of buttons) button.onclick = () => {
      if (saving() || select.disabled) return;
      editing = false;
      change(isMinute() ? usual : select, button.dataset.ssMinutes);
    };
    menu.onchange = () => {
      if (saving()) return;
      editing = menu.value === 'custom';
      if (editing) {
        holder.classList.add('ss-custom');
        usual.focus();
        usual.select();
      } else change(usual, menu.value);
    };
    return () => {
      const minute = isMinute();
      const value = minute ? usual.value : select.value;
      const quick = buttons.some(b=>b.dataset.ssMinutes === value);
      usual.disabled = !minute;
      fixed.hidden = minute;
      custom.hidden = !minute;
      text(block.querySelector('#studioDurationLabel'), minute ? 'Обычная длительность' : 'Длительность');
      for (const button of rates) button.setAttribute('aria-pressed', String((button.dataset.rate === 'minute') === minute));
      for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.ssMinutes === value));
      const label = minute ? custom : fixed;
      label.classList.toggle('ss-picked', !quick);
      text(label.querySelector(':scope > span[aria-hidden]'),quick || !value ? 'Другое' : value+' мин');
      if (minute) {
        const preset = [...menu.options].some(o=>o.value === value);
        // A typed duration stays editable even when it matches an offered interval.
        const active = editing || !preset;
        holder.classList.toggle('ss-custom',active);
        const selected = active ? 'custom' : value;
        if (menu.value !== selected) menu.value = selected;
      }
    };
  }

  // Use temporary controls until Done. Esc, Back and Cancel never modify the original FileList.
  function editCard(form, area, update, finish) {
    const original = form.querySelector('#createServicePhoto');
    const description = form.querySelector('#createServiceShortDescription');
    const note = form.querySelector('#createServiceImportantNote');
    const fields = [...form.querySelectorAll('[data-create-service-highlight]')];
    const find = selector => area.querySelector(selector);
    area.innerHTML = `
      <div class="ss-upload">
        <div class="ss-crop">${icon('pic')}<img alt="Фотография услуги" hidden></div>
        <div class="ss-tools">
          <button type="button" class="ss-replace">${icon('camera')}<span></span></button>
          <button type="button" class="ss-remove">${icon('trash')}Убрать фото</button>
          <small>JPG, PNG, WebP до 12 МБ</small>
        </div>
        <input type="file" aria-label="Выбрать фото" hidden>
      </div>
      <p class="ss-err" role="alert" hidden></p>
      <label class="ss-field ss-desc"><span class="ss-between">Короткое описание<small></small></span>
        <textarea rows="3" placeholder="Что входит в услугу и кому она подходит"></textarea>
      </label>
      <div class="ss-field"><div class="ss-between">Особенности<small class="ss-count"></small></div>
        <div class="ss-extras"></div>
        <button type="button" class="ss-link ss-extra">${icon('add')}Добавить особенность</button>
      </div>
      <div class="ss-caution">
        <button type="button" aria-controls="studioNote">${icon('info')}Ограничения и подготовка${icon('down')}</button>
        <textarea id="studioNote" rows="2" aria-label="Ограничения и подготовка" placeholder="Что стоит знать до записи"></textarea>
      </div>
      <div class="ss-actions">
        <button type="button" class="ss-cancel">Отмена</button>
        <button type="button" class="ss-save">${icon('check')}Готово</button>
      </div>`;
    const copy = find('.ss-desc textarea');
    const caution = find('.ss-caution textarea');
    const toggle = find('.ss-caution button');
    const add = find('.ss-extra');
    const extras = find('.ss-extras');
    const picker = find('input[type=file]');
    const remove = find('.ss-remove');
    const picture = find('img');
    const error = find('.ss-err');
    const apply = find('.ss-save');
    let url = '';
    let disposed = false;
    copy.maxLength = description.maxLength;
    copy.value = description.value;
    caution.maxLength = note.maxLength;
    caution.value = note.value;
    function toggleNote(on) {
      caution.hidden = !on;
      toggle.setAttribute('aria-expanded',String(on));
    }
    toggleNote(!!caution.value);
    toggle.onclick = () => {
      toggleNote(caution.hidden);
      if (!caution.hidden) caution.focus();
    };
    function refresh() {
      if (disposed) return;
      text(find('.ss-desc small'), copy.value.length+' / '+copy.maxLength);
      text(find('.ss-count'), extras.children.length+' из '+fields.length);
      add.hidden = extras.children.length >= fields.length;
      update();
    }
    function append(value) {
      const row = document.createElement('div');
      row.className = 'ss-point';
      row.innerHTML = `<input aria-label="Особенность" placeholder="Например, включает разминку">
        <button type="button" aria-label="Удалить особенность">${icon('trash')}</button>`;
      const input = row.querySelector('input');
      input.value = value;
      input.maxLength = fields[0].maxLength;
      row.querySelector('button').onclick = () => { row.remove(); refresh(); add.focus(); };
      extras.append(row);
      return input;
    }
    fields.forEach(field => { if (field.value) append(field.value); });
    add.onclick = () => {
      if (extras.children.length >= fields.length) return;
      const input = append('');
      refresh();
      input.focus();
    };
    area.oninput = event => { if (event.target !== picker) refresh(); };
    picker.accept = original.accept;
    if (original.files.length) {
      const transfer = new DataTransfer();
      transfer.items.add(original.files[0]);
      picker.files = transfer.files;
    }
    function paint() {
      if (url) URL.revokeObjectURL(url);
      const file = picker.files[0];
      url = file ? URL.createObjectURL(file) : '';
      if (url) picture.src = url;
      else picture.removeAttribute('src');
      picture.hidden = remove.hidden = !file;
      find('.ss-tools small').hidden = !!file;
      text(find('.ss-replace span'),file ? 'Заменить фото' : 'Добавить фото');
      error.hidden = true;
      apply.disabled = false;
    }
    paint();
    find('.ss-replace').onclick = () => picker.click();
    remove.onclick = () => { picker.value = ''; paint(); refresh(); };
    const drop = find('.ss-upload');
    drop.ondragover = e => e.preventDefault();
    drop.ondrop = e => {
      e.preventDefault();
      if (e.dataTransfer?.files.length !== 1) return;
      picker.files = e.dataTransfer.files;
      picker.dispatchEvent(new Event('change'));
    };
    picker.onchange = async () => {
      if (disposed) return;
      const file = picker.files[0];
      paint();
      if (!file) { refresh(); return; }
      apply.disabled = true;
      const current = url;
      try {
        if (!original.accept.split(',').includes(file.type) || file.size > 12*1024*1024) throw new Error();
        await picture.decode();
        if (disposed || url !== current) return;
        apply.disabled = false;
      } catch {
        if (disposed || url !== current) return;
        error.textContent = 'Выберите изображение JPG, PNG или WebP до 12 МБ.';
        error.hidden = false;
        picture.hidden = true;
      }
      refresh();
    };
    const values = () => ({
      description:copy.value, items:[...extras.querySelectorAll('input')].map(e=>e.value.trim()).filter(Boolean),
      note:caution.value, photo:apply.disabled ? '' : url
    });
    find('.ss-cancel').onclick = () => { if (!disposed) finish(); };
    apply.onclick = () => {
      if (disposed || saving() || apply.disabled) return;
      const result = values();
      description.value = result.description;
      note.value = result.note;
      fields.forEach((field,i) => { field.value = result.items[i] || ''; });
      if (picker.files[0] !== original.files[0]) {
        // The draft's FileList is cleared on disposal, so give the form its own list.
        const saved = new DataTransfer();
        if (picker.files.length) saved.items.add(picker.files[0]);
        original.files = saved.files;
        if (original.files.length) original.dispatchEvent(new Event('change', { bubbles:true }));
        else resetServicePublicCardPhotoPreview('create');
      }
      finish();
    };
    return { values, refresh, dispose() {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
      url = '';
      picker.value = '';
      picture.removeAttribute('src');
      drop.ondrop = picker.onchange = null;
      area.querySelectorAll('input,textarea').forEach(field => { field.value = ''; });
      area.querySelectorAll('button').forEach(button => { button.onclick = null; });
      area.oninput = null;
      area.replaceChildren();
    }};
  }

  const panel = `<div class="ss-preview">
    <h2 class="ss-caption">${icon('eye')}Как увидит клиент<button class="ss-round" type="button" aria-label="Закрыть предпросмотр">${icon('close')}</button></h2>
    <div class="ss-segment ss-tabs" role="group" aria-label="Режим предпросмотра">
      <button type="button" data-ss-tab="card">${icon('panel')}Карточка</button>
      <button type="button" data-ss-tab="list">${icon('list')}В списке</button>
    </div>
    <div class="ss-empty" hidden>${icon('pic')}<strong>Пока только в списке</strong>
      <p>Добавьте фото или описание, чтобы клиент мог открыть карточку.</p>
      <button class="ss-link" type="button">${icon('edit')}Оформить карточку</button>
    </div>
    <article class="ss-client" hidden>
      <img alt="Фото услуги" hidden>
      <div class="ss-copy">
        <h3></h3><div class="ss-meta"><span>${icon('clock')}<span></span></span><strong></strong></div>
        <p hidden></p><ul></ul><details hidden><summary>Важно знать</summary><p></p></details>
      </div>
      <div class="ss-book" aria-disabled="true">Выбрать услугу ${icon('check')}</div>
    </article>
    <article class="ss-list" hidden><h3>Услуги</h3>
      <div class="ss-row ss-line"><div><strong></strong><small></small></div><b></b>
        <button type="button" aria-label="Подробнее">${icon('go')}</button>
      </div>
    </article>
    <div class="ss-hint">${icon('lock')}Только просмотр · без записи</div>
  </div>`;

  function setImage(el, url) {
    el.hidden = !url;
    if (!url) el.removeAttribute('src');
    else if (el.getAttribute('src') !== url) el.src = url;
  }

  function renderListContext(row, owner) {
    row.parentElement.querySelectorAll('.ss-neighbor').forEach(el=>el.remove());
    if (!owner || typeof ownServices === 'undefined' || !Array.isArray(ownServices)) return;
    const items = ownServices.filter(item=>item.active && item.performer_id === owner).slice(0,2);
    items.forEach((item,i) => {
      const line = document.createElement('div');
      line.className = 'ss-line ss-neighbor';
      line.innerHTML = `<div><strong></strong><small></small></div><b></b>${icon('go')}`;
      text(line.querySelector('strong'), titleOf(item.name));
      text(line.querySelector('small'), durationLabel(Number(item.duration_minutes)));
      text(line.querySelector('b'), format.format(item.price_rub)+(Number(item.duration_minutes)===1?' ₽/мин':' ₽'));
      if (i) row.after(line);
      else row.before(line);
    });
  }

  function build(dialog, form, submit) {
    const find = selector => form.querySelector(selector);
    const name = find('#serviceName');
    const duration = find('#serviceDuration');
    const usual = find('#serviceDefaultDuration');
    const price = find('#servicePrice');
    const source = find('#createServicePhotoPreviewImage');
    const original = find('.service-public-card-editor');
    original.hidden = true;
    const container = document.createElement('div');
    const get = selector => container.querySelector(selector);
    container.className = 'ss-layout';
    container.innerHTML = `
      <div class="ss-bar">
        <button type="button" class="ss-back" aria-label="Назад к выбору профессии" data-service-presets-back>${icon('back')}<span>К выбору профессии</span></button>
        <div class="ss-brand">${logo}<span>Eldion <b>Pro</b></span></div>
        <button type="button" class="ss-x ss-round" data-close-service-presets aria-label="Закрыть">${icon('close')}</button>
      </div>
      <div class="ss-edit">
        <div class="ss-heading">
          <h2 id="servicePresetsTitle">Новая услуга</h2>
          <button type="button" class="ss-eye ss-link">${icon('eye')}Просмотр</button>
        </div>
        <div class="ss-editor" hidden></div>
      </div>
      <div class="ss-side">${panel}</div>`;
    const area = get('.ss-editor');
    const rail = get('.ss-side');
    const viewer = get('.ss-preview');
    const view = selector => viewer.querySelector(selector);
    const tabs = [...viewer.querySelectorAll('[data-ss-tab]')];
    const row = view('.ss-row');
    const back = get('.ss-back');
    const title = get('#servicePresetsTitle');
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'ss-card';
    card.innerHTML = `<span class="ss-tile">${icon('pic')}<img alt="" hidden></span>
      <span class="ss-card-text"><strong>Карточка услуги</strong><small></small></span>${icon('edit')}`;
    original.before(card);
    name.placeholder = 'Например, спортивный массаж';
    price.placeholder = '0';
    price.inputMode = 'numeric';
    const priceLabel = price.closest('label');
    if (priceLabel.firstChild?.nodeType === Node.TEXT_NODE) priceLabel.firstChild.remove();
    priceLabel.classList.add('ss-price','ss-field');
    priceLabel.insertAdjacentHTML('afterbegin','<span class="ss-price-label"></span>');
    priceLabel.insertAdjacentHTML('beforeend','<span class="ss-amount" aria-hidden="true"></span><b aria-hidden="true"></b>');
    priceLabel.insertAdjacentHTML('afterend','<div class="ss-estimate" aria-live="polite" hidden></div>');
    name.closest('label').classList.add('ss-field');
    find('#createServiceScheduleName').closest('label').classList.add('ss-field');
    find('#createServiceScheduleNameEnabled').setAttribute('role','switch');
    const syncDuration = setupTiming(form, duration, price);
    const actions = document.createElement('div');
    actions.className = 'ss-actions';
    form.append(actions);
    submit.setAttribute('form',form.id);
    submit.classList.add('ss-save');
    submit.insertAdjacentHTML('afterbegin',icon('add'));
    actions.append(submit);
    let draft, popup, scroll = 0, list = false, hasCard = false, revision = 0;
    function switchView(next) {
      list = next;
      for (const tab of tabs) tab.setAttribute('aria-pressed', String(list === (tab.dataset.ssTab === 'list')));
      view('.ss-list').hidden = !list;
      view('.ss-client').hidden = list || !hasCard;
      view('.ss-empty').hidden = list || hasCard;
      view('.ss-empty button').hidden = !!draft;
      row.querySelector('button').hidden = !hasCard;
    }
    for (const tab of tabs) tab.onclick = () => switchView(tab.dataset.ssTab === 'list');
    row.querySelector('button').onclick = () => { switchView(false); tabs[0].focus(); };
    function update() {
      syncDuration();
      const { description, items, note, photo } = draft ? draft.values() : {
        description:find('#createServiceShortDescription').value,
        items:[...form.querySelectorAll('[data-create-service-highlight]')].map(e=>e.value.trim()).filter(Boolean),
        note:find('#createServiceImportantNote').value, photo:source.dataset.objectUrl
      };
      hasCard = !!(photo || description.trim() || items.length || note.trim());
      if (!draft) {
        setImage(card.querySelector('img'),photo);
        card.classList.toggle('ss-empty-tile',!photo);
        text(card.querySelector('small'), hasCard ? 'Что увидит клиент при записи' : 'Добавить фото или описание');
      }
      setImage(view('.ss-client img'),photo);
      const service = titleOf(name.value.trim()) || 'Название услуги';
      text(view('.ss-copy h3'),service);
      const copy = view('.ss-copy > p');
      copy.hidden = !description.trim();
      text(copy,description.trim());
      view('.ss-copy ul').replaceChildren(...items.map(item => {
        const li = document.createElement('li');
        li.innerHTML = icon('check');
        li.append(document.createTextNode(item));
        return li;
      }));
      view('details').hidden = !note.trim();
      text(view('details p'),note.trim());
      const minute = duration.value === '1';
      const amount = price.value && price.validity.valid ? format.format(price.valueAsNumber) : '';
      text(find('.ss-price-label'),minute ? 'Цена за минуту' : 'Цена');
      text(find('.ss-price b'),minute ? '₽/мин' : '₽');
      text(find('.ss-amount'),amount);
      priceLabel.classList.toggle('ss-formatted',!!amount);
      const estimate = find('.ss-estimate');
      estimate.hidden = !minute || !amount || !usual.value || !usual.validity.valid;
      if (!estimate.hidden) text(estimate,usual.value+' мин × '+amount+' ₽ = '+format.format(usual.valueAsNumber*price.valueAsNumber)+' ₽');
      const total = (amount || '—')+(minute ? ' ₽/мин' : ' ₽');
      const provider = document.getElementById('sidebarName')?.textContent.trim();
      const master = !provider || provider.toLowerCase() === 'исполнитель' ? 'Мастер' : provider;
      text(view('.ss-meta span span'), (minute?'Поминутно':duration.value+' мин')+' · '+master);
      text(view('.ss-meta strong'), total);
      text(row.querySelector('strong'),service);
      text(row.querySelector('small'),durationLabel(Number(duration.value)));
      text(row.querySelector('b'),total);
      switchView(list);
    }

    function restoreViewer() {
      rail.append(viewer);
      popup?.remove();
      popup = null;
    }
    function closePreview() {
      if (!popup) return;
      popup.close();
      restoreViewer();
    }
    get('.ss-eye').onclick = () => {
      if (popup || saving()) return;
      update();
      const sheet = document.createElement('dialog');
      popup = sheet;
      sheet.id = 'serviceStudioPopup';
      sheet.className = 'ss-popup';
      sheet.setAttribute('aria-label','Как увидит клиент');
      document.body.append(sheet);
      sheet.append(viewer);
      sheet.addEventListener('close', () => { if (popup === sheet) restoreViewer(); }, {once:true});
      sheet.showModal();
    };
    view('.ss-caption button').onclick = closePreview;
    function setEditor(active) {
      area.hidden = !active;
      form.hidden = active;
      container.classList.toggle('ss-editing',active);
      text(title,active ? 'Карточка услуги' : 'Новая услуга');
      back.setAttribute('aria-label',active ? 'К услуге' : 'Назад к выбору профессии');
      text(back.querySelector('span'),active ? 'К услуге' : 'К выбору профессии');
    }
    function finish() {
      if (!draft) return;
      draft.dispose();
      draft = null;
      setEditor(false);
      update();
      dialog.scrollTop = scroll;
      card.focus({preventScroll:true});
    }
    function openEditor() {
      if (saving() || draft) return;
      closePreview();
      scroll = dialog.scrollTop;
      list = false;
      setEditor(true);
      draft = editCard(form,area,update,finish);
      draft.refresh();
      dialog.scrollTop = 0;
      back.focus({preventScroll:true});
    }
    card.onclick = openEditor;
    view('.ss-empty button').onclick = openEditor;
    for (const button of [back,get('.ss-x')]) button.onclick = event => {
      if (!draft) return;
      event.stopPropagation();
      finish();
    };
    dialog.addEventListener('cancel', event => {
      if (!draft) return;
      event.preventDefault();
      finish();
    });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      closePreview();
      if (draft) { draft.dispose(); draft = null; setEditor(false); }
      if (dialog.contains(form)) update();
    });
    form.addEventListener('input', e => { if (!e.target.matches('.ss-usual-menu')) update(); });
    form.addEventListener('change',update);
    function reset() {
      revision++;
      closePreview();
      if (draft) { draft.dispose(); draft = null; }
      if (form.querySelector('.ss-other [aria-expanded="true"]')) {
        document.querySelector('.pro-select-dialog[open] .pro-select-close')?.click();
      }
      setEditor(false);
      scroll = 0;
      list = false;
      delete form.dataset.ownerId;
      form.reset();
      if (source.dataset.objectUrl) URL.revokeObjectURL(source.dataset.objectUrl);
      source.removeAttribute('src');
      delete source.dataset.objectUrl;
      find('#createServicePhotoPreview').hidden = true;
      find('#serviceDefaultDurationField').hidden = true;
      usual.required = false;
      submit.disabled = false;
      const error = find('#serviceError');
      error.hidden = true;
      error.textContent = '';
      find('[data-service-schedule-name-setting]').renderServiceScheduleName?.();
      row.parentElement.querySelectorAll('.ss-neighbor').forEach(el => el.remove());
      view('details').open = false;
      update();
      text(view('.ss-meta span span'),'');
      text(find('.ss-estimate'),'');
    }
    function mount() {
      const current = ++revision;
      if (draft) finish();
      area.before(form);
      dialog.replaceChildren(container);
      dialog.scrollTop = 0;
      view('details').open = false;
      renderListContext(row,form.dataset.ownerId);
      update();
      // Duplicate fills price and default minutes synchronously after opening the form.
      queueMicrotask(() => {
        if (revision !== current || !dialog.open || !dialog.contains(form)) return;
        update();
        switchView(!hasCard && !!name.value.trim() && !!price.value);
      });
    }
    return { mount, reset };
  }

  function mount(dialog, form, submit) {
    if (!instances.has(form)) instances.set(form, build(dialog, form, submit));
    instances.get(form).mount();
  }

  window.MinutaServiceStudio = Object.freeze({mount, reset:form => instances.get(form)?.reset()});
})();
