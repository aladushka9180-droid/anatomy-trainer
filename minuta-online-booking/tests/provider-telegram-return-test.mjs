import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read = file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const source = read('provider.js');
const start = source.indexOf('  const social = window.MinutaSocialAuth, flow = social?.flow();');
const end = source.indexOf('  const loginHint =',start);
assert.ok(start>0 && end>start);
const check = source.indexOf('  if (currentUser && !localSessionOnly && flow?',start);
assert.ok(check>start && end>check);
const finish = new vm.Script('{'+source.slice(start,source.indexOf('\n',start))+source.slice(check,end)+'}');
const store = new Map(), messages = [];
const context = vm.createContext({
  window:{MINUTA_CONFIG:{socialAuthProviders:{telegram:true}}},
  navigator:{onLine:true}, location:{href:'https://fixture.invalid/provider.html'}, URL,
  sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
  notify:msg=>messages.push(msg)
});
vm.runInContext(read('social-auth.js'),context);
const auth = context.window.MinutaSocialAuth;
const db = {auth:{
  linkIdentity:async ({provider})=>{assert.equal(provider,'custom:telegram');return {data:{}};},
  signInWithOAuth:async()=>{throw Error('wrong method');}
}};
const link = ()=>auth.start(db,'telegram','provider-link','provider.html?view=settings','primary');
for (const [id,linked,ok] of [['primary',true,true],['primary',false,false],['other',true,false]]) {
  await link();
  context.currentUser={id,identities:linked?[{provider:'custom:telegram'}]:[]};
  context.localSessionOnly=true;
  finish.runInContext(context);
  assert.equal(messages.length,0);
  assert.equal(auth.flow().userId,'primary');
  context.localSessionOnly=false;
  finish.runInContext(context);
  assert.equal(messages.length,1);
  assert.equal(messages.pop()==='Telegram привязан',ok);
  assert.equal(auth.flow(),null);
}
db.auth.linkIdentity=async()=>{throw Error('network');};
await assert.rejects(link,/network/);
assert.equal(auth.flow(),null);
const init = source.slice(source.indexOf('let recoveryMode, socialError;'),source.indexOf('\n}',source.indexOf('let recoveryMode, socialError;'))+2);
for (const [search,hash,expected] of [
  ['?social_auth=1','#error_code=identity_already_exists',false],
  ['?social_auth=1','#error_code=access_denied',false],
  ['','#error_code=otp_expired',true],
  ['?social_auth=1','#type=recovery',true],
  ['','',false]
]) {
  const recover = vm.runInNewContext(init+'\nrecoveryMode',{URLSearchParams,location:{search,hash}});
  assert.equal(recover,expected);
}
console.log('PASS verified return, missing identity, switched user, cached session, SDK rejection and recovery routing');

// Real signedIn handler and social helper. Only the dialog, SDK and navigation are synthetic.
const access = read('provider-telegram-access.js');
const begin = access.indexOf('  function signedIn() {');
const finishAt = access.indexOf('\n  }',begin);
assert.ok(begin>0 && finishAt>begin);
const signedIn = new vm.Script(access.slice(begin,finishAt+4)+'\nsignedIn();');
for (const scenario of ['normal','cancel','reset','token','account','new-attempt','new-during-check','new-then-error']) {
  const user = {id:'primary',email:'fixture@example.invalid'};
  const nav = [], started = Promise.withResolvers(), reply = Promise.withResolvers();
  const checking = Promise.withResolvers(), checked = Promise.withResolvers();
  let submit, token = 'fixture', owner = user, reads = 0;
  const dialog = {open:true,contains:()=>true,append(){}};
  const snapshot = ()=>({data:{session:{user:owner,access_token:token}}});
  Object.assign(context,{
    db,auth,currentUser:user,providerSessionTrust:'verified',sessionGeneration:1,
    sessionIsCurrent:(id,n)=>id===user.id && n===context.sessionGeneration,
    pending:{email:user.email,until:Date.now()+30000},dialog,
    panel(){},show(){},cancel(){},document:{createElement:()=>({setAttribute(){}})},
    button:(_,fn)=>{submit=fn;return {};}
  });
  context.location.assign=url=>nav.push(url);
  db.auth.getUser=async()=>({data:{user}});
  db.auth.getSession=async()=>{
    if (++reads===2 && scenario==='new-during-check') {checking.resolve();await checked.promise;}
    return snapshot();
  };
  db.auth.linkIdentity=async payload=>{started.resolve(payload);return reply.promise;};
  signedIn.runInContext(context);
  const pending = submit();
  const payload = await started.promise;
  assert.equal(payload.options.skipBrowserRedirect,true);
  assert.equal(payload.provider,'custom:telegram');
  if (scenario==='cancel') dialog.open=false;
  if (scenario==='reset') context.sessionGeneration++;
  if (scenario==='token') token='replaced';
  if (scenario==='account') owner={id:'other'};
  const newer = async()=>{
    db.auth.linkIdentity=async({options})=>{assert.equal(options.skipBrowserRedirect,undefined);return {data:{}};};
    await auth.start(db,'telegram','provider-link','provider.html?view=settings','new-owner');
  };
  if (scenario==='new-attempt' || scenario==='new-then-error') await newer();
  if (scenario==='new-then-error') reply.reject(Error('late error'));
  else reply.resolve({data:{url:'https://fixture.invalid/telegram'}});
  if (scenario==='new-during-check') {await checking.promise;await newer();checked.resolve();}
  await pending;
  assert.deepEqual(nav,scenario==='normal'?['https://fixture.invalid/telegram']:[],scenario);
  assert.equal(auth.flow()?.userId,scenario.startsWith('new-')?'new-owner':scenario==='normal'?'primary':undefined,scenario);
  auth.clearFlow();
}
console.log('PASS Telegram redirects: 8 cases including superseded attempts');
