const db = window.supabase.createClient(window.MINUTA_CONFIG.supabaseUrl, window.MINUTA_CONFIG.supabaseKey);
const $ = selector => document.querySelector(selector);
const token = new URLSearchParams(location.search).get('token') || new URLSearchParams(location.hash.slice(1)).get('token') || '';
const organizationScope = new URLSearchParams(location.search).get('scope') === 'organization';
const offerId = new URLSearchParams(location.hash.slice(1)).get('offer') || '';
if (new URLSearchParams(location.search).has('token')) history.replaceState({}, '', `waitlist.html${organizationScope ? '?scope=organization' : ''}#${new URLSearchParams({token,...(offerId ? {offer:offerId} : {})})}`);
const offerApi = window.MinutaWaitlistOffers;
let offerController = null;
let requestStatus = '';
let accepting = false;
let cancelling = false;
let requestRevision = 0;
let lastRequest;
let uncertain = false;
let canAccept = false;

function syncActions() {
  const active = ['waiting','contacted'].includes(requestStatus);
  const locked = accepting || cancelling || uncertain;
  $('#cancelWaitlist').disabled = locked || !active;
  $('#cancelWaitlist').hidden = uncertain || !active;
  if (offerController) {
    $('#waitlistOfferAccept').disabled = locked || !active || !canAccept;
    $('#waitlistOfferAccept').hidden = uncertain || !active || !canAccept;
  }
  const retry = $('#waitlistRequestRetry');
  if (retry) retry.hidden = !uncertain;
}

function markUnknown(message) {
  uncertain = true;
  requestStatus = '';
  $('#waitlistManageStatus').textContent = 'Нужна проверка';
  $('#waitlistManageStatus').className = 'manage-status';
  const policy = $('.manage-policy');
  if (policy) policy.textContent = message;
  if (!offerController && !$('#waitlistRequestRetry')) {
    const retry = document.createElement('button');
    retry.id = 'waitlistRequestRetry';
    retry.type = 'button';
    retry.className = 'manage-secondary';
    retry.textContent = 'Обновить заявку';
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      try { await loadRequest(true); } finally { retry.disabled = false; }
    });
    $('#waitlistManageActions').append(retry);
  }
  syncActions();
}

if (organizationScope && offerId && offerApi?.uuid(offerId) && offerApi.uuid(token)) {
  offerController = offerApi.client({db,offer:offerId,token,render:renderOffer});
  // A fast reply can move a link under the pointer between the two clicks.
  let lastAcceptClick;
  $('#waitlistManageContent').addEventListener('click', event => {
    if (!lastAcceptClick || !event.detail || event.timeStamp - lastAcceptClick.at > 500) return;
    if (Math.hypot(event.clientX - lastAcceptClick.x, event.clientY - lastAcceptClick.y) > 8) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  $('#waitlistOfferAccept').addEventListener('click',async event => {
    if (accepting || cancelling || uncertain || !canAccept || !['waiting','contacted'].includes(requestStatus)) return;
    if (event.detail) lastAcceptClick = { at:event.timeStamp, x:event.clientX, y:event.clientY };
    accepting = true;
    syncActions();
    try { await offerController.accept(); }
    finally { accepting = false; syncActions(); }
  });
  $('#waitlistOfferReload').addEventListener('click', async () => {
    if (accepting || cancelling) return;
    if (!uncertain && !['closed','cancelled'].includes(requestStatus)) return offerController.load();
    $('#waitlistOfferReload').disabled = true;
    try { await loadRequest(true); }
    finally { $('#waitlistOfferReload').disabled = false; }
  });
}
applyStoredClientTheme();

function applyStoredClientTheme() {
  const catalog = window.MinutaThemeCatalog;
  if (!catalog) return;
  const settings = catalog.readPersonalSettings();
  catalog.applyClientTheme(document.body, settings.theme_key, settings);
}

function notify(message) { const toast = $('#toast'); toast.textContent = message; toast.hidden = false; clearTimeout(notify.timer); notify.timer = setTimeout(() => { toast.hidden = true; }, 2800); }
function localDate(value) { return new Date(`${value}T12:00:00`); }
function periodLabel(value) { return ({ any: 'Любое время', morning: 'Утро, 10:00–12:00', day: 'День, 12:00–17:00', evening: 'Вечер, 17:00–20:00' })[value] || 'Любое время'; }

function renderRequest(item) {
  const date = localDate(item.desired_date);
  const labels = { waiting: 'Ожидает', contacted: 'Мастер связался', booked: 'Заявка закрыта', cancelled: 'Отменена', closed: 'Закрыта' };
  lastRequest = item;
  requestStatus = item.status;
  const policy = $('.manage-policy');
  if (policy) policy.textContent = ({
    booked: 'Заявка отмечена как «Записан». Эта отметка сама по себе не подтверждает визит. Уточните дату и время у мастера.',
    closed: 'Мастер закрыл заявку в листе ожидания.',
    cancelled: 'Заявка в листе ожидания отменена.',
    contacted: 'Мастер отметил, что связался с вами. Проверьте с ним дату и время записи.'
  })[item.status] || 'Мастер свяжется с вами, когда появится подходящее окно. Заявка не является гарантированной записью.';
  $('#waitlistManageService').textContent = item.service_name;
  $('#waitlistManagePerformer').textContent = [item.performer_name,item.location_name].filter(Boolean).join(' · ');
  if (organizationScope && item.organization_slug) {
    const bookingUrl = new URL('index.html',location.href);
    bookingUrl.searchParams.set('org',item.organization_slug);
    bookingUrl.searchParams.set('location',item.location_id);
    bookingUrl.searchParams.set('service',item.service_id);
    document.querySelectorAll('a[href="index.html"]').forEach(link => { link.href=bookingUrl.href; });
  }
  $('#waitlistManageCode').textContent = item.request_code;
  $('#waitlistManageStatus').textContent = labels[item.status] || item.status;
  $('#waitlistManageStatus').className = `manage-status status-${item.status}`;
  $('#waitlistManageDay').textContent = String(date.getDate());
  $('#waitlistManageMonth').textContent = date.toLocaleDateString('ru-RU', { month: 'short' }).replace('.', '');
  $('#waitlistManageDate').textContent = date.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#waitlistManagePeriod').textContent = periodLabel(item.time_period);
  $('#cancelWaitlist').hidden = !['waiting', 'contacted'].includes(item.status);
}

async function loadRequest(keepOnNetworkError = false, closedOnly = false, refreshOffer = true) {
  const revision = ++requestRevision;
  if (!/^[0-9a-f-]{36}$/i.test(token)) return showError();
  try {
    const { data, error } = await db.rpc(organizationScope ? 'get_minuta_waitlist_request_v111' : 'get_waitlist_request', { p_token: token });
    if (revision !== requestRevision) return;
    if (error) return keepOnNetworkError ? undefined : showError(true);
    if (!data?.length) return keepOnNetworkError ? undefined : showError();
    const status = data[0].status;
    if (!['waiting','contacted','booked','closed','cancelled'].includes(status)
        || (closedOnly && ['waiting','contacted'].includes(status))) return keepOnNetworkError ? undefined : showError(true);
    $('#waitlistManageLoading').hidden = true;
    $('#waitlistManageError').hidden = true;
    $('#waitlistManageContent').hidden = false;
    renderRequest(data[0]);
    if (refreshOffer && offerController) {
      const offer = await offerController.load();
      if (revision !== requestRevision) return;
      if (offer) uncertain = false;
    } else {
      uncertain = false;
      if (!closedOnly && offerId) renderOffer({error:'Ссылка предложения недействительна. Попросите новую ссылку.'});
    }
    syncActions();
    return status;
  } catch { if (revision === requestRevision && !keepOnNetworkError) showError(true); }
}

function showError(networkError = false) {
  $('#waitlistManageLoading').hidden = true;
  $('#waitlistManageContent').hidden = true;
  $('#waitlistManageError').hidden = false;
  $('#waitlistManageError h1').textContent = networkError ? 'Не удалось загрузить заявку' : 'Заявка не найдена';
  $('#waitlistManageError p').textContent = networkError
    ? 'Проверьте соединение и повторите попытку позже.'
    : 'Проверьте ссылку или выберите свободное время заново.';
}

$('#cancelWaitlist').addEventListener('click', async () => {
  if (accepting || cancelling || uncertain || !['waiting','contacted'].includes(requestStatus) || !confirm('Отменить заявку в листе ожидания?')) return;
  cancelling = true;
  requestRevision++;
  offerController?.invalidate();
  syncActions();
  try {
    let result;
    try {
      const { data, error } = await db.rpc(organizationScope ? 'cancel_minuta_waitlist_request_v111' : 'cancel_waitlist_request', { p_token: token });
      if (!error && ['cancelled','closed','booked'].includes(data)) result = data;
    } catch { /* The write may have succeeded. Check the current request before retrying. */ }
    const latest = await loadRequest(true, Boolean(result));
    const status = latest || result;
    if (!latest) {
      if (result) renderRequest({ ...lastRequest, status:result });
      else markUnknown('Обновите заявку, чтобы проверить результат отмены.');
      if (offerController) renderOffer({error:result
        ? 'Заявка закрыта. Обновите предложение для сверки.'
        : 'Результат отмены не подтверждён. Обновите предложение.'});
    }
    if (status === 'cancelled') notify('Заявка отменена');
    else if (['booked','closed'].includes(status)) notify('Заявка уже закрыта. Отмена не выполнена.');
    else notify('Не удалось отменить заявку или подтвердить результат. Проверьте соединение и обновите страницу.');
  } finally { cancelling = false; syncActions(); }
});

function renderOffer({offer,loading,error}) {
  const inactive = ['closed','cancelled','booked'].includes(requestStatus);
  if (!loading && offer?.state === 'accepted' && ['closed','cancelled'].includes(requestStatus)) {
    error = 'Статусы заявки и предложения расходятся. Обновите предложение и уточните результат у мастера.';
    offer = null;
  }
  if (!loading && !error && inactive && offer?.state === 'offered') {
    offer = { ...offer, state:'expired', reason:'request_closed' };
  }
  const accepted = offer?.state === 'accepted';
  const cancelledVisit = accepted && offer.booking.status === 'cancelled';
  if (!loading && error && offerController && (!inactive || accepting || uncertain || requestStatus === 'booked')) {
    markUnknown('Результат не подтверждён. Обновите предложение и проверьте заявку.');
  }
  if (!loading && offer?.state === 'expired' && offer.reason === 'request_closed' && !inactive) {
    markUnknown('Заявка закрыта или отменена. Обновите предложение, чтобы уточнить статус.');
    void loadRequest(true, true, false);
  }
  if (accepted) {
    requestStatus = 'booked';
    $('#waitlistManageStatus').textContent = cancelledVisit ? 'Запись отменена' : 'Запись создана';
    $('#waitlistManageStatus').className = cancelledVisit ? 'manage-status' : 'manage-status status-booked';
    $('#cancelWaitlist').hidden = true;
    const policy = $('.manage-policy');
    if (policy) policy.textContent = cancelledVisit ? 'Предложение было принято, но визит отменён.' : 'Предложение принято. Дата и время визита указаны в записи.';
  }
  const note = $('#waitlistOfferReason').nextElementSibling;
  if (note?.tagName === 'P') note.hidden = Boolean(error) || !offer || offer.state !== 'offered';
  $('#waitlistOffer').hidden=false;
  if (!offerController) $('#waitlistOfferAccept').disabled = true;
  canAccept = !loading && !error && offer?.state === 'offered';
  syncActions();
  $('#waitlistOfferReload').disabled=Boolean(loading);
  $('#waitlistOfferState').textContent=loading?'Проверяем предложение…':error?'Не удалось подтвердить':offerApi.labels[offer.state];
  $('#waitlistOfferDetails').textContent=offer?`${offer.bookingDate} · ${offer.bookingTime.slice(0,5)} · ${offer.priceRub} ₽ · ${offer.durationMinutes} мин. ${accepted ? '' : 'Срок ответа до ' + offerApi.dateText(offer.expiresAt) + ' (Самара).'}`:'';
  $('#waitlistOfferReason').textContent=error||offerApi.reasons[offer?.reason]||'';
  const booking=$('#waitlistOfferBooking'); booking.hidden=loading||error||cancelledVisit||!accepted;
  booking.removeAttribute('href');
  if(!booking.hidden){const url=new URL('booking.html',location.href);url.hash=new URLSearchParams({token:offer.booking.manageToken}).toString();booking.href=url.href;}
}

loadRequest();
