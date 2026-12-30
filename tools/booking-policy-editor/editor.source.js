(function () {
  'use strict';

  const depositLabels={none:'Без предоплаты',fixed:'Фиксированная',percent:'Процент'};
  const refundLabels={always_full:'Возврат всегда',full_before_cutoff:'Возврат до срока отмены',nonrefundable:'Без автоматического возврата'};

  function createController(options) {
    const {db,escapeHtml,notify,requireWrites,getCurrentUser,getSessionGeneration,sessionIsCurrent,applyWriteAvailability}=options;
    const select=typeof options.$==='function'?options.$:selector=>document.querySelector(selector);
    function $(selector){return select(selector);}
    const field=name=>$('#organization'+name);
    let organization=null,payload=null,availability=null,revision=0,writing=false,actor,generationAtOpen,baseline;
    function editor(){
      const form=field('BookingPolicyForm');
      return JSON.stringify(Array.from(form?.elements||[],control=>control.type==='checkbox'?control.checked:control.value));
    }
    function clearEditor(){
      field('BookingPolicyRules').innerHTML='';
      field('BookingPolicyLocation').innerHTML='';
      field('BookingPolicyService').innerHTML='';
      field('BookingPolicyEditor').open=false;
      field('BookingPolicyError').hidden=true;
      field('BookingPolicyError').textContent='';
      loadRule(null);
    }
    async function request(name,args){
      try{return await db.rpc(name,args)||{error:{message:'empty_reply'}};}
      catch(error){return {error:error||{message:'offline'}};}
    }
    function unsupported(error){return /PGRST202|42883|function .*get_minuta_booking_policy_workspace.* does not exist/i.test(`${error?.code||''} ${error?.message||''} ${error?.details||''}`);}
    function scopeMatches(data,id){return Boolean(data&&String(data.organization_id||'')===String(id));}
    function setLegacyVisible(value){const form=$('[data-legacy-booking-policy]');if(form)form.hidden=!value;const button=$('#bookingPolicyForm button[type="submit"]');if(button)button.textContent=value?'Сохранить действующие правила':'Сохранить автоматизацию';}
    function reset(){revision+=1;if(writing?.button)writing.button.textContent=writing.old;clearEditor();organization=null;payload=null;availability=null;writing=false;actor=generationAtOpen=undefined;field('BookingPolicyPanel').hidden=true;setLegacyVisible(true);}
    function setBusy(value){field('BookingPolicyPanel')?.querySelectorAll('[data-organization-policy-write]').forEach(control=>{control.disabled=value||(control.id==='organizationBookingPoliciesEnabled'&&payload?.current_role!=='owner');});}
    async function setOrganization(next){
      const normalized=next?.id?{...next}:null;
      if(!normalized||!['owner','admin'].includes(normalized.current_role)){reset();return {ok:false,optional:true};}
      const user=getCurrentUser()?.id,generation=getSessionGeneration();
      if(actor!==user||generationAtOpen!==generation||organization?.id!==normalized.id||organization?.current_role!==normalized.current_role){
        reset(); actor=user; generationAtOpen=generation;
      }else if(writing)return {ok:false,optional:true,pending:true};
      organization=normalized;
      return load();
    }
    async function load(){
      if(writing)return {ok:false,optional:true,pending:true};
      const userId=getCurrentUser()?.id,generation=getSessionGeneration(),organizationId=organization?.id,current=++revision;
      if(!userId||!organizationId||userId!==actor||generation!==generationAtOpen){reset();return {ok:false,optional:true};}
      availability='loading';payload=null;field('BookingPolicyPanel').hidden=false;field('BookingPolicyLoading').hidden=false;field('BookingPolicyUnavailable').hidden=true;field('BookingPolicyWorkspace').hidden=true;
      const {data,error}=await request('get_minuta_booking_policy_workspace',{p_organization:organizationId});
      if(!sessionIsCurrent(userId,generation)||current!==revision||organization?.id!==organizationId)return {ok:false,optional:true,stale:true};
      field('BookingPolicyLoading').hidden=true;
      if(error){availability=unsupported(error)?'unsupported':'error';if(availability==='unsupported'){field('BookingPolicyPanel').hidden=true;setLegacyVisible(true);return {ok:false,optional:true,unsupported:true};}field('BookingPolicyUnavailable').hidden=false;field('BookingPolicyUnavailableText').textContent='Записи клиентов продолжают работать по уже сохранённым условиям.';setLegacyVisible(true);return {ok:false,optional:true};}
      if(!scopeMatches(data,organizationId)){availability='error';field('BookingPolicyUnavailable').hidden=false;field('BookingPolicyUnavailableText').textContent='Сервер вернул правила другой организации. Изменения заблокированы.';setLegacyVisible(true);return {ok:false,optional:true};}
      if(data.current_role!==organization.current_role||typeof data.enabled!=='boolean'
          ||!['locations','services','rules'].every(key=>Array.isArray(data[key])&&data[key].every(item=>item?.id))
          ||(data.enabled&&!data.rules.some(r=>!r.location_id&&!r.service_id))){
        availability='error';
        field('BookingPolicyUnavailable').hidden=false;
        field('BookingPolicyUnavailableText').textContent='Получены неполные правила. Обновите их перед изменением.';
        return {ok:false,optional:true};
      }

      const locations=new Set(data.locations.map(item=>item.id));
      const services=new Set(data.services.map(item=>item.id));
      const validRule=rule=>rule && ['cancel_cutoff_hours','reschedule_cutoff_hours','max_reschedules','deposit_value','payment_timeout_minutes'].every(key=>Number.isInteger(rule[key]))
        && Object.hasOwn(depositLabels,rule.deposit_mode) && Object.hasOwn(refundLabels,rule.refund_policy)
        && typeof rule.auto_cancel_unpaid==='boolean' && typeof rule.payment_url_template==='string'
        && (rule.location_id===null||locations.has(rule.location_id))
        && (rule.service_id===null||services.has(rule.service_id));
      if(!data.rules.every(validRule)){
        availability='error';
        field('BookingPolicyUnavailable').hidden=false;
        field('BookingPolicyUnavailableText').textContent='Получены неполные условия. Обновите правила перед изменением.';
        return {ok:false,optional:true};
      }
      payload=data;
      availability='ready';setLegacyVisible(!Boolean(payload.enabled));render();return {ok:true,optional:true};
    }
    function locationName(id){return payload.locations.find(item=>item.id===id)?.name||'Недоступный филиал';}
    function serviceName(id){return payload.services.find(item=>item.id===id)?.name||'Недоступная услуга';}
    function scopeName(rule){if(!rule.location_id&&!rule.service_id)return 'Вся организация';return [rule.location_id?locationName(rule.location_id):'',rule.service_id?serviceName(rule.service_id):''].filter(Boolean).join(' · ');}
    function ruleCard(rule){
      const deposit=rule.deposit_mode==='fixed'?`${Number(rule.deposit_value||0).toLocaleString('ru-RU')} ₽`:rule.deposit_mode==='percent'?`${rule.deposit_value}%`:'не требуется';
      const removable=Boolean(rule.location_id||rule.service_id);
      return `<article class="organization-policy-rule"><div><strong>${escapeHtml(scopeName(rule))}</strong><small>Отмена ${rule.cancel_cutoff_hours} ч · перенос ${rule.reschedule_cutoff_hours} ч · до ${rule.max_reschedules} раз</small><small>Предоплата: ${escapeHtml(deposit)} · ${escapeHtml(refundLabels[rule.refund_policy]||rule.refund_policy)}</small></div><span><button class="secondary-button" type="button" data-policy-edit="${escapeHtml(rule.id)}">Изменить</button>${removable?`<button class="danger-button" type="button" data-policy-delete="${escapeHtml(rule.id)}" data-organization-policy-write>Удалить</button>`:''}</span></article>`;
    }
    function render(){
      if(availability!=='ready'||!payload)return;
      const ruleId=field('BookingPolicyRuleId').value;
      const location=field('BookingPolicyLocation').value,service=field('BookingPolicyService').value;
      const dirty=baseline!==undefined&&baseline!==editor();
      const selected=payload.rules.find(rule=>rule.id===ruleId);
      const atScope=payload.rules.find(rule=>(rule.location_id||'')===location&&(rule.service_id||'')===service);
      field('BookingPolicyWorkspace').hidden=false;field('BookingPolicyUnavailable').hidden=true;
      field('BookingPoliciesEnabled').checked=Boolean(payload.enabled);field('BookingPoliciesEnabled').dataset.ownerAuthorized=String(payload.current_role==='owner');field('BookingPoliciesEnabled').disabled=payload.current_role!=='owner';
      field('BookingPolicyRules').innerHTML=payload.rules.length?payload.rules.map(ruleCard).join(''):'<div class="provider-empty compact-empty"><strong>Нет правил</strong><small>Создайте правило для всей организации.</small></div>';
      field('BookingPolicyLocation').innerHTML='<option value="">Все филиалы</option>'+payload.locations.map(item=>`<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
      field('BookingPolicyService').innerHTML='<option value="">Все услуги</option>'+payload.services.map(item=>`<option value="${escapeHtml(item.id)}"${item.available===false?' disabled':''}>${escapeHtml(item.name)}${item.performer_name?` — ${escapeHtml(item.performer_name)}`:''}${item.available===false?' (недоступна)':''}</option>`).join('');
      if(dirty && (selected ? selected===atScope : !ruleId&&!atScope)
          && (!location||payload.locations.some(x=>x.id===location)) && (!service||payload.services.some(x=>x.id===service))){
        field('BookingPolicyLocation').value=location;
        field('BookingPolicyService').value=service;
      }else{
        loadRule(selected||(!ruleId&&atScope)||payload.rules.find(rule=>!rule.location_id&&!rule.service_id)||null);
      }
      setBusy(false);applyWriteAvailability();
    }
    function loadRule(rule){
      field('BookingPolicyRuleId').value=rule?.id||'';field('BookingPolicyLocation').value=rule?.location_id||'';field('BookingPolicyService').value=rule?.service_id||'';
      field('CancelCutoffHours').value=String(rule?.cancel_cutoff_hours??12);field('RescheduleCutoffHours').value=String(rule?.reschedule_cutoff_hours??12);field('MaxReschedules').value=String(rule?.max_reschedules??2);
      field('DepositMode').value=rule?.deposit_mode||'none';field('DepositValue').value=String(rule?.deposit_value||0);field('PaymentTimeoutMinutes').value=String(rule?.payment_timeout_minutes??30);field('AutoCancelUnpaid').checked=Boolean(rule?.auto_cancel_unpaid);field('RefundPolicy').value=rule?.refund_policy||'full_before_cutoff';field('PaymentUrlTemplate').value=rule?.payment_url_template||'';updateDepositFields();baseline=editor();
    }
    function updateScope(){const location=field('BookingPolicyLocation').value||null,service=field('BookingPolicyService').value||null;const existing=payload?.rules.find(rule=>(rule.location_id||null)===location&&(rule.service_id||null)===service);if(existing)loadRule(existing);else{field('BookingPolicyRuleId').value='';}}
    function updateDepositFields(){const mode=field('DepositMode').value,enabled=mode!=='none';field('DepositSettings').hidden=!enabled;field('DepositValue').disabled=!enabled;field('DepositValueLabel').textContent=mode==='percent'?'Процент от стоимости, %':'Сумма предоплаты, ₽';field('DepositValue').max=mode==='percent'?'100':'1000000';if(!enabled)field('DepositValue').value='0';}
    function errorMessage(error){const text=`${error?.message||''} ${error?.details||''}`;if(text.includes('scope_mismatch'))return 'Филиал или услуга относятся к другой организации.';if(text.includes('invalid_booking_policy_rule'))return 'Проверьте значения правила и безопасную платёжную ссылку.';if(text.includes('owner_required'))return 'Включить модуль может только владелец.';return 'Результат изменения не подтверждён. Сверьте список правил перед повтором.';}
    async function mutate(name,args,button,success){
      if(!requireWrites()||writing||availability!=='ready'||!scopeMatches(payload,organization?.id))return false;
      if(actor!==getCurrentUser()?.id||generationAtOpen!==getSessionGeneration()){reset();return false;}
      const userId=getCurrentUser()?.id,generation=getSessionGeneration(),organizationId=organization.id,current=++revision;const old=button?.textContent;const submitted=editor();writing={button,old};setBusy(true);if(button){button.disabled=true;button.textContent='Сохраняем…';}
      const {data,error}=await request(name,args);
      if(current!==revision)return false;
      if(button)button.textContent=old;
      writing=false;
      if(!sessionIsCurrent(userId,generation)||organization?.id!==organizationId){reset();return false;}
      const holder=field('BookingPolicyError');
      const confirmed=!error&&scopeMatches(data,organizationId)
        && (name==='set_minuta_booking_policies_enabled'?data.enabled===args.p_enabled:Boolean(data.id)&&(!args.p_rule||data.id===args.p_rule));
      holder.hidden=true;
      if(confirmed&&name==='upsert_minuta_booking_policy_rule'&&submitted===editor()){
        field('BookingPolicyRuleId').value=data.id;
        baseline=editor();
      }
      const result=await load();
      if(current+1!==revision||!sessionIsCurrent(userId,generation))return false;
      if(!confirmed){
        const message=errorMessage(error);
        holder.textContent=message;holder.hidden=false;
        notify(message);
        return false;
      }
      notify(result.ok?success:'Изменение принято. Обновите список правил.');
      return true;
    }
    async function saveRule(event){event.preventDefault();if(!organization||availability!=='ready')return;const mode=field('DepositMode').value;const value=mode==='none'?0:Math.round(Number(field('DepositValue').value)||0);await mutate('upsert_minuta_booking_policy_rule',{p_organization:organization.id,p_rule:field('BookingPolicyRuleId').value||null,p_location:field('BookingPolicyLocation').value||null,p_service:field('BookingPolicyService').value||null,p_cancel_cutoff_hours:Math.round(Number(field('CancelCutoffHours').value)),p_reschedule_cutoff_hours:Math.round(Number(field('RescheduleCutoffHours').value)),p_max_reschedules:Math.round(Number(field('MaxReschedules').value)),p_deposit_mode:mode,p_deposit_value:value,p_payment_timeout_minutes:Math.round(Number(field('PaymentTimeoutMinutes').value)||30),p_auto_cancel_unpaid:field('AutoCancelUnpaid').checked,p_refund_policy:field('RefundPolicy').value,p_payment_url_template:field('PaymentUrlTemplate').value.trim()},event.submitter,payload?.enabled?'Правило сохранено':'Правило сохранено. Оно начнёт действовать после включения модуля');}
    async function handleClick(event){const edit=event.target.closest?.('[data-policy-edit]');if(edit){const rule=payload?.rules.find(item=>item.id===edit.dataset.policyEdit);if(rule){loadRule(rule);field('BookingPolicyEditor').open=true;}return;}const remove=event.target.closest?.('[data-policy-delete]');if(remove&&confirm('Удалить это правило? Будет применяться менее точное правило.'))await mutate('delete_minuta_booking_policy_rule',{p_organization:organization.id,p_rule:remove.dataset.policyDelete},remove,'Правило удалено');}
    function bind(){
      field('BookingPolicyForm')?.addEventListener('submit',saveRule);field('BookingPoliciesEnabled')?.addEventListener('change',event=>mutate('set_minuta_booking_policies_enabled',{p_organization:organization.id,p_enabled:event.target.checked},event.target,event.target.checked?'Правила филиалов включены':'Правила филиалов выключены'));
      field('BookingPolicyLocation')?.addEventListener('change',updateScope);field('BookingPolicyService')?.addEventListener('change',updateScope);field('DepositMode')?.addEventListener('change',updateDepositFields);field('BookingPolicyRules')?.addEventListener('click',handleClick);$('#retryOrganizationBookingPolicy')?.addEventListener('click',load);
    }
    return {bind,setOrganization,load,reset,get payload(){return payload;},get availability(){return availability;}};
  }
  window.MinutaBookingPolicies={createController};
})();
