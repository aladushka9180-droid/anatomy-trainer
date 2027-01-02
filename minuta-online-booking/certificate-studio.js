// Formatting lives inside the certificate form. Only the renderer paints the export canvas.
const markup = `
<dialog id="phone" aria-labelledby="phoneTitle">
  <header>
    <button id="exit" data-i="back" aria-label="Назад"></button>
    <strong id="phoneTitle">Редактор</strong>
    <button id="finish">К форме</button>
  </header>
  <div id="stage">
    <div id="paper"><canvas></canvas></div>
    <button id="fit" data-i="fit">Целиком</button>
    <p id="notice" role="alert" hidden></p>
  </div>
  <div id="sheet">
    <button id="handle" aria-label="Свернуть настройки"></button>
    <button id="expand" data-i="sliders" hidden>Оформление</button>
    <div id="entry" hidden>
      <div class="row"><strong></strong><button id="accept">Применить</button></div>
      <textarea id="procedure" aria-label="Процедура" maxlength="260" rows="2"></textarea>
      <input type="date" id="date" aria-label="Дата выдачи">
      <input type="text" id="number" aria-label="Номер" maxlength="40">
      <div class="row"><small id="hint"></small><small id="count"></small></div>
    </div>
  </div>
</dialog>
<div id="follow" aria-hidden="true" hidden>
  <canvas></canvas><div><strong></strong><small></small></div><canvas></canvas>
</div>
<div class="heading"><strong>Оформление</strong>
  <button id="undo" aria-label="Отменить" data-i="undo"></button>
  <button id="redo" aria-label="Повторить" data-i="redo"></button>
  <button id="frames" data-i="frame">Поля</button>
</div>
<div id="format">
<div id="fields" role="group" aria-label="Поле на сертификате">
  <button>Процедура</button><button>Дата</button><button>Номер</button>
</div>
<button id="editText" data-i="edit"><span></span></button>
<div class="row">
  <button id="font" type="button" aria-haspopup="dialog"><span></span></button>
  <div class="step"><button id="smaller" data-i="minus" aria-label="Мельче"></button>
    <input type="number" id="size" aria-label="Размер шрифта в пикселях">
    <button id="larger" data-i="plus" aria-label="Крупнее"></button></div>
</div>
<div class="tools">
  <button id="bold" aria-label="Полужирный"><b>B</b></button>
  <button id="italic" aria-label="Курсив"><em>I</em></button>
  <i></i>
  <button data-align="0" data-i="left" aria-label="По левому краю"></button>
  <button data-align="1" data-i="center" aria-label="По центру"></button>
  <button data-align="2" data-i="rightalign" aria-label="По правому краю"></button>
  <i></i>
  <input id="color" type="color" aria-label="Цвет текста">
</div>
<details><summary>Расположение и интервалы</summary>
  <div class="position">
    <label>По горизонтали, %<input id="x" type="number" step=".1"></label>
    <label>По вертикали, %<input id="y" type="number" step=".1"></label>
    <label>Ширина поля, %<input id="width" type="number" step=".1"></label>
    <label>Между буквами, px<input id="spacing" type="number" min="-2" max="20"></label>
  </div>
  <div class="row"><button id="reset">Сбросить положение</button>
    <div class="step"><button id="minus" data-i="minus" aria-label="Уменьшить масштаб"></button>
      <button id="zoom" aria-label="Вписать в область просмотра">100%</button>
      <button id="plus" data-i="plus" aria-label="Увеличить масштаб"></button></div>
  </div>
  <p>Перетащи поле на бланке или передвинь его стрелками клавиатуры.</p>
</details>
<button id="recover" hidden>Восстановить несохранённое оформление</button></div>`;

// Project the rendered certificate only while the main preview is out of reach.
// No second renderer, text state or changes to the export canvas.
function followField({panel, shadow, view, hits, tabs, signal, selection, fieldInfo}) {
  const media = matchMedia('(max-width:600px)');
  const page = panel.closest('.certificate-layout');
  const paper = view.querySelector('[data-canvas]');
  const card = shadow.getElementById('follow');
  const [mini, detail] = card.querySelectorAll('canvas');
  const title = card.querySelector('strong');
  const nav = panel.closest('#organizationWorkspace')?.querySelector('.organization-group-navigation');
  const footer = document.querySelector('.provider-mobile-nav');
  const viewport = window.visualViewport;
  let frame = 0, dirty = true, lastKey;

  function paint(canvas, x, y, w, h) {
    const scale = Math.min(3,devicePixelRatio);
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    const fit = Math.min(canvas.width / w,canvas.height / h);
    const left = (canvas.width-w*fit)/2, top = (canvas.height-h*fit)/2;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(paper,x,y,w,h,left,top,w*fit,h*fit);
    return {ctx,left,top,fit};
  }
  function draw(index) {
    const hit = hits[index];
    const W = paper.width, H = paper.height;
    const x = parseFloat(hit.style.left)*W/100, y = parseFloat(hit.style.top)*H/100;
    const w = parseFloat(hit.style.width)*W/100, h = parseFloat(hit.style.height)*H/100;
    title.textContent = tabs[index].textContent;
    card.querySelector('small').textContent = fieldInfo(index);
    card.classList.toggle('wide',w > W/2 && card.clientHeight >= 90);
    const {ctx,left,top,fit} = paint(mini,0,0,W,H);
    ctx.strokeStyle = getComputedStyle(title).color;
    ctx.lineWidth = Math.max(1,devicePixelRatio);
    ctx.strokeRect(left+(x-w/2)*fit,top+(y-h/2)*fit,w*fit,Math.max(4,h*fit));
    const dw = Math.min(W,w*1.03), dh = Math.min(H,h*1.04);
    paint(detail,Math.max(0,Math.min(W-dw,x-dw/2)),Math.max(0,Math.min(H-dh,y-dh/2)),dw,dh);
  }
  function position() {
    frame = 0;
    if (panel.hasAttribute('data-phone-open') || !media.matches || paper.hidden || view.hasAttribute('data-placing') || !panel.getClientRects().length) {
      card.hidden = true;
      return;
    }
    const box = panel.getBoundingClientRect();
    const start = viewport?.offsetTop || 0;
    const top = Math.max(start,nav?.getBoundingClientRect().bottom || 0,
      page.closest('.certificate-designer')?.querySelector('.certificate-tabs')?.getBoundingClientRect().bottom || 0) + 5;
    const end = start + (viewport?.height || innerHeight);
    const actions=page.querySelector('.certificate-actions')?.getBoundingClientRect();
    const limit=actions && actions.top>top && actions.top<end ? actions.top : end;
    const bottom = Math.min(limit,footer?.getBoundingClientRect().top || end)-5;
    const focus = document.activeElement;
    const typing = page.contains(focus) && focus.matches('[data-custom-text],[data-number],[data-date],[data-sessions]');
    const index = typing ? (focus.matches('[data-number]') ? 2 : focus.matches('[data-date]') ? 1 : 0) : selection();
    const room = bottom - top;
    let height = Math.min(160,Math.round(room*.27));
    let y = top;
    if (typing) {
      const input = focus.getBoundingClientRect();
      const above = input.top-top-8, below = bottom-input.bottom-8;
      height = Math.min(height,Math.max(above,below));
      if (below >= height) y = bottom-height;
      if (input.bottom < top || input.top > bottom) height = 0;
    } else {
      const area = paper.getBoundingClientRect();
      // Keep the same preview when switching tabs, until every field is back in view.
      const clipped = hits.some(({style}) =>
        area.top + area.height * (parseFloat(style.top)-parseFloat(style.height)/2)/100 < top);
      if (!clipped || box.top > bottom-48 || box.bottom <= top+60) {
        card.hidden = true;
        return;
      }
      // Release the preview with the last row of controls, before the issuance actions.
      height = Math.min(height,box.bottom-top-50);
      if (box.top > top+92) height = Math.min(height,box.top-top-6);
      const input = shadow.activeElement;
      if (input?.matches('input,select')) {
        const rect = input.getBoundingClientRect();
        if (rect.top < y+height+6 && rect.bottom > y) {
          height = Math.min(height,bottom-rect.bottom-8);
          y = bottom-height;
        }
      }
    }
    if (height < 56) { card.hidden = true; return; }
    const repaint = dirty || card.hidden || lastKey !== index || card.offsetHeight !== Math.round(height);
    card.hidden = false;
    card.style.top = Math.round(y-box.top)+'px';
    card.style.height = height+'px';
    if (repaint) {
      draw(index);
      lastKey = index;
      dirty = false;
    }
  }
  function schedule() {
    if (!frame && !signal.aborted && (media.matches || !card.hidden)) frame = requestAnimationFrame(position);
  }
  function invalidate() { dirty = true; schedule(); }
  const resize = new ResizeObserver(invalidate);
  resize.observe(panel);
  if (nav) resize.observe(nav);
  const changes = new MutationObserver(invalidate);
  changes.observe(view,{attributes:true,attributeFilter:['data-placing']});
  changes.observe(paper,{attributes:true,attributeFilter:['hidden']});
  for (const target of [window,viewport]) {
    target?.addEventListener('scroll',schedule,{passive:true,signal});
    target?.addEventListener('resize',invalidate,{passive:true,signal});
  }
  view.addEventListener('scroll',schedule,{passive:true,signal});
  for (const event of ['focusin','focusout']) page.addEventListener(event,invalidate,{signal});
  media.addEventListener('change',invalidate,{signal});
  signal.addEventListener('abort',()=>{
    cancelAnimationFrame(frame);
    resize.disconnect();
    changes.disconnect();
  },{once:true});
  return invalidate;
}

export async function openStudio({ host, view, marks, height, signal, editable, recoveryKey, image, readRecord, setText, layout, family, pickFont, apply }) {
  const R = window.MinutaCertificateRenderer;
  const panel = document.createElement('div');
  panel.dataset.certificateStudio = '';
  const shadow = panel.attachShadow({ mode:'open' });
  shadow.innerHTML = markup;
  const link = document.createElement('link'), url = new URL('certificate-studio.css', import.meta.url);
  url.search = new URL(import.meta.url).search;
  link.rel = 'stylesheet';
  link.href = url.href;
  const ready = new Promise((resolve, reject) => {
    link.onload = resolve;
    link.onerror = reject;
  });
  shadow.prepend(link);
  host.replaceChildren(panel);
  signal.addEventListener('abort', () => panel.remove(), {once:true});
  await ready;
  if (signal.aborted) return;
  const $ = id => shadow.getElementById(id);
  const all = s => [...shadow.querySelectorAll(s)];
  const icons = {
    fit:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5', back:'M15 5 8 12l7 7',
    sliders:'M4 7h3m4 0h9M4 17h9m4 0h3M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
    edit:'M15 5l4 4M4 20l4-1L21 6a2 2 0 0 0 0-2l-1-1a2 2 0 0 0-2 0L5 16Z',
    undo:'M9 5 3 11l6 6M4 11h10q7 0 7 8', redo:'M15 5l6 6-6 6M20 11H10q-7 0-7 8',
    minus:'M5 12h14', plus:'M5 12h14M12 5v14',
    frame:'M4 7V4h3m10 0h3v3M4 17v3h3m10 0h3v-3M8 9V8h8v1m-4-1v8m-2 0h4',
    left:'M3 5h18M3 10h12M3 15h18M3 20h10', center:'M3 5h18M6 10h12M3 15h18M7 20h10',
    rightalign:'M3 5h18M9 10h12M3 15h18M11 20h10'
  };
  const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[name]+'"/></svg>';
  shadow.querySelector('summary').insertAdjacentHTML('afterbegin',icon('sliders'));
  for (const b of all('button')) {
    b.type = 'button';
    if (b.dataset.i) b.insertAdjacentHTML('afterbegin',icon(b.dataset.i));
    b.title = b.ariaLabel || b.textContent;
  }
  const keys = ['procedure', 'date', 'number'], tabs = all('#fields button');
  const back = [], forward = [];
  const clamp = (n, min, max) => Math.max(min, Math.min(max,n));
  const percent = n => Math.round(n*1000)/10;
  const fraction = n => Math.round(n*1000)/1000;
  const minSize = Math.ceil(height*.005), maxSize = Math.floor(height*.1);
  $('size').min = minSize;
  $('size').max = maxSize;
  let current = 'procedure', visible = true, zoom = 1, metrics = {}, drag;
  const base = JSON.stringify(layout());
  function store(next) {
    if (!recoveryKey) return;
    try {
      if (!next || JSON.stringify(next) === base) sessionStorage.removeItem(recoveryKey);
      else sessionStorage.setItem(recoveryKey,JSON.stringify({base,layout:next}));
    } catch {}
  }
  // A recovered layout must never silently replace the active saved template.
  try {
    const prior = recoveryKey && JSON.parse(sessionStorage.getItem(recoveryKey));
    if (prior && prior.base === base) {
      for (const k of keys) R.normalizedField(prior.layout[k]);
      $('recover').hidden = false;
      $('recover').onclick = () => update(prior.layout);
    }
  } catch { store(null); }
  const snapshot = () => ({ current, layout:structuredClone(layout()) });
  function update(next, remember = true) {
    if (!editable() || JSON.stringify(next) === JSON.stringify(layout())) return false;
    if (remember) {
      back.push(snapshot());
      if (back.length > 80) back.shift();
      forward.length = 0;
    }
    $('recover').hidden = true;
    store(next);
    apply(next);
    return true;
  }
  function restore(from,to) {
    if (!editable() || !from.length) return;
    to.push(snapshot());
    const state = from.pop();
    current = state.current;
    update(state.layout,false);
    sync(metrics);
  }
  function change(patch, remember = true) {
    const a = {...layout()[current], ...patch};
    if ('width' in patch || 'x' in patch) {
      a.width = clamp(fraction(a.width),.05,1);
      const edge = Math.ceil(a.width*500)/1000;
      a.x = fraction(clamp(a.x,edge,1-edge));
    }
    if ('y' in patch) a.y = clamp(fraction(a.y),.025,.975);
    const changed = update({...layout(),[current]:a},remember);
    sync(metrics);
    return changed;
  }
  function focusField() {
    const a = layout()[current];
    view.scrollLeft = marks.offsetWidth*a.x - view.clientWidth/2;
    view.scrollTop = marks.offsetHeight*a.y - view.clientHeight/2;
  }
  function scale(n) {
    zoom = clamp(n,1,4);
    view.style.setProperty('--zoom',zoom);
    $('zoom').textContent = Math.round(zoom*100)+'%';
    $('minus').disabled = zoom === 1;
    $('plus').disabled = zoom === 4;
    focusField();
  }
  function choose(key) {
    current = key;
    visible = true;
    sync(metrics);
  }

  // Keep the original inputs in charge of validation and persistence.
  function editOnPaper(key,hit) {
    marks.querySelector('[data-inline-value]')?.remove();
    if (!editable() || view.hasAttribute('data-placing')) return;
    const value=readRecord();
    if ((key==='procedure' && value.service_id!=null) || (key==='number' && value.number_mode==='auto')) return;
    const input=document.createElement(key==='procedure'?'textarea':'input');
    input.dataset.inlineValue='';
    input.setAttribute('aria-label','Изменить поле «'+tabs[keys.indexOf(key)].textContent+'»');
    if(key==='date') input.type='date';
    else input.maxLength=key==='number'?40:260;
    input.value=fieldText(value);
    const y=parseFloat(hit.style.top);
    input.style.top=Math.max(0,Math.min(100,y))+'%';
    input.style.transform='translate(-50%,'+(y>75?'-100%':y<25?'0':'-50%')+')';
    input.onkeydown=event=>{
      event.stopPropagation();
      if(event.key==='Escape'){event.preventDefault();input.remove();hit.focus();}
      if(event.key==='Enter' && !event.shiftKey){event.preventDefault();input.blur();}
    };
    input.onblur=()=>{
      if(input.isConnected && editable() && input.value!==fieldText(value)) setText(key,input.value);
      input.remove();
    };
    marks.append(input);
    input.focus({preventScroll:true});
    if(key!=='date')input.select();
  }
  signal.addEventListener('abort',()=>marks.querySelector('[data-inline-value]')?.remove(),{once:true});
  const hits = keys.map((key,i) => {
    const hit = document.createElement('button');
    hit.type = 'button';
    hit.setAttribute('aria-label','Выбрать поле «'+tabs[i].textContent+'»');
    hit.innerHTML = '<span></span><span></span>';
    marks.append(hit);
    tabs[i].onclick = () => {
      if (phone.open) enlarged = true;
      choose(key);
      if (!phone.open) focusField();
    };
    let moved = false;
    hit.onclick = () => {
      choose(key);
      if (!moved && media.matches) openPhone(true);
      else if (!moved && hit.closest('#organizationWorkspace')) editOnPaper(key,hit);
      moved = false;
    };
    hit.onpointerdown = e => {
      if (e.button !== 0 || !editable() || drag) return;
      moved = false;
      const edge = e.target.tagName === 'SPAN' && current === key ? (e.target === hit.firstChild ? -1 : 1) : 0;
      choose(key);
      hit.setPointerCapture(e.pointerId);
      drag = { edge, id:e.pointerId, x:e.clientX, y:e.clientY, field:layout()[key], moved:false };
    };
    hit.onpointermove = e => {
      if (!editable() || e.pointerId !== drag?.id || current !== key) return;
      const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
      if (!drag.moved && Math.hypot(dx,dy)<3) return;
      const a = drag.field, edge = drag.edge, offset = dx/marks.clientWidth;
      let changed;
      if (edge) {
        const width = clamp(a.width+edge*offset,.05,1);
        changed = change({width,x:a.x+edge*(width-a.width)/2},!drag.moved);
      } else {
        const x = a.x+offset;
        changed = change({x:Math.abs(dx)>3 && Math.abs(x-.5)<.008 && !e.altKey ? .5 : x,
          y:a.y+dy/marks.clientHeight},!drag.moved);
      }
      drag.moved ||= changed;
      moved = true;
    };
    // Consume the drag gesture. Otherwise Chromium may treat it as a fling
    // and swallow the next tap on the toolbar to stop scrolling.
    hit.addEventListener('touchmove', event => {
      if (drag && event.cancelable) event.preventDefault();
    }, {passive:false});
    hit.onlostpointercapture = () => { drag = null; };
    hit.onkeydown = e => {
      const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
      if (!delta || !editable()) return;
      e.preventDefault();
      choose(key);
      const step = e.shiftKey ? .01 : .001, a = layout()[key];
      change({x:a.x+delta[0]*step,y:a.y+delta[1]*step});
    };
    hit.ondblclick = () => scale(zoom === 1 ? 2 : 1);
    return hit;
  });
  // The original form owns all record values. A pending line only paints this
  // dialog until Apply. Never turn a selected service into unlinked free text.
  const phone = $('phone'), sheet = $('sheet'), stage = $('stage'), paper = $('paper');
  const screen = paper.querySelector('canvas'), media = matchMedia('(max-width:600px)');
  const controls = $('format'), heading = shadow.querySelector('.heading'), entry = $('entry');
  const launch = host.closest('.certificate-layout').querySelector('[data-phone-editor]');
  const viewport = window.visualViewport;
  let editing = false, enlarged = false, folded = false, phoneFrame = 0;
  let typedBack = [], typedForward = [], lastText;
  const labels = keys.map((key,i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label',tabs[i].textContent);
    b.onclick = () => {
      if (editing && !applyEntry()) return;
      choose(key);
      beginEntry();
    };
    paper.append(b);
    return b;
  });
  function sizePhone() {
    if (!phone.open) return;
    const h = viewport?.height || innerHeight;
    phone.style.top = (viewport?.offsetTop || 0)+'px';
    phone.style.height = h+'px';
    phone.classList.toggle('short',h<555);
    const w = stage.clientWidth, area = stage.clientHeight, ratio = image.width/image.height;
    const field = layout()[current];
    let width = Math.max(1,Math.min(w-30,(area-30)*ratio));
    if (enlarged) {
      const size = metrics[current]?.size || field.size*height;
      const ctx=screen.getContext('2d');
      ctx.save();
      ctx.font=size+'px "'+(field.font || family())+'"';
      const textWidth=Math.max(1,ctx.measureText($(current).value || '').width);
      ctx.restore();
      const fitText = (w-34)*image.width/Math.min(field.width*image.width,textWidth+size);
      width = Math.max(width,Math.min(w*2.35,Math.max((w-34)/field.width,
        Math.min(fitText,18*image.width/size))));
    }
    const paperHeight = width/ratio;
    const offset = (space, length, center) => length <= space ? (space-length)/2 :
      clamp(space/2-center*length,space-length,0);
    Object.assign(paper.style,{width:width+'px',height:paperHeight+'px',
      left:offset(w,width,field.x)+'px', top:offset(area,paperHeight,field.y)+'px'});
    $('fit').hidden = !enlarged;
    // Keep a single native input above the selected inscription, inside the visual viewport.
    // The full-size export canvas is not modified until the user applies the edit.
    const input=$(current);
    const overlay=editing && !input.readOnly && enlarged && area>=125;
    entry.toggleAttribute('data-on-paper',overlay);
    if(overlay) {
      const fieldBox=labels[keys.indexOf(current)].getBoundingClientRect();
      const bounds=phone.getBoundingClientRect();
      const inputHeight=current==='procedure' ? Math.min(92,Math.max(52,fieldBox.height+14)) : 46;
      const inputWidth=Math.min(w-32,Math.max(182,fieldBox.width+16));
      const x=fieldBox.left-bounds.left+(fieldBox.width-inputWidth)/2;
      const y=fieldBox.top-bounds.top+(fieldBox.height-inputHeight)/2;
      entry.style.setProperty('--edit-width',inputWidth+'px');
      entry.style.setProperty('--edit-height',inputHeight+'px');
      entry.style.setProperty('--edit-left',clamp(x,16,w-inputWidth-16)+'px');
      entry.style.setProperty('--edit-top',clamp(y,stage.offsetTop+8,stage.offsetTop+area-inputHeight-8)+'px');
    }
  }
  function fieldText(record) {
    return {procedure:record.procedure, date:record.issued_on, number:record.number}[current];
  }
  function renderPhone() {
    if (!phone.open) return;
    if (!editable() || view.hasAttribute('data-placing')) { closePhone(); return; }
    const input = $(current), note = $('notice');
    note.hidden = true;
    let info = {}, problem = '';
    try {
      const record = readRecord();
      const text = fieldText(record);
      const linked = current==='procedure' && record.service_id != null;
      const automatic = current==='number' && record.number_mode==='auto';
      input.readOnly = linked || automatic;
      if (editing) {
        record[current==='date'?'issued_on':current] = input.value.trim();
        $('count').textContent = input.maxLength>0 ? input.value.length+' / '+input.maxLength : '';
      }
      info = R.renderPreview(screen,image,record,record.layout,record.font_family);
      if (!editing) {
        $('editText').querySelector('span').textContent =
          (current==='date' && text ? R.dateLabel(text) : text) || 'Добавить текст';
      }
      const field = layout()[current];
      $('hint').textContent = linked ? 'Услуга из каталога. Изменить можно в форме выдачи.' :
        automatic ? 'Номер назначается автоматически.' :
        (field.font || family())+' · '+Math.round(info[current]?.size || field.size*height)+' px';
    } catch {
      problem = 'Проверь текст и размер поля. Надпись не помещается.';
    }
    note.textContent = problem;
    note.hidden = !problem;
    $('accept').disabled = !!problem;
    $('finish').disabled = editing && !!problem;
    labels.forEach((b,i)=>{
      b.hidden = folded;
      b.setAttribute('aria-pressed',String(current===keys[i]));
      b.style.cssText = hits[i].style.cssText;
      if (editing && current===keys[i]) {
        const m = info[current], size = (m?.size || layout()[current].size*height)/height;
        const extra = (m?.lines.length || 1)-1;
        b.style.height = (size*(1.3+extra*1.12)+12/height)*100+'%';
        b.style.top = (layout()[current].y-(.34+extra*.56)*size)*100+'%';
      }
    });
    $('undo').disabled = editing ? !typedBack.length : !back.length;
    $('redo').disabled = editing ? !typedForward.length : !forward.length;
    sizePhone();
  }
  function refreshPhone() {
    if (!phone.open || phoneFrame) return;
    phoneFrame = requestAnimationFrame(()=>{ phoneFrame=0; renderPhone(); });
  }
  function mode(edit, fold=false) {
    editing = edit;
    folded = fold;
    controls.hidden = edit || fold;
    entry.hidden = !edit;
    $('expand').hidden = !fold;
    $('handle').setAttribute('aria-label',fold?'Развернуть настройки':'Свернуть настройки');
    if (!edit && entry.contains(shadow.activeElement)) shadow.activeElement.blur();
    sheet.scrollTop = 0;
    renderPhone();
  }
  function beginEntry() {
    if (!editable()) return;
    let record;
    try { record = readRecord(); } catch { renderPhone(); return; }
    enlarged = true;
    const input = $(current);
    entry.querySelector('strong').textContent = tabs[keys.indexOf(current)].textContent;
    keys.forEach(k=>$(k).hidden=k!==current);
    lastText = input.value = fieldText(record);
    typedBack = []; typedForward = [];
    mode(true);
    input.focus({preventScroll:true});
    if (!input.readOnly && current!=='date') input.setSelectionRange(input.value.length,input.value.length);
  }
  function applyEntry() {
    if (!editing) return true;
    if (!editable()) return false;
    renderPhone();
    if ($('accept').disabled || !phone.open) return false;
    const input = $(current);
    if (!input.readOnly && input.value!==fieldText(readRecord())) setText(current,input.value);
    enlarged = false;
    mode(false);
    return true;
  }
  function typeHistory(from,to) {
    if (!from.length) return;
    to.push(lastText);
    lastText = $(current).value = from.pop();
    renderPhone();
  }
  entry.oninput = () => {
    typedBack.push(lastText);
    if (typedBack.length>80) typedBack.shift();
    typedForward.length = 0;
    lastText = $(current).value;
    refreshPhone();
  };
  function openPhone(edit=false) {
    if (!media.matches || phone.open || !editable() || host.inert || view.hasAttribute('data-placing')) return;
    panel.dataset.phoneOpen = '';
    panel.style.minHeight = panel.offsetHeight+'px';
    phone.querySelector('header').insertBefore($('undo'),$('finish'));
    phone.querySelector('header').insertBefore($('redo'),$('finish'));
    sheet.insertBefore(controls,entry);
    enlarged = false;
    $('follow').hidden = true;
    phone.showModal();
    mode(false);
    if (edit) beginEntry();
  }
  function closePhone() {
    if (!panel.hasAttribute('data-phone-open')) return;
    delete panel.dataset.phoneOpen;
    for (const k of keys) $(k).value = "";
    typedBack = []; typedForward = []; lastText = "";
    cancelAnimationFrame(phoneFrame);
    phoneFrame = 0;
    phone.close();
    heading.insertBefore($('undo'),$('frames'));
    heading.insertBefore($('redo'),$('frames'));
    heading.after(controls);
    controls.hidden = false;
    panel.style.minHeight = '';
    screen.width = screen.height = 0;
    editing = folded = enlarged = false;
    if (!signal.aborted) sync(metrics);
  }
  function leave() {
    if (editing) { enlarged=false; mode(false); }
    else closePhone();
  }
  launch.addEventListener('click',()=>openPhone(),{signal});
  $('finish').onclick = ()=>{ if (applyEntry()) closePhone(); };
  $('exit').onclick = leave;
  phone.oncancel = event=>{ event.preventDefault(); leave(); };
  phone.onclose = ()=>{ if (!phone.open) closePhone(); };
  $('editText').onclick = beginEntry;
  $('accept').onclick = applyEntry;
  $('fit').onclick = ()=>{ enlarged=false; sizePhone(); };
  function fold(value) {
    if (!applyEntry()) return;
    enlarged=false;
    mode(false,value);
  }
  $('expand').onclick = ()=>fold(false);
  let startY, swiped = false;
  $('handle').onpointerdown = event=>{
    startY=event.clientY; swiped=false;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  $('handle').onpointerup = event=>{
    swiped=Math.abs(event.clientY-startY)>18;
    if (swiped) fold(event.clientY>startY);
  };
  $('handle').onclick = event=>{ if (!swiped || !event.detail) fold(!folded); };
  const observer = new ResizeObserver(()=>{
    sizePhone();
    const target = shadow.activeElement;
    if (phone.open && sheet.contains(target)) target.scrollIntoView({block:'nearest',behavior:'instant'});
  });
  observer.observe(stage);
  viewport?.addEventListener('resize',sizePhone,{signal});
  viewport?.addEventListener('scroll',sizePhone,{signal});
  media.addEventListener('change',()=>{if (!media.matches && phone.open && applyEntry()) closePhone();},{signal});
  signal.addEventListener('abort',()=>{ observer.disconnect(); closePhone(); },{once:true});

  const refreshPreview = followField({
    panel, shadow, view, hits, tabs, signal, selection:()=>keys.indexOf(current),
    fieldInfo(index) {
      const key = keys[index], field = layout()[key];
      const size = Math.round(metrics[key]?.size || field.size*height);
      return (field.font || family())+' · '+size+' px';
    }
  });
  function sync(info = {}) {
    refreshPreview();
    refreshPhone();
    metrics = info;
    const fields = layout(), a = fields[current];
    const pressed = (b, value) => b.setAttribute('aria-pressed',String(!!value));
    keys.forEach((k,i) => {
      const field = fields[k], m = info[k], lines = m?.lines.length || 1, size = (m?.size || field.size*height)/height;
      const hit = hits[i];
      pressed(tabs[i],k===current);
      pressed(hit,k===current);
      hit.hidden = !visible;
      Object.assign(hit.style,{
        left:field.x*100+'%', top:(field.y-(.34+(lines-1)*.56)*size)*100+'%',
        width:field.width*100+'%', height:(size*(1.3+(lines-1)*1.12)+12/height)*100+'%'
      });
    });
    pressed($('frames'),visible);
    for (const k of ['italic','bold']) pressed($(k),a[k]);
    for (const b of all('[data-align]')) pressed(b,+b.dataset.align===(a.align??1));
    for (const k of ['x','y','width']) $(k).value = percent(a[k]);
    $('size').value = Math.round(a.size*height);
    $('spacing').value = a.spacing ?? 0;
    $('color').value = a.color || '#111111';
    const name = a.font || family();
    $('font').firstElementChild.textContent = name;
    $('font').setAttribute('aria-label','Шрифт: ' + name);
    $('font').style.fontFamily = '"' + name + '"';
    $('font').toggleAttribute('data-calligraphic', name === 'Gabriola');
    $('undo').disabled = !back.length;
    $('redo').disabled = !forward.length;
  }
  const setSize = n => change({size:+(clamp(Math.round(n),minSize,maxSize)/height).toFixed(7)});
  for (const k of ['x','y','size','width','spacing']) {
    $(k).onchange = e => {
      const n = e.target.valueAsNumber;
      if (!Number.isFinite(n)) sync(metrics);
      else if (k === 'size') setSize(n);
      else change({[k]: k === 'spacing' ? clamp(Math.round(n),-2,20) : n/100});
    };
    $(k).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
  }
  $('font').onclick = () => {
    const selected = layout()[current].font || '';
    const options = [{name:family(),value:'',inherited:true}];
    for (const name of R.library) {
      if (name !== family() || name === selected) options.push({name,value:name});
    }
    pickFont(options, selected, font => change({font}), signal, current);
  };
  for (const k of ['bold','italic']) $(k).onclick = () => change({[k]:!layout()[current][k]});
  $('smaller').onclick = () => setSize(+$('size').value-1);
  $('larger').onclick = () => setSize(+$('size').value+1);
  for (const b of all('[data-align]')) b.onclick = () => change({align:+b.dataset.align});
  $('color').oninput = e => change({color:e.target.value});
  $('reset').onclick = () => {
    const {x,y,width} = R.fields[current];
    change({x,y,width,spacing:0});
    if (!phone.open) focusField();
  };
  $('undo').onclick = () => editing ? typeHistory(typedBack,typedForward) : restore(back,forward);
  $('redo').onclick = () => editing ? typeHistory(typedForward,typedBack) : restore(forward,back);
  $('minus').onclick = () => scale(zoom-.5);
  $('plus').onclick = () => scale(zoom+.5);
  $('zoom').onclick = () => scale(1);
  $('frames').onclick = () => { visible = !visible; sync(metrics); };
  function shortcut(event) {
    if (editing || !(event.ctrlKey || event.metaKey) || event.code !== 'KeyZ' || !editable()) return;
    event.preventDefault();
    if (event.shiftKey) restore(forward,back);
    else restore(back,forward);
  }
  panel.addEventListener('keydown',shortcut);
  marks.addEventListener('keydown',shortcut,{signal});
  scale(1);
  return {sync, forget:() => store(null)};
}
