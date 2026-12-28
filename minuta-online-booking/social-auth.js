(function () {
  const FLOW_KEY = 'minuta-social-auth-flow-v1';
  const VK_CLIENT_ID = '54976599';
  const VK_AUTHORIZE_URL = 'https://id.vk.ru/authorize';
  const VK_STATE_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
  const VK_VERIFIER_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
  const RANDOM_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const CLIENT_ONLY = Object.freeze(['vk', 'google']);
  let activeFlowAttempt = null;
  const PROVIDERS = Object.freeze({
    telegram: Object.freeze({ id:'custom:telegram', label:'Telegram' }),
    google: Object.freeze({ id:'google', label:'Gmail' }),
    vk: Object.freeze({ id:'vk', label:'VK ID' }),
    yandex: Object.freeze({ id:'custom:yandex', label:'Яндекс ID' })
  });

  function definition(key) {
    const provider = PROVIDERS[String(key || '').toLowerCase()];
    if (!provider) throw new Error('social_provider_unknown');
    return provider;
  }

  // VK ID and Gmail are client-only.
  function enabled(key, context = 'provider') {
    const name = String(key || '').toLowerCase();
    if (CLIENT_ONLY.includes(name) && context !== 'client') return false;
    return window.MINUTA_CONFIG?.socialAuthProviders?.[name] === true;
  }

  function flow() {
    try {
      const value = JSON.parse(sessionStorage.getItem(FLOW_KEY) || 'null');
      if (!value || !PROVIDERS[value.provider] || !['client-login','provider-login','provider-link'].includes(value.mode)) return null;
      if (Date.now() - Number(value.startedAt || 0) > 15 * 60 * 1000) return null;
      if (value.provider === 'vk') {
        if (value.mode !== 'client-login' || !VK_VERIFIER_PATTERN.test(value.verifier || '') || !VK_STATE_PATTERN.test(value.state || '')) return null;
      }
      return value;
    } catch { return null; }
  }

  function clearFlow() {
    activeFlowAttempt = null;
    try { sessionStorage.removeItem(FLOW_KEY); } catch {}
  }

  function saveFlow(provider, mode, extra = {}) {
    const attempt = {};
    activeFlowAttempt = attempt;
    try { sessionStorage.setItem(FLOW_KEY, JSON.stringify({ ...extra, provider, mode, startedAt:Date.now() })); } catch {}
    return attempt;
  }

  function callbackUrl(page) {
    const url = new URL(page, location.href);
    url.searchParams.set('social_auth', '1');
    try { const link = new URL(location.href).searchParams.get('link'); if (link) url.searchParams.set('link', link); } catch {}
    return url.href;
  }

  function vkRedirectUri(page) {
    const url = new URL(page || 'my-bookings.html', location.href);
    url.search = '';
    url.hash = '';
    return url.href;
  }

  function randomToken(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    let value = '';
    for (const byte of bytes) value += RANDOM_ALPHABET[byte & 63];
    return value;
  }

  async function pkceChallenge(verifier) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    let binary = '';
    for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function startVkClientLogin(page) {
    const verifier = randomToken(64);
    const state = randomToken(40);
    const challenge = await pkceChallenge(verifier);
    saveFlow('vk', 'client-login', { verifier, state });
    const url = new URL(VK_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      response_type:'code',
      client_id:VK_CLIENT_ID,
      redirect_uri:vkRedirectUri(page),
      state,
      code_challenge:challenge,
      code_challenge_method:'S256'
    }).toString();
    location.assign(url.href);
    return { provider:'vk', redirect:url.href };
  }

  async function start(db, key, mode, page, userId, onLink) {
    const provider = definition(key);
    const context = mode === 'client-login' ? 'client' : 'provider';
    if (!enabled(key, context)) throw new Error('social_provider_disabled');
    if (!navigator.onLine) throw new Error('social_auth_offline');
    if (String(key).toLowerCase() === 'vk') return startVkClientLogin(page);
    const link = mode==='provider-link';
    const attempt = saveFlow(key,mode,link ? {userId} : {});
    const options = { redirectTo:callbackUrl(page) };
    if (link && onLink) options.skipBrowserRedirect = true;
    try {
      const result = link
        ? await db.auth.linkIdentity({ provider:provider.id, options })
        : await db.auth.signInWithOAuth({ provider:provider.id, options });
      if (result.error) throw result.error;
      if (link && onLink) await onLink(result.data,()=>activeFlowAttempt===attempt);
      return result.data;
    } catch (error) {
      if (activeFlowAttempt === attempt) clearFlow();
      throw error;
    }
  }

  function vkCallbackPayload(search = location.search) {
    try {
      const params = new URLSearchParams(search);
      let value = null;
      const raw = params.get('payload');
      if (raw) {
        value = JSON.parse(raw);
      } else if (params.has('code')) {
        value = { code:params.get('code'), state:params.get('state'), device_id:params.get('device_id'), type:params.get('type') };
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      const code = typeof value.code === 'string' ? value.code : '';
      const state = typeof value.state === 'string' ? value.state : '';
      const deviceId = typeof value.device_id === 'string' ? value.device_id : typeof value.device_id === 'number' ? String(value.device_id) : '';
      const type = typeof value.type === 'string' ? value.type : '';
      if (!code || !state || !deviceId) return null;
      if (type && type !== 'code_v2') return null;
      return { code, state, device_id:deviceId, type:type || 'code_v2' };
    } catch { return null; }
  }

  function render(root = document, context = 'provider') {
    root.querySelectorAll('[data-social-auth-provider]').forEach(button => {
      const key = button.dataset.socialAuthProvider;
      const isEnabled = enabled(key, context);
      button.disabled = !isEnabled;
      button.classList.toggle('is-disabled', !isEnabled);
      button.setAttribute('aria-disabled', String(!isEnabled));
      const state = button.querySelector('[data-social-auth-state]');
      if (state) state.textContent = isEnabled ? '' : 'Не подключён';
    });
  }

  function isLinked(user, key) {
    const id = definition(key).id;
    return Boolean(user?.identities?.some(identity => identity?.provider === id));
  }

  function message(error) {
    const raw = `${error?.message || error || ''}`.toLowerCase();
    if (raw.includes('social_provider_disabled')) return 'Этот способ входа ещё не подключён.';
    if (raw.includes('social_auth_offline')) return 'Для входа через внешний сервис нужен интернет.';
    if (raw.includes('social_auth_not_deployed')) return 'Серверная часть внешнего входа ещё не активирована.';
    if (/identity.*already|already.*linked|conflict/.test(raw)) return 'Этот аккаунт уже привязан к другому пользователю.';
    if (/provider.*not.*found|unsupported.*provider/.test(raw)) return 'Провайдер ещё не активирован на сервере.';
    return 'Не удалось выполнить вход. Попробуйте ещё раз.';
  }

  window.MinutaSocialAuth = Object.freeze({ PROVIDERS, enabled, flow, clearFlow, start, render, isLinked, message, vkCallbackPayload });
})();
