import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../notification-center.js', import.meta.url), 'utf8');
function fixture() {
  const handlers = {}, fields = new Map(), downloads = [], notices = [];
  const $ = id => {
    if (!fields.has(id)) fields.set(id, { id:id.slice(1),value:'',dataset:{},isConnected:true,
      addEventListener(){}, closest(){ return null; },querySelectorAll(){ return []; } });
    return fields.get(id);
  };
  const button = $('#deliveryReportCsv');
  const workspace = { organization_id:'one', current_role:'owner', settings:{organization_id:'one', enabled:false},
    channels:[],endpoints:[],outbox:[{ id:'1',performer_id:'member',channel:'email',audience:'client',attempts:1,
      status:'failed',kind:'=PRIVATE',last_error:'PRIVATE',context:{client_name:'PRIVATE'},
      created_at:'2026-12-10T12:00:00Z' }] };
  const state = {actor:'user',generation:1,org:'one',role:'owner',workspace,requests:0};
  const window = {};
  const runtime = vm.createContext({ window, Blob,
    document:{addEventListener:(key,handler)=>{ handlers[key]=handler; }},
    sessionGeneration:1, sessionIsCurrent:(user,generation)=>state.actor===user && generation===state.generation,
    organizationController:{getActiveOrganization:()=>({id:state.org,current_role:state.role})},
    reportExportDownload:(blob,name)=>downloads.push({blob,name})
  });
  vm.runInContext(source,runtime);
  const controller=window.MinutaNotificationCenter.createController({$,escapeHtml:String,notify:m=>notices.push(m),
    requireWrites:()=>{throw Error('unexpected write')},db:{
      auth:{getUser:async()=>({data:{user:{id:state.identity || state.actor}}})},
      rpc:async(name,args)=>{
        assert.equal(name,'get_minuta_notification_workspace');assert.equal(args.p_organization,'one');state.requests++;
        if (state.hold) await state.hold;
        return {data:structuredClone(state.workspace)};
      }
    }});
  controller.bind();
  const click=selector=>handlers.click({target:{closest:s=>s===selector?button:null}});
  button.dataset.unifiedTab='deliveries';
  return {state,controller,downloads,button,notices,
    async setup(){await controller.setOrganization({id:'one'});await click('[data-unified-tab]')},
    download:()=>click('#deliveryReportCsv'),
    filter:async()=>{const el=$('#deliveryReportChannel');el.value='sms';await handlers.change({target:el})}};
}

test('double click rechecks once, writes CSV without private fields, only one download',async()=>{
  const f=fixture();await f.setup();
  await Promise.all([f.download(),f.download()]);
  assert.equal(f.state.requests,2);
  assert.equal(f.downloads.length,1);
  assert.equal(f.downloads[0].blob.type,'text/csv;charset=utf-8');
  const csv=await f.downloads[0].blob.text();
  assert.match(csv,/Email.*Уведомление.*ошибка/);
  assert.doesNotMatch(csv,/PRIVATE|=|member/);
  assert.equal(f.button.disabled,false);
});
for(const [reason,alter] of Object.entries({
  'identity':f=>{f.state.identity='other'},
  'user':f=>{f.state.actor='other'},
  'session':f=>{f.state.generation++},
  'organization':f=>{f.state.org='other'},
  'active role changed':f=>{f.state.role='specialist'},
  'closed':f=>{f.button.isConnected=false},
  'role':f=>{f.state.workspace.current_role='admin'},
  'reset':f=>f.controller.reset(),
  'changed selection':f=>f.filter(),
  'new row':f=>{f.state.workspace.outbox[0].id='2'},
  'missing rows':f=>{f.state.workspace.outbox=null},
  'lost permission':f=>{f.state.workspace.organization_id='other'},
  'other specialist':f=>{f.state.workspace.current_role='specialist'},
}))test('rejects stale or unauthorized CSV on '+reason,async()=>{
  const f=fixture();await f.setup();
  let resume;f.state.hold=new Promise(resolve=>{resume=resolve});
  if(reason==='identity')alter(f);
  const task=f.download();await new Promise(resolve=>setImmediate(resolve));
  if(reason!=='identity')await alter(f);
  resume();await task;
  assert.equal(f.downloads.length,0);
});
