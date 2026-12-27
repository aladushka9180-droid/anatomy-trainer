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
    if (accepting || cancelling) return;
    if (event.detail) lastAcceptClick = { at:event.timeStamp, x:event.clientX, y:event.clientY };
    accepting = true;
    $('#cancelWaitlist').disabled = true;
    try { await offerController.accept(); }
    finally { accepting = false; $('#cancelWaitlist').disabled = false; }
  });
  $('#waitlistOfferReload').addEventListener('click',()=>offerController.load());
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

async function loadRequest(keepOnNetworkError = false) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return showError();
  try {
    const { data, error } = await db.rpc(organizationScope ? 'get_minuta_waitlist_request_v111' : 'get_waitlist_request', { p_token: token });
    if (error) return keepOnNetworkError ? undefined : showError(true);
    if (!data?.length) return showError();
    $('#waitlistManageLoading').hidden = true;
    $('#waitlistManageError').hidden = true;
    $('#waitlistManageContent').hidden = false;
    renderRequest(data[0]);
    if (offerController) await offerController.load();
    else if (offerId) renderOffer({error:'Ссылка предложения недействительна. Попросите новую ссылку.'});
    return data[0].status;
  } catch { if (!keepOnNetworkError) showError(true); }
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
  if (accepting || cancelling || !confirm('Отменить заявку в листе ожидания?')) return;
  const button = $('#cancelWaitlist');
  cancelling = true;
  button.disabled = true;
  try {
    let result;
    try {
      const { data, error } = await db.rpc(organizationScope ? 'cancel_minuta_waitlist_request_v111' : 'cancel_waitlist_request', { p_token: token });
      if (!error) result = data;
    } catch { /* The write may have succeeded. Check the current request before retrying. */ }
    const status = await loadRequest(!result) || result;
    if (status === 'cancelled') notify('Заявка отменена');
    else if (['booked','closed'].includes(status)) notify('Заявка уже закрыта. Отмена не выполнена.');
    else notify('Не удалось отменить заявку или подтвердить результат. Проверьте соединение и обновите страницу.');
  } finally { cancelling = false; button.disabled = false; }
});

function renderOffer({offer,loading,error}) {
  const accepted = offer?.state === 'accepted';
  const inactive = ['closed','cancelled','booked'].includes(requestStatus);
  if (accepted) {
    requestStatus = 'booked';
    $('#waitlistManageStatus').textContent = 'Запись создана';
    $('#waitlistManageStatus').className = 'manage-status status-booked';
    $('#cancelWaitlist').hidden = true;
    const policy = $('.manage-policy');
    if (policy) policy.textContent = 'Предложение принято. Дата и время визита указаны в записи.';
  }
  const note = $('#waitlistOfferReason').nextElementSibling;
  if (note?.tagName === 'P') note.hidden = accepted || offer?.state === 'expired' || offer?.state === 'busy';
  $('#waitlistOffer').hidden=false;
  $('#waitlistOfferAccept').disabled=Boolean(loading)||inactive||!offer||offer.state!=='offered';
  $('#waitlistOfferAccept').hidden=accepted || inactive;
  $('#waitlistOfferReload').disabled=Boolean(loading);
  $('#waitlistOfferState').textContent=loading?'Проверяем предложение…':error?'Не удалось подтвердить':offerApi.labels[offer.state];
  $('#waitlistOfferDetails').textContent=offer?`${offer.bookingDate} · ${offer.bookingTime.slice(0,5)} · ${offer.priceRub} ₽ · ${offer.durationMinutes} мин. ${accepted ? '' : 'Срок ответа до ' + offerApi.dateText(offer.expiresAt) + ' (Самара).'}`:'';
  $('#waitlistOfferReason').textContent=error||offerApi.reasons[offer?.reason]||'';
  const booking=$('#waitlistOfferBooking'); booking.hidden=loading||error||offer?.state!=='accepted';
  booking.removeAttribute('href');
  if(!booking.hidden){const url=new URL('booking.html',location.href);url.hash=new URLSearchParams({token:offer.booking.manageToken}).toString();booking.href=url.href;}
}

loadRequest();
