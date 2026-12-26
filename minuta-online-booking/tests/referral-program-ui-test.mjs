import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const context=vm.createContext({window:{}});
vm.runInContext(readFileSync(new URL('../referral-program-v208.js',import.meta.url),'utf8'),context);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(allowed=true){
 let scope={organizationId:'orgA',userId:'owner',generation:1,role:'owner'},resolveWrite;
 const nodes=[],calls=[];
 const doc={createElement(tag){const n={tag,children:[],listeners:{},attributes:{},value:'',checked:false,open:false,
   append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[];this.append(...items);this.value='';},
   setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,v){this.listeners[k]=v;},remove(){this.removed=true;}};
   if(tag==='select')Object.defineProperty(n,'value',{get(){return this.chosen??this.children[0]?.value??''},set(v){this.chosen=v||undefined}});
   nodes.push(n);return n;}};
 const container=doc.createElement('div');container.ownerDocument=doc;
 const db={async rpc(name,params){calls.push({name,params});if(name==='get_minuta_referrals_v208')return{data:{organization_id:scope.organizationId,enabled:true,revision:1,referrals:[]}};return new Promise(resolve=>resolveWrite=resolve);}};
 const c=context.window.MinutaReferrals.createController({db,container,getScope:()=>scope,requireWrites:()=>allowed,notify(){}});
 const clients=[{id:'one',client_name:'Synthetic first'},{id:'two',client_name:'Synthetic second'}];c.setContext(clients);
 return{c,nodes,calls,scope:v=>scope=v,clients,finish:v=>resolveWrite(v),button:text=>nodes.find(n=>n.tag==='button'&&n.textContent===text),panel:nodes.find(n=>n.tag==='details'),async load(){this.panel.open=true;this.panel.listeners.toggle();await tick();}};
}
{
 const f=fixture();assert.equal(f.calls.length,0);await f.load();
 f.button('Получить код').listeners.click();f.button('Получить код').listeners.click();assert.equal(f.calls.length,2);
 f.scope({organizationId:'orgB',userId:'other',generation:2,role:'owner'});f.c.setContext(f.clients);
 f.finish({data:{organization_id:'orgA',client_account_id:'one',code:'ABCDEF123456'}});await tick();
 const code=f.nodes.find(n=>n.attributes['aria-label']==='Код приглашения');assert.equal(code.value,'');
}
{
 const f=fixture();await f.load();f.button('Получить код').listeners.click();f.finish({error:{message:'network'}});await tick();
 assert.equal(f.button('Повторить последнее действие').hidden,false);
 f.nodes.filter(n=>n.tag==='select')[0].value='two';f.button('Получить код').listeners.click();assert.equal(f.calls.length,2,'Unknown intent cannot be replaced even by a synthetic click');
 f.button('Повторить последнее действие').listeners.click();assert.equal(f.calls.length,3);assert.equal(f.calls[2].params.p_client_account,'one');
 f.finish({data:{organization_id:'orgA',client_account_id:'one',code:'ABCDEF123456'}});await tick();assert.equal(f.button('Повторить последнее действие').hidden,true);
}
{
 const f=fixture();await f.load();f.button('Получить код').listeners.click();f.finish({data:{organization_id:'orgB',client_account_id:'one',code:'ABCDEF123456'}});await tick();assert.equal(f.button('Повторить последнее действие').hidden,false);
 f.c.destroy();assert.equal(f.panel.removed,true);
}
{
 const f=fixture(false);await f.load();f.button('Получить код').listeners.click();assert.equal(f.calls.length,1,'Write availability false must not issue a code');
}
console.log('Referral UI lazy read, exact unknown retry, actor change and receipt checks PASS');
