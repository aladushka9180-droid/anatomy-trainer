import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const source = read('client-results.js');
const css = read('client-results.css');
const modulePath = process.env.MINUTA_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright';
const playwright = await import(modulePath);
const chromium = playwright.chromium || playwright.default?.chromium;
assert.ok(chromium, 'Playwright Chromium is unavailable');

assert.match(source, /get_minuta_client_results_v120/);
assert.match(source, /get_minuta_client_result_v120/);
assert.match(source, /get_minuta_client_results_v171/);
assert.match(source, /get_minuta_client_result_v171/);
assert.match(source, /set_minuta_client_result_media_keep_v171/);
assert.match(source, /save_minuta_client_result_v120/);
assert.match(source, /p_request:\s*pendingSubmit\.request/);
assert.match(source, /create_minuta_client_result_media_v120/);
assert.match(source, /complete_minuta_client_result_media_v120/);
assert.match(source, /storage\.from\(BUCKET\)\.download/);
assert.match(source, /URL\.revokeObjectURL/);
assert.doesNotMatch(source, /create_minuta_client_record/);
assert.match(css, /repeat\(2,minmax\(0,1fr\)\)/);
assert.match(css, /@media \(max-width:760px\)/);
assert.match(css, /@media \(max-width:520px\)/);
assert.doesNotMatch(css, /data-client-results-visit-active="false"/);
assert.match(source, /unsupported_booking/);
assert.match(source, /data-client-results-add/);
assert.match(source, /booking-result-media-grid[\s\S]*booking-result-description/);
assert.match(source, /data-client-result-description-summary/);
assert.match(source, /data-client-result-external-summary/);

const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}) });
const RESULT_ID = '00000000-0120-4000-8000-000000000001';
const BOOKING_ID = '00000000-0120-4000-8000-000000000002';
const MEDIA_ID = '00000000-0120-4000-8000-000000000003';
const ORGANIZATION_ID = '00000000-0120-4000-8000-000000000004';

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.setContent(`<!doctype html><html><body class="provider-body" data-provider-theme="noir" data-provider-layout="bento">
    <main class="client-profile"><div id="clientProfileContent">
      <section id="clientFavoriteServices"></section>
      <details class="client-disclosure client-preferences-disclosure"><summary><span>Предпочтения и метки</span></summary></details>
    </div></main>
    <details class="booking-sheet-disclosure booking-client-result-disclosure" id="bookingClientResultDisclosure" open>
      <summary><strong>Фото и результат</strong><span data-booking-result-summary>Не заполнено</span></summary>
      <form class="booking-visit-result-form" id="bookingVisitResultForm" data-booking-id="${BOOKING_ID}"><a class="settings-help-link" href="#private-results">Как хранится приватно</a><button class="primary" type="submit">Сохранить результат</button></form>
    </details>
    <form class="booking-outcome-form" id="bookingOutcomeForm" data-booking-id="${BOOKING_ID}">
      <label>Результат визита<select><option>Состоялся</option></select></label>
      <button class="primary" type="submit">Сохранить результат</button>
    </form>
  </body></html>`);
  await page.addStyleTag({ content: `
    *{box-sizing:border-box}html,body{margin:0;max-width:100%;background:#0f1e2f;color:#f4f7fb;--theme-surface:#0f1e2f;--theme-surface-alt:#182a40;--theme-ink:#f4f7fb;--theme-muted:#aeb9c8;--theme-line:#5e7189;--theme-accent:#4c91c2;--theme-accent-contrast:#fff}
    .provider-body[data-provider-theme][data-provider-layout] .primary:not(.danger){background:var(--theme-accent)!important;color:var(--theme-accent-contrast)!important}
    .client-profile{width:min(720px,100%);margin:0 auto;padding:16px;min-width:0}.client-disclosure{border-top:1px solid var(--theme-line)}.client-disclosure>summary{min-height:56px;padding:12px 0;cursor:pointer}.booking-sheet-disclosure,.booking-outcome-form{width:min(680px,100%);margin:20px auto;padding:16px;min-width:0}.booking-outcome-form>.primary{width:100%;min-height:44px;margin-top:14px}
  ${css}` });
  await page.addScriptTag({ content: source });
  const limits = await page.evaluate(() => [0, 499, 500, 501, 2000].map(length => {
    const root = document.createElement('div');
    const text = 'я'.repeat(length);
    root.innerHTML = window.MinutaClientResults.bookingFieldsMarkup({
      enabled:true, result:{ id:'existing', before_session:text }
    });
    const field = root.querySelector('[name="client_result_before_session"]');
    return [field.maxLength, field.value === text];
  }));
  assert.deepEqual(limits, [[500,true], [500,true], [500,true], [501,true], [2000,true]],
    'Keep the default limit but never truncate an existing server result when reopening it');
  await page.evaluate(({ resultId, bookingId, mediaId, organizationId }) => {
    const privateResult = {
      id: resultId,
      booking_id: bookingId,
      visit_at: '2026-09-04T10:00:00+04:00',
      service_label: 'Очень длинное название услуги без риска горизонтального переполнения',
      before_session: 'Напряжение перед началом',
      work_done: 'Мягкая работа со спиной и плечевым поясом',
      after_session: 'Стало легче',
      recommendations: `ДлиннаяРекомендацияБезПробелов_${'очень'.repeat(70)}`,
      private_storage_consent: true,
      external_share_consent: false,
      media: []
    };
    const privateMedia = { result_id: resultId, id: mediaId, purpose: 'before', mime_type: 'image/webp', byte_size: 12, object_path: `${organizationId}/${mediaId}.webp`, retention_managed: true, retention_active: true, keep_from_cleanup: false, retention_due_on: '2027-09-04' };
    window.__privateResult = privateResult;
    window.__rpcCalls = [];
    window.__storageDownloads = 0;
    window.__storageUploads = 0;
    window.__revoked = [];
    window.__failNextSave = false;
    let uuidCounter = 100;
    Object.defineProperty(window.crypto, 'randomUUID', { configurable: true, value: () => `00000000-0120-4000-8000-${String(++uuidCounter).padStart(12, '0')}` });
    URL.createObjectURL = () => 'blob:private-result-preview';
    URL.revokeObjectURL = value => window.__revoked.push(value);
    window.createImageBitmap = async () => ({ width: 20, height: 20, close() {} });
    HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
    HTMLCanvasElement.prototype.toBlob = function(callback) { callback(new Blob(['private-photo'], { type: 'image/webp' })); };
    const db = {
      rpc: async (name, payload) => {
        window.__rpcCalls.push({ name, payload });
        if (name === 'get_minuta_client_results_v171' || name === 'get_minuta_client_results_v120') return { data: { enabled: true, can_enable: true, entries: [privateResult], media: [privateMedia] }, error: null };
        if (name === 'get_minuta_client_result_v171' || name === 'get_minuta_client_result_v120') return { data: { enabled: true, can_enable: true, entry: privateResult, media: [privateMedia] }, error: null };
        if (name === 'set_minuta_client_result_media_keep_v171') {
          privateMedia.keep_from_cleanup = payload.p_keep;
          return { data: { id: payload.p_id, keep_from_cleanup: payload.p_keep, retention_managed: true }, error: null };
        }
        if (name === 'save_minuta_client_result_v120') {
          if (window.__failNextSave) {
            window.__failNextSave = false;
            return { data: null, error: { message: 'temporary_failure' } };
          }
          return { data: { id: payload.p_id, saved: true, private_storage_consent: true,
            external_share_consent: payload.p_external_share_consent }, error: null };
        }
        if (name === 'create_minuta_client_result_media_v120') return { data: { id: payload.p_id, purpose: payload.p_purpose, object_path: `${organizationId}/${payload.p_id}.webp`, ready: false }, error: null };
        if (name === 'complete_minuta_client_result_media_v120') return { data: { id: payload.p_id, ready: true }, error: null };
        if (name === 'set_minuta_client_records_enabled') return { data: { enabled: true }, error: null };
        return { data: null, error: { code: 'PGRST202', message: `unknown rpc ${name}` } };
      },
      storage: { from: bucket => {
        if (bucket !== 'minuta-client-records') throw new Error(`wrong bucket ${bucket}`);
        return {
          download: async () => { window.__storageDownloads += 1; return { data: new Blob(['private-photo'], { type: 'image/webp' }), error: null }; },
          upload: async () => { window.__storageUploads += 1; return { data: {}, error: null }; }
        };
      } }
    };
    window.__testDb = db;
    window.__controller = window.MinutaClientResults.createController({
      db,
      getContext: () => ({ userId: 'user-1', sessionGeneration: 1 }),
      requireWrites: () => true,
      notify: value => { window.__notice = value; },
      openBooking: value => { window.__openedBooking = value; }
    });
    window.__controller.setOrganization({ id: organizationId });
    window.__controller.setClient({ phone: '+7 999 000-00-00', bookings: [{ id: bookingId, booking_date: '2099-09-04', booking_time: '10:00', status: 'confirmed' }] });
    window.__controller.mount({
      form: document.querySelector('#bookingVisitResultForm'),
      booking: { id: bookingId, client_phone: '+7 999 000-00-00' },
      result: privateResult,
      expandEditor: true
    });
  }, { resultId: RESULT_ID, bookingId: BOOKING_ID, mediaId: MEDIA_ID, organizationId: ORGANIZATION_ID });

  await page.waitForFunction(() => document.querySelector('#clientResultsSummary')?.textContent.includes('Последний'));
  assert.equal(await page.locator('#clientResultsList').innerText(), '', 'Private text is not rendered while profile block is collapsed');
  assert.equal(await page.evaluate(() => window.__storageDownloads), 0, 'Private media is not downloaded during profile load');
  assert.equal(await page.locator('[name="client_result_external_consent"]').isChecked(), false, 'External sharing is opt-in');
  assert.equal(await page.locator('[name="client_result_private_consent"]').isChecked(), true, 'Existing private consent is restored');
  assert.equal(await page.locator('.booking-result-private-consent strong').innerText(), 'Сохранить результат в карточке клиента', 'Private consent uses plain task-oriented wording');
  assert.match(await page.locator('.booking-result-private-consent small').innerText(), /только сотрудникам организации/, 'Private scope is explained without legalistic copy');
  assert.equal(await page.locator('#bookingVisitResultFields').evaluate(element => getComputedStyle(element).display), 'block', 'Draft editor is available before the visit is completed');
  assert.equal(await page.locator('#bookingVisitResultFields').evaluate(element => element.open), true, 'Photo editor opens with the dedicated result section');
  assert.equal(await page.locator('.booking-result-description').evaluate(element => element.open), false, 'Optional description stays collapsed by default');
  assert.equal(await page.locator('[name="client_result_before_session"]').isVisible(), false, 'Large text fields do not dominate the typical photo flow');
  assert.equal(await page.locator('.booking-result-media-grid').isVisible(), true, 'Photo actions are visible first');
  assert.equal(await page.locator('[data-client-result-keep]').isChecked(), false, 'Retention keep mark is explicit and opt-in');
  await page.locator('[data-client-result-keep]').check();
  await page.waitForFunction(() => document.querySelector('[data-client-result-save-status]')?.textContent.includes('без срока'));
  const keepCall = await page.evaluate(() => window.__rpcCalls.findLast(call => call.name === 'set_minuta_client_result_media_keep_v171'));
  assert.deepEqual(keepCall.payload, { p_id: '00000000-0120-4000-8000-000000000003', p_keep: true });
  assert.equal(await page.locator('[data-client-result-keep]').isChecked(), true, 'Saved keep mark remains checked after rerender');
  assert.equal(await page.locator('.booking-result-more').evaluate(element => element.open), false, 'Rare external-use consent stays in Additional');
  assert.equal(await page.locator('[name="client_result_external_consent"]').isVisible(), false, 'External-use consent is hidden until requested');
  assert.equal(await page.locator('[data-booking-result-summary]').innerText(), 'Готово', 'Outer status reflects saved content');
  assert.equal(await page.locator('[data-result-media-slot="before"] small').innerText(), 'Сохранено без срока');
  const compactHeight = await page.locator('#bookingVisitResultForm').evaluate(element => element.getBoundingClientRect().height);
  assert.ok(compactHeight < 430, `Collapsed typical flow stays compact (${compactHeight}px)`);
  const mediaBeforeDescription = await page.evaluate(() => {
    const media = document.querySelector('.booking-result-media-grid');
    const description = document.querySelector('.booking-result-description');
    return Boolean(media && description && (media.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  assert.equal(mediaBeforeDescription, true, 'Photo actions precede optional descriptions in the DOM');

  const emptyMarkup = await page.evaluate(() => window.MinutaClientResults.bookingFieldsMarkup({ enabled: true, result: {} }));
  assert.match(emptyMarkup, /aria-label="Добавить фото до"/);
  assert.doesNotMatch(emptyMarkup, /booking-result-file-picker[^>]*>Добавить фото/, 'Empty photo slot has one clickable surface instead of a nested button');

  const disabledMarkup = await page.evaluate(() => window.MinutaClientResults.bookingFieldsMarkup({ enabled: false, can_enable: true }));
  assert.match(disabledMarkup, /Подключить/);
  assert.doesNotMatch(disabledMarkup, /client_result_before_session/);
  const installedButInactiveMarkup = await page.evaluate(mediaId => window.MinutaClientResults.bookingFieldsMarkup({ enabled: true, result: {
    media: [{ id: mediaId, purpose: 'before', object_path: `org/${mediaId}.webp`, retention_managed: true, retention_active: false }]
  } }), MEDIA_ID);
  assert.match(installedButInactiveMarkup, /Сохранить без срока/);
  assert.match(installedButInactiveMarkup, /Хранится приватно/);
  assert.doesNotMatch(installedButInactiveMarkup, /автоочистка через 12 месяцев/);
  const offlineMarkup = await page.evaluate(() => window.MinutaClientResults.bookingFieldsMarkup({ offline: true }));
  assert.match(offlineMarkup, /Недоступно без интернета/);
  assert.match(offlineMarkup, /Подключитесь к сети, чтобы просмотреть или изменить приватные результаты/);
  assert.doesNotMatch(offlineMarkup, /Проверяем доступ/);
  assert.doesNotMatch(offlineMarkup, /client_result_before_session/);
  const missingAfterMarkup = await page.evaluate(mediaId => window.MinutaClientResults.bookingFieldsMarkup({ enabled: true, result: {
    id: '00000000-0120-4000-8000-000000000010', private_storage_consent: true,
    media: [{ id: mediaId, purpose: 'before', object_path: `org/${mediaId}.webp` }]
  } }), MEDIA_ID);
  assert.match(missingAfterMarkup, /data-visit-result-media-input="after"/);
  assert.match(missingAfterMarkup, /Добавить фото после/);
  assert.doesNotMatch(missingAfterMarkup, /data-visit-result-media-input="before"/);
  assert.doesNotMatch(missingAfterMarkup, /Заменить/);

  await page.locator('#clientResultsDisclosure>summary').click();
  await page.waitForFunction(() => document.querySelector('#clientResultsList')?.textContent.includes('Напряжение перед началом'));
  assert.equal(await page.evaluate(() => window.__storageDownloads), 0, 'Opening text results still does not download photos');
  await page.locator('[data-client-results-add]').click();
  assert.equal(await page.evaluate(() => window.__openedBooking), BOOKING_ID, 'Profile action opens the nearest suitable booking');
  assert.equal(await page.locator('#bookingClientResultDisclosure').evaluate(element => element.open), true, 'Profile action opens the photo editor directly');

  await page.locator('.booking-result-description>summary').click();
  assert.equal(await page.locator('[name="client_result_before_session"]').isVisible(), true, 'Descriptions expand on demand');

  for (const width of [390, 760, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const metrics = await page.evaluate(() => {
      const selectors = ['#clientResultsDisclosure', '.client-result-card', '.client-result-grid', '.client-result-field', '#bookingClientResultDisclosure', '#bookingVisitResultForm', '#bookingVisitResultFields', '.booking-visit-result-grid', '.booking-visit-result-field', '.booking-visit-result-field textarea'];
      const boxes = selectors.flatMap(selector => [...document.querySelectorAll(selector)].map(element => {
        const box = element.getBoundingClientRect();
        return { selector, left: box.left, right: box.right, width: box.width };
      }));
      return {
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        boxes,
        resultColumns: getComputedStyle(document.querySelector('.client-result-grid')).gridTemplateColumns,
        editorColumns: getComputedStyle(document.querySelector('.booking-visit-result-grid')).gridTemplateColumns,
        resultInsets: [
          document.querySelector('.booking-visit-result-form>.settings-help-link'),
          document.querySelector('.booking-result-media-grid'),
          document.querySelector('.booking-result-description>summary'),
          document.querySelector('.booking-result-private-consent'),
          document.querySelector('.booking-result-more>summary')
        ].map(element => ({
          left: Number.parseFloat(getComputedStyle(element).paddingInlineStart),
          right: Number.parseFloat(getComputedStyle(element).paddingInlineEnd)
        }))
      };
    });
    assert.ok(metrics.scrollWidth <= metrics.clientWidth, `${width}px has no document-level horizontal overflow`);
    metrics.boxes.forEach(box => {
      assert.ok(box.left >= -0.5 && box.right <= metrics.clientWidth + 0.5, `${box.selector} stays inside ${width}px`);
    });
    metrics.resultInsets.forEach(inset => {
      assert.equal(inset.left, 10, `${width}px result content shares a 10px left inset`);
      assert.equal(inset.right, 10, `${width}px result content shares a 10px right inset`);
    });
    if (width <= 760) {
      assert.equal(metrics.resultColumns.split(' ').length, 1, `${width}px result fields use one column`);
      assert.equal(metrics.editorColumns.split(' ').length, 1, `${width}px editor uses one column`);
    } else {
      assert.equal(metrics.resultColumns.split(' ').length, 2, 'Desktop result fields use two columns');
      assert.equal(metrics.editorColumns.split(' ').length, 2, 'Desktop editor uses two columns');
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.MINUTA_CLIENT_RESULTS_KEEP_SCREENSHOT) {
    await page.screenshot({ path: process.env.MINUTA_CLIENT_RESULTS_KEEP_SCREENSHOT, fullPage: true });
  }
  await page.locator('[data-client-result-preview]').first().click();
  await page.waitForFunction(() => document.querySelector('#clientResultPreviewDialog img')?.src.startsWith('blob:'));
  assert.equal(await page.evaluate(() => window.__storageDownloads), 1, 'Private preview downloads only after explicit click');
  const dialogBox = await page.locator('#clientResultPreviewDialog').evaluate(element => {
    const box = element.getBoundingClientRect();
    return { left: box.left, right: box.right, width: box.width, viewport: document.documentElement.clientWidth };
  });
  assert.ok(dialogBox.left >= -0.5 && dialogBox.right <= dialogBox.viewport + 0.5, 'Private preview fits 390px');
  await page.locator('[data-client-result-preview-close]').click();
  await page.waitForFunction(() => window.__revoked.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__revoked), ['blob:private-result-preview'], 'Blob URL is revoked on preview close');
  await page.locator('#clientResultsDisclosure>summary').click();
  assert.equal(await page.locator('#clientResultsList').innerText(), '', 'Private result markup is cleared on collapse');

  await page.locator('#bookingVisitResultFields').evaluate(element => { element.open = true; });
  await page.locator('[name="client_result_before_session"]').fill('Обновлённое состояние до сеанса');
  assert.equal(await page.locator('#bookingVisitResultForm').getAttribute('data-client-result-has-content'), 'true', 'Save action becomes prominent after content is entered');
  assert.equal(await page.locator('[data-booking-result-summary]').innerText(), 'Черновик', 'Editing marks the result as a draft');
  await page.locator('[name="client_result_private_consent"]').uncheck();
  const denied = await page.evaluate(() => window.__controller.save());
  assert.equal(denied.reason, 'private_consent_required', 'Private-storage consent is mandatory when data exists');
  const savesBeforeConsent = await page.evaluate(() => window.__rpcCalls.filter(call => call.name === 'save_minuta_client_result_v120').length);
  assert.equal(savesBeforeConsent, 0, 'No save RPC runs without private-storage consent');

  await page.locator('[name="client_result_private_consent"]').check();
  await page.evaluate(() => { window.__failNextSave = true; });
  const firstSave = await page.evaluate(() => window.__controller.save());
  assert.equal(firstSave.ok, false);
  const secondSave = await page.evaluate(() => window.__controller.save());
  assert.equal(secondSave.ok, true);
  assert.equal(await page.locator('[data-booking-result-summary]').innerText(), 'Готово', 'Successful save restores ready state');
  const requests = await page.evaluate(() => window.__rpcCalls.filter(call => call.name === 'save_minuta_client_result_v120').slice(-2).map(call => call.payload.p_request));
  assert.equal(requests[0], requests[1], 'Lost/failed save retries reuse the same request UUID');

  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 1]);
  await page.locator('[data-visit-result-media-input="after"]').setInputFiles({ name: 'after.png', mimeType: 'image/png', buffer: png });
  await page.waitForFunction(() => document.querySelector('[data-client-result-save-status]')?.textContent.includes('подготовлено'));
  const uploadSave = await page.evaluate(() => window.__controller.save());
  assert.equal(uploadSave.ok, true, 'A missing after photo can be added later');
  assert.equal(await page.evaluate(() => window.__storageUploads), 1, 'Prepared photo uploads to the private v112 bucket once');
  const mediaRpcNames = await page.evaluate(() => window.__rpcCalls.map(call => call.name));
  assert.ok(mediaRpcNames.includes('create_minuta_client_result_media_v120'));
  assert.ok(mediaRpcNames.includes('complete_minuta_client_result_media_v120'));
  const createPayload = await page.evaluate(() => window.__rpcCalls.findLast(call => call.name === 'create_minuta_client_result_media_v120').payload);
  assert.equal(createPayload.p_booking, undefined, 'Media RPC receives no unsupported p_booking parameter');

  await page.evaluate(() => window.__controller.setClient({ phone: '+7 999 111-22-33' }));
  assert.ok((await page.evaluate(() => window.__revoked.length)) >= 1, 'Changing client clears any private preview URL');

  const emptyAction = await page.evaluate(bookingId => {
    const form = document.createElement('form');
    form.className = 'booking-visit-result-form';
    form.id = 'offlineBookingVisitResultForm';
    form.dataset.bookingId = bookingId;
    form.innerHTML = '<button class="primary" type="submit">Сохранить результат</button>';
    document.body.append(form);
    window.__controller.mount({ form, booking: { id: bookingId, client_phone: '+7 999 111-22-33' }, result: {}, expandEditor: true });
    const button = form.querySelector('.primary');
    const style = getComputedStyle(button);
    return {
      hasContent: form.dataset.clientResultHasContent,
      background: style.backgroundColor,
      borderStyle: style.borderTopStyle,
      whiteSpace: style.whiteSpace,
      text: button.textContent
    };
  }, '00000000-0120-4000-8000-000000000099');
  assert.deepEqual(emptyAction, {
    hasContent: 'false',
    background: 'rgba(0, 0, 0, 0)',
    borderStyle: 'solid',
    whiteSpace: 'nowrap',
    text: 'Сохранить результат'
  }, 'Empty result keeps the save action quiet and on one line');

  const rpcCountBeforeOffline = await page.evaluate(() => window.__rpcCalls.length);
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.waitForFunction(() => document.querySelector('#offlineBookingVisitResultForm #bookingVisitResultFields .client-results-gate strong')?.textContent === 'Недоступно без интернета');
  const offlineState = await page.evaluate(() => ({
    title: document.querySelector('#offlineBookingVisitResultForm #bookingVisitResultFields .client-results-gate strong')?.textContent,
    message: document.querySelector('#offlineBookingVisitResultForm #bookingVisitResultFields .client-results-gate p')?.textContent,
    summary: document.querySelector('#offlineBookingVisitResultForm #bookingVisitResultFields>summary small')?.textContent,
    saveDisabled: document.querySelector('#offlineBookingVisitResultForm>button[type="submit"]')?.disabled,
    privateFields: document.querySelectorAll('#offlineBookingVisitResultForm #bookingVisitResultFields [name^="client_result_"]').length,
    width: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth
  }));
  assert.deepEqual(offlineState, {
    title: 'Недоступно без интернета',
    message: 'Подключитесь к сети, чтобы просмотреть или изменить приватные результаты.',
    summary: 'Без интернета',
    saveDisabled: true,
    privateFields: 0,
    width: 390,
    viewport: 390
  }, 'Offline editor immediately explains the limitation, hides private fields and disables saving');
  const offlineSave = await page.evaluate(() => window.__controller.save());
  assert.equal(offlineSave.reason, 'offline', 'Programmatic save also fails closed while offline');
  assert.equal(await page.evaluate(() => window.__rpcCalls.length), rpcCountBeforeOffline, 'Offline state performs no private-result RPC');

  for (const width of [390, 760, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const offlineMetrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      gateVisible: document.querySelector('#offlineBookingVisitResultForm .client-results-gate')?.getBoundingClientRect().height > 0
    }));
    assert.equal(offlineMetrics.gateVisible, true, `Offline explanation is visible at ${width}px`);
    assert.ok(offlineMetrics.scrollWidth <= offlineMetrics.clientWidth, `Offline result state has no overflow at ${width}px`);
    if (process.env.MINUTA_CLIENT_RESULTS_SCREENSHOT_PREFIX) {
      await page.screenshot({ path: `${process.env.MINUTA_CLIENT_RESULTS_SCREENSHOT_PREFIX}-${width}.png`, fullPage: true });
    }
  }

  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => document.querySelector('#offlineBookingVisitResultForm #bookingVisitResultFields [name="client_result_before_session"]'));
  assert.equal(await page.locator('#offlineBookingVisitResultForm>button[type="submit"]').isEnabled(), true, 'Saving is restored after online access verification');

  const isolated = await page.evaluate(async ({ organizationId, bookingId }) => {
    const controller = window.__controller, db = window.__testDb, original = db.rpc;
    const form = document.querySelector('#offlineBookingVisitResultForm');
    const field = name => form.querySelector('[name="client_result_'+name+'"]');
    const text = () => field('before_session');
    const phoneA = '79991112233', phoneB = '79990000000';
    const bookingB = bookingId.slice(0,-2)+'72';
    const tick = () => new Promise(ok => setTimeout(ok,0));
    const open = (phone,id) => {
      controller.setClient({phone});
      form.dataset.bookingId = id;
      controller.mount({form,bookingId:id,phone});
    };
    let releaseRead, releaseSave, saves=0;
    db.rpc = async (name,payload) => {
      if(name==='get_minuta_client_result_v171'){
        if(payload.p_booking===bookingId) await new Promise(ok=>{releaseRead=ok;});
        return {data:{enabled:true,result:{booking_id:payload.p_booking,
          before_session:payload.p_booking===bookingId?'A':'B',private_storage_consent:true}}};
      }
      if(name==='save_minuta_client_result_v120'){
        saves++;
        await new Promise(ok=>{releaseSave=ok;});
        return {data:{id:payload.p_id,private_storage_consent:true}};
      }
      return original(name,payload);
    };
    open(phoneA,bookingId);
    const early=!!text();
    open(phoneB,bookingB);
    await tick();
    releaseRead();await tick();
    const after=text().value;
    text().value='draft B';field('private_consent').checked=true;
    const first=controller.save();
    const locked=text().matches(':disabled');
    const repeated=await controller.save();
    open(phoneA,bookingId);
    releaseRead();await tick();
    text().value='draft A';
    releaseSave();await first;
    const draft=text().value;
    const role={id:organizationId,current_role:'specialist'};
    controller.setOrganization(role);
    const cleared=!text();
    releaseRead();await tick();
    db.rpc=original;
    return {early,after,locked,saves,repeated:repeated.ok,draft,cleared};
  },{organizationId:ORGANIZATION_ID,bookingId:BOOKING_ID});
  assert.deepEqual(isolated,{early:false,after:'B',locked:true,saves:1,repeated:false,draft:'draft A',cleared:true});

  const retention = await page.evaluate(async ({bookingId,mediaId,resultId}) => {
    const form=document.querySelector('#offlineBookingVisitResultForm');
    const slot=purpose=>form.querySelector('[data-result-media-slot="'+purpose+'"]');
    const keep=purpose=>slot(purpose).querySelector('[data-client-result-keep]');
    const read=purpose=>slot(purpose).querySelector('small').textContent;
    const tick=()=>new Promise(ok=>setTimeout(ok,0));
    const db=window.__testDb, original=db.rpc, operations=[];
    const after=mediaId.slice(0,-2)+'44';
    let release, deny=false;
    db.rpc=async (name,payload)=>{
      if(name==='get_minuta_client_result_v171')return {data:{enabled:true,
        entry:{id:resultId,booking_id:bookingId,private_storage_consent:true},
        media:[mediaId,after].map((id,i)=>({result_id:resultId,id,object_path:'private/'+id,
          purpose:i?'after':'before',retention_managed:true,retention_active:i===1}))}};
      if(name==='set_minuta_client_result_media_keep_v171'){
        operations.push(payload.p_id);
        if(deny)return {error:{code:'42501'}};
        if(payload.p_id===after)await new Promise(ok=>{release=ok;});
        return {data:{id:payload.p_id,keep_from_cleanup:payload.p_keep}};
      }
      return original(name,payload);
    };
    window.__controller.mount({form,bookingId,phone:'79991112233',expandEditor:true});await tick();
    keep('after').click();keep('before').click();await tick();
    const pending=keep('after').checked && keep('after').disabled;
    const save=await window.__controller.save();
    release();await tick();
    const labels=[read('before'),read('after')];
    keep('before').click();await tick();
    const status=form.querySelector('[data-client-result-save-status]').textContent;
    deny=true;keep('after').click();await tick();
    const removed=!form.querySelector('[data-client-result-keep]') && !form.querySelector('textarea');
    db.rpc=original;
    return {pending,blocked:!save.ok,labels,status,commands:operations.length,removed};
  },{bookingId:BOOKING_ID,mediaId:MEDIA_ID,resultId:RESULT_ID});
  assert.deepEqual(retention,{pending:true,blocked:true,labels:['Сохранено без срока','Сохранено без срока'],
    status:'Отметка «Сохранить без срока» снята.',commands:4,removed:true});

  const lateKeep = await page.evaluate(async ({bookingId,mediaId,resultId}) => {
    const db=window.__testDb, original=db.rpc, controller=window.__controller;
    const form=document.querySelector('#offlineBookingVisitResultForm');
    const other=bookingId.slice(0,-2)+'71';
    const tick=()=>new Promise(ok=>setTimeout(ok,0));
    const mount=async id=>{controller.mount({form,bookingId:id,phone:'79991112233',expandEditor:true});await tick()};
    const input=()=>form.querySelector('textarea');
    const state=()=>[input()?.value || '',form.querySelector('button[type="submit"]').disabled];
    let release, writes=0;
    db.rpc=async (name,v)=>{
      if(name==='get_minuta_client_result_v171')return {data:{enabled:true,
        entry:{id:resultId,booking_id:v.p_booking,private_storage_consent:true,before_session:'read'},
        media:v.p_booking===bookingId?[{id:mediaId,result_id:resultId,purpose:'before',object_path:'private/test',retention_managed:true}]:[]}};
      if(name==='set_minuta_client_result_media_keep_v171'){
        writes++;await new Promise(ok=>{release=ok});return {error:{code:'42501'}};
      }
      return original(name,v);
    };
    const results=[];
    for(const back of [false,true]){
      await mount(bookingId);
      form.querySelector('[data-client-result-keep]').click();
      await mount(other);
      if(back)await mount(bookingId);
      input().value='draft';input().dispatchEvent(new Event('input',{bubbles:true}));
      release();await tick();results.push(state());
    }
    await mount(bookingId);results.push(state());
    db.rpc=original;
    return {results,writes};
  },{bookingId:BOOKING_ID,mediaId:MEDIA_ID,resultId:RESULT_ID});
  assert.deepEqual(lateKeep,{results:[['draft',false],['',true],['read',false]],writes:2});

  const revoke = await page.evaluate(async bookingId => {
    const db=window.__testDb, original=db.rpc, controller=window.__controller;
    const form=document.querySelector('#offlineBookingVisitResultForm');
    const button=form.querySelector('button[type="submit"]');
    const open=()=>controller.mount({form,bookingId,phone:'79991112233',expandEditor:true});
    const tick=()=>new Promise(ok=>setTimeout(ok,0));
    let count=0;
    db.rpc=async(name,payload)=>{
      if(name!=='save_minuta_client_result_v120')return original(name,payload);
      count++;
      return {error:{code:'42501',message:'client_result_access_denied'}};
    };
    open();await tick();
    form.querySelector('[name="client_result_private_consent"]').checked=true;
    await controller.save();
    await controller.save();
    const blocked=button.disabled && !form.querySelector('textarea, [data-client-result-preview]');
    open();
    const checking=button.disabled;
    await tick();
    db.rpc=original;
    return {count,blocked,checking,restored:!button.disabled};
  },BOOKING_ID);
  assert.deepEqual(revoke,{count:1,blocked:true,checking:true,restored:true});

  console.log('Client results: private profile/editor/media 390/760/1440 PASS (browser fixture)');
} finally {
  await browser.close();
}
