(function () {
  'use strict';

  const kindLabels = { visit_pass:'Абонемент', certificate:'Сертификат', package:'Пакет услуг' };
  const statusLabels = { active:'Активен', frozen:'Заморожен', exhausted:'Использован', expired:'Истёк', cancelled:'Отменён' };
  const redemptionStatusLabels = { reserved:'Зарезервировано', redeemed:'Погашено', released:'Возвращено' };

  function createController(options) {
    const { db, escapeHtml, notify, requireWrites, getCurrentUser, getSessionGeneration, sessionIsCurrent, applyWriteAvailability } = options;
    const select = typeof options.$ === 'function' ? options.$ : selector => document.querySelector(selector);
    function $(selector) { return select(selector); }
    let organization = null;
    let payload = null;
    let availability = null;
    let revision = 0;
    let scopeRevision = 0;
    let writing = false;
    let mutationOwner = null;
    let pendingOrganization;
    let issueIntent = null;
    let issueConfirmed = false;
    let issueRejected = false;
    let issueStorageFailed = false;
    let issueStorageScope = '';
    let issueCreatorHome = null;
    let connectionRows = [];
    let connectionScope = '';
    let connectionIntent = null;
    let connectionStorageFailed = false;

    function connectionKey() { return `minuta_benefit_client_connection_v1:${getCurrentUser()?.id}:${organization?.id}`; }
    function connectionPhoneValid(value) {
      let digits=String(value||'').replace(/\D/g,'');
      if(digits.length===10)digits='7'+digits;
      else if(digits.length===11&&digits[0]==='8')digits='7'+digits.slice(1);
      return /^7[0-9]{10}$/.test(digits);
    }
    function restoreConnectionIntent() {
      const key=connectionKey();if(connectionScope===key)return;
      connectionScope=key;connectionRows=[];connectionIntent=null;connectionStorageFailed=false;
      try {
        const raw=window.localStorage.getItem(key);if(!raw)return;
        const intent=JSON.parse(raw),id=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if(intent.actor_id!==getCurrentUser()?.id || intent.organization_id!==organization?.id
          || !id.test(intent.booking_id||'') || !id.test(intent.request_id||'')
          || !(intent.may_have_dispatched===undefined || typeof intent.may_have_dispatched==='boolean'))throw Error('invalid_connection_intent');
        // Old records did not track dispatch. Treat them as unresolved rather
        // than mistaking a reload for a provably never-sent operation.
        connectionIntent={...intent,may_have_dispatched:intent.may_have_dispatched!==false};
      }catch{connectionStorageFailed=true;}
    }
    function renderClientConnection() {
      // Keep this staff-only enrolment next to manual issuance. No claim token is
      // displayed, stored or consumed: this connects the booking's account only.
      if(!document.createElement || !$('#benefitIssueCreator')?.before)return;
      if(!$('#benefitClientConnector')) {
        const holder=document.createElement('details');holder.id='benefitClientConnector';holder.className='organization-create benefit-client-connector';
        holder.innerHTML='<summary><span>Подключить клиента</span></summary><form id="benefitClientConnectionForm"><p>Выберите подтверждённую запись клиента. Подключение позволяет выдать ему абонемент или сертификат без продажи.</p><label>Запись клиента<select id="benefitClientConnectionBooking" required data-benefit-write><option value="">Сначала загрузите записи</option></select></label><button type="button" id="benefitClientConnectionRefresh" class="secondary-button" data-benefit-write>Загрузить записи</button><p id="benefitClientConnectionStatus" role="status"></p><p id="benefitClientConnectionError" class="form-error" role="alert" hidden></p><button type="submit" class="primary" data-benefit-write>Подключить клиента</button></form>';
        $('#benefitIssueCreator').before(holder);
      }
      restoreConnectionIntent();
      $('#benefitClientConnector').hidden=!payload?.enabled;
      const field=$('#benefitClientConnectionBooking'),status=$('#benefitClientConnectionStatus');
      const selected=field.value;
      field.innerHTML='<option value="">Выберите запись</option>'+connectionRows.map(row=>`<option value="${escapeHtml(row.id)}">${escapeHtml([row.client_name,row.client_phone,dateLabel(row.booking_date),row.booking_time?.slice(0,5)].filter(Boolean).join(' · '))}</option>`).join('');
      field.value=connectionRows.some(row=>row.id===selected)?selected:'';
      if(connectionIntent){
        if(!connectionRows.some(row=>row.id===connectionIntent.booking_id))field.innerHTML+=`<option value="${escapeHtml(connectionIntent.booking_id)}">Сохранённая запись</option>`;
        field.value=connectionIntent.booking_id;field.disabled=true;
      }else field.disabled=writing;
      $('#benefitClientConnectionRefresh').disabled=writing||Boolean(connectionIntent)||connectionStorageFailed;
      const submit=$('#benefitClientConnectionForm').querySelector('button[type="submit"]');
      submit.disabled=writing||connectionStorageFailed;
      submit.textContent=connectionIntent?'Проверить подключение':'Подключить клиента';
      if(connectionStorageFailed)status.textContent='Не удалось прочитать сохранённую операцию. Подключение заблокировано.';
      else if(connectionIntent)status.textContent='Сначала проверим результат прежнего подключения.';
    }
    function connectionIsCurrent(actor,generation,org,current) {
      return sessionIsCurrent(actor,generation)&&organization?.id===org&&revision===current;
    }
    async function connectionBooking(id,org) {
      const {data,error}=await db.from('bookings').select('id,organization_id,client_account_id,status,payment_status')
        .eq('organization_id',org).eq('id',id).maybeSingle();
      if(error || !scopeMatches(data,org) || data.id!==id)throw Error('connection_check_unavailable');
      return data;
    }
    async function refreshConnectionBookings() {
      if(writing||availability!=='ready'||!scopeMatches(payload,organization?.id)||!payload.enabled||connectionIntent||connectionStorageFailed)return;
      const actor=getCurrentUser()?.id,generation=getSessionGeneration(),org=organization.id,current=revision;
      const button=$('#benefitClientConnectionRefresh');button.disabled=true;
      $('#benefitClientConnectionError').hidden=true;
      try {
        const {data,error}=await db.from('bookings').select('id,organization_id,client_name,client_phone,booking_date,booking_time,status,payment_status,client_account_id')
          .eq('organization_id',org).is('client_account_id',null).neq('status','cancelled')
          .or('status.eq.confirmed,payment_status.eq.paid').order('booking_date',{ascending:false}).limit(100);
        if(!connectionIsCurrent(actor,generation,org,current))return;
        if(error || !Array.isArray(data) || data.some(row=>!scopeMatches(row,org)))throw Error('connection_read_unavailable');
        connectionRows=data.filter(row=>row.id&&!row.client_account_id&&row.status!=='cancelled'
          &&(row.status==='confirmed'||row.payment_status==='paid')&&connectionPhoneValid(row.client_phone));
        renderClientConnection();
        $('#benefitClientConnectionStatus').textContent=connectionRows.length
          ? 'Выберите запись и проверьте имя и телефон клиента.'
          : 'Нет записей для подключения. Сначала создайте и подтвердите запись клиента.';
      }catch{if(connectionIsCurrent(actor,generation,org,current))showFormError('#benefitClientConnectionError','Не удалось загрузить записи. Подключение не отправлено.');}
      finally{if(connectionIsCurrent(actor,generation,org,current))button.disabled=false;}
    }
    async function connectClient(event) {
      if(!requireWrites()||writing||availability!=='ready'||!scopeMatches(payload,organization?.id)||!payload.enabled||connectionStorageFailed)return;
      const actor=getCurrentUser()?.id,generation=getSessionGeneration(),org=organization.id,current=++revision;
      if(!actor||!['owner','admin'].includes(payload.current_role))return;
      let intent=connectionIntent;
      if(!intent){
        const id=$('#benefitClientConnectionBooking').value;
        if(!connectionRows.some(row=>row.id===id)){showFormError('#benefitClientConnectionError','Выберите подтверждённую запись клиента.');return;}
        try{
          intent={actor_id:actor,organization_id:org,booking_id:id,request_id:uuid(),may_have_dispatched:false};
          const encoded=JSON.stringify(intent),key=connectionKey();
          if(window.localStorage.getItem(key))throw Error('another_connection_intent');
          window.localStorage.setItem(key,encoded);
          if(window.localStorage.getItem(key)!==encoded)throw Error('connection_intent_not_saved');
          connectionIntent=intent;
        }catch{showFormError('#benefitClientConnectionError','Не удалось сохранить защиту от повтора. Подключение не отправлено.');return;}
      }
      writing=true;setBusy(true);$('#benefitClientConnectionError').hidden=true;
      let connected=false,problem='Не удалось подтвердить подключение. Повторите проверку этой же операции.';
      try {
        let row=await connectionBooking(intent.booking_id,org);
        if(!connectionIsCurrent(actor,generation,org,current))return;
        if(!row.client_account_id){
          if(row.status==='cancelled'||!(row.status==='confirmed'||row.payment_status==='paid')){
            problem='Запись уже недоступна для подключения. Результат сохранённой операции пока не подтверждён.';throw Error('client_claim_grant_denied');
          }
          // Persist potential dispatch BEFORE crossing the network boundary.
          // A crash/lost reply, later 42501 or missing RPC must retain this ID:
          // those checks can fail before the original request's SQL lock.
          const key=connectionKey(),stored=JSON.parse(window.localStorage.getItem(key)||'null');
          if(stored?.request_id!==intent.request_id || stored.booking_id!==intent.booking_id
            || stored.actor_id!==actor || stored.organization_id!==org)throw Error('connection_intent_changed');
          intent={...intent,may_have_dispatched:true};
          const encoded=JSON.stringify(intent);window.localStorage.setItem(key,encoded);
          if(window.localStorage.getItem(key)!==encoded)throw Error('connection_dispatch_not_saved');
          connectionIntent=intent;
          const {error}=await db.rpc('issue_client_identity_claim_grant_v155',{
            p_organization:org,p_booking:intent.booking_id,p_request_id:intent.request_id,p_expires_minutes:10
          });
          if(!connectionIsCurrent(actor,generation,org,current))return;
          if(error){
            if(/PGRST202|42883/.test(error.code||'')||/function.*does not exist|schema cache/i.test(error.message||''))problem='Сервер пока не поддерживает подключение клиента. Сохранена прежняя операция.';
            else if(/client_claim_grant_denied|permission|42501/i.test(`${error.code||''} ${error.message||''}`))problem='Нет прав на подключение или запись уже недоступна. Сохранена прежняя операция.';
          }
          // A lost response must not produce a new request or expose a secret.
          row=await connectionBooking(intent.booking_id,org);
          if(!connectionIsCurrent(actor,generation,org,current))return;
        }
        if(!row.client_account_id)throw Error('connection_not_confirmed');
        const key=connectionKey();
        if(JSON.parse(window.localStorage.getItem(key)||'null')?.request_id!==intent.request_id)throw Error('connection_intent_changed');
        window.localStorage.removeItem(key);
        if(window.localStorage.getItem(key)!==null)throw Error('connection_clear_failed');
        connectionIntent=null;connectionRows=[];connected=true;
      }catch{
        if(connectionIsCurrent(actor,generation,org,current)){
          // Absence is not terminal proof for an unresolved dispatch. Only the
          // positive scoped account check above clears the recovery identity.
          if(connectionIsCurrent(actor,generation,org,current))showFormError('#benefitClientConnectionError',problem);
        }
      }
      finally{
        writing=false;
        if(!connectionIsCurrent(actor,generation,org,current)){
          const next=pendingOrganization;pendingOrganization=undefined;if(next!==undefined)await setOrganization(next);
        }else{
          if(connected){await load();if(sessionIsCurrent(actor,generation)&&organization?.id===org){$('#benefitClientConnectionStatus').textContent='Клиент подключён. Теперь выберите его в форме выдачи.';notify('Клиент подключён');}}
          else{setBusy(false);renderClientConnection();}
        }
      }
    }

    function issueKey() { return `minuta_benefit_issue_v1:${getCurrentUser()?.id}:${organization?.id}`; }
    function restoreIssueIntent() {
      issueStorageScope=issueKey();issueIntent=null;issueConfirmed=false;issueRejected=false;issueStorageFailed=false;
      try {
        const raw=window.localStorage.getItem(issueStorageScope);if(!raw)return;
        const value=JSON.parse(raw);
        if(value.organization_id!==organization?.id || value.actor_id!==getCurrentUser()?.id
          || !value.request_id || !value.product_id || !value.client_account_id
          || !(value.expires_on===null || /^\d{4}-\d{2}-\d{2}$/.test(value.expires_on)))throw Error('invalid_issue_intent');
        issueIntent=value;
      } catch { issueStorageFailed=true; }
    }
    function persistIssueIntent(intent) {
      const key=issueKey(),old=window.localStorage.getItem(key);
      if(old && JSON.parse(old).request_id!==intent.request_id)throw Error('another_issue_intent');
      // Opaque identifiers and the requested expiry only: no client details or balances.
      const encoded=JSON.stringify(intent);window.localStorage.setItem(key,encoded);
      if(window.localStorage.getItem(key)!==encoded)throw Error('issue_intent_not_saved');
      issueIntent=intent;
    }
    function renderIssueRecovery() {
      const form=$('#benefitIssueForm');if(!form)return;
      if(document.createElement && !document.getElementById('benefitIssueRecovery')) {
        const recovery=document.createElement('div');recovery.id='benefitIssueRecovery';
        recovery.innerHTML='<p id="benefitIssueRecoveryStatus" role="status"></p><button id="benefitIssueNew" class="secondary-button" type="button" data-benefit-write>Новая выдача</button>';
        form.before(recovery);
        const help=form.querySelector('.benefit-form-help');
        if(help){const details=document.createElement('details');details.className='ux-disclosure';details.innerHTML='<summary>Подробнее о сроке действия</summary>';form.append(details);details.append(help);}
      }
      const active=Boolean(issueIntent||issueStorageFailed);
      const creator=$('#benefitIssueCreator');
      if(creator?.parentElement&&!issueCreatorHome)issueCreatorHome={parent:creator.parentElement,next:creator.nextSibling};
      if(active)$('#benefitWorkflowStatus')?.after?.(creator);
      else if(issueCreatorHome)issueCreatorHome.parent.insertBefore(creator,issueCreatorHome.next);
      const creatorLabel=creator?.querySelector?.('summary span');
      if(creatorLabel)creatorLabel.textContent=active?'Проверка выдачи':'Выдать без продажи';
      if(active&&$('#benefitWorkflowStatus'))$('#benefitWorkflowStatus').textContent=issueConfirmed
        ? 'Выдача подтверждена. Повторная выдача — только отдельным действием.'
        : issueRejected?'Прежняя выдача отклонена. Можно исправить параметры новой операцией.'
          : 'Сначала проверьте результат прежней выдачи.';
      if($('#benefitIssueRecovery'))$('#benefitIssueRecovery').hidden=!active;
      if($('#benefitIssueRecoveryStatus'))$('#benefitIssueRecoveryStatus').textContent=issueStorageFailed
        ? 'Не удалось прочитать сохранённую выдачу. Новая операция заблокирована до восстановления хранилища.'
        : issueConfirmed ? 'Абонемент или сертификат уже выдан клиенту. Для отдельной выдачи нажмите «Новая выдача».'
          : issueRejected ? 'Выдача отклонена сервером и не появилась в журнале. Нажмите «Новая выдача», чтобы исправить параметры.'
          : 'Выдача ожидает проверки. Проверим прежнюю операцию перед безопасным повтором.';
      if($('#benefitIssueNew')){$('#benefitIssueNew').hidden=!(issueConfirmed||issueRejected);$('#benefitIssueNew').disabled=writing;}
      const button=form.querySelector?.('button[type="submit"]');
      if(button){button.textContent=issueIntent?'Проверить выдачу':'Выдать без продажи';button.disabled=writing||issueStorageFailed;}
      if(active){$('#benefitIssueCreator').hidden=false;$('#benefitIssueCreator').open=true;}
      for(const [id,key,label] of [['benefitIssueProduct','product_id','Сохранённый шаблон'],['benefitIssueClient','client_account_id','Сохранённый клиент']]) {
        const field=$(`#${id}`);if(!field)continue;
        if(issueIntent){
          if(![...(field.options||[])].some(option=>option.value===issueIntent[key]))field.innerHTML+=`<option value="${escapeHtml(issueIntent[key])}">${label}</option>`;
          field.value=issueIntent[key];
        }
        field.disabled=writing||Boolean(issueIntent);
      }
      const expiry=$('#benefitIssueExpiry');
      if(expiry){if(issueIntent)expiry.value=issueIntent.expires_on||'';expiry.disabled=writing||Boolean(issueIntent);}
    }
    async function checkIssueIntent(intent,isCurrent) {
      const {data,error}=await db.from('client_benefit_instruments')
        .select('id,organization_id,request_id,product_id,client_account_id,public_code,expires_on')
        .eq('organization_id',intent.organization_id).eq('request_id',intent.request_id).maybeSingle();
      if(!isCurrent())return 'stale';
      if(error)throw Error('issue_check_unavailable');
      if(!data)return 'missing';
      if(!scopeMatches(data,intent.organization_id)||data.request_id!==intent.request_id
        || data.product_id!==intent.product_id||data.client_account_id!==intent.client_account_id
        || !data.id || !data.public_code)throw Error('issue_check_mismatch');
      issueConfirmed=true;return 'confirmed';
    }
    function newIssue() {
      if(writing||!(issueConfirmed||issueRejected)||!issueIntent||!requireWrites())return;
      try {
        const key=issueKey();
        if(JSON.parse(window.localStorage.getItem(key)||'null')?.request_id!==issueIntent.request_id)throw Error('another_issue_intent');
        window.localStorage.removeItem(key);if(window.localStorage.getItem(key)!==null)throw Error('issue_clear_failed');
      } catch { showFormError('#benefitIssueError','Не удалось завершить проверку. Новая выдача пока недоступна.');return; }
      issueIntent=null;issueConfirmed=false;issueRejected=false;$('#benefitIssueForm').reset();render();
    }

    function unsupported(error) {
      return /PGRST202|42883|get_minuta_benefit_workspace|function .* does not exist/i.test(`${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`);
    }
    function scopeMatches(data,id) { return Boolean(data && String(data.organization_id || '')===String(id)); }
    function rubles(value) { return `${new Intl.NumberFormat('ru-RU').format(Number(value || 0))} ₽`; }
    function clientName(id) { const item=payload?.clients?.find(row=>row.id===id); return item ? [item.client_name,item.client_phone].filter(Boolean).join(' · ') || 'Клиент' : 'Клиент'; }
    function productName(id) { return payload?.products?.find(row=>row.id===id)?.name || 'Абонемент или сертификат'; }
    function serviceName(id) { return payload?.services?.find(row=>row.id===id)?.name || 'Услуга'; }
    function dateLabel(value) { const date=new Date(`${value}T12:00:00`); return Number.isNaN(date.getTime()) ? String(value||'') : date.toLocaleDateString('ru-RU'); }
    function optionsList(items,label) { return items.map(item=>`<option value="${escapeHtml(item.id)}">${escapeHtml(label(item))}</option>`).join(''); }
    function selectOptions(items,label,emptyLabel) { return items.length ? optionsList(items,label) : `<option value="" selected disabled>${escapeHtml(emptyLabel)}</option>`; }
    function empty(title,text) { return `<div class="provider-empty compact-empty"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(text)}</small></div>`; }
    function todayIso() {
      if(/^\d{4}-\d{2}-\d{2}$/.test(payload.business_date))return payload.business_date;
      const parts=new Intl.DateTimeFormat('en-CA',{timeZone:payload.timezone||'Europe/Samara',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
      const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
      return `${values.year}-${values.month}-${values.day}`;
    }
    function uuid() {
      if(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function')return crypto.randomUUID();
      throw Error('secure_request_id_unavailable');
    }
    function lifecycleIntent(instrumentId,action) {
      const key=`minuta_benefit_lifecycle_v150:${getCurrentUser()?.id}:${organization?.id}:${instrumentId}:${action}`;
      const raw=window.localStorage.getItem(key);
      if(raw){const value=JSON.parse(raw);if(value.organization_id!==organization?.id||value.instrument_id!==instrumentId||value.action!==action||!value.request_id)throw Error('invalid_lifecycle_intent');return {key,requestId:value.request_id};}
      const value={organization_id:organization.id,instrument_id:instrumentId,action,request_id:uuid()};
      const encoded=JSON.stringify(value);window.localStorage.setItem(key,encoded);
      if(window.localStorage.getItem(key)!==encoded)throw Error('lifecycle_intent_not_saved');
      return {key,requestId:value.request_id};
    }
    function showFormError(selector,message){const holder=$(selector);if(!holder)return;holder.textContent=message;holder.hidden=false;}

    function setBusy(value) {
      $('#benefitsPanel')?.querySelectorAll('[data-benefit-write]').forEach(control=>{
        if(value && !control.disabled){control.disabled=true;control.dataset.benefitBusy='true';}
        else if(!value && control.dataset.benefitBusy==='true'){control.disabled=false;delete control.dataset.benefitBusy;}
      });
    }
    function reset() {
      scopeRevision += 1;
      if(mutationOwner?.button)mutationOwner.button.textContent=mutationOwner.caption;
      revision+=1; organization=null; payload=null; availability=null; writing=false; mutationOwner=null; pendingOrganization=undefined;
      issueIntent=null;issueConfirmed=false;issueRejected=false;issueStorageFailed=false;issueStorageScope='';
      connectionRows=[];connectionScope='';connectionIntent=null;connectionStorageFailed=false;
      $('#benefitsPanel').hidden=true; $('#benefitsLoading').hidden=true; $('#benefitsUnavailable').hidden=true; $('#benefitsWorkspace').hidden=true;
    }
    async function setOrganization(next) {
      const normalized=next?.id?{...next}:null;
      if (normalized?.id !== organization?.id || normalized?.current_role !== organization?.current_role) scopeRevision += 1;
      if(writing){pendingOrganization=normalized;revision+=1;$('#benefitsPanel').hidden=!normalized;$('#benefitsWorkspace').hidden=true;return {ok:false,optional:true,pending:true};}
      if(!normalized){reset();return {ok:false,optional:true};}
      if(!['owner','admin'].includes(normalized.current_role)){reset();return {ok:false,optional:true,forbidden:true};}
      organization=normalized;if(issueStorageScope!==issueKey())restoreIssueIntent();pendingOrganization=undefined;return load();
    }
    async function load() {
      if(writing)return {ok:false,optional:true,pending:true};
      const userId=getCurrentUser()?.id, generation=getSessionGeneration(), organizationId=organization?.id, current=++revision;
      if(!userId||!organizationId){reset();return {ok:false,optional:true};}
      availability='loading'; payload=null; $('#benefitsPanel').hidden=false; $('#benefitsLoading').hidden=false; $('#benefitsUnavailable').hidden=true; $('#benefitsWorkspace').hidden=true;
      let result;
      try { result=await db.rpc('get_minuta_benefit_workspace',{p_organization:organizationId}); }
      catch (error) { result={error:error||new Error('benefit_read_failed')}; }
      const {data,error}=result||{error:new Error('empty_benefit_response')};
      if(!sessionIsCurrent(userId,generation)||current!==revision||organization?.id!==organizationId)return {ok:false,optional:true,stale:true};
      $('#benefitsLoading').hidden=true;
      if(error){availability=unsupported(error)?'unsupported':'error';if(availability==='unsupported'){$('#benefitsPanel').hidden=true;return {ok:false,optional:true,unsupported:true};}$('#benefitsUnavailable').hidden=false;$('#benefitsUnavailableText').textContent='Записи клиентов продолжают работать. Не удалось загрузить только абонементы.';return {ok:false,optional:true};}
      if(!scopeMatches(data,organizationId)){availability='error';$('#benefitsUnavailable').hidden=false;$('#benefitsUnavailableText').textContent='Сервер вернул данные другой организации. Изменения заблокированы.';return {ok:false,optional:true};}
      payload=data; for(const key of ['services','clients','bookings','products','instruments','redemptions','audit'])if(!Array.isArray(payload[key]))payload[key]=[];
      availability='ready'; render(); return {ok:true,optional:true};
    }

    function productCard(item) {
      const value=item.kind==='certificate'?rubles(item.face_value_rub):`${item.visits_count} посещ.`;
      const icon=window.MinutaCommerceSoftUI?.iconMarkup(item)||'';
      return `<article class="organization-row" style="content-visibility:auto;contain-intrinsic-size:auto 104px">${icon}<div class="organization-row-main"><strong>${escapeHtml(item.name)} · ${escapeHtml(value)}</strong><small>${escapeHtml(kindLabels[item.kind]||item.kind)} · продажа ${escapeHtml(rubles(item.sale_price_rub))} · ${item.validity_days} дней</small></div><span class="organization-status ${item.active?'is-active':''}">${item.active?'Доступен':'Скрыт'}</span></article>`;
    }
    function instrumentCard(item,today) {
      const expired=String(item.expires_on)<today;
      const status=expired&&item.status==='active'?'expired':item.status;
      const snapshot=item.product_snapshot||{};
      const balance=snapshot.kind==='certificate'?rubles(item.remaining_amount_rub):`${item.remaining_visits} посещ.`;
      const actions=status==='active'?`<button class="secondary-button" type="button" data-benefit-status="frozen" data-benefit-instrument="${escapeHtml(item.id)}" data-benefit-write>Заморозить</button>`:status==='frozen'?`<button class="secondary-button" type="button" data-benefit-status="active" data-benefit-instrument="${escapeHtml(item.id)}" data-benefit-write>Разморозить</button>`:'';
      const icon=window.MinutaCommerceSoftUI?.iconMarkup(snapshot)||'';
      return `<article class="organization-row benefit-instrument-row" style="content-visibility:auto;contain-intrinsic-size:auto 148px" data-benefit-code="${escapeHtml(item.public_code)}">${icon}<div class="organization-row-main"><strong>${escapeHtml(snapshot.name||productName(item.product_id))}</strong><span class="benefit-card-balance">Остаток: ${escapeHtml(balance)}</span><small>${escapeHtml(clientName(item.client_account_id))} · код ${escapeHtml(item.public_code)} · до ${escapeHtml(dateLabel(item.expires_on))}</small></div><span class="organization-tags"><span class="organization-status ${status==='active'?'is-active':''}">${escapeHtml(statusLabels[status]||status)}</span>${actions}</span></article>`;
    }
    function filterInstruments() {
      const query=String($('#benefitInstrumentSearch')?.value||'').trim().toLocaleLowerCase('ru-RU');
      $('#benefitInstrumentsList')?.querySelectorAll('[data-benefit-code]').forEach(card=>{card.hidden=Boolean(query&&!String(card.dataset.benefitCode||'').toLocaleLowerCase('ru-RU').includes(query));});
    }
    function redemptionCard(item) {
      const booking=payload.bookings.find(row=>row.id===item.booking_id);
      const releaseLabel=item.status==='reserved'?'Вернуть резерв':'Вернуть на баланс';
      const release=`<button class="secondary-button" type="button" data-benefit-action="release" data-benefit-redemption="${escapeHtml(item.id)}" data-benefit-write>${releaseLabel}</button>`;
      const actions=item.status==='reserved'?`<button class="primary" type="button" data-benefit-action="redeem" data-benefit-redemption="${escapeHtml(item.id)}" data-benefit-write>Погасить</button>${release}`:item.status==='redeemed'&&payload.current_role==='owner'?release:'';
      return `<article class="organization-row benefit-redemption-row"><div class="organization-row-main"><strong>${escapeHtml(booking?.service_name||'Запись')} · ${item.amount_rub?escapeHtml(rubles(item.amount_rub)):`${item.units} посещ.`}</strong><small>${escapeHtml(booking?.client_name||'Клиент')} · ${escapeHtml(redemptionStatusLabels[item.status]||item.status)}</small></div><span class="organization-tags">${actions}</span></article>`;
    }
    function renderProductServices() {
      const holder=$('#benefitProductServices');
      const kind=$('#benefitProductKind').value;
      const certificate=kind==='certificate';
      const kindHelp=$('#benefitProductKindHelp');if(kindHelp)kindHelp.textContent=kind==='certificate'?'Сертификат — сумма для оплаты визитов.':kind==='package'?'Пакет — посещения выбранных услуг.':'Абонемент — заданное число посещений.';
      const servicesFieldset=holder.closest('fieldset');
      if(servicesFieldset)servicesFieldset.hidden=certificate;
      // Only fields sent for this kind should participate in native validation.
      const visits=kind==='visit_pass';
      $('#benefitProductVisitsField').hidden=!visits;
      $('#benefitProductVisits').disabled=!visits;
      $('#benefitProductVisits').required=visits;
      $('#benefitProductValueField').hidden=!certificate;
      $('#benefitProductValue').disabled=!certificate;
      $('#benefitProductValue').required=certificate;
      holder.innerHTML=payload.services.map(service=>`<label class="benefit-service-option"><input type="checkbox" data-benefit-service="${escapeHtml(service.id)}"><span>${escapeHtml(service.name)}</span><input type="number" data-benefit-units="${escapeHtml(service.id)}" min="1" max="10000" value="1" disabled required aria-label="Количество посещений"></label>`).join('');
      $('#benefitProductServicesHint').textContent=kind==='package'?'Выберите хотя бы одну услугу. Количество по услугам автоматически станет размером пакета.':'Выберите услуги, на которые действует абонемент. Если ничего не выбрать, он действует на все услуги.';
    }
    function renderApplyAmount() {
      const instrument=payload.instruments.find(item=>item.id===$('#benefitApplyInstrument').value);
      const certificate=instrument?.product_snapshot?.kind==='certificate';
      const input=$('#benefitApplyAmount');
      input.disabled=!certificate;
      if(!certificate)input.value='';
      $('#benefitApplyAmountHint').textContent=certificate?'Оставьте пустым, чтобы зарезервировать стоимость записи, но не больше остатка сертификата.':'Для абонемента и пакета сумма не требуется.';
    }
    function instrumentSupportsBooking(instrument,booking) {
      if(!instrument||!booking||booking.client_account_id!==instrument.client_account_id||booking.status==='cancelled')return false;
      if(String(booking.booking_date)>String(instrument.expires_on))return false;
      if(payload.redemptions.some(item=>item.booking_id===booking.id&&['reserved','redeemed'].includes(item.status)))return false;
      const snapshot=instrument.product_snapshot||{};
      if(snapshot.kind==='certificate')return Number(instrument.remaining_amount_rub)>0;
      if(Number(instrument.remaining_visits)<1)return false;
      if(snapshot.kind==='package')return (instrument.service_balances||[]).some(item=>item.service_id===booking.service_id&&Number(item.remaining_units)>0);
      const services=Array.isArray(snapshot.services)?snapshot.services:[];
      return !services.length||services.some(item=>item.service_id===booking.service_id);
    }
    function instrumentOption(item) {
      const snapshot=item.product_snapshot||{};
      const balance=snapshot.kind==='certificate'?rubles(item.remaining_amount_rub):`${item.remaining_visits} посещ.`;
      return `${snapshot.name||productName(item.product_id)} · ${balance} · ${item.public_code}`;
    }
    function renderBookingOptions() {
      const instrument=payload.instruments.find(item=>item.id===$('#benefitApplyInstrument').value);
      const bookings=instrument?payload.bookings.filter(item=>instrumentSupportsBooking(instrument,item)):[];
      $('#benefitApplyBooking').innerHTML=selectOptions(bookings,item=>`${dateLabel(item.booking_date)} · ${item.client_name} · ${item.service_name}`,'Нет подходящих записей');
      renderApplyAmount();
    }
    function render() {
      if(availability!=='ready'||!payload)return;
      const panel=$('#benefitsPanel'),workflowStatus=$('#benefitWorkflowStatus');
      const head=panel?.querySelector?.('.panel-head'),guide=panel?.querySelector?.('.benefit-guide')?.closest('details');
      if(head&&workflowStatus)head.after(workflowStatus);
      if(guide){const intro=panel.querySelector(':scope > .organization-invite-help');if(intro)guide.querySelector('summary').after(intro);const firstRun=!payload.instruments.length;if(firstRun)workflowStatus?.after(guide);else panel.append(guide);if(!guide.dataset.softGuideReady){guide.open=firstRun;guide.dataset.softGuideReady='true';}}
      const today=todayIso();
      $('#benefitsWorkspace').hidden=false; $('#benefitsUnavailable').hidden=true; $('#benefitsEnabled').checked=Boolean(payload.enabled); $('#benefitsEnabled').disabled=payload.current_role!=='owner';
      $('#benefitProductsCount').textContent=String(payload.products.length); $('#benefitInstrumentsCount').textContent=String(payload.instruments.length);
      $('#benefitProductsList').innerHTML=payload.products.length?payload.products.map(productCard).join(''):empty('Шаблонов пока нет','Создайте шаблон абонемента, сертификата или пакета услуг.');
      $('#benefitInstrumentsList').innerHTML=payload.instruments.length?payload.instruments.map(item=>instrumentCard(item,today)).join(''):empty('Нет выданных абонементов и сертификатов','Оформите продажу в разделе «Продажи» или выдайте без продажи ниже.');
      filterInstruments();
      $('#benefitRedemptionsList').innerHTML=payload.redemptions.length?payload.redemptions.map(redemptionCard).join(''):empty('Использований пока нет','Примените выданный абонемент или сертификат к записи клиента.');
      $('#benefitProductCreator').hidden=!payload.enabled; $('#benefitIssueCreator').hidden=!payload.enabled; $('#benefitApplyCreator').hidden=!payload.enabled;
      const activeProducts=payload.products.filter(item=>item.active);
      $('#benefitIssueProduct').innerHTML=selectOptions(activeProducts,item=>`${item.name} · ${kindLabels[item.kind]||item.kind}`,'Сначала создайте шаблон');
      $('#benefitIssueClient').innerHTML=selectOptions(payload.clients,item=>[item.client_name,item.client_phone].filter(Boolean).join(' · ')||'Клиент','Нет клиентов с записями');
      $('#benefitIssueExpiry').min=today;
      const activeInstruments=payload.instruments.filter(item=>item.status==='active'&&item.expires_on>=today);
      $('#benefitApplyInstrument').innerHTML=selectOptions(activeInstruments,instrumentOption,'Нет доступных абонементов или сертификатов');
      renderBookingOptions();
      renderProductServices();
      const workflow=$('#benefitWorkflowStatus');
      if(workflow)workflow.textContent=!payload.enabled?'Абонементы выключены. Включить их может владелец организации.':!payload.products.length?'Абонементы включены. Создайте первый шаблон.':!payload.instruments.length?'Шаблоны готовы. Оформите продажу в разделе «Продажи». Для выдачи без продажи откройте форму ниже.':`Клиентам выдано: ${payload.instruments.length}.`;
      setBusy(false); applyWriteAvailability();renderIssueRecovery();
      renderClientConnection();
    }

    function messageFor(error) {
      const text=`${error?.message||''} ${error?.details||''}`;
      const reserveReason = {
        reserve_visit_changed:'Данные визита изменились. Сверьте его итог и клиента.',
        reserve_instrument_inactive:'Абонемент или сертификат сейчас недоступен.',
        reserve_date_expired:'Срок действия истёк или не включает дату записи.',
        reserve_location_changed:'Филиал записи недоступен.',
        reserve_staff_changed:'Исполнитель изменился или больше не принимает записи.',
        reserve_service_changed:'Услуга не подходит исполнителю или абонементу.',
        reserve_shift_changed:'На это время нет подходящей смены в филиале.',
        reserve_package_changed:'В пакете зарезервирована другая услуга или нет её остатка.',
        reserve_items_changed:'Состав услуг не совпадает с итогом визита.',
        reserve_price_unknown:'Не удалось подтвердить стоимость или оплату визита.',
        reserve_amount_changed:'Сумма резерва не подходит к текущей стоимости.',
        reserve_payment_overlap:'Оплата и резерв вместе превышают стоимость визита.'
      }[error?.message];
      if (typeof reserveReason === 'string') return reserveReason + ' Резерв сохранён. Чтобы заменить его, нажмите «Вернуть резерв» и выберите новый.';
      if(text.includes('certificate_amount_exceeds_booking_price'))return 'Сумма сертификата превышает стоимость записи. Уменьшите сумму или оставьте поле пустым.';
      const rows=[['benefits_disabled','Сначала включите абонементы.'],['release_reserved_benefits_before_freeze','Сначала верните резерв по будущей записи.'],['benefit_expired','Срок продукта уже истёк.'],['benefit_exhausted','Продукт уже полностью использован.'],['invalid_benefit_status_transition','Состояние уже изменилось. Данные обновлены.'],['benefit_lifecycle_request_conflict','Сохранённая операция не совпала с запросом. Обновите раздел.'],['booking_benefit_conflict','Для одной записи можно выбрать только один вариант: абонемент или сертификат, бонусы либо промокод.'],['package_units_mismatch','Для пакета выберите услуги и укажите количество посещений для каждой.'],['invalid_benefit_product_service','Выберите действующие услуги и проверьте количество посещений.'],['invalid_benefit_product','Заполните название, цену, срок и данные выбранного типа продукта.'],['benefit_application_idempotency_conflict','Параметры повторной операции изменились. Обновите раздел и повторите действие.'],['benefit_application_request_id_required','Не удалось защитить применение от повтора. Обновите раздел и попробуйте снова.'],['invalid_benefit_application','Проверьте запись, продукт и сумму сертификата.'],['benefit_request_conflict','Параметры выдачи изменились. Проверьте форму и повторите.'],['benefit_request_id_required','Не удалось защитить выдачу от повтора. Обновите раздел и попробуйте снова.'],['invalid_benefit_expiry','Срок действия не может быть в прошлом и не должен превышать 10 лет.'],['benefit_product_not_found','Выбранный продукт недоступен. Обновите раздел.'],['benefit_client_not_in_organization','Клиент должен иметь хотя бы одну запись в этой организации.'],['benefit_client_mismatch','Продукт принадлежит другому клиенту.'],['benefit_not_available','Продукт заморожен, закончился или истёк к дате записи.'],['booking_already_has_benefit','К этой записи уже применён другой продукт.'],['complete_visit_before_redemption','Сначала отметьте визит завершённым.'],['insufficient_certificate_balance','Недостаточно средств на сертификате.'],['package_service_exhausted','Эта услуга в пакете закончилась.'],['visit_pass_not_applicable','Абонемент не действует на эту услугу.'],['benefit_reservation_not_found','Резерв для этой записи не найден.'],['owner_required_to_release_redeemed_benefit','Вернуть уже погашенный продукт может только владелец.']];
      return rows.find(([key])=>text.includes(key))?.[1]||'Изменение не сохранено. Записи и деньги не затронуты.';
    }
    async function mutate(rpc,parameters,button,success,errorHolder) {
      if(!requireWrites()||writing||availability!=='ready'||!scopeMatches(payload,organization?.id))return false;
      const userId=getCurrentUser()?.id,generation=getSessionGeneration(),organizationId=organization.id,current=++revision;
      const scope = scopeRevision, role = organization.current_role;
      const isContextCurrent = () => scope === scopeRevision && sessionIsCurrent(userId,generation) && organization?.id === organizationId && organization?.current_role === role;
      const owner={button,caption:button?.textContent};mutationOwner=owner;writing=true;setBusy(true);if(errorHolder){$(errorHolder).hidden=true;$(errorHolder).textContent='';}const old=button?.textContent;if(button){button.disabled=true;button.textContent='Сохраняем…';}
      let data=null,error=null;
      try{({data,error}=await db.rpc(rpc,parameters));}
      catch(reason){error=reason instanceof Error?reason:{message:String(reason||'')};}
      if(mutationOwner!==owner)return false;
      mutationOwner=null;if(button)button.textContent=old;const stale=!isContextCurrent()||current!==revision;writing=false;
      if(stale){const next=pendingOrganization;pendingOrganization=undefined;if(next!==undefined)await setOrganization(next);return false;}
      if(error){const message=messageFor(error);if(!errorHolder)notify(message);await load();if(!isContextCurrent())return false;if(errorHolder){$(errorHolder).textContent=message;$(errorHolder).hidden=false;}return false;}
      if(!scopeMatches(data,organizationId)){notify('Ответ другой организации заблокирован.');await load();return false;}
      notify(success);await load();return isContextCurrent();
    }
    async function certificateError(request) {
      const instrument=payload.instruments.find(item=>item.id===request.p_instrument);
      const booking=payload.bookings.find(item=>item.id===request.p_booking);
      if(!booking||!instrument||instrument.product_snapshot?.kind!=='certificate')return 'Выберите сертификат и подходящую запись.';
      const amount=request.p_amount_rub;
      if(!Number.isSafeInteger(amount)||amount<1)return 'Введите целую сумму в рублях.';
      if(amount>instrument.remaining_amount_rub)return 'Сумма превышает остаток сертификата.';
      let price=booking.total_price_rub;
      if(price===undefined){
        const {data,error}=await db.from('bookings').select('total_price_rub')
          .eq('organization_id',request.p_organization).eq('id',request.p_booking).maybeSingle();
        if(error||!data)return 'Не удалось проверить стоимость записи. Обновите раздел или оставьте сумму пустой.';
        price=data.total_price_rub;
      }
      if(!Number.isSafeInteger(price)||price<=0)return 'У записи нет положительной стоимости. Проверьте цену записи.';
      return amount>price?`Стоимость записи — ${rubles(price)}. Укажите сумму не больше этой стоимости или оставьте поле пустым.`:'';
    }
    async function applyBenefit(parameters,button,success,errorHolder) {
      if(!requireWrites()||writing||availability!=='ready'||!scopeMatches(payload,organization?.id))return false;
      let requestId;
      try{requestId=uuid();}catch{const message='Не удалось создать защитный номер операции. Обновите страницу и попробуйте снова.';if(errorHolder)showFormError(errorHolder,message);else notify(message);return false;}
      const guarded={...parameters,p_request_id:requestId};
      const userId=getCurrentUser()?.id,generation=getSessionGeneration(),organizationId=organization.id,current=++revision;
      const scope = scopeRevision, role = organization.current_role;
      const isContextCurrent = () => scope === scopeRevision && sessionIsCurrent(userId,generation) && organization?.id === organizationId && organization?.current_role === role;
      const owner={button,caption:button?.textContent};mutationOwner=owner;writing=true;setBusy(true);if(errorHolder){$(errorHolder).hidden=true;$(errorHolder).textContent='';}const old=button?.textContent;if(button){button.disabled=true;button.textContent='Сохраняем…';}
      let data=null,error=null,validation='';
      try {
        if(guarded.p_action==='reserve'&&guarded.p_amount_rub!==null){
          try{validation=await certificateError(guarded);}
          catch{validation='Не удалось проверить стоимость записи. Обновите раздел или оставьте сумму пустой.';}
          if(!validation&&isContextCurrent()&&current===revision){
            if($('#benefitApplyInstrument').value!==guarded.p_instrument||$('#benefitApplyBooking').value!==guarded.p_booking||
              Number($('#benefitApplyAmount').value)!==guarded.p_amount_rub)validation='Данные изменились. Проверьте сумму и запись.';
            else if(!requireWrites())validation='Изменения сейчас недоступны.';
          }
        }
        if(!validation&&mutationOwner===owner&&isContextCurrent()&&current===revision){
          ({data,error}=await db.rpc('apply_minuta_benefit_v149',guarded));
        }
      } catch(reason){error=reason instanceof Error?reason:{message:String(reason||'')};}
      if(mutationOwner!==owner)return false;
      mutationOwner=null;if(button)button.textContent=old;const stale=!isContextCurrent()||current!==revision;writing=false;
      if(stale){const next=pendingOrganization;pendingOrganization=undefined;if(next!==undefined)await setOrganization(next);return false;}
      if(validation){setBusy(false);applyWriteAvailability();showFormError(errorHolder,validation);return false;}
      if(error){const message=messageFor(error);if(!errorHolder)notify(message);await load();if(!isContextCurrent())return false;if(errorHolder){$(errorHolder).textContent=message;$(errorHolder).hidden=false;}return false;}
      if(!scopeMatches(data,organizationId)){notify('Ответ другой организации заблокирован.');await load();return false;}
      notify(success);await load();return isContextCurrent();
    }
    function selectedServices() {
      return [...$('#benefitProductServices').querySelectorAll('[data-benefit-service]:checked')].map(input=>({service_id:input.dataset.benefitService,units:Number($(`[data-benefit-units="${input.dataset.benefitService}"]`).value)}));
    }
    async function issueBenefit(event) {
      if(!requireWrites()||writing||availability!=='ready'||!scopeMatches(payload,organization?.id)
        || !['owner','admin'].includes(payload.current_role))return;
      if(issueStorageScope!==issueKey())restoreIssueIntent();
      if(issueStorageFailed){showFormError('#benefitIssueError','Не удалось прочитать сохранённую выдачу. Новая операция заблокирована.');return;}
      const userId=getCurrentUser()?.id,generation=getSessionGeneration(),organizationId=organization.id,current=++revision;
      const isCurrent=()=>sessionIsCurrent(userId,generation)&&current===revision&&organization?.id===organizationId;
      writing=true;setBusy(true);$('#benefitIssueError').hidden=true;
      try {
        let intent=issueIntent;
        if(intent){
          const checked=await checkIssueIntent(intent,isCurrent);if(!isCurrent())return;
          if(checked==='confirmed'){notify('Абонемент или сертификат уже выдан клиенту. Повторная выдача не создана.');return;}
          if(['22023','42501','P0002','55000','23505'].includes(intent.rejection_code)){
            issueRejected=true;showFormError('#benefitIssueError','Предыдущая выдача отклонена. Для исправления параметров нажмите «Новая выдача».');return;
          }
        }else{
          intent={actor_id:userId,organization_id:organizationId,product_id:$('#benefitIssueProduct').value,
            client_account_id:$('#benefitIssueClient').value,expires_on:$('#benefitIssueExpiry').value||null,request_id:uuid()};
          if(!intent.product_id||!intent.client_account_id){showFormError('#benefitIssueError','Выберите продукт и клиента.');return;}
          try{persistIssueIntent(intent);}catch{showFormError('#benefitIssueError','Не удалось сохранить защиту от повторной выдачи. Операция не отправлена.');return;}
        }
        renderIssueRecovery();
        const {data,error}=await db.rpc('issue_minuta_benefit',{p_organization:intent.organization_id,
          p_product:intent.product_id,p_client_account:intent.client_account_id,p_expires_on:intent.expires_on,p_request_id:intent.request_id});
        if(!isCurrent())return;
        if(error && ['22023','42501','P0002','55000','23505'].includes(error.code)) {
          persistIssueIntent({...intent,rejection_code:error.code});
          const checked=await checkIssueIntent(issueIntent,isCurrent);if(!isCurrent())return;
          if(checked==='confirmed'){notify('Абонемент или сертификат уже выдан клиенту. Повторная выдача не создана.');return;}
          issueRejected=true;showFormError('#benefitIssueError',`${messageFor(error)} Для исправления нажмите «Новая выдача».`);return;
        }
        if(error||!scopeMatches(data,organizationId)||!data?.id||!data?.public_code||!/^\d{4}-\d{2}-\d{2}$/.test(data?.expires_on||'')){
          showFormError('#benefitIssueError','Выдача пока не подтверждена. Сохранена прежняя операция; проверьте её статус перед повтором.');return;
        }
        issueConfirmed=true;notify('Абонемент или сертификат выдан клиенту');
      }catch{if(isCurrent())showFormError('#benefitIssueError','Не удалось сверить выдачу. Новая операция заблокирована; повторите проверку позже.');}
      finally{
        const stale=!isCurrent();writing=false;
        if(stale){const next=pendingOrganization;pendingOrganization=undefined;if(next!==undefined)await setOrganization(next);}
        else{setBusy(false);if(issueConfirmed)await load();else renderIssueRecovery();}
      }
    }
    async function submit(event) {
      if(!event.target.closest('#benefitsPanel'))return;
      if(event.target.id==='benefitClientConnectionForm'){event.preventDefault();await connectClient(event);return;}
      if(event.target.id==='benefitProductForm'){
        event.preventDefault();const kind=$('#benefitProductKind').value,services=selectedServices();const visits=kind==='package'?services.reduce((sum,item)=>sum+item.units,0):Number($('#benefitProductVisits').value||0);
        if(kind==='package'&&!services.length){showFormError('#benefitProductError','Для пакета выберите хотя бы одну услугу и укажите количество посещений.');return;}
        const ok=await mutate('upsert_minuta_benefit_product',{p_organization:organization.id,p_product:null,p_name:$('#benefitProductName').value.trim(),p_kind:kind,p_sale_price_rub:Math.round(Number($('#benefitProductPrice').value)),p_face_value_rub:kind==='certificate'?Math.round(Number($('#benefitProductValue').value)):0,p_visits_count:kind==='certificate'?0:visits,p_validity_days:Math.round(Number($('#benefitProductValidity').value)),p_services:services},event.submitter,'Шаблон сохранён','#benefitProductError');
        if(ok){event.target.reset();renderProductServices();$('#benefitProductCreator').open=false;}return;
      }
      if(event.target.id==='benefitIssueForm'){event.preventDefault();await issueBenefit(event);return;}
      if(event.target.id==='benefitApplyForm'){event.preventDefault();const ok=await applyBenefit({p_organization:organization.id,p_instrument:$('#benefitApplyInstrument').value,p_booking:$('#benefitApplyBooking').value,p_action:'reserve',p_amount_rub:$('#benefitApplyAmount').value?Number($('#benefitApplyAmount').value):null},event.submitter,'Баланс зарезервирован для записи. После завершения визита нажмите «Погасить».','#benefitApplyError');if(ok)$('#benefitApplyCreator').open=false;}
    }
    async function click(event) {
      if(event.target.closest('#benefitClientConnectionRefresh')){await refreshConnectionBookings();return;}
      if(event.target.closest('#benefitIssueNew')){newIssue();return;}
      if(event.target.closest('#reloadBenefits')){await load();return;}
      const status=event.target.closest('[data-benefit-status]');if(status){const action=status.dataset.benefitStatus==='frozen'?'freeze':'unfreeze';let intent;try{intent=lifecycleIntent(status.dataset.benefitInstrument,action);}catch{notify('Не удалось сохранить защиту от повтора. Операция не отправлена.');return;}const ok=await mutate('set_minuta_benefit_lifecycle_v150',{p_organization:organization.id,p_instrument:status.dataset.benefitInstrument,p_action:action,p_reason:'',p_request_id:intent.requestId},status,action==='freeze'?'Продукт заморожен. Срок поставлен на паузу.':'Продукт разморожен. Срок продлён на дни заморозки.');if(ok)window.localStorage.removeItem(intent.key);}
      const action=event.target.closest('[data-benefit-action]');if(action){const redemption=payload.redemptions.find(item=>item.id===action.dataset.benefitRedemption);if(redemption)await applyBenefit({p_organization:organization.id,p_instrument:redemption.instrument_id,p_booking:redemption.booking_id,p_action:action.dataset.benefitAction,p_amount_rub:null},action,action.dataset.benefitAction==='redeem'?'Посещение погашено':'Баланс восстановлен');}
    }
    async function change(event) {
      if(event.target.id==='benefitsEnabled'){const desired=event.target.checked;const ok=await mutate('set_minuta_benefits_enabled',{p_organization:organization.id,p_enabled:desired},event.target,desired?'Абонементы включены':'Абонементы выключены');if(!ok&&payload)event.target.checked=Boolean(payload.enabled);}
      if(event.target.id==='benefitProductKind')renderProductServices();
      if(event.target.matches('[data-benefit-service]')){
        const units=event.target.closest('.benefit-service-option')?.querySelector('[data-benefit-units]');
        if(units)units.disabled=!event.target.checked;
      }
      if(event.target.id==='benefitApplyInstrument')renderBookingOptions();
      if(event.target.closest('#benefitIssueForm')&&issueIntent)renderIssueRecovery();
    }
    function invalid(event){
      if(!event.target.closest('#benefitsPanel'))return;
      const holders={benefitClientConnectionForm:'#benefitClientConnectionError',benefitProductForm:'#benefitProductError',benefitIssueForm:'#benefitIssueError',benefitApplyForm:'#benefitApplyError'};
      const holder=holders[event.target.form?.id];if(!holder)return;
      const messages={benefitProductName:'Введите название шаблона.',benefitProductPrice:'Укажите цену продажи.',benefitProductValidity:'Укажите срок действия от 1 дня.',benefitProductVisits:'Укажите количество посещений.',benefitProductValue:'Укажите номинал сертификата.',benefitIssueProduct:'Сначала создайте шаблон.',benefitIssueClient:'Выберите клиента, у которого уже есть запись.',benefitIssueExpiry:'Выберите будущую дату или оставьте поле пустым.',benefitApplyInstrument:'Сначала выдайте абонемент или сертификат клиенту.',benefitApplyBooking:'Нет подходящих записей: нужна запись этого клиента на подходящую услугу в срок действия абонемента.',benefitApplyAmount:'Укажите положительную сумму сертификата или оставьте поле пустым для автоматического расчёта.'};
      if(event.target.matches('[data-benefit-units]')){
        showFormError(holder,'Укажите от 1 до 10 000 посещений для выбранной услуги.');
        return;
      }
      showFormError(holder,event.target.id==='benefitClientConnectionBooking'?'Выберите подтверждённую запись клиента.':messages[event.target.id]||'Заполните обязательное поле и проверьте введённое значение.');
    }
    function input(event){if(event.target.id==='benefitInstrumentSearch')filterInstruments();const holder=event.target.form?.querySelector('.form-error');if(holder&&!holder.hidden){holder.hidden=true;holder.textContent='';}}
    function bind(){document.addEventListener('submit',submit);document.addEventListener('click',click);document.addEventListener('change',change);document.addEventListener('invalid',invalid,true);document.addEventListener('input',input);}
    return {bind,load,reset,setOrganization,get availability(){return availability;},get payload(){return payload;}};
  }
  window.MinutaBenefits={createController};
})();
