(function () {
  'use strict';
  function createController({db,container,getScope,requireWrites,notify}) {
    const doc=container.ownerDocument,node=(tag,text,attrs={})=>{const el=doc.createElement(tag);if(text)el.textContent=text;for(const[k,v]of Object.entries(attrs))el.setAttribute(k,v);return el;};
    const panel=node('details','',{class:'minuta-four-tool organization-create referral-program'});panel.append(node('summary','Приглашения клиентов'));
    const info=node('p','За первый полностью оплаченный визит нового клиента пригласивший получит один шаг действующей программы лояльности.');
    const status=node('p','',{role:'status'}),reload=node('button','Обновить',{type:'button',class:'secondary-button'});
    const enabled=node('input','',{type:'checkbox'}),enableLabel=node('label','');enableLabel.className='settings-check';enableLabel.append(enabled,node('span','Программа приглашений включена'));
    const save=node('button','Сохранить настройку',{type:'button',class:'secondary-button'});
    const codeClient=node('select'),newClient=node('select'),codeValue=node('input','',{readonly:'',type:'text','aria-label':'Код приглашения'});
    const codeButton=node('button','Получить код',{type:'button',class:'secondary-button'});
    const bindCode=node('input','',{type:'text',maxlength:'12',required:'',autocomplete:'off',pattern:'[A-Fa-f0-9]{12}'});
    const bindForm=node('form'),bind=node('button','Применить код',{type:'submit',class:'primary'});
    const label=(title,control)=>{const el=node('label',title);control.setAttribute('aria-label',title);el.append(control);return el;};
    bindForm.append(label('Новый клиент',newClient),label('Код пригласившего',bindCode),bind);
    const codeSection=node('div','',{class:'referral-code-fields'});codeSection.append(label('Пригласивший клиент',codeClient),codeButton,codeValue);
    const list=node('div'),retry=node('button','Повторить последнее действие',{type:'button',class:'secondary-button'});retry.hidden=true;
    panel.append(info,status,reload,enableLabel,save,codeSection,bindForm,retry,list);container.append(panel);
    let active='',epoch=0,state=null,clients=[],pending=null,busy=false,disposed=false;
    const controls=[reload,enabled,save,codeClient,newClient,codeButton,bindCode,bind];
    const scopeKey=()=>{const c=getScope();return c?.organizationId&&c?.userId?JSON.stringify([c.organizationId,c.userId,c.generation,c.role]):'';};
    const current=(snapshot,version)=>!disposed&&scopeKey()===snapshot&&epoch===version;
    const lock=()=>{for(const el of controls)el.disabled=busy||Boolean(pending)||!state;enabled.disabled=enabled.disabled||getScope()?.role!=='owner';save.disabled=save.disabled||getScope()?.role!=='owner';retry.hidden=!pending||busy;};
    function clearInvitation() {
      if (!codeValue.value) return;
      codeValue.value = '';
      if (!busy && !pending && state) status.textContent = '';
    }
    codeClient.addEventListener('change',clearInvitation);
    const render=()=>{
      enabled.checked=state?.enabled===true;list.replaceChildren();
      for(const row of state?.referrals||[]){const el=node('p');const inviter=clients.find(c=>c.id===row.inviter_account_id),invited=clients.find(c=>c.id===row.invited_account_id);el.textContent=`${inviter?.client_name||'Клиент'} → ${invited?.client_name||'Новый клиент'} · ${row.credited?'Прогресс начислен':'Ожидает первого оплаченного визита'}`;list.append(el);}
      lock();
    };
    async function load(){
      if(pending||busy||!active)return;
      const snapshot=active,version=epoch;busy=true;lock();status.textContent='Проверяем программу…';
      try{const r=await db.rpc('get_minuta_referrals_v208',{p_organization:getScope().organizationId});if(!current(snapshot,version))return;if(r.error||r.data?.organization_id!==getScope().organizationId)throw Error('referral_read_failed');state=r.data;status.textContent='';render();}
      catch{if(current(snapshot,version)){state=null;status.textContent='Программа не загрузилась. Нажмите «Обновить», чтобы повторить.';}}
      finally{if(current(snapshot,version)){busy=false;lock();reload.disabled=Boolean(pending);}}
    }
    async function write(intent=pending){
      if(busy||!active||!state)return;
      if(pending&&intent!==pending)return;
      try{if(requireWrites()===false)return;}catch{return;}
      if(!intent||intent.scope!==active||active!==scopeKey())return;
      if (intent.name==='get_minuta_referral_code_v208') clearInvitation();
      const snapshot=active,version=epoch;let succeeded=false;pending=intent;busy=true;lock();status.textContent='Сохраняем…';
      try{
        const r=await db.rpc(intent.name,intent.params);if(!current(snapshot,version))return;
        if(r.error){
          const known=/^(42501|22023|55000|23505|40001)$/.test(String(r.error.code||''));
          if(known){pending=null;status.textContent=({referral_requires_new_client:'Код нужно применить до первого завершённого визита.',invalid_referral_code:'Код не найден или принадлежит этому же клиенту.',referral_already_bound:'Для клиента уже указан другой пригласивший.',referrals_disabled:'Сначала включите программу приглашений.'})[r.error.message]||'Действие отклонено сервером. Обновите программу и проверьте настройки.';}
          else status.textContent='Результат не подтверждён. Повторите это же действие.';
          return;
        }
        if(intent.name==='get_minuta_referral_code_v208'){
          if(r.data?.organization_id!==intent.params.p_organization||r.data?.client_account_id!==intent.params.p_client_account||!/^[A-F0-9]{12}$/.test(r.data?.code||''))throw Error('invalid_receipt');
          if (codeClient.value === intent.params.p_client_account) {
            codeValue.value=r.data.code;
            status.textContent='Код готов. Новый клиент может передать его при записи.';
          } else {
            codeValue.value='';
            status.textContent='Пригласивший изменился. Получите код для выбранного клиента.';
          }
        }else{
          if(intent.name==='bind_minuta_referral_v208'&&!r.data?.id)throw Error('invalid_receipt');
          if(intent.name==='set_minuta_referrals_v208'&&r.data?.organization_id!==intent.params.p_organization)throw Error('invalid_receipt');
          status.textContent='Сохранено.';
        }
        pending=null;succeeded=true;
      }catch{if(current(snapshot,version))status.textContent='Результат не подтверждён. Повторите это же действие.';}
      finally{if(current(snapshot,version)){busy=false;lock();if(succeeded&&intent.name!=='get_minuta_referral_code_v208')void load();}}
    }
    const intent=(name,params)=>Object.freeze({scope:active,name,params:Object.freeze(params)});
    reload.addEventListener('click',()=>void load());panel.addEventListener('toggle',()=>{if(panel.open&&!state)void load();});
    save.addEventListener('click',()=>void write(intent('set_minuta_referrals_v208',{p_organization:getScope().organizationId,p_enabled:enabled.checked,p_revision:state?.revision})));
    codeButton.addEventListener('click',()=>{if(codeClient.value)void write(intent('get_minuta_referral_code_v208',{p_organization:getScope().organizationId,p_client_account:codeClient.value}));});
    bindForm.addEventListener('submit',event=>{event.preventDefault();if(newClient.value&&/^[A-Fa-f0-9]{12}$/.test(bindCode.value.trim()))void write(intent('bind_minuta_referral_v208',{p_organization:getScope().organizationId,p_client_account:newClient.value,p_code:bindCode.value.trim().toUpperCase()}));});
    retry.addEventListener('click',()=>void write());
    function reset(){epoch++;active='';state=null;pending=null;busy=false;codeValue.value='';status.textContent='';bindCode.value='';list.replaceChildren();panel.hidden=true;lock();}
    reset();
    return Object.freeze({setContext(nextClients){const key=scopeKey();if(active!==key){reset();active=key;panel.hidden=!key;}clients=Array.isArray(nextClients)?nextClients:[];for(const select of[codeClient,newClient]){const value=select.value;select.replaceChildren();for(const client of clients){const option=node('option',client.client_name||'Клиент');option.value=client.id;select.append(option);}if(clients.some(c=>c.id===value))select.value=value;else if(select===codeClient)clearInvitation();}if(panel.open&&!state)void load();},reset,destroy(){disposed=true;reset();panel.remove();}});
  }
  window.MinutaReferrals=Object.freeze({createController});
})();
