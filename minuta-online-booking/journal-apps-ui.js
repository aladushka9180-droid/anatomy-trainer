(function () {
  'use strict';
  const key=getScope=>{const s=getScope();return s?.organizationId&&s?.userId?JSON.stringify([s.organizationId,s.userId,s.generation,s.role]):'';};
  const make=(doc,tag,text,attrs={})=>{const el=doc.createElement(tag);if(text)el.textContent=text;for(const[k,v]of Object.entries(attrs))el.setAttribute(k,v);return el;};
  const appChangeListeners=new Set();
  const notifyAppsChanged=()=>{for(const listener of [...appChangeListeners]){try{listener();}catch{}}};

  function createManager({db,container,getScope,requireWrites,requestConfirmation}) {
    const doc=container.ownerDocument,node=(...args)=>make(doc,...args);
    const panel=node('details','',{class:'minuta-four-tool organization-create journal-apps'});panel.append(node('summary','Приложения в журнале и визите'));
    const status=node('p','',{role:'status'}),reload=node('button','Обновить список',{type:'button',class:'secondary-button'}),list=node('div');
    const form=node('form'),title=node('input','',{required:'',maxlength:'120'}),url=node('input','',{type:'url',required:'',maxlength:'1000',placeholder:'https://example.com/app'});
    const journal=node('input','',{type:'checkbox'}),booking=node('input','',{type:'checkbox'}),enabled=node('input','',{type:'checkbox'});
    const field=(text,el)=>{const label=node('label',text);label.append(el);form.append(label);};
    field('Название',title);field('Адрес HTTPS без параметров',url);field('Показывать в журнале',journal);field('Показывать в окне визита',booking);field('Разрешить открытие приложения',enabled);
    const save=node('button','Сохранить приложение',{type:'submit',class:'primary'}),fresh=node('button','Новое приложение',{type:'button',class:'secondary-button'});
    const retry=node('button','Повторить сохранение',{type:'button',class:'secondary-button'});retry.hidden=true;
    form.append(node('p','Приложение откроется по нажатию. Имена, телефоны и другие данные клиентов ему не передаются.'),save,fresh,retry);
    panel.append(status,reload,list,form);container.append(panel);
    let active='',epoch=0,model=null,editing=null,appId='',pending=null,busy=false,disposed=false;
    const controls=[title,url,journal,booking,enabled,save,fresh],rows=[];
    let stale=false,saved=false;
    const current=(snapshot,version)=>!disposed&&key(getScope)===snapshot&&epoch===version;
    const latest=()=>model?.apps?.find(app=>app.id===appId);
    const conflict=()=>editing && editing.revision!==latest()?.revision;
    function lock(){
      const locked=busy||Boolean(pending)||stale||!model?.can_manage;
      for(const el of [...controls,...rows])el.disabled=locked;
      reload.disabled=busy||Boolean(pending);
      retry.hidden=!pending||busy;
    }
    function edit(app=null){
      if(busy||pending||stale||!model?.can_manage)return;
      editing=app;appId=app?.id||crypto.randomUUID();
      title.value=app?.title||'';url.value=app?.url||'';
      journal.checked=app?app.slots.includes('journal'):true;
      booking.checked=app?app.slots.includes('booking'):true;
      enabled.checked=app?.enabled===true;
      status.textContent='';
    }
    function render(){
      list.replaceChildren();rows.length=0;
      for(const app of model?.apps||[]){
        const row=node('article','',{class:'organization-audit-data-row'});
        const text=node('span',app.title+' · '+app.origin+' · '+(app.enabled?'Включено':'Выключено'));
        const button=node('button','Изменить',{type:'button',class:'secondary-button'});
        rows.push(button);button.addEventListener('click',()=>edit(app));
        row.append(text,button);list.append(row);
      }
      lock();
    }
    async function load(){
      if(!active||busy||pending)return;
      const snapshot=active,version=epoch;busy=true;lock();
      status.textContent=saved?'Приложение сохранено. Обновляем список…':'Загружаем приложения…';
      try{
        const r=await db.rpc('get_minuta_journal_apps_v209',{p_organization:getScope().organizationId});
        if(!current(snapshot,version))return;
        if(r.error||r.data?.organization_id!==getScope().organizationId||!Array.isArray(r.data.apps))throw Error('apps_read_failed');
        model=r.data;stale=false;render();
        status.textContent=conflict()?'Приложение изменено в другом окне. В форме остался ваш черновик. При сохранении сравните версии.':'';
      }catch{
        if(!current(snapshot,version))return;
        stale=true;
        status.textContent=(saved?'Приложение сохранено. ':'')+'Список устарел. Обновите его для продолжения.';
      }finally{
        if(current(snapshot,version)){
          busy=false;lock();
          if(!stale&&model?.can_manage&&!appId)edit();
          if(!stale&&saved){status.textContent='Приложение сохранено.';saved=false;}
        }
      }
    }
    async function write(intent=pending){
      if(busy||stale||!model?.can_manage||!intent||pending&&pending!==intent||active!==key(getScope))return;
      try{if(requireWrites()===false)return;}catch{return;}
      const snapshot=active,version=epoch;pending=intent;busy=true;lock();status.textContent='Сохраняем приложение…';let succeeded=false;
      const timer=window.setTimeout?.(()=>{
        if(current(snapshot,version)&&pending===intent)status.textContent='Ответ задерживается. Сохранение продолжается, повторять не нужно.';
      },3000);
      try{
        const r=await db.rpc('save_minuta_journal_app_v209',intent);
        if(!current(snapshot,version))return;
        if(r.error){
          const code=String(r.error.code);
          if(!['42501','22023','40001'].includes(code))throw Error('unknown_write_result');
          pending=null;
          stale=code!=='22023';
          status.textContent=code==='40001'
            ?'Приложение изменено в другом окне. Обновите список, черновик остался в форме.'
            :'Сохранение отклонено. Обновите список и проверьте адрес и права.';
          return;
        }
        if(r.data?.id!==intent.p_app||r.data?.organization_id!==intent.p_organization||!Number.isInteger(r.data?.revision))throw Error('invalid_receipt');
        pending=null;succeeded=true;status.textContent='Приложение сохранено.';
      }catch{if(current(snapshot,version))status.textContent='Сохранение не подтверждено. Повторите это же действие.';}
      finally{
        window.clearTimeout?.(timer);
        if(current(snapshot,version)){
          busy=false;lock();
          if(succeeded){saved=true;appId='';editing=null;void load();notifyAppsChanged();}
        }
      }
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault();if(busy||pending||stale||!model?.can_manage)return;
      const snapshot=active,version=epoch;
      let base=editing;
      if(conflict()){
        const updated=latest();
        if(!updated||!Number.isInteger(updated.revision)||!requestConfirmation){
          status.textContent='Версия недоступна. Обновите список и выберите приложение заново.';return;
        }
        const describe=app=>[app.title,app.url,app.slots.map(s=>s==='journal'?'журнал':'визит').join(', '),app.enabled?'включено':'выключено'].join(' · ');
        const draft={title:title.value,url:url.value,enabled:enabled.checked,slots:[...(journal.checked?['journal']:[]),...(booking.checked?['booking']:[])]};
        busy=true;lock();let ok=false;
        try{
          ok=await requestConfirmation({title:'Заменить изменения из другого окна?',
            message:'Сейчас сохранено — '+describe(updated)+'. Ваш вариант — '+describe(draft)+'.',
            confirmLabel:'Использовать мой вариант',initialFocus:'cancel'});
        }catch{if(current(snapshot,version))status.textContent='Подтверждение не открылось.';}
        finally{if(current(snapshot,version)){busy=false;lock();}}
        if(!ok||!current(snapshot,version))return;
        base=updated;
      }
      const slots=[...(journal.checked?['journal']:[]),...(booking.checked?['booking']:[])];let target;
      try{target=new URL(url.value.trim());window.MinutaJournalApps.descriptor({id:appId,title:title.value.trim(),url:target.href,slots,enabled:true},slots[0],[target.origin]);}catch{status.textContent='Укажите название, адрес HTTPS без параметров и место показа.';return;}
      const intent=Object.freeze({p_organization:getScope().organizationId,p_app:appId,p_title:title.value.trim(),p_url:target.href,p_slots:Object.freeze(slots),p_enabled:enabled.checked,p_revision:base?.revision||0});
      if(intent.p_enabled&&(!base?.enabled||base.url!==intent.p_url)){
        if(typeof requestConfirmation!=='function'){status.textContent='Подтверждение включения недоступно. Сохраните приложение выключенным.';return;}
        busy=true;lock();let ok=false;try{ok=await requestConfirmation({title:'Разрешить приложение?',message:`В журнале и визите можно будет открыть ${target.origin}. Данные клиентов ему не передаются.`,confirmLabel:'Разрешить',cancelLabel:'Отмена'});}catch{if(current(snapshot,version))status.textContent='Подтверждение не открылось. Повторите сохранение.';}finally{if(current(snapshot,version)){busy=false;lock();}}
        if(!ok||!current(snapshot,version))return;
      }
      void write(intent);
    });
    retry.addEventListener('click',()=>void write());fresh.addEventListener('click',()=>edit());reload.addEventListener('click',()=>void load());panel.addEventListener('toggle',()=>{if(panel.open&&!model)void load();});
    function reset(){epoch++;active='';model=null;editing=null;appId='';pending=null;busy=false;stale=false;saved=false;rows.length=0;status.textContent='';title.value='';url.value='';enabled.checked=false;list.replaceChildren();panel.hidden=true;lock();}
    reset();return Object.freeze({setContext(){const next=key(getScope);if(next!==active){reset();active=next;panel.hidden=!next;if(panel.open)void load();}},reset,destroy(){disposed=true;reset();panel.remove();}});
  }

  function createSlot({db,container,getScope,slot}) {
    const doc=container.ownerDocument,node=(...args)=>make(doc,...args),panel=node('details','',{class:'minuta-four-tool organization-create journal-apps-slot'});
    panel.hidden=true;panel.append(node('summary','Приложения'));const status=node('p','',{role:'status'}),list=node('div'),reload=node('button','Обновить приложения',{type:'button',class:'secondary-button'});panel.append(status,reload,list);container.append(panel);
    const relay=typeof db?.functions?.invoke==='function'?event=>{try{const pending=db.functions.invoke('journal-app-events',{body:event});if(pending&&typeof pending.catch==='function')pending.catch(()=>{});}catch{}}:null;
    let active='',epoch=0,frames=[],disposed=false;
    const clear=()=>{epoch++;for(const frame of frames)frame.destroy();frames=[];list.replaceChildren();};
    const refresh=()=>{if(active&&!disposed)void load();};
    async function load(){clear();const snapshot=active,version=epoch;if(!snapshot||disposed)return;const current=()=>!disposed&&active===snapshot&&key(getScope)===snapshot&&epoch===version;const wasOpen=panel.open;if(wasOpen)status.textContent='Загружаем приложения…';try{const r=await db.rpc('get_minuta_journal_apps_v209',{p_organization:getScope().organizationId});if(!current())return;if(r.error||r.data?.organization_id!==getScope().organizationId)throw Error('apps_read_failed');
      const apps=(r.data.apps||[]).filter(app=>app.enabled&&app.slots.includes(slot));if(!apps.length){panel.hidden=true;panel.open=false;status.textContent='';return;}panel.hidden=false;if(!wasOpen||!panel.open)return;
      for(const app of apps)frames.push(window.MinutaJournalApps.mount(list,app,slot,[app.origin],relay?{onEvent:relay}:undefined));status.textContent='';
      list.querySelectorAll('iframe').forEach(frame=>{frame.style.width='100%';frame.style.height='360px';frame.style.border='0';});
    }catch{if(!current())return;clear();if(wasOpen){status.textContent='Приложения не загрузились. Повторите обновление.';}else{panel.hidden=true;status.textContent='';}}}
    appChangeListeners.add(refresh);panel.addEventListener('toggle',()=>{if(panel.open)void load();else clear();});reload.addEventListener('click',()=>void load());
    return Object.freeze({setContext(){const next=key(getScope);if(next===active)return;clear();active=next;if(!next){panel.hidden=true;panel.open=false;return;}void load();},reset(){clear();active='';panel.hidden=true;},destroy(){disposed=true;appChangeListeners.delete(refresh);clear();panel.remove();}});
  }
  window.MinutaJournalAppsUI=Object.freeze({createManager,createSlot,onChange(fn){appChangeListeners.add(fn);return ()=>appChangeListeners.delete(fn);}});
})();
