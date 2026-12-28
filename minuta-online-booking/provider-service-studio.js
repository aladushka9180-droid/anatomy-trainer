// The service wizard owns navigation and persistence. Keep its actual form, controls and listeners.
(() => {
  'use strict';
  const paths = {
    close:'M5 5l14 14m0-14L5 19', add:'M4 12h16M12 4v16', go:'m9 6 6 6-6 6',
    next:'M5 12h14m-6-6 6 6-6 6', down:'m6 9 6 6 6-6', check:'m4 13 5 5L20 6',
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
  const wave = `<svg class="ss-wave" viewBox="0 0 500 680" preserveAspectRatio="none" aria-hidden="true">${Array.from({length:32},(_,k) =>
    `<path d="M-30 ${210+k*11} C145 ${90+k*24} 318 ${765-k*13} 530 ${378-k*7}"/>`).join('')}</svg>`;

  // This ornament belongs to the editor. It is never used as a client photograph.
  function ornament(key, offset = 165) {
    const id = 'ss-art-'+key;
    return `<svg viewBox="0 0 400 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>
      <linearGradient id="${id}a" x2="1" y2=".45"><stop stop-color="#fae8ef"/><stop offset=".6" stop-color="#f6c9dd"/><stop offset="1" stop-color="#d094b8"/></linearGradient>
      <linearGradient id="${id}b" x1=".35" y1="0" x2=".5" y2="1"><stop stop-color="#ffeff7"/><stop offset=".63" stop-color="#eda5c6"/><stop offset="1" stop-color="#c675a1"/></linearGradient>
      <linearGradient id="${id}c" x1=".24" y1=".2" x2=".6" y2="1"><stop stop-color="#fff6f6"/><stop offset="1" stop-color="#f9c6d6"/></linearGradient>
      </defs>
      <path fill="url(#${id}a)" d="M0 0h400v160H0z"/>
      <path fill="url(#${id}b)" d="M-5 145Q90 144 216 18Q270 -32 350 -22C247 1 188 192 -5 172Z"/>
      <path fill="url(#${id}c)" d="M-10 110C98 173 177 148 258 74Q345 0 429 7V177H-10Z"/>
      <path fill="url(#${id}b)" d="M54 205 C241 175 327 39 416 87V209Z"/>
      ${Array.from({length:15},(_,n)=>`<path d="M-10 ${14+n*5} Q191 ${210+n*5} 410 ${50+n*5}" fill="none" stroke="#fff" stroke-width=".8" opacity=".6"/>`).join('')}
      <g transform="translate(${offset} 47) scale(2.15)" fill="#fff" opacity=".93">${mark.replace(/fill="[^"]+"/g,'')}</g>
      </svg>`;
  }

  const panel = `<div class="ss-preview">
    <h2 class="ss-caption">${icon('eye')}Как увидит клиент</h2>
    <div class="ss-tabs" role="group" aria-label="Режим предпросмотра">
      <button type="button" data-ss-tab="card" aria-pressed="true">${icon('panel')}Карточка</button>
      <button type="button" data-ss-tab="list" aria-pressed="false">${icon('list')}В списке</button>
    </div>
    <div class="ss-empty" hidden>
      <span class="ss-art">${ornament('empty')}</span><strong>Создайте карточку услуги</strong>
      <p>Добавьте фото или описание, чтобы клиент мог открыть «Подробнее».</p>
      <button type="button" data-ss-edit>${icon('add')}Оформить карточку</button>
    </div>
    <button type="button" class="ss-no-photo" data-ss-edit hidden>
      <span class="ss-art">${ornament('small')}</span>
      <span>Добавить фото<small>Клиент видит только текст</small></span>${icon('camera')}
    </button>
    <article class="ss-client" hidden>
      <img alt="" hidden>
      <div class="ss-copy">
        <small>Об услуге</small><h3></h3>
        <div class="ss-meta"><span></span><strong></strong></div>
        <p hidden></p><ul hidden></ul>
        <details class="ss-note" hidden><summary>Важно</summary><p></p></details>
      </div>
      <div class="ss-foot"><div class="ss-book" aria-disabled="true">Выбрать услугу ${icon('check')}</div></div>
    </article>
    <section class="ss-list" hidden>
      <small>Услуги</small>
      <div class="ss-row">
        <div><strong></strong><small></small></div><b></b>
        <button type="button" aria-label="Подробнее" title="Подробнее">${icon('next')}</button>
      </div>
      <p></p>
    </section>
    <div class="ss-lock">${icon('lock')}Только просмотр · без записи</div>
  </div>`;

  // Same distinction as client app.js: list uses hours, details use minutes and the provider name.
  function durationLabel(minutes) {
    if (minutes === 1) return 'Поминутная оплата';
    if (minutes < 60) return minutes + ' мин';
    const hours = Math.floor(minutes / 60);
    if (minutes % 60) return hours + ' ч ' + minutes % 60 + ' мин';
    return hours + (hours === 1 ? ' час' : hours < 5 ? ' часа' : ' часов');
  }

  function quickChoices(select) {
    // Retain the native select and its existing provider-selects trigger inside “Другое”.
    const label = select.closest('label');
    const group = document.createElement('div');
    group.className = 'ss-time';
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Длительность');
    label.before(group);
    group.innerHTML = '<span>Длительность</span><div class="ss-picks"></div>';
    const row = group.lastElementChild;
    const options = [30,60,90].map(minutes => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.ssMinutes = String(minutes);
      button.innerHTML = icon('check') + minutes + ' мин';
      button.onclick = () => {
        if (select.disabled || window.MinutaServicePresets.isCustomSaving()) return;
        select.value = button.dataset.ssMinutes;
        select.dispatchEvent(new Event('input',{bubbles:true}));
        select.dispatchEvent(new Event('change',{bubbles:true}));
      };
      row.append(button);
      return button;
    });
    if (label.firstChild?.nodeType === Node.TEXT_NODE) label.firstChild.remove();
    label.classList.add('ss-other');
    select.setAttribute('aria-label','Другая длительность');
    label.insertAdjacentHTML('beforeend',`<span aria-hidden="true"></span>${icon('down')}`);
    const value = label.querySelector(':scope > span[aria-hidden]');
    row.append(label);
    return () => {
      let other = true;
      for (const button of options) {
        const on = button.dataset.ssMinutes === select.value;
        if (on) other = false;
        button.disabled = select.disabled;
        button.setAttribute('aria-pressed', String(on));
      }
      label.classList.toggle('ss-picked', other);
      setText(value, other ? select.value + ' мин' : 'Другое');
    };
  }
  const instances = new WeakMap();
  const priceFormat = new Intl.NumberFormat('ru-RU');

  function setText(el, value) {
    if (el.textContent !== value) el.textContent = value;
  }

  function sheet(title) {
    const popup = document.createElement('dialog');
    popup.className = 'ss-popup';
    popup.id = 'serviceStudioPopup';
    popup.setAttribute('aria-label', title);
    popup.innerHTML = `<div class="ss-pophead"><h2>${title}</h2><button type="button" aria-label="Закрыть">${icon('close')}</button></div>`;
    popup.querySelector('button').onclick = () => popup.close();
    document.body.append(popup);
    popup.addEventListener('close', () => popup.remove(), { once:true });
    return popup;
  }

  // Edit a temporary copy. Closing with Escape must leave the saved draft, including the File, intact.
  function editCard(form, update) {
    const popup = sheet('Карточка для клиента');
    const original = form.querySelector('#createServicePhoto');
    const fields = [...form.querySelectorAll('#createServiceShortDescription, [data-create-service-highlight], #createServiceImportantNote')];
    const [description, first, second, third, note] = fields.map(field => {
      const copy = field.cloneNode(false);
      copy.removeAttribute('id');
      copy.removeAttribute('data-create-service-highlight');
      copy.value = field.value;
      if (field.placeholder) copy.setAttribute('aria-label', field.placeholder);
      return copy;
    });
    popup.insertAdjacentHTML('beforeend', `
      <label class="ss-upload"><img hidden alt="">${icon('camera')}
        <span><strong></strong><small>JPG, PNG или WebP до 12 МБ</small></span>
        <input aria-label="Выбрать фото" type="file"></label>
      <p class="ss-err" role="alert" hidden></p>
      <button type="button" class="ss-link ss-remove">Убрать фото</button>
      <label class="ss-desc">Короткое описание</label>
      <div class="ss-options"><button type="button" class="ss-link">${icon('add')}Особенности</button>
        <button type="button" class="ss-link">${icon('add')}Ограничения</button></div>
      <div class="ss-extras"><small>До трёх особенностей услуги</small></div>
      <label class="ss-caution">Что важно знать клиенту</label>
      <button type="button" class="ss-save">${icon('check')}Готово</button>`);
    const find = selector => popup.querySelector(selector);
    const count = document.createElement('small');
    const countDescription = () => setText(count, description.value.length+' / '+description.maxLength);
    countDescription();
    description.addEventListener('input', countDescription);
    find('.ss-desc').append(count, description);
    find('.ss-extras').append(first, second, third);
    find('.ss-caution').append(note);
    popup.querySelectorAll('.ss-options button').forEach((button, index) => {
      const area = find(index ? '.ss-caution' : '.ss-extras');
      const toggle = open => {
        area.hidden = !open;
        button.setAttribute('aria-expanded', String(open));
      };
      toggle([...area.querySelectorAll('input, textarea')].some(item => item.value.trim()));
      button.onclick = () => {
        toggle(area.hidden);
        if (!area.hidden) area.querySelector('input,textarea').focus();
      };
    });
    const picker = find('input[type=file]');
    const remove = find('.ss-remove');
    const picture = find('img');
    const error = find('.ss-err');
    const apply = find('.ss-save');
    picker.accept = original.accept;
    // Chromium shares the FileList by reference. A cancelled removal must not clear the original.
    if (original.files.length) {
      const transfer = new DataTransfer();
      transfer.items.add(original.files[0]);
      picker.files = transfer.files;
    }
    let url = '';
    function paintPhoto() {
      if (url) URL.revokeObjectURL(url);
      const file = picker.files[0];
      url = file ? URL.createObjectURL(file) : '';
      if (url) picture.src = url;
      else picture.removeAttribute('src');
      picture.hidden = remove.hidden = !file;
      find('.ss-upload svg').toggleAttribute('hidden', !!file);
      find('.ss-upload strong').textContent = file ? 'Заменить фото' : 'Добавить фото';
      error.hidden = true;
      apply.disabled = false;
    }
    paintPhoto();
    remove.onclick = () => { picker.value = ''; paintPhoto(); };
    const drop = find('.ss-upload');
    drop.ondragover = event => event.preventDefault();
    drop.ondrop = event => {
      event.preventDefault();
      const files = event.dataTransfer?.files;
      if (files?.length !== 1) return;
      picker.files = files;
      picker.dispatchEvent(new Event('change'));
    };
    picker.onchange = async () => {
      const file = picker.files[0];
      paintPhoto();
      if (!file) return;
      apply.disabled = true;
      try {
        if (!original.accept.split(',').includes(file.type) || file.size > 12*1024*1024) throw new Error();
        await picture.decode();
        if (picker.files[0] === file) apply.disabled = false;
      } catch {
        if (picker.files[0] !== file) return;
        error.textContent = 'Выберите изображение JPG, PNG или WebP до 12 МБ.';
        error.hidden = false;
      }
    };
    popup.addEventListener('close', () => { if (url) URL.revokeObjectURL(url); }, {once:true});
    apply.onclick = () => {
      [description, first, second, third, note].forEach((field, index) => { fields[index].value = field.value; });
      if (picker.files[0] !== original.files[0]) {
        original.files = picker.files;
        if (original.files.length) original.dispatchEvent(new Event('change', { bubbles:true }));
        else resetServicePublicCardPhotoPreview('create');
      }
      update();
      popup.close();
    };
    popup.showModal();
    return popup;
  }

  function build(dialog, form, submit) {
    const find = selector => form.querySelector(selector);
    const name = find('#serviceName');
    const price = find('#servicePrice');
    const duration = find('#serviceDuration');
    // Keep the selected value compact. The adjacent price label explains per-minute billing.
    const minuteOption = duration.querySelector('option[value="1"]');
    if (minuteOption) minuteOption.label = '1 мин';
    const source = find('#createServicePhotoPreviewImage');
    const editor = find('.service-public-card-editor');
    editor.hidden = true;
    const container = document.createElement('div');
    container.className = 'ss-layout';
    container.innerHTML = `
      <div class="ss-bar">
        <button type="button" data-service-presets-back class="ss-back" aria-label="Назад к выбору профессии">${icon('back')}<span>К выбору профессии</span></button>
        <div class="ss-brand">${logo}<span>Eldion <b>Pro</b></span></div>
        <button type="button" class="ss-x" data-close-service-presets aria-label="Закрыть">${icon('close')}</button>
      </div>
      <div class="ss-edit">
        <h2 id="servicePresetsTitle">Новая услуга</h2>
        <div class="ss-hero">
          <span class="ss-art">${ornament('hero',241)}</span><img alt="" hidden>
          <button type="button" class="ss-eye">${icon('eye')}Предпросмотр</button>
          <button type="button" class="ss-camera" aria-label="Редактировать фото">${icon('camera')}</button>
        </div>
        <div class="ss-main"></div>
      </div>
      <div class="ss-side">${wave}${panel}</div>`;
    container.querySelector('.ss-main').append(form);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'ss-card';
    card.innerHTML = `<img alt="" hidden><span class="ss-pic">${icon('pic')}</span>
      <span>Карточка для клиента<small></small></span>${icon('go')}`;
    editor.before(card);
    name.placeholder = 'Например, спортивный массаж';
    price.placeholder = '0';
    price.inputMode = 'numeric';
    const priceLabel = price.closest('label');
    if (priceLabel.firstChild?.nodeType === Node.TEXT_NODE) priceLabel.firstChild.remove();
    priceLabel.insertAdjacentHTML('afterbegin','<span class="ss-price-label"></span>');
    priceLabel.insertAdjacentHTML('beforeend','<span class="ss-amount" aria-hidden="true"></span><b aria-hidden="true">₽</b>');
    priceLabel.classList.add('ss-price');
    const syncDuration = quickChoices(duration);
    const toggle = find('#createServiceScheduleNameEnabled');
    toggle.setAttribute('role','switch');
    submit.setAttribute('form', form.id);
    submit.classList.add('ss-save');
    submit.insertAdjacentHTML('afterbegin',icon('add'));
    const rail = container.querySelector('.ss-side');
    const hero = container.querySelector('.ss-hero');
    const viewer = rail.querySelector('.ss-preview');
    const preview = viewer.querySelector('.ss-client');
    const listing = viewer.querySelector('.ss-list');
    const tabs = [...viewer.querySelectorAll('[data-ss-tab]')];
    const amount = find('.ss-amount');
    let hasCard = false;
    let showList = false;
    function switchView(list) {
      showList = list;
      for (const tab of tabs) tab.setAttribute('aria-pressed', String(list === (tab.dataset.ssTab === 'list')));
      listing.hidden = !list;
      preview.hidden = list || !hasCard;
      viewer.querySelector('.ss-empty').hidden = list || hasCard;
      viewer.querySelector('.ss-no-photo').hidden = list || !hasCard || !!source.dataset.objectUrl;
    }
    for (const tab of tabs) tab.onclick = () => switchView(tab.dataset.ssTab === 'list');
    listing.querySelector('button').onclick = () => { switchView(false); tabs[0].focus(); };
    function showPhoto(image) {
      const src = source.dataset.objectUrl;
      image.hidden = !src;
      if (!src) image.removeAttribute('src');
      else if (image.getAttribute('src') !== src) image.src = src;
    }
    function update() {
      syncDuration();
      const description = find('#createServiceShortDescription').value.trim();
      const items = [...form.querySelectorAll('[data-create-service-highlight]')].map(e=>e.value.trim()).filter(Boolean);
      const note = find('#createServiceImportantNote').value.trim();
      const hasPhoto = !!source.dataset.objectUrl;
      const parts = [hasPhoto && 'фото', description && 'описание', items.length && 'особенности', note && 'ограничения'].filter(Boolean).join(', ');
      setText(card.querySelector('small'), parts ? parts[0].toUpperCase()+parts.slice(1) : 'Добавьте фото или описание');
      hasCard = Boolean(parts);
      showPhoto(card.querySelector('img'));
      card.querySelector('.ss-pic').hidden = hasPhoto;
      showPhoto(hero.querySelector('img'));
      hero.classList.toggle('ss-with-photo',hasPhoto);
      showPhoto(preview.querySelector('img'));
      const title = (typeof window.serviceName === 'function' ? window.serviceName(name.value.trim()) : name.value.trim()) || 'Название услуги';
      setText(preview.querySelector('h3'), title);
      const copy = preview.querySelector('.ss-copy > p');
      copy.hidden = !description;
      setText(copy, description);
      const list = preview.querySelector('ul');
      list.hidden = !items.length;
      list.replaceChildren(...items.map(text => {
        const li = document.createElement('li'); li.textContent = text; return li;
      }));
      const caution = preview.querySelector('.ss-note');
      caution.hidden = !note;
      setText(caution.querySelector('p'), note);
      const perMinute = duration.value === '1';
      const number = price.value && price.validity.valid ? priceFormat.format(price.valueAsNumber) : '';
      setText(find('.ss-price-label'),perMinute ? 'Цена за минуту' : 'Цена');
      setText(amount, number);
      priceLabel.classList.toggle('ss-formatted', !!number);
      const total = (number || '—') + ' ₽' + (perMinute ? '/мин' : '');
      const provider = document.getElementById('sidebarName')?.textContent.trim();
      const master = !provider || provider.toLowerCase() === 'исполнитель' ? 'Мастер' : provider;
      const time = perMinute ? 'Поминутная оплата' : duration.value+' мин';
      setText(preview.querySelector('.ss-meta span'), time+' · '+master);
      setText(preview.querySelector('.ss-meta strong'), total);
      setText(listing.querySelector('.ss-row strong'), title);
      setText(listing.querySelector('.ss-row small'), durationLabel(Number(duration.value)));
      setText(listing.querySelector('b'), total);
      listing.querySelector('button').hidden = !hasCard;
      setText(listing.querySelector('p'), hasCard ? 'Клиент может открыть подробную карточку услуги.' :
        'Пока нет фото или описания, услуга отображается только в списке.');
      switchView(showList);
    }

    let popup;
    function closePreview() {
      if (viewer.parentElement === rail) return;
      rail.append(viewer);
      popup?.close();
      popup?.remove();
    }
    function openEditor() {
      if (window.MinutaServicePresets.isCustomSaving()) return;
      closePreview();
      popup = editCard(form, update);
    }
    card.onclick = openEditor;
    hero.querySelector('.ss-camera').onclick = openEditor;
    viewer.querySelectorAll('[data-ss-edit]').forEach(button => { button.onclick = openEditor; });
    hero.querySelector('.ss-eye').onclick = () => {
      update();
      popup = sheet('Как увидит клиент');
      popup.classList.add('ss-viewer');
      popup.append(viewer);
      popup.addEventListener('close', event => {
        if (event.target.contains(viewer)) rail.append(viewer);
      }, {once:true});
      popup.showModal();
    };
    function resetView() {
      closePreview();
      preview.querySelector('details').open = false;
      // A duplicate without public details is available in the service list only.
      switchView(!hasCard && !!name.value.trim() && !!price.value);
    }
    form.addEventListener('input',update);
    form.addEventListener('change',update);
    form.addEventListener('click', event => { if (event.target.closest('[data-service-default-duration]')) update(); });
    dialog.addEventListener('close', () => {
      closePreview();
      if (popup?.open) popup.close();
      popup = null;
      if (dialog.contains(form)) update();
    });
    return { container, update, resetView };
  }

  function mount(dialog, form, submit) {
    if (!instances.has(form)) instances.set(form, build(dialog, form, submit));
    const { container, update, resetView } = instances.get(form);
    container.querySelector('.ss-main').append(form);
    form.append(submit);
    dialog.replaceChildren(container);
    dialog.scrollTop = 0;
    // Duplicate fills price and default minutes synchronously after opening the form.
    queueMicrotask(() => {
      if (dialog.open && dialog.contains(form)) { update(); resetView(); }
    });
    update();
  }

  window.MinutaServiceStudio = Object.freeze({mount});
})();
