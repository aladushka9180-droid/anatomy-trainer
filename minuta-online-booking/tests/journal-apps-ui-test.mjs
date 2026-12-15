import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const context=vm.createContext({window:{},URL,crypto:{randomUUID:()=> '10000000-0000-4000-8000-000000000001'}});
for(const file of ['journal-app-frames.js','journal-apps-ui.js'])vm.runInContext(readFileSync(new URL('../'+file,import.meta.url),'utf8'),context);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(allowed=true){
 let scope={organizationId:'A',userId:'owner',generation:1,role:'owner'},finish;
 const nodes=[],calls=[];
 const doc={createElement(tag){const n={tag,children:[],listeners:{},attributes:{},value:'',checked:false,open:false,
   append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},
   setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,v){this.listeners[k]=v;},remove(){this.removed=true;}};
   nodes.push(n);return n;}};
 const container=doc.createElement('div');container.ownerDocument=doc;
 const db={async rpc(name,params){calls.push({name,params});if(name==='get_minuta_journal_apps_v209')return{data:{organization_id:scope.organizationId,can_manage:true,apps:[]}};return new Promise(resolve=>finish=resolve);}};
 const manager=context.window.MinutaJournalAppsUI.createManager({db,container,getScope:()=>scope,requireWrites:()=>allowed,async requestConfirmation(){return true;}});
 manager.setContext();
 return{manager,nodes,calls,finish:v=>finish(v),scope:v=>scope=v,panel:nodes.find(n=>n.tag==='details'),form:nodes.find(n=>n.tag==='form'),button:text=>nodes.find(n=>n.tag==='button'&&n.textContent===text),async load(){this.panel.open=true;this.panel.listeners.toggle();await tick();}};
}
{
 const f=fixture();assert.equal(f.calls.length,0);await f.load();
 const inputs=f.nodes.filter(n=>n.tag==='input');inputs.find(n=>!n.attributes.type).value='Synthetic app';inputs.find(n=>n.attributes.type==='url').value='https://example.invalid/app';
 await f.form.listeners.submit({preventDefault(){}});assert.equal(f.calls.length,2);
 f.finish({error:{message:'transport'}});await tick();
 const retry=f.button('Повторить сохранение');assert.equal(retry.hidden,false);
 inputs.find(n=>n.attributes.type==='url').value='https://other.invalid/app';
 await f.form.listeners.submit({preventDefault(){}});assert.equal(f.calls.length,2,'Unknown write may not be replaced');
 retry.listeners.click();assert.equal(f.calls.length,3);assert.equal(f.calls[2].params.p_url,'https://example.invalid/app');
 f.scope({organizationId:'B',userId:'other',generation:2,role:'owner'});f.manager.setContext();
 f.finish({data:{id:f.calls[2].params.p_app,revision:1}});await tick();
 assert.equal(f.calls.length,4,'Only the new scope read may run after an old write resolves');
 f.manager.destroy();assert.equal(f.panel.removed,true);
}
{
 const f=fixture(false);await f.load();const inputs=f.nodes.filter(n=>n.tag==='input');inputs.find(n=>!n.attributes.type).value='Synthetic app';inputs.find(n=>n.attributes.type==='url').value='https://example.invalid/app';
 await f.form.listeners.submit({preventDefault(){}});assert.equal(f.calls.length,1,'Write availability false must not send a registration');
}
console.log('Application registration lazy read, exact retry and scope invalidation PASS');

