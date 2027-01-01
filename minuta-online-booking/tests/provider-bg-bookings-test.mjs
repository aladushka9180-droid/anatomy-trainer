import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {test} from 'node:test';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const {IDBFactory}=await import(process.env.FAKE_IDB_MODULE||'fake-indexeddb');
const url='https://mock.invalid', legacy='sb-mock-auth-token';
function setup(file='provider-bg-auth.js'){
  const indexedDB=new IDBFactory(), map=new Map(),registrations=[];
  const localStorage={getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const navigator={locks:{request:(name,f)=>f()},serviceWorker:{getRegistration:async()=>({active:true,sync:{register:t=>registrations.push(t)}})}};
  const ctx=vm.createContext({crypto,URL,localStorage,indexedDB,navigator,SyncManager:class{},structuredClone,Date,window:{indexedDB}});
  vm.runInContext(read(file),ctx);
  vm.runInContext(read('reliability.js'),ctx);
  vm.runInContext(read('provider-bg-worker.js'),ctx);
  return {ctx,map,registrations,api:ctx.MinutaBookingBackground,store:ctx.window.MinutaReliability,run:ctx.MinutaBookingWorker.run};
}
const session=(id='a')=>JSON.stringify({user:{id},expires_in:3600,token_type:"bearer",expires_at:Math.floor(Date.now()/1000)+3600,access_token:'synthetic',refresh_token:'synthetic'});
const signIn=async api=>{
  const auth=api.page(url,true);
  await auth.storage.getItem(auth.storageKey);
  auth.storage.beginLogin?.();
  await auth.storage.setItem(auth.storageKey,session());
  return auth;
};
for(const file of ['scripts/provider-bg-auth.src.js','provider-bg-auth.js']){
  test(file+' legacy, no API, multiple provider surfaces and ambiguity',async()=>{
    const {api,map,registrations,ctx}=setup(file);
    map.set(legacy,session());
    assert.equal(api.page(url,true),null);
    assert.equal(api.page(url),null);
    map.clear();ctx.SyncManager=undefined;
    assert.equal(api.page(url,true),null);
    ctx.SyncManager=class{};
    const first=await signIn(api);
    assert.notEqual(first.storageKey,legacy);
    assert.deepEqual([...map.values()],['idb']);
    const second=api.page(url);
    assert.equal(await second.storage.getItem(second.storageKey),await first.storage.getItem(first.storageKey));
    assert.equal(second.storage.epoch(),first.storage.epoch());
    await api.schedule();assert.deepEqual(registrations,[api.tag]);
    map.set(legacy,session('b'));assert.throws(()=>api.page(url),/ambiguous/);
  });
  test(file+' stale worker cannot restore or replace a revoked account',async()=>{
    const {api}=setup(file);
    const first=await signIn(api),key=first.storageKey;
    const sw=api.adapter(url,true).storage;
    await sw.getItem(key);
    const epoch=sw.epoch();
    assert.ok(await sw.current('a',epoch));
    first.storage.forget();await first.storage.removeItem(key);
    assert.equal(first.storage.cachedSession(),null);
    assert.equal(await sw.current('a',epoch),false);
    await assert.rejects(sw.setItem(key,session()));
    const next=api.page(url,true).storage;
    await next.getItem(key);next.beginLogin?.();await next.setItem(key,session('b'));
    await assert.rejects(sw.getItem(key));
    await assert.rejects(sw.removeItem(key));
    assert.equal(JSON.parse(await next.getItem(key)).user.id,'b');
  });
}
async function harness(){
  const {api,store,run,ctx}=setup();
  const auth=await signIn(api),storage=auth.storage;
  const key='minuta-offline-bookings-v1:a',snapshot='provider:a:workspace-read-v2';
  const scope={user:'a',org:'org',role:'owner',manage:true,time:Date.now()};
  const service={id:'svc',active:true,performer_id:'a',organization_id:'org',duration_minutes:60,price_rub:500};
  const item={id:'req',status:'pending',attempts:0,createdAt:Date.now(),userId:'a',serviceId:'svc',date:'2099-01-02',time:'10:00',clientPhone:'synthetic',clientName:'example'};
  item.background=api.binding(storage,scope,[service],item,'UTC');
  const booking={id:'booking',request_id:'req',service_id:'svc',organization_id:'org',performer_id:'a',booking_date:item.date,booking_time:'10:00:00',status:'confirmed'};
  const org={id:scope.org,current_role:scope.role,can_manage:true};
  const calls=[];
  const state={actor:'a',access:true,open:false,org,service,item,booking,scope,calls,auth,store,key,snapshot,api,ctx};
  const db={
    auth:{getUser:async()=>({data:{user:{id:state.actor}}})},
    rpc:async(name,params)=>{
      if(name==='has_minuta_provider_access')return {data:state.access};
      if(name==='get_minuta_workspace')return {data:{organizations:[org]}};
      assert.ok(['provider_book_appointment','book_flexible_appointment_v180'].includes(name));
      calls.push({name,params});
      if(state.answer)return state.answer();
      return {data:{request_id:item.id,booking_id:booking.id,result_code:'ok'}};
    },
    from:table=>({select(){return this},eq(){return this},async maybeSingle(){
      if(table==='services'){await state.onService?.();return {data:service};}
      assert.equal(table,'bookings');return {data:state.booking};
    }})
  };
  state.save=async()=>{await store.put(snapshot,scope);await store.put(key,[item]);};
  state.read=async()=> (await store.get(key))?.data?.[0];
  state.flush=()=>run({db,store,storage,locks:ctx.navigator.locks,openPage:async()=>state.open});
  await state.save();return state;
}
for(const flexible of [false,true])test('one creation and durable acknowledgement, flexible='+flexible,async()=>{
  const h=await harness();
  if(flexible){h.item.latestTime='12:00';h.booking.booking_time='11:00:00';await h.save();}
  await Promise.all([h.flush(),h.flush()]);
  await h.flush();
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].params.p_request_id,'req');
  assert.equal(h.calls[0].name,flexible?'book_flexible_appointment_v180':'provider_book_appointment');
  assert.equal((await h.read()).backgroundState,'created');
});
for(const [name,mutate] of Object.entries({
  differentUser:h=>h.actor='b',role:h=>h.org.current_role='admin',manage:h=>h.org.can_manage=false,
  revoked:h=>h.access=false,team:h=>h.org.id='other',scope:h=>h.scope.org='other',expired:h=>h.scope.time=0,
  wrongService:h=>h.service.performer_id='b',price:h=>h.service.price_rub++,open:h=>h.open=true,
  old:h=>h.item.createdAt=0,conflict:h=>h.item.status='conflict',previous:h=>h.item.attempts++,
  switchDuringRead:h=>h.onService=async()=>h.store.put(h.snapshot,{...h.scope,org:'other'}),
  logout:h=>h.onService=async()=>h.auth.storage.removeItem(h.auth.storageKey),
  cancel:h=>h.onService=async()=>h.store.remove(h.key),
  pageWins:h=>h.onService=async()=>h.store.put(h.key,[{...h.item,status:'syncing'}])
}))test('no send: '+name,async()=>{
  const h=await harness();mutate(h);await h.save();await h.flush();
  assert.equal(h.calls.length,0);
  if(name==='cancel')assert.equal(await h.read(),undefined);
});
test('response loss: reconcile by request ID only, never recreate',async()=>{
  const h=await harness(),booking=h.booking;
  h.answer=()=>{throw Error('offline')};
  await assert.rejects(h.flush());h.booking=null;await h.flush();
  assert.equal((await h.read()).backgroundState,'sent');
  h.booking=booking;await h.flush();assert.equal((await h.read()).backgroundState,'created');assert.equal(h.calls.length,1);
});
test('late response after account reset does not resurrect cancelled queue',async()=>{
  const h=await harness();h.answer=async()=>{await h.store.remove(h.key);return {data:{booking_id:'booking',request_id:'req'}};};
  await h.flush();assert.equal(await h.read(),undefined);
});
test('occupied slot remains manual',async()=>{
  const h=await harness();h.answer=()=>({error:{message:'slot_unavailable'},status:409});
  await h.flush();await h.flush();assert.equal((await h.read()).status,'conflict');assert.equal(h.calls.length,1);
});

test('real SDK, same session for new provider login and worker, logout, no external traffic',async()=>{
  const {ctx,api,map}=setup();
  let requests=0;
  Object.assign(ctx,{console:{log(){},warn(){},error(){}},Headers,Request,Response,URL,AbortController,DOMException,setTimeout,clearTimeout,setInterval,clearInterval,atob,btoa,WebSocket:class{},
    fetch:async input=>{
      const target=new URL(input);
      assert.equal(target.origin,url);requests++;
      const route=target.pathname;
      assert.ok(['/auth/v1/token','/auth/v1/user','/auth/v1/logout'].includes(route));
      return Response.json(route==='/auth/v1/token'?JSON.parse(session()):{id:'a'});
    }});
  vm.runInContext(read('vendor/supabase-2.112.4.min.js'),ctx);
  const connect=auth=>ctx.supabase.createClient(url,'fixture',{auth:{...auth,autoRefreshToken:false,detectSessionInUrl:false}});
  const mode=api.page(url,true),page=connect(mode);
  await page.auth.getSession();
  mode.storage.beginLogin();
  const result=await page.auth.signInWithPassword({email:'a@example.invalid',password:'synthetic'});
  assert.equal(result.error,null);
  assert.equal(result.data.user.id,'a');
  const sw=connect(api.adapter(url,true)),waitlist=connect(api.page(url));
  assert.equal((await sw.auth.getUser()).data.user.id,'a');
  assert.equal((await waitlist.auth.getSession()).data.session.user.id,'a');
  assert.equal(map.get(legacy),undefined);
  await page.auth.signOut();
  assert.equal((await sw.auth.getSession()).data.session,null);
  assert.equal((await waitlist.auth.getSession()).data.session,null);
  await Promise.all([page,sw,waitlist].map(client=>client.auth.dispose()));
  assert.ok(requests>=3);
});
for(const file of ['scripts/reliability.src.js','reliability.js'])for(const realm of ['worker','page']){
  test(file+' queue CAS in '+realm,async()=>{
    const indexedDB=new IDBFactory(),ctx=vm.createContext({indexedDB,Date,structuredClone});
    if(realm==='page')ctx.window={indexedDB};
    vm.runInContext(read(file),ctx);
    const store=(ctx.window||ctx).MinutaReliability;
    const pending=[{id:'a',status:'pending'}],sent=[{id:'a',status:'sent'}];
    await store.put('key',pending);
    assert.ok(await store.changeQueue('key',pending,sent));
    assert.equal(await store.changeQueue('key',pending,[]),false);
    assert.equal((await store.get('key')).data[0].status,'sent');
  });
}

for(const file of ['scripts/provider-bg-auth.src.js','provider-bg-auth.js']){
  test(file+' selected mode cannot fall back to another client if storage fails',async()=>{
    const {api,ctx,map}=setup(file);
    const first=await signIn(api);
    const saved=ctx.indexedDB;
    ctx.indexedDB=undefined;
    assert.throws(()=>api.page(url,true));
    assert.throws(()=>api.page(url));
    ctx.indexedDB=saved;
    assert.equal(map.get(legacy),undefined);
    assert.ok(await first.storage.current('a',first.storage.epoch()));
  });
  test(file+' old callback remains legacy and cannot create a second Pro login',async()=>{
    const {api,ctx,map}=setup(file);
    ctx.location={href:url+'/?code=fixture'};
    map.set(legacy+'-code-verifier','fixture');
    assert.equal(api.page(url,true),null);
    map.clear();
    const first=await signIn(api);
    map.set(legacy,session('b'));
    await assert.rejects(first.storage.getItem(first.storageKey));
    assert.throws(()=>api.page(url,true));
  });
  test(file+' neighboring tab logout is idempotent and a stale consumer cannot delete B',async()=>{
    const {api}=setup(file);
    const {storage,storageKey:key}=await signIn(api);
    const tabs=[api.page(url),api.page(url),api.page(url,true)].map(a=>a.storage);
    for(const tab of tabs)await tab.getItem(key);
    storage.forget();await storage.removeItem(key);
    tabs[2].forget();await tabs[2].removeItem(key);
    for(const tab of tabs)assert.equal(await tab.getItem(key),null);
    await storage.getItem(key);
    storage.beginLogin();await storage.setItem(key,session('b'));
    for(const tab of tabs){
      await assert.rejects(tab.setItem(key,session('a')));
      await assert.rejects(tab.removeItem(key));
    }
    assert.equal(JSON.parse(await storage.getItem(key)).user.id,'b');
  });
}
test('registration rejected or unavailable preserves pending item for page',async()=>{
  const h=await harness();
  for(const sync of [null,{register:async()=>{throw Error('disabled');}}]){
    h.ctx.navigator.serviceWorker.getRegistration=async()=>({active:true,sync});
    await h.api.schedule();
    assert.deepEqual(await h.read(),structuredClone(h.item));
    assert.equal(h.calls.length,0);
  }
});
test('old binding does not send after logout and another account signs in',async()=>{
  const h=await harness(),{storage,storageKey:key}=h.auth;
  storage.forget();await storage.removeItem(key);
  for(const id of ['b','a']){
    storage.beginLogin();await storage.setItem(key,session(id));h.actor=id;
    await h.flush();
    assert.equal(h.calls.length,0);
    assert.deepEqual(await h.read(),structuredClone(h.item));
  }
});

test('provider refuses missing or ambiguous adapter before SDK',()=>{
  const text=read('provider.js');
  const source=text.slice(text.indexOf('function providerStorageOptions('),text.indexOf('const providerAuthStorageKey='));
  for(const adapter of [undefined,{page(){throw Error('ambiguous')}}]){
    const boot={};
    const box=vm.createContext({window:{MinutaBookingBackground:adapter,MINUTA_CONFIG:{supabaseUrl:url}},document:{getElementById:()=>boot}});
    assert.throws(()=>vm.runInContext(source,box));
    assert.match(boot.textContent,/Обновите/);
  }
});
test('offer clears context before late read, missing adapter prevents SDK startup',async()=>{
  for(const missing of [true,false]){
    const {ctx}=setup();
    let reset,release,clients=0;
    const elements={};
    const node=id=>elements[id]??={value:'',textContent:'',addEventListener(){},replaceChildren(){this.textContent='';}};
    Object.assign(ctx,{document:{getElementById:node},URLSearchParams,location:{hash:'#request=fixture'}});
    Object.assign(ctx.window,{MINUTA_CONFIG:{supabaseUrl:url},MinutaBookingBackground:missing?undefined:ctx.MinutaBookingBackground,
      MinutaWaitlistOffers:{employee:()=>({read:()=>new Promise(r=>release=r)})},
      supabase:{createClient(){clients++;return {auth:{
        onAuthStateChange:fn=>reset=fn,getUser:async()=>({data:{user:{id:'a'}}})}};}}});
    const result=vm.runInContext(read('waitlist-offer-provider.js'),ctx);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(clients,missing?0:1);
    if(!missing){
      node('employeeOfferLink').value='fixture';
      node('employeeContext').textContent='fixture';
      reset('SIGNED_OUT',null);
      release({requestId:'fixture',slots:[],clientName:'late'});
    }
    await result;
    assert.equal(node('employeeOfferLink').value,'');
    assert.equal(node('employeeContext').textContent,'');
    assert.ok(node('employeeContent').hidden&&node('employeeCreateOffer').disabled);
    assert.match(node('employeeError').textContent,missing?/Обновите/:/Сессия изменилась/);
  }
});
