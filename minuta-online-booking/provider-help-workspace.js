(() => {
  'use strict';

  const dashboard = document.querySelector('#dashboard');
  if (!dashboard || document.querySelector('#providerHelpWorkspace')) return;

  const HELP_TYPES = new Set(['index', 'article', 'category']);
  const SAFE_KEY = /^[a-z0-9][a-z0-9-]{0,79}$/;
  const SENSITIVE_PARAM = /^(?:access|refresh|id)?_?token$|^(?:code|session|password|secret)$/i;
  const HELP_BASE_PATH = new URL('help/', window.location.href).pathname;
  const HELP_LINK_SELECTOR = '.provider-help-link, .mobile-help-shortcut, .settings-help-link';
  const workspace = document.createElement('section');
  workspace.id = 'providerHelpWorkspace';
  workspace.className = 'provider-help-workspace';
  workspace.setAttribute('role', 'dialog');
  workspace.setAttribute('aria-modal', 'true');
  workspace.setAttribute('aria-labelledby', 'providerHelpWorkspaceTitle');
  workspace.hidden = true;
  workspace.innerHTML = `
    <header class="provider-help-workspace-bar">
      <button class="provider-help-workspace-back" type="button" data-provider-help-back>
        <svg class="ui-icon" aria-hidden="true"><use href="ui-icons.svg#icon-arrow-left"></use></svg>
        <span>Назад в Eldion Pro</span>
      </button>
      <div class="provider-help-workspace-heading">
        <small>Eldion Pro</small>
        <strong id="providerHelpWorkspaceTitle">База знаний</strong>
      </div>
      <a class="provider-help-workspace-external" href="help/index.html" target="_blank" rel="noopener noreferrer">
        <span>Открыть отдельно</span>
        <svg class="ui-icon" aria-hidden="true"><use href="ui-icons.svg#icon-external"></use></svg>
      </a>
    </header>
    <div class="provider-help-workspace-stage">
      <p class="provider-help-workspace-loading" role="status">Открываем инструкцию…</p>
      <iframe title="База знаний Eldion Pro" loading="eager" referrerpolicy="no-referrer"></iframe>
    </div>`;
  document.body.append(workspace);

  const frame = workspace.querySelector('iframe');
  const loading = workspace.querySelector('.provider-help-workspace-loading');
  const backButton = workspace.querySelector('[data-provider-help-back]');
  const externalLink = workspace.querySelector('.provider-help-workspace-external');
  const title = workspace.querySelector('#providerHelpWorkspaceTitle');
  let activeRoute = null;
  let returnFocus = null;
  let lastSearch = '';
  let originScrollY = 0;
  let originUrl = null;
  let frameRouteUrl = '';
  const loadedFrames = new WeakMap();
  const seenDocuments = new WeakSet();
  let stepSession = {};
  let pendingStep = null;
  let readyStep = null;
  let suspendedForLogin = false;

  function routeFromProviderUrl(url = new URL(window.location.href)) {
    const type = url.searchParams.get('help');
    if (!HELP_TYPES.has(type)) return null;
    if (type === 'article') {
      const slug = url.searchParams.get('slug') || '';
      return SAFE_KEY.test(slug) ? { type, slug } : { type:'index' };
    }
    if (type === 'category') {
      const category = url.searchParams.get('category') || '';
      return SAFE_KEY.test(category) ? { type, category } : { type:'index' };
    }
    return { type:'index' };
  }

  function routeFromHelpUrl(value, base = window.location.href) {
    let url;
    try { url = new URL(value, base); } catch { return null; }
    if (url.origin !== window.location.origin) return null;
    const path = url.pathname;
    if (path === HELP_BASE_PATH || path === `${HELP_BASE_PATH}index.html`) return { type:'index' };
    if (path === `${HELP_BASE_PATH}article.html`) {
      const slug = url.searchParams.get('slug') || '';
      return SAFE_KEY.test(slug) ? { type:'article', slug } : null;
    }
    if (path === `${HELP_BASE_PATH}category.html`) {
      const category = url.searchParams.get('category') || '';
      return SAFE_KEY.test(category) ? { type:'category', category } : null;
    }
    return null;
  }

  function helpUrl(route) {
    if (route.type === 'article') return `help/article.html?slug=${encodeURIComponent(route.slug)}`;
    if (route.type === 'category') return `help/category.html?category=${encodeURIComponent(route.category)}`;
    return 'help/index.html';
  }

  function cleanProviderUrl(value = window.location.href) {
    const url = new URL(value, window.location.href);
    url.searchParams.delete('help');
    url.searchParams.delete('slug');
    url.searchParams.delete('category');
    [...url.searchParams.keys()].forEach(key => { if (SENSITIVE_PARAM.test(key)) url.searchParams.delete(key); });
    if (/(?:access|refresh|id)?_?token|code|session|password|secret/i.test(url.hash)) url.hash = '';
    return `${url.pathname}${url.search}${url.hash}`;
  }

  function providerUrlForRoute(route) {
    const url = new URL(window.location.href);
    url.searchParams.delete('slug');
    url.searchParams.delete('category');
    [...url.searchParams.keys()].forEach(key => { if (SENSITIVE_PARAM.test(key)) url.searchParams.delete(key); });
    if (/(?:access|refresh|id)?_?token|code|session|password|secret/i.test(url.hash)) url.hash = '';
    url.searchParams.set('help', route.type);
    if (route.type === 'article') url.searchParams.set('slug', route.slug);
    if (route.type === 'category') url.searchParams.set('category', route.category);
    return `${url.pathname}${url.search}${url.hash}`;
  }

  function stateForRoute(route, depth, canGoBack) {
    return {
      ...(window.history.state || {}),
      providerHelpWorkspace:true,
      providerHelpType:route.type,
      providerHelpDepth:depth,
      providerHelpCanGoBack:canGoBack,
      providerHelpOriginUrl:originUrl,
      providerHelpOriginScroll:originScrollY
    };
  }

  function updateFrame(route, { force = false } = {}) {
    const next = helpUrl(route);
    activeRoute = route;
    title.textContent = route.type === 'article' ? 'Инструкция' : route.type === 'category' ? 'Раздел базы знаний' : 'База знаний';
    externalLink.href = next;
    if (force || frameRouteUrl !== next) {
      loading.hidden = false;
      if (frameRouteUrl && frame.contentWindow) frame.contentWindow.location.replace(next);
      else frame.src = next;
      frameRouteUrl = next;
    } else loading.hidden = true;
  }

  // A hidden iframe may have traversed back to a previous article. Do not
  // expose its lazy images while the next article is committing. Leave the
  // iframe's viewport intact for the new document's responsive breakpoints.
  let releaseArticle = null;
  function coverPreviousArticle(route) {
    if (route.type !== 'article' || !frameRouteUrl) return false;
    const doc = frame.contentDocument;
    const root = doc?.documentElement;
    const view = doc?.defaultView;
    const previous = doc && routeFromHelpUrl(doc.URL);
    if (!root || !view || doc.readyState !== 'complete' ||
        previous?.type !== 'article' || previous.slug === route.slug) return false;
    const navigation = view.navigation;
    const display = root.style.getPropertyValue('display');
    const priority = root.style.getPropertyPriority('display');
    function release(event) {
      if ((event && !event.isTrusted) || releaseArticle !== release) return;
      releaseArticle = null;
      view.removeEventListener('pagehide', release);
      frame.removeEventListener('error', release);
      navigation?.removeEventListener('navigateerror', release);
      if (display) root.style.setProperty('display', display, priority);
      else root.style.removeProperty('display');
    }
    releaseArticle = release;
    view.addEventListener('pagehide', release);
    frame.addEventListener('error', release);
    navigation?.addEventListener('navigateerror', release);
    root.style.setProperty('display', 'none', 'important');
    return true;
  }

  function openWorkspace(route, { focus = true, restore = null } = {}) {
    const ready = readyStep;
    readyStep = pendingStep = null;
    if (dashboard.hidden) {
      suspendedForLogin = true;
      return;
    }
    suspendedForLogin = false;
    const state = window.history.state || {};
    originUrl = typeof state.providerHelpOriginUrl === 'string' ? state.providerHelpOriginUrl : cleanProviderUrl();
    originScrollY = Number.isFinite(state.providerHelpOriginScroll) ? state.providerHelpOriginScroll : window.scrollY;
    if (!state.providerHelpWorkspace) {
      window.history.replaceState(cleanHelpState(state), '', originUrl);
      window.history.pushState(stateForRoute(route, 1, true), '', providerUrlForRoute(route));
    }
    releaseArticle?.();
    const replacing = focus && workspace.hidden && coverPreviousArticle(route);
    workspace.hidden = false;
    document.body.classList.add('provider-help-open');
    dashboard.setAttribute('aria-hidden', 'true');
    try {
      updateFrame(route, { force:replacing });
    } catch (error) {
      releaseArticle?.();
      throw error;
    }
    if (ready) ready(restore);
    else pendingStep = restore;
    if (focus) requestAnimationFrame(() => backButton.focus({ preventScroll:true }));
  }

  function hideWorkspace({ restoreFocus = true, restoreScroll = true } = {}) {
    readyStep = pendingStep = null;
    stepSession = {};
    if (workspace.hidden) return;
    workspace.hidden = true;
    releaseArticle?.();
    document.body.classList.remove('provider-help-open');
    dashboard.removeAttribute('aria-hidden');
    activeRoute = null;
    lastSearch = '';
    requestAnimationFrame(() => {
      if (restoreScroll) window.scrollTo({ top:originScrollY, left:0, behavior:'auto' });
      if (restoreFocus && returnFocus?.isConnected) returnFocus.focus({ preventScroll:true });
    });
  }

  function returnToProvider() {
    const state = window.history.state || {};
    const depth = Math.max(0, Number(state.providerHelpDepth) || 0);
    if (state.providerHelpCanGoBack && depth > 0) {
      window.history.go(-depth);
      return;
    }
    const next = typeof state.providerHelpOriginUrl === 'string' ? state.providerHelpOriginUrl : cleanProviderUrl();
    window.history.replaceState(cleanHelpState(state), '', next);
    hideWorkspace();
  }

  function openProviderAction(url) {
    const requestedView = url.searchParams.get('section') || url.searchParams.get('view');
    if (!requestedView) {
      returnToProvider();
      return;
    }
    if (typeof window.setProviderView !== 'function') {
      window.location.assign(cleanProviderUrl(url.href));
      return;
    }
    const state = window.history.state || {};
    window.history.replaceState(cleanHelpState(state), '', cleanProviderUrl(originUrl || window.location.href));
    hideWorkspace({ restoreFocus:false, restoreScroll:false });
    window.setProviderView(requestedView, { historyMode:'push', focusHeading:true });
  }

  function cleanHelpState(value = {}) {
    const state = { ...value };
    for (const key of Object.keys(state)) if (key.startsWith('providerHelp')) delete state[key];
    return state;
  }

  function navigateHelp(route, { replace = false } = {}) {
    if (!activeRoute) {
      originUrl = cleanProviderUrl();
      originScrollY = window.scrollY;
    }
    const state = window.history.state || {};
    const currentDepth = Math.max(0, Number(state.providerHelpDepth) || 0);
    const firstEntry = !state.providerHelpWorkspace;
    const depth = firstEntry ? 1 : replace ? currentDepth : currentDepth + 1;
    const canGoBack = firstEntry ? true : state.providerHelpCanGoBack !== false;
    window.history[replace ? 'replaceState' : 'pushState'](stateForRoute(route, depth, canGoBack), '', providerUrlForRoute(route));
    openWorkspace(route);
  }

  function prepareFrame(load) {
    if (!load?.isTrusted) return;
    let doc;
    try { doc = frame.contentDocument; } catch {}
    if (doc && seenDocuments.has(doc)) {
      pendingStep = null;
      return;
    }
    const restore = pendingStep;
    readyStep = pendingStep = null;
    if (!doc) return;
    seenDocuments.add(doc);
    const initialY = doc.defaultView?.scrollY;
    doc.body?.setAttribute('data-provider-embedded', 'true');
    const input = doc.querySelector('#helpSearchInput');
    if (input && lastSearch && !workspace.hidden) {
      input.value = lastSearch;
      input.focus();
      input.dispatchEvent(new Event('input'));
    }
    const record = { url:frameRouteUrl, view:frame.contentWindow, session:stepSession };
    // Keep the child identity in memory only. Never change the parent history.
    const child = doc.defaultView;
    const childEntry = child.navigation?.currentEntry;
    let releaseMode = null;
    function protectStep(proof) {
      if (early || !childEntry?.key || !childEntry.id ||
          proof.childKey !== childEntry.key || proof.childId !== childEntry.id) return;
      function sameChild() {
        return frame.contentDocument === doc && doc.defaultView === child &&
          child.navigation?.currentEntry === childEntry;
      }
      function release() {
        if (releaseMode !== release) return;
        releaseMode = null;
        if (sameChild() && child.history.scrollRestoration === 'manual') {
          child.history.scrollRestoration = 'auto';
        }
      }
      if (!sameChild() || child.history.scrollRestoration !== 'auto') return;
      // Only the synchronous traversal load, through the next rendering opportunity.
      // The callback restores the mode only. It never scrolls or refocuses the user.
      window.requestAnimationFrame(release);
      releaseMode = release;
      child.history.scrollRestoration = 'manual';
    }
    let untouched = true;
    function cancel() {
      releaseMode?.();
      untouched = false;
      record.step = null;
      record.kept = false;
    }
    doc.addEventListener('click', event => {
      if (event.isTrusted) cancel();
      const link = event.target.closest?.('a[href]');
      if (!link) return;
      const href = link.getAttribute('href');
      if (href.startsWith('#')) {
        const target = doc.getElementById(href.slice(1));
        if (!target) return;
        event.preventDefault();
        if (event.isTrusted && link.matches('#articleToc nav a') && /^step-[1-9]\d*$/.test(target.id) &&
            target.matches('#articleSteps > .article-step') && currentArticle()) {
          record.step = target.id;
        }
        if (target.tagName === 'DETAILS') target.open = true;
        target.tabIndex = -1;
        target.focus({ preventScroll:true });
        target.scrollIntoView({ block:'start' });
        return;
      }
      const url = new URL(link.href, frame.contentWindow.location.href);
      const route = routeFromHelpUrl(url.href, frame.contentWindow.location.href);
      if (route) {
        event.preventDefault();
        if (input) lastSearch = link.closest('#searchResults') ? input.value : '';
        navigateHelp(route);
        return;
      }
      if (url.origin === window.location.origin && /\/provider\.html$/.test(url.pathname)) {
        event.preventDefault();
        openProviderAction(url);
        return;
      }
      if (['http:', 'https:'].includes(url.protocol)) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
    }, true);
    loading.hidden = true;
    const entry = window.navigation?.currentEntry;
    function currentArticle() {
      const route = routeFromProviderUrl();
      return entry && entry === window.navigation?.currentEntry &&
        loadedFrames.get(entry) === record && record.session === stepSession &&
        !workspace.hidden && !dashboard.hidden && window.history.state?.providerHelpWorkspace &&
        route?.type === 'article' && activeRoute?.type === 'article' && route.slug === activeRoute.slug &&
        window.history.state.providerHelpType === 'article' && record.url === helpUrl(activeRoute) &&
        record.url === frameRouteUrl && record.view === frame.contentWindow &&
        frame.contentDocument === doc && doc.defaultView === record.view && doc.readyState === 'complete' &&
        doc.URL === new URL(record.url, window.location.href).href;
    }
    if (!entry || !activeRoute || !window.history.state?.providerHelpWorkspace) return;
    const previous = loadedFrames.get(entry);
    const route = routeFromProviderUrl();
    const traversal = doc.defaultView?.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'back_forward';
    const early = !restore && traversal && !workspace.hidden && !dashboard.hidden &&
      previous?.session === stepSession && previous.view === record.view &&
      route?.type === 'article' && previous.url === helpUrl(route) &&
      doc.URL === new URL(previous.url, window.location.href).href;
    if (early) record.url = previous.url;
    else {
      if (doc.URL !== new URL(frameRouteUrl, window.location.href).href) return;
      loadedFrames.set(entry, record);
      if (!currentArticle()) return;
    }

    // A scroll event can come from the anchor itself. Cancel on user input instead.
    function userInput(event) {
      if (!event.isTrusted || (event.type === 'pointerdown' && event.button > 2)) return;
      if (event.type === 'keydown' && (['Alt', 'Meta'].includes(event.key) ||
          ((event.altKey || event.metaKey) && ['ArrowLeft', 'ArrowRight'].includes(event.key)))) return;
      cancel();
    }
    for (const name of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
      doc.addEventListener(name, userInput, { capture:true, passive:true });
    }
    // A scrollbar drag need not deliver a pointer event to the document.
    doc.defaultView.addEventListener('pagehide', event => {
      if (!event.isTrusted) return;
      releaseMode?.();
      if (!record.step) return;
      const target = doc.getElementById(record.step);
      const margin = target && doc.defaultView?.getComputedStyle(target).scrollMarginTop;
      const top = target?.getBoundingClientRect().top;
      record.kept = !!target && /^\d+(?:\.\d+)?px$/.test(margin) &&
        Math.abs(top - parseFloat(margin)) < 0.5;
      if (!record.kept) cancel();
      else {
        record.alignedY = doc.defaultView.scrollY;
        if (childEntry && child.navigation?.currentEntry === childEntry) {
          record.childKey = childEntry.key;
          record.childId = childEntry.id;
        }
      }
    });
    // Claim this selection once. A different Document cannot inherit a pending claim.
    const step = previous?.kept && previous.step;
    if (step) previous.step = null;
    function finish(proof) {
      if (early) {
        if (proof !== previous || loadedFrames.get(entry) !== previous || frame.contentDocument !== doc ||
            entry !== window.navigation?.currentEntry || record.url !== frameRouteUrl) return;
        loadedFrames.set(entry, record);
      }
      if (!step || !untouched || previous !== proof || proof.session !== stepSession ||
          proof.url !== record.url || proof.view !== record.view || !currentArticle() ||
          !traversal) return;
      const target = doc.getElementById(step);
      if (!target?.matches('#articleSteps > .article-step')) return;
      // History can restore the exact previous offset against a shorter article layout.
      const y = doc.defaultView.scrollY;
      // Only correct a nonzero offset synchronously in load. A later pop can hide a scrollbar round trip.
      if (y !== initialY) return;
      if (y !== 0 && (early || !(y > 0 && y === proof.alignedY && target.getBoundingClientRect().top < 0))) return;
      protectStep(proof);
      record.step = target.id;
      if (target.tagName === 'DETAILS') target.open = true;
      target.scrollIntoView({ block:'start', behavior:'instant' });
    }
    if (early) readyStep = finish;
    else finish(restore);
  }

  document.addEventListener('click', event => {
    const link = event.target.closest?.(HELP_LINK_SELECTOR);
    if (!link) return;
    const route = routeFromHelpUrl(link.href);
    if (!route) return;
    event.preventDefault();
    returnFocus = link;
    navigateHelp(route);
  }, true);

  frame.addEventListener('load', prepareFrame);
  backButton.addEventListener('click', returnToProvider);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !workspace.hidden) {
      event.preventDefault();
      returnToProvider();
    }
  });

  const helpTransitions = new WeakSet();
  window.addEventListener('popstate', event => {
    const route = routeFromProviderUrl();
    if (route || !workspace.hidden) helpTransitions.add(event);
    if (!route) return hideWorkspace();
    // Back/Forward already restores the child of a completed entry in this workspace.
    let restore = null;
    const loaded = loadedFrames.get(window.navigation?.currentEntry);
    if (event.isTrusted && event.state?.providerHelpWorkspace && activeRoute &&
        loaded?.url === helpUrl(route) && loaded.view === frame.contentWindow) {
      frameRouteUrl = loaded.url;
      if (route.type === 'article' && loaded.session === stepSession) restore = loaded;
    }
    openWorkspace(route, { focus:false, restore });
  });

  const sessionObserver = new MutationObserver(() => {
    const route = routeFromProviderUrl();
    if (dashboard.hidden) {
      if (!workspace.hidden) {
        suspendedForLogin = true;
        hideWorkspace({ restoreFocus:false });
      }
      return;
    }
    if (route && (suspendedForLogin || workspace.hidden)) openWorkspace(route, { focus:false });
  });
  sessionObserver.observe(dashboard, { attributes:true, attributeFilter:['hidden'] });

  const initialRoute = routeFromProviderUrl();
  if (initialRoute) openWorkspace(initialRoute, { focus:false });

  window.MinutaProviderHelpWorkspace = Object.freeze({
    routeFromProviderUrl,
    routeFromHelpUrl,
    handlesCurrentHistory:event => helpTransitions.has(event) || !workspace.hidden || Boolean(routeFromProviderUrl()),
    navigate:route => HELP_TYPES.has(route?.type) && navigateHelp(route),
    close:returnToProvider
  });
})();
