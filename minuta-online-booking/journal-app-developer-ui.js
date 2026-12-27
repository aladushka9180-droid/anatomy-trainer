(function () {
  'use strict';
  const make=(doc,tag,text,attrs={})=>{const el=doc.createElement(tag);if(text)el.textContent=text;for(const[k,v]of Object.entries(attrs))el.setAttribute(k,v);return el;};
  const key=getScope=>{const s=getScope();return s?.organizationId&&s?.userId?JSON.stringify([s.organizationId,s.userId,s.generation,s.role]):'';};
  const missing=e=>['PGRST202','42883'].includes(String(e?.code||''))||/function .* does not exist|schema cache|could not find/i.test(String(e?.message||''));
  const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isoToday=()=>{const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;};
  let schemaUnavailable=false,cachedScope='',cachedReports=null,inFlight=null;
  const changedListeners=new Set();
  const clearReports=()=>{cachedScope='';cachedReports=null;inFlight=null;};
  const notifyChanged=()=>{clearReports();for(const listener of [...changedListeners]){try{listener();}catch{}}};
  function readDeveloperReports(db,scope){
    if(schemaUnavailable)return Promise.resolve(null);
    if(cachedReports&&cachedScope===scope)return Promise.resolve(cachedReports);
    if(inFlight&&inFlight.scope===scope)return inFlight.promise;
    const entry={scope,promise:null};
    entry.promise=(async()=>{
      try{
        const r=await db.rpc('get_minuta_journal_app_developer_reports_v234',{});
        if(r.error){if(missing(r.error)){schemaUnavailable=true;return null;}throw Error('developer_reports_failed');}
        if(!Array.isArray(r.data?.apps))throw Error('invalid_developer_reports');
        if(inFlight===entry){cachedReports=r.data.apps;cachedScope=scope;inFlight=null;}
        return r.data.apps;
      }catch(error){if(inFlight===entry)inFlight=null;throw error;}
    })();
    inFlight=entry;
    return entry.promise;
  }

  function createAssignments({db,container,getScope,requireWrites,requestConfirmation}){
    const doc=container.ownerDocument,node=(...args)=>make(doc,...args);
    const panel=node('details','',{class:'minuta-four-tool organization-create journal-app-developers'});panel.hidden=true;
    panel.append(node('summary','Разработчик приложения и отчёт (тестовый контур)'));
    const status=node('p','',{role:'status'}),reload=node('button','Обновить',{type:'button',class:'secondary-button'}),list=node('div');
    const form=node('form'),appSelect=node('select','',{name:'app'}),devInput=node('input','',{placeholder:'00000000-0000-0000-0000-000000000000',maxlength:'36',required:''});
    const appLabel=node('label','Приложение');appLabel.append(appSelect);
    const devLabel=node('label','ID пользователя (UUID) разработчика');devLabel.append(devInput);
    const assignBtn=node('button','Назначить разработчика',{type:'submit',class:'primary'});
    form.append(appLabel,devLabel,assignBtn);
    panel.append(status,reload,list,form,node('p','Отчёт видит только назначенный разработчик. Автор записи приложения доступ не получает.'));
    container.append(panel);
    let active='',epoch=0,apps=[],selectedApp='',model=null,busy=false,disposed=false;
    const revokeButtons=[];
    let refreshQueued=false;
    const unsubscribe=window.MinutaJournalAppsUI?.onChange?.(()=>{
      if(!active||disposed||schemaUnavailable||active!==key(getScope))return;
      if(busy){refreshQueued=true;return;}
      void load();
    });
    const current=(snapshot,version)=>!disposed&&active===snapshot&&epoch===version&&key(getScope)===snapshot;
    const canWrite=()=>{try{return requireWrites()!==false;}catch{return false;}};
    const verified=()=>Boolean(selectedApp&&model?.app_id===selectedApp&&model.organization_id===getScope().organizationId);
    function clearDevelopers(){
      model=null;revokeButtons.length=0;list.replaceChildren();
    }
    function lock(){
      if(!busy&&refreshQueued&&active&&!disposed&&!schemaUnavailable){
        refreshQueued=false;
        void load();
        return;
      }
      const allowed=canWrite()&&verified(),frozen=busy;
      reload.disabled=busy;
      appSelect.disabled=busy||!apps.length;
      devInput.disabled=frozen||!allowed||!apps.length;
      assignBtn.disabled=frozen||!allowed||!apps.length;
      for(const button of revokeButtons)button.disabled=frozen||!allowed||!apps.length;
    }
    function renderApps(){
      appSelect.replaceChildren();
      for(const app of apps){const option=node('option',`${app.title} · ${app.origin}`);option.value=app.id;appSelect.append(option);}
      if(selectedApp)appSelect.value=selectedApp;
    }
    function renderDevelopers(){
      revokeButtons.length=0;list.replaceChildren();
      const app=apps.find(item=>item.id===selectedApp);
      if(model)list.append(node('p',`Приложение: ${app?.title||''} · ${model.origin}`));
      const developers=Array.isArray(model?.developers)?model.developers:[];
      if(!developers.length){list.append(node('p','Разработчик пока не назначен. Отчёт видит только назначенный пользователь.'));lock();return;}
      for(const developer of developers){
        const row=node('article','',{class:'organization-audit-data-row'});
        const when=developer.assigned_at?String(developer.assigned_at).slice(0,10):'';
        const text=node('span',`${developer.developer}${when?' · '+when:''} · ${developer.origin_matches?'адрес совпадает':'адрес изменился — назначьте заново'}`);
        const button=node('button','Отозвать',{type:'button',class:'secondary-button'});
        const owner=model;
        button.addEventListener('click',()=>{if(model===owner)void revoke(developer.developer);});
        revokeButtons.push(button);row.append(text,button);list.append(row);
      }
      lock();
    }
    async function readDevelopers(snapshot,version,successMessage=''){
      clearDevelopers();
      const appId=selectedApp;
      if(!appId){model=null;revokeButtons.length=0;list.replaceChildren();status.textContent='Сначала сохраните приложение в журнале или визите.';return;}
      status.textContent=successMessage?'Обновляем список…':'Загружаем разработчиков…';
      const r=await db.rpc('list_minuta_journal_app_developers_v234',{p_organization:getScope().organizationId,p_app:appId});
      if(!current(snapshot,version))return;
      if(r.error){
        if(missing(r.error)){schemaUnavailable=true;model=null;panel.hidden=true;panel.open=false;status.textContent='';return;}
        throw Error('developers_read_failed');
      }
      if(r.data?.app_id!==appId||r.data?.organization_id!==getScope().organizationId||!Array.isArray(r.data?.developers))throw Error('invalid_developers');
      model=r.data;renderDevelopers();status.textContent=successMessage;
    }
    async function refreshDevelopers(message=''){
      if(!active||disposed||busy||schemaUnavailable)return;
      const snapshot=active,version=epoch;busy=true;lock();
      try{await readDevelopers(snapshot,version,message);}
      catch{if(current(snapshot,version))status.textContent='Разработчики не загрузились. Повторите обновление.';}
      finally{if(current(snapshot,version)){busy=false;lock();}}
    }
    async function load(){
      if(!active||disposed||busy||schemaUnavailable)return;
      const snapshot=active,version=epoch;busy=true;clearDevelopers();lock();status.textContent='Загружаем приложения…';
      try{
        const reports=await readDeveloperReports(db,key(getScope));
        if(!current(snapshot,version))return;
        if(reports===null){panel.hidden=true;panel.open=false;status.textContent='';return;}
        const r=await db.rpc('get_minuta_journal_apps_v209',{p_organization:getScope().organizationId});
        if(!current(snapshot,version))return;
        if(r.error||r.data?.organization_id!==getScope().organizationId||!Array.isArray(r.data?.apps))throw Error('apps_read_failed');
        apps=r.data.apps;
        if(!apps.some(app=>app.id===selectedApp)){devInput.value='';selectedApp=apps[0]?.id||'';}
        panel.hidden=false;renderApps();
        if(!apps.length){model=null;revokeButtons.length=0;list.replaceChildren();status.textContent='Сначала сохраните приложение в журнале или визите.';return;}
        await readDevelopers(snapshot,version);
      }catch{
        if(current(snapshot,version)){panel.hidden=false;status.textContent='Разработчики не загрузились. Повторите обновление.';}
      }finally{if(current(snapshot,version)){busy=false;lock();}}
    }
    async function write(kind,intent){
      if(busy||!active||disposed||schemaUnavailable||!verified()||intent.p_app!==selectedApp)return;
      const snapshot=active,version=epoch;busy=true;lock();
      status.textContent=kind==='assign'?'Назначаем разработчика…':'Отзываем доступ…';
      let succeeded=false,note='';
      try{
        const r=await db.rpc(kind==='assign'?'assign_minuta_journal_app_developer_v234':'revoke_minuta_journal_app_developer_v234',intent);
        if(!current(snapshot,version))return;
        if(r.error){
          if(missing(r.error)){schemaUnavailable=true;panel.hidden=true;panel.open=false;status.textContent='';return;}
          const code=String(r.error.code||'');
          if(code==='42501')status.textContent='Недостаточно прав: назначить разработчика может только владелец или администратор.';
          else if(code==='22023')status.textContent='Проверьте приложение и ID пользователя (UUID).';
          else status.textContent='Действие не подтверждено. Повторите его.';
          return;
        }
        const data=r.data;
        if(!(data&&data.ok===true&&data.app_id===intent.p_app&&data.developer===intent.p_developer))throw Error('invalid_receipt');
        if(kind==='assign'&&data.organization_id!==intent.p_organization)throw Error('invalid_receipt');
        succeeded=true;note=kind==='assign'?'Разработчик назначен.':(data.removed===false?'Связь не найдена. Список обновлён.':'Доступ разработчика отозван.');
      }catch{
        if(current(snapshot,version))status.textContent='Действие не подтверждено. Повторите его.';
      }finally{
        if(current(snapshot,version)){
          busy=false;lock();
          if(succeeded){devInput.value='';notifyChanged();void refreshDevelopers(note);}
        }
      }
    }
    async function assign(){
      if(busy||!active||disposed||schemaUnavailable)return;
      if(!canWrite()){status.textContent='Изменения сейчас недоступны.';return;}
      if(!verified())return;
      if(!selectedApp||!apps.some(app=>app.id===selectedApp)){status.textContent='Сначала сохраните приложение в журнале или визите.';return;}
      const developer=String(devInput.value||'').trim().toLowerCase();
      if(!UUID.test(developer)){status.textContent='Укажите ID пользователя в формате UUID.';return;}
      if(typeof requestConfirmation!=='function'){status.textContent='Подтверждение недоступно. Назначение не отправлено.';return;}
      const organizationId=getScope().organizationId,snapshot=active,version=epoch;
      busy=true;lock();let ok=false;
      try{ok=await requestConfirmation({title:'Назначить разработчика?',message:`Пользователь ${developer} увидит отчёт об установках, использованиях и ошибках приложения. Данные клиентов ему не передаются.`,confirmLabel:'Назначить',cancelLabel:'Отмена'});}
      catch{if(current(snapshot,version))status.textContent='Подтверждение не открылось. Повторите действие.';}
      finally{if(current(snapshot,version)){busy=false;lock();}}
      if(!ok||!current(snapshot,version)||busy)return;
      await write('assign',Object.freeze({p_organization:organizationId,p_app:selectedApp,p_developer:developer}));
    }
    async function revoke(developer){
      if(!verified())return;
      if(busy||!active||disposed||schemaUnavailable)return;
      if(!canWrite()){status.textContent='Изменения сейчас недоступны.';return;}
      if(typeof requestConfirmation!=='function'){status.textContent='Подтверждение недоступно. Отзыв не отправлен.';return;}
      const organizationId=getScope().organizationId,snapshot=active,version=epoch;
      busy=true;lock();let ok=false;
      try{ok=await requestConfirmation({title:'Отозвать доступ разработчика?',message:`Пользователь ${developer} больше не будет видеть отчёт приложения.`,confirmLabel:'Отозвать',cancelLabel:'Отмена'});}
      catch{if(current(snapshot,version))status.textContent='Подтверждение не открылось. Повторите действие.';}
      finally{if(current(snapshot,version)){busy=false;lock();}}
      if(!ok||!current(snapshot,version))return;
      await write('revoke',Object.freeze({p_organization:organizationId,p_app:selectedApp,p_developer:developer}));
    }
    form.addEventListener('submit',event=>{event.preventDefault();void assign();});
    appSelect.addEventListener('change',()=>{if(busy){appSelect.value=selectedApp;return;}if(selectedApp!==appSelect.value)devInput.value='';selectedApp=appSelect.value;void refreshDevelopers();});
    reload.addEventListener('click',()=>void load());
    panel.addEventListener('toggle',()=>{if(panel.open&&!model&&!busy&&!schemaUnavailable)void refreshDevelopers();});
    function reset(){
      epoch++;active='';apps=[];selectedApp='';model=null;busy=false;refreshQueued=false;
      devInput.value='';appSelect.replaceChildren();list.replaceChildren();revokeButtons.length=0;
      status.textContent='';panel.hidden=true;panel.open=false;lock();
    }
    return Object.freeze({setContext(){
      const next=key(getScope);if(next===active)return;
      reset();active=next;if(next&&!schemaUnavailable)void load();
    },reset,destroy(){disposed=true;unsubscribe?.();reset();panel.remove();}});
  }

  function createReport({db,container,getScope}){
    const doc=container.ownerDocument,node=(...args)=>make(doc,...args);
    const panel=node('details','',{class:'minuta-four-tool organization-create journal-app-report'});panel.hidden=true;
    panel.append(node('summary','Статистика приложений разработчика'));
    const status=node('p','',{role:'status'}),reload=node('button','Обновить',{type:'button',class:'secondary-button'}),list=node('div');
    panel.append(status,reload,list);container.append(panel);
    let active='',epoch=0,apps=[],busy=false,disposed=false;
    const current=(snapshot,version)=>!disposed&&active===snapshot&&epoch===version&&key(getScope)===snapshot;
    const refresh=()=>{if(active&&!disposed&&!schemaUnavailable&&!busy)void load();};
    changedListeners.add(refresh);
    function render(){
      list.replaceChildren();
      for(const app of apps){
        const card=node('article','',{class:'journal-app-report-card'});
        card.append(node('h3',app.title||'Приложение'),node('small',app.origin||''));
        if(app.origin_matches===false){
          card.append(node('p','Адрес приложения изменился. Попросите владельца организации заново назначить разработчика.'));
        }else{
          const form=node('form'),first=node('input','',{type:'date',required:'',value:isoToday()}),last=node('input','',{type:'date',required:'',value:isoToday()});
          const l1=node('label','Первый день');l1.append(first);
          const l2=node('label','Последний день');l2.append(last);
          const button=node('button','Показать отчёт',{type:'submit',class:'primary'});
          const result=node('p','',{role:'status'});
          form.append(l1,l2,button,result);
          let running=false;
          form.addEventListener('submit',async event=>{
            event.preventDefault();
            if(running||!active||disposed||schemaUnavailable)return;
            const from=String(first.value||'').trim(),to=String(last.value||'').trim();
            if(!from||!to||to<from){result.textContent='Проверьте период: последний день не может быть раньше первого.';return;}
            const snapshot=active,version=epoch,appId=app.app_id,organizationId=app.organization_id;
            const fresh=()=>!disposed&&active===snapshot&&epoch===version&&key(getScope)===snapshot;
            running=true;button.disabled=true;result.textContent='Загружаем отчёт…';
            try{
              const r=await db.rpc('get_minuta_journal_app_stats_v234',{p_app:appId,p_first_day:from,p_last_day:to});
              if(!fresh())return;
              if(r.error){
                if(missing(r.error)){schemaUnavailable=true;panel.hidden=true;panel.open=false;status.textContent='';return;}
                const code=String(r.error.code||'');
                if(code==='42501')result.textContent='Доступ к отчёту не подтверждён. Обратитесь к владельцу организации.';
                else if(code==='22023')result.textContent='Проверьте период: последний день не может быть раньше первого.';
                else result.textContent='Отчёт не загрузился. Повторите.';
                return;
              }
              const d=r.data;
              if(!d||d.app_id!==appId||d.organization_id!==organizationId||![d.installs,d.uses,d.errors].every(Number.isInteger))throw Error('invalid_report');
              result.textContent=`За период ${from} — ${to}: установок — ${d.installs}, использований — ${d.uses}, ошибок — ${d.errors}. Открытие приложения использованием не считается.`;
            }catch{if(fresh())result.textContent='Отчёт не загрузился. Повторите.';}
            finally{if(fresh()){running=false;button.disabled=false;}}
          });
          card.append(form);
        }
        list.append(card);
      }
    }
    async function load(){
      if(!active||disposed||busy||schemaUnavailable)return;
      const snapshot=active,version=epoch;busy=true;reload.disabled=true;status.textContent='Проверяем доступ к статистике…';
      try{
        const reports=await readDeveloperReports(db,key(getScope));
        if(!current(snapshot,version))return;
        if(reports===null){apps=[];list.replaceChildren();panel.hidden=true;panel.open=false;status.textContent='';return;}
        apps=reports;
        if(!apps.length){list.replaceChildren();panel.hidden=true;panel.open=false;status.textContent='';return;}
        panel.hidden=false;render();status.textContent='';
      }catch{if(current(snapshot,version)){panel.hidden=false;status.textContent='Статистика не загрузилась. Повторите обновление.';}}
      finally{if(current(snapshot,version)){busy=false;reload.disabled=false;}}
    }
    function reset(){
      epoch++;active='';apps=[];busy=false;list.replaceChildren();status.textContent='';panel.hidden=true;panel.open=false;reload.disabled=false;
    }
    reload.addEventListener('click',()=>{clearReports();void load();});
    panel.addEventListener('toggle',()=>{if(panel.open&&!apps.length&&!busy&&!schemaUnavailable){clearReports();void load();}});
    return Object.freeze({setContext(){
      const next=key(getScope);if(next===active)return;
      reset();active=next;if(next&&!schemaUnavailable)void load();
    },reset,destroy(){disposed=true;changedListeners.delete(refresh);reset();panel.remove();}});
  }
  window.MinutaJournalAppsDeveloperUI=Object.freeze({createAssignments,createReport});
})();
