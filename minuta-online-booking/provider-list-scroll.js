// Progressive enhancement only. Native scrolling, focus and swipe handlers stay in charge.
(() => {
  const root = document.documentElement;
  const body = document.body;
  if (!body?.classList.contains('provider-body') || root.hasAttribute('data-pro-rails')) return;

  // If the OS reserves space for scrollbars, keep its normal visible rail and hit area.
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;inset:0 auto auto 0;width:64px;height:64px;overflow:scroll;visibility:hidden;pointer-events:none';
  body.append(probe);
  function updateRails() {
    const overlay = probe.offsetWidth > 0 && probe.offsetWidth === probe.clientWidth;
    root.dataset.proRails = overlay ? 'overlay' : 'native';
  }
  updateRails();
  if (window.ResizeObserver) new ResizeObserver(updateRails).observe(probe);
  else probe.remove();

  const timers = new WeakMap();
  document.addEventListener('scroll', event => {
    if (root.dataset.proRails !== 'overlay') return;
    const area = event.target === document ? root : event.target;
    if (!(area instanceof HTMLElement) || area.id === 'newBookingClientSuggestions') return;
    if (!timers.has(area)) area.setAttribute('data-pro-scrolling', '');
    clearTimeout(timers.get(area));
    timers.set(area, setTimeout(() => {
      timers.delete(area);
      area.removeAttribute('data-pro-scrolling');
    }, 750));
  }, { capture: true, passive: true });

  const clients = document.getElementById('clientsList');
  const nav = document.querySelector('.provider-mobile-nav');
  const viewport = window.visualViewport;
  const compact = window.matchMedia?.('(max-width:980px)');
  let frame = 0;
  function fit() {
    frame = 0;
    const visible = compact?.matches && (!viewport || viewport.scale === 1);
    const height = Math.floor(viewport?.height || innerHeight);
    // Window resizes and the on-screen keyboard need not change the layout viewport.
    const keyboard = visible && height < innerHeight - 80;
    root.toggleAttribute('data-pro-keyboard', keyboard);
    if (keyboard) {
      root.style.setProperty('--pro-visible-height', height + 'px');
      root.style.setProperty('--pro-visible-top', viewport.offsetTop + 'px');
    } else {
      root.style.removeProperty('--pro-visible-height');
      root.style.removeProperty('--pro-visible-top');
    }
    if (!clients) return;
    let room = 0;
    if (visible && clients.getClientRects().length) {
      const top = clients.getBoundingClientRect().top + scrollY;
      const bottom = nav?.getClientRects().length ? nav.getBoundingClientRect().top : height;
      room = Math.floor(Math.min(height, bottom) - top - 8);
    }
    // With large text or a very short viewport, allow one ordinary page scroll instead.
    if (room >= 180) clients.style.setProperty('--pro-client-room', room + 'px');
    else clients.style.removeProperty('--pro-client-room');
    clients.toggleAttribute('data-pro-bounded', room >= 180);
  }
  function queueFit() {
    if (!frame) frame = requestAnimationFrame(fit);
  }
  window.addEventListener('resize', queueFit, { passive: true });
  viewport?.addEventListener('resize', queueFit, { passive: true });
  viewport?.addEventListener('scroll', queueFit, { passive: true });
  if (clients && window.ResizeObserver) {
    const observer = new ResizeObserver(queueFit);
    for (const element of [clients.parentElement, nav, document.getElementById('dashboard')]) {
      if (element) observer.observe(element);
    }
  }
  queueFit();
})();
