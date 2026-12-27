import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const context=vm.createContext({window:{},URL,crypto:{randomUUID:()=> '10000000-0000-4000-8000-000000000001'}});
const winListeners=[];
context.window.addEventListener=(type,fn)=>{if(type==='message')winListeners.push(fn);};
context.window.removeEventListener=(type,fn)=>{if(type==='message'){const index=winListeners.indexOf(fn);if(index>=0)winListeners.splice(index,1);}};
const fireWin=(data,source)=>{for(const fn of [...winListeners])fn({data,source});};
for(const file of ['journal-app-frames.js','journal-apps-ui.js'])vm.runInContext(readFileSync(new URL('../'+file,import.meta.url),'utf8'),context);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(allowed=true,read=null,confirm=async()=>true){
 let scope={organizationId:'A',userId:'owner',generation:1,role:'owner'},finish;
 const nodes=[],calls=[];
 const doc={createElement(tag){const n={tag,children:[],listeners:{},attributes:{},value:'',checked:false,open:false,
   append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},
   setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,v){this.listeners[k]=v;},remove(){this.removed=true;}};
   nodes.push(n);return n;}};
 const container=doc.createElement('div');container.ownerDocument=doc;
 const db={async rpc(name,params){calls.push({name,params});if(name==='get_minuta_journal_apps_v209'&&read)return read();if(name==='get_minuta_journal_apps_v209')return{data:{organization_id:scope.organizationId,can_manage:true,apps:[]}};return new Promise(resolve=>finish=resolve);}};
 const manager=context.window.MinutaJournalAppsUI.createManager({db,container,getScope:()=>scope,requireWrites:()=>allowed,requestConfirmation:confirm});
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

function slotFixture(appsFor,tag='journal',options={}){
 let scope={organizationId:'A',userId:'owner',generation:1,role:'owner'};
 const calls=[],invokes=[];
 const doc={createElement(name){const n={tag:name,children:[],listeners:{},attributes:{},value:'',checked:false,open:false,hidden:false,style:{},textContent:'',
   append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},
   setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,v){this.listeners[k]=v;},remove(){this.removed=true;},
   querySelectorAll(){return [];}};
   n.ownerDocument=doc;return n;}};
 const container=doc.createElement('div');
 const db={async rpc(name,params){calls.push({name,params});if(name!=='get_minuta_journal_apps_v209')throw Error('Unexpected RPC '+name);const value=appsFor(scope.organizationId);return value&&value.error?value:{data:value};}};
 if(options.functions)db.functions={invoke(name,init){invokes.push({name,init});return options.functions(name,init);}};
 const controller=context.window.MinutaJournalAppsUI.createSlot({db,container,getScope:()=>scope,slot:tag});
 const panel=container.children[0],list=panel.children.find(n=>n.tag==='div'),status=panel.children.find(n=>n.attributes.role==='status');
 return{controller,panel,list,status,calls,invokes,scope:v=>scope=v};
}
const appRow=(id,slots,enabled=true)=>({id,title:'Тест '+id,url:'https://'+id+'.invalid/app',origin:'https://'+id+'.invalid',slots,enabled});
{
 // Empty organization: the slot bar stays hidden; the scope is probed once.
 const s=slotFixture(org=>({organization_id:org,can_manage:true,apps:[]}));
 assert.equal(s.panel.hidden,true,'slot bar starts hidden');
 s.controller.setContext();await tick();
 assert.equal(s.calls.length,1);assert.equal(s.calls[0].params.p_organization,'A');assert.deepEqual(Object.keys(s.calls[0].params),['p_organization']);
 assert.equal(s.panel.hidden,true,'no enabled apps keeps the bar hidden');
 assert.equal(s.status.textContent,'','hidden bar shows no empty note');
 s.controller.setContext();await tick();assert.equal(s.calls.length,1,'same scope does not re-read');
 s.controller.destroy();assert.equal(s.panel.removed,true);
}
{
 // Enabled app in the journal slot: bar appears collapsed; expanding mounts the app card.
 const s=slotFixture(org=>({organization_id:org,can_manage:true,apps:[appRow('journal-app',['journal'])]}));
 s.controller.setContext();await tick();
 assert.equal(s.panel.hidden,false,'enabled journal app reveals the bar');
 assert.equal(s.panel.open,false,'the bar appears collapsed');
 assert.equal(s.list.children.length,0,'collapsed bar does not mount the app');
 s.panel.open=true;s.panel.listeners.toggle();await tick();
 assert.equal(s.list.children.length,1);assert.equal(s.list.children[0].tag,'section');
 assert.equal(s.list.children[0].children[0].textContent,'Тест journal-app');
 assert.equal(s.status.textContent,'','connected apps show no empty note');
}
{
 // Slot separation and disabled apps.
 const bookingOnly=org=>({organization_id:org,can_manage:true,apps:[appRow('booking-app',['booking'])]});
 const j=slotFixture(bookingOnly,'journal');j.controller.setContext();await tick();assert.equal(j.panel.hidden,true,'booking-only app does not reveal the journal bar');
 const b=slotFixture(bookingOnly,'booking');b.controller.setContext();await tick();assert.equal(b.panel.hidden,false,'booking slot reveals its enabled app');
 const off=slotFixture(org=>({organization_id:org,can_manage:true,apps:[appRow('off-app',['journal'],false)]}));off.controller.setContext();await tick();assert.equal(off.panel.hidden,true,'disabled app keeps the bar hidden');
}
{
 // Scope switch: another organization's apps reveal the bar, an empty one hides it again.
 const s=slotFixture(org=>({organization_id:org,can_manage:true,apps:org==='B'?[appRow('b-app',['journal'])]:[]}));
 s.controller.setContext();await tick();assert.equal(s.panel.hidden,true);
 s.scope({organizationId:'B',userId:'owner',generation:1,role:'owner'});s.controller.setContext();await tick();assert.equal(s.panel.hidden,false,'apps of the next organization reveal the bar');
 s.scope({organizationId:'A',userId:'owner',generation:1,role:'owner'});s.controller.setContext();await tick();assert.equal(s.panel.hidden,true,'empty organization hides the bar again');
}
{
 // Read failure while hidden: no phantom bar and no error text.
 const s=slotFixture(()=>({error:{message:'transport'}}));s.controller.setContext();await tick();assert.equal(s.panel.hidden,true);assert.equal(s.status.textContent,'');
}
{
 // Read failure while the bar is open: the error note stays inside the open bar.
 let fail=false;
 const s=slotFixture(org=>fail?{error:{message:'transport'}}:{organization_id:org,can_manage:true,apps:[appRow('open-app',['journal'])]});
 s.controller.setContext();await tick();s.panel.open=true;s.panel.listeners.toggle();await tick();
 fail=true;s.panel.children.find(n=>n.tag==='button').listeners.click();await tick();
 assert.equal(s.panel.hidden,false);assert.equal(s.status.textContent,'Приложения не загрузились. Повторите обновление.');
}
{
 // Saving an application in settings refreshes the slot without a page reload.
 let apps=[];
 const nodes=[];
 const doc={createElement(tag){const n={tag,children:[],listeners:{},attributes:{},value:'',checked:false,open:false,hidden:false,style:{},textContent:'',append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,v){this.listeners[k]=v;},remove(){this.removed=true;},querySelectorAll(){return[];}};n.ownerDocument=doc;nodes.push(n);return n;}};
 const container=doc.createElement('div');
 const scope={organizationId:'A',userId:'owner',generation:1,role:'owner'};
 const db={async rpc(name,p){
   if(name==='get_minuta_journal_apps_v209')return{data:{organization_id:'A',can_manage:true,apps}};
   if(name==='save_minuta_journal_app_v209'){apps=[{id:p.p_app,title:p.p_title,url:p.p_url,origin:new URL(p.p_url).origin,slots:[...p.p_slots],enabled:p.p_enabled,revision:1}];return{data:{id:p.p_app,organization_id:'A',revision:1}};}
   throw Error('Unexpected RPC '+name);
 }};
 const manager=context.window.MinutaJournalAppsUI.createManager({db,container,getScope:()=>scope,requireWrites:()=>true,requestConfirmation:async()=>true});
 const slot=context.window.MinutaJournalAppsUI.createSlot({db,container,getScope:()=>scope,slot:'journal'});
 manager.setContext();slot.setContext();await tick();
 const slotPanel=container.children.find(n=>n.tag==='details'&&n.attributes.class.includes('journal-apps-slot'));
 const managerPanel=container.children.find(n=>n.tag==='details'&&n!==slotPanel);
 assert.equal(slotPanel.hidden,true);
 managerPanel.open=true;managerPanel.listeners.toggle();await tick();
 const inputs=nodes.filter(n=>n.tag==='input');
 inputs.find(n=>!n.attributes.type).value='Synthetic app';
 inputs.find(n=>n.attributes.type==='url').value='https://example.invalid/app';
 inputs.filter(n=>n.attributes.type==='checkbox')[2].checked=true;
 await nodes.find(n=>n.tag==='form').listeners.submit({preventDefault(){}});
 for(let i=0;i<5;i++)await tick();
 assert.equal(apps.length,1,'app saved');
 assert.equal(slotPanel.hidden,false,'saving an enabled app reveals the slot bar');
 manager.destroy();slot.destroy();
}
console.log('Journal apps slot visibility (hidden without enabled apps, shown with them, refreshed on save) PASS');
{
 // Explicit in-app event from the mounted iframe is relayed to the trusted function; open and load send nothing.
 const EVENT='11111111-1111-4111-8111-111111111111';
 const s=slotFixture(org=>({organization_id:org,can_manage:true,apps:[appRow('journal-app',['journal'])]}),'journal',{functions:()=>Promise.resolve({data:{ok:true}})});
 assert.equal(winListeners.length,0);
 s.controller.setContext();await tick();
 s.panel.open=true;s.panel.listeners.toggle();await tick();
 const section=s.list.children[0],openButton=section.children[1];openButton.listeners.click();
 const frame=section.children.at(-1);assert.equal(frame.tag,'iframe');
 const child={tag:'child-window'};frame.contentWindow=child;
 frame.listeners.load?.();
 assert.equal(s.invokes.length,0,'mounting, opening and loading the iframe send no event');
 assert.equal(winListeners.length,1,'slot attaches one message listener for the mounted app');
 fireWin({type:'minuta-journal-app-event',eventId:EVENT,kind:'use'},child);
 assert.equal(s.invokes.length,1);
 assert.equal(s.invokes[0].name,'journal-app-events');
 assert.deepEqual({...s.invokes[0].init.body},{appId:'journal-app',eventId:EVENT,kind:'use'});
 fireWin({type:'minuta-journal-app-event',eventId:EVENT,kind:'use'},child);
 assert.equal(s.invokes.length,1,'repeated event id is relayed once');
 const FOREIGN='44444444-4444-4444-8444-444444444444';
 fireWin({type:'minuta-journal-app-event',eventId:FOREIGN,kind:'use'},{});
 fireWin({type:'minuta-journal-app-event',eventId:FOREIGN,kind:'install'},child);
 assert.equal(s.invokes.length,1,'foreign source and install kind are not relayed');
 fireWin({type:'minuta-journal-app-event',eventId:'22222222-2222-4222-8222-222222222222',kind:'error'},child);
 assert.equal(s.invokes.length,2);assert.equal(s.invokes[1].init.body.kind,'error');
 s.controller.destroy();assert.equal(winListeners.length,0,'destroy removes the slot listener');
}
{
 // A failing relay never surfaces to the user; a db without functions attaches no listener.
 const EVENT='33333333-3333-4333-8333-333333333333';
 const s=slotFixture(org=>({organization_id:org,can_manage:true,apps:[appRow('journal-app',['journal'])]}),'journal',{functions:()=>Promise.reject(new Error('offline'))});
 s.controller.setContext();await tick();s.panel.open=true;s.panel.listeners.toggle();await tick();
 const section=s.list.children[0];section.children[1].listeners.click();const child={};section.children.at(-1).contentWindow=child;
 fireWin({type:'minuta-journal-app-event',eventId:EVENT,kind:'use'},child);await tick();
 assert.equal(s.invokes.length,1);assert.equal(s.status.textContent,'');
 s.controller.destroy();
 const plain=slotFixture(org=>({organization_id:org,can_manage:true,apps:[appRow('plain-app',['journal'])]}));
 plain.controller.setContext();await tick();plain.panel.open=true;plain.panel.listeners.toggle();await tick();
 plain.list.children[0].children[1].listeners.click();
 assert.equal(winListeners.length,0,'without db.functions no listener is attached');
 plain.controller.destroy();
}
console.log('Journal apps event relay (explicit use/error only, approved app id, dedupe, failure isolation, teardown) PASS');

{
 let revision=1,fail=false,accept=false;
 const app={...appRow('app',['journal'],false),id:'10000000-0000-4000-8000-000000000001'};
 const read=()=>fail?{error:{code:'42501'}}:{data:{organization_id:'A',can_manage:true,apps:[{...app,revision}]}};
 const f=fixture(true,read,async()=>accept);await f.load();
 const edit=()=>f.nodes.filter(n=>n.textContent==='Изменить').at(-1);
 const title=f.nodes.find(n=>n.tag==='input'&&!n.attributes.type);
 const reload=async()=>{f.button('Обновить список').listeners.click();await tick();};
 const submit=()=>f.form.listeners.submit({preventDefault(){}});
 edit().listeners.click();title.value='Local draft';
 await submit();assert.equal(edit().disabled,true);
 f.finish({error:{code:'40001'}});await tick();
 assert.equal(title.disabled,true);
 revision=2;await reload();assert.equal(title.value,'Local draft');
 await submit();assert.equal(f.calls.length,3,'Conflict cancellation must not write');
 accept=true;await submit();assert.equal(f.calls[3].params.p_revision,2);
 assert.equal(f.calls[3].params.p_title,'Local draft');
 fail=true;f.finish({data:{organization_id:'A',id:app.id,revision:3}});await tick();
 assert.equal(edit().disabled,true);assert.equal(title.disabled,true);
 assert.match(f.nodes.find(n=>n.attributes.role==='status').textContent,/сохранено.*устарел/);
 await submit();assert.equal(f.calls.length,5);
 fail=false;revision=3;await reload();assert.equal(edit().disabled,false);
 edit().listeners.click();title.value='Keep me';fail=true;await reload();
 assert.equal(edit().disabled,true);assert.equal(title.disabled,true);
 fail=false;await reload();assert.equal(title.value,'Keep me');assert.equal(title.disabled,false);
 f.manager.destroy();
}
