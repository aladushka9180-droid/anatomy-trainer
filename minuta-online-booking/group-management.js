(function(){
 'use strict';
 const uuid=()=>crypto.randomUUID();
 const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(Number(n||0)/100);
 const amount=value=>{const s=String(value||'').trim();if(!/^\d{1,8}([.,]\d{1,2})?$/.test(s))throw Error('Введите сумму в рублях, не более двух знаков после запятой.');const [a,b='']=s.replace(',','.').split('.');const n=Number(a)*100+Number(b.padEnd(2,'0'));if(n>1000000000)throw Error('Сумма превышает допустимую.');return n;};
 const toInput=n=>(Number(n||0)/100).toFixed(2).replace('.',',');
 const rejection=new Set(['group_terms_changed','group_charge_already_posted','group_charge_below_retained_receipts','group_service_not_manually_completed','group_completion_evidence_changed','group_service_cancelled','group_receipt_exceeds_posted_debt','group_refund_exceeds_receipt','void_cancelled_group_charge_before_refund','void_group_charge_before_terms_change','group_account_unavailable','invalid_group_finance_command','invalid_group_charge_void','invalid_group_receipt_refund','finance_disabled','cancel_event_and_participants_before_hiding','group_visibility_event_denied','group_finance_scope_denied','group_finance_manager_required','group_visibility_manager_required','group_finance_reference_denied']);
 function create({db,escapeHtml:esc,notify,requireWrites,getScope,reload}){
  let includeHidden=false,active='',pending=false,bound=new WeakSet();
  const key=()=>{const s=getScope();return s.userId&&s.organizationId?JSON.stringify([s.userId,s.organizationId]):'';};
  const current=s=>{const n=getScope();return n.userId===s.userId&&n.organizationId===s.organizationId&&n.generation===s.generation&&n.role===s.role;};
  const storageKey=()=> 'minuta-group-command-v1:'+key();
  const stored=()=>{try{const p=JSON.parse(sessionStorage.getItem(storageKey())||'null');return p?.actor===getScope().userId&&p?.organization===getScope().organizationId&&p.params?.p_organization===p.organization&&['record_group_finance_candidate','set_group_event_hidden_candidate'].includes(p.name)?p:null;}catch{return null;}};
  function reset(){includeHidden=false;active='';pending=false;}
  async function workspace(params){
   if(active!==key()){includeHidden=false;active=key();}
   let r;try{r=await db.rpc('get_group_workspace_candidate',{...params,p_include_hidden:includeHidden});}catch(error){return{error};}
   if(r?.error && ['PGRST202','42883'].includes(r.error.code))return db.rpc('get_minuta_group_booking_admin',params);
   if(!r?.error && (r.data?.organization_id!==getScope().organizationId||r.data?.group_tools?.available!==true))return{error:Error('group_workspace_unconfirmed')};
   return r;
  }
  const enabled=data=>data?.group_tools?.available===true;
  const manager=data=>enabled(data)&&data.group_tools.can_manage===true&&['owner','admin'].includes(getScope().role);
  const writeButton=text=>`<button type="submit" class="secondary-button" data-group-booking-write>${text}</button>`;
  function header(data){
   if(!enabled(data))return '<p class="group-management-note">Скрытие событий и учёт оплаты появятся после установки группового дополнения.</p>';
   const list=(data.events||[]).flatMap(e=>e.participants||[]),sum=field=>list.reduce((n,p)=>n+Number(p.finance?.[field]||0),0);
   return `<section class="group-management">${manager(data)?`<p>По загруженной части: начислено ${esc(money(sum('posted_minor')))} · получено за вычетом возвратов ${esc(money(sum('net_received_minor')))} · долг ${esc(money(sum('debt_minor')))} · к возврату ${esc(money(sum('credit_minor')))}.</p>`:''}
    ${manager(data)?`<label class="group-hidden-toggle"><input type="checkbox" data-group-show-hidden${includeHidden?' checked':''}> Показывать скрытые ошибочные события</label>`:''}
    <p>Напоминания: ${data.group_tools.delivery_enabled?'серверный путь подключён':'доставка выключена'}. Этот экран не подключает сервисы отправки.</p>
    ${stored()?'<p role="alert">Есть операция с неподтверждённым ответом. Повтор отправит тот же запрос без нового начисления.</p><button type="button" class="secondary-button" data-group-command-retry data-group-booking-write>Проверить операцию</button>':''}
    <p role="status" data-group-command-status></p></section>`;
  }
  function event(item,data){
   if(!manager(data))return '';
   const canHide=item.status==='cancelled'&&(item.participants||[]).every(p=>p.status==='cancelled');
   if(!item.hidden&&!canHide)return '<p class="group-management-note">Ошибочное событие можно скрыть после отмены события и всех его участников. История сохранится.</p>';
   return `<details class="group-management"><summary>${item.hidden?'Вернуть в список':'Скрыть ошибочное событие'}</summary><form data-group-command="visibility" data-event="${esc(item.id)}" data-hidden="${!item.hidden}"><label>Причина<input name="reason" minlength="2" maxlength="200" required></label><p>Это ${item.hidden?'восстановление видимости':'скрытие из основного списка'}, без удаления события и истории. Статус отмены не меняется.</p>${writeButton(item.hidden?'Вернуть в список':'Скрыть с сохранением истории')}</form></details>`;
  }
  function participant(p,event,data){
   if(!manager(data)||!p.finance)return '';
   const f=p.finance,cancelled=event.status==='cancelled'||p.status==='cancelled',receiptRows=f.receipts||[];
   const base=`data-participant="${esc(p.id)}" data-version="${Number(f.terms_revision||0)}"`;
   const form=(command,fields,label,extra='')=>`<form data-group-command="${command}" ${base} ${extra}>${fields}${writeButton(label)}</form>`;
   const input=(value='')=>`<label>Сумма, ₽<input name="amount" inputmode="decimal" value="${esc(value)}" required></label>`;
   const accounts=(data.accounts||[]).map(a=>`<option value="${esc(a.id)}">${esc(a.name)} · ${a.account_type==='cash'?'касса':'банк'}</option>`).join('');
   const account=`<label>Счёт<select name="account" required><option value="">Выберите счёт</option>${accounts}</select></label>`;
   const availableReceipts=receiptRows.filter(r=>Number(r.refunded_minor)<Number(r.amount_minor));
   return `<details class="group-management"><summary>Оплата и напоминания</summary><p>Условия: ${f.terms_minor==null?'не заданы':esc(money(f.terms_minor))}. Начислено ${esc(money(f.posted_minor))}, получено ${esc(money(f.net_received_minor))}, долг ${esc(money(f.debt_minor))}, к возврату ${esc(money(f.credit_minor))}.</p>
    <p>Условия сами не создают оплату. Посещаемость не начисляет деньги автоматически; начислить можно только вручную после окончания посещённого занятия.</p>
    ${!cancelled&&!f.charge_id?form('terms',input(f.terms_minor==null?'':toInput(f.terms_minor)),'Сохранить условия'):''}
    ${!cancelled&&!f.charge_id&&Number(f.terms_minor)>0&&p.status==='attended'?form('complete_and_accrue','<p>Подтверждаю оказанную услугу и её начисление.</p>','Подтвердить услугу и начислить',`data-amount="${Number(f.terms_minor)}"`):''}
    ${!cancelled&&f.charge_id&&Number(f.debt_minor)>0?form('receipt',input(toInput(f.debt_minor))+account,'Зафиксировать поступление'):''}
    ${f.charge_id?form('void','<p>Сторнировать начисление целиком. Поступления и возвраты сохраняются; остаток станет суммой к возврату.</p>','Сторнировать начисление',`data-amount="${Number(f.posted_minor)}" data-reference="${esc(f.charge_id)}"`):''}
    ${availableReceipts.length&&(!cancelled||!f.charge_id)?form('refund',`<label>Исходное поступление<select name="receipt" required>${availableReceipts.map(r=>`<option value="${esc(r.id)}" data-account="${esc(r.account_id)}">К возврату ${esc(money(Number(r.amount_minor)-Number(r.refunded_minor)))}</option>`).join('')}</select></label>`+input(),'Зафиксировать возврат'):''}
    ${cancelled&&f.charge_id?'<p>Перед возвратом отменённой услуги явно сторнируйте начисление.</p>':''}
    <p>Фиксация поступления и возврата — учёт менеджером, без списания через платёжный сервис.</p>
    <h4>История напоминаний</h4>${p.reminders?.length?`<ul>${p.reminders.map(r=>`<li>${esc(r.channel)} · ${esc(({pending:'Ожидает',sending:'Отправляется',sent:'Отправлено',failed:'Ошибка',cancelled:'Отменено'})[r.status]||r.status)}</li>`).join('')}</ul>`:'<p>Запланированных напоминаний нет.</p>'}</details>`;
  }
  function command(form){
   const v=new FormData(form),s=getScope(),type=form.dataset.groupCommand;
   if(type==='visibility')return{name:'set_group_event_hidden_candidate',params:{p_organization:s.organizationId,p_event:form.dataset.event,p_hidden:form.dataset.hidden==='true',p_reason:String(v.get('reason')||'').trim(),p_request:uuid()}};
   const p={p_organization:s.organizationId,p_participant:form.dataset.participant,p_command:type,p_amount:form.dataset.amount?Number(form.dataset.amount):amount(v.get('amount')),p_account:v.get('account')||null,p_reference:form.dataset.reference||null,p_version:Number(form.dataset.version),p_request:uuid()};
   if(type==='refund'){const option=form.querySelector('[name=receipt] option:checked');p.p_reference=v.get('receipt');p.p_account=option?.dataset.account||null;}
   return{name:'record_group_finance_candidate',params:p};
  }
  async function execute(request,panel){
   if(pending||!requireWrites()||!['owner','admin'].includes(getScope().role))return;
   const scope={...getScope()},token={};pending=token;
   const status=()=>panel.querySelector('[data-group-command-status]');
   try{
    let payload=stored();
    if(payload&&request){notify('Сначала проверьте предыдущую неподтверждённую операцию.');return;}
    if(!payload){if(!request)return;payload={...request,actor:scope.userId,organization:scope.organizationId};const text=JSON.stringify(payload);sessionStorage.setItem(storageKey(),text);if(sessionStorage.getItem(storageKey())!==text)throw Error('Не удалось сохранить запрос на устройстве.');}
    if(status())status().textContent='Проверяем операцию…';
    let response;try{response=await db.rpc(payload.name,payload.params);}catch(error){response={error};}
    if(!current(scope))return;
    const r=response?.data,visibility=payload.name==='set_group_event_hidden_candidate';
    const confirmed=!response?.error&&r?.organization_id===scope.organizationId&&r.request_id===payload.params.p_request
      &&(visibility?r.event_id===payload.params.p_event&&r.hidden===payload.params.p_hidden:r.participant_id===payload.params.p_participant&&r.command===payload.params.p_command&&Number(r.amount_minor)===payload.params.p_amount&&typeof r.source_id==='string'&&(r.command==='terms'?r.transaction_id===null:typeof r.transaction_id==='string'));
    if(confirmed){sessionStorage.removeItem(storageKey());notify('Операция подтверждена сервером.');await reload();return;}
    if(response?.error && (response.error.code==='55P03'&&response.error.message==='group_participant_busy'
      || ['22023','23505','42501','55000','40001'].includes(response.error.code)&&rejection.has(response.error.message))){
     sessionStorage.removeItem(storageKey());notify('Операция отклонена. Обновите условия и проверьте доступ, статус услуги и сумму.');await reload();return;
    }
    if(status())status().textContent='Результат не подтверждён. Проверьте операцию тем же запросом; не создавайте её повторно.';
    if(!panel.querySelector('[data-group-command-retry]'))status()?.insertAdjacentHTML('afterend','<button type="button" class="secondary-button" data-group-command-retry data-group-booking-write>Проверить операцию</button>');
   }catch(error){if(current(scope))notify(error.message||'Не удалось проверить операцию.');}
   finally{if(pending===token)pending=false;}
  }
  function bind(panel){
   if(bound.has(panel))return;bound.add(panel);
   panel.addEventListener('change',e=>{if(e.target.matches('[data-group-show-hidden]')){includeHidden=e.target.checked;void reload();}});
   panel.addEventListener('click',e=>{if(e.target.closest('[data-group-command-retry]'))void execute(null,panel);});
   panel.addEventListener('submit',e=>{const form=e.target;if(!form.matches('[data-group-command]'))return;e.preventDefault();try{void execute(command(form),panel);}catch(error){notify(error.message);}});
  }
  return{workspace,header,event,participant,bind,reset};
 }
 window.MinutaGroupManagement=Object.freeze({create,amount});
})();
