// The service wizard owns navigation and persistence. Keep its actual form, controls and listeners.
(() => {
  'use strict';
  const paths = {
    close:'M5 5l14 14m0-14L5 19', add:'M4 12h16M12 4v16', go:'m9 6 6 6-6 6',
    next:'M5 12h14m-6-6 6 6-6 6', down:'m6 9 6 6 6-6', check:'m4 13 5 5L20 6',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
    eye:'M2 12Q12 -3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    camera:'M5 7h2l2-3h6l2 3h2q3 0 3 3v7q0 3-3 3H5q-3 0-3-3v-7q0-3 3-3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    pic:'M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4ZM4 17l4-4q1-1 2 0l2 2 4-4q1-1 2 0l3 3M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0'
  };
  const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  const logo = `<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#d53e79" d="M1 17C1 7 11 1 22 2L30 2C27 9 22 11 15 11Q9 11 7 20L5 25Q1 23 1 17Z"/><path fill="#f589b3" d="M7 23Q9 13 17 13H27Q25 20 17 20H13Q9 20 7 23Z"/><path fill="#a22158" d="M6 26Q10 22 16 22H30Q25 31 16 30Q10 30 6 26Z"/></svg>`;
  const wave = `<svg class="ss-wave" viewBox="0 0 600 700" preserveAspectRatio="none" aria-hidden="true">${Array.from({length:24}, (_, n) =>
    `<path d="M-25 ${200+n*13} C190 ${80+n*29} 370 ${870-n*18} 640 ${435-n*10}"/>`).join('')}</svg>`;
  const panel = `<article class="ss-client">
    <img alt="" hidden>
    <div class="ss-copy"><h3></h3><p hidden></p><ul hidden></ul><div class="ss-note" hidden></div>
      <div class="ss-meta"><span>${icon('clock')}<span></span></span><strong></strong></div>
      <div class="ss-book" aria-disabled="true">Выбрать время ${icon('next')}</div>
    </div></article>`;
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
    find('.ss-desc').append(description);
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
    const usual = find('#serviceDefaultDuration');
    // Keep the selected value compact. The adjacent price label explains per-minute billing.
    const minuteOption = duration.querySelector('option[value="1"]');
    if (minuteOption) minuteOption.label = '1 мин';
    const source = find('#createServicePhotoPreviewImage');
    const editor = find('.service-public-card-editor');
    editor.hidden = true;
    const container = document.createElement('div');
    container.className = 'ss-layout';
    container.innerHTML = `<div class="ss-edit">
      <div class="ss-bar">
        <button type="button" data-service-presets-back class="ss-brand" aria-label="Назад к выбору профессии" title="Назад к выбору профессии">${logo}<span>Eldion <b>Pro</b></span></button>
        <h2 id="servicePresetsTitle">Новая услуга</h2>
        <button type="button" class="ss-eye" aria-label="Так увидит клиент">${icon('eye')}</button>
      </div>
      <div class="ss-main"></div>
    </div>
    <div class="ss-side">${wave}<div class="ss-caption">${icon('eye')}Так увидит клиент</div>${panel}</div>
    <button type="button" class="ss-x" data-close-service-presets aria-label="Закрыть">${icon('close')}</button>`;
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
    const timeLabel = duration.closest('label');
    timeLabel.classList.add('ss-time');
    timeLabel.insertAdjacentHTML('beforeend', icon('clock')+icon('down'));
    const toggle = find('#createServiceScheduleNameEnabled');
    toggle.setAttribute('role','switch');
    submit.setAttribute('form', form.id);
    submit.classList.add('ss-save');
    submit.insertAdjacentHTML('afterbegin',icon('add'));
    const preview = container.querySelector('.ss-client');
    const amount = find('.ss-amount');
    function showPhoto(image) {
      const src = source.dataset.objectUrl;
      image.hidden = !src;
      if (!src) image.removeAttribute('src');
      else if (image.src !== src) image.src = src;
    }
    function update() {
      const description = find('#createServiceShortDescription').value.trim();
      const items = [...form.querySelectorAll('[data-create-service-highlight]')].map(e=>e.value.trim()).filter(Boolean);
      const note = find('#createServiceImportantNote').value.trim();
      const hasPhoto = !!source.dataset.objectUrl;
      const parts = [hasPhoto && 'фото', description && 'описание', items.length && 'особенности', note && 'ограничения'].filter(Boolean).join(', ');
      setText(card.querySelector('small'), parts ? parts[0].toUpperCase()+parts.slice(1) : 'Фото и описание по желанию');
      showPhoto(card.querySelector('img'));
      card.querySelector('.ss-pic').hidden = hasPhoto;
      showPhoto(preview.querySelector('img'));
      setText(preview.querySelector('h3'), name.value.trim() || 'Название услуги');
      const copy = preview.querySelector('p');
      copy.hidden = !description;
      setText(copy,description);
      const list = preview.querySelector('ul');
      list.hidden = !items.length;
      list.replaceChildren(...items.map(text => {
        const li = document.createElement('li'); li.textContent = text; return li;
      }));
      const caution = preview.querySelector('.ss-note');
      caution.hidden = !note;
      setText(caution, 'Важно · '+note);
      const perMinute = duration.value === '1';
      const minutes = perMinute ? (usual.value || '—') : duration.value;
      const number = price.value && price.validity.valid ? priceFormat.format(price.valueAsNumber) : '';
      setText(find('.ss-price-label'),perMinute ? 'Цена за минуту' : 'Цена');
      setText(amount, number);
      priceLabel.classList.toggle('ss-formatted', !!number);
      setText(preview.querySelector('.ss-meta span span'),minutes+' мин');
      setText(preview.querySelector('.ss-meta strong'),(number || '—')+' ₽'+(perMinute ? ' / мин' : ''));
    }
    let popup;
    const saving = () => window.MinutaServicePresets.isCustomSaving();
    card.onclick = () => { if (!saving()) popup = editCard(form, update); };
    container.querySelector('.ss-eye').onclick = () => {
      update();
      popup = sheet('Так увидит клиент');
      popup.append(preview.cloneNode(true));
      popup.showModal();
    };
    // Preserve the wizard back action on phones, where the logo is hidden.
    const heading = container.querySelector('h2');
    const back = container.querySelector('[data-service-presets-back]');
    const mobileBack = document.createElement('button');
    mobileBack.type = 'button';
    mobileBack.className = 'ss-mobile-back';
    mobileBack.title = back.title;
    mobileBack.setAttribute('aria-label',back.title);
    mobileBack.textContent = heading.textContent;
    mobileBack.onclick = () => back.click();
    heading.innerHTML = '<span>Новая услуга</span>';
    heading.append(mobileBack);
    form.addEventListener('input',update);
    form.addEventListener('change',update);
    form.addEventListener('click', event => { if (event.target.closest('[data-service-default-duration]')) update(); });
    dialog.addEventListener('close', () => {
      if (popup?.open) popup.close();
      popup = null;
      if (dialog.contains(form)) update();
    });
    return { container, update };
  }

  function mount(dialog, form, submit) {
    if (!instances.has(form)) instances.set(form, build(dialog, form, submit));
    const { container, update } = instances.get(form);
    container.querySelector('.ss-main').append(form);
    form.append(submit);
    dialog.replaceChildren(container);
    dialog.scrollTop = 0;
    // Duplicate fills price and default minutes synchronously after opening the form.
    queueMicrotask(() => {
      if (dialog.open && dialog.contains(form)) update();
    });
    update();
  }

  window.MinutaServiceStudio = Object.freeze({mount});
})();
