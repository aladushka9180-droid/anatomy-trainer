// Formatting lives inside the certificate form. Only the renderer paints the export canvas.
const markup = `
<div id="follow" aria-hidden="true" hidden>
  <canvas></canvas><div><strong></strong><small></small></div><canvas></canvas>
</div>
<div class="heading"><strong>Оформление</strong>
  <button id="undo" aria-label="Отменить" data-i="undo"></button>
  <button id="redo" aria-label="Повторить" data-i="redo"></button>
  <button id="frames" data-i="frame">Поля</button>
</div>
<div id="fields" role="group" aria-label="Поле на сертификате">
  <button>Процедура</button><button>Дата</button><button>Номер</button>
</div>
<div class="row">
  <select id="font" aria-label="Шрифт"></select>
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
<button id="recover" hidden>Восстановить несохранённое оформление</button>`;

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
    if (!media.matches || paper.hidden || view.hasAttribute('data-placing') || !panel.getClientRects().length) {
      card.hidden = true;
      return;
    }
    const box = panel.getBoundingClientRect();
    const start = viewport?.offsetTop || 0;
    const top = Math.max(start,nav?.getBoundingClientRect().bottom || 0) + 5;
    const end = start + (viewport?.height || innerHeight);
    const bottom = Math.min(end,footer?.getBoundingClientRect().top || end)-5;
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

export async function openStudio({ host, view, marks, height, signal, editable, recoveryKey, layout, family, apply }) {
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
    undo:'M9 5 3 11l6 6M4 11h10q7 0 7 8', redo:'M15 5l6 6-6 6M20 11H10q-7 0-7 8',
    minus:'M5 12h14', plus:'M5 12h14M12 5v14',
    frame:'M4 7V4h3m10 0h3v3M4 17v3h3m10 0h3v-3M8 9V8h8v1m-4-1v8m-2 0h4',
    left:'M3 5h18M3 10h12M3 15h18M3 20h10', center:'M3 5h18M6 10h12M3 15h18M7 20h10',
    rightalign:'M3 5h18M9 10h12M3 15h18M11 20h10'
  };
  for (const b of all('button')) {
    b.type = 'button';
    if (b.dataset.i) b.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[b.dataset.i]+'"/></svg>');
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
  $('font').add(new Option('Из макета',''));
  for (const f of R.studioFonts) {
    const opt = new Option(f,f);
    opt.style.fontFamily = f;
    $('font').add(opt);
  }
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

  const hits = keys.map((key,i) => {
    const hit = document.createElement('button');
    hit.type = 'button';
    hit.setAttribute('aria-label','Выбрать поле «'+tabs[i].textContent+'»');
    hit.innerHTML = '<span></span><span></span>';
    marks.append(hit);
    tabs[i].onclick = () => { choose(key); focusField(); };
    hit.onclick = () => choose(key);
    hit.onpointerdown = e => {
      if (e.button !== 0 || !editable() || drag) return;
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
    $('font').options[0].textContent = family();
    $('font').options[0].title = 'Шрифт макета';
    for (const option of $('font').options) option.hidden = option.value === family() && a.font !== family();
    $('font').value = a.font || '';
    $('font').style.fontFamily = a.font || family();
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
  $('font').onchange = e => change({font:e.target.value});
  for (const k of ['bold','italic']) $(k).onclick = () => change({[k]:!layout()[current][k]});
  $('smaller').onclick = () => setSize(+$('size').value-1);
  $('larger').onclick = () => setSize(+$('size').value+1);
  for (const b of all('[data-align]')) b.onclick = () => change({align:+b.dataset.align});
  $('color').oninput = e => change({color:e.target.value});
  $('reset').onclick = () => {
    const {x,y,width} = R.fields[current];
    change({x,y,width,spacing:0});
    focusField();
  };
  $('undo').onclick = () => restore(back,forward);
  $('redo').onclick = () => restore(forward,back);
  $('minus').onclick = () => scale(zoom-.5);
  $('plus').onclick = () => scale(zoom+.5);
  $('zoom').onclick = () => scale(1);
  $('frames').onclick = () => { visible = !visible; sync(metrics); };
  function shortcut(event) {
    if (!(event.ctrlKey || event.metaKey) || event.code !== 'KeyZ' || !editable()) return;
    event.preventDefault();
    if (event.shiftKey) restore(forward,back);
    else restore(back,forward);
  }
  panel.addEventListener('keydown',shortcut);
  marks.addEventListener('keydown',shortcut,{signal});
  scale(1);
  return {sync, forget:() => store(null)};
}
