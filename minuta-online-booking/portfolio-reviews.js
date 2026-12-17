// The existing portfolio owns navigation and the reviews panel. No stored contacts.
(function () {
  'use strict';
  const actions = {show:'Опубликовать на сайте',hide:'Скрыть с сайта',approve:'Добавить в виджет',
    withdraw:'Убрать из виджета',remove:'Удалить',restore:'Восстановить'};
  const titles = {show:'Опубликован на сайте',hide:'Скрыт с сайта',approve:'Добавлен в виджет',
    withdraw:'Снят с виджета',remove:'Удалён',restore:'Восстановлен скрытым',revoke:'Разрешение отозвано'};
  const reasons={binding_changed:'Изменилась привязка визита',content_changed:'Изменился отзыв',
    service_changed:'Изменилась услуга',removed:'Отзыв удалён',hidden:'Отзыв скрыт',withdrawn:'Снят вручную'};
  function confirmEdition(row){
    const dialog=document.createElement('dialog');
    if(typeof dialog.showModal!=='function')return Promise.resolve(false);
    dialog.className='provider-confirm-dialog prv-confirm';
    dialog.setAttribute('aria-labelledby','prvConfirmTitle');
    dialog.innerHTML=`<form method="dialog" class="provider-confirm-form">
      <h2 id="prvConfirmTitle">Добавить в виджет?</h2>
      <div class="prv-preview"><strong></strong><p></p><blockquote></blockquote></div>
      <p>Виджет покажет текст отзыва, название услуги, оценку и дату. Проверьте, что в отзыве и названии услуги нет личных данных.</p>
      <label><input type="checkbox">У меня есть разрешение автора разместить именно эту версию отзыва на внешнем сайте.</label>
      <div class="provider-confirm-actions"><button class="secondary-button" value="cancel" type="submit" autofocus>Отмена</button>
      <button class="provider-confirm-submit" value="approve" type="submit" disabled>Добавить</button></div>
    </form>`;
    const q=s=>dialog.querySelector(s),box=q('input');
    q('strong').textContent=row.service_name;
    q('.prv-preview p').textContent='Оценка '+row.rating+' из 5 · '+date(row.created_at);
    q('blockquote').textContent=row.review_text||'Отзыв без текста';
    box.onchange=()=>{q('[value=approve]').disabled=!box.checked};
    document.body.append(dialog);
    return new Promise(resolve=>{
      dialog.onclose=()=>{const ok=box.checked&&dialog.returnValue==='approve';dialog.remove();resolve(ok)};
      dialog.showModal();
    });
  }
  const date = value => new Date(value).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
  const day = value => {
    const d = new Date(value);
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  };
  const visibility = r => r.removed ? 'Удалён' : !r.published ? 'Скрыт' : r.approved && r.eligible ? 'Сайт и виджет' : 'На сайте';
  function select(rows,f) {
    return rows.filter(r => (f.state === 'removed' ? r.removed : !r.removed)
      && (f.state !== 'published' || r.published) && (f.state !== 'hidden' || !r.published)
      && (f.state !== 'widget' || (r.approved && r.published && r.eligible))
      && (!f.rating || String(r.rating) === f.rating) && (!f.service || r.service_id === f.service)
      && (!f.from || day(r.created_at) >= f.from) && (!f.to || day(r.created_at) <= f.to));
  }
  function csv(rows) {
    const cell = value => {
      const v = String(value ?? '').replace(/\0/g,'');
      return '"' + (/^[\s\u200b]*[=+@\-]/u.test(v) ? "'" : '') + v.replaceAll('"','""') + '"';
    };
    return '\ufeff' + [['Дата','Услуга','Оценка','Видимость','Отзыв'], ...rows.map(r =>
      [day(r.created_at),r.service_name,r.rating,visibility(r),r.review_text])]
      .map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
  }
  function create({db,scope,canWrite,confirm,notify,download,escapeHtml:esc}) {
    const list=document.querySelector('#providerReviewsList'), count=document.querySelector('#providerReviewsCount');
    const tools=document.createElement('div');
    tools.className='prv';
    tools.hidden=true;
    tools.innerHTML=`
      <div class="prv-bar">
        <button type="button" data-prv-toggle aria-expanded="false" aria-controls="prvFilters">Фильтры</button>
        <button type="button" data-prv-csv title="Скачать выбранные отзывы без имён">Скачать CSV</button>
        <button type="button" data-prv-code aria-expanded="false" aria-controls="prvEmbed">Виджет</button>
      </div>
      <div id="prvFilters" hidden>
        <label>Оценка<select name="rating"><option value="">Любая</option>${[5,4,3,2,1].map(n=>'<option value="'+n+'">'+n+' ★</option>').join('')}</select></label>
        <label>Видимость<select name="state"><option value="">Все активные</option><option value="published">На сайте</option><option value="hidden">Скрытые</option><option value="widget">В виджете</option></select></label>
        <label class="prv-service">Услуга<select name="service"></select></label>
        <label>С даты<input name="from" type="date"></label><label>По дату<input name="to" type="date"></label>
        <button type="button" data-prv-reset>Сбросить</button>
      </div>
      <div id="prvEmbed" hidden>
        <strong>Отзывы для внешнего сайта</strong>
        <p>Виджет организации показывает до 12 последних одобренных отзывов без имён. В карточке опубликованного отзыва нажмите «Добавить в виджет».</p>
        <label>Код для вставки<textarea readonly rows="3"></textarea></label>
        <button type="button" data-prv-copy>Скопировать код</button>
      </div>
      <small role="status" data-prv-status></small>`;
    list.before(tools);
    const q=s=>tools.querySelector(s), field=k=>q('[name="'+k+'"]');
    const filters=()=>Object.fromEntries(['rating','state','service','from','to'].map(k=>[k,field(k).value]));
    const toggle=(selector,target,open)=>{q(target).hidden=!open;q(selector).setAttribute('aria-expanded',String(open))};
    const key=()=>{
      const s=scope();
      return s?.actor && s.org && ['owner','admin','specialist'].includes(s.role) && !s.demo
        ? JSON.stringify([s.actor,s.org,s.generation,s.role]) : '';
    };
    let active='', data=null, epoch=0, busy=false, loading=null;
    const valid=(token,version)=>Boolean(token && token===active && version===epoch && token===key());
    function clear(){
      document.querySelector('.prv-confirm[open]')?.close('cancel');
      ++epoch;active='';data=null;busy=false;loading=null;
      tools.hidden=true;list.replaceChildren();count.textContent='';
      field('service').replaceChildren();field('state').querySelector('[value=removed]')?.remove();
      for(const k of ['rating','state','from','to'])field(k).value='';
      q('textarea').value='';q('[data-prv-status]').textContent='';
      toggle('[data-prv-toggle]','#prvFilters',false);toggle('[data-prv-code]','#prvEmbed',false);
    }
    function failure(){
      clear();count.textContent='Не загружены';
      list.innerHTML='<div class="provider-empty" role="status"><strong>Не удалось загрузить отзывы</strong><small>Проверьте доступ и соединение.</small><button type="button" data-prv-retry>Повторить</button></div>';
    }
    async function read(token,version){
      const s=scope();
      if(!valid(token,version))throw Error('scope');
      const {data:value,error}=await db.rpc('get_minuta_portfolio_reviews',{p_organization:s.org});
      if(error || !valid(token,version) || value?.organization_id!==s.org || value.actor_id!==s.actor ||
        value.role!==s.role || !Array.isArray(value.items) || value.items.some(r=>!r.review_id || !r.service_id ||
          !/^\d+$/.test(r.revision) || !Array.isArray(r.history) || !Number.isFinite(Date.parse(r.created_at)) ||
          (r.removed && value.role!=='owner')))throw Error('unavailable');
      return value;
    }
    function configure(){
      const old=field('service').value;
      field('service').replaceChildren(new Option('Все услуги',''));
      for(const [id,title] of new Map(data.items.map(r=>[r.service_id,r.service_name])))
        field('service').add(new Option(title,id));
      if(old){
        if(!Array.from(field('service').options).some(o=>o.value===old))field('service').add(new Option('Услуга недоступна',old));
        field('service').value=old;
      }
      if(data.role==='owner'&&!field('state').querySelector('[value=removed]'))field('state').add(new Option('Удалённые','removed'));
      const enabled=data.enabled && /^[a-z0-9][a-z0-9-]{2,62}$/.test(data.slug) && /^[a-f0-9]{64}$/.test(data.widget_key);
      q('[data-prv-code]').hidden=!enabled;
      if(!enabled)toggle('[data-prv-code]','#prvEmbed',false);
      const url=new URL('review-widget.html',location.href);
      url.searchParams.set('org',data.slug);
      url.searchParams.set('key',data.widget_key);
      q('textarea').value=enabled?'<iframe title="Отзывы клиентов" src="'+url.href+'" width="100%" height="420" loading="lazy" referrerpolicy="no-referrer" style="border:0"></iframe>':'';
      tools.hidden=false;
    }
    function card(r){
      const button=a=>'<button type="button" data-prv-action="'+a+'">'+actions[a]+'</button>';
      const stars='★'.repeat(r.rating)+'☆'.repeat(5-r.rating);
      const archive=data.role==='owner' && !r.removed;
      const more=r.history.length || archive;
      return `<article class="provider-review-card ${r.published?'':'unpublished'}" data-prv-id="${esc(r.review_id)}">
        <div class="provider-review-head"><div><strong>${esc(r.client_name||'Клиент')}</strong><small>${esc(r.service_name)} · ${date(r.created_at)}</small></div><span aria-label="Оценка ${r.rating} из 5">${stars}</span></div>
        <p class="${r.review_text?'':'provider-review-empty'}">${esc(r.review_text||'Отзыв оставлен без текста.')}</p>
        <div class="portfolio-soft-review-foot"><span class="portfolio-soft-review-state">${visibility(r)}</span>
        ${button(r.removed?'restore':r.published?'hide':'show')}
        ${r.approved?button('withdraw'):r.published&&r.eligible?button('approve'):''}
        ${more?'<button type="button" data-prv-more aria-expanded="false">Ещё</button>':''}</div>
        ${more?`<div class="prv-extra" hidden>${archive?button('remove'):''}
        ${r.history.length?'<strong>История действий</strong>':''}
        ${r.history.map(h=>'<small>'+esc(titles[h.action]||'Изменение')+(h.action==='revoke'?' · '+esc(reasons[h.reason]||'Изменение'):'')+' · '+esc(new Date(h.at).toLocaleString('ru-RU'))+'</small>').join('')}</div>`:''}
      </article>`;
    }
    function paint(){
      if(active!==key()){clear();return}
      if(!data)return;
      const f=filters(),invalid=f.from && f.to && f.from>f.to, rows=select(data.items,f);
      const total=data.items.filter(r=>!r.removed).length;
      const filtered=Object.values(f).filter(Boolean).length;
      q('[data-prv-toggle]').textContent=filtered?'Фильтры · '+filtered:'Фильтры';
      q('[data-prv-status]').textContent=invalid?'Дата окончания раньше начала.':filtered?'Найдено отзывов: '+rows.length:'';
      q('[data-prv-csv]').disabled=busy||!rows.length;
      count.textContent='Всего: '+total;
      list.innerHTML=rows.length?rows.map(card).join(''):'<div class="provider-empty"><strong>'+(filtered?'Нет подходящих отзывов':'Пока нет отзывов')+'</strong><small>'+(filtered?'Измените фильтры.':'После завершённого визита клиент сможет оставить оценку.')+'</small></div>';
    }
    async function load(){
      const token=key();
      if(token!==active)clear();
      if(!token)return {ok:false,optional:true};
      if(loading || busy)return loading||{ok:true,optional:true};
      active=token;const version=epoch;
      loading=read(token,version).then(value=>{
        if(!valid(token,version))return {ok:false,optional:true,stale:true};
        data=value;configure();paint();return {ok:true,optional:true};
      }).catch(()=>{if(valid(token,version))failure();return {ok:false,optional:true}})
        .finally(()=>{if(version===epoch)loading=null});
      return loading;
    }
    const current=(token,version)=>valid(token,version)&&navigator.onLine;
    async function run(action,row){
      const token=active,version=epoch,selected=JSON.stringify(filters());
      if(!data||busy||loading||!current(token,version)||!canWrite())return;
      busy=true;q('[data-prv-csv]').disabled=true;
      try{
        if(action==='csv'){
          const f=filters(), rows=select(data.items,f);
          if(!rows.length)return;
          const fresh=await read(token,version);
          if(!current(token,version)||selected!==JSON.stringify(filters())||!canWrite())return;
          if(JSON.stringify(rows)!==JSON.stringify(select(fresh.items,f))){
            data=fresh;configure();paint();notify('Отзывы изменились. Проверьте список и повторите выгрузку.');return;
          }
          download(new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}),'Отзывы-'+day(new Date())+'.csv');
          return;
        }
        if(!row || !Object.hasOwn(actions,action))return;
        if(['remove','restore'].includes(action)&&data.role!=='owner')return;
        const messages={remove:'Отзыв исчезнет с сайта и из виджета. Его можно вернуть из фильтра «Удалённые».',
          restore:'Отзыв вернётся в список скрытых. Публикация останется выключенной.'};
        if(action==='approve'&&(!/^[a-f0-9]{64}$/.test(row.edition)||!await confirmEdition(row)))return;
        if(messages[action]&&!await confirm({title:actions[action]+'?',message:messages[action],confirmLabel:actions[action],initialFocus:'cancel'}))return;
        if(!current(token,version)||!canWrite()||selected!==JSON.stringify(filters()))return;
        const s=scope();
        const reply=await db.rpc('moderate_minuta_portfolio_review',{p_organization:s.org,p_review:row.review_id,
          p_revision:row.revision,p_action:action,p_edition:action==='approve'?row.edition:null,p_permission_confirmed:action==='approve'});
        if(!current(token,version))return;
        if(reply.error?.code==='55P03'){
          notify('Отзыв сейчас изменяют. Обновите список и повторите действие.');failure();return;
        }
        if(reply.error||reply.data?.review_id!==row.review_id||reply.data.actor_id!==s.actor||
           reply.data.organization_id!==s.org||reply.data.action!==action||
           reply.data.revision!==String(BigInt(row.revision)+1n))throw Error('unconfirmed');
        const fresh=await read(token,version);if(!valid(token,version))return;
        data=fresh;configure();paint();notify(titles[action]);
      }catch{
        if(valid(token,version)){notify('Не удалось подтвердить действие. Обновите список.');failure()}
      }finally{
        if(valid(token,version)){busy=false;q('[data-prv-csv]').disabled=!select(data.items,filters()).length}
      }
    }
    tools.addEventListener('change',paint);
    tools.addEventListener('click',async e=>{
      const b=e.target.closest('button');
      if(!b||active!==key()||!data)return;
      if(b.hasAttribute('data-prv-toggle'))toggle('[data-prv-toggle]','#prvFilters',q('#prvFilters').hidden);
      if(b.hasAttribute('data-prv-code'))toggle('[data-prv-code]','#prvEmbed',q('#prvEmbed').hidden);
      if(b.hasAttribute('data-prv-reset')){for(const k of Object.keys(filters()))field(k).value='';paint()}
      if(b.hasAttribute('data-prv-csv'))void run('csv');
      if(b.hasAttribute('data-prv-copy')){
        try{await navigator.clipboard.writeText(q('textarea').value);notify('Код скопирован')}
        catch{q('textarea').select();notify('Скопируйте выделенный код')}
      }
    });
    list.addEventListener('click',e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.hasAttribute('data-prv-retry')){void load();return}
      const item=b.closest('[data-prv-id]');if(!item)return;
      if(b.hasAttribute('data-prv-more')){
        const box=item.querySelector('.prv-extra');box.hidden=!box.hidden;b.setAttribute('aria-expanded',String(!box.hidden));return;
      }
      if(b.dataset.prvAction)void run(b.dataset.prvAction,data?.items.find(r=>r.review_id===item.dataset.prvId));
    });
    return {load,clear,render:()=>{if(key()!==active){clear();void load()}else if(data)paint()}};
  }
  function connect(options){
    const controller=create(options);
    window.addEventListener('minuta:provider-session-reset',controller.clear);
    return controller;
  }
  window.MinutaPortfolioReviews={connect,select,csv};
})();
