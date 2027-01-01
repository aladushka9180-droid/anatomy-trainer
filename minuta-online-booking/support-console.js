(function(global){
  'use strict';
  const ui=global.MinutaProviderMessages,core=global.MinutaMessagesCore;
  const RPC_MAP=Object.freeze({capability:'get_minuta_support_capability_v1',list:'list_minuta_support_conversations_v1',
    claim:'claim_minuta_support_request_v1',resolve:'resolve_minuta_support_request_v1',read:'mark_minuta_support_message_read_v1',
    timeline:'get_minuta_support_message_timeline_v162',send:'send_minuta_support_message_v162'});
  function createBridge({db}){
    const requests=new Map();
    const call=async(name,parameters)=>{const {data,error}=await db.rpc(RPC_MAP[name],parameters);if(error)throw Object.assign(new Error(error.message),error);return data;};
    const bridge={
      capability:()=>call('capability',{}),
      async listConversations({query='',beforeActivity=null,beforeId=null}={}){
        const data=await call('list',{p_before_activity:beforeActivity,p_before_id:beforeId,p_limit:30,p_query:query});
        for(const item of data?.items||[])requests.set(item.conversation_id,item);
        return ui.normalizeConversationEnvelope(data);
      },
      requestState:id=>requests.get(id)?.support_state,
      async timeline({conversationId,afterSequence=null,beforeSequence=null}){
        return ui.normalizeTimelineEnvelope(await call('timeline',{p_conversation:conversationId,p_after_sequence:afterSequence,p_before_sequence:beforeSequence,p_limit:100}),conversationId);
      },
      async send({conversation_id,client_request_id,body}){
        const data=await call('send',{p_conversation:conversation_id,p_request_id:client_request_id,p_body:body});
        core.checkSendReceipt(data,conversation_id,client_request_id);
        const item=ui.normalizeTimelineEnvelope({items:[{...data,entry_kind:'message',body,client_request_id,author_kind:'support'}]},conversation_id).items[0];
        if(!item)throw new Error('message_ack_unconfirmed');return item;
      },
      async lookup({conversationId,requestId}){return (await bridge.timeline({conversationId,beforeSequence:Number.MAX_SAFE_INTEGER})).items.find(item=>item.client_request_id===requestId)||null;},
      markRead:({conversationId,sequence})=>call('read',{p_conversation:conversationId,p_sequence:sequence}),
      claim:({conversationId,requestId})=>call('claim',{p_support_request:requests.get(conversationId)?.support_request_id,p_request_id:requestId}),
      resolve:({conversationId,requestId})=>call('resolve',{p_support_request:requests.get(conversationId)?.support_request_id,p_request_id:requestId})
    };
    return Object.freeze(bridge);
  }
  async function mount({root=document.querySelector('#supportMessagesRoot'),db,userId,onController}={}){
    if(!root)return null;
    const catalog=global.MinutaThemeCatalog,settings=catalog?.readPersonalSettings();
    if(settings)catalog.applyClientTheme(document.body,settings.theme_key,settings);
    const controller=ui.createMessageCenter({root,bridge:createBridge({db}),actorKind:'support',scope:`support:${core.identifier(userId)||'preview'}`});
    // Keep private images only in the selected authenticated thread.
    let active='',generation=0;
    const observer=new MutationObserver(()=>{
      const chosen=root.querySelector('[data-message-conversation][aria-current="true"]');
      const id=chosen?.dataset.messageConversation||'';
      if(id===active)return;
      active=id;generation++;
      root.querySelector('[data-private-photo]')?.remove();
      const anchor=root.querySelector('#messageThreadTitle');
      if(!id||!anchor)return;
      const seq=generation;
      void (async()=>{
        const {data,error}=await db.rpc('support_image_read_v236',{p_thread:id});
        if(error||seq!==generation||!anchor.isConnected||typeof data!=='string'||!data.startsWith('/9j/'))return;
        const block=document.createElement('div');block.dataset.privatePhoto='';
        const open=document.createElement('button');open.type='button';open.textContent='Скриншот клиента';
        open.setAttribute('aria-haspopup','dialog');
        const viewer=document.createElement('dialog');viewer.setAttribute('aria-label','Скриншот клиента');
        const bar=document.createElement('header');
        const zoom=document.createElement('button'),close=document.createElement('button');
        zoom.type=close.type='button';zoom.textContent='Увеличить';close.textContent='Закрыть';
        const pane=document.createElement('div');pane.tabIndex=0;
        const img=document.createElement('img');img.alt='Скриншот обращения';
        img.src='data:image/jpeg;base64,'+data;
        const setZoom=expanded=>{
          pane.classList.toggle('photo-large',expanded);
          zoom.textContent=expanded?'Уместить':'Увеличить';
          pane.scrollTo(0,0);
        };
        zoom.addEventListener('click',()=>setZoom(!pane.classList.contains('photo-large')));
        close.addEventListener('click',()=>viewer.close());
        open.addEventListener('click',()=>{
          if(seq!==generation || !block.isConnected || viewer.open)return;
          viewer.showModal();setZoom(false);close.focus();
        });
        bar.append(zoom,close);pane.append(img);viewer.append(bar,pane);
        block.append(open,viewer);anchor.after(block);
      })().catch(()=>{});
    });
    observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-current']});
    global.addEventListener('pagehide',()=>{generation++;observer.disconnect();root.querySelector('[data-private-photo]')?.remove()},{once:true});
    onController?.(controller);
    await controller.initialize();return controller;
  }
  global.EldionSupportConsole=Object.freeze({RPC_MAP,createBridge,mount});
  async function initialize(){
    const root=document.querySelector('#supportMessagesRoot');if(!root)return;
    let auth;
    try{auth=global.MinutaBookingBackground.page(global.MINUTA_CONFIG.supabaseUrl);}
    catch{root.textContent='Не удалось проверить вход. Обновите страницу.';return;}
    const db=global.supabase.createClient(global.MINUTA_CONFIG.supabaseUrl,global.MINUTA_CONFIG.supabaseKey,{auth:auth||{}});
    let controller=null,userId='',latestActor,revision=0,disposed=false;
    const invalidate=()=>{revision++;disposed=true;controller?.clearSession();controller?.destroy();controller=null;root.textContent='Сессия изменилась. Откройте страницу повторно после входа.';};
    // Subscribe before session/capability/timeline awaits. The pending controller
    // is owned immediately so a reset destroys it before any late read renders.
    const {data:listener}=db.auth.onAuthStateChange((event,session)=>{
      latestActor=session?.user?.id||'';
      if(event==='SIGNED_OUT'||(userId&&latestActor!==userId))invalidate();
    });
    global.addEventListener('pagehide',()=>{disposed=true;revision++;controller?.destroy();listener?.subscription?.unsubscribe();},{once:true});
    const generation=revision;
    const {data}=await db.auth.getSession();
    if(disposed||generation!==revision)return;
    if(latestActor!==undefined&&latestActor!==(data?.session?.user?.id||'')){invalidate();return;}
    if(!data?.session){root.innerHTML='<p>Войдите в кабинет под учётной записью сотрудника техподдержки.</p><a href="provider.html">Войти в кабинет</a>';return;}
    userId=data.session.user.id;
    await mount({root,db,userId,onController:value=>{
      if(disposed||generation!==revision){value.clearSession();value.destroy();return;}
      controller=value;
    }});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{void initialize();},{once:true});else void initialize();
})(window);
