(() => {
  'use strict';
  const panel = document.querySelector('[data-provider-panel="clients"]');
  if (!panel || !window.MinutaClientDirectory) return;
  // The optional presentation layer reuses the directory's filter state and sort choices.
  window.MinutaClientDirectory.shortcuts = (root, setUpcoming) => {
    const quick=document.createElement('div');
    quick.className='directory-shortcuts';
    quick.innerHTML='<button type="button" data-directory-upcoming="">Все</button><button type="button" data-directory-upcoming="yes">С записью</button><button type="button" data-directory-upcoming="no">Без записи</button><label title="Сортировка">⇅<select aria-label="Сортировка клиентов"></select></label>';
    const order=quick.querySelector('select');
    const sort=root.querySelector('[data-client-sort]');
    order.innerHTML=sort.innerHTML;
    order.onchange=()=>{sort.value=order.value;sort.dispatchEvent(new Event('change'));};
    quick.onclick=event=>{
      const button=event.target.closest('[data-directory-upcoming]');
      if(button)setUpcoming(button.dataset.directoryUpcoming);
    };
    root.querySelector('.client-directory-toolbar').after(quick);
    return state => {
      order.value=state.sort;
      for(const button of quick.querySelectorAll('button')){
        button.setAttribute('aria-pressed',String(button.dataset.directoryUpcoming===state.upcoming));
      }
    };
  };
  // Keep photos intact. A name always gets the same initials and colour after sorting.
  function initials(avatar, name) {
    if (!avatar) return;
    if (avatar.querySelector('img')) {
      delete avatar.dataset.initialsTone;
      return;
    }
    const parts = String(name || '').trim().split(/\s+/u);
    const letters = parts.slice(0,2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase('ru');
    if (!letters) return;
    avatar.textContent = letters;
    avatar.dataset.initialsTone = String(Array.from(letters).reduce((sum,c) => sum + c.codePointAt(0), 0) % 5);
  }
  window.MinutaClientDirectory.initials = initials;
  function decorate(row) {
    if (row.matches?.('.client-list-item')) {
      initials(row.querySelector('.client-list-avatar'), row.querySelector('.client-list-name-row strong')?.textContent);
    }
  }
  let preparation;
  function prepare() {
    const toolbar = panel.querySelector(':scope > .clients-search-tools');
    const list = panel.querySelector('#clientsList');
    if (!toolbar || !list) return false;
    preparation?.disconnect();
    panel.classList.add('clients-soft');
    const title = panel.querySelector(':scope > .view-title h2');
    const count = panel.querySelector('#clientsCount');
    if (title && count) title.after(count);
    const description = panel.querySelector(':scope > .view-description');
    if (description) description.textContent = 'История визитов и заметки';
    const help = panel.querySelector('.clients-directory > [data-contextual-help]');
    if (help) toolbar.append(help);
    // Keep the original search, filter and import elements, including their listeners.
    list.before(toolbar);
    list.querySelectorAll('.client-list-item').forEach(decorate);
    new MutationObserver(changes => {
      for (const change of changes) change.addedNodes.forEach(decorate);
    }).observe(list, {childList:true});
    const tools=toolbar.querySelector('#clientDirectoryTools');
    if (tools) {
      const trigger = tools.querySelector('summary');
      trigger.title = 'Импорт и поля клиента';
      trigger.setAttribute('aria-label',trigger.title);
    }
    return true;
  }
  if (!prepare()) {
    preparation = new MutationObserver(prepare);
    preparation.observe(panel, { childList:true });
  }
})();
