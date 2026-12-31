import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = dirname(fileURLToPath(import.meta.url));
const pages = ['index.html', 'provider.html', 'booking.html', 'my-bookings.html', 'waitlist.html', 'privacy.html'];
const serviceWorker = readFileSync(join(root, 'sw.js'), 'utf8');
const signatureStyles = readFileSync(join(root, 'provider-themes-signature.css'), 'utf8');
const cacheVersion = serviceWorker.match(/const CACHE = `\$\{CACHE_PREFIX\}v(\d+)`;/)?.[1];
assert.ok(cacheVersion, 'Не удалось определить текущую версию кэша');
const version = cacheVersion;
const referencedVersion = (source, asset) => source.match(new RegExp(`(?:src|href)=["']${asset.replaceAll('.', '\\.')}\\?v=(\\d+)`))?.[1];

// Nested CSS assets may keep their own immutable version; every local file must exist.
for (const file of readdirSync(root).filter(name => name.endsWith('.css'))) {
  const css = readFileSync(join(root, file), 'utf8');
  for (const match of css.matchAll(/url\(\s*['"]?([^'"\s)]+)/g)) {
    const url = match[1];
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) continue;
    const localPath = url.split(/[?#]/)[0];
    assert.ok(existsSync(join(root, localPath)), `${file}: отсутствует ${localPath}`);
  }
}

for (const page of pages) {
  const html = readFileSync(join(root, page), 'utf8');
  assert.match(html, /Content-Security-Policy/, `${page}: нет политики безопасности`);
  assert.doesNotMatch(html, /v=(?:38|39|40|41|42|43|44)(?!\d)/, `${page}: осталась старая версия ресурсов`);
  for (const match of html.matchAll(/(?:src|href)="([^"#?]+)(?:\?[^"#]*)?"/g)) {
    const reference = match[1];
    if (/^(?:https?:|mailto:|tel:)/.test(reference)) continue;
    assert.ok(existsSync(join(root, reference)), `${page}: отсутствует ${reference}`);
  }
  const resourceVersions = [...html.matchAll(/[?&]v=(\d+)/g)].map(match => match[1]);
  assert.ok(resourceVersions.length > 0, `${page}: нет версий локальных ресурсов`);
  assert.ok(resourceVersions.every(value => /^\d+$/.test(value)), `${page}: найдена некорректная версия ресурса`);
}

for (const page of ['index.html', 'provider.html', 'booking.html', 'my-bookings.html']) {
  const html = readFileSync(join(root, page), 'utf8');
  assert.match(html, /vendor\/supabase-2\.112\.4\.min\.js/, `${page}: SDK Supabase не закреплён локально`);
  assert.match(html, /integrity="sha384-/, `${page}: нет контроля целостности SDK`);
  assert.match(html, /reliability\.js\?v=\d+/, `${page}: не подключён версионированный слой надёжности`);
  assert.doesNotMatch(html, /https:\/\/\*\.supabase\.co/, `${page}: CSP разрешает любой проект Supabase`);
}

const waitlistPage = readFileSync(join(root, 'waitlist.html'), 'utf8');
assert.match(waitlistPage, /vendor\/supabase-2\.112\.4\.min\.js/, 'waitlist.html: SDK Supabase не закреплён локально');
assert.match(waitlistPage, /integrity="sha384-/, 'waitlist.html: нет контроля целостности SDK');

const sdk = readFileSync(join(root, 'vendor', 'supabase-2.112.4.min.js'));
assert.equal(createHash('sha384').update(sdk).digest('base64'), 'yiVMs0R/Jyz7OhoXa/DsEMUSBLjEhr/QJta2ONO+zB6I8/GmNg/7AUFrZmAJV7KV', 'Контрольная сумма локального SDK не совпадает');

const app = readFileSync(join(root, 'app.js'), 'utf8');
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
const config = readFileSync(join(root, 'config.js'), 'utf8');
const provider = readFileSync(join(root, 'provider.js'), 'utf8');
const providerConnectionGuidance = readFileSync(join(root, 'provider-connection-guidance.js'), 'utf8');
const providerColorMode = readFileSync(join(root, 'provider-color-mode.js'), 'utf8');
const settingsSmartSearch = readFileSync(join(root, 'settings-smart-search.js'), 'utf8');
const settingsNavScroll = readFileSync(join(root, 'settings-nav-scroll.js'), 'utf8');
const freeSlotsShare = readFileSync(join(root, 'free-slots-share.js'), 'utf8');
const voiceAssistant = readFileSync(join(root, 'voice-assistant.js'), 'utf8');
const organization = readFileSync(join(root, 'organization.js'), 'utf8');
const providerHtml = readFileSync(join(root, 'provider.html'), 'utf8');
const styles = readFileSync(join(root, 'styles.css'), 'utf8');
const providerManifest = JSON.parse(readFileSync(join(root, 'provider.webmanifest'), 'utf8'));
const serviceWorkerVersions = [...serviceWorker.matchAll(/[?&]v=(\d+)/g)].map(match => match[1]);
assert.ok(serviceWorkerVersions.length > 0, 'Service worker не содержит версий ресурсов');
assert.ok(serviceWorkerVersions.every(value => /^\d+$/.test(value)), 'Service worker содержит некорректную версию ресурса');
const siteUpdate = readFileSync(join(root, 'site-update.js'), 'utf8');
assert.match(siteUpdate, new RegExp(`sw\\.js\\?v=${version}`), 'Регистрация service worker использует другую версию');
assert.match(settingsSmartSearch, /CABINET_SEARCH_REGISTRY_VERSION[\s\S]*CABINET_SEARCH_REGISTRY[\s\S]*cabinetSectionsSearchInput[\s\S]*findSections/, 'В меню «Разделы» нет версионированного реестра умного поиска');
assert.doesNotMatch(settingsSmartSearch, /cabinetSectionsSearchInput[^`]*Найти раздел голосом/, 'Навигационный запрос не должен уходить во внешнее распознавание речи');
assert.match(provider, /\['clients', 'messages', 'notifications', 'settings', 'organization', 'more'\]\.includes\(view\)[\s\S]*loadProviderGuidance/, 'Контекстные подсказки и умный поиск не загружаются в нужных разделах');
assert.match(settingsNavScroll, /settings-section-picker/, 'На телефоне нет компактного выбора раздела настроек');
assert.match(settingsNavScroll, /button\?\.click\(\)/, 'Выбор раздела не открывает соответствующую настройку');
assert.match(indexHtml, /id="specialistFilter"[\s\S]*id="specialists"[\s\S]*role="group"/, 'На клиентской странице нет выбора специалиста');
assert.match(indexHtml, /id="locationFilter"[\s\S]*id="locationSelect"/, 'На клиентской странице нет выбора филиала');
assert.match(providerHtml, /id="freeSlotsService"[\s\S]*id="freeSlotsLocation"/, 'Публикация свободного времени не позволяет выбрать услугу и филиал');
assert.match(provider, /getFreeSlotsServerAvailability[\s\S]*get_public_minuta_available_slots_v101/, 'Свободное время не сверяется с серверной доступностью онлайн-записи');
assert.match(freeSlotsShare, /generalMode\(\) \? loadWindows : loadSlots[\s\S]*serviceId:serviceSelect\.value[\s\S]*locationId:locationSelect\.value/, 'Режимы публикации не разделяют общие окна и слоты услуги');
// Only display preferences may use storage; schedule/availability still must not.
assert.match(freeSlotsShare, /function preferenceKey\(\) \{ return `minuta:free-slots-format:/);
assert.match(freeSlotsShare, /function textPreferenceKey\(\) \{ return `minuta:free-slots-text-settings:/);
const availabilityWithoutDisplayPreferences = freeSlotsShare
  .replace(/window\.localStorage\.getItem\(key\)/g, '')
  .replace(/window\.localStorage\.setItem\(key,\s*(?:timeFormat\(\)|JSON\.stringify\(settings\))\)/g, '');
assert.doesNotMatch(availabilityWithoutDisplayPreferences, /scheduleRows|allBookings|localStorage/, 'Публикация снова рассчитывает свободное время по локальному кэшу');
assert.match(provider, /loadWindows:getFreeSlotsGeneralAvailability/, 'Общие окна не получают свежий график');
assert.match(freeSlotsShare, /сервер не подтвердил доступные слоты/, 'При ошибке сервера публикация не закрывается безопасно');
assert.match(app, /requestedLocationId[\s\S]*state\.locationId = requestedLocationId/, 'Ссылка публикации не открывает выбранный филиал');
assert.match(app, /isFreeSlotsLink[\s\S]*state\.serviceId = requestedServiceId/, 'Ссылка публикации не открывает выбранную услугу');
assert.match(app, /get_public_minuta_catalog_v2/, 'Клиент не загружает филиалы из каталога v68');
assert.match(app, /state\.teamMode[\s\S]*book_minuta_appointment[\s\S]*book_appointment/, 'Командная запись не отделена от legacy RPC');
assert.match(app, /missingTeamBookingRpc[\s\S]*Запись в филиал пока не активирована/, 'Отсутствующий v68 RPC не обрабатывается безопасно');
assert.match(app, /function performerOptions\(\)/, 'Специалисты не собираются из активных услуг');
assert.match(app, /function visibleServices\(\)/, 'Услуги нельзя отфильтровать по специалисту');
assert.match(app, /data-performer=/, 'Выбор специалиста не отрисовывается');
assert.match(app, /const performer = event\.target\.closest\('\[data-performer\]'\)/, 'Нажатие на специалиста не обрабатывается');
assert.match(app, /function renderRepeatBookingNotice\(\)/, 'Баннер повторной записи не синхронизируется с текущей услугой');
assert.match(app, /holder\.innerHTML = services\.map[\s\S]*renderRepeatBookingNotice\(\)/, 'Смена услуги не обновляет баннер повторной записи');
const specialistFunctionsSource = app.match(/function locationEligibleServices\(\) \{[\s\S]*?\r?\n\}\r?\nfunction performerOptions\(\) \{[\s\S]*?\r?\n\}\r?\nfunction visibleServices\(\) \{[\s\S]*?\r?\n\}/)?.[0];
assert.ok(specialistFunctionsSource, 'Не удалось извлечь фильтр специалистов для проверки');
const specialistState = {
  performerId: 'performer-b',
  resourceScheduling: false,
  teamMode: false,
  locationId: '',
  services: [
    { id: 'a1', performer_id: 'performer-a', performer_profiles: { display_name: 'Анна' } },
    { id: 'a2', performer_id: 'performer-a', performer_profiles: { display_name: 'Анна' } },
    { id: 'b1', performer_id: 'performer-b', performer_profiles: { display_name: 'Борис' } }
  ]
};
const specialistFunctions = Function('state', `${specialistFunctionsSource}; return { performerOptions, visibleServices };`)(specialistState);
assert.deepEqual(specialistFunctions.performerOptions().map(item => item.id), ['performer-a', 'performer-b'], 'Один специалист дублируется для каждой своей услуги');
assert.deepEqual(specialistFunctions.visibleServices().map(item => item.id), ['b1'], 'Фильтр показывает услуги другого специалиста');
assert.doesNotMatch(indexHtml, /clientAccessDownload|Сохранить код в файл/, 'Личный код больше не предлагается после записи');
assert.doesNotMatch(app, /downloadClientAccessFile/, 'Клиенту больше не выдаётся файл с личным кодом');
assert.match(app, /bootstrap_client_access/, 'Сессия «Мои записи» должна открываться по личной ссылке на запись');
assert.match(provider, /postgres_changes/, 'Кабинет не подписан на изменения записей');
assert.match(provider, /SERVICE_SYNC_INTERVAL_MS = 300000/, 'Резервная сверка должна дополнять Realtime без полной загрузки архива каждые 30 секунд');
assert.match(provider, /PROVIDER_CACHE_MAX_AGE = 7 \* 24 \* 60 \* 60 \* 1000/, 'Офлайн-копия записей хранится недостаточно долго');
assert.doesNotMatch(provider, /removeMatching\?\.\('provider:', ':bookings'\)/, 'Офлайн-копия записей периодически удаляется');
assert.match(provider, /async function loadBookings\([^]*?if \(!navigator\.onLine\) \{\s*const cached = await readProviderCache\('bookings', userId\);[^]*?applyCachedBookings\(cached,[^]*?return \{ ok:false, cached:true,[^]*?await queryAllProviderBookings\(/, 'Офлайн-журнал должен показать локальные записи до сетевого запроса');
assert.match(provider, /bookingReady = primaryResults\.every[\s\S]*setBookingCreationReady\(bookingReady && providerSessionTrust === 'verified'\)[\s\S]*const secondaryResults/, 'Создание записи зависит от необязательных разделов кабинета или неподтверждённой сессии');
assert.match(provider, /Связь прервалась: создание не подтверждено\. Данные остались в форме\./, 'Клиент не предупреждён о неподтверждённом создании и сохранённом черновике');
assert.match(providerHtml, /id="syncState"[\s\S]*id="manualSyncButton"/, 'В кабинете нет понятного ручного обновления');
assert.match(providerHtml, /class="requires-top-level provider-booting"/, 'Кабинет не защищён нейтральным состоянием до проверки входа');
assert.match(providerHtml, /id="providerBoot"[\s\S]*Открываем кабинет/, 'При обновлении нет нейтрального экрана загрузки');
assert.match(providerHtml, /class="auth-card" id="authCard" hidden/, 'Форма входа мелькает до проверки сохранённой сессии');
assert.match(provider, /function finishProviderBoot\(\)[\s\S]*classList\.remove\('provider-booting'\)/, 'Экран загрузки не завершается после проверки сессии');
assert.match(provider, /providerNavigation\?\.type === 'reload'[\s\S]*classList\.add\('provider-refresh-transition'\)/, 'Плавный переход не ограничен обновлением страницы');
assert.match(provider, /classList\.add\('provider-ready'\)[\s\S]*classList\.add\('is-leaving'\)[\s\S]*320/, 'После проверки входа нет плавного перехода к кабинету');
assert.match(styles, /html\.provider-refresh-transition \.provider-boot-screen[\s\S]*\.provider-boot-screen\.is-leaving[\s\S]*opacity:0[\s\S]*html\.provider-refresh-transition \.provider-main[\s\S]*html\.provider-booting \.provider-main[\s\S]*translateY\(7px\)/, 'Плавный переход после обновления не оформлен');
assert.match(provider, /db\.auth\.getSession\(\)\.then\(\(\{ data, error \}\)[\s\S]*showProviderStartupFailure/, 'Ошибка проверки сессии оставляет бесконечную загрузку');
assert.match(providerHtml, /class="settings-check visitor-notification-toggle"[\s\S]*id="visitorNotificationSaveStatus"/, 'Настройка уведомлений использует старый компьютерный интерфейс');
assert.doesNotMatch(providerHtml, /Сохранить уведомления<\/button>/, 'Настройка уведомлений всё ещё требует отдельного сохранения');
assert.match(provider, /visitorNotificationsEnabled'\)\.addEventListener\('change', saveVisitorNotificationSettings\)/, 'Переключатель уведомлений не сохраняется сразу');
assert.match(provider, /visitorNotificationSaving[\s\S]*applyWriteAvailability\(\)/, 'Сохранение уведомлений не защищено от повторного нажатия');
assert.match(provider, /saveVisitorNotificationSettings[\s\S]*sessionIsCurrent\(userId, generation\)/, 'Старый ответ сохранения уведомлений не отбрасывается после смены сессии');
assert.match(providerHtml, /id="visitorNotificationTestButton"[^>]*>Проверить уведомление и звук</, 'На компьютере нельзя проверить системное уведомление и звук');
assert.match(provider, /Notification\.permission === 'granted'\) void showVisitorSystemNotification\(visit\)/, 'Системное уведомление подавляется, пока кабинет открыт на компьютере');
assert.match(provider, /Promise\.race\(\[[\s\S]*navigator\.serviceWorker\.ready[\s\S]*service_worker_timeout/, 'Ожидание service worker может навсегда заблокировать системное уведомление');
assert.match(provider, /visitorVisitsInitialized[\s\S]*nextVisitorVisits[\s\S]*forEach\(announceVisitorVisit\)/, 'Резервная синхронизация не сообщает о новых посетителях при сбое Realtime');
assert.match(provider, /visitorNotificationTestButton'\)\.addEventListener\('click', testVisitorSystemNotification\)/, 'Кнопка проверки уведомления не подключена');
assert.match(providerHtml, /id="connectionLogDialog"[\s\S]*id="connectionLogList"/, 'Журнал проблем со связью недоступен пользователю');
assert.match(providerHtml, /id="openVoiceAssistant"[\s\S]*id="voiceAssistantDialog"[\s\S]*id="voiceListenButton"/, 'В кабинете нет голосового помощника');
assert.match(providerHtml, /id="voiceAssistantSpeechSettings"[\s\S]*id="voiceAssistantVoice"[\s\S]*id="voiceAssistantRate"[\s\S]*id="voiceAssistantVoicePreview"/, 'В помощнике нет настроек голоса и скорости озвучки');
assert.match(voiceAssistant, /minuta-assistant-speech-settings-v1[\s\S]*utterance\.rate = speechRate[\s\S]*audio\.playbackRate = speechRate/, 'Выбор голоса и скорости не сохраняется или не применяется к системной и облачной озвучке');
assert.match(providerHtml, /data-voice-back[\s\S]*Вернуться к основному меню помощника/, 'В ответе помощника нет доступной кнопки возврата в основное меню');
assert.match(provider, /loadProviderFeatureScript\('voice-assistant\.js'\)/, 'Кабинет не загружает голосового помощника по запросу');
assert.doesNotMatch(providerHtml, /<script[^>]+voice-assistant\.js/, 'Голосовой помощник снова блокирует первый экран');
assert.match(provider, /window\.MinutaProviderAssistant = Object\.freeze/, 'Голосовой помощник не отделён безопасным интерфейсом от состояния кабинета');
assert.match(provider, /async findGeneralAvailability\(plan = \{\}\)/, 'Голосовой помощник не умеет безопасно получать общие свободные окна');
assert.match(config, /assistantRemoteUnderstanding:\s*false/, 'Платный внешний ИИ не выключен в публичной конфигурации');
assert.match(provider, /remoteUnderstandingEnabled:Boolean\(window\.MINUTA_CONFIG\.assistantRemoteUnderstanding\)/, 'Помощник не публикует явный статус внешнего ИИ');
assert.match(voiceAssistant, /bridge\.remoteUnderstandingEnabled === true/, 'Локальный помощник может обратиться к внешнему ИИ без явного включения');
assert.match(providerHtml, /не отправляются во внешний ИИ/, 'Пользователю не объяснён локальный режим помощника');
assert.match(provider, /minuta-assistant-lexicon-v1-\$\{currentUser\.id\}-\$\{organizationId\}/, 'Персональный словарь помощника не изолирован по аккаунту и кабинету');
assert.match(provider, /rememberAssistantCorrections:rememberProviderAssistantCorrections/, 'Исправления пользователя не подключены к локальному словарю');
assert.match(voiceAssistant, /function learnedCorrectionRules/, 'Помощник не умеет безопасно учиться на явных исправлениях');
assert.match(voiceAssistant, /function updateConversationContext/, 'Помощник не запоминает контекст текущего диалога');
assert.match(voiceAssistant, /kind:'compound_plan'/, 'Помощник не разделяет составные команды на безопасные шаги');
assert.match(voiceAssistant, /function reviseDraftModel/, 'Черновики нельзя уточнять короткими командами');
assert.match(provider, /function providerAssistantScreenContext/, 'Помощник не получает безопасный контекст текущего экрана');
assert.match(voiceAssistant, /function screenAwareCommand/, 'Команда не учитывает открытую карточку записи');
assert.match(voiceAssistant, /data-voice-plan-start/, 'Составной план нельзя пройти последовательно');
assert.match(provider, /undoLastAssistantStep\(\)/, 'Нет безопасного возврата после перехода помощника');
assert.match(voiceAssistant, /data-voice-undo/, 'Возврат предыдущего экрана не подключён к интерфейсу помощника');
assert.match(voiceAssistant, /помощник не будет угадывать/, 'Неоднозначная запись выбирается без уточнения');
assert.match(voiceAssistant, /function parseTimePreference/, 'Помощник не понимает сложные ограничения времени');
assert.match(voiceAssistant, /function applySlotPreferences/, 'Свободные окна не ранжируются по условиям и привычкам');
assert.match(voiceAssistant, /function proactiveBriefingModel/, 'Помощник не формирует проактивную подсказку при открытии');
assert.match(voiceAssistant, /function understoodAs/, 'Помощник не показывает пользователю распознанный смысл команды');
assert.match(provider, /minuta-assistant-preferences-v1-\$\{currentUser\.id\}-\$\{organizationId\}/, 'Рабочие привычки помощника не изолированы по аккаунту и кабинету');
assert.match(provider, /clearAssistantPreferences:clearProviderAssistantPreferences/, 'Пользователь не может удалить рабочие привычки помощника');
assert.match(providerHtml, /id="voiceAssistantProactive"[\s\S]*id="voiceAssistantMemoryText"[\s\S]*id="voiceAssistantClearMemory"/, 'В интерфейсе нет проактивной сводки или центра памяти помощника');
assert.match(providerHtml, /Полный текст команды не сохраняется/i, 'Пользователю не объяснены границы локального обучения');
assert.match(provider, /db\.functions\.invoke\('assistant-understand'/, 'Защищённый серверный ИИ-разбор не подключён');
assert.match(provider, /new TextEncoder\(\)\.encode\(JSON\.stringify\(body\)\)\.byteLength > 24 \* 1024/, 'ИИ-запрос из кабинета не ограничен по размеру');
assert.match(provider, /openSection\(section = ''\)/, 'Помощник не может безопасно открыть нужный раздел кабинета');
assert.match(provider, /new Set\(\['bookings', 'clients', 'messages', 'notifications'.*'settings'\]\)/, 'Навигация помощника не ограничена белым списком разделов');
assert.match(voiceAssistant, /function workspaceNavigationModel[\s\S]*section:'waitlist'[\s\S]*section:'portfolio'[\s\S]*section:'organization'[\s\S]*section:'analytics'/, 'Прямые команды навигации покрывают не все разделы кабинета');
assert.match(voiceAssistant, /data-voice-open-client/, 'Поиск клиента не позволяет открыть найденную карточку');
assert.match(provider, /openClient\(request = \{\}\)[\s\S]*providerAssistantClientLookup[\s\S]*renderClientDetail/, 'Безопасный переход в карточку клиента не подключён');
assert.match(voiceAssistant, /kind:'message_draft'/, 'Помощник не готовит сообщения клиентам');
assert.match(voiceAssistant, /kind:'operational_briefing'/, 'Помощник не формирует операционную сводку');
assert.match(voiceAssistant, /data-voice-copy/, 'Черновики помощника нельзя скопировать');
assert.match(voiceAssistant, /kind:'operation_preview'/, 'Помощник не показывает предпросмотр переноса или отмены');
assert.match(voiceAssistant, /kind:'small_talk'/, 'Помощник не поддерживает естественный короткий разговор');
assert.match(voiceAssistant, /Как дела\?/, 'Помощник не отвечает на обычный разговорный вопрос');
assert.match(voiceAssistant, /data-voice-feedback="fix"/, 'Пользователь не может исправить неверно понятую команду');
assert.match(voiceAssistant, /backButton\.addEventListener\('click', returnToMainMenu\)/, 'Кнопка назад не возвращает помощника к быстрым темам');
assert.match(voiceAssistant, /актуальные данные кабинета/, 'Помощник не показывает свежесть источника');
assert.match(voiceAssistant, /защищённый ИИ-разбор/, 'Помощник не маркирует ответы усиленного ИИ-разбора');
assert.match(voiceAssistant, /function buildAssistantContext/, 'Помощник не формирует ограниченный динамический контекст');
assert.match(voiceAssistant, /assistantAnalysisModel[\s\S]*interpretCommand\(canonicalCommand/, 'ИИ-ответ не проверяется локальным движком');
assert.match(provider, /prepareBookingOperation\(plan = \{\}\)/, 'Безопасный переход от предпросмотра к штатной форме записи не подключён');
assert.match(provider, /openBookingEditor\(item\.id, \{ date, time \}\)/, 'Форма переноса не получает проверенные дату и время');
assert.match(provider, /currentRole:readable \? String\(organization\?\.current_role/, 'Помощник не получает роль сотрудника для проверки доступа');
assert.match(provider, /offlineDraftAllowed[\s\S]*if \(!synchronized && !offlineDraftAllowed\) return \{ ok:false, reason:'not_synchronized' \}/, 'Черновик голосового помощника не отделяет синхронизированный и безопасный офлайн-режимы');
assert.match(provider, /const offlineReadable = Boolean\(offline && snapshotCurrent\)[\s\S]*offlineReadable,/, 'Голосовой помощник не проверяет срок локальной копии');
assert.match(provider, /clientName:offline \? 'Клиент'/, 'Офлайн-снимок голосового помощника раскрывает имя клиента');
assert.match(provider, /function loadNewBookingSlots\(\)[\s\S]*if \(bookingDeferredMode\(\)\)[\s\S]*offlineCandidateSlots[\s\S]*renderNewBookingTimePicker\(\{ offline:true \}\)[\s\S]*После подключения система обязательно проверит/, 'Отложенная запись не показывает предварительные окна или не объясняет серверную проверку');
assert.doesNotMatch(voiceAssistant, /\bdb\.from\(|\.rpc\(|\bfetch\(/, 'Голосовой помощник обращается к базе или сети напрямую');
assert.doesNotMatch(voiceAssistant, /sessionStorage|indexedDB|localStorage\?*\.setItem\([^,]+,\s*(?:lastCommand|command|input\.value)/, 'Голосовая команда сохраняется в браузере');
assert.match(voiceAssistant, /bridge\.prepareBookingDraft/, 'Голосовой помощник не использует ограниченный интерфейс черновика');
assert.match(voiceAssistant, /minuta:provider-session-reset/, 'Голосовой помощник не очищается при выходе или смене аккаунта');
assert.match(voiceAssistant, /recognition\?\.abort\(\)/, 'Распознавание речи не прерывается безопасно при закрытии');
assert.match(voiceAssistant, /!snapshot\.synchronized/, 'Голосовой помощник может показать устаревшие данные');
assert.match(voiceAssistant, /applyOfflineContext[\s\S]*сохранённая копия/, 'Голосовой помощник не маркирует офлайн-ответы');
assert.match(voiceAssistant, /data-voice-speak/, 'Ответ голосового помощника нельзя озвучить');
assert.match(voiceAssistant, /Остановить голос[\s\S]*speechSynthesis\?\.cancel/, 'Озвучивание ответа нельзя остановить');
assert.match(voiceAssistant, /Array\.from\(event\.results \|\| \[\]\)/, 'Мобильный формат результата распознавания не поддерживается');
assert.match(voiceAssistant, /recognitionRestartTimer[\s\S]*recordingRequested[\s\S]*restartAllowed[\s\S]*setTimeout\([\s\S]*startRecognitionSession\(\{ continuation:true \}\)/, 'Мобильная запись не удерживается активной при коротком onend движка');
assert.match(voiceAssistant, /currentRecognition\.onstart[\s\S]*playMicrophoneCue\(true, !touchDevice\)/, 'Сигнал готовности срабатывает раньше фактического включения микрофона');
assert.doesNotMatch(voiceAssistant, /pointerup[\s\S]{0,300}finishRecognition/, 'Отпускание кнопки преждевременно останавливает мобильный микрофон');
assert.doesNotMatch(voiceAssistant, /ignoreSyntheticClickUntil|Date\.now\(\) \+ 900/, 'Подавление мобильного click снова зависит от длительности удержания');
assert.match(voiceAssistant, /suppressCompatibilityClick[\s\S]*compatibilityClickResetTimer[\s\S]*setTimeout\(\(\) => \{ suppressCompatibilityClick = false; \}, 1200\)/, 'Длинное касание не защищено от отложенного compatibility click');
assert.match(voiceAssistant, /currentRecognition\.continuous = touchDevice/, 'Мобильный микрофон снова завершает запись после первой паузы');
assert.match(voiceAssistant, /stopSpeech\(\);[\s\S]*if \(!directRecognitionAvailable\)/, 'Озвучивание помощника конкурирует с мобильным микрофоном');
assert.match(voiceAssistant, /playMicrophoneCue\(true, !touchDevice\)/, 'Собственный звуковой сигнал может попадать в мобильный микрофон');
assert.match(voiceAssistant, /function resetPointerGesture\(\{ preserveCompatibilityClick = false \} = \{\}\)[\s\S]*activeTouchPointerId = null[\s\S]*function abortRecognition/, 'Состояние старого указателя не очищается после отмены распознавания');
assert.match(voiceAssistant, /abortRecognition\(\{ preserveCompatibilityClick:true \}\)/, 'Ошибка запуска может пропустить compatibility click и повторно включить микрофон');
assert.match(voiceAssistant, /touchDevice && recordingRequested[\s\S]*остаётся включённым[\s\S]*restartAllowed[\s\S]*!resultHandled && input\.value\.trim\(\)/, 'Непрерывная запись выполняет команду до явной остановки');
assert.match(providerHtml, /Кнопку удерживать не нужно; повторное касание завершит запись/, 'Инструкция голосового помощника всё ещё предлагает проблемное удержание');
assert.match(voiceAssistant, /touchDevice[\s\S]*Открыть диктовку[\s\S]*значок микрофона на клавиатуре/, 'На мобильном устройстве нет безопасного fallback для диктовки');
assert.match(providerHtml, /id="voiceAssistantInput"[^>]*inputmode="text"[^>]*enterkeyhint="done"/, 'Поле голосовой команды не подготовлено для мобильной диктовки');
assert.match(voiceAssistant, /Object\.is\(currentSnapshot\?\.sessionGeneration, lastSessionGeneration\)/, 'Старый голосовой черновик можно открыть в новой сессии');
assert.doesNotMatch(voiceAssistant, /createNewBooking|provider_delete_booking|delete_minuta/, 'Голосовой помощник получил прямой доступ к критическим операциям');
assert.match(provider, /sessionStorage\.setItem\(bookingDraftKey\(\), JSON\.stringify\(draft\)\)/, 'Черновик новой записи не переживает перезагрузку вкладки');
assert.doesNotMatch(provider, /localStorage\.setItem\(bookingDraftKey/, 'Персональные данные черновика сохраняются надолго');
assert.match(provider, /clearNewBookingDraft\(userId\)[\s\S]*closeBookingSheet\(\)/, 'Созданная запись оставляет персональный черновик на устройстве');
assert.match(provider, /recordConnectionEvent\(kind, text\)[\s\S]*slice\(0, 30\)/, 'Журнал связи не ограничивает количество технических событий');
assert.match(provider, /finishConnectionGuidanceRecovery\(bookingCreationReady, complete\)/, 'После восстановления интернета нет проверки серверного результата');
assert.match(providerConnectionGuidance, /Связь восстановлена/, 'После восстановления интернета нет понятного подтверждения');
assert.match(providerHtml, /id="recoverySentAddress"[\s\S]*id="retryPasswordRecovery"/, 'Восстановление пароля не объясняет доставку письма и повторную отправку');
assert.match(providerHtml, /Сотрудник примет приглашение после входа с этой почтой[\s\S]*id="copyMemberInviteLink"/, 'Приглашение сотрудника не объясняет вход и передачу ссылки');
assert.match(organization, /providerInviteLink[\s\S]*navigator\.clipboard\.writeText/, 'Ссылку для сотрудника нельзя скопировать');
assert.match(providerHtml, /team-calendar\.js\?v=\d+/, 'Кабинет не подключает версионированный контроллер командного календаря');
for (const asset of ['resource-management.js','shift-management.js','payroll-management.js','benefit-management.js','retention-management.js']) {
  assert.match(provider, new RegExp(`script:'${asset.replace('.', '\\.')}'`), `Кабинет не подключает ${asset} по запросу`);
  assert.doesNotMatch(providerHtml, new RegExp(`<script[^>]+${asset.replace('.', '\\.')}`), `${asset} снова блокирует первый экран`);
}
assert.match(providerHtml, /booking-policy-management\.js\?v=\d+/, 'Кабинет не подключает версионированные правила филиалов');
for (const id of ['payrollPanel','payrollWorkspace','payrollStartDate','payrollEndDate','payrollPlansList','payrollPeriodsList','payrollItemsList','payrollPlanForm','payrollPeriodForm','payrollAdjustmentForm','payrollAuditList']) {
  assert.match(providerHtml, new RegExp(`id="${id}"`), `Кабинет не содержит обязательный элемент зарплат ${id}`);
}
for (const id of ['benefitsPanel','benefitsWorkspace','benefitsEnabled','benefitProductsList','benefitInstrumentsList','benefitRedemptionsList','benefitProductForm','benefitIssueForm','benefitApplyForm']) {
  assert.match(providerHtml, new RegExp(`id="${id}"`), `Кабинет не содержит обязательный элемент абонементов ${id}`);
}
assert.match(provider, /benefitController\?\.setOrganization\(organization\)/, 'Абонементы не переключаются вместе с организацией');
assert.match(provider, /retentionController\?\.setOrganization\(organization\)/, 'Возврат клиентов не переключается вместе с организацией');
for (const id of ['retentionPanel','retentionWorkspace','retentionEnabled','retentionInactivityDays','retentionCooldownDays','retentionMessageTemplate','retentionClientsList','retentionDeliveriesList']) {
  assert.match(providerHtml, new RegExp(`id="${id}"`), `Кабинет не содержит обязательный элемент возврата клиентов ${id}`);
}
assert.match(provider, /bookingPolicyController\.setOrganization\(organization\)/, 'Правила филиалов не переключаются вместе с организацией');
for (const id of ['organizationBookingPolicyPanel','organizationBookingPoliciesEnabled','organizationBookingPolicyRules','organizationBookingPolicyForm','organizationBookingPolicyLocation','organizationBookingPolicyService','organizationDepositMode','organizationRefundPolicy']) {
  assert.match(providerHtml, new RegExp(`id="${id}"`), `Кабинет не содержит обязательный элемент правил ${id}`);
}
assert.match(provider, /teamCalendarController\?\.isTeamMode[\s\S]*teamCalendarController\.render\(holder\)/, 'Журнал не передаёт существующий контейнер командному календарю');
assert.match(provider, /teamCalendarController\.load\(\)/, 'Полная синхронизация вызывает отсутствующий метод командного календаря');
assert.doesNotMatch(provider, /teamCalendarController\.refresh\(\)/, 'Полная синхронизация не должна вызывать отсутствующий метод refresh');
assert.match(provider, /saveProviderCache\('bookings'/, 'Записи не сохраняются для офлайн-просмотра');
assert.match(provider, /setInterval\(\(\) =>/, 'Нет резервной периодической синхронизации');
assert.match(provider, /sessionIsCurrent/, 'Нет защиты от ответов старой пользовательской сессии');
assert.match(provider, /function bookingClientNote\(item\)/, 'Расписание не получает заметку клиента');
assert.match(provider, /class="provider-booking-open"[\s\S]*data-open-booking/, 'Компактная запись не открывает подробности по нажатию');
assert.match(provider, /bookingNotePresenceMarkup\(note, 'provider-booking-note-presence'\)/, 'Список записей не показывает компактную отметку о заметке');
assert.doesNotMatch(provider, /class="provider-booking-note-full"/, 'Полный текст заметки снова перегружает список записей');
assert.doesNotMatch(provider.match(/function renderBookingList\(items\)[\s\S]*?\n\}/)?.[0] || '', /class="booking-actions"/, 'В компактном списке постоянно показаны вторичные действия');
assert.match(provider, /class="timeline-booking-client"[\s\S]*item\.client_phone/, 'Телефон клиента не показывается в ленте расписания');
assert.match(provider, /const timeRangeMarkup = `\$\{startTime\}<span class="timeline-range-separator">–<\/span>\$\{endTime\}`/, 'Карточка записи не рассчитывает интервал начала и окончания');
assert.match(provider, /class="timeline-booking-time"><b>\$\{startTime\}<\/b><small><span class="timeline-range-separator">–<\/span>\$\{endTime\}<\/small>/, 'На большом экране не показывается полный интервал записи');
assert.match(provider, /class="timeline-mobile-time">\$\{timeRangeMarkup\}/, 'На телефоне не показывается полный интервал записи');
assert.match(provider, /const minuteOnly = duration <= 1;/, 'Одноминутная запись не определяется отдельно');
assert.match(provider, /minuteOnly && !mobileTimeline\s*\? `<span class="timeline-booking-copy timeline-booking-minute-copy"><strong><span class="timeline-booking-minute-time">\$\{timeRangeMarkup\}<\/span>[\s\S]*?\$\{serviceTitleMarkup\}<\/strong><\/span>`/, 'Одноминутная запись не показывает время, название и длительность услуги одной строкой');
assert.match(provider, /class="booking-time-column"><strong>\$\{time\}<small>до \$\{endTime\}/, 'В режиме списка не показывается время окончания записи');
const providerTimeFromMinutesSource = provider.match(/function timeFromMinutes\(value\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(providerTimeFromMinutesSource, 'Не удалось извлечь расчёт времени окончания записи');
const providerTimeFromMinutes = Function(`${providerTimeFromMinutesSource}; return timeFromMinutes;`)();
assert.equal(providerTimeFromMinutes((13 * 60) + 60), '14:00', 'Часовая запись с 13:00 должна заканчиваться в 14:00');
assert.equal(providerTimeFromMinutes((14 * 60) + 50 + 90), '16:20', 'Запись на 90 минут с 14:50 должна заканчиваться в 16:20');
assert.match(provider, /timeline-booking-client-row[\s\S]*есть заметка/, 'Заметка клиента не обозначается в мобильной ленте расписания');
assert.match(provider, /\$\{visual\}<small aria-hidden="true">\$\{uiIcon\('image'\)\}<\/small>/, 'Кнопка фотографии в карточке записи снова смещает содержимое аватара');
const providerManifestVersion = referencedVersion(providerHtml, 'provider.webmanifest');
assert.ok(providerManifestVersion, 'Кабинет не подключает собственный устанавливаемый манифест');
assert.ok(serviceWorker.includes(`'./provider.webmanifest?v=${providerManifestVersion}'`),
  'Версия манифеста кабинета не согласована с service worker');
assert.match(provider, /data-create-empty-booking/, 'В пустом расписании нет кнопки создания записи');
assert.match(provider, /if \(createEmptyBooking && requireBookingWrites\(\)\) openNewBookingSheet\('', \{ date:selectedDate, historical:selectedDate < businessTodayIso\(\) \}\)/, 'Кнопка пустого расписания не открывает форму для выбранной даты');
assert.match(providerHtml, /id="installAppButton"[\s\S]*Установить приложение/, 'В настройках нет кнопки установки приложения');
assert.match(providerHtml, /id="iosInstallGuide"[\s\S]*На экран Домой/, 'Нет инструкции установки кабинета на iPhone');
assert.match(providerHtml, /id="androidInstallGuide"[\s\S]*Открыть в Chrome/, 'Нет инструкции установки кабинета на Android');
assert.match(providerHtml, /id="browserInstallGuide"[\s\S]*HTTPS/, 'Нет объяснения требования защищённого адреса');
assert.equal(providerManifest.start_url, './provider.html', 'Установленное приложение открывает не кабинет');
assert.equal(providerManifest.display, 'standalone', 'Кабинет не запускается как отдельное приложение');
for (const icon of ['provider-icon-192.png', 'provider-icon-512.png', 'provider-icon-maskable-512.png']) {
  const manifestIcon = providerManifest.icons.find(item => new RegExp(`^${icon.replaceAll('.', '\\.')}\\?v=\\d+$`).test(item.src));
  assert.ok(manifestIcon, `В манифесте нет версионированной иконки ${icon}`);
  assert.ok(serviceWorker.includes(`'./${manifestIcon.src}'`), `${icon}: версия манифеста не согласована с service worker`);
  if (icon === 'provider-icon-192.png') {
    assert.equal(referencedVersion(providerHtml, icon), manifestIcon.src.split('?v=')[1],
      'Версия иконки кабинета в HTML не согласована с манифестом');
  }
  assert.ok(existsSync(join(root, icon)), `Отсутствует иконка приложения ${icon}`);
}
assert.match(provider, /beforeinstallprompt/, 'Браузерное предложение установки не сохраняется');
assert.match(provider, /await prompt\.prompt\(\)/, 'Кнопка не запускает системную установку приложения');
assert.match(provider, /appinstalled/, 'Интерфейс не узнаёт об успешной установке');
assert.match(provider, /function providerAppIsAndroid\(\)/, 'Нет отдельного сценария установки для Android');
assert.match(provider, /function providerAppHasSecureOrigin\(\)/, 'Не проверяется защищённый адрес перед установкой');
assert.match(provider, /openProviderInstallHelp\('iosInstallGuide'/, 'Кнопка не открывает инструкцию для iPhone');
assert.match(provider, /openProviderInstallHelp\('androidInstallGuide'/, 'Кнопка не открывает инструкцию для Android');
const installDetectionSource = ['providerAppIsIos', 'providerAppIsAndroid', 'providerAppIsInAppBrowser']
  .map(name => provider.match(new RegExp(`function ${name}\\(\\) \\{[\\s\\S]*?\\n\\}`))?.[0])
  .join('\n');
assert.ok(!installDetectionSource.includes('undefined'), 'Не удалось извлечь определение мобильной платформы');
const detectInstallPlatform = navigator => Function('navigator', `${installDetectionSource}; return { ios:providerAppIsIos(), android:providerAppIsAndroid(), inApp:providerAppIsInAppBrowser() };`)(navigator);
assert.deepEqual(detectInstallPlatform({ userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36', platform:'Linux armv8l', maxTouchPoints:5 }), { ios:false, android:true, inApp:false }, 'Chrome на Android определяется неверно');
assert.deepEqual(detectInstallPlatform({ userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1', platform:'iPhone', maxTouchPoints:5 }), { ios:true, android:false, inApp:false }, 'Safari на iPhone определяется неверно');
assert.equal(detectInstallPlatform({ userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Instagram 325.0.0.0', platform:'Linux armv8l', maxTouchPoints:5 }).inApp, true, 'Встроенный браузер Android не распознаётся');
assert.match(provider, /JOURNAL_MODE_KEY = 'massage-journal-mode-v6'/, 'Удалённый режим карточки не сбрасывается у прежних пользователей');
assert.match(provider, /let journalMode = restoreJournalMode\(\)[\s\S]*function restoreJournalMode\([\s\S]*return 'timeline'/, 'Лента не является режимом журнала по умолчанию');
assert.doesNotMatch(providerHtml, /data-journal-mode="split"/, 'В интерфейсе осталась кнопка дублирующего режима «Карточка»');
assert.doesNotMatch(provider, /renderSplitBookingView|splitBookingId/, 'В кабинете осталась логика разделённого журнала');
assert.doesNotMatch(provider, /if \(currentFilter !== 'day'\) journalMode = 'list'/, 'Сохранённый фильтр безвозвратно переключает дневной журнал в список');
assert.doesNotMatch(provider.match(/function setFilter\(filter\)[\s\S]*?\n\}/)?.[0] || '', /journalMode = 'list'/, 'Возврат к фильтру «День» оставляет журнал в режиме списка');
assert.match(provider, /if \(currentFilter === 'day' && journalMode === 'timeline'\) renderTimeline\(items\)/, 'Мобильная версия не может отрисовать временную ленту');
assert.match(provider, /const fullBounds = timelineBounds\(items\)/, 'Границы временной ленты не подстраиваются под рабочий день и записи');
assert.doesNotMatch(provider, /timelineFullDay|data-expand-timeline/, 'В ленте вернулся отдельный переключатель пустого хвоста');
assert.match(provider, /journalMode === 'timeline'/, 'Дублирующие фильтры не скрываются в режиме временной ленты');
assert.doesNotMatch(providerHtml, /mobile-priority-shortcuts/, 'Быстрые ссылки дублируют нижнюю навигацию');
assert.match(provider, /const layoutHeight = mobileTimeline \? duration \/ 60 \* 75 - 4 : height;[\s\S]*?layoutHeight < 54 \? ' compact'/, 'Zoom меняет утверждённую компактную типографику вместо всей сетки');
assert.match(provider, /requiredResults\.every\(result => result\?\.ok\)/, 'Запись разрешается без полной синхронизации');
assert.match(provider, /removePrefix\(`provider:\$\{userId\}:`\)/, 'Кэш клиента не очищается при выходе');
assert.match(provider, /bookings-v3/, 'Полноценный кэш записей не отделён от старой обезличенной версии');
assert.match(provider, /client_name: isScheduleBlock\(item\)[\s\S]*client_phone: isScheduleBlock\(item\)/, 'Офлайн-кэш не сохраняет имя и телефон обычной записи');
assert.match(provider, /booking_policies/, 'Кабинет не загружает правила отмены и предоплаты');
assert.match(provider, /notification_templates/, 'Шаблоны уведомлений не синхронизируются с сервером');
assert.match(provider, /set_booking_payment_status/, 'Нет управления статусом предоплаты');
assert.match(provider, /\[1, 5, 10, 20, 30, 40, 60, 90, 120, 180/, 'Редактор услуги не поддерживает полный список длительностей');
assert.match(provider, /weekStartFor/, 'Лента дат не строит календарную неделю');
assert.match(provider, /dataDateShift|dataset\.dateShift/, 'Нет перехода между неделями');
assert.match(provider, /SCHEDULE_DATE_KEY/, 'Выбранная дата не сохраняется после обновления страницы');
assert.match(provider, /SCHEDULE_FOLLOW_TODAY_KEY/, 'Сохранённое «Сегодня» не следует за новым календарным днём');
assert.match(provider, /SCHEDULE_FILTER_KEY/, 'Фильтр расписания не сохраняется после обновления страницы');
{
  const clockSource=provider.slice(provider.indexOf('var visitOrganization;'),provider.indexOf('function scheduleNowMarkerMarkup('));
  const clock=vm.runInNewContext(clockSource+'({businessTodayIso,businessClock,setOffice:office=>visitOrganization=()=>office})');
  const instant=new Date('2026-12-31T20:15:00Z');
  assert.equal(clock.businessClock(instant).label,'00:15','Старый личный календарь должен использовать Самару');
  clock.setOffice({locations:[{is_primary:true,timezone:'Europe/Moscow'}]});
  assert.equal(clock.businessTodayIso(instant),'2026-12-31','Дата расписания должна учитывать часовой пояс филиала');
  assert.equal(clock.businessClock(instant).label,'23:15','Расписание не использует часовой пояс места оказания услуг');
}
assert.match(provider, /scrollIntoView/, 'Активная дата не прокручивается в видимую область на мобильном');
assert.match(provider, /setAttribute\('aria-pressed'/, 'Состояние фильтров не передаётся средствам доступности');
assert.match(provider, /preparePortfolioImage/, 'Фотографии портфолио не обрабатываются перед загрузкой');
assert.match(provider, /canvas\.toBlob\(resolve, 'image\/webp'/, 'Фотографии портфолио не преобразуются в WebP без EXIF');
assert.match(provider, /reorder_portfolio_items/, 'Порядок портфолио не синхронизируется с сервером');
assert.match(provider, /data-portfolio-card/, 'Карточки портфолио нельзя перетаскивать на ПК');
const portfolioActionStart = provider.indexOf('function portfolioActionMarkup(');
const portfolioActionEnd = provider.indexOf('function positionPortfolioActionDialog(', portfolioActionStart);
assert.ok(portfolioActionStart >= 0 && portfolioActionEnd > portfolioActionStart, 'Не найдена разметка действий портфолио');
const portfolioActions = {
  portfolioItems: [{ id: 'first' }, { id: 'middle' }, { id: 'last' }],
  escapeHtml: value => value,
  uiIcon: () => '',
};
vm.runInNewContext(provider.slice(portfolioActionStart, portfolioActionEnd), portfolioActions);
for (const [index, item] of portfolioActions.portfolioItems.entries()) {
  const markup = portfolioActions.portfolioActionMarkup(item);
  assert.equal(markup.includes('data-portfolio-move="up"'), index > 0, 'Кнопка перемещения вверх не соответствует позиции работы');
  assert.equal(markup.includes('data-portfolio-move="down"'), index < 2, 'Кнопка перемещения вниз не соответствует позиции работы');
  assert.ok(markup.includes('data-portfolio-id="' + item.id + '"'), 'Действия портфолио потеряли идентификатор работы');
}
assert.match(provider, /consent_confirmed_at/, 'Согласие клиента не сохраняется для портфолио');
assert.match(provider, /data-create-booking-at/, 'Клик по свободному месту расписания не создаёт запись');
assert.match(provider, /id="bookingSheetNoteForm"/, 'Заметка о клиенте недоступна из основной карточки записи');
assert.match(provider, /async function saveBookingSheetNote/, 'Заметку нельзя сохранить из основной карточки записи');
assert.match(provider, /class="booking-editor-heading"/, 'Навигация и заголовок редактора записи не разделены');
assert.match(provider, /id="editBookingNote"/, 'Заметка недоступна при редактировании записи или перерыва');
assert.match(provider, /id="bookingBlockNoteForm"/, 'Заметка к перерыву недоступна из основной карточки');
assert.match(provider, /blockDurationOptions/, 'При редактировании перерыва всё ещё показываются названия массажей вместо длительности');
assert.match(provider, /bookingNoteStorageKey\(userId\).*localStorage\.removeItem/s, 'Заметки к перерывам остаются на общем устройстве после выхода');
assert.match(provider, /Заметка сохранена на этом устройстве/, 'Интерфейс скрывает ошибку серверного сохранения заметки');
assert.match(provider, /pendingBookingNotes\.has\(item\.id\)/, 'Синхронизация может затереть локальную заметку после ошибки RPC');
assert.match(provider, /function clientBadgeMarkup/, 'В записях не отображаются метки клиента');
assert.match(provider, /class="booking-sheet-client-name"[\s\S]*clientBadgeMarkup\(item\.client_phone, \{ limit:1, showLabels:true \}\)/, 'Главная метка в карточке записи не стоит в строке с именем');
assert.match(provider, /function clientIsNew/, 'Новый клиент не определяется автоматически');
assert.match(provider, /const VISIT_WINDOW_DAYS = 30;/, 'Номер визита не ограничен последними 30 днями');
assert.match(provider, /const REGULAR_CLIENT_COMPLETED_VISITS = 10;/, 'Постоянный клиент определяется раньше 10 завершённых сеансов');
assert.match(provider, /bookingOutcome\(item\)\.visit_status === 'completed'/, 'В визиты попадают незавершённые записи');
assert.match(provider, /provider_display_preferences/, 'Оформление кабинета не сохраняется в аккаунте мастера');
assert.match(providerHtml, /id="providerDisplayForm"/, 'В настройках нет выбора оформления кабинета');
assert.match(providerHtml, /id="providerAppearanceMenu"[\s\S]*data-provider-color-mode="light"[\s\S]*data-provider-color-mode="dark"[\s\S]*data-provider-color-mode="system"/, 'В шапке нет быстрого выбора светлого, тёмного и системного режима');
assert.match(providerHtml, /id="openProviderAppearanceSettings"[\s\S]*Все темы и компоновки/, 'Из быстрого меню нельзя перейти ко всем темам и компоновкам');
assert.match(providerHtml, /provider-color-mode\.js\?v=\d+/, 'Переключение штатных тем не подключено к кабинету');
assert.match(serviceWorker, /provider-color-mode\.js\?v=\d+/, 'Быстрое оформление недоступно офлайн');
assert.match(providerColorMode, /light:'sage', dark:'midnight'/, 'Светлый и тёмный режимы не используют Sage Studio и Midnight Navy');
assert.match(providerHtml, /value="sage"[\s\S]*value="nordic"[\s\S]*value="warm"[\s\S]*value="graphite"[\s\S]*value="lavender"[\s\S]*value="luxury"[\s\S]*value="loft"[\s\S]*value="eco"[\s\S]*value="hitech"[\s\S]*value="japandi"[\s\S]*value="midnight"[\s\S]*value="mono"[\s\S]*value="desert"[\s\S]*value="rose"/, 'В настройках доступны не все базовые темы');
assert.match(providerHtml, /name="bookingCardDensity" value="compact"[\s\S]*name="bookingCardDensity" value="detailed"[\s\S]*name="bookingCardDensity" value="custom"/, 'В карточках записей нет компактного, подробного и ручного режима');
assert.match(providerHtml, /id="showBookingPhone"[\s\S]*id="showBookingVisitNumber"[\s\S]*id="showBookingClientType"/, 'Нельзя выбирать данные карточки записи');
assert.match(providerHtml, /id="bookingCardCustomOptions" hidden/, 'Ручные галочки карточки перегружают рекомендуемый режим');
assert.match(provider, /bookingNotePresenceMarkup[\s\S]*Есть заметка/, 'Карточка не сообщает о наличии заметки компактно');
assert.match(provider, /mobileTimeline \? '' : bookingNotePresenceMarkup/, 'Мобильная лента снова выводит служебное значение вместо текста');
assert.match(provider, /compactClientTypeLabel[\s\S]*context\.visitNumber}-й визит/, 'Тип и номер визита снова не объединены в короткую подпись');
assert.match(provider, /clientBadgeMarkup\(item\.client_phone, \{ limit:1, showLabels:mobileList \}\)/, 'Мобильная карточка показывает больше одной личной метки');
assert.match(styles, /\.booking-note-presence,\.provider-booking-note-presence,\.timeline-booking-note-presence,\.calendar-overview-note-presence/, 'Компактная отметка о заметке не оформлена');
assert.doesNotMatch(providerHtml, /class="provider-display-hint"[^>]*>«Постоянный клиент»/, 'Подсказка о постоянном клиенте осталась отдельным несвязанным блоком');
assert.match(providerHtml, /class="provider-display-save-state"[\s\S]{0,240}id="providerDisplayStatus"/, 'Статус автосохранения оформления не находится в шапке формы');
assert.match(provider, /const moreOrder=viewOrderForRole\(role\)\.filter\(key=>!selected\.includes\(key\)\)/, 'Редактор меню «Разделы» показывает пункты нижней панели');
assert.match(provider, /function mergeVisibleRoleViewOrder\(baseOrder, selectedKeys, visibleOrder\)/, 'Сохранение порядка скрытых пунктов нижней панели не защищено');
const navigationFunctionSource = ['normalizeMobileNavigation', 'normalizeProviderViewOrder', 'mergeVisibleRoleViewOrder'].map(name => {
  const source = provider.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))?.[0];
  assert.ok(source, `Не удалось извлечь ${name} для проверки`);
  return source;
}).join('\n');
const navigationKeys = ['bookings', 'notifications', 'analytics', 'schedule', 'clients', 'services', 'organization', 'portfolio', 'waitlist', 'settings'];
const mergeVisibleRoleViewOrder = Function(`const PROVIDER_MOBILE_NAV_ITEMS=${JSON.stringify(navigationKeys.map(key => ({ key })))}; const DEFAULT_MOBILE_NAV=${JSON.stringify(navigationKeys.slice(0, 4))}; ${navigationFunctionSource}; return mergeVisibleRoleViewOrder;`)();
assert.deepEqual(mergeVisibleRoleViewOrder(navigationKeys, navigationKeys.slice(0, 4), ['clients', 'organization', 'services', 'portfolio', 'waitlist', 'settings']), ['bookings', 'notifications', 'analytics', 'schedule', 'clients', 'organization', 'services', 'portfolio', 'waitlist', 'settings'], 'Стрелки не меняют порядок только пунктов меню «Разделы»');
assert.deepEqual(mergeVisibleRoleViewOrder(navigationKeys, ['bookings', 'notifications', 'analytics', 'clients'], ['services', 'organization', 'portfolio', 'waitlist', 'settings']), navigationKeys, 'Смена быстрой вкладки повреждает полный порядок разделов');
const visitClassifierSource = provider.match(/function classifyVisitHistory\(referenceTimestamp, completedTimestamps, currentCompleted = false\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(visitClassifierSource, 'Не удалось извлечь расчёт номера визита для проверки');
const classifyVisitHistory = Function(`const VISIT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000; const REGULAR_CLIENT_COMPLETED_VISITS = 10; ${visitClassifierSource}; return classifyVisitHistory;`)();
const visitReference = Date.parse('2026-09-02T12:00:00Z');
const visitDay = 24 * 60 * 60 * 1000;
assert.deepEqual(classifyVisitHistory(visitReference, [], false), { visitNumber:1, completedInWindow:0, isRegular:false, clientType:'Новый клиент' });
assert.deepEqual(classifyVisitHistory(visitReference, [visitReference - 40 * visitDay], false), { visitNumber:1, completedInWindow:0, isRegular:false, clientType:'После перерыва' });
const nineRecentVisits = Array.from({ length:9 }, (_, index) => visitReference - (index + 1) * visitDay);
assert.equal(classifyVisitHistory(visitReference, nineRecentVisits, false).isRegular, false, 'До завершения 10-го сеанса клиент не должен стать постоянным');
assert.equal(classifyVisitHistory(visitReference, nineRecentVisits, true).isRegular, true, 'После завершения 10-го сеанса клиент должен стать постоянным');
const tenRecentVisits = Array.from({ length:10 }, (_, index) => visitReference - (index + 1) * visitDay);
assert.deepEqual(classifyVisitHistory(visitReference, tenRecentVisits, false), { visitNumber:11, completedInWindow:10, isRegular:true, clientType:'Постоянный клиент' });
assert.match(providerHtml, /id="clientLabelsSaveStatus"/, 'В карточке клиента нет статуса автосохранения меток');
assert.match(provider, /function bookingClientLabelsMarkup/, 'В карточке записи нельзя открыть метки клиента');
assert.match(provider, /clientLabelVip'\)\.addEventListener\('change'/, 'VIP-метка не сохраняется сразу после выбора');
assert.match(provider, /data-booking-labels-status/, 'В карточке записи нет статуса автосохранения меток');
assert.match(providerHtml, /Что нравится клиенту<textarea id="clientFavoriteNote"/, 'У любимого клиента нет строки «Что нравится клиенту»');
assert.match(providerHtml, /id="clientVipNote"/, 'У VIP-клиента нельзя оставить пожелания');
assert.match(provider, /data-booking-favorite-note/, 'Комментарий любимого клиента недоступен из записи');
assert.match(provider, /data-booking-vip-note/, 'Комментарий VIP-клиента недоступен из записи');
assert.match(provider, /attention_reason\.length < 3/, 'Метка «Требует внимания» сохраняется без причины');
assert.match(provider, /client-vip/, 'VIP-записи не имеют отдельного минималистичного оформления');
assert.match(provider, /client-favorite/, 'Любимые клиенты не получают отдельного оформления');
assert.match(provider, /client-attention/, 'Клиенты с меткой «Внимание» не получают отдельного оформления');
assert.match(provider, /Метки клиента: \$\{escapeHtml\(fullText\)\}/, 'Компактные метки недоступны скринридеру');
assert.match(provider, /метки клиента: \$\{escapeHtml\(badgeDetails\)\}/, 'Метки не включены в доступное имя записи расписания');
assert.doesNotMatch(provider, /<span>Номер записи<\/span>/, 'Технический номер показывается в карточке исполнителя');
assert.match(provider, /class="booking-sheet-summary"/, 'Клиент и стоимость не собраны в компактное резюме');
assert.match(provider, /booking-note-disclosure/, 'Пустая заметка занимает слишком много места');
assert.match(provider, /booking-outcome-disclosure/, 'Раздел после визита нельзя свернуть');
assert.match(provider, /booking-cancel-action/, 'Отмена записи визуально конкурирует с основными действиями');
assert.match(provider, /timelineTimeFromClick/, 'Время клика по расписанию не вычисляется');
assert.match(provider, /const step = NEW_BOOKING_GRID_MINUTES;[\s\S]*?Math\.floor\(rawMinute \/ step\) \* step/, 'Клик по расписанию не округляется к началу получасового блока');
const timelineFunctionSource = provider.match(/function timelineTimeFromClick\(stage, event\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(timelineFunctionSource, 'Не удалось извлечь расчёт времени клика для проверки');
const timelineTimeFromClick = Function(`const NEW_BOOKING_GRID_MINUTES = 30; ${timelineFunctionSource}; return timelineTimeFromClick;`)();
const timelineStage = { dataset: { timelineStart: '600', timelineEnd: '1200' }, getBoundingClientRect: () => ({ top: 100, height: 600 }) };
assert.equal(timelineTimeFromClick(timelineStage, { clientY: 160 }), '11:00', 'Линия 11:00 выбирает начало блока 11:00');
assert.equal(timelineTimeFromClick(timelineStage, { clientY: 189.999 }), '11:00', 'Верхняя половина часа остаётся в блоке 11:00');
assert.equal(timelineTimeFromClick(timelineStage, { clientY: 190 }), '11:30', 'Линия 11:30 выбирает начало блока 11:30');
assert.equal(timelineTimeFromClick(timelineStage, { clientY: 219.999 }), '11:30', 'Нижняя половина часа остаётся в блоке 11:30');
assert.equal(timelineTimeFromClick(timelineStage, { clientY: 220 }), '12:00', 'Линия 12:00 выбирает начало следующего блока');
assert.match(provider, /openTimelineBookingAtTime\(time, stage\.dataset\.timelineDate \|\| selectedDate\)/, 'Дата клика должна браться из показанного расписания, а не из изменяемого глобального состояния');
assert.match(provider, /class="timeline-stage" \$\{stageInteraction\} data-timeline-date="\$\{selectedDate\}"/, 'Расписание не закрепляет дату для создаваемой записи');
assert.match(provider, /const requestId = \+\+newBookingSlotsRequestId;[\s\S]*?if \(!requestIsCurrent\(\)\) return;/, 'Устаревший ответ свободных окон может заменить актуальные дату, услугу или время');
const bookingChange = id => {
  const marker = "$('#newBooking" + id + "').addEventListener('change',";
  const pieces = provider.split(marker);
  assert.equal(pieces.length, 2, 'Ожидался один обработчик смены ' + id);
  const handler = pieces[1].match(/^\s*\(\)\s*=>\s*\{([^{}]*(?:\{reset:true\}[^{}]*)?)\}\);/);
  assert.ok(handler && handler[1].includes('loadNewBookingSlots();'), 'Не найден полный обработчик ' + id);
  return handler[1];
};
assert.doesNotMatch(bookingChange('Service'), /newBookingPreferredTime\s*=/, 'Смена услуги не должна терять время, выбранное в расписании');
assert.match(bookingChange('Date'), /newBookingPreferredTime\s*=\s*'';/, 'Смена даты должна сбрасывать время, выбранное для другого дня');
assert.match(provider, /if \(newHour\) \{[\s\S]*?if \(!newBookingTime\.startsWith[\s\S]*?newBookingTime = '';/, 'Выбор часа не должен молча выбирать первое время');
assert.match(provider, /block:\{durationMinutes:Number\(draft\?\.blockDurationMinutes\|\|\(draft\?\.mode==='block'\?draft\?\.durationMinutes:60\)\|\|60\)/, 'Новый перерыв не выбирает 60 минут по умолчанию');
assert.doesNotMatch(provider, /timeline-client-phone-separator/, 'Телефон снова перегружает карточку временной шкалы');
assert.match(provider, /class="provider-booking-phone"/, 'Телефон исчез из подробного дневного списка');
assert.match(provider, /const timelineStatus = block\s*\? ''/, 'Перерыв дублируется меткой «Занято»');
assert.match(provider, /\$\{timeRangeMarkup\}\$\{block \? '' : ' · '\}/, 'Перерыв дублирует подпись «Занятое время» после диапазона времени');
assert.match(provider, /providerAccessAllowed\(currentUser\.id\)[\s\S]*const cachedBookings = await hydrateCachedBookings\(userId\)/, 'Локальная копия должна показываться онлайн только после проверки доступа');
assert.match(provider, /SCHEDULE_BLOCK_PHONE = '0000000000'/, 'Нет безопасного маркера занятого времени');
assert.match(provider, /data-new-booking-mode="block"/, 'В ручной записи нет режима «Занять время»');
assert.match(provider, /if \(isScheduleBlock\(item\)\) return;/, 'Перерывы попадают в клиентские уведомления');

assert.match(providerHtml, /id="serviceDuration"[^>]*>[\s\S]*?<option value="20">20 мин<\/option>[\s\S]*?<option value="180">180 мин<\/option>/, 'В форме новой услуги нет длительности 20 и 180 минут');
assert.match(styles, /\.booking-client-avatar-control \.client-avatar-picker>small \{ position:absolute; right:3px; bottom:2px;/, 'Кнопка фотографии снова закрывает центр аватара');
assert.match(styles, /\.booking-client-avatar-control \.client-avatar-picker \{[^}]*width:48px;[^}]*height:48px;[^}]*margin:0;/, 'Общий отступ label снова опускает аватар клиента');
assert.doesNotMatch(provider, /booking-sheet-client-label">Клиент<\/small>/, 'Очевидная подпись «Клиент» снова занимает место в резюме записи');
assert.match(provider, /function bookingDetailClientMarkup[\s\S]*class="booking-sheet-client">\$\{avatar\}<div class="booking-sheet-client-copy"><div class="booking-sheet-client-name"/, 'Имя и телефон не собраны рядом с аватаром в единую группу');
assert.match(styles, /\.booking-sheet-client \{[^}]*display:flex;[^}]*align-items:center;/, 'Данные клиента больше не центрируются по аватару');
assert.match(styles, /\.booking-sheet-client>\.booking-client-avatar-control \{[^}]*flex:0 0 var\(--booking-client-avatar-size\);[^}]*align-self:center;[^}]*transform:none;/, 'Аватар снова зависит от высоты строк текста');
assert.match(styles, /\.booking-sheet-client-copy \{[^}]*display:grid;[^}]*align-content:center;[^}]*row-gap:2px;/, 'Имя и телефон клиента снова разошлись по высоте');
assert.match(styles, /\.booking-sheet-client-copy>a \{[^}]*margin-top:0;/, 'Телефон снова оторвался от имени клиента');
assert.match(styles, /\.provider-body\[data-provider-theme\] \.session-add-button \{[^}]*background:var\(--theme-surface-alt\);[^}]*color:var\(--theme-accent\);/, 'Добавление услуги снова выбивается из выбранной темы');
assert.match(styles, /\.provider-body\[data-provider-theme\] \.session-composer-summary>span \{[^}]*border:1px solid var\(--theme-line\);[^}]*background:var\(--theme-surface-alt\);[^}]*color:var\(--theme-ink\);/, 'Итоги состава сеанса снова используют светлую поверхность вне темы');
assert.match(styles, /\.provider-body\[data-provider-theme\] \.booking-sheet-client>\.booking-client-avatar-control \{ background:transparent; color:inherit; \}/, 'Контейнер аватара снова получил лишний фон темы');
assert.match(styles, /connection-log-dialog[\s\S]*connection-log-entry/, 'Журнал связи не оформлен для кабинета');
assert.match(styles, /data-provider-theme="luxury"\] \.connection-log-dialog \{[^}]*background-color:#070809;/, 'Журнал связи не получил тёмную поверхность Luxury');
assert.match(styles, /data-provider-theme="luxury"\] \.connection-log-entry \{[\s\S]*background:linear-gradient/, 'Записи журнала связи не оформлены для Luxury');
assert.match(styles, /data-provider-theme="luxury"\] \.connection-log-actions \{ display:grid; grid-template-columns:repeat\(2,minmax\(0,1fr\)\); \}/, 'Действия журнала связи не выровнены в Luxury');
assert.match(styles, /\.schedule-empty-create/, 'Кнопка пустого расписания не оформлена');
const themeCatalog = readFileSync(join(root, 'theme-catalog.js'), 'utf8');
const providerThemes = [...themeCatalog.matchAll(/defineTheme\('([^']+)'/g)].map(match => match[1]);
const providerThemeCards = [...providerHtml.matchAll(/name="providerTheme" value="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(providerThemes, ['sage','nordic','warm','pink-porcelain','graphite','lavender','luxury','loft','eco','hitech','japandi','midnight','ash-flame','mono','desert','rose','botanical','burgundy','coastal','pearl','butter','celadon','snow-leopard', 'pearl-zebra', 'blue-hydrangea', 'peach-silk', 'moonlit-lilac', 'noir-rose', 'cocoa-pearl', 'plum-cashmere', 'obsidian-champagne', 'carbon-ember', 'petrol-steel', 'carbon-crimson', 'mocha-pastel', 'oled-mono', 'cobalt-forge', 'volt-graphite', 'concrete-signal', 'azure-lagoon', 'noir-safari'], 'Набор тем единого каталога неожиданно изменился');
assert.deepEqual(providerThemeCards, providerThemes, 'Карточки тем кабинета разошлись с единым каталогом');
const allProviderThemeStyles = `${styles}\n${signatureStyles}\n${readFileSync(join(root, 'provider-themes-wildlife.css'), 'utf8')}\n${readFileSync(join(root, 'provider-theme-noir-safari.css'), 'utf8')}\n${readFileSync(join(root, 'provider-themes-distinct.css'), 'utf8')}`;
for (const theme of providerThemes) assert.match(allProviderThemeStyles, new RegExp(`\\.provider-body\\[data-provider-theme="${theme}"\\] \\{[^}]*--theme-bg:`), `У темы ${theme} нет полной палитры`);
assert.match(styles, /\.provider-body\[data-provider-theme\] \.booking-sheet-panel \{[^}]*background:var\(--theme-surface\)[^}]*color:var\(--theme-ink\)/, 'Окно записи не использует поверхность активной темы');
assert.match(styles, /\.provider-body\[data-provider-theme\] \.new-booking-section \{[^}]*background:var\(--theme-surface-alt\)/, 'Секции новой записи не используют активную тему');
assert.match(styles, /\.provider-body\[data-provider-theme\] :is\(\.booking-time-hours button,\.booking-time-slots button\) \{[^}]*border-color:var\(--theme-line\)[^}]*color:var\(--theme-ink\)/, 'Выбор времени не использует активную тему');
assert.match(styles, /\.provider-body\[data-provider-theme\] \.booking-time-slots button\.active \{[^}]*background:var\(--theme-accent\)/, 'Выбранное время не использует акцент активной темы');
for (const layout of ['linear','capsule','editorial','bento']) assert.match(styles, new RegExp(`data-provider-layout="${layout}"\\][^{}]*booking-sheet-panel`), `Окно записи не учитывает компоновку ${layout}`);
assert.match(styles, /data-provider-theme="luxury"\] :is\(\.brand-mark,\.user-avatar,\.provider-user-avatar\) \{[^}]*border-radius:50%!important;[^}]*linear-gradient\(145deg,#9f681d[^}]*color:#211608!important;/, 'Фирменный знак и аватар профиля Luxury не оформлены как золотые медальоны');
assert.match(styles, /@media \(prefers-reduced-motion:reduce\) \{\s*\.calendar-view-toggle button,\.calendar-overview-day,\.calendar-overview-booking \{[^}]*\}\s*\}\s*\/\* Повторяющиеся записи/, 'Блок календаря reduced-motion не закрыт перед основными стилями');
assert.match(styles, /booking-sheet-client-name \{ display:flex; align-items:center;/, 'Метка под именем клиента не стала компактной');
assert.match(styles, /timeline-booking\.client-favorite/, 'Для любимого клиента не задан нежный акцент карточки');
assert.match(styles, /timeline-booking\.client-attention/, 'Для метки «Внимание» не задан заметный акцент карточки');
for (const theme of providerThemes) assert.match(allProviderThemeStyles, new RegExp(`data-provider-theme="${theme}"`), `Нет CSS темы ${theme}`);
for (const layout of ['linear', 'soft', 'capsule', 'editorial', 'bento', 'split']) assert.match(styles, new RegExp(`data-provider-layout="${layout}"`), `Нет CSS структуры ${layout}`);
assert.match(styles, /booking-client-visit\.is-regular/, 'Постоянный клиент не выделяется в карточке записи');
assert.match(styles, /:is\(\.primary,\.journal-mode-toggle button\.active\)>span \{ color:#fff; \}/, 'Текст главной кнопки или активного режима теряет контраст темы');
assert.match(styles, /data-provider-theme\] \.timeline-view \{ background:var\(--theme-surface-alt\); \}/, 'Лента расписания не продолжает выбранную тему');
assert.match(styles, /\.provider-body \.journal-mode-toggle:not\(\[hidden\]\) \{ display:flex!important;[^}]*grid-row:2/, 'Переключатель «Лента / Список» скрыт на мобильном');
assert.doesNotMatch(styles, /\.provider-body \.journal-mode-toggle \{ display:none!important; \}/, 'Переключатель режима расписания принудительно скрыт');
assert.match(styles, /data-provider-theme\] \.timeline-view :is\([^)]*\.timeline-booking\.status-confirmed\.color-auto/, 'Автоматические карточки не продолжают выбранную тему');
assert.match(styles, /Мобильная лента:[\s\S]*?timeline-booking-copy>strong[\s\S]*?white-space:normal[\s\S]*?-webkit-line-clamp:2/, 'Длинное название мобильной записи не переносится на две строки');
assert.match(provider, /mobileTimeline \? '' : bookingNotePresenceMarkup/, 'Мобильная лента выводит отдельный блок заметки поверх карточки');
assert.match(styles, /Мобильная лента:[\s\S]*?timeline-booking-copy[\s\S]*?position:absolute;[\s\S]*?top:8px;/, 'Содержимое длинной мобильной записи снова плавает по высоте');
assert.match(styles, /Мобильная лента:[\s\S]*?timeline-booking \.client-badges \{[\s\S]*?top:0;[\s\S]*?right:9px;/, 'Метка клиента перекрывает текст длинной мобильной карточки');
assert.match(styles, /timeline-booking\.compact \.client-badges \{ top:50%; transform:translateY\(-50%\); \}/, 'Метка короткой записи не выровнена по центру');
assert.match(styles, /data-provider-theme="graphite"\][\s\S]*?color-scheme:dark/, 'Тёмная цветная тема не включает тёмную системную палитру');
assert.match(styles, /data-provider-theme\] :is\(\.notification-card,\.waitlist-provider-card,\.report-summary article,\.portfolio-card,\.provider-review-card/, 'Карточки отдельных разделов не продолжают выбранную тему');
assert.match(styles, /data-provider-theme\] :is\(\.notification-summary,\.notification-filters,\.report-periods\)/, 'Сводки и фильтры разделов не продолжают выбранную тему');
assert.match(providerHtml, /name="providerLayout" value="linear"[\s\S]*name="providerLayout" value="bento"[\s\S]*name="providerLayout" value="split"/, 'Шесть структур интерфейса не вынесены в отдельный выбор');
assert.match(providerHtml, /name="providerTheme" value="luxury"[\s\S]*name="providerTheme" value="hitech"/, 'Фактурные темы не вынесены в независимый выбор');
assert.match(provider, /const PROVIDER_LAYOUT_KEYS = \['linear', 'soft', 'capsule', 'editorial', 'bento', 'split'\]/, 'Список структур интерфейса неполный');
assert.doesNotMatch(provider, /const PROVIDER_THEME_KEYS = \[[^\]]*'linear'/, 'Структура снова смешана с цветовой темой');
assert.match(provider, /document\.body\.dataset\.providerLayout = displayPreferences\.layout/, 'Выбранная структура не применяется независимо от темы');
assert.match(styles, /data-provider-theme\]\[data-provider-layout="linear"\]/, 'Строгая геометрия не поддерживает независимую тему');
assert.match(styles, /data-provider-theme\]\[data-provider-layout="bento"\]/, 'Bento не поддерживает независимую тему');
assert.match(styles, /data-provider-theme\]\[data-provider-layout="split"\][\s\S]*?grid-template-areas:[\s\S]*?"navigation bookings"/, 'Разделённая компоновка не создаёт отдельные зоны контекста и работы');
assert.match(styles, /data-provider-theme="luxury"\][\s\S]*?notification-card-actions \.whatsapp-action[\s\S]*?linear-gradient\(145deg,#a9772e,#d9a950/, 'WhatsApp в теме Luxury не использует золотую главную кнопку');
assert.match(styles, /data-provider-theme="luxury"\][\s\S]*?\.service-more>summary[\s\S]*?border:1px solid #6f5428/, 'Кнопка меню услуги в теме Luxury остаётся белой');
assert.match(styles, /data-provider-theme="luxury"\][\s\S]*?\.day-toggle input:checked\+span[\s\S]*?background:linear-gradient/, 'Переключатели рабочего расписания не продолжают золотую тему Luxury');
assert.match(styles, /data-provider-theme="luxury"\][\s\S]*?\.break-toggle input,\.all-day-control input[\s\S]*?accent-color:#d6a64d/, 'Чекбоксы расписания не используют золотой акцент Luxury');
assert.match(styles, /data-provider-theme="luxury"\] \.provider-brand \.brand-mark \{[^}]*border-radius:50%[^}]*background:linear-gradient\(145deg,#bc8736,#e4b861 56%,#9d6b27\)[^}]*color:#211608/, 'Логотип Luxury не заполнен золотом целиком');
assert.match(styles, /data-provider-theme="luxury"\] \.user-avatar \{[^}]*border-radius:50%[^}]*background:linear-gradient\(145deg,#bc8736,#e4b861 56%,#9d6b27\)[^}]*color:#211608/, 'Аватар мастера Luxury не заполнен золотом целиком');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\.client-list-avatar,\.client-avatar,\.booking-sheet-client-avatar\) \{[^}]*border-radius:50%!important[^}]*background:linear-gradient\(145deg,#bc8736,#e4b861 56%,#9d6b27\)!important/, 'Аватары клиентов Luxury не заполнены золотом целиком');
assert.match(styles, /data-provider-theme="luxury"\] \.provider-nav b \{[^}]*background:linear-gradient\(145deg,#bc8736,#e4b861/, 'Счётчики меню Luxury не используют золотую заливку');
assert.match(styles, /data-provider-theme="luxury"\] \.sidebar-bottom>a \{[^}]*color:#e5b75d/, 'Ссылка на страницу клиента не использует золотой цвет Luxury');
assert.match(styles, /data-provider-theme="luxury"\] \.schedule-list \.provider-booking-open \{ padding-inline:18px; \}/, 'Время записи Luxury прижато к краю карточки');
assert.match(styles, /data-provider-theme="luxury"\] \.status-visited \.booking-status,[\s\S]*?\.booking-outcome-summary \{[^}]*background:linear-gradient/, 'Статус и оплата завершённой записи не используют золотой акцент Luxury');
assert.match(styles, /data-provider-theme="luxury"\][\s\S]*?\.badge-vip \{[^}]*background:linear-gradient/, 'VIP-корона в записи Luxury остаётся светлой вместо золотой');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\.provider-empty,\.empty-service\) \{[^}]*background-color:rgba\(7,8,9,\.96\)/, 'Пустые состояния Luxury не используют почти непрозрачную тёмную подложку');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\.provider-empty-icon,\.empty-service-mark\) \{[^}]*background:linear-gradient/, 'Иконки пустых состояний Luxury не используют золотой акцент');
assert.match(styles, /data-provider-theme="luxury"\] \.timeline-client-name \{[^}]*color:#d5c9b6/, 'Имя клиента в расписании Luxury недостаточно контрастное');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\.timeline-client-duration,\.timeline-service-duration\) \{[^}]*color:#d9aa51/, 'Длительность записи рядом с услугой Luxury не выделена приглушённым золотом');
assert.match(styles, /data-provider-theme="luxury"\] :is\([^)]*\.refresh-button,\.sync-tool-button,[^)]*\.topbar-client-link[^)]*\) \{[^}]*border-color:#5c4625;[^}]*background:#0a0b0c;[^}]*color:#e5dac7;/, 'Кнопка «Обновить» в шапке не использует тёмно-золотой стиль Luxury');
assert.match(styles, /data-provider-theme="luxury"\] \.client-list-main i \{[^}]*color:#d9aa51!important/, 'Дата следующей записи клиента Luxury снова стала зелёной');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\.booking-client-visit,\.timeline-client-visit\) \{[^}]*font-size:9px/, 'Метка визита Luxury не стала заметнее');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\.timeline-booking-status-icon,\.provider-booking-chevron\) \{[^}]*background:linear-gradient/, 'Галочка завершённой записи Luxury не использует золотой акцент');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\.timeline-booking-copy strong,\.provider-booking h3,\.provider-booking-open h3\) \{[^}]*color:#fff8eb/, 'Заголовок записи Luxury не использует молочно-белый цвет');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\s*\.view-description,[\s\S]*?\) \{ color:#c7baa4; \}/, 'Описания разделов Luxury остаются бледными');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\s*\.client-list-item\.client-favorite[\s\S]*?\.client-list-item\.client-vip[\s\S]*?\.client-list-item\.client-attention[\s\S]*?background:linear-gradient\(110deg,rgba\(24,24,24,\.96\)/, 'Особые клиенты Luxury снова получают белую карточку');
assert.match(styles, /Mobile Luxury \+ Строгая геометрия:[\s\S]*?\.provider-mobile-nav \{[\s\S]*?padding:6px 6px max\(6px,env\(safe-area-inset-bottom\)\)/, 'Мобильная навигация Luxury не учитывает безопасную область');
assert.match(styles, /Mobile Luxury \+ Строгая геометрия:[\s\S]*?\.timeline-booking\.compact[\s\S]*?\.timeline-booking-client-row[\s\S]*?display:none!important/, 'Короткие записи снова допускают наложение подробного текста');
assert.match(styles, /Mobile Luxury \+ Строгая геометрия:[\s\S]*?\.status-cancelled \.booking-status \{[^}]*background:#1b1c1e/, 'Отменённая запись Luxury снова выделяется белым');
assert.match(providerHtml, /id="clientsLayout"[\s\S]*id="clientProfileBack"/, 'На мобильном нельзя вернуться из карточки клиента к списку');
assert.match(providerHtml, /class="slot-step-options"[\s\S]*data-slot-interval="60"/, 'Мобильный выбор шага записи не заменяет системное меню');
assert.match(styles, /Mobile Luxury schedule refinement:[\s\S]*?\.schedule-list:not\(\.team-calendar-list\)[\s\S]*?min-height:96px/, 'Личный список записей снова стал чрезмерно высоким на мобильном');
assert.match(styles, /Mobile Luxury schedule refinement:[\s\S]*?\.schedule-list \.team-calendar-booking \{[\s\S]*?display:grid!important;[\s\S]*?grid-template-columns:72px minmax\(0,1fr\)!important/, 'Командный календарь снова распадается в одну колонку');
assert.match(styles, /Mobile Luxury schedule refinement:[\s\S]*?\.timeline-booking:not\(\.compact\) \.timeline-booking-copy>strong[\s\S]*?-webkit-line-clamp:2/, 'Название в мобильной ленте снова обрезается одной строкой');
assert.match(styles, /Mobile Luxury schedule refinement:[\s\S]*?\.timeline-booking:not\(\.compact\) \.timeline-booking-copy \{[\s\S]*?top:50%;[\s\S]*?transform:translateY\(-50%\)/, 'Текст длинной записи Luxury снова прижат к верхнему краю');
assert.match(styles, /Mobile Sage Studio \+ Мягкий минимализм:[\s\S]*?data-provider-theme="sage"\]\[data-provider-layout="soft"\] \.provider-app \{[\s\S]*?display:block;[\s\S]*?grid-template-columns:none;[\s\S]*?width:100%/, 'Sage Studio снова сжимается в десктопную колонку на телефоне');
assert.match(styles, /Мобильная основа спокойных тем:[\s\S]*?data-provider-theme="nordic"[\s\S]*?data-provider-theme="warm"[\s\S]*?data-provider-theme="graphite"[\s\S]*?data-provider-theme="lavender"[\s\S]*?\.provider-workspace \{[\s\S]*?width:100%;[\s\S]*?padding:0 10px 30px;/, 'Одна из спокойных тем снова наследует узкие десктопные поля на телефоне');
assert.match(styles, /Mobile Sage Studio \+ Мягкий минимализм:[\s\S]*?\.provider-booking-open \{[\s\S]*?grid-template-columns:78px minmax\(0,1fr\) 18px;[\s\S]*?min-height:108px/, 'Записи Sage Studio снова не используют полноширинную мобильную сетку');
assert.match(styles, /Mobile Sage Studio \+ Мягкий минимализм:[\s\S]*?\.provider-booking-top \{[\s\S]*?grid-template-columns:minmax\(0,1fr\);[\s\S]*?justify-items:start/, 'Статус Sage Studio снова сжимает заголовок записи по горизонтали');
assert.match(styles, /Mobile Sage Studio \+ Мягкий минимализм:[\s\S]*?\.provider-booking-top h3 \{[\s\S]*?overflow-wrap:normal;[\s\S]*?-webkit-line-clamp:2/, 'Названия услуг Sage Studio снова распадаются на отдельные слова');
assert.match(styles, /\[data-provider-panel="analytics"\] \.view-title \{[\s\S]*?grid-template-columns:minmax\(0,1fr\)[\s\S]*?\[data-provider-panel="analytics"\] #exportBookings \{[\s\S]*?width:100%/, 'Кнопка отчёта снова перекрывает заголовок статистики на телефоне');
assert.match(providerHtml, /id="reportCommandCenter"[\s\S]*?>Отмечено полученным<[\s\S]*?>Состоялось<[\s\S]*?>Загрузка</, 'Главные показатели статистики снова названы неоднозначно');
assert.match(providerHtml, /data-report-section="money"[\s\S]*?>Стоимость оказанных услуг<[\s\S]*?>Оплата не указана<[\s\S]*?>Долг по отметкам</, 'Денежная детализация статистики потеряла разделение неизвестной оплаты и подтверждённого долга');
assert.match(providerHtml, /Без данных об источнике[\s\S]*id="reportUnknownShare"/, 'Неизвестный источник записей снова не объяснён или не показывает долю');
assert.match(provider, /function setReportComparison\([\s\S]*?formatDelta\(Math\.abs\(difference\)\)[\s\S]*?Math\.abs\(percent\)/, 'Сравнение периодов не показывает абсолютное изменение');
assert.match(provider, /data-report-start="\$\{openStart\}" data-report-end="\$\{openEnd\}"[\s\S]*?Открыть записи/, 'Столбцы дохода нельзя открыть в записи выбранного интервала');
assert.match(provider, /reportZeroSummary[\s\S]*?clearMetrics\.map/, 'Нулевые проблемные показатели снова перегружают отчёт');
assert.match(provider, /revenueShare[\s\S]*?% полученного/, 'В услугах не показывается доля подтверждённого получения');
assert.match(provider, /paymentKnownVisits[\s\S]*?Оплата не указана/, 'Неизвестная оплата услуги снова выглядит как нулевая выручка');
assert.match(provider, /Главное за период[\s\S]*?messages(?:\.map\([\s\S]*?\))?\.join/, 'В статистике нет автоматического вывода за период');
assert.match(styles, /\.benefits-enable-field \{[\s\S]*?grid-template-columns:22px minmax\(0,1fr\)[\s\S]*?\.benefits-enable-field>input \{[\s\S]*?width:20px!important;[\s\S]*?\.benefits-enable-field>span \{ display:grid; gap:4px;/, 'Переключатель абонементов снова распался или склеил текст');
assert.match(styles, /\.organization-section \.settings-check \{[\s\S]*?grid-template-columns:22px minmax\(0,1fr\)[\s\S]*?\.organization-section \.settings-check>input \{[\s\S]*?width:20px!important/, 'Переключатели раздела «Команда» снова распались');
assert.match(styles, /\.payroll-toolbar \{[\s\S]*?grid-template-columns:repeat\(2,minmax\(180px,1fr\)\)[\s\S]*?\.payroll-toolbar \.payroll-enable-field \{ grid-column:1\/-1;/, 'Переключатель зарплат снова встал между датами');
assert.match(styles, /Окно ручной записи[\s\S]*?data-provider-theme="luxury"\] \.new-booking-section \{[\s\S]*?background:rgba\(8,9,10,\.94\)[\s\S]*?\.booking-time-hours button\.active,\.booking-time-slots button\.active[\s\S]*?linear-gradient/, 'Окно новой записи Luxury снова стало бело-зелёным');
assert.match(styles, /Карточка записи Luxury:[\s\S]*?\.booking-sheet-meta \.booking-status\.status-confirmed[\s\S]*?background:#241d12;[\s\S]*?color:#efbd59/, 'Подтверждённая запись Luxury снова использует зелёный статус');
assert.match(styles, /data-provider-theme="luxury"\] \.booking-sheet-client a,[\s\S]*?\.booking-session-heading button[\s\S]*?color:#e5b75d/, 'Телефон и действия карточки записи Luxury снова стали зелёными');
assert.match(styles, /data-provider-theme="luxury"\] \.booking-sheet-actions \.whatsapp-action \{[\s\S]*?background:linear-gradient\(145deg,#a9772e,#d9a950[\s\S]*?color:#1c1207!important/, 'WhatsApp в карточке записи Luxury не использует золотую кнопку');
assert.match(provider, /<div class="booking-sheet-secondary">\s*\$\{bookingSessionMarkup\(item\)\}[\s\S]*?<\/div>\s*\$\{conversationButton \|\| messageButton[\s\S]*?\}\s*\$\{item\.status !== 'cancelled'/, 'Дополнительные разделы карточки записи больше не собраны в единый компактный блок');
assert.match(provider, /function sessionServiceOptions[\s\S]*?duration === 1 \? `\$\{money\(price\)\}\/мин` : `\$\{duration\} мин · \$\{money\(price\)\}`/, 'В выборе состава сеанса не показываются длительность и цена услуги');
assert.match(styles, /data-provider-theme="luxury"\] \.booking-sheet-secondary \{[^}]*margin-top:11px;[^}]*overflow:hidden;[^}]*border-radius:14px;/, 'Компактная группа разделов Luxury потеряла общую поверхность');
assert.match(styles, /data-provider-theme="luxury"\] \.booking-repeat-action \{[^}]*width:auto!important;[^}]*min-height:36px!important;[^}]*background:transparent!important;/, 'Повтор записи снова стал визуально доминирующей кнопкой Luxury');
assert.match(styles, /data-provider-theme="luxury"\] :is\(\s*\.booking-sheet-client small,[\s\S]*?\) \{ color:#bdaa8b; \}/, 'Служебные подписи карточки записи Luxury остались зелёными');
assert.match(provider, /LEGACY_PROVIDER_THEME_MAP/, 'Прежний выбор оформления не переносится в раздельные настройки');
const appearanceSources = [
  provider.match(/const PROVIDER_LAYOUT_KEYS = [^;]+;/)?.[0],
  `const PROVIDER_THEME_KEYS = ${JSON.stringify(providerThemes)};`,
  `const PROVIDER_COLOR_MODE_KEYS = Object.freeze(['light','dark','system']);`,
  `const PROVIDER_DARK_THEME_KEYS = Object.freeze(['graphite','luxury','loft','midnight','ash-flame','botanical','burgundy','mocha-pastel','oled-mono','cobalt-forge','volt-graphite','noir-safari']);`,
  provider.match(/const PROVIDER_TEXT_SCALE_KEYS = [^;]+;/)?.[0],
  provider.match(/const SCHEDULE_FONT_STYLE_KEYS = [^;]+;/)?.[0],
  provider.match(/const BOOKING_COLOR_KEYS = [^;]+;/)?.[0],
  provider.match(/const AUTOMATIC_BREAK_COLOR_KEYS = [^;]+;/)?.[0],
  provider.match(/const PROVIDER_MOBILE_NAV_ITEMS = Object\.freeze\([\s\S]*?\);/)?.[0],
  provider.match(/const DEFAULT_MOBILE_NAV = [^;]+;/)?.[0],
  provider.match(/const PROVIDER_ROLE_KEYS = [^;]+;/)?.[0],
  provider.match(/const DEFAULT_MOBILE_NAV_BY_ROLE = Object\.freeze\([\s\S]*?\);/)?.[0],
  provider.match(/const LEGACY_PROVIDER_THEME_MAP = [^;]+;/)?.[0],
  provider.match(/const BOOKING_CARD_DENSITY_KEYS = Object\.freeze\([^;]+;/)?.[0],
  provider.match(/const BOOKING_CARD_DENSITY_PRESETS = Object\.freeze\([\s\S]*?\n\}\);/)?.[0],
  provider.match(/const DEFAULT_DISPLAY_PREFERENCES = Object\.freeze\([\s\S]*?\);/)?.[0],
  provider.match(/function normalizeMobileNavigation\([\s\S]*?(?=\nfunction normalizeDisplayPreferences)/)?.[0],
  provider.match(/function normalizeDisplayPreferences\([\s\S]*?(?=\nfunction loadLocalDisplayPreferences)/)?.[0]
];
assert.ok(!appearanceSources.includes(undefined), 'Не удалось извлечь логику раздельного оформления');
assert.ok(appearanceSources.some(source => /theme:\s*'sage'/.test(source || '')), 'Новый кабинет исполнителя не открывается в теме Sage Studio');
const normalizeAppearance = Function(`${appearanceSources.join('\n')}; return normalizeDisplayPreferences;`)();
const defaultMobileNav = ['bookings', 'clients', 'messages', 'notifications'];
const defaultMobileNavByRole = { owner:['bookings','clients','messages','notifications'], admin:['bookings','clients','messages','notifications'], specialist:['bookings','clients','messages','notifications'] };
const defaultViewOrderByRole = { owner:['bookings','analytics','organization','messages','notifications','clients','schedule','services','portfolio','waitlist','settings'], admin:['bookings','messages','notifications','clients','schedule','organization','analytics','services','waitlist','portfolio','settings'], specialist:['bookings','schedule','clients','messages','notifications','services','waitlist','analytics','portfolio','organization','settings'] };
const defaultAnalyticsGoals = { revenue_rub:0, utilization_percent:70, repeat_percent:35, cancellation_percent:10 };
const defaultAnalyticsGoalsByScope = {};
for (const layout of ['linear', 'soft', 'capsule', 'editorial', 'bento', 'split']) {
  for (const theme of ['luxury', 'loft', 'eco', 'hitech', 'japandi', 'midnight', 'ash-flame', 'mono', 'desert', 'rose', 'botanical', 'burgundy', 'coastal', 'pearl', 'butter', 'celadon', 'snow-leopard', 'pearl-zebra', 'blue-hydrangea', 'peach-silk', 'moonlit-lilac', 'noir-rose', 'cocoa-pearl', 'plum-cashmere', 'obsidian-champagne', 'carbon-ember', 'petrol-steel', 'carbon-crimson', 'mocha-pastel', 'oled-mono', 'cobalt-forge', 'volt-graphite', 'concrete-signal', 'azure-lagoon', 'noir-safari']) {
    assert.deepEqual(normalizeAppearance({ layout, theme }).layout, layout, `Структура ${layout} потерялась с темой ${theme}`);
    assert.deepEqual(normalizeAppearance({ layout, theme }).theme, theme, `Тема ${theme} потерялась со структурой ${layout}`);
  }
}
assert.equal(normalizeAppearance({ theme:'hitech', color_mode:'dark' }).color_mode, 'dark', 'Тёмная версия светлой темы не сохраняется');
assert.equal(normalizeAppearance({ theme:'noir-safari', color_mode:'light' }).color_mode, 'light', 'Светлая версия тёмной темы не сохраняется');
assert.equal(normalizeAppearance({ theme:'warm', color_mode:'system' }).color_mode, 'system', 'Системный режим не сохраняется');
assert.deepEqual(normalizeAppearance({ theme:'bento' }), { layout:'bento', theme:'graphite', color_mode:'dark', text_scale:'default', schedule_font_style:'current', break_color_default:'auto', automatic_break_color:'neutral', break_icons:{}, automatic_break_color_initial:'neutral', automatic_break_color_history:[], automatic_break_color_overrides:{}, break_color_history:[], booking_card_density:'compact', show_phone:false, show_visit_number:true, show_client_type:true, show_client_labels:true, show_notes:false, ios_transitions:true, team_calendar_enabled:false, mobile_nav:defaultMobileNav, mobile_nav_by_role:defaultMobileNavByRole, view_order_by_role:defaultViewOrderByRole, analytics_goals:defaultAnalyticsGoals, analytics_goals_by_scope:defaultAnalyticsGoalsByScope }, 'Старый выбор Bento переносится неверно');
assert.equal(normalizeAppearance({ booking_card_density:'detailed' }).show_notes, true, 'Подробный режим не включает заметки');
assert.equal(normalizeAppearance({ booking_card_density:'compact', show_phone:true }).show_phone, false, 'Компактный режим снова показывает телефон');
const migratedLegacyNavigation = normalizeAppearance({ version:5, mobile_nav:['bookings','organization','analytics','schedule'], mobile_nav_by_role:{ owner:['bookings','organization','analytics','schedule'], admin:['bookings','organization','analytics','schedule'], specialist:['bookings','organization','analytics','schedule'] } });
assert.deepEqual(migratedLegacyNavigation.mobile_nav, defaultMobileNav, 'Прежняя нижняя панель не заменяется ежедневными разделами');
assert.deepEqual(migratedLegacyNavigation.mobile_nav_by_role, defaultMobileNavByRole, 'Прежняя нижняя панель ролей не переносится на новый порядок');
const iconPreferences = {automatic:'coffee',bookings:{'test-break':'personal'}};
assert.deepEqual(normalizeAppearance({break_icons:iconPreferences}).break_icons, iconPreferences, 'Иконки теряются при нормализации настроек');
assert.deepEqual(normalizeAppearance({break_icons:null}).break_icons, {}, 'Отсутствие иконок должно сохранять паузу по умолчанию');
const displayPreferenceResolver = Function(`${appearanceSources.join('\n')}; return { normalizeDisplayPreferencesRecord, resolveDisplayPreferenceRecords };`)();
const luxuryLinear = { layout:'linear', theme:'luxury', color_mode:'dark', text_scale:'default', schedule_font_style:'current', break_color_default:'auto', automatic_break_color:'neutral', break_icons:{}, automatic_break_color_initial:'neutral', automatic_break_color_history:[], automatic_break_color_overrides:{}, break_color_history:[], booking_card_density:'custom', show_phone:true, show_visit_number:true, show_client_type:true, show_client_labels:true, show_notes:true, ios_transitions:true, team_calendar_enabled:false, mobile_nav:defaultMobileNav, mobile_nav_by_role:defaultMobileNavByRole, view_order_by_role:defaultViewOrderByRole, analytics_goals:defaultAnalyticsGoals, analytics_goals_by_scope:defaultAnalyticsGoalsByScope };
const ecoCapsule = { layout:'capsule', theme:'eco', color_mode:'light', text_scale:'default', schedule_font_style:'current', break_color_default:'auto', automatic_break_color:'neutral', break_icons:{}, automatic_break_color_initial:'neutral', automatic_break_color_history:[], automatic_break_color_overrides:{}, break_color_history:[], booking_card_density:'custom', show_phone:true, show_visit_number:true, show_client_type:true, show_client_labels:true, show_notes:true, ios_transitions:true, team_calendar_enabled:false, mobile_nav:defaultMobileNav, mobile_nav_by_role:defaultMobileNavByRole, view_order_by_role:defaultViewOrderByRole, analytics_goals:defaultAnalyticsGoals, analytics_goals_by_scope:defaultAnalyticsGoalsByScope };
const pendingLocalAppearance = displayPreferenceResolver.normalizeDisplayPreferencesRecord({ version:2, preferences:luxuryLinear, updated_at:200, pending:true }, true);
const staleRemoteAppearance = displayPreferenceResolver.normalizeDisplayPreferencesRecord({ ...ecoCapsule, version:2, updated_at:100 }, true);
assert.deepEqual(displayPreferenceResolver.resolveDisplayPreferenceRecords(pendingLocalAppearance, staleRemoteAppearance, 300).preferences, luxuryLinear, 'Обновление страницы заменяет новый локальный Luxury устаревшей темой аккаунта');
assert.equal(displayPreferenceResolver.resolveDisplayPreferenceRecords(pendingLocalAppearance, staleRemoteAppearance, 300).pending, true, 'Несохранённая тема не ставится на повторную синхронизацию');
const cleanLocalAppearance = displayPreferenceResolver.normalizeDisplayPreferencesRecord({ version:2, preferences:ecoCapsule, updated_at:100, pending:false }, true);
const newerRemoteAppearance = displayPreferenceResolver.normalizeDisplayPreferencesRecord({ ...luxuryLinear, version:2, updated_at:200 }, true);
assert.deepEqual(displayPreferenceResolver.resolveDisplayPreferenceRecords(cleanLocalAppearance, newerRemoteAppearance, 300).preferences, luxuryLinear, 'Более новая тема аккаунта не применяется на другом устройстве');
const legacyLocalAppearance = displayPreferenceResolver.normalizeDisplayPreferencesRecord(luxuryLinear, true);
const legacyRemoteAppearance = displayPreferenceResolver.normalizeDisplayPreferencesRecord(ecoCapsule, true);
const resolvedLegacyAppearance = displayPreferenceResolver.resolveDisplayPreferenceRecords(legacyLocalAppearance, legacyRemoteAppearance, 300);
assert.deepEqual(resolvedLegacyAppearance.preferences, luxuryLinear, 'Миграция старых настроек снова отдаёт приоритет устаревшей серверной теме');
assert.equal(resolvedLegacyAppearance.pending, true, 'Старые локальные настройки не переводятся в новую синхронизацию');
assert.match(provider, /pending: displayPreferencesPending/, 'Локальная тема не хранит признак незавершённой синхронизации');
assert.match(provider, /updated_at: displayPreferencesUpdatedAt/, 'Для темы не сохраняется время последнего изменения');
assert.match(provider, /window\.addEventListener\('online',[\s\S]*?queueDisplayPreferencesSync\(0\)/, 'Офлайн-изменение темы не отправляется после восстановления интернета');
assert.doesNotMatch(provider, /normalizeDisplayPreferences\(\{ \.\.\.displayPreferences, \.\.\.\(currentUser\.user_metadata\?\.provider_display_preferences/, 'Устаревшая тема аккаунта снова безусловно перезаписывает локальный выбор');
assert.match(styles, /data-provider-theme\] \.settings-check strong \{ color:var\(--theme-ink\); \}/, 'Основной текст настроек окрашен акцентом и теряет контраст');
assert.match(styles, /\.service-creator-dialog select:focus\s*\{[^}]*box-shadow:none/, 'Выбор длительности сохраняет лишнее двойное выделение');
assert.match(styles, /text-size-adjust:100%/, 'Мобильное масштабирование текста не стабилизировано');
assert.match(styles, /button,a,summary\s*\{[^}]*touch-action:manipulation/, 'Двойное нажатие может случайно увеличить страницу');
assert.match(styles, /\.provider-body \.ambient-right\s*\{[^}]*display:none/, 'Декоративная жёлтая область остаётся на мобильном');
assert.match(styles, /input,select,textarea\s*\{[^}]*font-size:16px!important/, 'Мобильные поля могут вызывать автоматическое увеличение');
assert.match(providerHtml, /id="scheduleDatePicker"[^>]*type="date"/, 'В расписании нет выбора даты через календарь');
assert.match(providerHtml, /data-date-shift="-1"[\s\S]*data-date-shift="1"/, 'В расписании нет навигации по выбранному периоду');
assert.match(providerHtml, /data-calendar-view="day"[\s\S]*data-calendar-view="week"[\s\S]*data-calendar-view="month"/, 'В расписании нет переключения дня, недели и месяца');
assert.match(providerHtml, /id="monthlyScheduleMonth"[^>]*type="month"[\s\S]*id="monthlyScheduleGrid"/, 'Рабочий график нельзя настроить по датам выбранного месяца');
assert.equal((providerHtml.match(/data-mobile-nav-slot/g) || []).length, 4, 'В настройках нельзя выбрать четыре вкладки мобильной панели');
assert.match(provider, /DEFAULT_MOBILE_NAV[\s\S]*?'messages'/, 'Сообщения не установлены в мобильной панели по умолчанию');
assert.match(providerHtml, /data-provider-panel="portfolio"/, 'В кабинете нет раздела портфолио');
assert.match(providerHtml, /id="portfolioSessions"[^>]*min="1"[^>]*max="999"/, 'Нельзя указать количество проведённых сеансов');
assert.match(providerHtml, /id="portfolioBeforeFile"[^>]*accept="image\/jpeg,image\/png,image\/webp"/, 'Нет выбора фотографии «До»');
assert.match(providerHtml, /id="portfolioAfterFile"[^>]*accept="image\/jpeg,image\/png,image\/webp"/, 'Нет выбора фотографии «После»');
assert.match(providerHtml, /id="portfolioConsent"/, 'Публикация не требует подтверждения согласия клиента');
assert.match(providerHtml, /class="schedule-title-line"[\s\S]*class="dashboard-summary"/, 'Сводка расписания не собрана с заголовком');
assert.match(providerHtml, /class="policy-grid"[\s\S]*class="field-with-unit"/, 'Правила записи не собраны в компактную сетку с единицами');
assert.match(providerHtml, /id="autoCompleteVisits"/, 'В настройках нет автоматического учёта завершённых визитов');
assert.match(providerHtml, /id="reportUnpaid"/, 'Статистика не показывает неоплаченные визиты отдельно');
assert.match(providerHtml, /data-report-period="week"[\s\S]*data-report-period="year"/, 'В статистике нет быстрых периодов за неделю и год');
assert.match(providerHtml, /id="reportCommandCenter"[\s\S]*id="reportHealthRing"[\s\S]*id="reportSmartActions"/, 'В статистике отсутствует центр управления бизнесом');
assert.match(providerHtml, /id="reportGoalsDialog"[\s\S]*id="reportGoalRevenue"[\s\S]*id="reportGoalCancellation"/, 'В статистике нельзя настроить цели бизнеса');
assert.match(providerHtml, /data-report-view="overview"[\s\S]*data-report-view="money"[\s\S]*data-report-view="clients"[\s\S]*data-report-view="team"/, 'Подробная статистика не разделена на минималистичные представления');
assert.match(providerHtml, /id="reportDataQuality"[\s\S]*id="reportForecastMethod"/, 'Нет объяснения качества данных и метода прогноза');
assert.match(providerHtml, /id="reportFunnel"[\s\S]*id="reportHeatmap"/, 'В статистике отсутствуют воронка и тепловая карта загрузки');
assert.match(provider, /function renderReportCommandCenter[\s\S]*function renderAnalytics/, 'Пульс бизнеса не рассчитывается из данных отчёта');
assert.match(provider, /renderReportFunnel\(items, completed\)[\s\S]*renderReportHeatmap\(items, range\)/, 'Путь записей и нормализованная карта загрузки не обновляются вместе со статистикой');
assert.match(provider, /availableComponents\.reduce[\s\S]*\/ totalWeight/, 'Пульс бизнеса не перенормирует веса доступных показателей');
assert.doesNotMatch(provider, /utilizationPercent === null \? 60/, 'Отсутствующая загрузка снова подменяется выдуманным нейтральным значением');
assert.match(provider, /data-report-action/, 'Рекомендации не используют безопасные типизированные действия');
assert.match(styles, /\.report-command-center[\s\S]*\.report-health>div[\s\S]*conic-gradient/, 'Визуальный центр статистики потерял оформление пульса бизнеса');
assert.match(provider, /function applyAutomaticVisitOutcomes/, 'Прошедшие визиты не отмечаются автоматически после рабочего дня');
assert.match(provider, /completion_source:'auto'/, 'Автоматическое завершение нельзя отличить от ручного');
assert.match(provider, /Будет учтён автоматически/, 'Карточка не объясняет автоматический учёт визита');
assert.match(provider, /const calculatedAmount = isPerMinuteBooking\(item\) \? bookedMinutes \* bookingMinuteRate\(item\) : bookingCalculatedValue\(item\)/, 'Автоматический визит не рассчитывает полную стоимость');
assert.match(provider, /amount_rub:paymentMethod === 'unpaid' \? 0 : calculatedAmount/, 'Автоматический визит не учитывает выбранный способ оплаты');
assert.match(provider, /Сохранено на устройстве · ожидает синхронизации/, 'Сбой сети не объясняет отложенную синхронизацию результата');
assert.match(provider, /method !== 'unpaid' && outcome\.visit_status === 'completed' && outcome\.completion_source === 'auto'/, 'Старая неоплата не исправляется при выбранном платном автоучёте');
assert.match(provider, /cash: 'Наличные'.*card: 'Карта'.*transfer: 'Перевод'/, 'Карточка не показывает фактический способ оплаты');
assert.match(provider, /function bookingSessionMarkup/, 'В карточке записи нет состава сеанса');
assert.match(provider, /const addons = items\.slice\(1\)/, 'Основная услуга повторно выводится в составе сеанса');
assert.match(provider, /booking-session-addons/, 'Дополнительные услуги не отделены от основной');
assert.match(provider, /data-edit-booking-session/, 'Состав конкретной записи нельзя изменить');
assert.match(provider, /addon \? `<label>Название<input data-session-title/, 'Произвольное название недоступно для дополнительной услуги');
assert.match(provider, /<input data-session-title type="hidden"/, 'Название основной услуги повторяется отдельным полем');
assert.match(provider, /Дополнительная услуга/, 'В состав нельзя добавить дополнительную услугу');
assert.match(provider, /function sessionConflict/, 'Дополнительная длительность не проверяется на пересечение');
assert.match(provider, /пересекаются со следующей записью/, 'Пользователь не получает понятного предупреждения о пересечении');
assert.match(provider, /function compactBookingColorPicker/, 'Большой выбор цвета не свёрнут в компактную строку');
assert.match(provider, /bookingSessionTotal\(item\)/, 'Итоговая сумма состава не используется в карточке и оплате');
assert.match(providerHtml, /id="reportCompletedValue"/, 'В статистике не показана стоимость состоявшихся визитов');
assert.match(providerHtml, /class="mobile-settings-shortcut"[\s\S]*data-provider-view="settings"[\s\S]*Оформление, правила и безопасность/, 'Полные настройки кабинета не вынесены в мобильные разделы');
for (const mobileView of ['bookings', 'clients', 'notifications', 'schedule', 'services', 'organization', 'portfolio', 'analytics', 'waitlist', 'settings']) assert.match(providerHtml, new RegExp(`class="mobile-more-grid"[\\s\\S]*data-provider-view="${mobileView}"`), `В мобильном меню нет раздела ${mobileView}`);
for (const group of ['Работа', 'Управление', 'Развитие', 'Система']) assert.match(providerHtml, new RegExp(`provider-nav-group-label">${group}`), `В боковом меню нет группы «${group}»`);
assert.match(providerHtml, /data-calendar-mode="team"[^>]*>Расписание команды</, 'Командный календарь не отличается по названию от управления сотрудниками');
assert.match(providerHtml, /data-provider-view="organization"[\s\S]*Организация/, 'Широкий раздел управления бизнесом должен называться «Организация»');
assert.match(providerHtml, /data-filter="day"[^>]*>Выбранный день<[\s\S]*data-filter="all"[^>]*>Все записи</, 'Фильтр записей по-прежнему дублирует название масштаба календаря');
// Check visibility behavior independently of whether DOM writes use a helper.
const journalButtonsStart = provider.indexOf('function updateJournalModeButtons(');
const journalButtonsEnd = provider.indexOf('\nfunction syncCompactScheduleOrder(', journalButtonsStart);
assert.ok(journalButtonsStart >= 0 && journalButtonsEnd > journalButtonsStart);
for (const team of [false, true]) for (const view of ['day', 'week', 'month'])
for (const mode of ['list', 'timeline']) for (const filter of ['day', 'all']) {
  const nodes = { '#scheduleViewLabel':{textContent:''}, '#scheduleMobileSummary':{hidden:false}, '.booking-filters':{hidden:false} };
  const toggles = [{hidden:false}, {hidden:false}];
  const buttons = ['list','timeline'].map(value => ({dataset:{journalMode:value},classList:{toggle(){}},setAttribute(){}}));
  const box = {teamCalendarController:{isTeamMode:team},calendarView:view,journalMode:mode,currentFilter:filter,
    $:selector=>nodes[selector], $$:selector=>selector==='[data-journal-mode]'?buttons:toggles};
  vm.runInNewContext(provider.slice(journalButtonsStart,journalButtonsEnd), box);
  box.updateJournalModeButtons();
  const hidden = team || view !== 'day';
  assert.equal(nodes['.booking-filters'].hidden, hidden || mode==='timeline', 'Day filters must match team/calendar/journal mode');
  assert.equal(nodes['#scheduleMobileSummary'].hidden, hidden || filter!=='day', 'Selected-day summary must match the current view');
  assert.ok(toggles.every(toggle=>toggle.hidden===hidden), 'Journal mode controls must be hidden outside the individual day');
}
assert.match(provider, /function providerViewFromLocation[\s\S]*searchParams\.set\('section', view\)[\s\S]*addEventListener\('popstate'/, 'Открытый раздел не восстанавливается через URL и кнопку «Назад»');
assert.match(providerHtml, /class="provider-section-nav" aria-label="Разделы организации"/, 'В разделе организации нет внутренней навигации');
assert.match(providerHtml, /class="provider-section-nav" aria-label="Навигация по настройкам"/, 'В длинном разделе настроек нет внутренней навигации');
assert.equal((providerHtml.match(/class="[^"]*provider-client-link[^"]*"/g) || []).length, 1, 'Старая ссылка не должна возвращаться в боковое меню; оставшийся editor удаляется handoff-модулем');
assert.match(providerHtml, /provider-client-link[^>]*target="_blank"[^>]*rel="noopener noreferrer"/, 'Страница клиента не открывается безопасно в новой вкладке');
assert.match(providerHtml, /id="openPrimeTime"[^>]*aria-label="Управлять профилем в Eldion"/, 'В дополнительных инструментах нет управления профилем Eldion');
assert.match(provider, /function buildProviderClientUrl[\s\S]*public_booking_enabled[\s\S]*searchParams\.set\('org', organization\.public_slug\)/, 'Ссылка на страницу клиента не учитывает выбранную организацию');
assert.match(providerHtml, /id="bookingSearch"[^>]*Имя, телефон или услуга/, 'В истории записей нет поиска');
assert.match(providerHtml, /id="bookingStatusFilter"[\s\S]*value="needs-result"[\s\S]*value="cancelled"/, 'В истории записей нет фильтра по статусу');
assert.match(provider, /function applyBookingQuery[\s\S]*bookingStatusClass\(item\)[\s\S]*client_phone[\s\S]*services\?\.name/, 'Поиск и фильтр записей не применяются к данным');
assert.match(provider, /function refreshProviderSectionDisclosure\(nav\)[\s\S]*setProviderSectionElementVisible\(element, active\)/, 'Внутренняя навигация не переключает минималистичные подразделы');
assert.match(provider, /function updateActiveSectionNavigation\(\) \{\s*return;\s*\}/, 'Прокрутка самопроизвольно меняет выбранный подраздел');
for (const parameter of ['date', 'range', 'records', 'journal']) assert.match(provider, new RegExp(`searchParams\\.set\\('${parameter}'`), `Контекст расписания не сохраняет параметр ${parameter}`);
assert.match(providerHtml, /data-provider-view="schedule"[^>]*>[\s\S]*?<span>Рабочие часы<\/span>/, 'Подпись рабочих часов в навигации снова стала неоднозначной');
assert.doesNotMatch(providerHtml, /id="(?:newBookingsBadge|clientsBadge|servicesBadge|teamBadge|portfolioBadge)"/, 'В боковом меню остались неинформативные общие и нулевые счётчики');
assert.match(styles, /calendar-overview-week \.calendar-overview-booking strong[\s\S]*-webkit-line-clamp:2/, 'Название записи в недельном календаре не получает две строки');
assert.match(styles, /Навигация и рабочие поверхности:[\s\S]*background-image:linear-gradient\(180deg,[^}]*!important;/, 'Внутренние поверхности Luxury не отделены от мраморного фона');
assert.match(provider, /const completedValue = completed\.reduce[\s\S]*bookingSessionTotal\(item\)/, 'Стоимость состоявшихся визитов считается без итогового состава сеанса');
assert.match(provider, /block \|\| !displayPreferences\.show_phone \|\| !item\.client_phone[\s\S]*timeline-client-phone/, 'Телефон во временной шкале не зависит от настройки видимости');
assert.match(readFileSync(join(root, 'provider-schedule-type.css'), 'utf8'), /\.timeline-client-phone\s*\{\s*display:none!important;/, 'Телефон не скрыт на мобильной временной шкале');
assert.match(provider, /function timelineServiceNameMarkup/, 'Название услуги нельзя адаптировать для мобильной карточки');
assert.match(provider, /timeline-service-variant/, 'Уточнение услуги не отделено от основной части названия');
assert.match(styles, /timeline-booking-copy\s*\{\s*display:contents/, 'Мобильная карточка не отдаёт названию всю доступную ширину');
assert.match(styles, /timeline-service-variant\s*\{\s*display:none/, 'На мобильном экране второстепенное уточнение продолжает сокращать основное название');
assert.match(styles, /-webkit-line-clamp:2/, 'Длинное основное название услуги не может занять две строки');
assert.match(styles, /timeline-booking:not\(\.compact\):not\(\.minute-only\) \.timeline-client-duration\s*\{\s*display:none!important/, 'На мобильном экране второстепенная длительность продолжает занимать место телефона');
assert.match(styles, /data-provider-theme="luxury"\][^}]*\.timeline-booking-status\s*\{[^}]*border:1px solid #8f6c32;[^}]*background:rgba\(38,28,13,\.96\);[^}]*color:#e7bd65!important;/, 'Метки состояния мобильной записи Luxury выбиваются из золотой темы');
assert.match(providerHtml, /<details class="panel settings-card account-settings-card">/, 'Смена пароля не свёрнута в дополнительный раздел');
assert.match(provider, /class="service-more"/, 'Повторяющиеся действия услуги не убраны в компактное меню');
assert.match(styles, /timeline-booking\.status-confirmed \.timeline-booking-status[\s\S]*display:none/, 'Подтверждённые записи продолжают показывать повторяющийся статус');
assert.match(provider, /statusClass === 'visited'[\s\S]*timeline-booking-status-icon[\s\S]*uiIcon\('check'\)/, 'Состоявшиеся записи в журнале не заменяют длинный статус компактной галочкой');
assert.match(provider, /<span class="sr-only">Статус: \$\{escapeHtml\(statusText\)\}<\/span>/, 'Текст статуса состоявшейся записи недоступен для экранного диктора');
assert.match(styles, /timeline-booking-status\.timeline-booking-status-icon \{ display:grid;[^}]*width:24px; height:24px;/, 'Галочка статуса не оформлена как компактный индикатор');
assert.match(styles, /provider-body \.schedule-date-picker input \{ height:25px; margin:0;/, 'Поле календаря не выровнено с подписью и иконкой');
assert.match(styles, /timeline-booking\.status-needs-result \{ border-color:#c8d8ed; background:#eef4fb;/, 'Записи, ожидающие результата, не выделены цветом');
assert.match(styles, /provider-body \.timeline-booking-copy strong \{ font-size:14px;/, 'Название записи осталось слишком мелким');
assert.match(provider, /const mobileTimeline = window\.matchMedia\('\(max-width: 760px\)'\)\.matches;[\s\S]*?hourHeight = window\.PrimeTimeScheduleGrid\?\.height\(items, mobileTimeline\) \|\| \(mobileTimeline \? 75 : 76\)/, 'Масштаб не подключён ко всей временной шкале');
assert.match(provider, /mobileTimeline && duration < 30 \? Math\.max\(24, naturalHeight - 4\)/, 'Короткие записи не сохраняют реальную высоту выбранного масштаба');
assert.match(provider, /minuteOnly \? \(mobileTimeline \? 44 : 40\)/, 'Одноминутная запись снова получает слишком низкую карточку');
assert.match(styles, /timeline-booking-time \{ display:flex; align-self:center; align-items:baseline;/, 'Интервал записи не выровнен по центру карточки');
assert.match(styles, /timeline-booking-time small \{[^}]*font:inherit; font-weight:950;[^}]*opacity:1;/, 'Время окончания визуально отличается от времени начала');
assert.match(styles, /timeline-booking-copy \{ align-self:center; \}/, 'Текст записи не выровнен по центру карточки');
assert.match(styles, /provider-body \.timeline-booking\.compact \{ grid-template-columns:88px minmax\(0,1fr\); padding:4px 14px; \}/, 'У короткой записи снова слишком большие вертикальные отступы');
assert.match(styles, /timeline-booking\.minute-only \{[^}]*grid-template-columns:minmax\(0,1fr\);[^}]*place-items:center stretch;/, 'Время и название одноминутной записи не собраны в одну строку');
assert.match(styles, /timeline-booking\.minute-only \.timeline-booking-minute-copy \{[^}]*text-align:left;/, 'Название одноминутной записи не выровнено как у остальных записей');
assert.match(provider, /timeline-booking-minute-time[^`]*?\$\{timeRangeMarkup\}[^`]*?\$\{serviceTitleMarkup\}/, 'Время, название и длительность одноминутной записи не собраны в одну строку');
assert.match(styles, /Одноминутная запись остаётся одной строкой[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important;[\s\S]*?timeline-booking\.minute-only \.timeline-booking-minute-copy \{[\s\S]*?position:static!important;[\s\S]*?transform:none!important;[\s\S]*?timeline-booking-minute-time \{[\s\S]*?display:inline!important;/, 'Мобильная тема снова накладывает время на название одноминутной записи');
assert.match(styles, /timeline-booking-time \{[^}]*font-variant-numeric:tabular-nums;/, 'Цифры интервала записи не имеют одинаковую ширину');
assert.match(provider, /timeline-hour timeline-half-hour[\s\S]*:30/, 'На шкале расписания нет получасовых отметок');
assert.match(styles, /timeline-hour \{[^}]*font-size:12px;/, 'Полные часы на шкале остались слишком мелкими');
assert.match(styles, /timeline-hour\.timeline-half-hour[\s\S]*font-size:10px;/, 'Получасовые отметки остались слишком мелкими');
assert.match(styles, /top:var\(--half-hour-offset\)/, 'Получасовая линия не синхронизирована с масштабом расписания');
assert.match(provider, /compactBookingColorPicker\('newBookingColor'/, 'В новой записи нельзя выбрать цвет');
assert.match(providerHtml, /id="mobileNewBookingButton"[^>]*aria-label="Создать запись"/, 'На телефоне нет постоянной быстрой кнопки создания записи');
assert.match(providerHtml, /<dialog class="provider-confirm-dialog" id="providerConfirmDialog"[^>]*aria-labelledby="providerConfirmTitle"[^>]*aria-describedby="providerConfirmMessage"/, 'Удаление записи не использует собственное доступное окно подтверждения');
assert.match(provider, /function requestProviderConfirmation[\s\S]*returnValue === 'confirm'[\s\S]*dialog\.showModal\(\)/, 'Собственное подтверждение удаления не возвращает результат диалога');
assert.match(provider, /const confirmed = await requestProviderConfirmation\([\s\S]*confirmLabel:'Удалить'[\s\S]*if \(!confirmed\) return;/, 'Удаление записи по-прежнему использует верхнее системное подтверждение браузера');
assert.match(styles, /\.provider-confirm-dialog \{[^}]*position:fixed;[^}]*inset:0;[^}]*margin:auto;/, 'Окно подтверждения удаления не закреплено по центру экрана');
assert.match(provider, /#mobileNewBookingButton[\s\S]*openNewBookingSheet\('', \{ date:selectedDate, historical:selectedDate < businessTodayIso\(\) \}\)/, 'Мобильная быстрая кнопка не открывает форму для выбранной даты');
assert.match(provider, /mobileCreate\.hidden = !\['bookings', 'clients'\]\.includes\(view\)/, 'Кнопка создания записи перекрывает разделы, где она не нужна');
assert.match(providerHtml, /id="clientQuickRepeat"[^>]*data-quick-repeat-client[^>]*>[\s\S]*?<span>Записать клиента<\/span><\/button>/, 'В карточке клиента нет быстрого повторения записи');
assert.match(provider, /function openQuickRepeatForClient[\s\S]*serviceId:previousBooking\.service_id/, 'Быстрое повторение не подставляет последнюю доступную услугу клиента');
assert.match(provider, /<details class="new-booking-advanced"[^>]*>[\s\S]*sr-only">Заметка<\/span><textarea[\s\S]*compactBookingColorPicker\('newBookingColor'[\s\S]*newBookingRecurrence/, 'Необязательные поля новой записи не собраны в компактный раскрывающийся блок');
assert.doesNotMatch(provider, /<details class="new-booking-advanced"[^>]*\sopen(?:\s|>)/, 'Необязательные поля новой записи раскрыты по умолчанию');
assert.match(provider, /function focusCreatedBooking[\s\S]*scrollIntoView[\s\S]*booking-created-highlight/, 'После создания запись не выделяется и не показывается в журнале');
assert.match(providerHtml, /id="offlineBookingQueuePanel"[\s\S]*id="retryOfflineBookings"[\s\S]*id="offlineBookingQueueList"/, 'В кабинете нет очереди отложенных офлайн-записей');
assert.match(providerHtml, /Сохранено на устройстве[\s\S]*Как это работает/, 'Офлайн-очередь не объясняет автоматическую отправку компактно');
assert.match(provider, /function showOfflineBookingCompletion[\s\S]*bookingCreationConfirmed[\s\S]*Уведомление клиенту не отправлено — Telegram не подключён/, 'Подтверждение синхронизированной записи не защищено от повторного показа или не отделяет Telegram-статус');
assert.match(provider, /function renderOfflineBookingQueue[\s\S]*offline-booking-item is-created[\s\S]*Запись создана[\s\S]*data-dismiss-offline-booking-completion/, 'Успех синхронизации не заменяет ту же строку офлайн-очереди');
assert.match(provider, /Когда интернет вернётся, Eldion Pro проверит выбранное время и создаст запись[\s\S]*Ожидает подключения/, 'Ожидающая офлайн-запись не объясняет один раз безопасную серверную проверку');
assert.match(provider, /function openAnotherOfflineBooking[\s\S]*openNewBookingSheet\('', \{ clientName:completion\.client, clientPhone:completion\.clientPhone \}\)/, 'Повторное создание не открывает существующую форму с тем же клиентом');
assert.doesNotMatch(provider.match(/function showOfflineBookingCompletion[\s\S]*?\r?\n}/)?.[0] || '', /setTimeout/, 'Карточка успеха исчезает раньше, чем пользователь успевает выбрать следующее действие');
assert.match(provider, /function showOfflineBookingCompletion[\s\S]*renderBookingData\(\);\s*renderOfflineBookingQueue\(\);/, 'Подтверждение офлайн-записи может появиться раньше самой записи в расписании');
assert.match(provider, /offline-bookings-v1/, 'Офлайн-записи не изолированы в отдельной версионированной очереди');
assert.match(provider, /const OFFLINE_BOOKING_MAX_AGE = 7 \* 24 \* 60 \* 60 \* 1000/, 'Отложенные записи хранятся на устройстве без ограничения срока');
assert.match(provider, /function canQueueOfflineBooking\(\)[\s\S]*offlineBookingInputsReady[\s\S]*offlineBookingSnapshotFresh\(\)[\s\S]*ownServices\.some\(item => item\.active\)/, 'Офлайн-запись разрешена без полного свежего кэша и доступной услуги');
assert.match(provider, /async function saveOfflineBookingQueue[\s\S]*!reliability\?\.put[\s\S]*sessionIsCurrent\(userId, generation\)[\s\S]*reliability\.get\(key\)/, 'Очередь может сообщить о сохранении без IndexedDB, read-back или защиты сессии');
const offlineQueueSaveSource = provider.match(/async function saveOfflineBookingQueue[\s\S]*?\r?\n}\r?\nasync function loadOfflineBookingQueue/)?.[0] || '';
assert.ok(offlineQueueSaveSource, 'Не удалось извлечь сохранение офлайн-очереди для проверки');
assert.doesNotMatch(offlineQueueSaveSource, /reliability\.remove/, 'Устаревшее сохранение может удалить действующую очередь после смены сессии');
assert.match(provider, /async function clearProviderDeviceData[\s\S]*!preserveOfflineBookings[\s\S]*await offlineBookingSavePromise\.catch[\s\S]*remove\?\.\(offlineBookingQueueKey\(userId\)\)/, 'Очистка может завершиться раньше незаконченного сохранения офлайн-очереди');
assert.match(provider, /async function loadOfflineBookingQueue[\s\S]*const nextQueue =[\s\S]*if \(!sessionIsCurrent\(userId, generation\)\) return \[\];[\s\S]*offlineBookingQueue = nextQueue/, 'Устаревшее чтение IndexedDB может показать очередь другого аккаунта');
assert.match(provider, /async function hydrateOfflineBookingInputs[\s\S]*readProviderCache\('services'[\s\S]*readProviderCache\('schedule'[\s\S]*readProviderCache\('days-off'[\s\S]*offlineBookingInputsReady = true/, 'После холодного офлайн-запуска не восстанавливаются услуги, график и исключения');
assert.match(provider, /async function flushOfflineBookings[\s\S]*item\.status = 'syncing'[\s\S]*db\.rpc\('book_appointment', \{ p_request_id:item\.id[\s\S]*slot_unavailable[\s\S]*item\.status = 'conflict'/, 'Отложенная запись не имеет атомарной проверки, идемпотентности или явного конфликта');
assert.match(provider, /const existing = queuedBookingMatch\(item\);\s*if \(item\.status === 'notification_pending' && item\.step === 'unsent'\)[\s\S]*?item\.serverBookingId === existing\.id[\s\S]*?finalizeQueuedBooking\(item, existing, userId, generation, mark, current, true\);[\s\S]*?if \(existing \|\| item\.serverBookingId[\s\S]*?await mark\([^\n]+\);\s*continue;/, 'Найденная запись требует сверки без повторных записей полей. Отдельно допустимо только заведомо неотправленное подтверждение');
assert.match(provider, /item\.status = 'server_check_pending'[\s\S]*item\?\.status === 'server_check_pending'/, 'Неоднозначный результат сервера можно ошибочно удалить как несозданную запись');
assert.match(provider, /function queuedBookingMatch[\s\S]*booking\.request_id[\s\S]*=== item\.id/, 'Потерянный ответ сервера может привести к дублю записи');
assert.match(provider, /finalizeQueuedBooking[\s\S]*deliverTelegramClientNotification[\s\S]*notification\.retryable[\s\S]*item\.status = 'notification_pending'[\s\S]*offlineBookingQueue = offlineBookingQueue\.filter/, 'Временная ошибка уведомления клиента не оставляется для повтора');
assert.match(provider, /function stageOfflineBookingProviderNotice[\s\S]*Отложенная запись создана[\s\S]*Отложенная запись не создана/, 'Исполнитель не получает раздельный результат успешной и неуспешной офлайн-записи');
assert.match(provider, /function deliverOfflineBookingProviderNotice[\s\S]*recordConnectionEvent[\s\S]*showProviderSystemNotification/, 'Результат офлайн-записи не сохраняется в журнале или не показывается системным уведомлением');
assert.match(provider, /providerNoticeKey[\s\S]*saveOfflineBookingQueue/, 'Уведомление исполнителю может повторяться при каждом цикле синхронизации');
assert.match(provider, /slot_unavailable[\s\S]*stageOfflineBookingProviderNotice\(item, 'conflict'\)[\s\S]*deliverOfflineBookingProviderNotice/, 'Исполнитель не узнает, что отложенная запись столкнулась с занятым временем');
assert.match(provider, /showProviderSystemNotification[\s\S]*Notification\.permission !== 'granted'[\s\S]*tag:`minuta-\$\{safeKey\}`[\s\S]*renotify:false/, 'Системные уведомления исполнителю не защищены разрешением или дедупликацией');
assert.match(serviceWorker, /event\.notification\.data\?\.view[\s\S]*postMessage\(\{ type:'open-provider-view', view \}\)/, 'Нажатие на системное уведомление не открывает нужный раздел кабинета');
assert.match(provider, /window\.addEventListener\('online',[\s\S]*synchronizeProvider\(\)[\s\S]*flushOfflineBookings\(\)/, 'Офлайн-очередь не отправляется после восстановления связи');
assert.match(provider, /clearProviderDeviceData[\s\S]*removePrefix\(`provider:\$\{userId\}:`\)[\s\S]*remove\?\.\(offlineBookingQueueKey\(userId\)\)/, 'Локальные записи клиентов не очищаются при явном выходе');
assert.match(provider, /onAuthStateChange[\s\S]*session\.user\.id === currentUser\?\.id[\s\S]*currentUser = session\.user;[\s\S]*return;/, 'Обновление auth-токена перезапускает очередь и создаёт гонку сохранения');
assert.match(provider, /data-edit-offline-booking[\s\S]*Исправить запись[\s\S]*queueOfflineBooking/, 'Конфликтную офлайн-запись нельзя исправить без удаления');
assert.match(styles, /\.provider-mobile-create \{ position:fixed;[\s\S]*bottom:calc\(82px \+ env\(safe-area-inset-bottom\)\)/, 'Мобильная кнопка создания записи не закреплена над нижней навигацией');
assert.match(styles, /\.booking-created-highlight \{ animation:booking-created-highlight/, 'Созданная запись не получает краткую визуальную подсветку');
assert.match(provider, /bookingColorPicker\('editBookingColor'/, 'При изменении записи нельзя выбрать цвет');
assert.match(provider, /data-booking-color-id/, 'Цвет существующей записи нельзя изменить из карточки');
assert.match(styles, /color-lavender[\s\S]*background:#f2edfa/, 'Палитра нежных цветов не оформлена');
for (const [key, label] of [['sage','Шалфей'], ['teal','Бирюза'], ['amber','Янтарь'], ['cocoa','Какао'], ['graphite','Графит']]) {
  assert.match(provider, new RegExp(`${key}:'${label}'`), `В палитре нет цвета «${label}»`);
  assert.match(styles, new RegExp(`booking-color-option\\.color-${key}`), `Нет образца цвета «${label}»`);
  assert.match(styles, new RegExp(`provider-booking:not\\(\\.status-cancelled\\)\\.color-${key}`), `Карточка записи не поддерживает цвет «${label}»`);
}
assert.match(styles, /booking-color-options \{[^}]*grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/, 'Палитра не заполняет два аккуратных ряда по шесть цветов');
assert.match(provider, /pendingBookingColors\.add\(id\)[\s\S]*db\.rpc\('set_booking_color'[^]*pendingBookingColors\.delete\(id\)/, 'Новый цвет теряется при временной ошибке сервера');
assert.match(provider, /if \(!pendingBookingColors\.has\(item\.id\)\) bookingColors\.set/, 'Сервер может затереть ещё не синхронизированный цвет');
assert.match(provider, /\$\{mobileBadgeMarkup\}\$\{block \? `<strong>\$\{serviceTitleMarkup\}<\/strong>\$\{timelineClientRow\}` : `\$\{timelineClientRow\}<strong>\$\{serviceTitleMarkup\}<\/strong>`\}\$\{desktopBadgeMarkup\}\$\{renderedNote\}/, 'Метка клиента и порядок строк записи нарушены');
assert.match(styles, /timeline-booking \.client-badges \{ position:absolute;[^}]*transform:translateY\(-50%\)/, 'Метки клиента не вынесены из потока карточки');
assert.match(styles, /@media \(min-width:761px\)[\s\S]*?timeline-booking-copy \{ position:static; \}[\s\S]*?timeline-booking \.client-badges:not\(\.with-labels\)[\s\S]*?right:14px;[\s\S]*?transform:translateY\(-50%\)/, 'Метки клиентов на большом экране снова выравниваются относительно текста, а не карточки');
assert.match(styles, /timeline-booking\.compact \.client-badges:not\(\.with-labels\) \.client-badge \{[\s\S]*?width:30px;[\s\S]*?height:30px;/, 'Метки снова не помещаются в короткую запись');

const worker = readFileSync(join(root, 'sw.js'), 'utf8');
assert.match(worker, new RegExp(`CACHE_PREFIX.*massage-izhevsk-`), 'Service Worker не использует собственный префикс кэша');
assert.match(worker, new RegExp(`v${version}`), 'Версия Service Worker не совпадает');
for (const asset of ['styles.css', 'config.js', 'reliability.js', 'organization.js', 'team-calendar.js', 'provider.js']) {
  const assetVersion = referencedVersion(providerHtml, asset);
  assert.ok(assetVersion, `Кабинет не подключает версионированный ${asset}`);
  assert.match(worker, new RegExp(`${asset.replaceAll('.', '\\.')}\\?v=${assetVersion}`), `Service Worker не кэширует версию ${asset} из HTML`);
}
assert.match(worker, /'\.\/ui-icons\.svg',/, 'Service Worker не кэширует URL иконок без query для офлайн-страниц');
assert.match(worker, /event\.request\.mode === 'navigate'/, 'Навигация не отделена от статических ресурсов');
assert.match(worker, /key\.startsWith\(CACHE_PREFIX\)/, 'Service Worker может удалить чужие кэши');
assert.match(worker, /safeCachePut\(shell, response\.clone\(\)\)/, 'Навигация может сохранить секретные параметры вместо безопасного адреса оболочки');

assert.doesNotMatch(app, /minuta-last-booking-url/, 'Секретная ссылка сохраняется в localStorage');
assert.match(app, /validateCurrentSelection/, 'Выбранное время не перепроверяется после восстановления связи');
assert.match(app, /p_request_id: attempt\.requestId/, 'Запись создаётся без идентификатора идемпотентности');
assert.match(app, /Проверить результат/, 'После неопределённого ответа нельзя безопасно проверить результат');
assert.match(app, /bookingFingerprint/, 'Изменение параметров не отделяет новую попытку записи от повтора');
assert.match(app, /sessionStorage\.setItem\(BOOKING_ATTEMPT_KEY/, 'Повтор после перезагрузки страницы теряет идентификатор запроса');
assert.doesNotMatch(app, /sessionStorage\.setItem\([^\n]*(?:clientName|clientPhone)/, 'Персональные данные попадают в sessionStorage');
assert.match(app, /loadPublicPortfolio/, 'Публичное портфолио не загружается');
assert.match(app, /createSignedUrl\(photo\.storage_path/, 'Публичные фотографии не используют временные ссылки');
assert.match(app, /После \$\{count\} \$\{word\}/, 'Количество сеансов не выводится на фотографии «После»');
assert.match(app, /function contactFormIsComplete\(\)/, 'Кнопка подтверждения не зависит от полноты контактов');
assert.match(app, /phoneDigits\.length === 11/, 'Номер телефона не проверяется полностью до активации кнопки');
assert.match(app, /Boolean\(\$\('#dataConsent'\)\?\.checked\)/, 'Кнопка подтверждения не учитывает согласие клиента');
assert.match(app, /availabilityServiceId === state\.serviceId/, 'При возврате к времени выбранный слот загружается заново и может потеряться');
assert.doesNotMatch(app, /firstAvailable/, 'Расписание всё ещё молча переключает клиента на другую дату');
assert.match(app, /data-suggested-date/, 'Нет однокнопочной подсказки ближайшего времени');
assert.match(app, /Сегодня мест нет/, 'Подсказка не объясняет отсутствие мест сегодня');
assert.match(app, /Выбрать \$\{escapeHtml\(dateText\)\}, \$\{escapeHtml\(nearestTime\)\}/, 'Подсказка ближайшего времени не содержит точных даты и времени действия');
assert.match(app, /join_booking_waitlist/, 'Клиент не может оставить заявку в листе ожидания');
assert.doesNotMatch(app, /(?:^|\n)\s*loadPublicPortfolio\(\);/m, 'Портфолио отвлекает клиента во время записи');
assert.doesNotMatch(app, /· нельзя начать/, 'Серые интервалы перегружены повторяющейся подписью');
assert.match(app, /недоступно для начала: весь интервал должен быть свободен/, 'Недоступность интервала не объясняется средствам доступности');
assert.match(app, /весь интервал должен быть свободен/, 'Клиенту не объясняется правило для продолжительной услуги');
assert.match(app, /duration <= 60[\s\S]*?'занято'[\s\S]*?'нет окна'/, 'Недоступные часы не получают короткую подпись по длительности услуги');
assert.match(app, /requestAnimationFrame\(\(\) => bookingCard\?\.scrollIntoView/, 'Переход между шагами прокручивается только после загрузки данных');
assert.match(app, /if \(state\.serviceId\) void showStep\(2\)/, 'После явного выбора услуги клиенту приходится отдельно переходить к выбору времени');
assert.match(app, /if \(time && !time\.disabled\)[^\n]*void showStep\(3\)/, 'После выбора времени клиенту приходится отдельно переходить к контактам');
assert.match(app, /previousServiceId[\s\S]*?\? \(locationServices\.some[\s\S]*?: ''[\s\S]*?: '';/, 'Новая запись по-прежнему молча выбирает первую услугу');
assert.match(app, /function successDetailsMarkup\(service, performer, dateLabel, range\)/, 'Экран успеха не использует структурированную сводку записи');
const clientHtml = readFileSync(join(root, 'index.html'), 'utf8');
assert.match(clientHtml, /class="success-appointment"/, 'Детали успешной записи не собраны в компактный блок');
assert.match(clientHtml, /class="success-actions"/, 'Действия успешной записи не собраны по приоритету');
assert.match(clientHtml, /id="saveSuccessCalendar"[\s\S]*Сохранить в календарь/, 'После создания записи нет кнопки сохранения в календарь');
assert.match(app, /function androidCalendarIntent\(event\)/, 'Экран успешной записи не открывает календарь Android');
assert.match(app, /function openCalendarFile\(file = successCalendarFile\(\)\)/, 'Экран успешной записи не открывает календарный файл на iPhone');
assert.match(clientHtml, />Управлять записью</, 'Ссылка на управление записью названа непонятно');
assert.doesNotMatch(clientHtml, /copyManageBooking|Скопировать ссылку/, 'На экране успеха осталось лишнее действие копирования ссылки');
assert.match(clientHtml, /id="telegramConnect"[^>]*type="button"/, 'Telegram-подключение должно оставаться действием внутри сайта');
assert.match(clientHtml, /Подключить Telegram/, 'Telegram-действие названо непонятно');
assert.match(clientHtml, /запускать бота не нужно/, 'Клиента всё ещё просят запускать Telegram-бота');
assert.match(app, /MinutaTelegramAuth\?\.prepare/, 'Экран успеха не запускает Telegram-авторизацию на сайте');

const timeRangeFunctionSource = app.match(/function timeRange\(time, duration\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(timeRangeFunctionSource, 'Не удалось извлечь расчёт интервала услуги');
const calculateTimeRange = Function(`${timeRangeFunctionSource}; return timeRange;`)();
assert.equal(calculateTimeRange('11:00', 120), '11:00–13:00', 'Двухчасовой сеанс с 11:00 должен заканчиваться в 13:00');
assert.equal(calculateTimeRange('12:00', 120), '12:00–14:00', 'Альтернативное начало в 12:00 должно проверять интервал до 14:00');

const suggestionFunctionSource = app.match(/function renderAvailabilitySuggestion\(times\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(suggestionFunctionSource, 'Не удалось извлечь умную подсказку для проверки');
const suggestionHolder = { hidden: true, innerHTML: '' };
const suggestionDates = [
  { iso: '2026-09-01', weekday: 'вт', label: '1 сентября' },
  { iso: '2026-09-02', weekday: 'ср', label: '2 сентября' }
];
const renderSuggestion = Function('state', 'dates', 'holder', `const $ = () => holder; const escapeHtml = value => String(value); const availableBusinessTimes = (_date, times) => times; const businessClock = () => ({ date:state.date }); ${suggestionFunctionSource}; return renderAvailabilitySuggestion([]);`);
assert.equal(renderSuggestion({ loadingAvailability: false, date: '2026-09-01', availability: new Map([['2026-09-01', []], ['2026-09-02', ['12:00']]]) }, suggestionDates, suggestionHolder), true, 'Подсказка не находит ближайшее окно');
assert.match(suggestionHolder.innerHTML, /Сегодня мест нет[\s\S]*завтра, 12:00[\s\S]*data-suggested-date="2026-09-02"/, 'Подсказка не ведёт одним кликом на ближайшее время');

const index = readFileSync(join(root, 'index.html'), 'utf8');
const bookingHtml = readFileSync(join(root, 'booking.html'), 'utf8');
assert.match(index, /id="portfolioSection"/, 'На публичной странице нет раздела портфолио');
assert.match(index, /Услуга[\s\S]*Время[\s\S]*Контакты/, 'На форме нет понятного прогресса из трёх этапов');
assert.match(index, /id="submitBooking"[^>]*disabled/, 'Кнопка подтверждения активна до корректных контактов');
assert.match(index, /id="availabilityHint"/, 'В форме нет места для подсказки ближайшего времени');
assert.match(index, /id="waitlistCta"[\s\S]*id="waitlistDialog"/, 'В форме нет листа ожидания');
assert.match(index, /id="durationNote"/, 'В форме нет пояснения длительности выбранного интервала');
assert.doesNotMatch(index, /id="successCode"/, 'Технический номер показывается клиенту после записи');
assert.doesNotMatch(bookingHtml, /id="manageCode"|Номер записи/, 'Технический номер показывается на странице управления записью');
assert.match(index, /class="booking-footer"[\s\S]*provider\.html/, 'Исполнитель потерял доступ к своему кабинету');
assert.match(index, /href="my-bookings\.html"[\s\S]*Мои записи/, 'На странице записи нет отдельной кнопки «Мои записи»');
assert.doesNotMatch(index, /id="clientAccessResult"/, 'Личный код больше не показывается после записи');
assert.match(index, /id="myBookingsSuccess"/, 'После записи должен оставаться переход в «Мои записи»');
const clientHeader = index.match(/<header class="site-header booking-client-header">[\s\S]*?<\/header>/)?.[0] || '';
assert.doesNotMatch(clientHeader, /provider-link|provider\.html/, 'Вход исполнителя снова отвлекает клиента в шапке');
assert.ok(existsSync(join(root, 'ui-icons.svg')), 'Единый набор иконок отсутствует');
assert.match(index, /ui-icons\.svg#icon-/, 'Клиентская форма не использует новые иконки');
assert.match(providerHtml, /ui-icons\.svg#icon-(?:grid|users|bell|chart)/, 'Навигация кабинета не использует новые иконки');
assert.match(provider, /function uiIcon\(name/, 'Динамические элементы кабинета не используют единый набор иконок');

const booking = readFileSync(join(root, 'booking.js'), 'utf8');
assert.match(booking, /booking\.html#token=/, 'Токен управления не переносится из query-параметра во fragment');
assert.match(booking, /loadBooking\(\{ silent: true \}\)/, 'Не проверяется результат неопределённой операции');
assert.match(booking, /get_booking_management/, 'Клиент не получает серверные правила отмены и переноса');
assert.match(booking, /cancel_too_late/, 'Клиентский интерфейс не обрабатывает срок отмены');
assert.match(booking, /confirm_booking_by_token/, 'Клиент не может подтвердить визит');

const waitlist = readFileSync(join(root, 'waitlist.js'), 'utf8');
assert.match(waitlist, /get_waitlist_request/, 'Страница листа ожидания не загружает заявку');
assert.match(waitlist, /cancel_waitlist_request/, 'Клиент не может отменить заявку листа ожидания');
assert.match(provider, /booking_waitlist_requests/, 'Кабинет не загружает лист ожидания');
assert.match(provider, /set_waitlist_request_status/, 'Кабинет не меняет статус заявки листа ожидания');

const waitlistMigration = readFileSync(join(root, 'supabase-migration-v58.sql'), 'utf8');
assert.match(waitlistMigration, /create table if not exists public\.booking_waitlist_requests/, 'Нет серверной таблицы листа ожидания');
assert.match(waitlistMigration, /confirm_booking_by_token/, 'Нет серверного подтверждения визита клиентом');
assert.match(bookingHtml, /id="addAppleCalendar"[\s\S]*id="addAndroidCalendar"/, 'Нет отдельных вариантов календаря для iPhone и Android');
assert.match(booking, /new File\([\s\S]*type: 'text\/calendar'/, 'Для телефонов не создаётся календарный файл');
assert.match(booking, /intent:\/\/com\.android\.calendar\/events/, 'Android не открывает установленное приложение календаря');
assert.match(booking, /S\.browser_fallback_url=/, 'Для Android нет резервного перехода в календарь Google');
assert.doesNotMatch(booking, /link\.download = file\.name/, 'iPhone по-прежнему принудительно скачивает календарный файл');
assert.match(booking, /typeof dialog\.showModal !== 'function'/, 'Старые мобильные браузеры не получают запасной календарный файл');
assert.doesNotMatch(booking, /controllerchange[\s\S]*location\.reload/, 'Обновление Service Worker перезагружает страницу вместо открытия календаря');
assert.match(siteUpdate, /Доступно обновление интерфейса[\s\S]*Обновить страницу[\s\S]*button\.addEventListener\('click', \(\) => \{\s*if \(hasVisibleEdits\(\) && !window\.confirm\('При обновлении страницы несохранённые изменения пропадут\. Обновить сейчас\?'\)\) return;\s*location\.reload\(\);\s*\}\)/, 'Обновление интерфейса не предлагает безопасную ручную перезагрузку с сохранением черновика при отказе');
assert.match(siteUpdate, /window\.addEventListener\('load', \(\) => checkForUpdate\(\{ force:true \}\)/, 'При открытии страницы не запускается немедленная проверка обновления');

const migration = readFileSync(join(root, 'supabase-migration-v41.sql'), 'utf8');
assert.match(migration, /create table if not exists public\.booking_policies/, 'Нет серверного хранения правил записи');
assert.match(migration, /reschedule_limit_reached/, 'Лимит переносов не проверяется сервером');
assert.match(migration, /cancel_too_late/, 'Срок отмены не проверяется сервером');
assert.match(migration, /payment_url_template/, 'Предоплата не подключена к правилам записи');

const durationMigration = readFileSync(join(root, 'supabase-migration-v57.sql'), 'utf8');
assert.match(durationMigration, /duration_minutes >= 1/, 'Сервер не разрешает поминутные услуги');
assert.match(durationMigration, /actual_duration_minutes/, 'Фактическое время поминутной услуги не сохраняется');
assert.match(providerHtml, /option value="1">1 мин \(цена за минуту\)/, 'В создании услуги нет поминутного тарифа');
assert.match(provider, /actualMinutes \* bookingMinuteRate\(item\)/, 'Итог поминутной услуги не рассчитывается');
assert.match(provider, /if \(amount\) amount\.value = \$\('#outcomePaymentMethod'\)\?\.value === 'unpaid' \? '0' : String\(total\)/, 'Полученная сумма не обновляется при изменении фактического времени и способа оплаты');
assert.match(provider, /hint\.textContent = unpaid \? 'Получено 0 ₽\./, 'Неоплаченный визит не объясняет нулевую полученную сумму');

const idempotencyMigration = readFileSync(join(root, 'supabase-migration-v43.sql'), 'utf8');
assert.match(idempotencyMigration, /add column if not exists request_id uuid/, 'В записях нет идентификатора идемпотентности');
assert.match(idempotencyMigration, /create unique index if not exists idx_bookings_request_id/, 'Идентификатор идемпотентности не защищён уникальным индексом');
assert.match(idempotencyMigration, /pg_advisory_xact_lock\(hashtextextended\('booking-request:/, 'Повторные запросы не сериализуются на сервере');
assert.match(idempotencyMigration, /message = 'request_conflict'/, 'Повтор идентификатора с изменёнными данными не отклоняется');
assert.match(idempotencyMigration, /public\.book_appointment\(uuid, uuid, date, time without time zone, text, text\)/, 'Новая RPC-функция не опубликована для клиента');

const immutableRequestMigration = readFileSync(join(root, 'supabase-migration-v44.sql'), 'utf8');
assert.match(immutableRequestMigration, /add column if not exists request_fingerprint text/, 'Исходный запрос не получает неизменяемый отпечаток');
assert.match(immutableRequestMigration, /booking\.request_fingerprint/, 'Повтор сравнивается с изменяемыми полями записи');
assert.doesNotMatch(immutableRequestMigration, /v_existing_(?:service|date|time|name|phone)/, 'Повтор всё ещё зависит от изменяемого состояния записи');
assert.match(immutableRequestMigration, /request_fingerprint ~ '\^\[0-9a-f\]\{64\}\$'/, 'Формат серверного отпечатка не ограничен');
assert.match(app, /clearBookingAttempt\(\);\s*\n\s*\$\('#bookingFlow'\)/, 'Подтверждённая запись оставляет попытку в sessionStorage');

const portfolioMigration = readFileSync(join(root, 'supabase-migration-v45.sql'), 'utf8');
assert.match(portfolioMigration, /create table if not exists public\.portfolio_items/, 'Нет серверного хранения карточек портфолио');
assert.match(portfolioMigration, /create table if not exists public\.portfolio_photos/, 'Нет серверного хранения метаданных фотографий');
assert.match(portfolioMigration, /portfolio_publication_requires_consent/, 'Сервер разрешает публикацию без согласия клиента');
assert.match(portfolioMigration, /'portfolio-images',[\s\S]*false,[\s\S]*8388608/, 'Хранилище портфолио не является закрытым или не ограничивает размер');
assert.match(portfolioMigration, /array\['image\/webp'\]/, 'Хранилище принимает файлы с лишними метаданными');
assert.match(portfolioMigration, /portfolio_objects_public_select/, 'Нет ограниченного публичного чтения опубликованных фотографий');
assert.match(portfolioMigration, /create or replace function public\.reorder_portfolio_items/, 'Нет серверного изменения порядка портфолио');

const bookingColorMigration = readFileSync(join(root, 'supabase-migration-v48.sql'), 'utf8');
assert.match(bookingColorMigration, /add column if not exists color_key text/, 'Цвет записи не сохраняется на сервере');
assert.match(bookingColorMigration, /create or replace function public\.set_booking_color/, 'Нет защищённой RPC смены цвета записи');
assert.match(bookingColorMigration, /performer_id = \(select auth\.uid\(\)\)/, 'Исполнитель может изменить цвет чужой записи');
const bookingColorExpansionMigration = readFileSync(join(root, 'supabase-migration-v75.sql'), 'utf8');
assert.match(bookingColorExpansionMigration, /drop constraint if exists bookings_color_key_check[\s\S]*add constraint bookings_color_key_check/, 'Расширенная палитра не обновляет серверное ограничение');
assert.match(bookingColorExpansionMigration, /'sage', 'teal', 'amber', 'cocoa', 'graphite'/, 'Новые цвета нельзя сохранить на сервере');
assert.match(bookingColorExpansionMigration, /performer_id = \(select auth\.uid\(\)\)/, 'Расширение палитры ослабляет проверку владельца записи');

const bookingNoteMigration = readFileSync(join(root, 'supabase-migration-v49.sql'), 'utf8');
assert.match(bookingNoteMigration, /add column if not exists provider_note text/, 'Заметка к перерыву не сохраняется на сервере');
assert.match(bookingNoteMigration, /create or replace function public\.set_booking_note/, 'Нет защищённой RPC сохранения заметки к перерыву');
assert.match(bookingNoteMigration, /char_length\(provider_note\) <= 1000/, 'Длина заметки к перерыву не ограничена');

const clientLabelsMigration = readFileSync(join(root, 'supabase-migration-v50.sql'), 'utf8');
assert.match(clientLabelsMigration, /create table if not exists public\.client_labels/, 'Нет серверного хранения меток клиента');
assert.match(clientLabelsMigration, /performer_id = \(select auth\.uid\(\)\)/, 'Исполнитель может читать или менять чужие метки клиентов');
assert.match(clientLabelsMigration, /not attention or char_length\(btrim\(attention_reason\)\) >= 3/, 'Сервер принимает предупреждение без причины');

const clientLabelNotesMigration = readFileSync(join(root, 'supabase-migration-v51.sql'), 'utf8');
assert.match(clientLabelNotesMigration, /add column if not exists favorite_note text/, 'Комментарий любимого клиента не сохраняется на сервере');
assert.match(clientLabelNotesMigration, /add column if not exists vip_note text/, 'Комментарий VIP-клиента не сохраняется на сервере');
assert.match(clientLabelNotesMigration, /char_length\(favorite_note\) <= 500/, 'Длина комментария любимого клиента не ограничена');
assert.match(clientLabelNotesMigration, /char_length\(vip_note\) <= 500/, 'Длина комментария VIP-клиента не ограничена');

const automaticVisitsMigration = readFileSync(join(root, 'supabase-migration-v52.sql'), 'utf8');
assert.match(automaticVisitsMigration, /add column if not exists auto_complete_visits boolean/, 'Настройка автоматического учёта не сохраняется на сервере');
assert.match(automaticVisitsMigration, /add column if not exists completion_source text/, 'Источник результата визита не сохраняется на сервере');
assert.match(automaticVisitsMigration, /completion_source in \('manual', 'auto'\)/, 'Источник результата визита не ограничен допустимыми значениями');

const bookingSessionMigration = readFileSync(join(root, 'supabase-migration-v53.sql'), 'utf8');
assert.match(bookingSessionMigration, /create table if not exists public\.booking_session_items/, 'Состав сеанса не сохраняется на сервере');
assert.match(bookingSessionMigration, /create table if not exists public\.booking_session_revisions/, 'История первоначальной и итоговой суммы не сохраняется');
assert.match(bookingSessionMigration, /create or replace function public\.save_booking_session/, 'Нет защищённого сохранения состава сеанса');
assert.match(bookingSessionMigration, /session_overlap:/, 'Сервер не блокирует пересечение со следующей записью');
assert.match(bookingSessionMigration, /original_price_rub/, 'Первоначальная стоимость записи не сохраняется');
assert.match(bookingSessionMigration, /total_price_rub/, 'Итоговая стоимость записи не сохраняется');

const clientAccountMigration = readFileSync(join(root, 'supabase-migration-v54.sql'), 'utf8');
assert.match(clientAccountMigration, /create table if not exists public\.client_accounts/, 'Нет серверного хранения клиентских аккаунтов');
assert.match(clientAccountMigration, /create table if not exists public\.client_device_sessions/, 'Нет ограниченных сессий клиентских устройств');
assert.match(clientAccountMigration, /access_code_hash/, 'Личный код клиента хранится без хеша');
assert.match(clientAccountMigration, /create or replace function public\.login_client_access/, 'Нет безопасного входа клиента');
assert.match(clientAccountMigration, /login_rate_limited/, 'Вход клиента не ограничивает частоту попыток');
assert.match(clientAccountMigration, /create or replace function public\.get_client_bookings/, 'Нет защищённого списка записей клиента');
const clientBookingsMigration = readFileSync(join(root, 'supabase-migration-v56.sql'), 'utf8');
assert.match(clientBookingsMigration, /add column if not exists total_price_rub integer/, 'Миграция не добавляет стоимость, используемую RPC');
assert.match(clientBookingsMigration, /booking\.booking_code::text/, 'Код записи не приводится к типу RPC');
assert.match(clientBookingsMigration, /booking\.status::text/, 'Статус записи не приводится к типу RPC');
assert.match(clientBookingsMigration, /where booking\.client_account_id = v_account_id/, 'RPC не выбирает записи текущего клиента');
assert.match(clientBookingsMigration, /coalesce\(booking\.total_price_rub, service\.price_rub\)::integer/, 'RPC не возвращает стоимость после миграции схемы');
const clientAccount = readFileSync(join(root, 'my-bookings.js'), 'utf8');
assert.match(clientAccount, /bootstrap_client_identity_session_from_booking/, 'Клиентская зона не привязывает записи по личной ссылке');
assert.doesNotMatch(clientAccount, /login_client_access\(/, 'Вход по личному коду должен быть убран из клиентской зоны');
assert.match(clientAccount, /get_client_bookings/, 'Клиентская зона не загружает все записи');
assert.match(clientAccount, /\['get_client_bookings_v3', 'get_client_bookings_v2', 'get_client_bookings'\][\s\S]*if \(!error\) break/, 'Клиентская зона не восстанавливается при ошибке новой версии списка записей');
assert.match(clientAccount, /sessionStorage\.setItem\(SESSION_KEY/, 'Сессия клиента не сохраняется до закрытия вкладки');
assert.match(clientAccount, /localStorage\.removeItem\(SESSION_KEY/, 'Старая постоянная сессия клиента не очищается');
assert.doesNotMatch(clientAccount, /localStorage\.setItem\(SESSION_KEY/, 'Bearer-сессия клиента не должна постоянно храниться в localStorage');
assert.doesNotMatch(clientAccount, /localStorage\.setItem\([^\n]*(?:phone|code)/i, 'Телефон или личный код сохраняется в открытом виде');
assert.doesNotMatch(clientAccount, /if \(!data\?\.length\)[\s\S]*logout/, 'Пустой кабинет ошибочно сбрасывает действующую сессию');
assert.match(app, /bootstrap_client_access/, 'После оформления не создаётся клиентский доступ');
assert.match(app, /saveClientContact\(name, phone\);\s*\n\s*clearBookingAttempt/, 'Контакты не сохраняются после подтверждённой записи');
assert.match(app, /restoreClientContact\(\);\s*\$\('#formError'\)/, 'Новая запись не восстанавливает имя и телефон');
assert.match(app, /CLIENT_CONTACT_TTL = 90 \* 24 \* 60 \* 60 \* 1000/, 'Срок хранения контактов не ограничен 90 днями');
assert.match(clientAccount, /get_client_bookings_v2/, 'Личный раздел не загружает данные для отзыва и повторной записи');
assert.match(clientAccount, /submit_booking_review/, 'Клиент не может опубликовать отзыв');
assert.match(clientAccount, /currentReviewEditing[\s\S]*Сохранить изменения/, 'Редактирование отзыва не получает понятную кнопку сохранения');
assert.match(clientAccount, /repeatBookingUrl/, 'В личном разделе нет повторной записи');
const clientSocialAuth = readFileSync(join(root, 'social-auth.js'), 'utf8');
const clientVkMigration = readFileSync(join(root, 'supabase-migration-v232.sql'), 'utf8');
const clientVkFunction = readFileSync(join(root, 'supabase/functions/vk-client-session/index.ts'), 'utf8');
assert.match(clientSocialAuth, /CLIENT_ONLY = Object\.freeze\(\['vk', 'google'\]\)/, 'VK ID и Gmail должны быть доступны только во входе клиента');
assert.match(clientSocialAuth, /google: Object\.freeze\(\{ id:'google', label:'Gmail' \}\)/, 'Gmail должен использовать OAuth-провайдер Google');
assert.match(clientSocialAuth, /code_challenge_method:\s*'S256'/, 'Вход через VK ID не использует PKCE');
assert.match(clientSocialAuth, /id\.vk\.ru\/authorize/, 'Вход через VK ID не ведёт на VK ID');
assert.match(clientAccount, /vk-client-session/, 'Клиентская зона не обменивает код VK ID на сессию');
assert.match(clientAccount, /vkCallbackPayload/, 'Клиентская зона не проверяет ответ VK ID');
assert.match(clientVkMigration, /create or replace function public\.bootstrap_client_vk_session/, 'Нет серверного входа через VK ID');
assert.match(clientVkMigration, /grant execute on function public\.bootstrap_client_vk_session\(text,uuid,text\) to service_role/, 'Вход через VK ID должен быть доступен только служебной роли');
assert.match(clientVkFunction, /bootstrap_client_vk_session/, 'Edge-функция VK ID не создаёт клиентскую сессию');
assert.match(clientVkFunction, /id\.vk\.ru\/oauth2\/auth[\s\S]*id\.vk\.ru\/oauth2\/user_info/, 'Edge-функция VK ID не обменивает код у VK ID');
assert.match(indexHtml, /id="reviewsSection"/, 'На главной странице нет отзывов');
assert.match(app, /get_public_booking_reviews/, 'Публичные отзывы не загружаются');
assert.match(app, /requestedServiceId/, 'Повторная запись не выбирает прежнюю услугу');
assert.match(app, /state\.serviceId = requestedServiceId[\s\S]*locationServices\.some\(item => item\.id === requestedServiceId\)/, 'Ссылка не выбирает только точную доступную услугу');
assert.match(app, /requestedServiceId && !requestedServiceCandidate[\s\S]*rejectRequestedBookingLink/, 'Недоступная прежняя услуга молча заменяется первой активной');
const reviewsMigration = readFileSync(join(root, 'supabase-migration-v61.sql'), 'utf8');
assert.match(reviewsMigration, /create table if not exists public\.booking_reviews/, 'Нет серверного хранения отзывов');
assert.match(reviewsMigration, /outcome\.visit_status = 'completed'/, 'Отзыв можно оставить до завершения визита');
assert.match(reviewsMigration, /where booking\.manage_token = p_manage_token[\s\S]*booking\.client_account_id = v_account_id/, 'Отзыв не привязан к сессии клиента');
assert.match(reviewsMigration, /'Клиент'::text as reviewer_name/, 'Публичный отзыв раскрывает имя или фамилию клиента');
assert.match(reviewsMigration, /join public\.booking_outcomes outcome[\s\S]*outcome\.visit_status = 'completed'/, 'Публичный отзыв не перепроверяет статус визита');
assert.match(reviewsMigration, /p_rating is null or p_rating not between 1 and 5/, 'NULL-рейтинг не получает стабильную ошибку');
assert.match(reviewsMigration, /\(booking\.status <> 'cancelled' and outcome\.visit_status = 'completed'\)/, 'Отменённая запись ошибочно разрешает отзыв');
assert.match(reviewsMigration, /public\.booking_reviews review where review\.booking_id = p_booking[\s\S]*return 'review_protected'/, 'Запись с отзывом можно удалить вместе с отзывом');
const reviewUpsert = reviewsMigration.match(/on conflict \(booking_id\) do update[\s\S]*?returning id into v_review_id;/)?.[0] || '';
assert.ok(reviewUpsert, 'Не найдено безопасное обновление отзыва');
assert.doesNotMatch(reviewUpsert, /published\s*=\s*true/, 'Редактирование отзыва самовольно отменяет решение исполнителя скрыть его');
assert.match(reviewsMigration, /create or replace function public\.get_provider_booking_reviews/, 'Исполнитель не может получить отзывы для модерации');
assert.match(reviewsMigration, /create or replace function public\.set_booking_review_published/, 'Исполнитель не может изменить видимость отзыва');
assert.match(provider, /data === 'review_protected'/, 'Кабинет не объясняет защиту записи с отзывом');
assert.match(providerHtml, /id="providerReviewsList"/, 'В кабинете нет списка отзывов');
assert.match(provider, /get_provider_booking_reviews/, 'Кабинет не загружает отзывы для модерации');
assert.match(provider, /set_booking_review_published/, 'Кабинет не управляет публикацией отзывов');
assert.match(styles, /\.client-booking-action\s*\{\s*font-size:11px;/, 'Кнопки отзывов и повторной записи слишком мелкие');
assert.match(styles, /\.review-rating button\s*\{[^}]*width:44px;[^}]*min-height:44px;/, 'Звёзды оценки имеют слишком маленькую область нажатия');
const releaseWorkflow = readFileSync(join(root, '..', '.github', 'workflows', 'minuta-safe-release.yml'), 'utf8');
assert.match(releaseWorkflow, /supabase-migration-v60\.sql[\s\S]*supabase-migration-v62\.sql[\s\S]*supabase-migration-v63\.sql[\s\S]*supabase-migration-v61\.sql/, 'Безопасный выпуск не применяет защиту отзывов после актуальной миграции удаления');
assert.match(releaseWorkflow, /MINUTA_EXPECT_VERSION:\s*\$\{\{\s*inputs\.expected_version\s*\}\}/, 'Наблюдение production не закрепляет ожидаемую версию сайта');
assert.match(app, /if \(error\) \{[\s\S]*?return;\s*\n\s*\}\s*\n\s*const manageToken[\s\S]*?saveClientContact\(name, phone\)/, 'Контакты сохраняются до подтверждения записи');

const privacy = readFileSync(join(root, 'privacy.html'), 'utf8');
assert.match(privacy, /Офлайн-копия, черновик и отложенные записи[\s\S]*не дольше 7 дней[\s\S]*не дольше 12 часов[\s\S]*имя, телефон, услуга, дата, время и заметка[\s\S]*при конфликте данные остаются до исправления или удаления/, 'Политика неверно объясняет локальное хранение офлайн-записи');
assert.match(privacy, /Фотографии «до» и «после» публикуются[^.]+согласия клиента/, 'В политике не описано согласие на публикацию работ');
assert.match(privacy, /EXIF,? геометки/, 'В политике не описано удаление метаданных фотографий');

const reliability = readFileSync(join(root, 'reliability.js'), 'utf8');
assert.match(reliability, /removeItem\('minuta-last-booking-url'\)/, 'Старый секретный токен не очищается');
assert.match(reliability, /removeExpired/, 'Нет автоматического удаления просроченного офлайн-кэша');

const productionHealth = readFileSync(join(root, 'production-health-check.mjs'), 'utf8');
assert.match(productionHealth, /const checkedVersion = expectedVersion \|\| liveVersion/, 'Production health не определяет актуальную версию рабочего сайта');
assert.match(productionHealth, /`\\\$\{CACHE_PREFIX\}v\$\{checkedVersion\}`/, 'Production health ожидает неверное имя кэша Service Worker');
assert.match(productionHealth, /uniqueVersions\.length, 1/, 'Production health не обнаруживает смешанные версии ресурсов');
assert.match(productionHealth, /rest\/v1\/portfolio_items/, 'Production health не проверяет таблицу портфолио');
assert.match(productionHealth, /rest\/v1\/portfolio_photos/, 'Production health не проверяет таблицу фотографий');
assert.match(productionHealth, /rpc\/get_public_booking_reviews/, 'Production health не проверяет отзывы');
assert.match(productionHealth, /rpc\/get_client_bookings_v2/, 'Production health не проверяет повторную запись');

console.log('minuta-online-booking smoke test: OK');
