import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const {indexedDB}=await import(process.env.FAKE_IDB_MODULE || 'fake-indexeddb');
const key='provider-offline-edits-v1:a:org1', team='provider-offline-edits-v1:a:org2';
const booking='minuta-offline-bookings-v1:a', other='provider-offline-edits-v1:b:org1';
const provider=read('provider.js');
assert.match(provider,/previousUserId !== currentUser.id\) await clearProviderDeviceData\(previousUserId,\{preserveOfflineBookings:true\}\)/);
for(const file of ['scripts/provider-offline.src.js','provider-offline.js']){
  let answer=false, prompt='',actor='a',gen=1;
  const context=vm.createContext({window:{indexedDB},indexedDB,JSON,structuredClone,Date,clearTimeout,setTimeout,
    document:{querySelectorAll:()=>[],querySelector:()=>null},localStorage:{removeItem(){}},
    confirm:text=>{prompt=text;return answer}});
  vm.runInContext(read('reliability.js'),context);
  vm.runInContext(read(file),context);
  const store=context.window.MinutaReliability;
  const api={store,user:()=>actor,generation:()=>gen,pending:async()=>{},attempt:()=>null,notice:()=>{}};
  const app=context.window.MinutaOfflineWorkspace.create(api);
  const row={id:'r',role:'owner',name:'private-a'};
  await store.put(key,[row,{...row,id:'r2',role:'admin'}]);
  await store.put(team,[row]);await store.put(booking,[row]);await store.put(other,[{id:'b'}]);
  const cleanup=provider.slice(provider.indexOf('async function clearProviderDeviceData'),provider.indexOf('function broadcastProviderLogout'));
  Object.assign(context,{reliability:store,offlineWorkspace:app,offlineBookingSavePromise:Promise.resolve(),
    offlineBookingQueueKey:()=>booking,clearProviderBookingAttempt(){},clearNewBookingDraft(){}});
  vm.runInContext(cleanup,context);
  await context.clearProviderDeviceData('a',{preserveOfflineBookings:true});
  actor='b';++gen;
  assert.equal((await store.reviewQueues(actor)).length,1);
  assert.ok(!JSON.stringify(await store.reviewQueues(actor)).includes('private-a'));
  actor='a';++gen;
  assert.equal(await app.confirmLogout('a'),false);
  assert.match(prompt,/— 4\./);assert.ok(!prompt.includes('private-a'));
  assert.equal((await store.get(booking)).data.length,1);
  const review=store.reviewQueues;
  answer=true;
  store.reviewQueues=async(user,expected,valid)=>{
    if(expected)await store.changeQueue(team,[],[{id:'new'}]);
    return review(user,expected,valid);
  };
  assert.equal(await app.confirmLogout('a'),false);
  assert.equal((await store.get(team)).data.length,2);
  store.reviewQueues=async()=>{throw Error('read denied')};
  assert.equal(await app.confirmLogout('a'),true);
  assert.match(prompt,/без удаления/);
  await context.clearProviderDeviceData('a',{keepQueues:true});
  assert.equal((await review('a')).length,3);
  store.reviewQueues=review;
  assert.equal(await app.confirmLogout('a'),true);assert.match(prompt,/— 5\./);
  assert.equal((await review('a')).length,0);
  assert.equal(await store.changeQueue(team,[row],[{...row,status:'late'}]),false);
  await store.changeQueue(team,[],[{id:'after'}]);
  await context.clearProviderDeviceData('a',{keepQueues:true});
  assert.equal((await store.get(team)).data[0].id,'after');
  await context.clearProviderDeviceData('a');
  assert.equal((await review('a')).length,0);
  assert.equal((await review('b')).length,1);
  console.log('PASS',file,'A/B/A, old bookings, role and team totals, cancel, race, failure, atomic cleanup, late edit, revocation');
}
