const db = window.supabase.createClient(window.MINUTA_CONFIG.supabaseUrl, window.MINUTA_CONFIG.supabaseKey);
const SESSION_KEY = 'minuta-client-session-v1';
const LINK_KEY = 'minuta-client-link-token-v1';
const $ = selector => document.querySelector(selector);
let sessionToken = loadSessionToken();
let linkToken = loadLinkToken();
let bookingsByToken = new Map();
let currentReviewToken = '';
let currentReviewRating = 0;
let currentReviewEditing = false;
let socialAuthUser = null;
let accountRestoreAttempt = null;
let vkCallbackPending = false;

function applyStoredClientTheme() {
  const catalog = window.MinutaThemeCatalog;
  if (!catalog) return;
  const settings = catalog.readPersonalSettings();
  catalog.applyClientTheme(document.body, settings.theme_key, settings);
  renderPersonalThemePicker(settings);
}

function renderPersonalThemePicker(settings) {
  const catalog = window.MinutaThemeCatalog;
  const holder = $('#personalThemeOptions');
  if (!catalog || !holder) return;
  holder.innerHTML = catalog.clientThemes.map(item => `<label class="client-theme-option theme-${item.key}" style="--theme-preview:linear-gradient(135deg,${item.palette.surface},${item.palette.accentSoft} 62%,${item.palette.accent})"><input type="radio" name="personalTheme" value="${item.key}" ${item.key === settings.theme_key ? 'checked' : ''}><i aria-hidden="true"></i><span><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.description)}</small></span></label>`).join('');
  const porcelain = settings.porcelain || { shade:'gentle-pink', character:'petal' };
  $('#personalPorcelainCustomization').hidden = settings.theme_key !== 'pink-porcelain';
  $('#personalPorcelainShadeOptions').innerHTML = catalog.porcelainShades.map(item => `<label class="porcelain-shade-choice porcelain-shade-${item.key}"><input type="radio" name="personalPorcelainShade" value="${item.key}" aria-label="${escapeHtml(item.label)}" ${item.key === porcelain.shade ? 'checked' : ''}><span class="porcelain-shade-disc" aria-hidden="true"></span><strong>${escapeHtml(item.label)}</strong>${item.recommended ? '<em>Рекомендуем</em>' : ''}</label>`).join('');
  $('#personalPorcelainCharacterOptions').innerHTML = catalog.porcelainCharacters.map(item => `<label class="porcelain-option porcelain-art-${item.key}"><input type="radio" name="personalPorcelainCharacter" value="${item.key}" ${item.key === porcelain.character ? 'checked' : ''}><span class="porcelain-art" aria-hidden="true"><i></i><b></b></span><span class="porcelain-option-copy"><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.tagline)}</small><span class="porcelain-mini-palette" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span></span></label>`).join('');
}

function savePersonalThemeFromPicker() {
  const catalog = window.MinutaThemeCatalog;
  const settings = catalog.writePersonalSettings({
    theme_key:$('#personalThemeOptions input[name="personalTheme"]:checked')?.value,
    porcelain:{ shade:$('#personalPorcelainShadeOptions input:checked')?.value, character:$('#personalPorcelainCharacterOptions input:checked')?.value }
  });
  catalog.applyClientTheme(document.body, settings.theme_key, settings);
  $('#personalPorcelainCustomization').hidden = settings.theme_key !== 'pink-porcelain';
  $('#personalThemePersistence').textContent = 'Выбор сохранён на этом устройстве.';
}

function loadSessionToken() {
  try {
    const value = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY) || '';
    localStorage.removeItem(SESSION_KEY);
    if (/^[0-9a-f]{64}$/i.test(value)) sessionStorage.setItem(SESSION_KEY, value);
    return /^[0-9a-f]{64}$/i.test(value) ? value : '';
  } catch { return ''; }
}
function saveSessionToken(value) {
  sessionToken = value;
  try {
    sessionStorage.setItem(SESSION_KEY, value);
    localStorage.removeItem(SESSION_KEY);
  } catch {}
}
function clearSessionToken() {
  sessionToken = '';
  try {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  } catch {}
}
function loadLinkToken() {
  let fromUrl = '';
  try { fromUrl = new URLSearchParams(location.search).get('link') || ''; } catch {}
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fromUrl)) fromUrl = '';
  try {
    if (fromUrl) sessionStorage.setItem(LINK_KEY, fromUrl);
    return fromUrl || sessionStorage.getItem(LINK_KEY) || '';
  } catch { return fromUrl; }
}
function clearLinkToken() {
  linkToken = '';
  try { sessionStorage.removeItem(LINK_KEY); } catch {}
  try {
    const url = new URL(location.href);
    if (url.searchParams.has('link')) { url.searchParams.delete('link'); history.replaceState({}, '', url); }
  } catch {}
}
function escapeHtml(value) { return String(value || '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char])); }
function money(value) { return `${new Intl.NumberFormat('ru-RU').format(Number(value || 0))} ₽`; }
function formatPhone(value) { let digits = value.replace(/\D/g, '').slice(0, 11); if (!digits) return ''; if (digits[0] === '8') digits = `7${digits.slice(1)}`; if (digits[0] !== '7') digits = `7${digits}`.slice(0, 11); const part = digits.slice(1); return `+7${part.length ? ` (${part.slice(0, 3)}` : ''}${part.length >= 3 ? ')' : ''}${part.length > 3 ? ` ${part.slice(3, 6)}` : ''}${part.length > 6 ? `-${part.slice(6, 8)}` : ''}${part.length > 8 ? `-${part.slice(8, 10)}` : ''}`; }
function displayPhone(value) { return formatPhone(String(value || '')); }
function serviceName(value) { return value === 'Общий массаж задней поверхности' ? 'Массаж задней поверхности тела' : value; }
function showError(element, text) { element.textContent = text; element.hidden = false; }
function notify(message) { const toast = $('#toast'); toast.textContent = message; toast.hidden = false; clearTimeout(notify.timer); notify.timer = setTimeout(() => { toast.hidden = true; }, 2800); }
function statusLabel(status) { return ({ new: 'Новая', confirmed: 'Подтверждена', completed: 'Завершена', no_show: 'Не пришли', cancelled: 'Отменена' })[status] || status; }
function paymentStatusLabel(status) { return ({ pending: 'ожидается', paid: 'оплачена', refunded: 'возвращена', not_required: 'не требуется' })[status] || status; }
function paymentSummary(item) {
  if (item.status === 'cancelled' && item.payment_status === 'pending' && (!item.refund_status || item.refund_status === 'not_required')) return 'оплата отменена';
  const refund = ({ pending: 'возврат оформляется', refunded: 'возвращена', denied: 'без возврата' })[item.refund_status];
  if (refund) return refund;
  if (item.payment_status === 'pending' && item.payment_due_at) {
    const deadline = new Date(item.payment_due_at);
    if (!Number.isNaN(deadline.getTime())) return `до ${deadline.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  }
  return paymentStatusLabel(item.payment_status);
}
function bookingDate(item) { const date = new Date(`${item.booking_date}T12:00:00`); return date.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
function bookingManageUrl(token) { const url = new URL('booking.html', location.href); url.hash = `token=${encodeURIComponent(token)}`; return url.href; }
function bookingMessagesUrl(code) { const url = new URL('messages.html', location.href); url.searchParams.set('booking', String(code || '')); return url.href; }
function repeatBookingUrl(serviceId) { const url = new URL('index.html', location.href); url.searchParams.set('service', serviceId); url.searchParams.set('repeat', '1'); return url.href; }
function ratingStars(value) { const rating = Math.max(0, Math.min(5, Number(value) || 0)); return `${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}`; }

function renderBookings(items) {
  const list = $('#clientBookingsList');
  list.hidden = !items.length;
  $('#clientBookingsEmpty').hidden = Boolean(items.length);
  bookingsByToken = new Map(items.map(item => [String(item.manage_token), item]));
  list.innerHTML = items.map(item => {
    const reviewed = Number(item.review_rating) > 0;
    const repeat = item.service_active && /^[0-9a-f-]{36}$/i.test(item.service_id || '')
      ? `<a class="client-booking-action repeat-action" href="${escapeHtml(repeatBookingUrl(item.service_id))}">Записаться снова</a>` : '';
    const review = item.review_eligible
      ? `<button class="client-booking-action review-action" type="button" data-open-review="${escapeHtml(item.manage_token)}">${reviewed ? 'Изменить отзыв' : 'Оставить отзыв'}</button>` : '';
    const messages = item.booking_code
      ? `<a class="client-booking-action" href="${escapeHtml(bookingMessagesUrl(item.booking_code))}">Сообщения</a>` : '';
    const reviewResult = reviewed ? `<div class="client-review-result"><span aria-label="Ваша оценка: ${item.review_rating} из 5">${ratingStars(item.review_rating)}</span>${item.review_text ? `<p>${escapeHtml(item.review_text)}</p>` : ''}</div>` : '';
    return `<article class="client-booking-item status-${escapeHtml(item.status)}"><div class="client-booking-item-head"><span>${escapeHtml(statusLabel(item.status))}</span><small>${escapeHtml(item.performer_name)}</small></div><h2>${escapeHtml(serviceName(item.service_name))}</h2><div class="client-booking-when"><strong>${escapeHtml(bookingDate(item))}</strong><span>${escapeHtml(String(item.booking_time).slice(0, 5))} · ${escapeHtml(item.duration_minutes)} мин</span></div><div class="client-booking-meta"><span>Стоимость <strong>${escapeHtml(money(item.price_rub))}</strong></span>${Number(item.deposit_amount_rub || 0) > 0 ? `<span>Предоплата <strong>${escapeHtml(paymentSummary(item))}</strong></span>` : ''}</div>${reviewResult}<div class="client-booking-actions"><a class="primary" href="${escapeHtml(bookingManageUrl(item.manage_token))}">${['cancelled', 'completed', 'no_show'].includes(item.status) ? 'Посмотреть запись' : 'Управлять записью'}</a>${messages}${repeat}${review}</div></article>`;
  }).join('');
}

async function loadBookings() {
  $('#clientBookingsLoading').hidden = false;
  $('#clientBookingsError').hidden = true;
  let data = null;
  let error = null;
  for (const rpcName of ['get_client_bookings_v3', 'get_client_bookings_v2', 'get_client_bookings']) {
    ({ data, error } = await db.rpc(rpcName, { p_session_token: sessionToken }));
    if (!error) break;
  }
  $('#clientBookingsLoading').hidden = true;
  if (error) { showError($('#clientBookingsError'), navigator.onLine ? 'Не удалось загрузить записи. Повторите попытку.' : 'Нет соединения с интернетом.'); return false; }
  renderBookings(data || []);
  const url = new URL(location.href);
  const code = url.searchParams.get('booking');
  if (code && Array.isArray(data)) {
    const matches = data.filter(item => item.booking_code === code);
    const card = matches.length === 1 && $('#clientBookingsList').children[data.indexOf(matches[0])];
    if (card) {
      card.tabIndex = -1;
      card.focus({ preventScroll:true });
      card.scrollIntoView({ block:'center' });
      url.searchParams.delete('booking');
      history.replaceState(history.state, '', url);
    }
  }
  return true;
}

function setReviewRating(value) {
  currentReviewRating = Number(value) || 0;
  document.querySelectorAll('[data-review-rating]').forEach(button => {
    const active = Number(button.dataset.reviewRating) <= currentReviewRating;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(Number(button.dataset.reviewRating) === currentReviewRating));
  });
  $('#reviewRatingHint').textContent = currentReviewRating ? `Ваша оценка: ${currentReviewRating} из 5` : 'Выберите оценку';
}

function openReview(token) {
  const item = bookingsByToken.get(String(token));
  if (!item?.review_eligible) return;
  currentReviewToken = String(token);
  currentReviewEditing = Number(item.review_rating) > 0;
  $('#reviewServiceName').textContent = serviceName(item.service_name);
  $('#reviewText').value = item.review_text || '';
  $('#reviewError').hidden = true;
  setReviewRating(Number(item.review_rating) || 0);
  $('#submitReview').textContent = currentReviewEditing ? 'Сохранить изменения' : 'Опубликовать отзыв';
  $('#reviewDialog').showModal();
}

async function submitReview(event) {
  event.preventDefault();
  const button = $('#submitReview');
  $('#reviewError').hidden = true;
  if (!currentReviewRating) { showError($('#reviewError'), 'Выберите оценку от 1 до 5.'); return; }
  button.disabled = true; button.textContent = 'Сохраняем…';
  const { error } = await db.rpc('submit_booking_review', { p_session_token: sessionToken, p_manage_token: currentReviewToken, p_rating: currentReviewRating, p_review_text: $('#reviewText').value });
  button.disabled = false; button.textContent = currentReviewEditing ? 'Сохранить изменения' : 'Опубликовать отзыв';
  if (error) { showError($('#reviewError'), navigator.onLine ? 'Не удалось сохранить отзыв. Повторите позже.' : 'Нет соединения с интернетом.'); return; }
  $('#reviewDialog').close();
  notify('Отзыв опубликован');
  await loadBookings();
}

async function openAccount() {
  if (!sessionToken) return false;
  if (accountRestoreAttempt?.token === sessionToken) return false;
  const attempt = { token:sessionToken };
  accountRestoreAttempt = attempt;
  const isCurrent = () => accountRestoreAttempt === attempt && sessionToken === attempt.token;
  $('#clientLoginCard').hidden = true;
  $('#clientBookingsCard').hidden = true;
  $('#clientRestoreCard').hidden = false;
  $('#clientRestoreMessage').textContent = 'Проверяем сохранённый вход…';
  $('#clientRestoreRetry').hidden = true;
  $('#clientRestoreRetry').disabled = true;
  try {
    if (!navigator.onLine) throw new Error('offline');
    const { data, error, status } = await db.rpc('restore_client_session', { p_session_token:attempt.token });
    if (!isCurrent()) return false;
    if (error || (Number(status) >= 400)) throw new Error('restore_unavailable');
    // v54 returns an empty table only when the saved session cannot be resolved.
    // Network, server and malformed replies are not proof of an invalid session.
    if (Array.isArray(data) && data.length === 0) {
      clearSessionToken();
      $('#clientRestoreCard').hidden = true;
      $('#clientLoginCard').hidden = false;
      showError($('#clientSocialAuthError'), 'Сохранённый вход больше не действует. Войдите снова.');
      return false;
    }
    const account = Array.isArray(data) && data.length === 1 ? data[0] : null;
    if (!account?.normalized_phone || !Number.isFinite(Date.parse(account.session_expires_at))) throw new Error('restore_unconfirmed');
    $('#clientAccountPhone').textContent = displayPhone(account.normalized_phone);
    const linkHelp = $('#clientLinkHelp');
    if (linkHelp) linkHelp.hidden = true;
    $('#clientRestoreCard').hidden = true;
    $('#clientBookingsCard').hidden = false;
    await loadBookings();
    return isCurrent();
  } catch {
    if (!isCurrent()) return false;
    $('#clientRestoreMessage').textContent = navigator.onLine
      ? 'Не удалось проверить вход. Доступ сохранён — повторите попытку.'
      : 'Нет соединения с интернетом. Доступ сохранён — повторите попытку после подключения.';
    $('#clientRestoreCard').hidden = false;
    $('#clientBookingsCard').hidden = true;
    $('#clientRestoreRetry').hidden = false;
    return false;
  } finally {
    if (accountRestoreAttempt === attempt) {
      accountRestoreAttempt = null;
      $('#clientRestoreRetry').disabled = false;
    }
  }
}

function socialSessionError(error, result) {
  const raw = `${error?.message || ''} ${error?.code || ''}`;
  if (navigator.onLine === false) return 'Нет соединения с интернетом. Повторите попытку.';
  if (/bootstrap_client_identity_session|PGRST202|42883/i.test(raw)) return 'Серверная часть внешнего входа ещё не активирована.';
  if (result?.error_code === 'booking_unavailable') return 'Ссылка на запись больше не действует. Откройте более свежую ссылку из сообщения.';
  if (result?.error_code === 'client_identity_conflict' || /client_identity_conflict|client_auth_already_linked/i.test(raw)) return 'Этот внешний аккаунт уже связан с другим клиентским профилем.';
  return 'Не удалось связать аккаунт с вашими записями.';
}

function stripVkCallbackParams() {
  try {
    const url = new URL(location.href);
    let changed = false;
    ['payload', 'code', 'state', 'device_id', 'type'].forEach(name => {
      if (url.searchParams.has(name)) { url.searchParams.delete(name); changed = true; }
    });
    if (changed) history.replaceState({}, '', url);
  } catch {}
}

async function handleVkCallbackIfAny() {
  const auth = window.MinutaSocialAuth;
  const payload = auth?.vkCallbackPayload?.();
  if (!payload) return false;
  vkCallbackPending = true;
  const flow = auth?.flow?.();
  stripVkCallbackParams();
  auth?.clearFlow?.();
  const intro = $('#clientLoginIntro');
  const defaultIntro = 'Войдите через Telegram или Gmail — покажем ваши записи.';
  const errorBox = $('#clientSocialAuthError');
  const fail = text => {
    vkCallbackPending = false;
    intro.textContent = defaultIntro;
    $('#clientLoginCard').hidden = false;
    showError(errorBox, text);
    return true;
  };
  if (!flow || flow.provider !== 'vk' || flow.mode !== 'client-login' || flow.state !== payload.state) {
    return fail('Не удалось войти через VK. Попробуйте ещё раз.');
  }
  $('#clientLoginCard').hidden = false;
  errorBox.hidden = true;
  intro.textContent = 'Завершаем вход через VK…';
  let response = null;
  let result = null;
  try {
    response = await fetch(`${window.MINUTA_CONFIG.supabaseUrl}/functions/v1/vk-client-session`, {
      method:'POST',
      headers:{ 'content-type':'application/json', apikey:window.MINUTA_CONFIG.supabaseKey },
      body:JSON.stringify({
        code:payload.code,
        device_id:payload.device_id,
        code_verifier:flow.verifier,
        manage_token:linkToken || null,
        device_name:navigator.userAgent.slice(0, 120)
      })
    });
    result = await response.json().catch(() => null);
  } catch { response = null; }
  vkCallbackPending = false;
  intro.textContent = defaultIntro;
  if (result?.session_token) {
    saveSessionToken(result.session_token);
    clearLinkToken();
    return openAccount();
  }
  if (result?.error_code === 'client_identity_not_linked') {
    if (linkToken) return fail('Не удалось связать аккаунт с вашими записями. Откройте более свежую ссылку из сообщения.');
    $('#clientLoginCard').hidden = false;
    $('#clientLinkHelp').hidden = false;
    return true;
  }
  if (result?.error_code === 'booking_unavailable' || result?.error_code === 'client_identity_conflict') {
    return fail(socialSessionError(null, result));
  }
  if (response?.status === 404) return fail('Серверная часть внешнего входа ещё не активирована.');
  return fail('Не удалось войти через VK. Попробуйте ещё раз.');
}

async function bootstrapClientSocialSession(manageToken = '') {
  const deviceName = navigator.userAgent.slice(0, 120);
  const { data, error } = manageToken
    ? await db.rpc('bootstrap_client_identity_session_from_booking', { p_manage_token: manageToken, p_device_name: deviceName })
    : await db.rpc('bootstrap_client_identity_session', { p_phone: null, p_access_code: null, p_device_name: deviceName });
  const result = data?.[0];
  if (error || !result?.session_token) return { ok:false, error, result };
  saveSessionToken(result.session_token);
  window.MinutaSocialAuth?.clearFlow();
  clearLinkToken();
  await openAccount();
  return { ok:true, error:null, result };
}

const BOOKING_TOKEN_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
function bookingTokenFromLink(value) {
  const text = String(value || '').trim();
  const parameter = text.match(new RegExp(`[#?&](?:token|link)=(${BOOKING_TOKEN_PATTERN})(?![0-9a-f])`, 'i'));
  if (parameter) return parameter[1].toLowerCase();
  const raw = text.match(new RegExp(`^(${BOOKING_TOKEN_PATTERN})$`, 'i'));
  return raw ? raw[1].toLowerCase() : '';
}

function renderSocialLoginMethods() {
  const methods = $('.client-social-auth-buttons');
  const auth = window.MinutaSocialAuth;
  if (!auth) { methods.hidden = true; return; }
  auth.render(document, 'client');
  methods.querySelectorAll('button').forEach(button => { button.hidden = button.disabled; });
  methods.hidden = !methods.querySelector('button:not(:disabled)');
}

let linkingBooking = false;
function setLinkFormBusy(busy) {
  linkingBooking = busy;
  const button = $('#clientLinkSubmit');
  button.disabled = busy;
  button.textContent = busy ? 'Связываем…' : 'Связать и открыть записи';
}

async function submitClientLink(event) {
  event?.preventDefault();
  if (linkingBooking) return;
  const input = $('#clientLinkInput');
  const errorBox = $('#clientLinkError');
  errorBox.hidden = true;
  const token = bookingTokenFromLink(input.value);
  if (!token) {
    showError(errorBox, 'Не похоже на ссылку на запись. Скопируйте ссылку из сообщения или письма целиком.');
    input.focus();
    return;
  }
  setLinkFormBusy(true);
  try {
    if (!navigator.onLine) { showError(errorBox, 'Нет соединения с интернетом. Повторите попытку.'); return; }
    const { data } = await db.auth.getSession();
    socialAuthUser = data?.session?.user || null;
    if (!socialAuthUser) {
      $('#clientSocialSwitch').hidden = true;
      renderSocialLoginMethods();
      showError(errorBox, 'Сначала войдите через Telegram или Gmail — потом вставьте ссылку.');
      return;
    }
    $('#clientSocialAuthError').hidden = true;
    const result = await bootstrapClientSocialSession(token);
    if (result.ok) { input.value = ''; return; }
    const notLinked = result.result?.error_code === 'client_identity_not_linked';
    showError(errorBox, notLinked
      ? 'Не получилось связать записи по этой ссылке. Попробуйте ещё раз или возьмите более свежую ссылку из сообщения.'
      : socialSessionError(result.error, result.result));
  } catch {
    showError(errorBox, navigator.onLine ? 'Не удалось связать аккаунт. Повторите попытку.' : 'Нет соединения с интернетом. Повторите попытку.');
  } finally {
    setLinkFormBusy(false);
  }
}

async function switchSocialAccount() {
  const button = $('#clientSocialSwitch');
  if (button.disabled) return;
  button.disabled = true;
  $('#clientSocialAuthError').hidden = true;
  $('#clientLinkError').hidden = true;
  try {
    await logout({ localOnly:true });
  } finally {
    button.disabled = false;
  }
  $('#clientLinkHelp').hidden = true;
  $('#clientLinkInput').value = '';
  $('#clientSocialSwitch').hidden = true;
  $('#clientLoginIntro').textContent = 'Войдите через Telegram или Gmail — покажем ваши записи.';
  renderSocialLoginMethods();
}

async function initializeSocialLogin() {
  const auth = window.MinutaSocialAuth;
  const methods = $('.client-social-auth-buttons');
  const switchButton = $('#clientSocialSwitch');
  if (!auth) { methods.hidden = true; return; }
  renderSocialLoginMethods();
  const { data } = await db.auth.getSession();
  socialAuthUser = data?.session?.user || null;
  if (!socialAuthUser) {
    switchButton.hidden = true;
    if (linkToken) $('#clientLoginIntro').textContent = 'Войдите, чтобы привязать записи по ссылке.';
    return;
  }
  if (sessionToken || vkCallbackPending) return;
  methods.hidden = true;
  switchButton.hidden = false;
  const explicitClientFlow = auth.flow()?.mode === 'client-login';
  const result = await bootstrapClientSocialSession(linkToken);
  if (result.ok) return;
  const notLinked = result.result?.error_code === 'client_identity_not_linked';
  const unavailable = result.result?.error_code === 'booking_unavailable';
  if (notLinked || (linkToken && unavailable)) {
    if (linkToken) {
      clearLinkToken();
      showError($('#clientLinkError'), unavailable
        ? 'Ссылка на запись больше не действует. Вставьте более свежую ссылку из сообщения или письма.'
        : socialSessionError(result.error, result.result));
    }
    $('#clientLoginIntro').textContent = 'Вы вошли. Осталось связать вход с записями — это делается один раз.';
    $('#clientLinkHelp').hidden = false;
    return;
  }
  showError($('#clientSocialAuthError'), socialSessionError(result.error, result.result));
}

async function startClientSocialLogin(button) {
  $('#clientSocialAuthError').hidden = true;
  button.disabled = true;
  try {
    await window.MinutaSocialAuth.start(db, button.dataset.socialAuthProvider, 'client-login', 'my-bookings.html');
  } catch (error) {
    showError($('#clientSocialAuthError'), window.MinutaSocialAuth?.message(error) || 'Не удалось выполнить вход.');
    window.MinutaSocialAuth?.render(document, 'client');
  }
}

async function logout(options = {}) {
  const current = sessionToken;
  clearSessionToken();
  $('#clientRestoreCard').hidden = true;
  if (current && !options.localOnly) db.rpc('revoke_client_session', { p_session_token: current });
  $('#clientBookingsCard').hidden = true;
  $('#clientLoginCard').hidden = false;
  const { data } = await db.auth.getSession();
  if (data?.session) await db.auth.signOut();
  socialAuthUser = null;
  window.MinutaSocialAuth?.clearFlow();
}

document.querySelectorAll('[data-social-auth-login]').forEach(button => button.addEventListener('click', () => startClientSocialLogin(button)));
$('#clientLinkForm').addEventListener('submit', submitClientLink);
$('#clientLinkInput').addEventListener('input', () => {
  if (bookingTokenFromLink($('#clientLinkInput').value)) void submitClientLink();
});
$('#clientSocialSwitch').addEventListener('click', switchSocialAccount);
$('#clientRefresh').addEventListener('click', loadBookings);
$('#clientRestoreRetry').addEventListener('click', openAccount);
$('#clientLogout').addEventListener('click', logout);
$('#openPersonalTheme').addEventListener('click', () => { renderPersonalThemePicker(window.MinutaThemeCatalog.readPersonalSettings()); $('#personalThemeDialog').showModal(); });
$('#personalThemeDialog').addEventListener('change', event => { if (event.target.matches('input[name^="personal"]')) savePersonalThemeFromPicker(); });
$('#personalThemeDialog').addEventListener('click', event => { if (event.target === $('#personalThemeDialog')) $('#personalThemeDialog').close(); });
$('#clientBookingsList').addEventListener('click', event => { const button = event.target.closest('[data-open-review]'); if (button) openReview(button.dataset.openReview); });
document.querySelectorAll('[data-review-rating]').forEach(button => button.addEventListener('click', () => setReviewRating(button.dataset.reviewRating)));
$('#reviewForm').addEventListener('submit', submitReview);
$('#closeReview').addEventListener('click', () => $('#reviewDialog').close());
window.addEventListener('online', () => { if (sessionToken) openAccount(); });
applyStoredClientTheme();
openAccount();
handleVkCallbackIfAny();
initializeSocialLogin();
