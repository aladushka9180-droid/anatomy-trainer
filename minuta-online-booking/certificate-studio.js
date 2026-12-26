// The studio owns only a working copy. The provider form owns all writes, numbering and identity.
const markup = `<header><button id="cancel" class="plain" aria-label="Закрыть редактор" title="Закрыть">×</button><div class="brand"><svg viewBox="0 0 32 32"><path d="M2 5h28l-5 5H7zm0 9h23l-5 5H7zm0 9h23l5 5H7z"/></svg><div>Eldion <span>Pro</span></div></div><i class="sep"></i><small class="path">Сертификаты</small><span class="path crumb" data-i="right"></span><span class="title">Редактор</span><div class="grow"></div><button id="preview" aria-label="Предпросмотр"><s data-i="eye"></s><span>Предпросмотр</span></button><button id="download" aria-label="Скачать PNG" title="Скачать PNG"><s data-i="download"></s><span>Скачать PNG</span></button><button class="gold" id="apply">Готово</button></header>
<main><div id="stage">
<div id="view"><div id="mat"><div id="paper"><canvas ></canvas><div id="guide" hidden></div></div></div></div>
<div class="tool"><div class="group"><button class="plain" id="undo" aria-label="Отменить" data-i="undo"></button><button class="plain" id="redo" aria-label="Повторить" data-i="redo"></button></div><div class="sub"><span id="quality"></span></div></div>
<div class="float"><button class="plain" id="minus" aria-label="Уменьшить" data-i="minus"></button><button id="zoom" title="Вписать в окно">100%</button><button class="plain" id="plus" aria-label="Увеличить" data-i="plus"></button><i class="sep"></i><button id="fit" class="plain" data-i="fit" aria-label="Вписать в окно"></button><i class="sep endsep"></i><button class="active" id="frames"><s data-i="frame"></s>Поля</button></div><div role="status" id="toast" hidden></div></div>
<aside><nav><button id="fill"><s data-i="edit"></s>Заполнение</button><button id="design" class="active"><s data-i="sliders"></s>Оформление</button></nav>
<div class="panel"><div id="editPanel"><h2 id="fieldTitle">Поле на сертификате</h2><div class="tabs" id="fields"><button>Процедура</button><button>Дата</button><button>Номер</button></div>
<label for="value">Текст</label><textarea id="value" rows="1" aria-label="Текст выбранного поля" maxlength="260"></textarea>
<div id="mobileTools"><button class="active" id="typeTab"><s data-i="edit"></s>Текст</button><button id="positionTab"><s data-i="move"></s>Положение</button></div><hr><h2>Оформление текста</h2><div class="row"><div class="wide"><label for="font">Шрифт</label><div class="box"><span style="font:19px Georgia;color:#b2b3bc">Aa</span><select id="font"><option value="">Из макета</option><option>Georgia</option><option>Arial</option><option>Times New Roman</option><option>Manrope</option><option>Verdana</option></select></div></div><div><label for="size">Размер, px</label><div class="box"><button class="plain" id="smaller" data-i="minus" aria-label="Мельче"></button><input id="size" type="number" min="1" max="600"><button class="plain" id="larger" data-i="plus" aria-label="Крупнее"></button></div></div></div>
<div class="format"><div class="box"><button class="plain" aria-label="Полужирный" id="bold"><b>B</b></button><button class="plain" id="italic" aria-label="Курсив"><em>I</em></button></div><div class="box" id="align"><button class="plain" data-i="left" aria-label="По левому краю"></button><button class="plain" data-i="center" aria-label="По центру"></button><button class="plain" data-i="rightalign" aria-label="По правому краю"></button></div><div class="box"><input id="color" type="color" aria-label="Цвет текста"><s data-i="down"></s></div></div>
<hr><div class="pull"><h2>Расположение</h2><button class="smallbtn" id="reset"><s data-i="reset"></s>Сбросить</button></div>
<div class="position"><div class="pair"><div><label for="x">По горизонтали</label><div class="box"><small>X</small><input type="number" id="x" step=".1"><small>%</small></div></div><div><label for="y">По вертикали</label><div class="box"><small>Y</small><input type="number" id="y" step=".1"><small>%</small></div></div></div>
<div class="pair"><div><label for="w">Ширина поля</label><div class="box"><s data-i="width"></s><input type="number" id="w" step=".1"><small>%</small></div></div><div><label for="spacing">Между буквами</label><div class="box"><s data-i="spacing"></s><input type="number" id="spacing"><small>px</small></div></div></div></div>
<div class="hint"><s data-i="move"></s>Перетащи поле на бланке. Для точной настройки используй стрелки клавиатуры.</div></div>
<div id="fillPanel" hidden><h2>Данные сертификата</h2><label for="service">Текст процедуры</label><textarea id="service" rows="2" maxlength="260"></textarea><p id="studioHint"></p><label for="date">Дата выдачи</label><input id="date" type="date"><label for="number">Номер сертификата</label><input id="number" maxlength="40"></div></div>
<div role="status" id="warning" hidden style="padding:10px 18px;font-size:13px;background:#392e20;color:#ffdfaa"><span id="notice"></span> <button class="smallbtn" id="shrink">Подобрать размер</button></div><footer><s data-i="check"></s><span id="status">Готово — перенести в форму</span></footer></aside></main><div id="discard" hidden><div role="alertdialog" aria-label="Закрыть редактор"><h2>Выйти без изменений?</h2><p>Чтобы перенести правки в форму, нажми «Готово».</p><div class="row"><button id="drop">Выйти</button><button class="gold" id="keep">Продолжить</button></div></div></div>
`;
export async function openStudio({ img, layout, initial, family, automatic, valid, apply, signal, exportPng }) {
  const R = window.MinutaCertificateRenderer;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'Редактор сертификата');
  dialog.setAttribute('data-certificate-studio', '');
  dialog.style.cssText =
    'position:fixed;inset:0;padding:0;border:0;border-radius:0;margin:0;width:100%;height:100dvh;max-height:none;max-width:none;overflow:hidden;background:#151619;color:white';
  const host = document.createElement('div');
  dialog.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  sheet.innerHTML = markup;
  const link = document.createElement('link'),
    url = new URL('certificate-studio.css', import.meta.url);
  url.search = new URL(import.meta.url).search;
  link.rel = 'stylesheet';
  link.href = url.href;
  const loaded = new Promise((resolve, reject) => {
    link.onload = resolve;
    link.onerror = () => reject(new Error('studio_unavailable'));
  });
  shadow.append(link, sheet);
  document.body.append(dialog);
  let observer, viewportChange;
  function close() {
    observer?.disconnect();
    window.visualViewport?.removeEventListener('resize', viewportChange);
    signal.removeEventListener('abort', close);
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    await loaded;
    if (signal.aborted || !valid()) {
      close();
      return;
    }
    const W = img.width,
      H = img.height,
      keys = ['procedure', 'date', 'number'];
    const $ = (id) => shadow.getElementById(id),
      all = (s) => [...shadow.querySelectorAll(s)],
      on = (id, fn) => ($(id).onclick = fn);
    const icons = {
      eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
      right: 'M9 6l6 6-6 6',
      download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
      undo: 'M9 5 3 11l6 6M4 11h10q7 0 7 8',
      redo: 'M15 5l6 6-6 6m5-6H10q-7 0-7 8',
      minus: 'M5 12h14',
      plus: 'M5 12h14M12 5v14',
      fit: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
      frame: 'M4 7V4h3m10 0h3v3M4 17v3h3m10 0h3v-3M8 9V8h8v1m-4-1v8m-2 0h4',
      edit: 'M14 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M9 15l1-4 9-9 3 3-9 9-4 1Z',
      sliders: 'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0a2 2 0 1 1 4 0M18 17a2 2 0 1 1-4 0a2 2 0 1 1 4 0',
      left: 'M3 5h18M3 10h12M3 15h18M3 20h10',
      center: 'M3 5h18M6 10h12M3 15h18M7 20h10',
      rightalign: 'M3 5h18M9 10h12M3 15h18M11 20h10',
      down: 'M6 9l6 6 6-6',
      reset: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
      width: 'M3 4v16m18-16v16M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3',
      spacing: 'M4 18 10 5h2l6 13M7 13h8M3 21h18',
      move: 'M12 2v20M2 12h20M9 5l3-3 3 3M5 9l-3 3 3 3M9 19l3 3 3-3m4-6 3-3-3-3',
      check: 'M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM8 12l3 3 5-6',
    };
    all('[data-i]').forEach((e) => {
      e.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[e.dataset.i] + '"/></svg>';
      if (e.tagName !== 'BUTTON') e.style.display = 'flex';
      else e.title = e.ariaLabel || '';
    });

    const canvas = shadow.querySelector('canvas'),
      paper = $('paper'),
      view = $('view'),
      fields = all('#fields button'),
      align = all('#align button'),
      historyBack = [],
      future = [],
      clamp = (n, a, b) => Math.max(a, Math.min(n, b)),
      round = (n) => Math.round(n * 10) / 10;
    const minPx = Math.ceil(H * 0.005),
      maxPx = Math.floor(H * 0.1);
    $('size').min = minPx;
    $('size').max = maxPx;
    $('font').options[0].textContent = family;
    $('number').readOnly = automatic;
    $('download').hidden = automatic;
    $('quality').textContent = W + ' × ' + H + ' px';
    $('studioHint').textContent = initial.catalog
      ? 'При изменении надписи услуга заменится своим текстом.'
      : 'Услугу из каталога можно выбрать в форме выдачи.';
    $('status').textContent = automatic
      ? 'Предварительный номер · Скачивание после выдачи'
      : 'Готово — перенести в форму выдачи';
    function fromFields(source) {
      return keys.map((k, i) => {
        const a = source[k];
        return {
          text: initial.text[i],
          x: round(a.x * 100),
          y: round(a.y * 100),
          size: Math.round(a.size * H),
          w: round(a.width * 100),
          italic: !!a.italic,
          bold: !!a.bold,
          color: a.color || '#111111',
          font: R.studioFonts.includes(a.font) ? a.font : '',
          align: [0, 1, 2].includes(a.align) ? a.align : 1,
          spacing: Number.isFinite(a.spacing) ? a.spacing : 0,
        };
      });
    }
    const defaults = fromFields(R.fields),
      original = fromFields(layout);
    let data = structuredClone(original),
      cur = 0,
      zoom = 1,
      show = true,
      preview = false,
      design = true,
      drag = null,
      timer;
    function nextLayout() {
      const result = structuredClone(layout);
      data.forEach((a, i) => {
        const target = result[keys[i]],
          prev = original[i];
        for (const k of ['x', 'y', 'w', 'size', 'italic', 'bold', 'align', 'spacing', 'color', 'font']) {
          if (a[k] === prev[k]) continue;
          target[k === 'w' ? 'width' : k] =
            k === 'size'
              ? Number((a[k] / H).toFixed(7))
              : ['x', 'y', 'w'].includes(k)
                ? Math.round(a[k] * 10) / 1000
                : a[k];
        }
        target.width = Math.min(
          target.width,
          Math.floor(Math.min(target.x, 1 - target.x) * 2000000 + 1e-6) / 1000000,
        );
      });
      return result;
    }
    // Keep only visual parameters for a saved template in this tab, never client data or the image.
    const sessionKey = initial.recoveryKey;
    function forgetLayout() {
      try {
        if (sessionKey) sessionStorage.removeItem(sessionKey);
      } catch {}
    }
    function recoverLayout() {
      if (!sessionKey) return;
      try {
        const saved = JSON.parse(sessionStorage.getItem(sessionKey));
        if (!saved || saved.base !== JSON.stringify(layout)) return;
        const recovered = fromFields(saved.layout);
        for (const k of keys) R.normalizedField(saved.layout[k]);
        remember();
        data = recovered;
        notify('Восстановлено оформление. Отменить можно стрелкой назад.');
      } catch {
        forgetLayout();
      }
    }
    function save() {
      if (sessionKey)
        try {
          const visual = nextLayout();
          if (JSON.stringify(visual) === JSON.stringify(layout)) forgetLayout();
          else sessionStorage.setItem(sessionKey, JSON.stringify({ base: JSON.stringify(layout), layout: visual }));
        } catch {}
      $('status').textContent = automatic
        ? 'Готово — в форму · Номер при выдаче'
        : 'Готово — перенести в форму выдачи';
    }
    function notify(text) {
      clearTimeout(timer);
      $('toast').hidden = false;
      $('toast').textContent = text;
      timer = setTimeout(() => ($('toast').hidden = true), 2400);
    }
    const snapshot = () => JSON.stringify([cur, data]);
    function remember() {
      if (historyBack.at(-1) !== snapshot()) historyBack.push(snapshot());
      if (historyBack.length > 80) historyBack.shift();
      future.length = 0;
    }
    function restore(from, to) {
      if (!from.length) return;
      to.push(snapshot());
      [cur, data] = JSON.parse(from.pop());
      update();
      focusField();
    }
    function update() {
      sync();
      draw();
      save();
    }
    function bound(a) {
      a.w = clamp(round(a.w), 6, 98);
      a.x = clamp(round(a.x), Math.ceil(a.w * 5) / 10, 100 - Math.ceil(a.w * 5) / 10);
      a.y = clamp(round(a.y), 4, 96);
      a.size = clamp(Math.round(a.size), minPx, maxPx);
      a.spacing = clamp(Math.round(a.spacing), -2, 20);
    }

    function draw() {
      const missing = cleanState();
      let issue =
        missing < 0
          ? ''
          : missing === 1
            ? 'Введи дату в формате ДД.ММ.ГГГГ.'
            : 'Заполни поле «' + fields[missing].textContent + '».';
      let info = {};
      const value = {
        procedure: data[0].text.trim(),
        issued_on: data[1].text.split('.').reverse().join('-'),
        number: data[2].text.trim(),
      };
      value.expires_on = value.issued_on;
      if (!issue) {
        try {
          info = R.render(canvas, img, value, nextLayout(), family);
        } catch {
          issue = 'Надпись не помещается. Сократи текст или увеличь ширину поля.';
        }
      }
      if (issue) {
        canvas.width = W;
        canvas.height = H;
        canvas.getContext('2d').drawImage(img, 0, 0, W, H);
      }
      $('shrink').hidden = missing >= 0;
      $('warning').hidden = !issue;
      $('notice').textContent = issue;
      $('apply').disabled = !!issue;
      $('download').disabled = !!issue || automatic;
      data.forEach((a, i) => {
        const metrics = info[keys[i]],
          size = metrics?.size || a.size,
          lines = metrics?.lines.length || 1;
        const hit = hits[i];
        Object.assign(hit.style, {
          left: a.x + '%',
          top: a.y - (((0.34 + (lines - 1) * 0.56) * size) / H) * 100 + '%',
          width: a.w + '%',
          height: ((size * (1.3 + (lines - 1) * 1.12) + 12) / H) * 100 + '%',
        });
        hit.classList.toggle('sel', i === cur);
        hit.hidden = !show || preview || !design;
        hit.setAttribute('aria-label', fields[i].textContent + ' ' + a.text);
      });
    }
    on('shrink', () => {
      remember();
      const a = data[cur];
      a.size = Math.max(minPx, Math.floor(a.size * 0.85));
      update();
    });
    function sync() {
      const a = data[cur];
      fields.forEach((b, i) => b.classList.toggle('active', cur === i));
      align.forEach((b, i) => b.classList.toggle('active', a.align === i));
      for (let k of ['bold', 'italic']) $(k).classList.toggle('active', a[k]);
      for (let k of ['w', 'x', 'y', 'size', 'font', 'color', 'spacing']) $(k).value = a[k];
      $('font').style.fontFamily = a.font || family;
      $('value').maxLength = cur === 0 ? 260 : cur === 1 ? 10 : 40;
      $('value').value = a.text;
      $('value').readOnly = cur === 2 && automatic;
      $('value').ariaLabel = fields[cur].textContent;
      $('value').title =
        cur === 0 && initial.catalog
          ? 'Редактирование заменит услугу своим текстом.'
          : cur === 2 && automatic
            ? 'Номер назначится при выдаче.'
            : '';
      if (cur === 2 && automatic) $('status').textContent = 'Номер назначается при выдаче';
      else if (cur === 0 && initial.catalog)
        $('status').textContent = 'Изменение надписи заменит услугу своим текстом';
      else $('status').textContent = 'Готово — перенести в форму';
      $('service').value = data[0].text;
      $('date').value = data[1].text.split('.').reverse().join('-');
      $('number').value = data[2].text;
      $('undo').disabled = !historyBack.length;
      $('redo').disabled = !future.length;
      $('frames').classList.toggle('active', show && design);
      $('frames').hidden = !design;
      shadow.querySelector('.endsep').hidden = !design;
      $('editPanel').hidden = !design;
      $('fillPanel').hidden = design;
      $('design').classList.toggle('active', design);
      $('fill').classList.toggle('active', !design);
      all('button.active, #fields button,#align button,#bold,#italic,#frames,nav button').forEach((b) =>
        b.setAttribute('aria-pressed', String(b.classList.contains('active'))),
      );
    }
    function focusField() {
      if (zoom <= 1) {
        view.scrollTo(0, 0);
        return;
      }
      const a = data[cur];
      view.scrollTo(
        paper.offsetLeft + (paper.clientWidth * a.x) / 100 - view.clientWidth / 2,
        paper.offsetTop + (paper.clientHeight * a.y) / 100 - view.clientHeight / 2 + 24,
      );
    }
    function resize() {
      const style = getComputedStyle($('mat')),
        h = view.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
        w = view.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const width = Math.max(50, Math.min(w, (h * W) / H)) * zoom;
      paper.style.width = width + 'px';
      paper.style.height = (width * H) / W + 'px';
      $('zoom').textContent = Math.round(100 * zoom) + '%';
      $('minus').disabled = zoom <= 1;
      $('plus').disabled = zoom >= 4;
      focusField();
    }
    function scale(n) {
      zoom = clamp(n, 1, 4);
      resize();
    }
    function choose(i) {
      cur = i;
      show = true;
      sync();
      draw();
    }
    const hits = fields.map((b, i) => {
      let hit = document.createElement('button');
      hit.className = 'hit';
      hit.innerHTML = '<span></span><span></span>';
      paper.append(hit);
      b.onclick = () => {
        choose(i);
        if (mobile()) fieldZoom();
        else focusField();
      };
      hit.onpointerdown = (e) => {
        if (e.button !== 0) return;
        const edge = e.target.tagName === 'SPAN' && i === cur ? (e.target === hit.firstChild ? -1 : 1) : 0;
        choose(i);
        hit.setPointerCapture(e.pointerId);
        drag = { edge, x: e.clientX, y: e.clientY, a: { ...data[i] }, moved: false };
      };
      hit.onpointermove = (e) => {
        if (!drag || i !== cur) return;
        const dx = e.clientX - drag.x,
          dy = e.clientY - drag.y;
        if (!drag.moved) {
          if (Math.hypot(dx, dy) < 3) return;
          remember();
          drag.moved = true;
        }
        const a = data[i];
        if (drag.edge) {
          const dw = (drag.edge * 100 * dx) / paper.offsetWidth;
          a.w = clamp(drag.a.w + dw, 6, 98);
          a.x = drag.a.x + (drag.edge * (a.w - drag.a.w)) / 2;
          bound(a);
          sync();
          draw();
          return;
        }
        a.x = drag.a.x + (100 * dx) / paper.offsetWidth;
        a.y = drag.a.y + (100 * dy) / paper.offsetHeight;
        const snap = Math.abs(dx) > 3 && Math.abs(a.x - 50) < 0.8 && !e.altKey;
        if (snap) a.x = 50;
        $('guide').hidden = !snap;
        bound(a);
        sync();
        draw();
      };
      hit.onlostpointercapture = () => {
        if (drag?.moved) save();
        else if (drag && mobile()) fieldZoom();
        drag = null;
        $('guide').hidden = true;
      };
      hit.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          choose(i);
        }
      };
      hit.ondblclick = () => scale(zoom === 1 ? 2 : 1);
      return hit;
    });
    function change(k, v) {
      remember();
      data[cur][k] = v;
      bound(data[cur]);
      update();
    }
    for (const k of ['x', 'y', 'size', 'w', 'spacing']) {
      $(k).onchange = (e) => {
        if (e.target.value === '') sync();
        else change(k, +e.target.value);
      };
    }
    $('font').onchange = (e) => change('font', e.target.value);
    for (const opt of $('font').options) opt.style.fontFamily = opt.text;
    for (const k of ['bold', 'italic']) on(k, () => change(k, !data[cur][k]));
    on('smaller', () => change('size', data[cur].size - 2));
    on('larger', () => change('size', data[cur].size + 2));
    align.forEach((b, i) => (b.onclick = () => change('align', i)));
    $('color').oninput = (e) => change('color', e.target.value);
    for (const [i, id] of ['service', 'date', 'number', 'value'].entries()) {
      $(id).oninput = (e) => {
        const t = e.target,
          field = i === 3 ? cur : i;
        remember();
        data[field].text = i === 1 ? t.value.split('-').reverse().join('.') : t.value;
        draw();
        save();
        $('undo').disabled = false;
        $('redo').disabled = true;
      };
    }
    on('reset', () => {
      remember();
      for (const k of ['x', 'y', 'w', 'spacing']) data[cur][k] = defaults[cur][k];
      update();
      focusField();
    });
    on('undo', () => restore(historyBack, future));
    on('redo', () => restore(future, historyBack));
    on('minus', () => scale(zoom - 0.5));
    on('plus', () => scale(zoom + 0.5));
    on('zoom', () => scale(1));
    on('fit', () => scale(1));
    on('frames', () => {
      show = !show;
      sync();
      draw();
    });
    function mode(v) {
      design = v;
      show = true;
      sync();
      draw();
      shadow.querySelector('.panel').scrollTop = 0;
      positionPanel(false);
      scale(1);
    }
    on('fill', () => mode(false));
    on('design', () => mode(true));
    on('preview', () => {
      preview = !preview;
      sheet.classList.toggle('preview', preview);
      $('preview').innerHTML = preview
        ? 'Назад'
        : '<svg viewBox="0 0 24 24"><path d="' + icons.eye + '"/></svg><span>Предпросмотр</span>';
      $('preview').ariaLabel = preview ? 'Назад' : 'Предпросмотр';
      $('preview').style.width = preview ? 'auto' : '';
      $('preview').style.padding = preview ? '0 12px' : '';
      draw();
      scale(1);
    });
    dialog.onkeydown = (e) => {
      e.stopPropagation();
      if (!$('discard').hidden) return;
      if (preview || /INPUT|SELECT|TEXTAREA/.test(e.composedPath()[0].tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        $(e.shiftKey ? 'redo' : 'undo').click();
      }
      if (design && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const k = /Up|Down/.test(e.key) ? 'y' : 'x';
        change(k, data[cur][k] + (/Up|Left/.test(e.key) ? -1 : 1) * (e.shiftKey ? 1 : 0.1));
      }
    };
    const mobile = () => innerWidth <= 740;
    function positionPanel(want) {
      $('editPanel').classList.toggle('location', want);
      for (const [id, active] of [
        ['typeTab', !want],
        ['positionTab', want],
      ]) {
        $(id).classList.toggle('active', active);
        $(id).setAttribute('aria-pressed', String(active));
      }
      shadow.querySelector('.panel').scrollTop = 0;
      if (want && mobile() && zoom === 1) fieldZoom();
    }
    function fieldZoom() {
      const width = paper.clientWidth / zoom;
      const z =
        cur === 0
          ? (view.clientWidth - 42) / (0.83 * width)
          : Math.min(3.5, (view.clientWidth - 40) / (0.52 * width));
      scale(Math.round(z * 10) / 10);
    }
    on('positionTab', () => positionPanel(true));
    on('typeTab', () => positionPanel(false));
    for (const [k, units] of [
      ['x', 0.1],
      ['y', 0.1],
      ['w', 0.5],
      ['spacing', 1],
    ]) {
      const inp = $(k),
        box = inp.parentElement;
      inp.inputMode = k === 'spacing' ? 'numeric' : 'decimal';
      for (const d of [-1, 1]) {
        const btn = document.createElement('button');
        btn.id = k + (d === 1 ? 'More' : 'Less');
        btn.className = 'nudges';
        btn.type = 'button';
        btn.setAttribute('aria-label', (d === 1 ? 'Увеличить — ' : 'Уменьшить — ') + inp.labels[0].textContent);
        btn.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + icons[d === 1 ? 'plus' : 'minus'] + '"/></svg>';
        btn.onclick = () => {
          change(k, data[cur][k] + units * d);
          if (!show) {
            show = true;
            sync();
            draw();
          }
        };
        if (d === 1) box.append(btn);
        else box.prepend(btn);
      }
    }
    function keyboardLayout() {
      const v = window.visualViewport;
      const typing =
        mobile() &&
        shadow.activeElement?.matches('textarea,input:not([type=color])') &&
        v &&
        v.height < innerHeight * 0.82;
      sheet.classList.toggle('typing', !!typing);
      if (typing) {
        sheet.style.setProperty('--vh', v.height + 'px');
        requestAnimationFrame(() => {
          shadow.activeElement?.scrollIntoView({ block: 'nearest' });
          focusField();
        });
      }
    }
    viewportChange = keyboardLayout;
    window.visualViewport?.addEventListener('resize', keyboardLayout);
    shadow.addEventListener('focusin', keyboardLayout);
    shadow.addEventListener('focusout', () => requestAnimationFrame(keyboardLayout));
    for (const [index, name] of ['service', 'date', 'number'].entries())
      $(name).addEventListener('focus', () => {
        cur = index;
        if (mobile()) fieldZoom();
      });
    $('value').addEventListener('focus', () => {
      if (mobile() && zoom === 1) fieldZoom();
    });
    $('size').inputMode = 'numeric';
    for (const el of all('#font option')) el.style.fontFamily = el.value;
    function cleanState() {
      const issue = data.findIndex((a, i) => !a.text.trim() || (i === 1 && !validDate(a.text)));
      return issue;
    }
    function validDate(s) {
      if (!/^\d{2}\.\d{2}\.\d{4}$/.test(s)) return false;
      const [d, m, y] = s.split('.').map(Number),
        dt = new Date(y, m - 1, d);
      return dt.getDate() === d && dt.getMonth() === m - 1 && dt.getFullYear() === y;
    }

    // Keep a drag from turning into a page scroll, and commit a single history action per tap.
    paper.addEventListener(
      'touchmove',
      (e) => {
        if (drag && e.cancelable) e.preventDefault();
      },
      { passive: false },
    );
    for (const id of ['undo', 'redo']) {
      const button = $(id);
      let start = null;
      button.addEventListener(
        'touchstart',
        (e) => {
          if (e.touches.length !== 1 || button.disabled) {
            start = null;
            return;
          }
          const t = e.touches[0];
          start = [t.clientX, t.clientY];
        },
        { passive: true },
      );
      button.addEventListener('touchcancel', () => (start = null));
      button.addEventListener(
        'touchend',
        (e) => {
          if (!start || !e.cancelable) return;
          const t = e.changedTouches[0];
          const single = Math.hypot(t.clientX - start[0], t.clientY - start[1]) < 10;
          start = null;
          if (single) {
            e.preventDefault();
            button.click();
          }
        },
        { passive: false },
      );
    }

    function requestClose() {
      if (preview) {
        $('preview').click();
        return;
      }
      if (!$('discard').hidden) {
        $('keep').click();
        return;
      }
      if (JSON.stringify(data) === JSON.stringify(original)) {
        close();
        return;
      }
      $('discard').hidden = false;
      shadow.querySelector('main').inert = true;
      shadow.querySelector('header').inert = true;
      $('keep').focus();
    }
    on('keep', () => {
      $('discard').hidden = true;
      shadow.querySelector('main').inert = false;
      shadow.querySelector('header').inert = false;
      $('apply').focus();
    });
    on('drop', () => {
      forgetLayout();
      close();
    });
    on('cancel', requestClose);
    dialog.oncancel = (e) => {
      e.preventDefault();
      requestClose();
    };
    on('apply', () => {
      if (!valid()) {
        close();
        return;
      }
      if ($('apply').disabled) return;
      apply({ layout: nextLayout(), text: data.map((a) => a.text.trim()) });
      forgetLayout();
      close();
    });
    on('download', async () => {
      if (!valid() || automatic || $('download').disabled) return;
      try {
        const blob = await R.exportBlob(canvas, 'png');
        if (valid() && dialog.open) exportPng(blob);
      } catch {
        notify('Не удалось скачать PNG');
      }
    });
    observer = new ResizeObserver(resize);
    observer.observe(view);
    dialog.showModal();
    recoverLayout();
    sync();
    resize();
    draw();
    document.fonts.ready.then(() => {
      if (dialog.open) draw();
    });
  } catch (error) {
    close();
    throw error;
  }
}
