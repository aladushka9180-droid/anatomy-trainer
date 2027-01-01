// Optional, read-only return planner. The host owns the workspace and every write.
(() => {
  'use strict';
  const day = 86400000;
  const text = s => typeof s === 'string' && !!s.trim();
  const iso = n => new Date(n * day).toISOString().slice(0, 10);
  function number(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
    const n = Date.parse(s) / day;
    return Number.isInteger(n) && iso(n) === s ? n : NaN;
  }
  function postpone(today, period) {
    const n = number(today);
    if (!Number.isInteger(n)) return null;
    if ([3, 7].includes(period)) return iso(n + period);
    if (period !== 'month') return number(period) > n ? period : null;
    const d = new Date(n * day);
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0) / day;
    return iso(end - Math.max(0, new Date(end * day).getUTCDate() - d.getUTCDate()));
  }
  const same = (a,b) => text(a?.organization) && text(a.userId) && ['admin','owner'].includes(a.role)
    && ['session','revision'].every(k => Number.isSafeInteger(a[k]) && a[k] >= 0)
    && ['organization','userId','role','session','revision'].every(k => a[k] === b?.[k]);
  const date = (s, month = 'short') => new Date(number(s)*day).toLocaleDateString('ru-RU', {day:'numeric', month, timeZone:'UTC'}).replace('.', '');
  const duration = n => n+' '+(n%100 >= 11 && n%100 <= 14 ? 'дней' : n%10 === 1 ? 'день' : [2,3,4].includes(n%10) ? 'дня' : 'дней');

  // Three distinct completed days per service. The interval never overrides server eligibility.
  function cycles(history, today) {
    const groups = new Map();
    for (const v of history) {
      if (v?.status !== 'completed') continue;
      if (!text(v.serviceId) || !text(v.service) || !(number(v.date) <= number(today))) return [];
      if (!groups.has(v.serviceId)) groups.set(v.serviceId, {serviceId:v.serviceId, service:v.service, days:new Set()});
      groups.get(v.serviceId).days.add(v.date);
    }
    const result = [];
    for (const {serviceId,service,days} of groups.values()) {
      if (days.size < 3) continue;
      const dates = [...days].sort().slice(-3);
      const interval = Math.round((number(dates[2])-number(dates[0]))/2);
      const elapsed = number(today)-number(dates[2]);
      const due = iso(number(dates[2])+interval);
      result.push({serviceId,service,dates,interval,elapsed,due,late:elapsed-interval});
    }
    return result.sort((a,b) => b.late-a.late || a.serviceId.localeCompare(b.serviceId));
  }

  function completeHistory(f, c, scope) {
    if (f.complete !== true || !Array.isArray(f.visits) || f.visits.length !== c.completed_visits) return false;
    const seen = new Set();
    let last = '';
    for (const v of f.visits) {
      if (!text(v?.id) || seen.has(v.id) || v.organization !== scope.organization || v.client !== f.id ||
          v.status !== 'completed' || v._sync_pending || v.cancelled || v.imported || v.blocked || v.cached ||
          !Number.isInteger(number(v.date))) return false;
      seen.add(v.id);
      if (v.date > last) last = v.date;
    }
    return !!last && last === c.last_visit_on;
  }
  function validSlots(slots, service, today) {
    const seen = new Set();
    return (Array.isArray(slots) ? slots : []).filter(s => {
      if (s?.serviceId !== service || s.available !== true || !text(s.id) || !(number(s.date) >= number(today)) ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time) || seen.has(s.date+s.time)) return false;
      seen.add(s.date+s.time);
      return true;
    }).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time)).slice(0,2);
  }
  const validInterval = n => Number.isInteger(n) && n>=7 && n<=730;
  function settingsCycle(client, visits, facts) {
    const interval=facts.inactivityDays, last=client.last_visit_on;
    if (!validInterval(interval) || !(number(last)<=number(facts.today))) return null;
    const elapsed=number(facts.today)-number(last);
    const latest=visits.filter(v=>v.date===last);
    const v=latest.length===1 ? latest[0] : null;
    const named=text(v?.serviceId) && text(v?.service);
    return {fromSettings:true,last,interval,elapsed,late:elapsed-interval,due:iso(number(last)+interval),
      serviceId:named?v.serviceId:null,service:named?v.service:'Повторный визит',
      location:named && text(v.locationId)?v.locationId:null};
  }

  // facts is a complete, authorized projection for this exact revision, never a DOM or phone join.
  function plan(snapshot, facts) {
    if (!same(snapshot?.scope,facts?.scope) || !Number.isInteger(number(facts.today))
        || !Array.isArray(snapshot.clients) || !Array.isArray(facts.clients) || facts.complete !== true) return null;
    const index = new Map(), seen = new Set(), rows = [], skipped = [];
    for (const f of facts.clients) {
      if (!text(f?.id) || index.has(f.id)) return null;
      index.set(f.id,f);
    }
    for (const c of snapshot.clients) {
      const id = c?.client_account_id;
      if (!text(id) || seen.has(id)) return null;
      seen.add(id);
      const f = index.get(id);
      const name = text(c.client_name) ? c.client_name.trim() : 'Клиент';
      const skip = reason => skipped.push({name,reason});
      if (c.consent_status==='revoked') { skip('Согласие отозвано'); continue; }
      if (c.consent_status!=='granted') { skip('Согласие не подтверждено'); continue; }
      if (!f) { skip('Нет данных для проверки'); continue; }
      if (f.upcoming===true) { skip('Уже есть запись'); continue; }
      if (f.pending===true) { skip('Приглашение уже подготовлено'); continue; }
      if (c.completed_visits===0 && !c.last_visit_on) { skip('Нет завершённых визитов'); continue; }
      if (facts.enabled===false) { skip('Подбор выключен'); continue; }
      if (f.hasPhone===false) { skip('Нет подходящего номера'); continue; }
      if (f.uniqueRecipient===false) { skip('Общий номер у нескольких клиентов'); continue; }
      if (f.coolingDown===true) { skip('Не прошёл срок после приглашения'); continue; }
      if (f.until !== null && !(number(f.until) <= number(facts.today))) {
        skip(Number.isFinite(number(f.until)) ? 'Отложено до '+date(f.until,'long') : 'Нужно уточнить срок'); continue;
      }
      if (!Number.isSafeInteger(c.completed_visits) || c.completed_visits<1 || !(number(c.last_visit_on)<=number(facts.today))) {
        skip('Не подтверждена дата визита'); continue;
      }
      const summary=settingsCycle(c,[],facts);
      if (summary?.late<0) { skip('По настройкам — с '+date(summary.due,'long')); continue; }
      if (c.eligible!==true || f.contactAllowed===false) { skip('Сервер не подтвердил допуск'); continue; }
      const complete=completeHistory(f,c,snapshot.scope);
      if (!complete && !(f.summaryOnly===true && f.complete===false && f.visits?.length===0)) {
        skip('Не вся история загружена'); continue;
      }
      const all=complete?cycles(f.visits,facts.today):[];
      if (complete && f.visits.some(v=>!text(v.serviceId)||!text(v.service))) {
        skip('Не удалось определить услугу'); continue;
      }
      const first=all[0] || settingsCycle(c,f.visits,facts);
      if (!first) { skip('Не задан срок подбора'); continue; }
      if (first.late<0) { skip('По истории — с '+date(first.due,'long')); continue; }
      const location=first.fromSettings?first.location:f.visits.find(v=>v.serviceId===first.serviceId && v.date===first.dates[2]).locationId;
      const previewOnly=f.previewOnly!==false || !text(location);
      const slots = [];
      rows.push({...first,id,name,other:all[1],slots,location,previewOnly,tag:first.fromSettings?'По настройкам':first.late > first.interval/4 ? 'Давно не были' : 'Пора'});
    }
    return {rows:rows.sort((a,b)=>b.late-a.late), skipped,today:facts.today};
  }

  // Only aggregated, authorized results. Unknown amounts and clicks stay unknown.
  function totals(data) {
    const valid = n => Number.isSafeInteger(n) && n >= 0;
    if (!text(data?.period) || !valid(data.marked) || !valid(data.returned) || data.returned > data.marked) return null;
    return {period:data.period,marked:data.marked,returned:data.returned,
      clicks:valid(data.clicks) ? data.clicks : 'Нет данных', booked:valid(data.booked) ? data.booked : 'Нет данных',
      amount:valid(data.completedKopecks) ? (data.completedKopecks/100).toLocaleString('ru-RU')+' ₽' : 'Нет данных'};
  }
  const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const btn = (key,label,cls='') => '<button type="button" class="'+cls+'" data-rp="'+key+'">'+label+'</button>';
  const small = t => '<small>'+esc(t)+'</small>';
  const line = (k,v) => '<div class="rp-line"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>';
  const person = r => '<span class="rp-person"><span aria-hidden="true">'+esc(r.name.split(/\s+/).slice(0,2).map(w=>Array.from(w)[0]).join('').toUpperCase())+'</span><span><b>'+esc(r.name)+'</b>'+small(r.service)+'</span></span>';

  const mounted = new WeakMap();
  function mount(host, {snapshot, facts, subscribe, availability, check, defer}) {
    mounted.get(host)?.();
    const initial = snapshot(), scope = initial?.scope;
    const data = plan(initial,facts);
    if (!data || !host.isConnected || !same(scope,snapshot()?.scope) || typeof subscribe !== 'function') return null;
    let page='list', index=0, offset=0, selected=0, pending=false, closed=false, generation=0, unsubscribe;
    const dialog = document.createElement('dialog');
    dialog.className='rp33';
    dialog.setAttribute('aria-label','Персональный возврат клиентов');
    const trigger = document.createElement('button');
    trigger.type='button'; trigger.className='secondary-button'; trigger.textContent='Кому пора вернуться · '+data.rows.length;
    host.append(dialog);
    if (getComputedStyle(dialog).getPropertyValue('--rp-ready').trim()!=='1') { dialog.remove(); return null; }
    host.prepend(trigger);
    mounted.set(host,destroy);
    function destroy() {
      if (closed) return;
      closed=true; generation++; mounted.delete(host);
      dialog.close(); dialog.replaceChildren(); dialog.remove(); trigger.remove(); unsubscribe?.();
    }
    function current() {
      if (closed) return false;
      if (!host.isConnected || !same(scope,snapshot()?.scope)) { destroy(); return false; }
      return true;
    }
    function show(next, status='') {
      if (!current()) return;
      page=next;
      const r=data.rows[index], list=page==='skip'?data.skipped:data.rows;
      let title='Возврат клиентов', body='', actions='';
      const back = btn('list','‹ К списку');
      if (['list','skip','stats'].includes(page)) {
        body='<nav>'+[['list','Пора · '+data.rows.length],['skip','Пропустили'],['stats','Итоги']].map(([key,label])=>
          btn(key,label,page===key?'rp-active':'')).join('')+'</nav>';
        if (page==='stats') {
          const t=totals(facts.stats);
          body+=t ? '<h3>'+esc(t.period)+'</h3><div class="rp-soft">'+line('Вернулись',t.returned+' из '+t.marked)+line('Сумма визитов',t.amount)+'</div>'+
            line('Перешли по ссылке',t.clicks)+line('Записались',t.booked)+line('Пришли повторно',t.returned)+
            small('За 30 дней после ручной отметки. Только состоявшиеся визиты. Клиенты могли вернуться самостоятельно.') : small('Нет подтверждённых итогов');
        } else {
          body+='<h3>'+(page==='list'?'Кому пора вернуться':'Кого пропустили')+'</h3>';
          body+=list.slice(offset,offset+3).map((item,j)=>page==='skip'?'<div class="rp-skip"><b>'+esc(item.name)+'</b><span>'+esc(item.reason)+'</span></div>':
            btn('pick'+(offset+j),person(item)+'<span class="rp-tag">'+item.tag+'</span>','rp-row')).join('') || small('На сегодня всё');
          if (list.length>3) actions+='<nav>'+(offset?btn('prev','Назад'):'<span></span>')+small((offset+1)+'–'+Math.min(offset+3,list.length)+' из '+list.length)+(offset+3<list.length?btn('next','Далее'):'<span></span>')+'</nav>';
          if (page==='list' && list.length) actions+=btn('pick'+offset,'Посмотреть по одному','rp-main');
        }
      } else if (page==='detail') {
        title='Клиент';
        body='<nav>'+back+small((index+1)+' из '+list.length)+(index+1<list.length?btn('another','Далее ›'):'<span></span>')+'</nav>'+person(r)+
          (r.fromSettings ?
            '<div class="rp-soft">По настройкам — '+duration(r.interval)+'.<br><b>После визита — '+duration(r.elapsed)+'.</b></div>'+
            line('Последний визит',date(r.last,'long'))+line('Срок наступил',date(r.due,'long'))+
            small(r.serviceId?'Для личного интервала нужны три визита в разные дни на одну услугу.':'Показан общий срок. Услуга не подтверждена.') :
          '<div class="rp-soft">Обычно раз в '+duration(r.interval)+'.<br><b>После визита — '+duration(r.elapsed)+'.</b></div><h3>Визиты на эту услугу</h3>'+
          '<div class="rp-track">'+[...r.dates,r.due].map(d=>'<span>'+date(d)+'</span>').join('')+'</div>'+small('Последняя точка — прогноз'))+
          (r.other?line(r.other.service,r.other.late<0?'Ещё рано':'Тоже пора'):'')+small(r.previewOnly?'Только просмотр · требуется проверка':'Согласие есть · Новой записи нет');
        actions=btn('invite','Подготовить приглашение','rp-main')+btn('delay','Отложить');
      } else if (page==='delay') {
        title='Когда напомнить?';
        body=btn('detail','‹ К карточке')+person(r)+[3,7,'month'].map((period,j)=>btn('d'+j,['На 3 дня','На неделю','На месяц'][j]+' · '+date(postpone(data.today,period),'long'),'rp-soft')).join('')+
          '<label>Своя дата<input type="date" min="'+iso(number(data.today)+1)+'" required></label>'+small(facts.persistent===true?'На этом устройстве':'Только до выхода');
        actions=btn('custom','Отложить до выбранной даты','rp-main');
      } else if (page==='invite') {
        title='Приглашение';
        const s=r.slots[selected];
        body=btn('detail','‹ К карточке')+person(r)+(s?'<nav>'+r.slots.slice(0,2).map((a,j)=>btn('slot'+j,date(a.date)+' · '+a.time,selected===j?'rp-active':'')).join('')+'</nav>'+small('Время не забронировано'):small('Нет подтверждённых свободных окон'))+
          '<label>Текст приглашения<textarea rows="5" maxlength="1000">'+esc(r.name.split(/\s+/)[0]+', здравствуйте! Приглашаю вас '+(r.serviceId?'на услугу «'+r.service+'». ':'на повторный визит. ')+(s?'Вам удобно '+date(s.date,'long')+' в '+s.time+'?':'Подобрать удобное время?'))+'</textarea></label>';
        actions=r.previewOnly || !check || !s ? small('Только черновик · отправка недоступна') : btn('check','Проверить перед отправкой','rp-main');
      }
      dialog.innerHTML='<header><h2>'+title+'</h2>'+btn('close','×','rp-close')+'</header><section>'+body+'</section><footer><div role="status">'+esc(status)+'</div>'+actions+'</footer>';
      dialog.querySelector('.rp-close').setAttribute('aria-label','Закрыть');
      dialog.scrollTop=0;
      if(dialog.open) dialog.querySelector('button').focus({preventScroll:true});
    }
    trigger.onclick=()=>{ if(current()){offset=0;show('list');dialog.showModal();} };
    function clearDraft(){
      generation++; pending=false; dialog.replaceChildren();
      for(const row of data.rows) row.slots=[];
    }
    dialog.onclose=()=>{if(!dialog.open) clearDraft();};
    dialog.oncancel=clearDraft;
    dialog.oninput=()=>{
      const report=dialog.querySelector('[role=status]');
      if(report) report.textContent='';
      if(page==='invite') dialog.querySelectorAll('[data-rp^=slot]').forEach(el=>{el.disabled=true;});
    };
    dialog.onclick=async e=>{
      const key=e.target.closest('button')?.dataset.rp;
      if(!key || !current()) return;
      if(key==='close'){ clearDraft(); dialog.close(); return; }
      if(pending) return;
      if(key==='next'||key==='prev'){offset+=key==='next'?3:-3;return show(page);}
      if(key.startsWith('pick')||key==='another'){
        index=key==='another'?index+1:Number(key.slice(4));selected=0;return show('detail');
      }
      if(key.startsWith('slot')){selected=Number(key.slice(4));return show('invite');}
      if(key==='invite'){
        const r=data.rows[index];
        selected=0;r.slots=[];
        if(typeof availability==='function' && text(r.location)){
          const ticket=++generation;
          pending=true;
          dialog.querySelector('[role=status]').textContent='Ищем свободное время…';
          let answer;
          try { answer=await availability({scope:{...scope},client:r.id,service:r.serviceId,location:r.location}); }
          catch { answer=null; }
          if(ticket!==generation || !current() || !dialog.open)return;
          pending=false;
          if(same(scope,answer?.scope) && answer.client===r.id && answer.service===r.serviceId && answer.location===r.location)
            r.slots=validSlots(answer.slots,r.serviceId,data.today);
        }
        return show('invite');
      }
      if(['list','skip','stats','detail','delay'].includes(key)){
        offset=key==='list' && page==='detail'?Math.floor(index/3)*3:0;
        return show(key);
      }
      const r=data.rows[index], checking=key==='check', report=dialog.querySelector('[role=status]');
      const until=checking?null:postpone(data.today,key==='custom'?dialog.querySelector('input').value:[3,7,'month'][key[1]]);
      const message=checking?dialog.querySelector('textarea').value.trim():'';
      if(checking?!message:!until){report.textContent=checking?'Введите текст':'Выберите будущую дату';return;}
      if (checking && (r.previewOnly || page!=='invite')) return;
      const action=checking?check:defer;
      if(typeof action!=='function'){report.textContent='Действие недоступно';return;}
      const ticket=++generation;
      pending=true; report.textContent='Проверяем…';
      const request={scope:{...scope},client:r.id,service:r.serviceId,location:r.location,until,slot:checking?r.slots[selected]?.id??null:null};
      dialog.querySelectorAll('button:not(.rp-close),input,textarea').forEach(el=>{el.disabled=true;});
      let result;
      try{ result=await action(request); }catch{result=null;}
      if(ticket!==generation || !current() || !dialog.open)return;
      pending=false;
      const ok=same(scope,result?.scope) && result.client===request.client && result.service===request.service && result.ok===true;
      if(!ok || (checking?result.slot!==request.slot || result.location!==r.location : result.until!==until || typeof result.persistent!=="boolean")){
        report.textContent='Нет подтверждения. Закройте окно и обновите список.';return;
      }
      if(checking){
        report.textContent='Проверены клиент и выбранное окно. Отправки не было.';
        dialog.querySelectorAll('button,input,textarea').forEach(el=>{el.disabled=false;});
      }else{
        const reason='До '+date(until,'long')+' · '+(result.persistent?'На этом устройстве':'Только до выхода');
        data.rows.splice(index,1);data.skipped.unshift({name:r.name,reason});
        trigger.textContent='Кому пора вернуться · '+data.rows.length;offset=0;show('list',reason);
      }
    };
    try { unsubscribe=subscribe(destroy); }
    catch { destroy(); return null; }
    if(typeof unsubscribe!=='function' || closed) {
      if(typeof unsubscribe==='function') unsubscribe();
      unsubscribe=null; destroy();return null;
    }
    return destroy;
  }
  const api=Object.freeze({mount,plan,cycles,postpone,totals,validSlots});
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  else window.MinutaPersonalRetention=api;
})();
