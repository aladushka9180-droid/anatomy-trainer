(() => {
  'use strict';
  const labels = {
    unavailable:'Служба подключения пока недоступна для этого профиля. Настройки бота продолжают работать.',
    offline:'Для подключения нужен интернет. Проверьте соединение и повторите попытку.',
    session:'Откройте рабочий профиль мастера и войдите в кабинет заново.',
    unsupported:'Откройте кабинет по защищённому соединению в современном браузере.',
    failed:'Не удалось получить код. Повторите попытку позже.',
    expired:'Время подключения истекло. Запросите новый код.',
    busy:'Подключение уже открыто в другой вкладке. Завершите его там или подождите две минуты.',
    cooldown:'Подождите несколько секунд перед повторным подключением.',
    cancelled:'Подключение отменено.',
    limited:'Telegram временно ограничил вход. Повторите попытку позже.',
    wrong_phone:'Номер не совпадает с рабочим номером мастера. Выберите нужный аккаунт в Telegram.',
    two_factor:'Telegram требует облачный пароль. Для такого аккаунта нужна отдельная привязка. Не передавайте пароль другим людям.'
  };
  const encode = value => new TextEncoder().encode(value);

  async function unpack(sealed, privateKey, id) {
    if (typeof sealed !== 'string' || sealed.length > 4096) throw Error();
    const data = Uint8Array.from(atob(sealed), char => char.charCodeAt(0));
    const subtle = crypto.subtle;
    const remote = await subtle.importKey('raw', data.slice(0,65), {name:'ECDH',namedCurve:'P-256'}, false, []);
    const shared = await subtle.deriveBits({name:'ECDH', public:remote}, privateKey, 256);
    const base = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    const key = await subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:encode(id),info:encode('eldion-qr-v1')},
      base, {name:'AES-GCM',length:256}, false, ['decrypt']);
    const cells = new Uint8Array(await subtle.decrypt({
      name:'AES-GCM',iv:data.slice(65,77),additionalData:encode(id)
    }, key, data.slice(77)));
    const n = cells[0];
    if (n < 29 || n > 185 || n % 4 !== 1 || cells.length !== 1 + Math.ceil(n*n/8)) throw Error();
    return cells;
  }

  function draw(canvas, cells) {
    const n = cells[0], scale = Math.max(1, Math.floor(236/n));
    canvas.width = canvas.height = n * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = '#000';
    for (let i=0; i<n*n; i++) {
      if (cells[1+(i>>3)] & (1<<(i%8))) ctx.fillRect(i%n*scale, Math.floor(i/n)*scale, scale, scale);
    }
    cells.fill(0);
    canvas.hidden = false;
  }

  function bind({ rpc, context }) {
    const modal = document.createElement('dialog');
    modal.id = 'tgPairDialog';
    modal.setAttribute('aria-labelledby','tgPairTitle');
    modal.setAttribute('aria-describedby','tgPairMessage');
    modal.innerHTML = `
      <h2 id="tgPairTitle">Рабочий Telegram</h2>
      <p id="tgPairMessage" role="status" aria-live="polite"></p>
      <canvas id="tgPairCanvas" role="img" aria-label="Одноразовый QR-код для входа в Telegram" hidden></canvas>
      <div id="tgPairSteps" hidden>
        <div id="tgPairExpiry"></div>
        <ol>
          <li>На телефоне откройте рабочий аккаунт Telegram.</li>
          <li>В настройках выберите «Устройства» → «Подключить устройство».</li>
          <li>Наведите камеру на код и подтвердите вход в Eldion Pro.</li>
        </ol>
        <p>Привязка даёт серверу Eldion доступ к аккаунту и переписке. Используйте рабочий аккаунт. Никому не показывайте код.</p>
      </div>
      <div class="tg-pair-actions">
        <button id="tgPairRetry" class="primary" type="button" hidden>Повторить</button>
        <button id="tgPairCancel" class="secondary-button" type="button" autofocus>Отменить</button>
      </div>`;
    document.body.append(modal);
    const get = id => document.getElementById(id);
    const open = get('tgPairOpen'), dialog = get('tgPairDialog'), message = get('tgPairMessage');
    const retry = get('tgPairRetry'), cancel = get('tgPairCancel'), canvas = get('tgPairCanvas');
    const steps = get('tgPairSteps'), hint = get('tgPairHint'), expiry = get('tgPairExpiry');
    const original = hint.textContent;
    let active;
    const valid = run => active === run && dialog.open && context()?.scope === run.scope;

    function clearCode() {
      canvas.hidden = true;
      canvas.width = canvas.height = 0;
      steps.hidden = true;
      expiry.textContent = '';
    }
    function send(run, action, key = null) {
      return rpc({p_organization:run.org,p_master:run.user,p_request:run.id,p_action:action,p_key:key});
    }
    function abandon(run) {
      if (run?.id) void send(run,'cancel').catch(()=>{});
    }
    function stop(shouldCancel = true) {
      const run = active;
      active = null;
      if (run) {
        clearTimeout(run.poll);
        clearInterval(run.timer);
        run.privateKey = run.sealed = null;
        if (shouldCancel) abandon(run);
      }
      clearCode();
    }
    function reset() {
      stop();
      if (dialog.open) dialog.close();
      hint.textContent = original;
      open.textContent = 'Подключить по QR-коду';
    }
    function finish(state, enabled = false) {
      stop(state === 'failed' || state === 'offline' || state === 'expired' || state === 'unavailable');
      cancel.textContent = 'Закрыть';
      if (state === 'linked') {
        hint.textContent = enabled ? 'Аккаунт привязан. Отправка разрешена в настройках.' :
          'Аккаунт привязан. Отправка уведомлений пока выключена.';
        open.textContent = 'Проверить подключение';
        message.textContent = hint.textContent + ' Чтобы отозвать доступ, завершите сеанс Eldion Pro в разделе «Устройства» Telegram.';
      } else {
        message.textContent = labels[state] || labels.failed;
      }
      retry.hidden = ['linked','two_factor','limited','session','unsupported'].includes(state);
    }

    async function request(run, action, key) {
      try {
        const started = performance.now();
        const { data, error } = await send(run,action,key);
        if (!valid(run)) {
          if (action === 'start') abandon(run);
          return;
        }
        if (error || !data?.state) {
          finish(!navigator.onLine ? 'offline' : ['PGRST202','42883'].includes(error?.code) ? 'unavailable' : 'failed');
          return;
        }
        if (data.state === 'ready' && !run.id) {
          const pair = await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
          const pub = new Uint8Array(await crypto.subtle.exportKey('spki',pair.publicKey));
          if (!valid(run)) return;
          run.id = crypto.randomUUID();
          run.privateKey = pair.privateKey;
          return request(run, 'start', btoa(String.fromCharCode(...pub)));
        }
        if (data.state === 'qr') {
          if (!Number.isFinite(data.ttl) || data.ttl > 65000) throw Error();
          const until = started + data.ttl;
          if (run.sealed !== data.sealed && until > performance.now()) {
            const cells = await unpack(data.sealed,run.privateKey,run.id);
            if (!valid(run) || until <= performance.now()) {
              cells.fill(0);
              if (!valid(run)) return;
            } else {
              run.sealed = data.sealed;
              run.until = until;
              draw(canvas,cells);
              steps.hidden = false;
              message.textContent = 'Сканируйте код с другого устройства.';
              retry.hidden = true;
              cancel.textContent = 'Отменить';
              tick(run);
            }
          }
        } else if (data.state === 'waiting') {
          clearCode();
          message.textContent = 'Получаем одноразовый код…';
        } else {
          finish(data.state,data.enabled === true);
          return;
        }
        if (valid(run)) run.poll = setTimeout(()=>request(run,'status'),1250);
      } catch {
        if (valid(run)) finish(navigator.onLine ? 'failed' : 'offline');
      }
    }

    function tick(run) {
      if (active !== run) return;
      if (!valid(run)) return reset();
      const now = performance.now();
      if (!navigator.onLine) return finish('offline');
      if (now > run.limit) return finish('expired');
      if (canvas.hidden) return;
      if (run.until <= now) {
        clearCode();
        message.textContent = 'Обновляем код…';
      } else expiry.textContent = 'Код действует ещё ' + Math.ceil((run.until-now)/1000) + ' с';
    }
    function start() {
      stop();
      retry.hidden = true;
      cancel.textContent = 'Отменить';
      hint.textContent = original;
      message.textContent = 'Проверяем подключение…';
      if (!dialog.open) dialog.showModal();
      if (!navigator.onLine) return finish('offline');
      const current = context();
      if (!current) return finish('session');
      if (!window.isSecureContext || !crypto.subtle || !crypto.randomUUID) return finish('unsupported');
      const run = active = {...current, id:null, limit:performance.now()+105000};
      run.timer = setInterval(()=>tick(run),250);
      void request(run,'status');
    }
    retry.addEventListener('click', start);
    cancel.addEventListener('click', ()=>{ stop(); dialog.close(); });
    dialog.addEventListener('cancel', ()=>stop());
    dialog.addEventListener('close', ()=>{ if (!dialog.open) stop(); });
    window.addEventListener('pagehide', reset);
    window.addEventListener('minuta:provider-session-reset', reset);
    document.addEventListener('visibilitychange', ()=>{ if (document.hidden && active) reset(); });
    window.addEventListener('offline', ()=>{ if (active) finish('offline'); });
    return {reset,start};
  }
  window.EldionTelegramQR = { bind };
})();
