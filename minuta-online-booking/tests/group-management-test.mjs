import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const source=fs.readFileSync(new URL('../group-management.js',import.meta.url),'utf8');
const flush=()=>new Promise(setImmediate);let checks=0;
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
function fixture(){
 const values=new Map(),notices=[],calls=[],events={},scope={userId:'owner',organizationId:'org',role:'owner',generation:1};
 let override=()=>({error:{message:'lost'}}),reloads=0;
 const status={textContent:'',insertAdjacentHTML(){panel.retry=true;}},panel={retry:false,addEventListener:(name,fn)=>events[name]=fn,querySelector:s=>s==='[data-group-command-status]'?status:s==='[data-group-command-retry]'&&panel.retry?{}:null};
 const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const box={window:{},sessionStorage:storage,crypto:webcrypto,Intl,FormData:class{constructor(f){this.f=f;}get(n){return this.f.fields?.[n]||'';}}};vm.runInNewContext(source,box);
 const api=box.window.MinutaGroupManagement,controller=api.create({db:{rpc:async(name,params)=>{calls.push({name,params:structuredClone(params)});return override(name,params);}},escapeHtml:v=>String(v??'').replaceAll('<','&lt;').replaceAll('"','&quot;'),notify:m=>notices.push(m),requireWrites:()=>true,getScope:()=>scope,reload:async()=>reloads++});controller.bind(panel);
 const submit=(command,fields={},extra={})=>events.submit({preventDefault(){},target:{matches:()=>true,dataset:{groupCommand:command,participant:'p',version:'1',...extra},fields}});
 const retry=()=>events.click({target:{closest:()=>({})}});
 return{api,controller,scope,values,notices,calls,events,status,submit,retry,storage,override:fn=>override=fn,reloads:()=>reloads};
}
{
 const f=fixture();equal(f.api.amount('123,45'),12345);equal(f.api.amount('0.01'),1);
 for(const s of ['1,001','-1','1e3','1 000','0x10','999999999']){assert.throws(()=>f.api.amount(s));checks++;}
 f.submit('receipt',{amount:'12,34',account:'cash'});await flush();equal(f.calls.length,1);equal(f.reloads(),0);equal(f.values.size,1);
 f.override((name,p)=>({data:{organization_id:'org',request_id:p.p_request,participant_id:'p',source_id:'src',transaction_id:'txn',command:'receipt',amount_minor:1234}}));
 f.retry();await flush();equal(f.calls[1].params.p_request,f.calls[0].params.p_request);equal(f.reloads(),1);equal(f.values.size,0);
}
{
 const f=fixture();let release;f.override(()=>new Promise(r=>release=r));f.submit('terms',{amount:'10'});f.submit('terms',{amount:'20'});await flush();equal(f.calls.length,1);
 f.scope.organizationId='other';release({data:{}});await flush();equal(f.reloads(),0);equal(f.values.size,1);
}
{
 const f=fixture();f.override(()=>({error:{code:'40001',message:'group_terms_changed'}}));f.submit('receipt',{amount:'10',account:'cash'});await flush();equal(f.values.size,0);equal(f.reloads(),1);
}
{
 const f=fixture();f.storage.setItem=()=>{throw Error('quota');};f.submit('terms',{amount:'10'});await flush();equal(f.calls.length,0);
}
{
 const f=fixture();f.override(()=>({data:{organization_id:'wrong',source_id:'src'}}));f.submit('terms',{amount:'10'});await flush();equal(f.values.size,1);equal(f.reloads(),0);
 f.scope.role='specialist';equal(f.controller.event({status:'cancelled',participants:[]},{group_tools:{available:true,can_manage:true}}),'');
 equal(f.controller.header({events:[],group_tools:{available:true,can_manage:false,delivery_enabled:false}}).includes('начислено'),false);
}
console.log('PASS '+checks+' group management amount/request/storage/scope/replay checks');
