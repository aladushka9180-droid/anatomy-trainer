import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
for (const file of ['scripts/provider-offline.src.js','provider-offline.js']){
  let output=[];
  const panel={querySelector:()=>null,classList:{toggle(){}},prepend(){}};
  const document={
    querySelector:k=>k==='#syncState'?null:k==='#dashboard'?{dataset:{activeView:'messages'}}:panel,
    createElement:()=>({append:node=>output.push(node.textContent)})
  };
  const views={show:(view,snapshot,read)=>{
    if(snapshot)for(const row of read(view)||[])output.push(row[0]);
  }};
  const context={window:{MinutaOfflineViews:views},navigator:{onLine:false},document};
  vm.runInNewContext(readFileSync(new URL('../'+file,import.meta.url),'utf8'),context);
  for(const [state,list,match] of [
    ['missing',null,/ещё не загружена/],
    ['ready',[],/данных нет/],
    ['error',null,/Не удалось обновить/],
    ['expired',[['Старая запись']],/истёк/],
    ['limit',null,/не поместилась/],
    ['ready',[['Свежая запись']],/Свежая запись/]
  ]){
    output=[];
    const data={user:'a',org:'x',role:'owner',manage:true,time:Date.now(),
      panels:{messages:list},times:{messages:state==='missing'?null:Date.now()-(state==='expired'?864000000:0)},
      states:{messages:state==='expired'?'ready':state}};
    const model=context.window.MinutaOfflineWorkspace.create({user:()=>data.user,generation:()=>1,
      ttl:604800000,ready:()=>false,store:{get:async()=>null},organization:()=>null,read:async()=>({data}),restore(){}});
    await model.restore();
    const text=output.join(' ');
    assert.match(text,match);
    assert.doesNotMatch(text,/Старая запись/);
    if(state!=='missing')assert.match(text,/Данные на/);
    if(state!=='ready')assert.doesNotMatch(text,/данных нет/);
  }
  console.log('PASS',file,'missing, empty, failed, expired, limited, available');
}
