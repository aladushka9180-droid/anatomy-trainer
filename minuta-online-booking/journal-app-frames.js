(function () {
  'use strict';

  const slots = new Set(['journal','booking']);
  const text = value => typeof value === 'string' ? value.trim() : '';
  const eventIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const eventKeys = ['eventId','kind','type'];

  // The host supplies the saved, explicitly approved origins for this organization.
  // This module cannot add approvals or grant data access to an application.
  function descriptor(app, slot, approvedOrigins) {
    if (!slots.has(slot)) throw new Error('app_slot_invalid');
    if (!Array.isArray(approvedOrigins)) throw new Error('app_approval_required');
    if (!app || app.enabled !== true || !Array.isArray(app.slots) || !app.slots.includes(slot)) throw new Error('app_unavailable');
    if (!text(app.id) || !text(app.title) || text(app.title).length > 120) throw new Error('app_metadata_invalid');
    let url;
    try { url = new URL(app.url); } catch { throw new Error('app_url_invalid'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('app_url_invalid');
    if (!approvedOrigins.includes(url.origin)) throw new Error('app_origin_unapproved');
    return Object.freeze({ id:app.id, title:app.title.trim(), src:url.href, slot,
      sandbox:'allow-scripts', referrerPolicy:'no-referrer', loading:'lazy',
      allow:"camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'" });
  }

  function mount(container, app, slot, approvedOrigins, options) {
    const config = descriptor(app, slot, approvedOrigins);
    if (!container || !container.ownerDocument) throw new Error('app_container_required');
    const doc = container.ownerDocument;
    const deliver = options && typeof options.onEvent === 'function' ? options.onEvent : null;
    const seen = new Set();
    const section = doc.createElement('section');
    const heading = doc.createElement('h3');
    heading.textContent = config.title;
    const button = doc.createElement('button');
    button.type = 'button'; button.className = 'secondary-button'; button.textContent = 'Открыть приложение';
    const status = doc.createElement('p'); status.setAttribute('role','status');
    section.append(heading, button, status); container.append(section);
    let disposed = false, frame = null, view = null;
    // Only an explicit message from the mounted application is an event: opening
    // the card or loading the iframe never records use. The host supplies the
    // approved app id, so the frame cannot report events for another application.
    function receive(event) {
      if (disposed || !frame || !deliver) return;
      const source = frame.contentWindow;
      if (!source || !event || event.source !== source) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const keys = Object.keys(data);
      if (keys.length !== eventKeys.length || !eventKeys.every(key => keys.includes(key))) return;
      if (data.type !== 'minuta-journal-app-event' || (data.kind !== 'use' && data.kind !== 'error')) return;
      if (typeof data.eventId !== 'string' || !eventIdPattern.test(data.eventId) || seen.has(data.eventId)) return;
      seen.add(data.eventId);
      try {
        const pending = deliver(Object.freeze({ appId: config.id, eventId: data.eventId, kind: data.kind }));
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch {}
    }
    button.addEventListener('click', () => {
      if (disposed || frame) return;
      frame = doc.createElement('iframe');
      frame.title = config.title;
      frame.setAttribute('sandbox',config.sandbox);
      frame.setAttribute('referrerpolicy',config.referrerPolicy);
      frame.setAttribute('allow',config.allow);
      frame.loading = config.loading;
      if (frame.style) { frame.style.width = '100%'; frame.style.height = '360px'; frame.style.border = '0'; }
      frame.addEventListener('load', () => { if (!disposed) status.textContent = 'Приложение открыто. Данные клиентов ему не передаются.'; });
      if (deliver) {
        view = doc.defaultView || (typeof window !== 'undefined' ? window : null);
        if (view && typeof view.addEventListener === 'function') view.addEventListener('message', receive);
      }
      frame.src = config.src;
      section.append(frame);
      button.hidden = true;
      status.textContent = 'Открываем приложение…';
    });
    return Object.freeze({ destroy() {
      disposed = true;
      if (view && typeof view.removeEventListener === 'function') view.removeEventListener('message', receive);
      view = null; frame?.remove(); section.remove();
    } });
  }

  window.MinutaJournalApps = Object.freeze({ descriptor, mount });
})();
