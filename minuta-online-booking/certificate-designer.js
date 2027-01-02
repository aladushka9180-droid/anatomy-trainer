(function () {
  'use strict';
  const sourceURL = document.currentScript?.src;
  let detectorLoad;
  function loadDetector() {
    if(window.MinutaCertificateLayoutDetector)return Promise.resolve(window.MinutaCertificateLayoutDetector);
    if(!detectorLoad)detectorLoad=new Promise((resolve,reject)=>{
      if(!sourceURL){reject(new Error('recognition_unavailable'));return;}
      const script=document.createElement('script');
      const detectorURL=new URL('certificate-layout-detector.js',sourceURL);
      detectorURL.search=new URL(sourceURL).search;
      script.src=detectorURL.href;
      script.onload=()=>window.MinutaCertificateLayoutDetector?resolve(window.MinutaCertificateLayoutDetector):reject(new Error('recognition_unavailable'));
      script.onerror=()=>{script.remove();reject(new Error('recognition_unavailable'))};document.head.append(script);
    }).catch(reason=>{detectorLoad=null;throw reason});
    return detectorLoad;
  }
  function createController(options) {
    const root = options.root || options.$?.('#certificateDesignerPanel');
    if (!root) throw new Error('certificate_root_required');
    const R = window.MinutaCertificateRenderer;
    if (!R) throw new Error('certificate_renderer_required');
    const repository = options.repository || (options.db ? createRepository(options.db) : null);
    if (!repository) throw new Error('certificate_repository_required');
    let organization = null, revision = 0, busy = false, workspace = null;
    let template = null, image = null, record = null, intent = null, renderRevision = 0, viewing = false, selectedClient = null, clientRevision = 0, copyValidity = null;
    const loadedFonts = new Map(), loadingFonts = new Map();
    let invalidLayoutInput = null;
    let detectionRevision=0, detectionJob=null, detecting=false;
    let manualExpiry = false;
    let activeDraft=null, draftIntent=null, draftsRevision=0, draftsCursor=null;
    const $ = selector => root.querySelector(selector);
    root.classList.add('certificate-designer');
    const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
    const chevron = icon('M6 9l6 6 6-6');
    root.innerHTML = `<div class="certificate-heading">
      <button type="button" data-workspace-nav aria-expanded="false" aria-label="Разделы организации" hidden>☰</button><h3>Сертификаты</h3><span data-certificate-demo hidden>Образец</span>
      <button type="button" class="cm-primary" data-create-now hidden>＋ Создать сертификат</button>
      <button type="button" data-cert-jump aria-expanded="false" aria-controls="certSectionTabs"><span>Создать</span>${chevron}</button>
      <div id="certSectionTabs" class="certificate-tabs" role="tablist" aria-label="Сертификаты">
        ${[['overview','Обзор'],['create','Создать'],['templates','Мои шаблоны'],['history','Выданные'],['drafts','Черновики'],['settings','Настройки']].map(([key,title])=>`<button type="button" role="tab" aria-selected="${key==='create'}" data-tab="${key}">${title}</button>`).join('')}
      </div>
    </div>
    <section data-panel="overview" hidden>
      <div class="cm-stats cm-card">
        <button type="button" data-summary="active"><strong>…</strong>Действуют</button>
        <button type="button" data-summary="expiring"><strong>…</strong>Истекают</button>
        <button type="button" data-summary="drafts"><strong>…</strong>Черновики</button>
      </div>
      <div class="cm-layout"><div class="cm-stack">
        <section class="cm-card"><div class="cm-title"><h4>Скоро истекают</h4><button type="button" data-go="expiring">Смотреть все</button></div>
          <div data-soon></div></section>
        <section class="cm-card"><div class="cm-title"><h4>Продолжить работу</h4><button type="button" data-go="drafts">Черновики</button></div>
          <div data-resume></div></section>
      </div><section class="cm-card"><div class="cm-title"><h4>Мой шаблон</h4><button type="button" data-go="templates">Все шаблоны</button></div><div data-featured></div></section></div>
    </section>
    <section data-panel="templates" hidden>
      <div class="cm-title"><h4>Мои шаблоны</h4><button type="button" data-upload-blank>Загрузить бланк</button></div>
      <div class="cm-grid" data-saved-cards></div>
      <h4>Готовые оформления</h4><div class="cm-grid" data-starter-cards></div>
    </section>
    <section data-panel="settings" hidden>
      <form class="cm-layout" data-defaults>
        <section class="cm-card cm-stack"><h4>Нумерация и сроки</h4>
          <label>Нумерация<select data-default-number><option value="manual">Ввести вручную</option><option value="auto">Автоматически</option></select></label>
          <small data-number-note></small>
          <label>Срок действия<select data-default-months>${[1,3,6,12].map(m=>`<option value="${m}">${m} ${m===1?'месяц':m===3?'месяца':'месяцев'}</option>`).join('')}</select></label>
          <label>Напомнить за, дней<input type="number" min="0" max="365" required data-default-lead></label>
          <small>Для новых сертификатов в этой организации на этом устройстве. Текущий черновик и выданные сертификаты не изменятся.</small>
          <div class="certificate-buttons"><button type="reset">Отмена</button><button type="submit" class="cm-primary">Сохранить</button></div>
          <span data-default-state role="status"></span>
        </section>
        <section class="cm-card cm-stack"><h4>Оформление</h4><div data-default-preview></div>
          <label>Шаблон по умолчанию<select data-default-template></select></label>
          <small>Можно выбрать любой сохранённый шаблон. Готовое оформление сначала сохраните в редакторе.</small>
        </section>
      </form>
    </section>
      <p class="certificate-message" role="status" data-message></p><p class="certificate-error" role="alert" data-error hidden></p>
      <div data-panel="create"><div class="certificate-layout"><form class="certificate-form" data-form>
        <div class="certificate-template">
          <span class="certificate-thumb">${icon('M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2 M3 17l5-5 4 4 5-6 4 5 M10 8a1.5 1.5 0 1 0-3 0 1.5 1.5 0 1 0 3 0')}</span>
          <label>Макет<select data-template aria-label="Макет"></select></label>
          <button type="button" data-studio disabled aria-label="Загрузить бланк">${icon('M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5')}<span>Загрузить бланк</span></button>
          <input type="file" data-studio-image accept="image/png,image/jpeg,image/webp" hidden>
        </div>
        <div class="certificate-service">
          <div class="cert-modes" role="group" aria-label="Содержание сертификата">
            <button type="button" data-mode="catalog">Услуга</button><button type="button" data-mode="custom">Свой текст</button>
          </div>
          <label class="certificate-mode"><select data-content-mode aria-label="Содержание сертификата"><option value="catalog">Услуга</option><option value="custom">Свой текст</option></select>${chevron}</label>
          <label data-service-wrapper><select data-service aria-label="Услуга" required></select></label>
          <label data-custom-wrapper hidden><textarea data-custom-text rows="3" maxlength="260" aria-label="Текст на сертификате" placeholder="Например, любая услуга на ваш выбор"></textarea><span class="certificate-help">До 260 символов без добавления длительности и сеансов.</span></label>
        </div>
        <div class="certificate-sessions" data-sessions-wrapper>Количество сеансов
          <div><button type="button" data-step="-1" aria-label="Уменьшить количество сеансов">${icon('M5 12h14')}</button>
            <input type="number" aria-label="Количество сеансов" data-sessions min="1" max="1000" step="1" value="1" required>
            <button type="button" data-step="1" aria-label="Увеличить количество сеансов">${icon('M5 12h14 M12 5v14')}</button>
          </div>
        </div>
        <div class="certificate-pair certificate-dates"><label>Дата выдачи<input type="date" data-date required></label><label>Номер<input type="text" data-number aria-label="Номер сертификата" placeholder="Введите номер" maxlength="40" required></label></div>
        <p class="certificate-help" data-number-help></p>
        <div data-design hidden></div>
        <div class="certificate-buttons certificate-save"><button type="button" data-studio-save data-save-template hidden>Сохранить макет</button></div>
        <details data-options><summary>${icon('M3 7h3m5 0h10 M3 17h10m5 0h3 M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0')}Параметры<small data-client-linked hidden>Клиент привязан</small>${chevron}</summary>
          <div class="certificate-form">
        <details data-client-settings><summary data-client-summary>Связать с клиентом (необязательно)</summary><div class="certificate-form">
          <label>Найти клиента<input type="search" data-client-query maxlength="100" placeholder="Имя или телефон"></label>
          <label>Клиент<select data-client><option value="">Без привязки</option></select></label>
          <label data-benefit-wrapper hidden>Учёт сеансов<select data-benefit><option value="">Без учёта остатка</option></select></label>
          <p class="certificate-help">Привязка видна в карточке клиента. Имя и телефон не добавляются на изображение.</p></div></details>
        <label>Нумерация<select data-number-mode><option value="manual">Ввести вручную</option><option value="auto">Автоматически</option></select></label>
        <div class="certificate-pair"><label>Действует по<input type="date" data-expiry required></label><label>Напомнить за, дней<input type="number" min="0" max="365" step="1" value="7" data-remind required></label></div>
        <label>Шрифт<button type="button" data-font-open aria-haspopup="dialog"><span></span>${chevron}</button></label>
        <div data-font-sample aria-live="polite"></div>
        <select data-font hidden aria-label="Шрифт"><option value="Times New Roman">Классический</option><option value="Gabriola">Gabriola</option><option value="History Pro 02">History Pro 02</option></select>
        <small class="certificate-help" data-font-status role="status"></small>
        <details data-template-settings><summary>Загрузить и настроить макет</summary><div class="certificate-form">
          <label>Изображение макета<input type="file" accept="image/png,image/jpeg,image/webp" data-image></label>
          <p class="certificate-help">Загрузи пустой макет. Проверь предложенные места для услуги, даты и номера.</p>
          <div class="certificate-buttons"><button type="button" data-detect>Определить места автоматически</button><button type="button" data-cancel-detect hidden>Указать вручную</button></div>
          <p class="certificate-help" data-detection role="status"></p>
          <label>Поле на макете<select data-field><option value="procedure">Процедура</option><option value="date">Дата выдачи</option><option value="number">Номер</option></select></label>
          <p class="certificate-help">Выбери поле и нажми на макет в месте для текста.</p>
          <div class="certificate-pair"><label>По горизонтали, %<input type="number" min="3" max="97" step=".1" data-x></label><label>По вертикали, %<input type="number" min="3" max="97" step=".1" data-y></label></div>
          <div class="certificate-pair"><label>Ширина поля, %<input type="number" min="5" max="98" step=".1" data-width></label><label>Размер шрифта, % высоты<input type="number" min=".5" max="10" step=".1" data-size></label></div>
        </div></details>
        <div class="certificate-pair">
        <label>Формат файла<select data-format><option value="png">PNG</option><option value="jpg">JPG</option><option value="pdf">PDF</option><option value="webp">WebP</option></select></label>
        <label>Размер для печати и PDF<select data-paper><option value="a5">A5 — 148 × 210 мм</option><option value="a4">A4 — 210 × 297 мм</option></select></label>
        </div>
        <p class="certificate-help" data-print-quality></p>
        <p class="certificate-help" data-draft-help>Сохрани черновик, чтобы продолжить позже с другого устройства в этом кабинете.</p>
          </div>
        </details>
        <div data-record-summary hidden><dl></dl></div><div class="certificate-buttons certificate-actions">
          <button type="button" data-save-draft>${icon('M5 21V5q0-2 2-2h10q2 0 2 2v16l-7-5z')}<span>В черновики</span></button>
          <button type="submit" class="primary" data-issue><span>Выдать сертификат</span>${icon('M3 12h17m-6-6 6 6-6 6')}</button>
          <button type="button" data-fresh-draft hidden>Начать новый</button>
          <button type="button" data-new hidden>Новый сертификат</button>
          <button type="button" data-similar hidden>Создать похожий</button>
        </div>
        <div class="certificate-buttons certificate-export"><button type="button" data-download disabled>Скачать PNG</button><button type="button" data-share disabled>Поделиться</button><button type="button" data-print disabled>Печать</button></div>
        </form>
        <figure class="certificate-preview">
          <figcaption><span data-preview-heading>Предпросмотр</span>
            <button type="button" data-phone-editor hidden>${icon('M15 5l4 4M4 20l4-1L21 6a2 2 0 0 0 0-2l-1-1a2 2 0 0 0-2 0L5 16Z')}Редактировать</button>
            <button type="button" data-layout-edit aria-expanded="false">Редактировать</button>
            <button type="button" data-pick>Макет</button>
            <button type="button" data-guide-start hidden>Разметка</button>
            <button type="button" data-guide-back aria-label="На шаг назад" hidden>←</button>
            <strong data-guide-step aria-live="polite" hidden></strong>
            <button type="button" data-guide-exit aria-label="Отменить расстановку" hidden>×</button>
            <button type="button" data-zoom aria-label="Увеличить сертификат">${icon('M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6')}</button></figcaption>
          <div class="certificate-preview-empty" data-certificate-empty>Загрузи макет, чтобы увидеть сертификат</div>
          <div data-paper-view><div data-paper-wrap><canvas data-canvas hidden role="img" aria-label="Предпросмотр подарочного сертификата"></canvas><div data-marks></div>
            <button type="button" data-placement hidden><img alt=""><span></span></button>
          </div></div>
          <div data-guide-note role="status" hidden></div>
          <div data-guide-result hidden><span>Поля расставлены</span><button type="button" data-guide-edit hidden>Поправить</button><button type="button" data-guide-save title="Сохранить расположение полей">Сохранить макет</button></div>
          <small data-paper-caption></small>
        </figure>
      </div></div>
      <dialog data-approval class="cert-dialog" aria-label="Проверка сертификата">
        <h3>Проверьте сертификат</h3>
        <div class="cert-review"><canvas role="img" aria-label="Бланк перед выдачей"></canvas><dl></dl></div>
        <p>Сертификат появится в истории. Клиенту ничего не отправится.</p>
        <div class="cert-confirm"><button type="button" data-edit-issue autofocus>Изменить</button><button type="button" data-confirm-issue>Подтвердить выдачу</button></div>
      </dialog>
      <dialog data-font-picker class="cert-dialog" aria-label="Выбор шрифта">
        <div class="fp-head">
          <h3 autofocus tabindex="-1">Шрифт<span> сертификата</span></h3>
          <button type="button" data-font-grip aria-label="Развернуть список" aria-expanded="false"></button>
          <button type="button" data-font-close aria-label="Закрыть выбор шрифта">${icon('M6 6l12 12M6 18L18 6')}</button>
        </div>
        <div class="fp-preview">
          <div class="fp-tools">Предпросмотр
            <button type="button" data-font-edit aria-label="Изменить текст">${icon('M4 16L16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4')}</button>
            <button type="button" data-font-zoom aria-label="Увеличить сертификат">${icon('M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5')}</button>
          </div>
          <canvas data-font-paper role="img"></canvas><p data-font-fallback></p>
          <label class="fp-text"><span>Текст на сертификате</span><textarea rows="2" data-font-text maxlength="260"></textarea></label>
        </div>
        <div class="fp-recent" hidden>
          <h4>${icon('M4 9a9 9 0 1 1 0 7M4 4v5h5m3-2v5l3 2')}<span>Недавно использованные</span></h4>
          <div data-font-recent role="group" aria-label="Недавно использованные"></div>
        </div>
        <div class="fp-library">
          <div data-font-tabs role="group" aria-label="Категории шрифтов">
            ${['Все','Рукописные','Классика','Современные'].map((name,i)=>`<button type="button" aria-pressed="${!i}">${name}</button>`).join('')}
          </div>
          <div data-font-choices role="group" aria-label="Шрифты"></div>
        </div>
        <div class="fp-actions"><span>Наведите на шрифт, чтобы примерить его</span>
          <button type="button" data-font-cancel>Отмена</button>
          <button type="button" data-font-apply>Применить</button>
        </div>
      </dialog>
      <dialog data-chooser class="cert-dialog" aria-label="Выбор макета">
        <h3>Выбор макета</h3><div data-choices></div>
        <div class="cert-confirm"><button type="button" data-close-choice>Назад</button><button type="button" data-upload-choice>Загрузить свой макет</button></div>
      </dialog>
      <dialog data-enlarged aria-label="Предпросмотр сертификата"><form method="dialog"><button aria-label="Закрыть предпросмотр">${icon('M5 5l14 14 M19 5L5 19')}</button></form><canvas role="img"></canvas></dialog>
      <div data-panel="history" hidden>
        <div class="certificate-history-controls"><input type="search" aria-label="Поиск сертификатов" placeholder="Номер или текст сертификата" data-search maxlength="180"><div class="cert-period" role="group" aria-label="Срок действия">
            <button type="button" data-period="all" aria-pressed="true">Все</button>
            <button type="button" data-period="active" aria-pressed="false">Действуют</button>
            <button type="button" data-period="expiring" aria-pressed="false">Истекают<span data-reminders hidden></span></button>
            <button type="button" data-period="expired" aria-pressed="false">Истекли</button></div>
          <select hidden aria-label="Срок действия" data-status><option value="all">Все сертификаты</option><option value="active">Действуют</option><option value="expiring">Скоро истекают</option><option value="expired">Истекли</option></select></div>
        <p class="certificate-help" data-history-state role="status" hidden></p><div data-history></div><div class="certificate-buttons"><button type="button" data-more hidden>Показать ещё</button></div></div>
      <div data-panel="drafts" hidden><div class="cert-filter">
        <input type="search" data-draft-search aria-label="Поиск по черновикам" placeholder="Поиск по черновикам" maxlength="260">
        <span data-draft-count aria-live="polite"></span><button type="button" data-draft-sort aria-pressed="false">Сначала новые ↓</button></div><p class="certificate-help" data-drafts-state role="status" hidden></p><div data-drafts></div><div class="certificate-buttons"><button type="button" data-drafts-more hidden>Показать ещё</button></div></div>
      <div class="cm-dock" hidden><button type="button" class="cm-primary" data-go="create">＋ Создать сертификат</button></div>`;
    // The certificate form remains the single source of truth in every view.
    const menu=$('[data-workspace-nav]');
    const embedded=!!root.closest('#organizationWorkspace');
    menu.hidden=!embedded;
    menu.onclick=()=>{
      const open=root.toggleAttribute('data-show-navigation');
      menu.setAttribute('aria-expanded',String(open));
      if(open) root.closest('#organizationWorkspace').querySelector('[data-section-target="certificateDesignerPanel"]')?.focus();
    };
    const approval = $('[data-approval]');
    const chooser = $('[data-chooser]');
    const fontPicker = $('[data-font-picker]'), fontSelect = $('[data-font]');
    for (const name of R.library) fontSelect.add(new Option(name,name));
    fontSelect.value = R.library[0];
    const specimen = 'Массаж на сумму 5000 рублей';
    function paintFace(node, name, text, available = true) {
      node.textContent = text;
      node.style.fontFamily = available ? '"' + name + '"' : '';
      node.toggleAttribute('data-calligraphic', available && ['Gabriola','Great Vibes','Caveat'].includes(name));
    }
    function syncFontSample(available) {
      const name = fontSelect.value;
      const sampleKey = name + ':' + available;
      if ($('[data-font-sample]').dataset.sampleKey === sampleKey) return;
      $('[data-font-sample]').dataset.sampleKey = sampleKey;
      const sample = $('[data-font-sample]');
      paintFace($('[data-font-open] span'), name, name, available);
      $('[data-font-open]').setAttribute('aria-label', 'Шрифт: ' + name);
      sample.hidden = !available;
      paintFace(sample, name, available ? specimen : '', available);
    }
    // Device-independent preferences contain only allowlisted family names.
    const recentKey = 'minuta_certificate_fonts_v1';
    const auth = options.db?.auth;
    let recent = [], unsent = [], fontQueue = Promise.resolve(), fontGeneration = 0;
    function validNames(names) {
      return Array.isArray(names) ? [...new Set(names.filter(name => R.library.includes(name)))].slice(0,5) : [];
    }
    function syncRecent() {
      const scope = capture(), epoch = fontGeneration;
      if (!auth?.getUser || !scope.user || !scope.org) return Promise.resolve();
      const valid = () => epoch === fontGeneration && current(scope) && scope.user === options.getCurrentUser?.()?.id;
      fontQueue = fontQueue.then(async () => {
        if (!valid()) return;
        try {
          const {data,error} = await auth.getUser();
          if (!valid()) return;
          if (error || data?.user?.id !== scope.user) throw Error('account');
          const remote = validNames(data.user.user_metadata?.[recentKey]);
          recent = validNames([...unsent, ...remote]);
          const batch = unsent;
          if (batch.length && JSON.stringify(recent) !== JSON.stringify(remote)) {
            if (!writesAllowed()) throw Error('offline');
            const saved = recent;
            const answer = await auth.updateUser({data:{[recentKey]:saved}});
            if (!valid()) return;
            const user = answer.data?.user;
            if (answer.error || user?.id !== scope.user ||
                JSON.stringify(user.user_metadata?.[recentKey]) !== JSON.stringify(saved)) throw Error('save');
          }
          if (unsent === batch) unsent = [];
          $('[data-font-status]').textContent = '';
        } catch {
          if (valid()) $('[data-font-status]').textContent = unsent.length
            ? 'Недавние шрифты пока не синхронизированы. Повторим при открытии списка.'
            : 'Не удалось обновить недавние шрифты.';
        }
      });
      return fontQueue;
    }
    function rememberFont(name) {
      if (!R.library.includes(name)) return;
      recent = validNames([name, ...recent]);
      unsent = validNames([name, ...unsent]);
      void syncRecent();
    }
    function restorePortableFont() {
      if (intent || viewing || R.library.includes(fontSelect.value) || fontSelect.value === 'Times New Roman'
          || template?.font_files?.[fontSelect.value]) return;
      startWithRecent();
      $('[data-font-status]').textContent = 'Прежний шрифт отсутствует в макете. Для просмотра выбран ' + fontSelect.value + '.';
    }
    function startWithRecent() {
      fontSelect.value = recent[0] || R.library[0];
      syncFontSample(true);
    }
    function pickFont(options, selected, choose, signal, field) {
      if (fontPicker.open || signal?.aborted) return;
      const list = $('[data-font-choices]'), strip = $('[data-font-recent]');
      const tabs = [...$('[data-font-tabs]').children], apply = $('[data-font-apply]');
      const paper = $('[data-font-paper]'), fallback = $('[data-font-fallback]');
      const input = $('[data-font-text]'), grip = $('[data-font-grip]');
      const target = field || 'procedure', source = $('[data-custom-text]');
      const canWrite = target === 'procedure' && !source.disabled && !source.readOnly;
      const scope = capture();
      let item;
      try { item = readRecord(); } catch { /* Invalid form fields must not prevent font selection. */ }
      const original = target === 'date' ? item?.issued_on && R.dateLabel(item.issued_on)
        : target === 'number' ? item?.number : canWrite ? source.value : item?.procedure;
      input.value = original || '';
      input.readOnly = !canWrite;
      $('[data-font-edit]').hidden = !canWrite;
      $('.fp-text span').textContent = {procedure:'Текст на сертификате',date:'Дата выдачи',number:'Номер сертификата'}[target];
      // Keep related styles side by side in the same order on both screens.
      const displayOrder = ['Marck Script','Lora','Great Vibes','Manrope','Caveat','Cormorant Garamond',
        'Bad Script','Montserrat','Playfair Display','Nunito','EB Garamond','Comfortaa'];
      const rank = option => option.inherited ? -1 : displayOrder.includes(option.name) ? displayOrder.indexOf(option.name) : displayOrder.length;
      options.sort((a,b)=>rank(a)-rank(b));
      let trial = options.find(o => o.value === selected), category = 0;
      const rows = new Map(), shortcuts = new Map();
      const group = name => ['Caveat','Great Vibes','Bad Script','Marck Script','Gabriola'].includes(name) ? 1
        : ['Manrope','Nunito','Montserrat','Comfortaa'].includes(name) ? 3 : 2;
      const sample = () => input.value.trim() || (target === 'procedure' ? specimen : target === 'number' ? '037' : '01.01.2027');
      const live = () => fontPicker.open && list.firstChild === rows.values().next().value && current(scope) && !signal?.aborted;
      let painted;
      function draw(option) {
        if (!live()) return;
        const name = option?.name;
        const ready = option && !rows.get(option).disabled;
        const label = sample();
        if (ready && painted === option && !paper.hidden) return;
        painted = ready ? option : null;
        paper.hidden = true;
        fallback.hidden = false;
        paintFace(fallback, name, ready ? label : 'Выберите доступный шрифт', !!ready);
        if (image && item && ready) {
          const layout = structuredClone(item.layout);
          if (field) layout[field].font = option.value;
          else delete layout.typeface;
          const preview = {...item};
          if (target === 'procedure') preview.procedure = label;
          if (target === 'number') preview.number = label;
          if (target === 'date' && !preview.issued_on) preview.issued_on = '2027-01-01';
          try {
            R.renderPreview(paper, image, preview, layout, field ? fontSelect.value : name);
            paper.setAttribute('aria-label', name + '. ' + label);
            paper.hidden = false;
            fallback.hidden = true;
          } catch { /* Keep the specimen for an incomplete template. */ }
        }
        $('[data-font-zoom]').hidden = paper.hidden;
      }
      function mark() {
        for (const [option,button] of [...rows,...shortcuts]) {
          button.setAttribute('aria-pressed',String(option === trial));
        }
        apply.disabled = !trial || rows.get(trial).disabled;
      }
      function filter(index) {
        category = index;
        tabs.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===index)));
        for (const [option,row] of rows) row.hidden = !!index && group(option.name)!==index;
        list.scrollTop = 0;
      }
      function wire(button,option) {
        button.type = 'button';
        button.onpointerenter = e => { if (e.pointerType === 'mouse' && !button.disabled) draw(option); };
        button.onpointerleave = e => { if (e.pointerType === 'mouse') draw(trial); };
        button.onfocus = () => { if (button.matches(':focus-visible')) draw(option); };
        button.onblur = () => draw(trial);
        button.onclick = () => {
          trial = option;
          if (category && category !== group(option.name)) filter(0);
          mark();
          draw(trial);
        };
      }
      function history() {
        strip.replaceChildren();
        shortcuts.clear();
        for (const name of recent) {
          const option = options.find(o => o.name === name);
          if (!option) continue;
          const b = document.createElement('button');
          const face = document.createElement('span'), title = document.createElement('small');
          b.dataset.recentFont = name;
          b.title = title.textContent = name;
          b.setAttribute('aria-label',name);
          b.disabled = rows.get(option).disabled;
          paintFace(face,name,'Аа',!b.disabled);
          b.append(face,title);
          wire(b,option);
          shortcuts.set(option,b);
          strip.append(b);
        }
        $('.fp-recent').hidden = !shortcuts.size;
        mark();
      }
      list.replaceChildren();
      for (const option of options) {
        const {name,value,inherited} = option;
        const row = document.createElement('button');
        const title = document.createElement('span'), example = document.createElement('span');
        row.dataset.fontChoice = value;
        row.dataset.group = group(name);
        row.disabled = true;
        if (inherited) title.dataset.inherited = '';
        title.textContent = name;
        row.append(title,example);
        wire(row,option);
        rows.set(option,row);
        list.append(row);
        const show = available => {
          if (!live()) return;
          paintFace(title,name,name,available);
          paintFace(example,name,available ? sample() : 'Шрифт сейчас недоступен',available);
          row.toggleAttribute('data-missing',!available);
          row.disabled = !available;
          const b = shortcuts.get(option);
          if (b) { b.disabled = !available; paintFace(b.firstChild,name,'Аа',available); }
          if (trial === option) { mark(); draw(trial); }
        };
        ensureFont(name).then(show,()=>show(false));
      }
      tabs.forEach((tab,i)=>tab.onclick=()=>filter(i));
      const phone = matchMedia('(max-width:900px)');
      const placeHistory = () => {
        if (phone.matches) list.before($('.fp-recent'));
        else $('.fp-preview').append($('.fp-recent'));
      };
      placeHistory();
      phone.addEventListener('change',placeHistory);
      filter(0);
      history();
      input.oninput = () => {
        painted = null;
        for (const row of rows.values()) if (!row.disabled) row.lastChild.textContent = sample();
        draw(trial);
      };
      const close = () => fontPicker.close();
      $('[data-font-cancel]').onclick = close;
      $('[data-font-close]').onclick = close;
      paper.onclick = $('[data-font-zoom]').onclick = () => zoom(paper);
      $('[data-font-edit]').onclick = () => {
        fontPicker.classList.toggle('fp-writing');
        if (fontPicker.classList.contains('fp-writing')) input.focus();
      };
      function expand(open) {
        fontPicker.classList.toggle('fp-full',open);
        grip.setAttribute('aria-expanded',String(open));
        grip.setAttribute('aria-label',open ? 'Показать сертификат' : 'Развернуть список');
      }
      let start, dragged;
      grip.onpointerdown = e => { start=e.clientY; dragged=false; grip.setPointerCapture(e.pointerId); };
      grip.onpointerup = e => { if (Math.abs(e.clientY-start)>20) { dragged=true; expand(e.clientY<start); } };
      grip.onclick = e => { if (!dragged || !e.detail) expand(!fontPicker.classList.contains('fp-full')); dragged=false; };
      apply.onclick = () => {
        if (!live() || apply.disabled || busy || intent || draftIntent || viewing) return;
        close();
        if (selected !== trial.value) choose(trial.value);
        if (canWrite && !source.disabled && input.value !== original) {
          source.value = input.value;
          source.dispatchEvent(new Event('input',{bubbles:true}));
        }
        rememberFont(trial.name);
      };
      signal?.addEventListener('abort',close,{once:true});
      fontPicker.addEventListener('close',()=>{
        phone.removeEventListener('change',placeHistory);
        signal?.removeEventListener('abort',close);
        if (fontPicker.open) return;
        paper.width = paper.height = 0;
        input.value = fallback.textContent = '';
        list.replaceChildren();
        strip.replaceChildren();
        paper.removeAttribute('aria-label');
        fontPicker.onkeydown = input.oninput = apply.onclick = null;
        fontPicker.classList.remove('fp-writing','fp-full');
      },{once:true});
      expand(false);
      fontPicker.onkeydown = event => {
        const button = event.target.closest('button');
        const group = button?.parentElement;
        if (!group || ![strip,list,tabs[0].parentElement].includes(group)) return;
        const buttons = [...group.children].filter(b=>!b.disabled && !b.hidden);
        const i = buttons.indexOf(button);
        const step = group === list && getComputedStyle(list).gridTemplateColumns.split(' ').length > 1 ? 2 : 1;
        const index = {ArrowRight:i+1,ArrowLeft:i-1,ArrowDown:i+step,ArrowUp:i-step,Home:0,End:buttons.length-1}[event.key];
        if (!Number.isInteger(index)) return;
        event.preventDefault();
        buttons[Math.max(0,Math.min(index,buttons.length-1))]?.focus();
      };
      fontPicker.showModal();
      list.scrollTop = 0;
      draw(trial);
      const orderAtOpen = recent.join();
      void syncRecent().then(()=>{ if (live() && orderAtOpen!==recent.join() && !strip.contains(document.activeElement)) history(); });
    }
    $('[data-font-open]').onclick = () => {
      const names = [...R.library, ...['Gabriola','History Pro 02'].filter(name => template?.font_files?.[name])];
      const options = names.map(name => ({name, value:name}));
      pickFont(options, fontSelect.value, value => {
        $('[data-font-status]').textContent = '';
        fontSelect.value = value;
        fontSelect.dispatchEvent(new Event('input', {bubbles:true}));
        fontSelect.dispatchEvent(new Event('change', {bubbles:true}));
      });
    };
    syncFontSample(true);

    function renderSummary(container, item) {
      container.replaceChildren();
      for (const [label, value] of [
        ['Содержание', item.procedure],
        ['Номер', item.number_mode==='auto' && !viewing ? 'Автоматически при выдаче' : item.number],
        ['Дата выдачи', R.dateLabel(item.issued_on)],
        ['Действует по', R.dateLabel(item.expires_on)],
        ['Клиент', item.client_name || 'Без привязки']
      ]) {
        const name=document.createElement('dt'), text=document.createElement('dd');
        name.textContent=label; text.textContent=value;
        container.append(name,text);
      }
    }
    function confirmIssue(value) {
      if (approval.open) return;
      const copy=approval.querySelector('canvas'), original=$('[data-canvas]');
      copy.width=original.width; copy.height=original.height;
      copy.getContext('2d').drawImage(original,0,0);
      renderSummary(approval.querySelector('dl'),value);
      approval.showModal();
      approval.scrollTop=0;
    }
    let approvedSnapshot = null;
    $('[data-confirm-issue]').onclick = () => {
      if (!approval.open || !approvedSnapshot) return;
      const snapshot=approvedSnapshot;
      approval.close();
      approvedSnapshot=null;
      issue(null,snapshot);
    };
    $('[data-edit-issue]').onclick=()=>approval.close();
    approval.onclose=()=>{
      if (approval.open) return;
      approvedSnapshot=null;
      const copy=approval.querySelector('canvas');
      copy.width=copy.height=0;
      approval.querySelector('dl').replaceChildren();
    };
    function syncCard(){
      const shown=viewing && !!record;
      root.toggleAttribute('data-record-view',shown);
      $('[data-record-summary]').hidden=!shown;
      if(shown) renderSummary($('[data-record-summary] dl'),record);
      else $('[data-record-summary] dl').replaceChildren();
      if (!$('[data-panel="create"]').hidden) selectTab(shown?'history':'create');

      if (shown) toggleFormat(false);
    }
    function selectTab(name){
      $('[data-cert-jump] span').textContent=$('[data-tab="'+name+'"]').textContent;
      $('[data-create-now]').hidden=name==='create'||name==='settings'||!$('[data-panel="create"]').hidden;
      $('.cm-dock').hidden=$('[data-create-now]').hidden;
      root.querySelectorAll('[data-tab]').forEach(node=>node.setAttribute('aria-selected',String(node.dataset.tab===name)));
    }
    function changeSelect(select,value){
      if (select.disabled || select.value===value) return;
      select.value=value;
      select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    root.querySelectorAll('[data-mode]').forEach(button=>{
      button.onclick=()=>changeSelect($('[data-content-mode]'),button.dataset.mode);
    });
    function updateMode(){
      const select=$('[data-content-mode]');
      root.querySelectorAll('[data-mode]').forEach(button=>{
        button.disabled=select.disabled;
        button.setAttribute('aria-pressed',String(select.value===button.dataset.mode));
      });
    }
    function toggleFormat(on){
      root.toggleAttribute('data-formatting',on);
      $('[data-certificate-studio]')?.toggleAttribute('data-compact',embedded && !on);
      if(!on) root.querySelector('[data-inline-value]')?.remove();
      $('[data-layout-edit]').setAttribute('aria-expanded',String(on));
      $('[data-layout-edit]').textContent=on?'К форме':'Редактировать';
      if(on) $('[data-options]').open=false;
    }
    $('[data-layout-edit]').onclick=()=>toggleFormat(!root.hasAttribute('data-formatting'));
    $('[data-marks]').addEventListener('click',()=>{
      if(!matchMedia('(max-width:600px)').matches && !viewing) toggleFormat(true);
    });
    $('[data-options]').addEventListener('toggle',()=>{
      if($('[data-options]').open) toggleFormat(false);
    });
    // Only decode visible templates, one at a time. Never use a different template
    // as a substitute if a preview cannot be read.
    let thumbObserver;
    chooser.onclose=()=>{
      if(chooser.open) return;
      thumbObserver?.disconnect();
      $('[data-choices]').replaceChildren();
    };
    $('[data-pick]').onclick=()=>{
      const list=$('[data-choices]'), select=$('[data-template]'), scope=capture();
      list.replaceChildren();
      thumbObserver?.disconnect();
      let queue=Promise.resolve();
      const observer=new IntersectionObserver(entries=>{
        for(const entry of entries){
          const button=entry.target;
          if(!entry.isIntersecting) continue;
          observer.unobserve(button);
          const valid=()=>chooser.open && current(scope) && list.contains(button);
          queue=queue.then(async()=>{
            if(!valid()) return;
            const id=button.value;
            let source=null;
            if(id===template?.id) source=image;
            else{
              const response=await repository.template(scope.org,id);
              if(!valid() || response.organization_id!==scope.org || response.template?.id!==id) return;
              source=await R.loadImage(response.template.image_data);
            }
            if(!valid() || !source) return;
            const thumb=button.querySelector('canvas'), scale=Math.min(192/source.width,144/source.height);
            thumb.width=Math.max(1,Math.round(source.width*scale));
            thumb.height=Math.max(1,Math.round(source.height*scale));
            thumb.getContext('2d').drawImage(source,0,0,thumb.width,thumb.height);
          }).catch(()=>{if(valid()) button.querySelector('canvas').hidden=true;});
        }
      },{root:chooser});
      thumbObserver=observer;
      for(const option of select.options){
        const button=document.createElement('button');
        button.type='button';
        button.value=option.value;
        button.disabled=option.disabled;
        button.setAttribute('aria-pressed',String(option.selected));
        button.textContent=option.textContent;
        const thumb=document.createElement('canvas');
        thumb.setAttribute('aria-hidden','true');
        button.prepend(thumb);
        button.onclick=()=>{chooser.close();changeSelect(select,option.value);};
        list.append(button);
        observer.observe(button);
      }
      chooser.showModal();
    };
    $('[data-upload-choice]').onclick=()=>{chooser.close();$('[data-studio]').click();};
    $('[data-close-choice]').onclick=()=>chooser.close();
    const pages = new Map();
    for(const key of ['history','drafts']){
      const list=$('[data-'+key+']');
      const nav=document.createElement('div');
      nav.className='cert-pager';
      nav.hidden=true;
      nav.innerHTML='<span aria-live="polite"></span><button type="button" aria-label="Предыдущая страница">←</button><button type="button" aria-label="Следующая страница">→</button>';
      list.after(nav);
      const [prev,next]=nav.querySelectorAll('button');
      let offset=0;
      function display(start=0){
        const all=[...list.querySelectorAll('article')];
        const rows=all.filter(el=>!el.hasAttribute('data-filtered'));
        offset=Math.min(start, Math.max(0,Math.floor((rows.length-1)/7)*7));
        const visible=new Set(rows.slice(offset,offset+7));
        all.forEach(el=>{el.hidden=!visible.has(el)});
        nav.hidden=rows.length<=7;
        nav.firstElementChild.textContent=(offset+1)+'–'+(offset+visible.size)+' из '+rows.length+((key==='history'?cursor:draftsCursor)?'+':'');
        prev.disabled=!offset;
        next.disabled=offset+7>=rows.length;
      }
      prev.onclick=()=>display(offset-7);
      next.onclick=()=>display(offset+7);
      pages.set(key,display);
    }
    for(const button of root.querySelectorAll('[data-period]')){
      button.onclick=()=>{
        clearTimeout(searchTimer);
        root.querySelectorAll('[data-period]').forEach(n=>n.setAttribute('aria-pressed',String(n===button)));
        $('[data-status]').value=button.dataset.period;
        history(false);
      };
    }
    function sortDrafts(){
      const list=$('[data-drafts]'), query=$('[data-draft-search]').value.trim().toLocaleLowerCase('ru');
      const rows=Array.from(list.querySelectorAll('article'));
      const direction=$('[data-draft-sort]').getAttribute('aria-pressed')==='true'?1:-1;
      rows.sort((a,b)=>direction*(Number(a.dataset.time)-Number(b.dataset.time)));
      let count=0;
      for(const row of rows){
        row.hidden=!row.querySelector('.certificate-row-main').textContent.toLocaleLowerCase('ru').includes(query);
        row.toggleAttribute('data-filtered',row.hidden);
        if(!row.hidden) count++;
        list.append(row);
      }
      pages.get('drafts')();
      $('[data-draft-count]').textContent=rows.length ?
        (query?'Найдено: ':'Черновики: ')+count+(draftsCursor?' · среди загруженных':''):'';
    }
    $('[data-draft-search]').oninput=sortDrafts;
    $('[data-draft-sort]').onclick=event=>{
      const button=event.currentTarget, oldest=button.getAttribute('aria-pressed')!=='true';
      button.setAttribute('aria-pressed',String(oldest));
      button.textContent=oldest?'Сначала старые ↑':'Сначала новые ↓';
      sortDrafts();
    };
    function wholeRow(article,button){
      article.onclick=event=>{
        if(!button.contains(event.target) && !window.getSelection()?.toString()) button.click();
      };
    }

    const errorMessages = {
      studio_unavailable:'Не удалось открыть редактор. Проверь подключение или воспользуйся настройками макета ниже.',
      invalid_date:'Проверь дату.', invalid_procedure:'Выбери услугу и количество сеансов.', invalid_custom_text:'Напиши текст сертификата: от 1 до 260 символов.', invalid_duration:'У выбранной услуги не указана длительность.',
      unsupported_export_format:'Этот браузер не поддерживает выбранный формат. Выбери другой формат файла.',
      print_window_blocked:'Разреши открытие окна печати для этого сайта и попробуй снова.',
      invalid_certificate:'Проверь номер и срок действия.', invalid_layout:'Проверь положение, ширину и размер поля.', invalid_image:'Выбери макет в PNG, JPEG или WebP размером до 8 МБ.',
      invalid_image_size:'Макет должен быть от 200 до 6000 пикселей по каждой стороне и не более 20 мегапикселей.', text_does_not_fit:'Текст не помещается. Увеличь ширину поля или уменьши шрифт.',
      certificate_number_exists:'Этот номер уже есть в истории. Выбери другой.', certificate_request_conflict:'Сохранённая выдача содержит другие данные. Проверь историю перед повтором.',
      font_missing:'Шрифт не удалось открыть. Выберите другой шрифт или повторите при подключении к сети.', template_not_saved:'Сначала сохрани настройки макета.',
      unavailable:'Раздел ещё не подключён к сохранению в кабинете. Выдача не сохранена.', stale_session:'Контекст кабинета изменился. Открой раздел снова.',
      storage_failed:'Не удалось сохранить защиту от повторной выдачи. Попробуй снова.', image_too_large:'Макет должен быть не больше 8 МБ.', font_too_large:'Файл шрифта должен быть не больше 2 МБ.',
      certificate_number_exhausted:'Достигнут предел автоматической нумерации. Выбери ручной номер.',
      certificate_draft_conflict:'Черновик изменился на другом устройстве. Введённые данные сохранены в форме; открой актуальный черновик или начни новый.',
      certificate_draft_unavailable:'Черновик уже выдан или недоступен в этом кабинете.', invalid_certificate_draft:'Не удалось сохранить черновик. Проверь макет и выбранного клиента.',
      invalid_certificate_client:'Клиент недоступен в этом кабинете. Найди и выбери его снова.', invalid_certificate_benefit:'Выбери подходящий учёт сеансов для этого клиента.', certificate_benefit_already_linked:'Этот абонемент уже связан с другой выдачей.'
    };
    // Specific error codes can contain a shorter code, e.g. invalid_image_size.
    const errorEntries = Object.entries(errorMessages).sort(([a], [b]) => b.length - a.length);
    function message(text, scope = 'global') {
      const status = $('[data-message]');
      status.textContent = text || '';
      status.toggleAttribute('data-record-notice', scope === 'record');
    }
    function fail(reason) {
      const detail = String(reason?.message || reason || '');
      $('[data-error]').textContent = errorEntries.find(([key]) => detail.includes(key))?.[1] || 'Не удалось выполнить действие. Данные не потеряны; проверь историю перед повтором.';
      $('[data-error]').hidden = false;
    }
    function clearError() { $('[data-error]').hidden = true; $('[data-error]').textContent = ''; }
    function current(scope) { return scope.revision === revision && scope.org === organization?.id && (!options.sessionIsCurrent || options.sessionIsCurrent(scope.user, scope.generation)); }
    function capture() { return { revision, org:organization?.id, user:options.getCurrentUser?.()?.id, generation:options.getSessionGeneration?.() }; }
    function writesAllowed() { return Boolean(workspace && ['owner','admin','specialist'].includes(workspace.current_role) && (!options.requireWrites || options.requireWrites())); }
    function automaticNumber() { return $('[data-number-mode]').value==='auto'; }
    function canExport() { return Boolean(record && (viewing || !automaticNumber()) && !intent && !draftIntent); }
    function numbering() {
      $('[data-number]').readOnly=automaticNumber();
      $('[data-number-help]').textContent=automaticNumber()&&!viewing?'Предварительный номер. Окончательный назначится при выдаче.':'';
    }
    function contentMode() {
      updateMode();
      const custom = $('[data-content-mode]').value === 'custom', locked = busy || viewing || Boolean(intent) || Boolean(draftIntent);
      $('[data-service-wrapper]').hidden = custom; $('[data-custom-wrapper]').hidden = !custom; $('[data-sessions-wrapper]').hidden = custom;
      $('[data-service]').required = !custom; $('[data-sessions]').required = !custom; $('[data-custom-text]').required = custom;
      $('[data-service]').disabled = locked || custom; $('[data-sessions]').disabled = locked || custom; $('[data-custom-text]').disabled = locked || !custom;
    }
    function restoreContent(item) {
      const custom = item.content_mode === 'custom'; $('[data-content-mode]').value = custom ? 'custom' : 'catalog';
      $('[data-custom-text]').value = custom ? item.procedure : ''; $('[data-sessions]').value = custom ? '1' : item.sessions;
      if (!custom) {
        const service = workspace.services.find(s => s.id === item.service_id);
        selectOptions($('[data-service]'),service ? workspace.services : [{id:item.service_id,name:item.service_name}],s=>s.name);
        $('[data-service]').value = item.service_id;
      }
      contentMode();
    }
    // The form owns all certificate data, including edits applied from the phone sheet.
    let studioSession = null, metrics = {};
    // Keep unconfirmed taps outside the template, draft, renderer and export.
    const fieldKeys = ['procedure','date','number'];
    const fieldNames = ['Услуга','Дата выдачи','Номер'];
    const surface = $('[data-placement]'), guideNote = $('[data-guide-note]');
    let placement = null, guided = false, suggestions = {}, reviewing = false;
    const canPlace = () => image && template && workspace && !busy && !viewing && !intent && !draftIntent;
    function guideControls() {
      const active = !!placement;
      const ready = !!canPlace();
      $('[data-guide-start]').hidden = !ready || active;
      $('[data-layout-edit]').hidden=!ready || active || reviewing || !studioSession?.editor;
      $('[data-pick]').hidden=!ready || active || reviewing;
      $('[data-phone-editor]').hidden = !ready || active || reviewing || !studioSession?.editor;
      $('[data-preview-heading]').hidden = active;
      $('[data-zoom]').hidden = active;
      $('[data-paper-caption]').hidden = active;
      const result = $('[data-guide-result]');
      result.hidden = !guided || !ready || template.saved;
      result.firstElementChild.hidden = reviewing;
      $('[data-preview-heading]').textContent = reviewing && !result.hidden ? 'Проверь поля' : 'Предпросмотр';
      $('[data-guide-edit]').hidden = !reviewing;
      $('[data-guide-save]').textContent = reviewing ? 'Всё верно' : 'Сохранить макет';
      $('[data-marks]').toggleAttribute('data-proposed',guided && !template?.saved);
      $('[data-paper-view]').toggleAttribute('data-placing',active);
      surface.hidden = !active;
      for (const key of ['step','back','exit']) $('[data-guide-'+key+']').hidden = !active;
      if (!active) return;
      const i = placement.steps.length, key = fieldKeys[i];
      const label = (i+1)+' из 3 · '+fieldNames[i];
      $('[data-guide-step]').textContent = label;
      $('[data-guide-back]').disabled = !i;
      surface.setAttribute('aria-label',label+'. Укажи место на бланке. Стрелки для перемещения, Enter для выбора.');
      surface.firstElementChild.src = image.src;
      const hint = placement.cursor || placement.hints[key];
      const pins = surface.lastElementChild;
      pins.replaceChildren();
      for (const [j,point] of [...placement.steps,hint].entries()) {
        if (!point) continue;
        const mark = document.createElement('i');
        mark.dataset.stepLabel = String(j+1);
        mark.toggleAttribute('data-hint',j===i);
        mark.style.left = point.x*100+'%';
        mark.style.top = point.y*100+'%';
        mark.style.width = point.width*100+'%';
        pins.append(mark);
      }
      guideNote.hidden = false;
      guideNote.textContent = hint ? 'Нажми на подсказку или выбери другое место' : 'Нажми там, где будет центр строки';
    }
    function stopPlacement() {
      placement = null;
      surface.firstElementChild.removeAttribute('src');
      surface.lastElementChild.replaceChildren();
      guideNote.hidden = true;
      guideControls();
    }
    function startPlacement(hints) {
      if (!canPlace() || $('[data-panel="create"]').hidden) return;
      placement = {steps:[], hints, cursor:null};
      $('[data-template-settings]').open = false;
      $('[data-design]').inert = true;
      $('[data-marks]').inert = true;
      guideControls();
      surface.focus({preventScroll:true});
      surface.closest('figure').scrollIntoView({block:'center',behavior:'instant'});
    }
    function leavePlacement() {
      stopPlacement();
      studioControls();
      $('[data-guide-start]').focus({preventScroll:true});
    }
    function placePoint(x,y) {
      if (!placement || !canPlace() || $('[data-panel="create"]').hidden) return;
      const i = placement.steps.length, key = fieldKeys[i];
      const old = template.layout[key], hint = placement.hints[key];
      const rect = surface.getBoundingClientRect();
      const snap = hint && !placement.cursor && Math.abs(y-hint.y)*rect.height<=17 &&
        Math.abs(x-hint.x)*rect.width<=Math.min(26, hint.width*rect.width/2);
      const point = {...old};
      if (snap) Object.assign(point,{x:hint.x,y:hint.y,width:hint.width});
      else {
        point.x = Math.max(.04,Math.min(.96,x));
        point.y = Math.min(.975, Math.max(.03, old.size*1.15,y));
        point.width = Math.min(old.width,1.96*Math.min(point.x,1-point.x));
      }
      // Adjacent short fields may share a row even when the default boxes overlap.
      const steps = placement.steps.map(p=>({...p}));
      for (const [j,other] of steps.entries()) {
        if (Math.abs(other.y-point.y)>=Math.max(other.size,point.size)) continue;
        const room = Math.abs(other.x-point.x)*2-.015;
        if (room>=other.width+point.width) continue;
        const limit = (field,index) => Math.min(field.width,Math.max(.05,
          field.size*image.height/image.width*[12,5.5,4][index]));
        const left = limit(other,j), right = limit(point,i);
        if (room<left+right) {
          guideNote.textContent = 'Поля пересекаются. Выбери свободное место.';
          return;
        }
        other.width = Math.min(other.width,Math.max(left,room*.55),room-right);
        point.width = Math.min(point.width,room-other.width);
      }
      placement.steps = [...steps,point];
      placement.cursor = null;
      if (i<2) { guideControls(); return; }
      const next = Object.fromEntries(fieldKeys.map((k,j)=>[k,placement.steps[j]]));
      draftTemplate();
      template.layout = next;
      reviewing = false; guided = true;
      $('[data-guide-result] span').textContent = 'Поля расставлены';
      suggestions = {};
      stopPlacement();
      fieldInputs();
      $('[data-issue]').disabled = true;
      message('Проверь поля. Для точной настройки перетащи рамку.');
      void preview();
      $('[data-guide-save]').focus({preventScroll:true});
    }
    $('[data-guide-start]').addEventListener('click',()=>startPlacement((guided && !reviewing) || template?.saved ? template.layout : suggestions));
    $('[data-guide-exit]').addEventListener('click',leavePlacement);
    $('[data-guide-back]').addEventListener('click',()=>{
      if (!placement) return;
      placement.steps.pop(); placement.cursor = null; guideControls();
      surface.focus({preventScroll:true});
    });
    $('[data-guide-edit]').addEventListener('click',()=>{
      reviewing = false;
      guideControls();
      $('[data-guide-result] span').textContent = 'Перетащи нужное поле';
      $('[data-marks] button')?.focus({preventScroll:true});
    });
    $('[data-guide-save]').addEventListener('click',saveTemplate);
    surface.addEventListener('click',event=>{
      if (!placement) return;
      const key = fieldKeys[placement.steps.length];
      if (!event.detail) {
        const p = placement.cursor || placement.hints[key] || template.layout[key];
        placePoint(p.x,p.y);
      } else {
        const box = surface.getBoundingClientRect();
        placePoint((event.clientX-box.left)/box.width,(event.clientY-box.top)/box.height);
      }
    });
    surface.addEventListener('keydown',event=>{
      if (!placement) return;
      if (event.key==='Escape') { leavePlacement(); return; }
      const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
      if (!delta) return;
      event.preventDefault();
      const key = fieldKeys[placement.steps.length], p = placement.cursor || placement.hints[key] || template.layout[key];
      const step = event.shiftKey ? .05 : .005;
      const x = Math.max(.04,Math.min(.96,p.x+step*delta[0]));
      placement.cursor = {x,y:Math.max(.03,Math.min(.975,p.y+step*delta[1])),width:Math.min(p.width,1.96*Math.min(x,1-x))};
      guideControls();
    });
    $('[data-template-settings]').addEventListener('toggle',()=>{
      if (placement && $('[data-template-settings]').open) leavePlacement();
    });
    function closeStudio() {
      guided = reviewing = false; suggestions = {};
      $('[data-guide-result] span').textContent = 'Поля расставлены';
      stopPlacement();
      studioSession?.abort();
      studioSession = null;
      $('[data-phone-editor]').hidden = true;
      metrics = {};
      $('[data-design]').hidden = true;
      $('[data-marks]').replaceChildren();
      $('[data-paper-view]').style.removeProperty('--zoom');
    }
    function studioControls() {
      const writable = !busy && !viewing && !intent && !draftIntent && !invalidLayoutInput && !!workspace;
      const button = $('[data-studio]');
      button.disabled = !writable;
      button.hidden = viewing;
      const action = image ? 'Заменить бланк' : 'Загрузить бланк';
      button.setAttribute('aria-label',action);
      button.title = action;
      button.querySelector('span').hidden = !!image;
      $('[data-template]').parentElement.hidden = !image && !workspace?.templates.length;
      $('[data-template]').title = $('[data-template]').selectedOptions[0]?.textContent || '';
      $('[data-studio-save]').hidden = !image || !template || template.saved || viewing;
      $('[data-studio-save]').disabled = !writable;
      if (studioSession && (studioSession.image !== image || viewing || !workspace)) closeStudio();
      if (image) $('[data-paper-view]').style.setProperty('--ratio',image.width/image.height);
      guideControls();

      if (!image || !workspace || viewing) return;
      if (!studioSession && !intent && !draftIntent) void mountStudio();
      $('[data-design]').inert = !writable || !!placement;
      $('[data-marks]').inert = !writable || !!placement;
    }
    async function mountStudio() {
      const session = new AbortController(), scope = capture(), original = template;
      session.image = image;
      studioSession = session;
      const currentImage = () => !session.signal.aborted && current(scope) && session.image === image && !viewing;
      const editable = () => currentImage() && !busy && !intent && !draftIntent && workspace &&
        !root.hidden && !$('[data-panel="create"]').hidden;
      try {
        const file = new URL('certificate-studio.js', sourceURL);
        file.search = new URL(sourceURL).search;
        const studio = await import(file.href);
        if (!currentImage()) return;
        let recoveryKey;
        if (original.saved && scope.user && scope.org && original.id && !activeDraft) {
          recoveryKey = 'eldion:certificate:layout:' + JSON.stringify([scope.user, scope.org, workspace.current_role, original.id]);
        }
        const host = $('[data-design]');
        const editor = await studio.openStudio({
          host, view:$('[data-paper-view]'), marks:$('[data-marks]'), height:image.height,
          signal:session.signal, editable, recoveryKey, image, readRecord, pickFont,
          setText(key, text) {
            if (!editable() || placement) return;
            const input = $(key==='procedure'?'[data-custom-text]':'[data-'+key+']');
            if (key==='procedure' && $('[data-content-mode]').value!=='custom') {
              if ($('[data-service]').value) return;
              $('[data-content-mode]').value='custom';
              $('[data-content-mode]').dispatchEvent(new Event('change',{bubbles:true}));
            }
            if (input.disabled || input.readOnly) return;
            input.value=text;
            input.dispatchEvent(new Event('input',{bubbles:true}));
          },
          layout:() => template.layout, family:() => $('[data-font]').value,
          apply(layout) {
            if (!editable()) return;
            if (original.saved && canonical(original.layout) === canonical(layout) && canonical(template.font_files) === canonical(original.font_files)) {
              template = original;
            } else {
              draftTemplate();
              template.layout = layout;
              template.saved = false;
            }
            fieldInputs();
            $('[data-issue]').disabled = !template.saved;
            void preview();
          }
        });
        if (!currentImage()) return;
        session.editor = editor;
        $('[data-certificate-studio]')?.toggleAttribute('data-compact',embedded && !root.hasAttribute('data-formatting'));
        host.hidden = false;
        guideControls();
        editor.sync(metrics);
        root.querySelectorAll('[data-marks] button').forEach((button,i)=>{
          button.dataset.caption = ['Услуга','Дата','№'][i];
        });
      } catch {
        if (currentImage()) fail(new Error('studio_unavailable'));
      }
    }
    $('[data-studio]').addEventListener('click', () => {
      $('[data-studio-image]').value = '';
      $('[data-studio-image]').click();
    });
    $('[data-studio-image]').addEventListener('change', async event => {
      if (!event.target.files?.length || busy || viewing || intent || draftIntent || !workspace) return;
      message('Загружаем бланк и определяем поля…');
      await uploadImage(event.target.files[0]);
    });
    const enlarged = $('[data-enlarged]');
    function zoom(currentCanvas = $('[data-canvas]')) {
      if (!image || currentCanvas.hidden || enlarged.open) return;
      const copy = enlarged.querySelector('canvas');
      const scale = Math.min(1, 2400 / Math.max(currentCanvas.width,currentCanvas.height));
      copy.width = Math.round(currentCanvas.width * scale);
      copy.height = Math.round(currentCanvas.height * scale);
      copy.getContext('2d').drawImage(currentCanvas,0,0,copy.width,copy.height);
      copy.setAttribute('aria-label',currentCanvas.getAttribute('aria-label'));
      enlarged.showModal();
    }
    enlarged.addEventListener('close', () => {
      const copy = enlarged.querySelector('canvas');
      copy.width = copy.height = 0;
      copy.removeAttribute('aria-label');
    });
    $('[data-zoom]').addEventListener('click', () => zoom());
    $('[data-form]').addEventListener('invalid', event => {
      if (event.target === $('[data-expiry]') && !$('[data-date]').value) return;
      for (let node = event.target.closest('details'); node; node = node.parentElement.closest('details')) node.open = true;
    }, true);
    for(const button of root.querySelectorAll('[data-step]')) button.addEventListener('click', () => {
      const input = $('[data-sessions]');
      if (input.disabled) return;
      input.stepUp(Number(button.dataset.step));
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    function lock(value) {
      if (value && placement) stopPlacement();
      busy = value;
      syncCard();
      $('[data-form]').querySelectorAll('input,select,textarea,button').forEach(node => { node.disabled = value || viewing || Boolean(intent) || Boolean(draftIntent); });
      studioControls();
      contentMode(); $('[data-format]').disabled = value; $('[data-paper]').disabled = value;
      $('[data-download]').disabled = value || !canExport();
      $('[data-share]').disabled = value || !canExport();
      $('[data-print]').disabled = value || !canExport();
      $('[data-new]').disabled = value; $('[data-new]').hidden = !viewing; $('[data-issue]').hidden = viewing;
      $('[data-similar]').hidden = !viewing; $('[data-similar]').disabled = value || Boolean(intent);
      $('[data-issue]').disabled = value || viewing || Boolean(draftIntent) || !workspace || !template?.saved || !!invalidLayoutInput;
      $('[data-issue] span').textContent = intent ? 'Повторить сохранение' : 'Проверить и выдать';
      $('[data-detect]').disabled=value||viewing||Boolean(intent)||Boolean(draftIntent)||!image;
      $('[data-cancel-detect]').disabled=false;
      $('[data-save-draft]').hidden=viewing; $('[data-save-draft]').disabled=value||viewing||Boolean(intent)||!writesAllowed()||!repository.saveDraft;
      $('[data-save-draft] span').textContent=draftIntent?'Повторить сохранение черновика':'В черновики';
      $('[data-fresh-draft]').hidden=viewing||!activeDraft; $('[data-fresh-draft]').disabled=value||Boolean(intent)||Boolean(draftIntent);
      $('[data-draft-help]').hidden=viewing; numbering();
      if(viewing) $('[data-options]').open=false;
    }
    function readRecord() {
      // A retry replays the locked original request even if the live service catalog changed.
      if (intent) return JSON.parse(intent.snapshot);
      const service = workspace?.services?.find(item => String(item.id) === $('[data-service]').value);
      const sessions = Number($('[data-sessions]').value), remind = Number($('[data-remind]').value);
      if (!Number.isInteger(remind) || remind < 0 || remind > 365) throw new Error('invalid_certificate');
      const custom = $('[data-content-mode]').value === 'custom';
      if (!custom && !service && $('[data-service]').value) throw new Error('invalid_procedure');
      const selected = custom ? null : service;
      const value = { service_id:selected?.id ?? null, service_name:selected?.name ?? null, duration_minutes:selected ? Number(selected.duration_minutes) : null, sessions:selected ? sessions : null,
        procedure:custom ? ($('[data-custom-text]').value.trim() ? R.customText($('[data-custom-text]').value) : '')
          : service ? R.procedureLabel(service.name, sessions, Number(service.duration_minutes)) : '',
        issued_on:$('[data-date]').value,
        expires_on:$('[data-expiry]').value, number:$('[data-number]').value.trim(), remind_days:remind,
        font_family:$('[data-font]').value, template_id:template?.id, layout:structuredClone(template?.layout || R.fields) };
      // v203 retains the legacy family for old files. New faces are layout
      // attributes, just like field-level overrides, and travel with the issue.
      delete value.layout.typeface;
      if (R.library.includes(value.font_family)) {
        value.layout.typeface = value.font_family;
        value.font_family = 'Times New Roman';
      }
      if (custom) value.content_mode = 'custom';
      if (automaticNumber()) value.number_mode='auto';
      if (activeDraft?.revision) Object.assign(value,{draft_id:activeDraft.id,draft_revision:activeDraft.revision});
      if (selectedClient) Object.assign(value,{client_phone:selectedClient.phone,client_name:selectedClient.name,client_account_id:selectedClient.account_id || null,benefit_instrument_id:custom?null:$('[data-benefit]').value || null});
      return value;
    }
    function clientSelection(value) {
      selectedClient=value;
      $('[data-client-linked]').hidden = !value;
      $('[data-client-summary]').textContent=value ? `Клиент: ${value.name}` : 'Связать с клиентом (необязательно)';
      $('[data-client]').replaceChildren(new Option('Без привязки',''));
      if(value){$('[data-client]').add(new Option(`${value.name} · ${value.phone}`,value.phone));$('[data-client]').value=value.phone;}
      $('[data-benefit]').replaceChildren(new Option('Без учёта остатка',''));$('[data-benefit-wrapper]').hidden=true;
    }
    let clientChoices=[];
    async function searchClients() {
      if(!repository.clients || busy || viewing || intent)return;
      const scope=capture(),ticket=++clientRevision;
      try{
        const data=await repository.clients(scope.org,$('[data-client-query]').value);
        if(!current(scope)||ticket!==clientRevision)return;
        if(data.organization_id!==scope.org||!Array.isArray(data.clients))throw new Error('unavailable');
        clientChoices=data.clients;const chosen=selectedClient;
        $('[data-client]').replaceChildren(new Option('Без привязки',''));
        for(const item of [chosen,...clientChoices].filter((item,index,all)=>item&&all.findIndex(other=>other?.phone===item.phone)===index))$('[data-client]').add(new Option(`${item.name} · ${item.phone}`,item.phone));
        $('[data-client]').value=chosen?.phone||'';
      }catch(reason){if(current(scope)&&ticket===clientRevision)fail(reason);}
    }
    async function chooseClient() {
      if(busy||viewing||intent)return;
      const chosen=clientChoices.find(item=>item.phone===$('[data-client]').value)||(selectedClient?.phone===$('[data-client]').value?selectedClient:null);clientSelection(chosen);
      const scope=capture(),ticket=++clientRevision;await preview();
      if(!chosen || !repository.clientOptions)return;
      try{
        const data=await repository.clientOptions(scope.org,chosen.phone);
        if(!current(scope)||ticket!==clientRevision||viewing||intent)return;
        if(data.organization_id!==scope.org||data.client_phone!==chosen.phone)throw new Error('unavailable');
        chosen.account_id=data.client_account_id||null;chosen.instruments=Array.isArray(data.instruments)?data.instruments:[];benefitOptions();
      }catch(reason){if(current(scope)&&ticket===clientRevision)fail(reason);}
    }
    function benefitOptions() {
      const chosen=$('[data-benefit]').value,service=$('[data-service]').value,sessions=Number($('[data-sessions]').value);
      const items=!service || $('[data-content-mode]').value==='custom'?[]:(selectedClient?.instruments||[]).filter(item=>item.visits_count===sessions&&(!item.services?.length||item.services.some(s=>s.service_id===service)));
      $('[data-benefit]').replaceChildren(new Option('Без учёта остатка',''));
      for(const item of items)$('[data-benefit]').add(new Option(`${item.name} · осталось ${item.remaining_visits} из ${item.visits_count}`,item.id));
      $('[data-benefit]').value=items.some(item=>item.id===chosen)?chosen:'';$('[data-benefit-wrapper]').hidden=!items.length;
    }
    // Do not mistake a file from another template for a device font.
    function releaseOtherFaces(files) {
      for (const [key, face] of loadedFonts) {
        if (key !== face.family + '\u0000' + files?.[face.family]) document.fonts.delete(face);
      }
    }
    const readyFonts = new Map();
    function loadFace(name) {
      if (!readyFonts.has(name)) {
        const ready = document.fonts.load('18px "' + name + '"', specimen + ' ABC').then(faces => {
          if (!faces.length) throw Error('font_missing');
          return true;
        }).catch(() => { readyFonts.delete(name); throw Error('font_missing'); });
        readyFonts.set(name, ready);
      }
      return readyFonts.get(name);
    }
    function loadFields(layout) {
      return Promise.all(['procedure','date','number'].map(key => {
        const name = layout[key]?.font;
        return R.library.includes(name) ? loadFace(name) : null;
      }));
    }
    function systemFontAvailable(family) {
      if (family === 'Times New Roman') return true;
      const ctx = document.createElement('canvas').getContext('2d'), sample = 'Массаж швз 012345 ABC';
      return ['serif','monospace'].some(fallback => {
        ctx.font = '32px ' + fallback; const a = ctx.measureText(sample).width;
        ctx.font = `32px "${family}", ${fallback}`; return Math.abs(a - ctx.measureText(sample).width) > .1;
      });
    }
    async function ensureFont(family, file = template?.font_files?.[family]) {
      const scope = capture();
      if (R.library.includes(family)) return loadFace(family);
      if (file) {
        const key = family + '\u0000' + file;
        let face = loadedFonts.get(key);
        if (!face) {
          let pending = loadingFonts.get(key);
          if (!pending) {
            const binary=atob(file.slice(file.indexOf(',')+1)), bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));
            pending = new FontFace(family, bytes.buffer).load(); loadingFonts.set(key, pending);
          }
          try { face = await pending; }
          finally { if (loadingFonts.get(key) === pending) loadingFonts.delete(key); }
          if (!current(scope)) throw new Error('stale_session');
          loadedFonts.set(key, face);
        }
        // Only the selected version may participate in this family's glyph fallback.
        for (const [source, other] of loadedFonts) if (source !== key && other.family === family) document.fonts.delete(other);
        document.fonts.add(face);
      }
      // A portable template must carry an uploaded font; system-only fonts do not suffice for mobile export.
      return family === 'Times New Roman' || Boolean(file) || systemFontAvailable(family);
    }
    async function preview() {
      studioControls();
      restorePortableFont();
      releaseOtherFaces(template?.font_files);
      if (!image) syncFontSample(R.library.includes(fontSelect.value) || systemFontAvailable(fontSelect.value));
      const ticket = ++renderRevision; record = null; $('[data-download]').disabled = true; $('[data-share]').disabled = true; $('[data-print]').disabled = true;
      $('[data-certificate-empty]').textContent=image?'Заполни данные, чтобы увидеть сертификат':'Загрузи макет, чтобы увидеть сертификат';
      if (invalidLayoutInput) {
        $('[data-canvas]').hidden = true; $('[data-certificate-empty]').hidden = false;
        fail('invalid_layout'); return;
      }
      if (!image || !workspace) return;
      try {
        const value = readRecord();
        const family = R.recordFamily(value);
        await loadFields(value.layout);
        if (ticket !== renderRevision) return;
        const available = await ensureFont(family);
        if (ticket !== renderRevision) return;
        syncFontSample(available);
        if (!available) throw new Error('font_missing');
        const incomplete = !value.procedure || !value.issued_on || !value.expires_on || !value.number;
        clearError();
        const render = incomplete ? R.renderPreview : R.render;
        metrics = render($('[data-canvas]'), image, value, value.layout, value.font_family);
        studioSession?.editor?.sync(metrics);
        const marks = $('[data-marks]');
        [value.procedure,value.issued_on,value.number].forEach((text,i)=>marks.classList.toggle('filled-'+i,!!text));
        $('[data-canvas]').hidden = false; $('[data-certificate-empty]').hidden = true; record = incomplete ? null : value;
        const description = [value.procedure, value.issued_on && 'Дата ' + R.dateLabel(value.issued_on), value.number && 'Номер ' + value.number].filter(Boolean);
        $('[data-canvas]').setAttribute('aria-label', description.length ? description.join('. ') + '.' : 'Пустой бланк сертификата');
        $('[data-download]').disabled = busy||incomplete||!canExport(); $('[data-share]').disabled = busy||incomplete||!canExport();
        $('[data-print]').disabled = busy||incomplete||!canExport(); printQuality();
      } catch (reason) { if (ticket === renderRevision) { fail(reason); $('[data-canvas]').hidden = true; $('[data-certificate-empty]').hidden = false; } }
    }
    const layoutKeys = ['x','y','width','size'];
    const displayedPercent = value => String(Math.round(value * 1000) / 10);
    function layoutReady() {
      if (!invalidLayoutInput) return true;
      $('[data-template-settings]').open = true;
      invalidLayoutInput.focus(); invalidLayoutInput.reportValidity();
      fail('invalid_layout'); return false;
    }
    function fieldInputs() {
      invalidLayoutInput = null;
      const field = template?.layout?.[$('[data-field]').value]; if (!field) return;
      for (const key of layoutKeys) $(`[data-${key}]`).value = displayedPercent(field[key]);
    }
    function draftTemplate() {
      if (template?.saved) template={...structuredClone(template),id:crypto.randomUUID(),saved:false};
    }
    async function selectTemplate(id) {
      closeStudio(); cancelDetection(); $('[data-detection]').textContent='';
      const ticket = ++renderRevision, scope = capture();
      const selected = workspace.templates.find(item => String(item.id) === id);
      template = selected ? structuredClone(selected) : null; image = null; record = null;
      if (!template) { $('[data-certificate-empty]').textContent='Загрузи макет, чтобы увидеть сертификат'; $('[data-canvas]').hidden = true; $('[data-certificate-empty]').hidden = false; lock(false); return; }
      try {
        const source = selected.image_data ? selected : (await repository.template(scope.org, id)).template;
        if (ticket !== renderRevision || !current(scope)) return;
        if (!source || source.id !== id) throw new Error('unavailable');
        const loaded = await R.loadImage(source.image_data);
        if (ticket !== renderRevision || !current(scope)) return;
        image = loaded; template = { ...source, saved:true }; fieldInputs(); lock(false); await preview();
      } catch (reason) { if (current(scope)) fail(reason); }
    }
    function selectOptions(select, rows, label) {
      select.replaceChildren();
      if (select === $('[data-service]')) select.add(new Option('Выберите услугу', ''));
      for (const item of rows) { const option = document.createElement('option'); option.value = String(item.id); option.textContent = label(item); select.append(option); }
    }
    async function loadWorkspace() {
      ++openingRevision;
      const scope = capture(); workspace = null; lock(true); message('Загружаем сертификаты…');
      try {
        const data = await repository.workspace(scope.org);
        if (!current(scope)) return;
        if (!data || data.organization_id !== scope.org || !Array.isArray(data.templates) || !Array.isArray(data.services)) throw new Error('unavailable');
        workspace = data; selectOptions($('[data-template]'), data.templates, t => t.name); selectOptions($('[data-service]'), data.services, s => s.name);
        const pending = intent ? JSON.parse(intent.snapshot) : null;
        if (pending) {
          clientSelection(pending.client_phone?{phone:pending.client_phone,name:pending.client_name,account_id:pending.client_account_id}:null);
          if(pending.benefit_instrument_id){$('[data-benefit]').add(new Option('Сохранённая привязка',pending.benefit_instrument_id));$('[data-benefit]').value=pending.benefit_instrument_id;$('[data-benefit-wrapper]').hidden=false;}
          restoreContent(pending);
          $('[data-date]').value = pending.issued_on; $('[data-expiry]').value = pending.expires_on;
          $('[data-number]').value = pending.number; $('[data-remind]').value = pending.remind_days; $('[data-font]').value = R.recordFamily(pending);
          $('[data-number-mode]').value=pending.number_mode==='auto'?'auto':'manual';
          activeDraft=pending.draft_id?{id:pending.draft_id,revision:pending.draft_revision}:null;
          if (!data.templates.some(t=>t.id===pending.template_id)) {
            const savedTemplate = await repository.template(scope.org,pending.template_id);
            if (!current(scope) || savedTemplate.organization_id!==scope.org) return;
            data.templates.push(savedTemplate.template); selectOptions($('[data-template]'),data.templates,t=>t.name);
          }
          $('[data-template]').value = pending.template_id;
        } else if(!activeDraft && !viewing && !$('[data-number]').value && !$('[data-date]').value) {
          if(defaultDesign())$('[data-template]').value=defaultDesign().id;
          applyNumberDefaults();
        }
        $('[data-certificate-demo]').hidden = !repository.demo; message(repository.demo ? 'Образец: выдачи сохраняются только в этой демонстрации.' : '');
        await selectTemplate($('[data-template]').value); if (!current(scope)) return;
        await history(false); if (current(scope)) lock(false);
      } catch (reason) { if (current(scope)) { workspace = null; lock(false); message(''); fail(reason); } }
    }
    async function readFile(file, limit, error) {
      if (!file || file.size > limit) throw new Error(error);
      return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).replace(/^data:;base64,/, 'data:application/octet-stream;base64,')); reader.onerror = () => reject(new Error('storage_failed')); reader.readAsDataURL(file); });
    }
    async function uploadImage(upload) {
      if(busy||viewing||intent)return;
      const scope = capture(); const file = upload instanceof File ? upload : $('[data-image]').files[0]; if (!file) return;
      lock(true);clearError();let uploaded=false;
      try {
        const data = await readFile(file, 8 * 1024 * 1024, 'image_too_large'); const loaded = await R.loadImage(data);
        if (!current(scope)) return;
        template = { id:crypto.randomUUID(), name:file.name.replace(/\.[^.]+$/, '').slice(0, 100), image_data:data, layout:structuredClone(R.fields), font_files:{}, saved:false };
        image = loaded; fieldInputs();const draftOption=new Option(template.name+' (не сохранён)',template.id);draftOption.disabled=true;$('[data-template]').add(draftOption);$('[data-template]').value=template.id;
        $('[data-issue]').disabled = true; message('Макет загружен. Проверь места для текста и сохрани настройки.'); await preview();uploaded=true;
      } catch (reason) { if (current(scope)) fail(reason); }
      finally{if(current(scope))lock(false);}
      if(uploaded&&current(scope))await detectLayout(upload instanceof File);
    }
    function cancelDetection(){
      ++detectionRevision;detectionJob?.cancel();detectionJob=null;
      if(detecting){detecting=false;$('[data-cancel-detect]').hidden=true;lock(false);}
    }
    async function detectLayout(guide=false){
      if(busy||viewing||intent||!image||!template)return;
      const scope=capture(),ticket=++detectionRevision;
      suggestions={}; reviewing=guided=false;
      detecting=true;lock(true);$('[data-cancel-detect]').hidden=false;$('[data-detection]').textContent='Определяем места для текста…';
      try{
        const D=await loadDetector();if(!current(scope)||ticket!==detectionRevision)return;
        detectionJob=D.createJob(image,undefined,{auto:true});
        const {found,layout}=await detectionJob.promise;
        if(!current(scope)||ticket!==detectionRevision)return;
        draftTemplate();
        for(const key of fieldKeys)template.layout[key]={...template.layout[key],...layout[key]};
        template.saved=false;
        fieldInputs();
        suggestions=found;
        reviewing=guided=guide===true;
        const count=Object.keys(found).length;
        $('[data-detection]').textContent=count===3?'Найдены все 3 поля. Проверь расположение.':
          `Найдено полей: ${count} из 3. Для остальных предложены места. Проверь расположение.`;
        message('Проверь расположение трёх полей. Их можно перетащить.');
        await preview();
      }catch(reason){if(current(scope)&&ticket===detectionRevision)$('[data-detection]').textContent='Не удалось определить места. Выбери поле и нажми на макет или задай координаты вручную.';}
      finally{if(current(scope)&&ticket===detectionRevision){
        detectionJob=null;detecting=false;$('[data-cancel-detect]').hidden=true;lock(false);
        if(guide===true && !root.hidden && !$('[data-panel="create"]').hidden){
          if(!guided)startPlacement(suggestions);
          else{
            $('[data-template-settings]').open=false;
            $('[data-guide-save]').focus({preventScroll:true});
            surface.closest('figure').scrollIntoView({block:'center',behavior:'instant'});
          }
        }
      }}
    }
    async function saveTemplate() {
      if (placement) { surface.focus(); return; }
      if (busy || viewing || intent || draftIntent || !template || !writesAllowed() || !layoutReady()) return;
      const scope = capture(); lock(true); clearError();
      try {
        // Preserve the old version for previously issued certificates.
        draftTemplate(); const next = { ...structuredClone(template) }; delete next.saved;
        const data = await repository.saveTemplate(scope.org, next);
        if (!current(scope)) return;
        if (data.organization_id !== scope.org) throw new Error('stale_session');
        if (!workspace.templates.some(t=>t.id===next.id)) workspace.templates.push({ ...next, saved:true });
        selectOptions($('[data-template]'), workspace.templates, t => t.name);
        $('[data-template]').value = next.id; template = { ...next, saved:true };
        studioSession?.editor?.forget();
        const previousMetrics = metrics;
        closeStudio();
        metrics = previousMetrics;
        message('Макет сохранён.');
      } catch (reason) { if (current(scope)) fail(reason); }
      finally { if (current(scope)) lock(false); }
    }
    const intentKey = () => `minuta_certificate_intent:${options.getCurrentUser?.()?.id || 'demo'}:${organization?.id}`;
    function persistDispatchIntent() {
      const next={...intent,may_have_dispatched:true},serialized=JSON.stringify(next);
      try {
        localStorage.setItem(intentKey(),serialized);
        if(localStorage.getItem(intentKey())!==serialized)throw new Error('storage_failed');
      }catch{throw new Error('storage_failed')}
      intent=next;
    }
    async function issue(event, approvalFor=null) {
      event?.preventDefault();
      if (placement) { surface.focus(); return; }
      if (busy || viewing || draftIntent || !writesAllowed()) return;
      const scope = capture(); clearError();
      // Legacy pending requests may already have committed. An authorization denial cannot disprove that.
      let previouslyDispatched=true, ownsLock=false;
      try {
        await preview(); if (!current(scope) || busy || viewing || !record) return;
        if (!template.saved) throw new Error('template_not_saved');
        if (record.font_family !== 'Times New Roman' && !template.font_files?.[record.font_family]) throw new Error('font_missing');
        const value = structuredClone(record), saved = JSON.stringify(value);
        if (!intent && approvalFor !== saved) {
          if (!approval.open) { approvedSnapshot=saved; confirmIssue(value); }
          return;
        }
        if (intent && intent.snapshot !== saved) throw new Error('certificate_request_conflict');
        previouslyDispatched=Boolean(intent&&intent.may_have_dispatched!==false);
        if (!intent) intent = { id:crypto.randomUUID(), snapshot:saved,may_have_dispatched:false };
        persistDispatchIntent();
        lock(true); ownsLock=true;const data = await repository.issue(scope.org, value, intent.id);
        if (!current(scope)) return;
        const actual=data.record;
        if (data.organization_id !== scope.org || !actual || typeof actual.number!=='string' || !actual.number || actual.number.length>40
          || (value.number_mode==='auto'?!/^[0-9]+$/.test(actual.number):actual.number!==value.number)
          || Object.keys(value).some(key=>key!=='number'&&canonical(actual[key])!==canonical(value[key]))) throw new Error('stale_session');
        intent = null; try { localStorage.removeItem(intentKey()); } catch {}
        viewing = true; record=structuredClone(actual); activeDraft=null; $('[data-number]').value=actual.number;
        R.render($('[data-canvas]'),image,actual,actual.layout,actual.font_family);
        $('[data-canvas]').setAttribute('aria-label',`${actual.procedure}. Дата ${R.dateLabel(actual.issued_on)}. Номер ${actual.number}.`);
        message(`Сертификат № ${actual.number} сохранён в истории.`, 'record'); await history(false);
        if(current(scope)&&options.onIssued){try{await options.onIssued(data.record,organization)}catch{if(current(scope))message(`Сертификат № ${actual.number} сохранён. Обнови карточку клиента, чтобы увидеть выдачу.`)}}
      } catch (reason) { if (current(scope)) {
        const detail=String(reason?.message||'');
        // Only a definite rejection of a previously undispatched request permits a new editable issue.
        if (!previouslyDispatched && /certificate_number_exists|certificate_number_exhausted|certificate_draft_conflict|certificate_benefit_already_linked|^invalid_certificate|certificate_template_not_found/.test(detail)) {
          intent=null; try { localStorage.removeItem(intentKey()); } catch {}
        }
        fail(reason);
      } }
      finally { if (ownsLock && current(scope)) lock(false); }
    }
    function filename(format) { return `certificate-${record.number.replace(/[^\p{L}\p{N}_-]/gu, '_')}.${format}`; }
    function canonical(value) { return JSON.stringify(value&&typeof value==='object'?Array.isArray(value)?value.map(item=>JSON.parse(canonical(item))):Object.fromEntries(Object.keys(value).sort().map(key=>[key,JSON.parse(canonical(value[key]))])):value); }
    function saveFile(blob,name) {
      const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; root.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    function printQuality() {
      $('[data-paper-caption]').textContent=$('[data-paper]').selectedOptions[0].textContent;
      if (!image) { $('[data-print-quality]').textContent=''; return; }
      const size=R.printSize($('[data-canvas]'),$('[data-paper]').value);
      $('[data-print-quality]').textContent=`Исходник: ${image.width} × ${image.height} пикселей · ${size.dpi} dpi на ${$('[data-paper]').value.toUpperCase()}. `+(size.dpi>=300?'Подходит для чёткой печати.':'Для чёткой печати желательно 300 dpi: выбери меньшую бумагу или загрузи макет большего разрешения.');
    }
    function printCertificate() {
      if (!canExport() || busy) return;
      // Open within the user gesture; use a lossless full-resolution PNG rather than the on-screen thumbnail.
      const popup=window.open('','_blank'); if(!popup)throw new Error('print_window_blocked');
      try {
        popup.opener=null;const canvas=$('[data-canvas]'),size=R.printSize(canvas,$('[data-paper]').value),doc=popup.document;
        doc.title=`Сертификат № ${record.number}`;const style=doc.createElement('style');
        style.textContent=`@page{size:${size.width}mm ${size.height}mm;margin:0}*{box-sizing:border-box}html,body{margin:0;background:#fff}body{display:flex;align-items:center;justify-content:center;width:${size.width}mm;height:${size.height}mm}img{display:block;width:${size.imageWidth}mm;height:${size.imageHeight}mm;max-width:100%;object-fit:contain}`;doc.head.append(style);
        const picture=doc.createElement('img');picture.alt='Подарочный сертификат';picture.onload=()=>{popup.focus();popup.print()};picture.src=canvas.toDataURL('image/png');doc.body.append(picture);
      } catch(reason) { popup.close();throw reason; }
    }
    async function download() {
      if (!canExport() || busy) return;
      const scope = capture(), format = $('[data-format]').value, name = filename(format); const blob = await R.exportBlob($('[data-canvas]'),format,$('[data-paper]').value); if (!current(scope)) return;
      saveFile(blob,name);
    }
    async function share() {
      if (!canExport() || busy) return;
      const scope = capture(), format = $('[data-format]').value, name = filename(format); const blob = await R.exportBlob($('[data-canvas]'),format,$('[data-paper]').value); if (!current(scope)) return;
      const file = new File([blob], name, {type:blob.type});
      if (navigator.canShare?.({files:[file]}) && navigator.share) { try { await navigator.share({files:[file], title:'Подарочный сертификат'}); } catch (reason) { if (reason?.name !== 'AbortError') fail(reason); } }
      else { saveFile(blob,name); message('Сертификат скачан. Его можно приложить к сообщению.'); }
    }
    let historyRevision = 0, cursor = null, openingRevision = 0;
    function listStatus(node, text = '') {
      node.textContent = text;
      node.hidden = !text;
    }
    function resetHistory() {
      clearTimeout(searchTimer);
      ++historyRevision;
      ++openingRevision;
      cursor = null;
      $('[data-history]').replaceChildren();
      pages.get('history')();
      $('[data-more]').hidden = true;
      $('[data-reminders]').hidden = true;
      listStatus($('[data-history-state]'), 'Загружаем историю…');
    }
    function pendingEditor() {
      if (!intent && !draftIntent) return false;
      message('Сохранение не подтверждено. Вернись во вкладку «Создать» и проверь результат.');
      return true;
    }
    function row(item) {
      const today = workspace.today, state = R.status(item, today, item.remind_days), article = document.createElement('article'); article.className = 'certificate-row';
      const main = document.createElement('div'); main.className = 'certificate-row-main'; const title = document.createElement('strong'); title.textContent = `№ ${item.number} · ${item.procedure}`;
      const dates = document.createElement('span');
      dates.className='certificate-help';
      dates.textContent='До '+R.dateLabel(item.expires_on);
      dates.title='Выдан '+R.dateLabel(item.issued_on);
      main.append(title,dates);
      if(item.client_name){const client=document.createElement('span');client.className='certificate-help';client.textContent=`Клиент: ${item.client_name}`;main.append(client);}
      const badge = document.createElement('span'); badge.className = 'certificate-status certificate-status-' + state.code;
      badge.textContent = state.code === 'expired' ? 'Истёк' : state.code === 'expiring' ? state.days === 0 ? 'Истекает сегодня' : `Осталось ${state.days} ${R.plural(state.days,'день','дня','дней')}` : 'Действует';
      const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Открыть'; button.addEventListener('click', () => openRecord(item)); wholeRow(article,button); article.append(main, badge, button); return article;
    }
    async function openRecord(item, accepts=()=>true) {
      if (busy || pendingEditor()) return;
      const scope = capture(), ticket = ++openingRevision;
      const valid = () => current(scope) && ticket === openingRevision && !busy && !intent && !draftIntent && accepts();
      clearError();
      try {
        const data = await repository.template(scope.org, item.template_id);
        if (!valid()) return;
        if (data.organization_id !== scope.org || !data.template) throw new Error('unavailable');
        const nextTemplate = { ...data.template, saved:true }, nextImage = await R.loadImage(nextTemplate.image_data);
        if (!valid()) return;
        await loadFields(item.layout);
        if (!valid()) return;
        if (!await ensureFont(R.recordFamily(item), nextTemplate.font_files?.[R.recordFamily(item)] ?? null)) throw new Error('font_missing');
        if (!valid()) return;
        ++renderRevision;
        ++clientRevision;
        cancelDetection();
        template = nextTemplate; image = nextImage; activeDraft=null;
        R.render($('[data-canvas]'), image, item, item.layout, item.font_family); record = structuredClone(item); viewing = true;
        $('[data-canvas]').setAttribute('aria-label', item.procedure + '. Дата ' + R.dateLabel(item.issued_on) + '. Номер ' + item.number + '.');
        restoreContent(item); $('[data-date]').value=item.issued_on;
        $('[data-number]').value=item.number; $('[data-expiry]').value=item.expires_on; $('[data-remind]').value=item.remind_days; $('[data-font]').value=R.recordFamily(item);
        $('[data-number-mode]').value=item.number_mode==='auto'?'auto':'manual';
        clientSelection(item.client_phone?{phone:item.client_phone,name:item.client_name,account_id:item.client_account_id}:null);
        if(item.benefit_instrument_id){$('[data-benefit]').add(new Option('Привязанный учёт сеансов',item.benefit_instrument_id));$('[data-benefit]').value=item.benefit_instrument_id;$('[data-benefit-wrapper]').hidden=false;}
        fieldInputs(); lock(false);
        tab('create'); $('[data-canvas]').hidden = false; $('[data-certificate-empty]').hidden = true;
        $('[data-download]').disabled = false; $('[data-share]').disabled = false; $('[data-print]').disabled=false; printQuality(); message(`Просмотр выданного сертификата № ${item.number}.`, 'record');
        // An issued snapshot stays immutable. The explicit new action starts a separate issue.
      } catch (reason) { if (valid()) fail(reason); }
    }
    async function history(append) {
      if (!workspace) return;
      const more = $('[data-more]'), status = $('[data-history-state]');
      if (append && (!cursor || more.disabled)) return;
      if (!append) resetHistory();
      more.disabled = true;
      listStatus(status, 'Загружаем историю…');
      const scope = capture(), ticket = ++historyRevision, query = $('[data-search]').value.trim(), filter = $('[data-status]').value;
      try {
        const data = await repository.history(scope.org, query, filter, append ? cursor : null);
        if (!current(scope) || ticket !== historyRevision) return;
        if (data.organization_id !== scope.org || !Array.isArray(data.records)) throw new Error('unavailable');
        if (data.today) { R.day(data.today); workspace.today=data.today; }
        listStatus(status);
        data.records.forEach(item => $('[data-history]').append(row(item)));
        if (!$('[data-history]').children.length) { const p = document.createElement('p'); p.textContent = query || filter !== 'all' ? 'Сертификаты не найдены.' : 'Выданных сертификатов пока нет.'; $('[data-history]').append(p); }
        cursor = data.next_cursor || null;
        const firstNew=$('[data-history]').children.length-data.records.length;
        pages.get('history')(append ? Math.floor(firstNew/7)*7 : 0);
        $('[data-more]').hidden = !cursor;
        $('[data-reminders]').hidden = !(data.expiring_count > 0);
        $('[data-reminders]').textContent = ` · ${data.expiring_count}`;
      } catch {
        if (current(scope) && ticket === historyRevision) {
          listStatus(status, append ? 'Не удалось загрузить ещё. Нажми «Показать ещё» повторно.' : 'Не удалось загрузить историю. Открой вкладку «Выданные» ещё раз.');
        }
      } finally {
        if (current(scope) && ticket === historyRevision) more.disabled = false;
      }
    }
    const draftFields=['content-mode','custom-text','service','sessions','font','date','number','number-mode','expiry','remind','benefit','format','paper'];
    function draftBody() {
      return {manual_expiry:manualExpiry,form:Object.fromEntries(draftFields.map(key=>[key,$(`[data-${key}]`).value])),template:template?structuredClone(template):null,client:selectedClient?{phone:selectedClient.phone,name:selectedClient.name,account_id:selectedClient.account_id||null}:null,copy_validity:copyValidity?structuredClone(copyValidity):null};
    }
    async function saveDraft() {
      if (placement) { surface.focus(); return; }
      if (busy||viewing||intent||!writesAllowed()||!repository.saveDraft||(!draftIntent&&!layoutReady()))return;
      const scope=capture(); clearError(); lock(true);
      try {
        if (!draftIntent) draftIntent={id:activeDraft?.id||crypto.randomUUID(),expected:activeDraft?.revision||null,revision:crypto.randomUUID(),body:draftBody()};
        const pending=draftIntent,data=await repository.saveDraft(scope.org,pending.id,pending.body,pending.expected,pending.revision);
        if (!current(scope))return;
        if(data.organization_id!==scope.org||data.id!==pending.id||data.revision!==pending.revision)throw new Error('stale_session');
        activeDraft={id:data.id,revision:data.revision};draftIntent=null;
        message('Черновик сохранён. Продолжить можно во вкладке «Черновики».');
        await drafts(false);
      } catch(reason) {if(current(scope)){
        if(/certificate_draft_conflict|certificate_draft_unavailable|^invalid_certificate/.test(String(reason?.message||'')))draftIntent=null;
        fail(reason);
      }} finally {if(current(scope))lock(false);}
    }
    async function drafts(append) {
      if(!workspace||!repository.drafts)return;
      const more = $('[data-drafts-more]'), status = $('[data-drafts-state]');
      if (append && (!draftsCursor || more.disabled)) return;
      if (!append) {
        draftsCursor = null;
        more.hidden = true;
        $('[data-drafts]').replaceChildren();
        pages.get('drafts')();
      }
      more.disabled = true;
      listStatus(status, 'Загружаем черновики…');
      const scope=capture(),ticket=++draftsRevision;
      try {
        const data=await repository.drafts(scope.org,append?draftsCursor:null);
        if(!current(scope)||ticket!==draftsRevision)return;
        if(data.organization_id!==scope.org||!Array.isArray(data.drafts))throw new Error('unavailable');
        listStatus(status);
        for(const item of data.drafts){
          const article=document.createElement('article');article.className='certificate-row';
          const main=document.createElement('div');main.className='certificate-row-main';
          const title=document.createElement('strong');title.textContent=item.content_mode==='custom'?item.text||'Свой текст (не заполнен)':workspace.services.find(s=>s.id===item.service_id)?.name||'Услуга не выбрана или недоступна';
          const detail=document.createElement('span');detail.className='certificate-help';detail.textContent=`${item.template_name||'Без макета'} · сохранён ${new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'}).format(new Date(item.updated_at))}`;
          main.append(title,detail);const button=document.createElement('button');button.type='button';button.textContent='Продолжить';button.addEventListener('click',()=>openDraft(item.id));article.dataset.time=String(Date.parse(item.updated_at)||0);wholeRow(article,button);article.append(main,button);$('[data-drafts]').append(article);
        }
        if(!$('[data-drafts]').children.length){const p=document.createElement('p');p.textContent='Сохранённых черновиков пока нет.';$('[data-drafts]').append(p);}
        draftsCursor=data.next_cursor||null;
        sortDrafts();
        $('[data-drafts-more]').hidden=!draftsCursor;
      } catch {
        if (current(scope) && ticket === draftsRevision) {
          listStatus(status, append ? 'Не удалось загрузить ещё. Нажми «Показать ещё» повторно.' : 'Не удалось загрузить черновики. Открой вкладку «Черновики» ещё раз.');
        }
      } finally {
        if (current(scope) && ticket === draftsRevision) more.disabled = false;
      }
    }
    async function openDraft(id) {
      if(busy||pendingEditor()||!repository.draft)return;
      const ticket = ++openingRevision;
      const scope=capture();clearError();lock(true);cancelDetection();++clientRevision;
      try {
        const data=await repository.draft(scope.org,id);
        if(!current(scope))return;
        if(data.organization_id!==scope.org||data.id!==id||!data.revision||!data.body?.form)throw new Error('unavailable');
        const body=data.body,form=body.form,nextTemplate=body.template?structuredClone(body.template):null;
        const nextImage=nextTemplate?await R.loadImage(nextTemplate.image_data):null;
        if(!current(scope))return;
        if(nextTemplate?.saved){
          const stored=await repository.template(scope.org,nextTemplate.id);if(!current(scope))return;
          const candidate=structuredClone(nextTemplate);delete candidate.saved;
          if(stored.organization_id!==scope.org||canonical(candidate)!==canonical(stored.template))nextTemplate.saved=false;
        }
        let client=body.client,clientData=null,unavailableClient=false;
        if(client&&repository.clientOptions){
          try{clientData=await repository.clientOptions(scope.org,client.phone);if(clientData.organization_id!==scope.org||clientData.client_phone!==client.phone)throw new Error('invalid_certificate_client');}
          catch(reason){if(!String(reason?.message||'').includes('invalid_certificate_client'))throw reason;client=null;unavailableClient=true;}
          if(!current(scope))return;
        }
        if (ticket !== openingRevision) return;
        invalidLayoutInput=null;template=nextTemplate;image=nextImage;viewing=false;record=null;activeDraft={id:data.id,revision:data.revision};
        selectOptions($('[data-service]'),workspace.services,s=>s.name);
        if(form.service&&!workspace.services.some(s=>s.id===form.service)){const option=new Option('Сохранённая услуга недоступна',form.service);option.disabled=true;$('[data-service]').add(option);}
        for(const key of draftFields)if(typeof form[key]==='string')$(`[data-${key}]`).value=form[key];
        if(!['auto','manual'].includes($('[data-number-mode]').value))$('[data-number-mode]').value='manual';
        if(automaticNumber())$('[data-number]').value=workspace.next_number||'1';
        clientSelection(client);
        if(clientData){clientChoices=[client];client.account_id=clientData.client_account_id||null;selectedClient=client;client.instruments=clientData.instruments||[];benefitOptions();$('[data-benefit]').value=form.benefit||'';}
        if(nextTemplate){if(!workspace.templates.some(t=>t.id===nextTemplate.id))$('[data-template]').add(new Option(nextTemplate.name,nextTemplate.id));$('[data-template]').value=nextTemplate.id;fieldInputs();}
        copyValidity=body.copy_validity||null;
        // Older drafts had no flag. Keep a supplied date unless it was the default.
        manualExpiry = Boolean(form.expiry) && (body.manual_expiry ?? (!form.date || form.expiry !== expiryFor(form.date)));
        $('[data-download]').textContent='Скачать '+$('[data-format]').selectedOptions[0].textContent;
        tab('create');contentMode();numbering();await preview();
        if(!current(scope))return;
        message(unavailableClient?'Черновик открыт. Клиент недоступен: выбери клиента заново.':'Черновик открыт. Изменения сохраняются кнопкой «Сохранить черновик».');
        if(!image){$('[data-canvas]').hidden=true;$('[data-certificate-empty]').hidden=false;}
      }catch(reason){if(current(scope))fail(reason);}finally{if(current(scope))lock(false);}
    }
    // One workspace and one editor, including entry from the client card.
    const starters = [
      ['Пудровая роза','#fffaf6','#f3d9d4','#eac0bc','#85514a','Marck Script'],
      ['Шалфей','#f2f6f0','#dbe6d6','#c5d7c3','#32594e','Lora'],
      ['Лунный сад','#43344d','#5a4567','#655272','#fae6c6','Great Vibes'],
      ['Тёплый песок','#fff3e5','#f5d6b8','#efc1a6','#815543','Cormorant Garamond']
    ];
    function blank(index,width) {
      const [,base,tint,shade,ink] = starters[index];
      const paper=document.createElement('canvas');
      paper.width=width; paper.height=Math.round(width*.562);
      const c=paper.getContext('2d');
      c.scale(width/1000,width/1000);
      c.fillStyle=base; c.fillRect(0,0,1000,562);
      for (let side=0;side<2;side++) {
        c.save();
        if(side){ c.translate(1000,562);c.rotate(Math.PI); }
        c.fillStyle=tint;
        c.fill(new Path2D(index===1?'M0 0H212Q70 120 135 291T0 562Z':'M0 142Q99 198 127 363T416 562H0Z'));
        c.fillStyle=shade;
        c.fill(new Path2D('M0 255Q64 269 79 415T254 562H0Z'));
        c.strokeStyle='#bd936b'; c.lineWidth=1.6;
        c.stroke(new Path2D('M0 117C217 231 13 506 473 562'));
        if(index<2){
          c.translate(12,559); c.rotate(.62);
          c.stroke(new Path2D('M0 0Q-43 -108 0 -263'));
          for(let i=0;i<8;i++){
            c.save();c.translate(-18*Math.sin(i/8*Math.PI),-18-i*26);
            c.rotate((i%2?1:-1)*.84);c.scale(1-i*.05,1-i*.05);
            c.stroke(new Path2D('M0 0 Q-6 -19 -15 -33 Q-36 -76 3 -105 Q16 -110 14 -129 Q39 -69 12 -46 Q-6 -31 0 0Z M0 0 Q-15 -54 6 -94'));
            c.restore();
          }
        } else if(index===2){
          c.fillStyle=ink;
          for(let i=0;i<19;i++){c.save();c.translate(55+i*5,60+i*73%443);c.fill(new Path2D('M0-10Q0 0 8 0Q0 0 0 10Q0 0-8 0Q0 0 0-10'));c.restore();}
        } else for(let i=0;i<12;i++)c.stroke(new Path2D(`M0 ${160+i*10}Q180 ${240+i*10} 160 562`));
        c.restore();
      }
      c.strokeStyle='#c39972';c.lineWidth=1.6;c.strokeRect(24,24,952,514);
      c.fillStyle=ink;c.textAlign='center';c.font='26px sans-serif';c.fillText('П О Д А Р О Ч Н Ы Й',500,115);
      c.font='76px Georgia, serif';c.fillText('Сертификат',500,203);
      c.font='22px sans-serif';c.fillText('Дата выдачи',365,435);c.fillText('Номер',635,435);
      return paper;
    }
    const defaultsKey=()=> 'eldion:certificate:defaults:'+JSON.stringify([capture().user,organization?.id]);
    const initialDefaults=()=>({months:6,lead:7,auto:false,id:''});
    let defaults=initialDefaults(), sectionRevision=0, cardsObserver;
    function readDefaults(){
      defaults=initialDefaults();
      if(!capture().user || !organization?.id)return;
      try{
        const saved=JSON.parse(localStorage.getItem(defaultsKey()));
        if(saved && [1,3,6,12].includes(saved.months) && Number.isInteger(saved.lead) && saved.lead>=0 && saved.lead<=365)
          defaults={months:saved.months,lead:saved.lead,auto:saved.auto===true,id:typeof saved.id==='string'?saved.id:''};
      }catch{ /* The editor also works without device storage. */ }
    }
    function applyNumberDefaults(){
      $('[data-remind]').value=defaults.lead;
      if(defaults.auto && workspace.next_number){
        $('[data-number-mode]').value='auto';
        $('[data-number]').value=workspace.next_number;
      }
      numbering();
    }
    const defaultDesign=()=>workspace.templates.find(t=>t.id===defaults.id)||workspace.templates[0];
    function element(tag,text){
      const node=document.createElement(tag);
      if(text!=null)node.textContent=text;
      if(tag==='button')node.type='button';
      return node;
    }
    function originalEditor(){
      if(!workspace || busy || pendingEditor())return false;
      if(viewing)$('[data-new]').click();
      tab('create');
      return true;
    }
    async function useStarter(index){
      if(!workspace || busy || pendingEditor())return;
      if(template && !template.saved && !confirm('Заменить несохранённый макет выбранным оформлением?'))return;
      if(!originalEditor())return;
      const scope=capture(), [name,,,,ink,font]=starters[index];
      const canvas=blank(index,2000);
      lock(true);
      try{
        const data=canvas.toDataURL('image/png'),loaded=await R.loadImage(data);
        if(!current(scope))return;
        closeStudio();cancelDetection();
        const layout={
          procedure:{x:.5,y:.627,width:.73,size:.089,italic:false,color:ink},
          date:{x:.365,y:.858,width:.24,size:.047,italic:false,color:ink},
          number:{x:.635,y:.858,width:.24,size:.047,italic:false,color:ink}
        };
        template={id:crypto.randomUUID(),name,image_data:data,layout,font_files:{},saved:false};
        image=loaded;
        selectOptions($('[data-template]'),workspace.templates,t=>t.name);
        const opt=new Option(name+' (не сохранён)',template.id);
        opt.disabled=true;$('[data-template]').add(opt);$('[data-template]').value=template.id;
        fontSelect.value=font;
        fieldInputs();clearError();await preview();
        if(current(scope))message('Проверьте оформление и нажмите «Сохранить макет».');
      }catch(reason){if(current(scope))fail(reason);}
      finally{if(current(scope))lock(false);}
    }
    function card(target,design,index){
      const button=element('button'), title=design?design.name:starters[index][0];
      button.className='cm-design';
      const canvas=design?element('canvas'):blank(index,600);
      canvas.setAttribute('aria-hidden','true');
      button.append(canvas,element('strong',title),element('span',design?'Использовать шаблон':'Открыть в редакторе'));
      target.append(button);
      if(!design){button.onclick=()=>useStarter(index);return;}
      button.onclick=()=>{
        if(!workspace || busy || pendingEditor())return;
        if(template && !template.saved && !confirm('Перейти к другому шаблону без сохранения текущего макета?'))return;
        if(!originalEditor())return;
        if(template?.id!==design.id){
          $('[data-template]').value=design.id;
          void selectTemplate(design.id);
        }
      };
      const scope=capture();
      const valid=()=>current(scope)&&root.contains(button);
      button.loadThumbnail=async()=>{
        if(!valid())return;
        const res=design.image_data?{template:design,organization_id:scope.org}:await repository.template(scope.org,design.id);
        if(!valid()||res.organization_id!==scope.org||res.template?.id!==design.id)return;
        const source=await R.loadImage(res.template.image_data);
        if(!valid())return;
        const scale=Math.min(600/source.width,600/source.height);
        canvas.width=Math.max(1,Math.round(source.width*scale));
        canvas.height=Math.max(1,Math.round(source.height*scale));
        canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
      };
      cardsObserver.observe(button);
    }
    function prepareCards(){
      cardsObserver?.disconnect();
      let queue=Promise.resolve();
      cardsObserver=new IntersectionObserver((entries,observer)=>{
        for(const entry of entries)if(entry.isIntersecting){
          const button=entry.target;
          observer.unobserve(button);
          queue=queue.then(()=>button.loadThumbnail()).catch(()=>{button.querySelector('canvas').hidden=true;});
        }
      });
    }
    function templatesPage(){
      prepareCards();
      const saved=$('[data-saved-cards]'),available=$('[data-starter-cards]');
      saved.replaceChildren();available.replaceChildren();
      workspace.templates.forEach(t=>card(saved,t));
      if(!workspace.templates.length)saved.textContent='Выберите готовое оформление или загрузите свой бланк.';
      starters.forEach((s,i)=>card(available,null,i));
    }
    function settingsPage(){
      prepareCards();
      const select=$('[data-default-template]');
      selectOptions(select,workspace.templates,t=>t.name);
      if(!workspace.templates.length)select.add(new Option('Пока нет сохранённых шаблонов',''));
      select.value=defaultDesign()?.id||'';
      $('[data-default-number]').value=defaults.auto?'auto':'manual';
      $('[data-default-months]').value=defaults.months;
      $('[data-default-lead]').value=defaults.lead;
      $('[data-default-state]').textContent='';
      $('[data-defaults] [type=submit]').disabled=!capture().user;
      $('[data-number-note]').textContent='При автоматической нумерации окончательный номер назначается при выдаче.';
      select.onchange=()=>{
        const box=$('[data-default-preview]');
        box.replaceChildren();
        const selected=workspace.templates.find(t=>t.id===select.value);
        if(selected)card(box,selected);else box.textContent='Сохраните макет в редакторе.';
      };
      select.onchange();
    }
    $('[data-defaults]').onreset=e=>{e.preventDefault();if(workspace)settingsPage();};
    $('[data-defaults]').onsubmit=e=>{
      e.preventDefault();
      if(!workspace || !capture().user)return;
      const next={auto:$('[data-default-number]').value==='auto',months:Number($('[data-default-months]').value),
        lead:Number($('[data-default-lead]').value),id:$('[data-default-template]').value};
      const status=$('[data-default-state]');
      try{
        localStorage.setItem(defaultsKey(),JSON.stringify(next));defaults=next;
        status.textContent='Сохранено для новых сертификатов.';
      }catch{status.textContent='Не удалось сохранить. Проверьте доступ к памяти устройства.';}
    };
    function overview(){
      prepareCards();
      const scope=capture(), rev=sectionRevision;
      const valid=()=>current(scope)&&sectionRevision===rev;
      const box=$('[data-featured]');
      box.replaceChildren();
      card(box,defaultDesign(),0);
      for(const key of ['active','expiring','drafts']){
        const count=$('[data-summary="'+key+'"] strong');
        const list=key==='active'?null:$(key==='drafts'?'[data-resume]':'[data-soon]');
        count.textContent='…';
        if(list)list.textContent='Загрузка…';
        Promise.resolve().then(()=>key==='drafts'?repository.drafts(scope.org,null):repository.history(scope.org,'',key,null))
          .then(data=>{
            if(!valid())return;
            const rows=key==='drafts'?data.drafts:data.records;
            if(data.organization_id!==scope.org || !Array.isArray(rows))throw new Error('unavailable');
            count.textContent=key==='expiring'&&Number.isInteger(data.expiring_count)?String(data.expiring_count):rows.length+(data.next_cursor?'+':'');
            if(!list)return;
            list.replaceChildren();
            if(!rows.length)list.textContent=key==='drafts'?'Сохранённых черновиков пока нет.':'Нет сертификатов с близким сроком окончания.';
            for(const item of rows.slice(0,3)){
              if(key==='expiring'){list.append(row(item));continue;}
              const button=element('button');
              button.className='cm-resume';
              button.append(element('strong',item.text||workspace.services.find(s=>s.id===item.service_id)?.name||'Черновик'),
                element('span',item.template_name||'Без макета'));
              button.onclick=()=>openDraft(item.id);
              list.append(button);
            }
          }).catch(()=>{if(valid()){count.textContent='—';if(list)list.textContent='Не удалось загрузить. Откройте раздел ещё раз.';}});
      }
    }
    function navigateSection(name){
      if(name==='create' && viewing && !busy)$('[data-new]').click();
      if(name==='active'||name==='expiring'){
        $('[data-search]').value='';
        $('[data-status]').value=name;
        root.querySelectorAll('[data-period]').forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.period===name)));
        name='history';
      }
      tab(name);
      if(root.hasAttribute('data-cert-direct') && root.getBoundingClientRect().top<0)
        root.scrollIntoView({block:'start',behavior:'instant'});
    }
    root.querySelectorAll('[data-go],[data-summary]').forEach(b=>b.onclick=()=>navigateSection(b.dataset.go||b.dataset.summary));
    $('[data-upload-blank]').onclick=()=>{if(originalEditor())$('[data-studio]').click();};
    $('[data-create-now]').onclick=()=>navigateSection('create');
    $('[data-cert-jump]').onclick=()=>{
      const open=root.toggleAttribute('data-tabs-open');
      $('[data-cert-jump]').setAttribute('aria-expanded',String(open));
    };
    function tab(name) {
      if(!workspace && ['settings','templates','overview'].includes(name))return;
      ++sectionRevision;
      cardsObserver?.disconnect();
      root.removeAttribute('data-tabs-open');
      $('[data-cert-jump]').setAttribute('aria-expanded','false');
      if(name==='overview')overview();
      if(name==='templates')templatesPage();
      if(name==='settings')settingsPage();
      approval.close();chooser.close();fontPicker.close();
      ++openingRevision;
      if (name !== 'create') {
        if ($('[data-record-notice]')) message('');
        enlarged.close();
        if (placement) leavePlacement();
      }
      root.querySelectorAll('[data-panel]').forEach(node => { node.hidden = node.dataset.panel !== name; });
      selectTab(name==='create' && viewing?'history':name);
      if(name!=='create')toggleFormat(false);
      if (name === 'history') history(false);
      if (name === 'drafts') drafts(false);
    }
    root.querySelectorAll('[data-tab]').forEach(node => node.addEventListener('click', () => {
      navigateSection(node.dataset.tab);
    }));
    $('[data-template]').addEventListener('change', () => selectTemplate($('[data-template]').value)); $('[data-image]').addEventListener('change', uploadImage);
    $('[data-save-template]').addEventListener('click', saveTemplate); $('[data-field]').addEventListener('change', () => {
      const restore = !!invalidLayoutInput;
      fieldInputs();
      if (restore) { lock(busy); preview(); }
    });
    $('[data-save-draft]').addEventListener('click',saveDraft);
    $('[data-drafts-more]').addEventListener('click',()=>drafts(true));
    $('[data-fresh-draft]').addEventListener('click',()=>{if(busy||intent||draftIntent)return;activeDraft=null;message('Начат новый черновик с текущими данными. Предыдущий сохранён во вкладке «Черновики».');lock(false);});
    $('[data-number-mode]').addEventListener('change',async()=>{
      if(busy||intent||draftIntent||viewing||!workspace)return;
      const number = $('[data-number]');
      if (!automaticNumber()) {
        number.value = '';
        numbering();
        await preview();
        return;
      }
      const scope = capture(), source = workspace, initialTemplate = template, initialDraft = activeDraft;
      const sameForm = () => current(scope) && workspace === source && template === initialTemplate &&
        activeDraft === initialDraft && !viewing && !intent && !draftIntent;
      const previous = number.value;
      lock(true);
      try {
        const data = await repository.workspace(scope.org);
        if (!sameForm() || !automaticNumber()) return;
        if (data?.organization_id !== scope.org || !String(data.next_number ?? '').trim()) throw new Error('unavailable');
        source.next_number = data.next_number;
        number.value = data.next_number;
      } catch (reason) {
        if (!sameForm() || !automaticNumber()) return;
        $('[data-number-mode]').value = 'manual';
        number.value = previous;
        numbering();
        await preview();
        if (sameForm()) fail(reason);
        return;
      } finally {
        if (current(scope) && workspace === source) lock(false);
      }
      if (sameForm()) await preview();
    });
    $('[data-detect]').addEventListener('click',detectLayout);
    $('[data-cancel-detect]').addEventListener('click',()=>{cancelDetection();$('[data-detection]').textContent='Выбери поле и нажми на макет или задай координаты вручную.';preview();});
    for (const key of layoutKeys) {
      const control = $(`[data-${key}]`);
      control.addEventListener('input', () => {
        if (!template?.layout || busy || viewing || intent || draftIntent) return;
        const name = $('[data-field]').value, field = { ...template.layout[name] };
        if ($('[data-message]').textContent === 'Макет сохранён.') message('');
        invalidLayoutInput = null;
        for (const prop of layoutKeys) {
          const input = $(`[data-${prop}]`);
          if (!input.value || !input.validity.valid) { invalidLayoutInput = input; break; }
          // Preserve the precision of untouched values, e.g. a 3.15% font displayed as 3.2%.
          if (prop === key || input.value !== displayedPercent(field[prop])) field[prop] = input.valueAsNumber / 100;
        }
        if (!invalidLayoutInput) {
          const normalized = R.normalizedField(field);
          draftTemplate(); template.layout[name] = normalized; template.saved = false;
        }
        $('[data-issue]').disabled = true;
        preview();
      });
      // Normalization can reduce the width at the edge of the page. Wait for the end of typing.
      control.addEventListener('change', () => {
        if (!invalidLayoutInput && template?.layout && !busy && !viewing && !intent && !draftIntent)
          $('[data-width]').value = displayedPercent(template.layout[$('[data-field]').value].width);
      });
    }
    $('[data-canvas]').addEventListener('click', event => {
      if (viewing || !$('[data-options]').open || !$('[data-template-settings]').open) {
        if (viewing || $('[data-design]').hidden) zoom();
        return;
      }
      if (!template || busy || intent || draftIntent) return;
      const rect = event.currentTarget.getBoundingClientRect(), key = $('[data-field]').value;
      const x = Math.min(.97, Math.max(.03, (event.clientX - rect.left)/rect.width));
      const y = Math.min(.97, Math.max(.03, (event.clientY - rect.top)/rect.height));
      draftTemplate(); template.layout[key] = R.normalizedField({ ...template.layout[key], x, y }); template.saved = false; $('[data-issue]').disabled = true; fieldInputs(); preview();
    });
    $('[data-content-mode]').addEventListener('change',()=>{contentMode();benefitOptions();preview();});
    $('[data-format]').addEventListener('change',()=>{$('[data-download]').textContent='Скачать '+$('[data-format]').selectedOptions[0].textContent;});
    $('[data-paper]').addEventListener('change',printQuality);
    $('[data-print]').addEventListener('click',()=>{try{printCertificate()}catch(reason){fail(reason)}});
    for (const selector of ['[data-custom-text]','[data-service]','[data-sessions]','[data-date]','[data-number]','[data-expiry]','[data-remind]','[data-font]']) $(selector).addEventListener('input', () => {
      if (busy || draftIntent) return;
      if(selector==='[data-service]'||selector==='[data-sessions]')benefitOptions();
      if (selector === '[data-date]') updateExpiry();
      if (selector === '[data-expiry]') manualExpiry = Boolean($('[data-expiry]').value);
      preview();
    });

    $('[data-form]').addEventListener('submit', issue); $('[data-download]').addEventListener('click', () => download().catch(fail)); $('[data-share]').addEventListener('click', () => share().catch(fail));
    function expiryFor(date) {
      if (!date) return '';
      return copyValidity ? copiedExpiry(date,copyValidity) : R.addMonths(date,defaults.months);
    }
    function updateExpiry() {
      if (manualExpiry) return;
      try { $('[data-expiry]').value = expiryFor($('[data-date]').value); }
      catch { $('[data-expiry]').value = ''; }
    }
    function clearIssueFields() {
      manualExpiry = false;
      $('[data-date]').value=''; $('[data-expiry]').value=''; $('[data-number]').value='';
      $('[data-number-mode]').value='manual';
    }
    $('[data-new]').addEventListener('click', async () => {
      if (busy || intent || draftIntent) return;
      viewing=false; activeDraft=null; selectOptions($('[data-service]'),workspace.services,s=>s.name); $('[data-sessions]').value='1'; $('[data-content-mode]').value='catalog'; $('[data-custom-text]').value='';
      clientSelection(null);++clientRevision;copyValidity=null;
      clearIssueFields();
      applyNumberDefaults();
      startWithRecent();
      if(defaults.id && defaultDesign()?.id===defaults.id && template?.id!==defaults.id) {
        message('');lock(false);
        $('[data-template]').value=defaults.id;
        await selectTemplate(defaults.id);
        return;
      }
      message(''); lock(false); await preview();
    });
    function validity(issued,expires){
      for(let months=1;months<=120;months++)if(R.addMonths(issued,months)===expires)return{months};
      return{days:R.day(expires)-R.day(issued)};
    }
    function copiedExpiry(issued,period){return period.months?R.addMonths(issued,period.months):new Date(R.day(issued)+period.days).toISOString().slice(0,10)}
    $('[data-similar]').addEventListener('click',async()=>{
      if(busy||intent||!viewing||!record)return;
      const source=structuredClone(record);viewing=false;record=null;activeDraft=null;++clientRevision;clientSelection(null);
      template.layout=structuredClone(source.layout);delete template.layout.typeface;fieldInputs();
      selectOptions($('[data-service]'),workspace.services,s=>s.name);$('[data-service]').value=source.service_id;
      $('[data-sessions]').value=source.sessions;$('[data-font]').value=R.recordFamily(source);$('[data-remind]').value=source.remind_days;
      $('[data-content-mode]').value=source.content_mode==='custom'?'custom':'catalog';$('[data-custom-text]').value=source.content_mode==='custom'?source.procedure:'';
      clearIssueFields();
      copyValidity=validity(source.issued_on,source.expires_on);
      message(source.content_mode==='custom' || $('[data-service]').value ? 'Укажи дату и номер нового сертификата.' : 'Услуга недоступна. Выбери услугу, дату и номер.');
      lock(false); await preview(); $('[data-date]').focus();
    });
    let clientTimer;$('[data-client-query]').addEventListener('input',()=>{clearTimeout(clientTimer);clientTimer=setTimeout(searchClients,200)});
    $('[data-client-settings]').addEventListener('toggle',()=>{if($('[data-client-settings]').open)searchClients()});
    $('[data-client]').addEventListener('change',chooseClient);$('[data-benefit]').addEventListener('change',preview);
    let searchTimer; $('[data-search]').addEventListener('input', () => { resetHistory(); searchTimer = setTimeout(() => history(false), 180); });
    $('[data-status]').addEventListener('change', () => history(false)); $('[data-more]').addEventListener('click', () => history(true));
    let editorScope = null;
    async function setOrganization(value) {
      // Background sync can deliver the same membership while the user is editing.
      const next = capture();
      if (workspace && !viewing && value?.id && editorScope && current(editorScope)
          && editorScope.org === value.id && editorScope.role === value.current_role
          && next.user === editorScope.user && next.generation === editorScope.generation) {
        organization = value;
        return;
      }
      approval.close();chooser.close();fontPicker.close();approvedSnapshot=null;toggleFormat(false);
      ++sectionRevision;
      cardsObserver?.disconnect();
      $('[data-default-state]').replaceChildren();
      $('[data-default-lead]').value='';
      $('[data-default-number]').value='manual';
      $('[data-default-months]').value='6';
      for(const key of ['soon','resume','featured','saved-cards','starter-cards','default-preview','default-template'])
        $('[data-'+key+']').replaceChildren();
      defaults=initialDefaults();
      tab('create');
      ++fontGeneration;
      recent = []; unsent = []; fontQueue = Promise.resolve();
      $('[data-font-choices]').replaceChildren();
      $('[data-font-status]').textContent = '';
      pages.get('drafts')();
      $('[data-draft-search]').value='';$('[data-draft-count]').textContent='';
      closeStudio(); enlarged.close(); $('[data-options]').open=false; $('[data-template-settings]').open=false;
      invalidLayoutInput = null;
      cancelDetection();$('[data-detection]').textContent='';
      ++revision; ++renderRevision; ++historyRevision; ++draftsRevision; activeDraft=null;draftIntent=null;draftsCursor=null;$('[data-drafts]').replaceChildren();organization = value || null; workspace = null; template = null; image = null; record = null; intent = null;
      viewing=false; for (const face of loadedFonts.values()) document.fonts.delete(face); loadedFonts.clear(); loadingFonts.clear();
      ++clientRevision;clientChoices=[];clientSelection(null);copyValidity=null;clearTimeout(clientTimer);$('[data-client-settings]').open=false;
      resetHistory();
      $('[data-drafts-more]').hidden = true;
      listStatus($('[data-drafts-state]'));
      listStatus($('[data-history-state]'));
      $('[data-canvas]').hidden = true; $('[data-certificate-empty]').hidden = false; message(''); $('[data-print-quality]').textContent=''; clearError();
      $('[data-form]').reset(); $('[data-download]').textContent='Скачать PNG'; root.hidden = !organization;
      clearIssueFields();
      editorScope = organization ? { ...capture(), role:organization.current_role } : null;
      if (!organization) { lock(false); return; }
      try { const stored = localStorage.getItem(intentKey()); if (stored) intent = JSON.parse(stored); } catch { fail(new Error('storage_failed')); return; }
      recent = validNames(options.getCurrentUser?.()?.user_metadata?.[recentKey]);
      const scope = capture();
      // A slow preferences read must never prevent access to the editor.
      await Promise.race([syncRecent(), new Promise(resolve => setTimeout(resolve,1500))]);
      if (!current(scope)) return;
      readDefaults();
      startWithRecent();
      await loadWorkspace();
    }
    return { bind() {}, setOrganization, reload:loadWorkspace, openIssued:openRecord, openOverview:()=>tab(intent || draftIntent ? 'create' : 'overview') };
  }
  function createRepository(db) {
    async function rpc(name, params) { const {data,error} = await db.rpc(name,params); if (error) throw error; return data; }
    return {
      workspace: org => rpc('get_minuta_certificate_design_workspace',{p_organization:org}),
      saveTemplate: (org,value) => rpc('save_minuta_certificate_design',{p_organization:org,p_template:value}),
      saveDraft:(org,id,body,expected,revision)=>rpc('save_minuta_certificate_draft',{p_organization:org,p_id:id,p_body:body,p_expected_revision:expected,p_revision:revision}),
      drafts:(org,cursor)=>rpc('get_minuta_certificate_drafts',{p_organization:org,p_cursor:cursor}),
      draft:(org,id)=>rpc('get_minuta_certificate_draft',{p_organization:org,p_id:id}),
      issue: (org,value,request) => rpc('record_minuta_certificate_issue',{p_organization:org,p_record:value,p_request_id:request}),
      history: (org,query,status,cursor) => rpc('get_minuta_certificate_issue_history',{p_organization:org,p_query:query,p_status:status,p_cursor:cursor}),
      template: (org,id) => rpc('get_minuta_certificate_design',{p_organization:org,p_template:id}),
      clients:(org,query)=>rpc('get_minuta_certificate_clients',{p_organization:org,p_query:query}),
      clientOptions:(org,phone)=>rpc('get_minuta_certificate_client_options',{p_organization:org,p_phone:phone}),
      clientRecords:(org,phone,cursor)=>rpc('get_minuta_client_certificates',{p_organization:org,p_phone:phone,p_cursor:cursor})
    };
  }
  window.MinutaCertificateDesigner = { createController, createRepository };
})();
