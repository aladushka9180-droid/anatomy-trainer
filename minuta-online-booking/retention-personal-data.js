// Read-only bridge to the current Pro workspace. Postponements never enter the sync queue.
(() => {
  'use strict';
  const day = 86400000;
  const keys = ['userId','session','revision','organization','role'];
  const same = (a,b) => !!a && !!b && keys.every(k => a[k] === b[k]);
  const iso = n => new Date(n).toISOString().slice(0,10);
  const isDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && iso(Date.parse(s)) === s;
  const owned = (scope, data) => data?.organization_id === scope.organization && data.current_role === scope.role;
  const historyReady = () => outcomesRemoteAvailable && !outcomesIncomplete && !!bookingsSnapshotSavedAt
    && !bookingsSnapshotFromCache && !bookingReadConnectionUnavailable;
  const temporary = new Map();
  let active, stylesheet;

  function style() {
    if (!stylesheet) stylesheet = new Promise((resolve,reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'retention-personal.css?v=' + encodeURIComponent(providerAssetVersion);
      link.onload = resolve;
      link.onerror = () => { link.remove(); stylesheet = null; reject(new Error('style')); };
      document.head.append(link);
    });
    return stylesheet;
  }

  function indexVisits(scope,today) {
    const byAccount = new Map();
    if (!historyReady()) return byAccount;
    for (const item of allBookings) {
      const id = item.client_card_account_id;
      if (!id || item.organization_id !== scope.organization || !item.id || item.status === 'cancelled'
          || item._sync_pending || item.cached || item.imported || item.is_imported_history || isScheduleBlock(item)) continue;
      const outcome = bookingOutcomes.get(item.id);
      if (outcome?.visit_status !== 'completed' || outcome._sync_pending || outcome.booking_id !== item.id
          || !isDate(item.booking_date) || item.booking_date > today || businessTodayIso(new Date(),item) !== today) continue;
      if (!byAccount.has(id)) byAccount.set(id,[]);
      byAccount.get(id).push(item);
    }
    return byAccount;
  }

  function valueOfVisit(item) {
    if (sessionItemsIncomplete) return null;
    if (isPerMinuteBooking(item)) {
      if (!(Number(bookingOutcomes.get(item.id)?.calculated_amount_rub)>0)) return null;
    } else {
      const lines = bookingSessionItems.get(item.id);
      const values = lines?.length ? lines.map(row=>row.price_rub) : [item.total_price_rub ?? item.original_price_rub];
      if (!values.every(n=>n != null && n !== '' && Number.isFinite(Number(n)) && Number(n)>=0)) return null;
    }
    const value = Math.round(100*bookingCalculatedValue(item));
    return Number.isSafeInteger(value) && value>=0 ? value : null;
  }

  // Last month for which every manual mark has had 30 full calendar days to mature.
  function statistics(payload,people,visits,today) {
    if (!payload.personalHistoryComplete || !historyReady()) return null;
    const end = iso(Date.parse(today)-30*day).slice(0,7)+'-01';
    const start = iso(Date.parse(end)-day).slice(0,7)+'-01';
    const marked = new Set(), returned = new Set(), counted = new Set();
    let sum = 0;
    for (const entry of payload.deliveries) {
      if (entry.status !== 'sent') continue;
      if (!Number.isFinite(Date.parse(entry.sent_at))) return null;
      const id = entry.client_account_id;
      const when = visitWall(new Date(entry.sent_at), visitZone());
      if (when < start || when >= end) continue;
      if (!people.get(id)?.complete) return null;
      marked.add(id);
      const last = iso(Date.parse(when.slice(0,10))+30*day)+when.slice(10);
      for (const item of visits.get(id)) {
        if (visitZone(item)!==visitZone() || !/^\d\d:\d\d(:\d\d)?$/.test(item.booking_time)) return null;
        const stamp = item.booking_date+'T'+item.booking_time.padEnd(8,':00');
        if (stamp <= when || stamp > last || counted.has(item.id)) continue;
        returned.add(id);
        counted.add(item.id);
        const value = valueOfVisit(item);
        sum = value === null || sum === null ? null : sum+value;
      }
    }
    const label = new Date(start).toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
    return {period:'Приглашения за '+label,marked:marked.size,returned:returned.size,
      completedKopecks:sum,clicks:null,booked:null};
  }

  function recipients(rows) {
    const counts = new Map();
    for (const c of rows) {
      const number = normalizePhone(c?.client_phone);
      if (number) counts.set(number,(counts.get(number)||0)+1);
    }
    return c => counts.get(normalizePhone(c.client_phone))===1;
  }

  // Only a positive match is useful: this schedule does not include every colleague.
  function upcomingClients(scope,now) {
    const ids = new Set();
    const age = now.getTime()-Date.parse(bookingsSnapshotSavedAt);
    if (!historyReady() || !(age>=0 && age<=5*60000)) return ids;
    for (const b of allBookings) {
      if (!b.id || !b.client_card_account_id || b.organization_id!==scope.organization ||
          !['new','confirmed'].includes(b.status) || b.cached || b.imported || b.is_imported_history ||
          b._sync_pending || b._local || isScheduleBlock(b) || !isDate(b.booking_date) ||
          !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(b.booking_time)) continue;
      const outcome=bookingOutcomes.get(b.id);
      if (outcome?._sync_pending || ['completed','no_show','cancelled'].includes(outcome?.visit_status)) continue;
      if (b.booking_date+'T'+b.booking_time.padEnd(8,':00')>=visitWall(now,visitZone(b))) ids.add(b.client_card_account_id);
    }
    return ids;
  }

  function project(scope,payload,today,delays,persistent) {
    const visits = indexVisits(scope,today);
    const now = new Date();
    const upcoming = upcomingClients(scope,now);
    const pending = new Set(payload.deliveries.filter(d=>d.status==='prepared').map(d=>d.client_account_id));
    const unique = recipients(payload.clients);
    const people = new Map();
    for (const c of payload.clients) {
      const id = c.client_account_id;
      const rows = visits.get(id) || [];
      rows.sort((a,b)=>String(b.booking_time).localeCompare(String(a.booking_time)));
      const complete = rows.length>0 && rows.length===c.completed_visits && new Set(rows.map(i=>i.id)).size===rows.length
        && rows.reduce((last,i)=>i.booking_date>last ? i.booking_date:last,'')===c.last_visit_on;
      const contactAllowed = payload.enabled===true && c.consent_status==='granted' && c.eligible===true;
      const uniqueRecipient = unique(c);
      const lastSent=Date.parse(c.last_sent_at);
      const coolingDown=Number.isFinite(lastSent) && lastSent<=now.getTime() &&
        Number.isInteger(payload.cooldown_days) && lastSent+payload.cooldown_days*day>now.getTime();
      people.set(id,{id,complete,pending:pending.has(id),contactAllowed,uniqueRecipient,
        hasPhone:!!normalizePhone(c.client_phone), upcoming:upcoming.has(id), coolingDown,
        summaryOnly:!complete && historyReady() && rows.length<c.completed_visits && isDate(c.last_visit_on)
          && rows.every(v=>v.booking_date<=c.last_visit_on) && new Set(rows.map(v=>v.id)).size===rows.length,
        previewOnly:!payload.personalHistoryComplete || !contactAllowed || !uniqueRecipient || pending.has(id)
          || c.performer_id!==scope.userId || !c.last_booking_id,
        until:delays.get(id) ?? null,
        visits:complete ? rows.map(i=>({id:i.id,organization:scope.organization,client:id,status:'completed',serviceId:i.service_id,
          service:i.services?.name,date:i.booking_date,locationId:i.location_id})) : []});
    }
    return {scope,today,complete:true,persistent,enabled:payload.enabled,inactivityDays:payload.inactivity_days,
      clients:[...people.values()],stats:statistics(payload,people,visits,today)};
  }

  // Recheck identity, eligibility and pending drafts without preparing or acknowledging anything.
  async function eligible(scope,original,current) {
    const {data,error} = await db.rpc('get_minuta_retention_workspace',{p_organization:scope.organization});
    if (!current() || error || !owned(scope,data) || data.enabled!==true || !Array.isArray(data.clients)
        || !Array.isArray(data.deliveries) || data.deliveries.length>=100) return false;
    const matches = data.clients.filter(c=>c.client_account_id===original.client_account_id);
    const c = matches[0];
    return matches.length===1 && c.eligible===true && c.consent_status==='granted' && recipients(data.clients)(c)
      && normalizePhone(c.client_phone)===normalizePhone(original.client_phone)
      && ['last_booking_id','performer_id','completed_visits','last_visit_on','last_sent_at','client_name'].every(k=>c[k]===original[k])
      && data.deliveries.every(d=>d?.id && d.client_account_id && ['prepared','sent','failed','cancelled'].includes(d.status)
        && (d.client_account_id!==c.client_account_id || d.status!=='prepared'));
  }

  async function windowsFor(request,today,current) {
    const {scope,service,location} = request;
    if (!location || !current()) return null;
    const context = await getFreeSlotsServerContext();
    if (!current() || context.performerId!==scope.userId || context.organizationId!==scope.organization
        || context.mode!=='organization' || !context.locations.some(l=>l.id===location)) return null;
    const match = context.services.find(s=>s.id===service);
    if (!match || (match.performer_id && match.performer_id!==scope.userId)
        || (context.resourceScheduling ? !match.location_ids?.includes(location) : context.locations.length!==1)) return null;
    const to = iso(Date.parse(today)+6*day);
    const {data,error} = await getFreeSlotsServerAvailability({context,serviceId:service,locationId:location,from:today,to});
    if (!current() || error || !Array.isArray(data)) return null;
    const now = visitWall(new Date(),visitZone({organization_id:scope.organization,location_id:location}));
    const found = new Map();
    for (const row of data) {
      const date = row?.booking_date;
      if (!isDate(date) || date<today || date>to || !/^([01]\d|2[0-3]):[0-5]\d(:00)?$/.test(row.booking_time)
          || (row.service_id && row.service_id!==service) || (row.location_id && row.location_id!==location)
          || (row.performer_id && row.performer_id!==scope.userId)) continue;
      const time = row.booking_time.slice(0,5), id = date+'T'+time;
      if (id>now) found.set(id,{id,serviceId:service,date,time,available:true});
    }
    return [...found.values()].sort((a,b)=>a.id.localeCompare(b.id));
  }

  async function attach(controller,isActive) {
    const scope = controller.readOnlySnapshot()?.scope;
    if (!scope || !['owner','admin'].includes(scope.role)) return;
    const payload = controller.payload, revision = organizationFeatureContextRevision;
    const today = businessTodayIso();
    const snapshot = () => {
      if (!isActive() || controller!==retentionController || providerSessionTrust!=='verified' || !navigator.onLine
          || revision!==organizationFeatureContextRevision || !sessionIsCurrent(scope.userId,scope.session)
          || controller.payload!==payload || !owned(scope,payload) || today!==businessTodayIso()) return null;
      const org = organizationController?.getActiveOrganization?.();
      if (org?.id!==scope.organization || org.current_role!==scope.role) return null;
      const value = controller.readOnlySnapshot();
      return same(scope,value?.scope) ? value : null;
    };
    if (!snapshot()) return;
    await Promise.all([style(),loadProviderFeatureScript('retention-personal.js')]);
    if (!snapshot()) return;
    // A selected date can be more than seven days away. This is a local reminder,
    // separate from the seven-day snapshot cache and cleared with this account.
    const key = 'return33:'+scope.userId+':'+scope.organization+':'+scope.role;
    let persistent = false, rows = temporary.get(key) || [];
    if (reliability?.get && reliability.changeQueue) {
      try {
        const saved = await reliability.get(key);
        if (!snapshot()) return;
        const list = saved===null ? [] : saved.data;
        if (!Array.isArray(list) || list.some(r=>!r?.id || !isDate(r.until)) || new Set(list.map(r=>r.id)).size!==list.length) return;
        rows = list;
        persistent = true;
      } catch { /* No device storage. Keep only the current session. */ }
    }
    if (!snapshot()) return;
    const delays = new Map([...rows,...(temporary.get(key)||[])].map(r=>[r.id,r.until]));
    const facts = project(scope,payload,today,delays,persistent);
    const offers = new Map();
    function permitted(request,contact) {
      if (!same(scope,request.scope) || !snapshot() || !historyReady() || delays.get(request.client)>today) return false;
      const f = facts.clients.find(row=>row.id===request.client);
      if (!f || f.upcoming || f.coolingDown || f.pending || !f.uniqueRecipient || !f.contactAllowed) return false;
      if (!contact && f.summaryOnly && request.service===null && request.location===null) return true;
      return f.complete && (!contact || !f.previewOnly)
        && f.visits.some(v=>v.serviceId===request.service && v.locationId===request.location);
    }
    async function availability(request) {
      const current = () => permitted(request,true);
      if (!current()) return null;
      const slots = await windowsFor(request,today,current);
      if (!current() || !slots) return null;
      const reply = {...request,slots:slots.slice(0,2)};
      offers.set(request.client,reply);
      return reply;
    }
    async function check(request) {
      const offer = offers.get(request.client);
      const current = () => permitted(request,true) && offers.get(request.client)===offer;
      if (!offer || !current() || request.location!==offer.location || request.service!==offer.service
          || !offer.slots.some(s=>s.id===request.slot)) return null;
      const original = payload.clients.find(c=>c.client_account_id===request.client);
      if (!await eligible(scope,original,current) || !current()) return null;
      const slots = await windowsFor(request,today,current);
      return current() && slots?.some(s=>s.id===request.slot) ? {...request,ok:true} : null;
    }
    async function defer(request) {
      const {client:id,until} = request;
      if (!permitted(request,false) || !isDate(until) || until<=today) return null;
      const next = [...rows.filter(r=>r.until>today && r.id!==id),{id,until}];
      if (persistent) {
        if (!await reliability.changeQueue(key,rows,next) || !snapshot()) return null;
      } else temporary.set(key,next);
      rows = next;
      delays.set(id,until);
      return {...request,persistent,ok:true};
    }
    const workspace = document.getElementById('retentionWorkspace');
    if (!workspace || !snapshot()) return;
    const host = document.createElement('div');
    host.id = 'retentionPersonalHost';
    workspace.prepend(host);
    try {
      const destroy = window.MinutaPersonalRetention.mount(host,{snapshot,facts,availability,check,defer,
        subscribe:fn=>controller.subscribePersonal(event=>{ if (event==='clear') fn(); })});
      if (destroy) return () => { destroy(); host.remove(); };
    } catch { /* The original manual workflow remains available. */ }
    host.remove();
  }

  function connect(controller) {
    if (!controller || controller!==retentionController || typeof controller.subscribePersonal!=='function') return;
    if (active?.controller===controller) return;
    active?.stop();
    let version = 0, destroy;
    function clear() {
      version++;
      destroy?.();
      destroy = null;
    }
    function update(event) {
      clear();
      if (event!=='ready') return;
      const ticket = version;
      attach(controller,()=>ticket===version).then(cleanup=>{
        if (version===ticket) destroy = cleanup;
        else cleanup?.();
      }).catch(()=>{});
    }
    const unsubscribe = controller.subscribePersonal(update);
    active = {controller,clear,stop(){ clear(); unsubscribe(); }};
    update('ready');
  }
  window.addEventListener('minuta:provider-session-reset',()=>{ temporary.clear(); active?.clear(); });
  window.addEventListener('offline',()=>active?.clear());
  window.MinutaPersonalRetentionData = {connect};
})();
