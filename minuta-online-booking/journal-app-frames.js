(function () {
  'use strict';

  const slots = new Set(['journal','booking']);
  const text = value => typeof value === 'string' ? value.trim() : '';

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

  function mount(container, app, slot, approvedOrigins) {
    const config = descriptor(app, slot, approvedOrigins);
    if (!container || !container.ownerDocument) throw new Error('app_container_required');
    const doc = container.ownerDocument;
    const section = doc.createElement('section');
    const heading = doc.createElement('h3');
    heading.textContent = config.title;
    const button = doc.createElement('button');
    button.type = 'button'; button.className = 'secondary-button'; button.textContent = 'Открыть приложение';
    const status = doc.createElement('p'); status.setAttribute('role','status');
    section.append(heading, button, status); container.append(section);
    let disposed = false, frame = null;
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
      frame.src = config.src;
      section.append(frame);
      button.hidden = true;
      status.textContent = 'Открываем приложение…';
    });
    return Object.freeze({ destroy() { disposed = true; frame?.remove(); section.remove(); } });
  }

  window.MinutaJournalApps = Object.freeze({ descriptor, mount });
})();
