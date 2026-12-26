// Evaluated only in the top-level provider page. No raw call events go to JS.
(options, request) => {
  try {
    const search = document.querySelector('#clientSearch');
    const scope = currentUser?.id && providerSessionTrust === 'verified'
      && providerVerifiedSessionExpiresAt > Date.now() && !bookingUsesDemoData()
      && search && (organizationController?.getActiveOrganization?.()?.id || '') === activeClientOrganizationId
      ? JSON.stringify([currentUser.id, activeClientOrganizationId]) : '';
    if (!scope) return null;
    if (!document.getElementById('eldionCallerSettings')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary-button';
      button.id = 'eldionCallerSettings';
      button.textContent = 'Определитель клиентов';
      button.onclick = () => { button.dataset.open = '1'; };
      (search.closest('label') || search).after(button);
    }
    const button = document.getElementById('eldionCallerSettings');
    const settings = button.dataset.open === '1';
    delete button.dataset.open;
    const result = {scope, settings, until:providerVerifiedSessionExpiresAt};
    if (!options.enabled) return result;
    if (request && request.scope === scope) {
      const client = buildClients().find(c => c.phone === request.phone);
      if (document.querySelector('dialog[open]')) {
        notify('Закройте открытую форму и повторите действие из уведомления');
        return {...result, blocked:true};
      } else if (request.book) {
        if (readNewBookingDraft()) {
          notify('Сначала завершите черновик записи');
          return {...result, blocked:true};
        }
        else {
          openNewBookingSheet('', {clientName:client?.name || '', clientPhone:request.phone});
          receiveNewBookingRecentCall(request.phone);
        }
      } else if (client) {
        Promise.resolve(setProviderView('clients')?.updateCallbackDone).then(() => {
          if (scope !== JSON.stringify([currentUser?.id, activeClientOrganizationId])) return;
          setClientProfileDetailMode(true);
          renderClientDetail(client.phone);
          activateClientProfileJump('history', {scroll:false});
        });
      } else notify('Клиент не найден');
      result.handled = true;
    }
    if (!options.refresh) return result;
    const rows = {};
    const now = Date.now();
    for (const c of buildClients()) {
      if (!/^[1-9]\d{10,14}$/.test(c.phone)) continue;
      const label = clientLabel(c.phone);
      const tags = options.tags ? [label.vip && 'VIP', label.favorite && 'Любимый клиент',
        label.attention && 'Внимание'].filter(Boolean) : [];
      let visits = 0, missed = 0, debt = 0, last = null;
      const next = [];
      for (const b of c.bookings) {
        if (b.status === 'cancelled') continue;
        const outcome = bookingOutcome(b);
        if (outcome.visit_status === 'no_show') { missed++; continue; }
        const time = Date.parse(b.booking_date + 'T' + String(b.booking_time).slice(0,8));
        const item = {time, title:String(serviceName(b.services?.name || 'Услуга')).slice(0,70)};
        if (outcome.visit_status === 'completed') {
          visits++;
          if (options.debt) debt += Math.max(0,bookingCalculatedValue(b)-Number(outcome.amount_rub||0));
          if (time <= now && (!last || time > last.time)) last = item;
        } else if (options.next && time >= now) next.push(item);
      }
      const info = [];
      if (options.visits) info.push('Визитов: '+visits);
      if (options.missed && missed) info.push('Неявок: '+missed);
      if (debt) info.push('Долг: '+debt+' ₽');
      if (options.notes) info.push(String(clientNotes.get(c.phone)||c.imported?.note||'').slice(0,90));
      rows[c.phone] = {name:String(c.name||'Клиент').slice(0,70), tags:tags.join(' · '),
        next:next.sort((a,b)=>a.time-b.time).slice(0,5), last:options.last ? last : null,
        info:info.filter(Boolean).join(' · ')};
    }
    return {...result, rows};
  } catch { return null; }
}
