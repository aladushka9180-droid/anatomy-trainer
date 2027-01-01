import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

for(const file of ['scripts/provider-offline.src.js','provider-offline.js']){
  const navigator={onLine:true};
  const context={window:{},document:{querySelectorAll:()=>[],querySelector:()=>null},navigator,
    clearTimeout,setTimeout,structuredClone,TextEncoder};
  vm.runInNewContext(readFileSync(new URL('../'+file,import.meta.url),'utf8'),context);
  const {create}=context.window.MinutaOfflineWorkspace;
  const owner={id:'alpha',name:'Команда',current_role:'owner',can_manage:true,members:[],locations:[]};
  const job={org:'alpha',user:'a',role:'owner',manage:true,id:'client:70000000005',type:'client',
    request:'stable',status:'pending',value:{name:'Тест',phone:'70000000005'}};
  let org=owner,user='a',generation=1,saved,restored=0,send=0,refresh=0;
  const queue=new Map([['provider-offline-edits-v1:a:alpha',[job]]]);
  let reply,started;
  const delayed=new Promise(resolve=>{started=resolve});
  const store={
    get:async key=>({data:queue.get(key)||[]}),
    changeQueue:async(key,base,next)=>{assert.equal(base[0],job);queue.set(key,next);return true}
  };
  const db={from(){throw Error('Optional read unavailable')},rpc:async(name,args)=>{
    if(name!=='create_minuta_offline_client') return {data:null};
    assert.equal(args.p_organization,'alpha');assert.equal(args.p_request,'stable');
    ++send;
    if(send===1){started();await new Promise(resolve=>{reply=resolve})}
    return {data:{organization_id:'alpha',request_id:'stable'}};
  }};
  const api={store,db,ttl:604800000,organization:()=>org,user:()=>user,generation:()=>generation,
    cached:()=>!navigator.onLine,canSend:()=>navigator.onLine,save:async(_,data)=>{saved=data},
    read:async()=>({data:saved}),remove:async()=>{},restore:()=>restored++,refresh:()=>refresh++,
    today:()=>'2027-01-01',clients:()=>[],statistics:()=>[],settings:()=>[],notifications:()=>[]};
  const app=create(api);
  const late=app.online();
  await delayed;
  generation++;user='b';app.reset();reply();await late;
  assert.equal(refresh,0);
  assert.equal(queue.get('provider-offline-edits-v1:a:alpha').length,1);
  await app.online();assert.equal(send,1);
  user='a';generation++;
  for(const delta of [{id:'beta'},{current_role:'admin'},{can_manage:false}]){
    org={...owner,...delta};app.scopeChanged(org,false);await app.online();
    assert.equal(send,1);assert.equal(app.count(),0);
  }
  org=owner;generation++;app.reset();await app.online();
  assert.equal(send,2);assert.equal(refresh,1);assert.equal(app.count(),0);
  app.reset();await app.online();assert.equal(send,2);
  const copy=structuredClone(saved);
  navigator.onLine=false;app.reset();user='b';await app.restore();assert.equal(restored,0);
  user='a';org={...owner,id:'beta'};await app.restore();assert.equal(restored,0);
  org=owner;saved={...copy,time:Date.now()-api.ttl-2000};await app.restore();assert.equal(restored,0);
  saved=copy;await app.restore();assert.equal(restored,1);
  app.reset();navigator.onLine=true;org={...owner,members:[{active:true,display_name:'x'.repeat(525000)}]};
  let purged=false;
  api.remove=async()=>{purged=true};
  await app.online();assert.equal(purged,true);assert.equal(send,2);
  console.log('PASS',file,'late result, account, team, role, manage, login replay, TTL, sample bytes',Buffer.byteLength(JSON.stringify(copy)));
}

// The workspace reset listener runs before the message center's own listener.
{
  const root={};
  let offline=true,destroyed=0;
  const window={offlineWorkspace:{offline:()=>offline},MinutaMessagesCore:{},MinutaProviderMessages:{
    createMessageCenter(){
      root.firstElementChild={parentElement:root,remove(){root.firstElementChild=null;}};
      return {destroy(){destroyed++;},showCopy(items){root.firstElementChild.text=items[0].title;}};
    }
  }};
  const document={addEventListener(){},querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null};
  vm.runInNewContext(readFileSync(new URL('../provider-offline-views.js',import.meta.url),'utf8'),
    {window,document,navigator:{serviceWorker:{controller:{}}},$:()=>root,currentUser:{id:'a'},providerMessagesController:null});
  const views=window.MinutaOfflineViews;
  const mount=()=>views.show('messages',{org:'alpha'},()=>[{title:'A'}],false);
  mount();assert.equal(root.firstElementChild.text,'A');
  views.reset();assert.equal(root.firstElementChild,null);
  mount();const previous=root.firstElementChild;
  previous.parentElement=null;
  root.firstElementChild={text:'B'};
  views.reset();assert.equal(root.firstElementChild.text,'B');
  mount();offline=false;views.show('clients',null,()=>null,false);
  assert.equal(root.firstElementChild,null);
  assert.equal(destroyed,3);
  console.log('PASS message copy reset, replaced shell and reconnect');
}

{
  const provider=readFileSync(new URL('../provider.js',import.meta.url),'utf8');
  const code=provider.slice(provider.indexOf('function updateScheduleSaveState()'),provider.indexOf('function setScheduleDirty('));
  const flags=[false,true];
  for(const writesAllowed of flags)for(const local of flags)for(const busy of flags)for(const scheduleDirty of flags){
    const button={dataset:{operationDisabled:String(busy)},textContent:'…'},status={dataset:{}};
    const ctx={writesAllowed,scheduleDirty,offlineWorkspace:{editable:()=>local},$:selector=>selector==='#saveSchedule'?button:status};
    vm.runInNewContext(code+'; updateScheduleSaveState()',ctx);
    const allowed=writesAllowed||local;
    assert.equal(button.disabled,busy||!allowed||!scheduleDirty);
    assert.equal(button.hidden,!busy&&(!allowed||!scheduleDirty));
    assert.equal(status.hidden,!busy&&allowed&&!scheduleDirty);
    assert.equal(ctx.writesAllowed,writesAllowed);
  }
  console.log('PASS schedule save controls in 16 permission and edit states');
}
