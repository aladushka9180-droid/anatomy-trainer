import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
const failures=[];let passed=0;
async function page(){
 const p=await browser.newPage({serviceWorkers:'block'});const errors=[];
 p.on('pageerror',error=>errors.push(error.message));
 await p.route('**/*',r=>r.request().url()==='https://isolated-support.test/'?r.fulfill({contentType:'text/html',body:'<!doctype html><body><div id="supportMessagesRoot"></div></body>'}):r.abort());
 await p.goto('https://isolated-support.test/');for(const file of ['messages-core.js','provider-messages-center.js'])await p.addScriptTag({content:read(file)});
 return{p,check:()=>assert.deepEqual(errors,[])};
}
async function test(name,fn){try{await fn();passed++;console.log('PASS '+name);}catch(error){failures.push(name+': '+error.message);console.error('FAIL '+name+': '+error.message);}}
try{
 for(const role of ['provider','agent','retired'])await test('operator entry for '+role,async()=>{
  const {p,check}=await page();
  try{
   await p.setViewportSize({width:390,height:900});
   await p.evaluate(async role=>{
    const root=document.querySelector('#supportMessagesRoot');
    const db={auth:{getSession:async()=>({data:{session:{user:{id:'synthetic-provider'}}}})},rpc:async name=>{
     if(name!=='get_minuta_support_capability_v1')throw Error(name);
     if(role==='retired')await new Promise(resolve=>window.finishRole=resolve);
     return {data:{enabled:role!=='provider'}};
    }};
    const controller=await MinutaProviderMessages.mount({root,db,organizationId:'test-org',bridge:{capability:async()=>({enabled:false})}});
    if(role==='retired'){controller.destroy();window.finishRole();}
    await new Promise(resolve=>setTimeout(resolve,0));
   },role);
   const link=p.getByRole('link',{name:'Обращения пользователей'});
   assert.equal(await link.count(),role==='agent'?1:0);
   if(role==='agent'){
    assert.equal(await link.getAttribute('href'),'support.html');
    await p.addStyleTag({content:read('messages-center.css')});
    assert.ok(await link.isVisible());
    assert.ok(await link.evaluate(node=>node.getBoundingClientRect().right<=innerWidth));
   }
   check();
  }finally{await p.close();}
 });
 for(const phase of ['session','capability','timeline'])for(const reset of ['SIGNED_OUT','actor-change'])await test('initial support '+phase+' '+reset+' drops late data',async()=>{
  const {p,check}=await page();try{
   await p.evaluate(({phase})=>{
    window.authListeners=[];window.fakeUser={id:'actor-a'};window.calls=[];window.unsubscribeCount=0;
    sessionStorage.setItem('minuta-message-outbox-v1:support:actor-a',JSON.stringify([{conversation_id:'conversation-old',client_request_id:'11111111-1111-4111-8111-111111111111',author_kind:'support',body:'OLD SYNTHETIC OUTBOX',created_at:'2026-10-02T00:00:00Z',status:'queued-offline'}]));
    window.fakeDb={auth:{getSession:async()=>{const result={data:{session:{user:{...fakeUser}}}};if(phase==='session')await new Promise(resolve=>window.release=resolve);return result;},onAuthStateChange:fn=>{authListeners.push(fn);return{data:{subscription:{unsubscribe(){unsubscribeCount++;}}}};}},rpc:async(name)=>{
     calls.push(name);
     if(name==='get_minuta_support_capability_v1'){if(phase==='capability')await new Promise(resolve=>window.release=resolve);return{data:{enabled:true}};}
     if(name==='list_minuta_support_conversations_v1')return{data:{items:[{conversation_id:'conversation-old',conversation_kind:'support',support_request_id:'request-old',support_state:'assigned',title:'OLD SYNTHETIC ACTOR TICKET',last_activity_at:'2026-10-02T00:00:00Z',state:'open',can_send:true}]}};
     if(name==='get_minuta_support_message_timeline_v162'){if(phase==='timeline')await new Promise(resolve=>window.release=resolve);return{data:{items:[{message_id:'message-old',sequence:1,entry_kind:'message',sender_role:'client',body:'OLD SYNTHETIC SESSION TEXT',created_at:'2026-10-02T00:00:00Z'}]}};}
     throw Error(name);
    }};window.supabase={createClient:()=>fakeDb};window.MINUTA_CONFIG={supabaseUrl:location.origin};
   },{phase});
   await p.addScriptTag({content:read('provider-bg-auth.js')});await p.addScriptTag({content:read('support-console.js')});await p.waitForFunction(()=>Boolean(window.release));
   await p.evaluate(reset=>{fakeUser=reset==='SIGNED_OUT'?null:{id:'actor-b'};for(const listener of authListeners)listener(reset, fakeUser?{user:fakeUser}:null);release();},reset);
   await p.waitForTimeout(40);
   const state=await p.evaluate(()=>({listeners:authListeners.length,oldTicket:document.body.textContent.includes('OLD SYNTHETIC ACTOR TICKET'),oldMessage:document.body.textContent.includes('OLD SYNTHETIC SESSION TEXT'),message:document.body.textContent.includes('Сессия изменилась'),calls:[...calls]}));
   assert.equal(state.listeners,1);assert.equal(state.oldTicket,false);assert.equal(state.oldMessage,false);assert.equal(state.message,true);
   if(phase==='session')assert.deepEqual(state.calls,[]);
   else assert.equal(await p.evaluate(()=>sessionStorage.getItem('minuta-message-outbox-v1:support:actor-a')),null);
   await p.evaluate(()=>dispatchEvent(new Event('pagehide')));assert.equal(await p.evaluate(()=>unsubscribeCount),1);check();
  }finally{await p.close();}
 });
 await test('same actor INITIAL_SESSION and TOKEN_REFRESHED retain normal startup',async()=>{
  const {p,check}=await page();try{
   await p.evaluate(()=>{
    window.authListeners=[];window.calls=[];
    const session={user:{id:'actor-a'}};
    const db={auth:{getSession:async()=>{for(const fn of authListeners){fn('INITIAL_SESSION',session);fn('TOKEN_REFRESHED',session);}return{data:{session}};},onAuthStateChange:fn=>{authListeners.push(fn);return{data:{subscription:{unsubscribe(){}}}};}},rpc:async name=>{calls.push(name);return name==='get_minuta_support_capability_v1'?{data:{enabled:true}}:{data:{items:[]}};}};
    window.supabase={createClient:()=>db};window.MINUTA_CONFIG={supabaseUrl:location.origin};
   });
   await p.addScriptTag({content:read('provider-bg-auth.js')});await p.addScriptTag({content:read('support-console.js')});await p.waitForFunction(()=>document.querySelector('[data-message-connection]')?.textContent==='Синхронизировано');
   assert.equal(await p.locator('.message-center-shell').isVisible(),true);assert.equal(await p.evaluate(()=>authListeners.length),1);check();
  }finally{await p.close();}
 });
 await test('support local queue and hydrate preserve operator side; provider/client unchanged',async()=>{
  const {p,check}=await page();try{
   const result=await p.evaluate(async()=>{
    const memory=new Map(),storage={getItem:key=>memory.get(key)||null,setItem:(key,value)=>memory.set(key,value),removeItem:key=>memory.delete(key)};
    const queue=MinutaMessagesCore.createOutbox({storage,scope:'support:synthetic'});queue.queue('support-dialog','SYNTHETIC OPERATOR DRAFT','support',false);
    const hydrate=MinutaMessagesCore.createOutbox({storage,scope:'support:synthetic'});
    const providers=MinutaMessagesCore.createOutbox({storage,scope:'provider:synthetic:org-a'});providers.queue('provider-dialog','provider','provider',false);
    const clients=MinutaMessagesCore.createOutbox({storage,scope:'client:synthetichash'});clients.queue('client-dialog','client','client',false);
    const bridge={capability:async()=>({enabled:true}),listConversations:async()=>({items:[{id:'support-dialog',kind:'support',title:'Synthetic support',can_send:true}]}),timeline:async()=>({items:[]}),markRead:async()=>{},requestState:()=> 'assigned',send:async()=>{throw Error('network offline');},lookup:async()=>null};
    Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
    const controller=MinutaProviderMessages.createMessageCenter({root:document.getElementById('supportMessagesRoot'),bridge,actorKind:'support',scope:'support:synthetic',storage});
    Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});await controller.initialize();
    const value={queued:queue.list()[0].author_kind,hydrated:hydrate.list()[0].author_kind,bubble:document.querySelector('[data-message-timeline] li').dataset.author,provider:providers.list()[0].author_kind,client:clients.list()[0].author_kind};controller.clearSession();controller.destroy();
    return value;
   });
   assert.deepEqual(result,{queued:'support',hydrated:'support',bubble:'client-self',provider:'provider',client:'client'});check();
  }finally{await p.close();}
 });
 await test('destroy during acknowledged dialog pagination drops late metadata',async()=>{
  const {p,check}=await page();try{
   await p.evaluate(async()=>{
    const bridge={capability:async()=>({enabled:true}),openConversation:async()=>({conversation_id:'target-old'}),listConversations:async({beforeId})=>{
     if(beforeId){await new Promise(resolve=>window.releasePage=resolve);return{items:[{id:'target-old',kind:'client',title:'OLD TARGET',can_send:true}],next_cursor:null};}
     return{items:[{id:'recent',kind:'client',title:'Recent',can_send:true}],next_cursor:{before_activity:'2026-10-02T00:00:00Z',before_id:'recent'}};
    },timeline:async()=>({items:[]})};
    window.controller=MinutaProviderMessages.createMessageCenter({root:document.getElementById('supportMessagesRoot'),bridge,actorKind:'provider',scope:'provider:synthetic:org-a'});await controller.initialize();window.openResult=controller.openBooking('booking-old');
   });
   await p.waitForFunction(()=>Boolean(window.releasePage));
   const opened=await p.evaluate(async()=>{controller.destroy();document.getElementById('supportMessagesRoot').replaceChildren();releasePage();return await openResult;});
   assert.equal(opened,false);assert.equal(await p.locator('#supportMessagesRoot').innerText(),'');check();
  }finally{await p.close();}
 });
 await test('valid open ACK finds actual third-page metadata and keeps existing cursor',async()=>{
  const {p,check}=await page();try{
   const result=await p.evaluate(async()=>{
    window.bookingCalls=[];const row=id=>({conversation_id:id,conversation_kind:'client',title:id,last_activity_at:'2026-10-02T00:00:00Z',unread_count:0,can_send:true});
    const cursor=id=>({before_activity:'2026-10-02T00:00:00Z',before_id:id});
    const db={rpc:async(name,args)=>{
     bookingCalls.push({name,args});
     if(name==='get_minuta_message_capability_v162')return{data:{organization_id:'org-a',client_chat_enabled:true}};
     if(name==='open_minuta_provider_conversation_v162')return{data:{conversation_id:'target-101',kind:'client',booking_id:'booking-101',created:false,replayed:false}};
     if(name==='list_minuta_provider_conversations_v162')return{data:args.p_before_id==='recent-99'?{items:[row('target-101')],next_cursor:null}:args.p_before_id==='recent-49'?{items:Array.from({length:50},(_,i)=>row('recent-'+(i+50))),next_cursor:cursor('recent-99')}:{items:Array.from({length:50},(_,i)=>row('recent-'+i)),next_cursor:cursor('recent-49')}};
     if(name==='get_minuta_provider_message_timeline_v162')return{data:{items:[]}};throw Error(name);
    }};
    const bridge=MinutaProviderMessages.createProviderBridge({db,organizationId:'org-a'});const controller=MinutaProviderMessages.createMessageCenter({root:document.getElementById('supportMessagesRoot'),bridge,actorKind:'provider',scope:'provider:synthetic:org-a'});
    await controller.initialize();const opened=await controller.openBooking('booking-101');
    document.querySelector('[data-message-more-conversations]').click();await new Promise(resolve=>setTimeout(resolve,20));
    const value={opened,selected:controller.snapshot().selectedId,listCursors:bookingCalls.filter(item=>item.name==='list_minuta_provider_conversations_v162').map(item=>item.args.p_before_id),count:controller.snapshot().conversationCount};controller.destroy();return value;
   });
   assert.equal(result.opened,true);assert.equal(result.selected,'target-101');assert.ok(result.listCursors.includes('recent-99'));assert.equal(result.listCursors.at(-1),'recent-49');assert.equal(result.count,101);check();
  }finally{await p.close();}
 });
 assert.deepEqual(failures,[]);console.log('PASS messages regression: '+passed+' cases; synthetic only');
}finally{await browser.close();}
