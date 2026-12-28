(function () {
  'use strict';
  const make=(doc,tag,text,attrs={})=>{const el=doc.createElement(tag);if(text)el.textContent=text;for(const[k,v]of Object.entries(attrs))el.setAttribute(k,v);return el;};
  const missing=e=>['PGRST202','42883'].includes(String(e?.code||''))||/function .* does not exist|schema cache|could not find/i.test(String(e?.message||''));
  const people=n=>{const a=Math.abs(Number(n))%100,b=a%10;return a>10&&a<20||b!==1?'специалистов':'специалиста';};
  const places=n=>{const a=Math.abs(Number(n))%100,b=a%10;return a>10&&a<20||b!==1?'филиалов':'филиала';};
  let schemaUnavailable=false;
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  function validState(data){
    const {plans,mode,revision,staff_used,locations_used,allowed}=data;
    if(!count(revision)||!count(staff_used)||!count(locations_used)||typeof allowed!=='boolean')return false;
    if(!Array.isArray(plans)||!plans.length||!plans.every(p=>p&&typeof p.plan==='string'&&p.plan.trim()
      &&typeof p.title==='string'&&p.title.trim()&&count(p.staff_limit)&&p.staff_limit>0
      &&(p.location_limit===null||(count(p.location_limit)&&p.location_limit>0))))return false;
    if(mode==='free')return revision===0&&data.plan===null&&allowed;
    const plan=plans.find(p=>p.plan===data.plan);
    return (mode==='licensed'||mode==='expired')&&revision>0&&plan&&plan.title===data.plan_title
      &&plan.staff_limit===data.staff_limit&&plan.location_limit===data.location_limit
      &&date(data.started_on)&&date(data.until_at)&&data.started_on<data.until_at;
  }

  function createController({db,$,requireWrites,canWritePlan,requestConfirmation,getCurrentUser,getSessionGeneration}){
    let bound=false,disposed=false,doc=null,panel=null,summary=null,note=null,statusEl=null,stateEl=null,usageEl=null,form=null,select=null,submitBtn=null,renewBtn=null,retryBtn=null,reloadBtn=null;
    let active='',epoch=0,organization=null,model=null,pending=null,busy=false,minRevision=0;
    const key=()=>{const o=organization,u=getCurrentUser?.();return o?.id&&u?.id?JSON.stringify([o.id,u.id,getSessionGeneration?.(),o.current_role]):'';};
    const current=(snapshot,version)=>!disposed&&active===snapshot&&epoch===version&&key()===snapshot;
    const canWrite=()=>{try{return requireWrites()!==false;}catch{return false;}};
    const planLabel=p=>`${p.title} — до ${p.staff_limit} ${people(p.staff_limit)}, ${p.location_limit==null?'филиалы без ограничения':`до ${p.location_limit} ${places(p.location_limit)}`}`;
    const limits=m=>`Лимиты тарифа: до ${m.staff_limit} ${people(m.staff_limit)}${m.location_limit==null?' · филиалы без ограничения':` · до ${m.location_limit} ${places(m.location_limit)}`}.`;
    const planTitle=id=>(model?.plans||[]).find(p=>p.plan===id)?.title||id;

    function lock(){
      if(!bound)return;
      const m=model,frozen=busy||Boolean(pending);
      const allowed=Boolean(m)&&!frozen&&Boolean(getCurrentUser?.()?.id)&&(canWritePlan?canWritePlan():canWrite());
      select.disabled=frozen||!allowed;
      submitBtn.disabled=frozen||!allowed||Boolean(m&&m.mode==='licensed'&&select.value===m.plan);
      submitBtn.textContent=m&&m.mode!=='free'?'Сменить тариф':'Начать тестовый период';
      renewBtn.disabled=frozen||!allowed;
      renewBtn.hidden=!m||m.mode==='free';
      form.hidden=!m||m.mode==='expired';
      reloadBtn.disabled=frozen;
      retryBtn.hidden=!pending||busy;
    }

    function render(){
      const m=model;if(!m)return;
      const plans=Array.isArray(m.plans)?m.plans:[];
      const prev=select.value;
      select.replaceChildren();
      for(const p of plans){const opt=make(doc,'option',planLabel(p));opt.value=p.plan;select.append(opt);}
      const wanted=prev&&plans.some(p=>p.plan===prev)?prev:(m.mode==='licensed'?m.plan:(plans[0]?.plan||''));
      if(wanted)select.value=wanted;
      stateEl.replaceChildren();
      const line=text=>stateEl.append(make(doc,'p',text));
      usageEl.textContent=`Сейчас: принимающих специалистов — ${m.staff_used}, активных филиалов — ${m.locations_used}.`;
      if(m.mode==='free'){
        line('Сейчас: без тарифа. Доступ полный, лимитов по составу нет.');
        line('Подключение тарифа — тестовое: оплата не взимается, ограничения действуют только в тестовом контуре.');
      }else if(m.mode==='licensed'){
        line(`Тариф «${m.plan_title}»: с ${m.started_on} до ${m.until_at} (день окончания не входит).`);
        line(limits(m));
        if(m.allowed===false)line('Состав организации превышает лимиты тарифа: добавлять специалистов и филиалы нельзя, пока состав не уменьшится или тариф не станет больше.');
      }else{
        line(`Срок тарифа «${m.plan_title}» истёк ${m.until_at}. Продлите тариф, чтобы снова добавлять специалистов и филиалы.`);
        line(limits(m));
      }
      lock();
    }

    function clearState(){
      model=null;
      select.replaceChildren();
      stateEl.replaceChildren();
      usageEl.textContent='';
    }

    function hidePanel(){
      clearState();
      pending=null;
      panel.hidden=true;
      panel.open=false;
      statusEl.textContent='';
    }

    async function load(receipt=null){
      if(!bound||disposed||!active||!organization?.id||schemaUnavailable||busy)return;
      const snapshot=active,version=epoch,orgId=organization.id;
      busy=true;lock();statusEl.textContent='Загружаем состояние тарифа…';
      try{
        const r=await db.rpc('get_minuta_org_plan_state_v233',{p_organization:orgId});
        if(!current(snapshot,version))return;
        if(r.error){
          if(missing(r.error)){schemaUnavailable=true;hidePanel();return;}
          throw Error('plan_state_failed');
        }
        const data=r.data;
        if(!data||data.organization_id!==orgId)throw Error('invalid_plan_scope');
        if(data.contour===false){hidePanel();return;}
        if(data.contour!==true)throw Error('invalid_plan_contour');
        if(!validState(data)||data.revision<minRevision||(receipt&&data.revision===receipt.revision&&data.plan!==receipt.plan))throw Error('invalid_plan_state');
        const advanced=pending&&data.revision!==pending.p_expected_revision;
        if(advanced)pending=null;
        minRevision=data.revision;
        model=data;
        summary.textContent='Тариф в тестовом контуре';
        note.hidden=false;
        panel.hidden=false;
        render();
        statusEl.textContent=advanced||(receipt&&data.revision!==receipt.revision)
          ?'Состояние тарифа изменилось. Проверьте текущие условия.'
          :receipt?'Тариф обновлён (тестовая квитанция).':'';
        return data;
      }catch{
        if(current(snapshot,version)){
          clearState();
          summary.textContent='Состояние тарифа';
          note.hidden=true;
          panel.hidden=false;
          statusEl.textContent='Состояние тарифа не загрузилось. Повторите.';
        }
      }finally{
        if(current(snapshot,version)){busy=false;lock();}
      }
    }

    async function write(intent=pending){
      if(busy||!model||!intent||(pending&&pending!==intent)||active!==key()||schemaUnavailable)return;
      if(!canWrite()){statusEl.textContent='Изменения сейчас недоступны.';return;}
      const snapshot=active,version=epoch;
      pending=intent;busy=true;lock();statusEl.textContent='Сохраняем изменение тарифа…';
      let receipt=null;
      try{
        const r=await db.rpc('change_minuta_org_plan_v233',intent);
        if(!current(snapshot,version))return;
        if(r.error){
          if(missing(r.error)){schemaUnavailable=true;hidePanel();return;}
          const code=String(r.error.code||''),message=String(r.error.message||'');
          if(message==='test_contour_required'){hidePanel();return;}
          if(code==='42501'){pending=null;clearState();statusEl.textContent='Недостаточно прав для изменения тарифа.';}
          else if(code==='22023'){pending=null;statusEl.textContent='Действие недоступно для текущего тарифа. Обновите состояние.';}
          else if(code==='40001'){pending=null;clearState();minRevision=intent.p_expected_revision+1;statusEl.textContent='Тариф уже изменился. Обновите состояние и повторите.';}
          else if(code==='23514'||/plan_capacity_exceeded|plan_limit_exceeded/.test(message)){pending=null;statusEl.textContent='Текущий состав организации не помещается в выбранный тариф. Сократите специалистов или филиалы.';}
          else if(code==='23505'){pending=null;statusEl.textContent='Запрос уже использован с другими данными. Обновите состояние.';}
          else statusEl.textContent='Изменение не подтверждено. Повторите это же действие.';
          return;
        }
        const d=r.data;
        if(!(d&&d.ok===true&&d.organization_id===intent.p_organization&&d.plan===intent.p_plan&&d.command===intent.p_command&&d.revision===intent.p_expected_revision+1))throw Error('invalid_receipt');
        pending=null;minRevision=d.revision;receipt=d;
      }catch{
        if(current(snapshot,version))statusEl.textContent='Изменение не подтверждено. Повторите это же действие.';
      }finally{
        if(current(snapshot,version)){
          busy=false;lock();
          if(receipt)void load(receipt);
        }
      }
    }

    async function retry(){
      if(!pending||busy||active!==key())return;
      const snapshot=active,version=epoch,intent=pending;
      // A lost receipt may already have advanced the plan in this or another tab.
      const fresh=await load();
      if(fresh&&current(snapshot,version)&&pending===intent&&fresh.revision===intent.p_expected_revision){
        await write(intent);
      }
    }

    async function confirmAndWrite(command,plan){
      if(!model||model.contour!==true||!organization?.id||!Number.isInteger(model.revision))return;
      if(typeof requestConfirmation!=='function'){statusEl.textContent='Подтверждение недоступно. Изменение не отправлено.';return;}
      const snapshot=active,version=epoch,title=planTitle(plan);
      const message=command==='start'?`Начать тестовый период с тарифом «${title}». Оплата не взимается: изменение подтверждается тестовой квитанцией.`
        :command==='change'?`Сменить тариф на «${title}». Оплата не взимается: изменение подтверждается тестовой квитанцией.`
        :`Продлить тариф «${title}» на месяц. Оплата не взимается: изменение подтверждается тестовой квитанцией.`;
      busy=true;lock();let ok=false;
      try{ok=await requestConfirmation({title:'Изменить тариф в тестовом контуре?',message,confirmLabel:'Подтвердить',cancelLabel:'Отмена'});}
      catch{if(current(snapshot,version))statusEl.textContent='Подтверждение не открылось. Повторите действие.';}
      finally{if(current(snapshot,version)){busy=false;lock();}}
      if(!current(snapshot,version))return;
      if(!ok){
        if(panel.open)(command==='renew'?renewBtn:submitBtn).focus?.();
        return;
      }
      const intent=Object.freeze({p_organization:organization.id,p_request:crypto.randomUUID(),p_command:command,p_plan:plan,p_expected_revision:model.revision});
      void write(intent);
    }

    async function onSubmit(event){
      event.preventDefault();
      if(busy||pending||!model||model.contour!==true)return;
      if(!canWrite()){statusEl.textContent='Изменения сейчас недоступны.';return;}
      if(model.mode==='expired'){statusEl.textContent='Срок тарифа истёк: доступно только продление.';return;}
      const plan=select.value;
      if(!(model.plans||[]).some(p=>p.plan===plan)){statusEl.textContent='Выберите тариф из списка.';return;}
      if(model.mode==='licensed'&&plan===model.plan){statusEl.textContent='Выберите другой тариф для смены.';return;}
      await confirmAndWrite(model.mode==='free'?'start':'change',plan);
    }

    async function onRenew(){
      if(busy||pending||!model||model.contour!==true||model.mode==='free')return;
      if(!canWrite()){statusEl.textContent='Изменения сейчас недоступны.';return;}
      await confirmAndWrite('renew',model.plan);
    }

    function bind(){
      if(bound||disposed)return;
      const host=$?$('#orgPlanLicense'):null;
      if(!host)return;
      doc=host.ownerDocument;
      panel=make(doc,'details','',{class:'minuta-four-tool organization-create org-plan-license'});
      panel.hidden=true;
      summary=make(doc,'summary','Тариф в тестовом контуре');
      panel.append(summary);
      statusEl=make(doc,'p','',{role:'status'});
      stateEl=make(doc,'div','',{class:'org-plan-license-state'});
      usageEl=make(doc,'p','',{class:'org-plan-license-usage'});
      form=make(doc,'form','',{class:'org-plan-license-form'});
      const label=make(doc,'label','Тариф');
      select=make(doc,'select','',{name:'plan'});label.append(select);
      submitBtn=make(doc,'button','Начать тестовый период',{type:'submit',class:'primary'});
      form.append(label,submitBtn);
      renewBtn=make(doc,'button','Продлить на месяц',{type:'button',class:'secondary-button'});
      retryBtn=make(doc,'button','Повторить изменение',{type:'button',class:'secondary-button'});
      reloadBtn=make(doc,'button','Обновить состояние',{type:'button',class:'secondary-button'});
      note=make(doc,'p','Тестовый режим: оплата не взимается, подтверждение — тестовая квитанция.',{class:'org-plan-license-note'});
      panel.append(statusEl,stateEl,usageEl,form,renewBtn,note,retryBtn,reloadBtn);
      host.append(panel);
      bound=true;
      select.addEventListener('change',lock);
      form.addEventListener('submit',onSubmit);
      renewBtn.addEventListener('click',onRenew);
      retryBtn.addEventListener('click',()=>void retry());
      reloadBtn.addEventListener('click',()=>void load());
      lock();
    }

    function reset(){
      epoch++;active='';model=null;pending=null;busy=false;minRevision=0;
      if(select)select.replaceChildren();
      if(stateEl)stateEl.replaceChildren();
      if(usageEl)usageEl.textContent='';
      if(statusEl)statusEl.textContent='';
      if(panel){panel.hidden=true;panel.open=false;}
      if(bound)lock();
    }

    async function setOrganization(org){
      if(!bound||disposed)return;
      const next=org?.id&&getCurrentUser?.()?.id?JSON.stringify([org.id,getCurrentUser().id,getSessionGeneration?.(),org.current_role]):'';
      const roleOk=['owner','admin'].includes(org?.current_role);
      if(next!==active){reset();active=next;}
      organization=org||null;
      // The host hides the entire section on reset. Restore the public pricing
      // card on return even if the test panel is unavailable for this role.
      const card=$('#subscriptionSettingsCard');
      if(active&&card)card.hidden=false;
      if(!active||!roleOk||schemaUnavailable){panel.hidden=true;return;}
      if(!model&&!busy)await load();
    }

    return Object.freeze({bind,setOrganization,reset,destroy(){disposed=true;reset();panel?.remove();}});
  }

  window.MinutaOrgPlanLicenseUI=Object.freeze({createController});
})();
