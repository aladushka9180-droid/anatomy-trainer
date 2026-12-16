// Called from the in-memory journal fixture. Two JS contexts share SQL, not delivery attempts.
const vm=require('node:vm');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {webcrypto}=require('node:crypto');
const source=fs.readFileSync(require('node:path').join(__dirname,'../report-export-provider.js'),'utf8');
module.exports=async({org,owner,as,first,count,eq})=>{
  const baseline=await count();
  function tab(previous=new Map()){
    const store=new Map(previous),state={downloads:0,prepared:0,messages:[],calls:[],store};
    const scope={userId:owner,organizationId:org,generation:1,source:'own',performer:'all',locationId:'all',
      segment:'all',start:'2026-03-01',end:'2026-03-31'};
    state.period='last31';
    const context={Blob,TextEncoder,crypto:webcrypto,window:{},document:{querySelector:()=>null},
      notify:text=>state.messages.push(text),sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
      getScope:()=>({...scope,period:state.period}),sameScope:s=>s.period===state.period,reportExportFilename:()=> 'synthetic.csv',
      reportExportDownload:()=>{state.downloads++;if(state.clickError)throw Error('uncertain');},
      prepare:async()=>{
        state.prepared++;
        if(state.hold)await state.hold;
        if(state.error)throw Error('failed build');
        return {headers:['test'],rows:[[1]],range:{}};
      },
      db:{
        auth:{getUser:async()=>{if(state.deny){state.deny=false;throw Error('temporarily unavailable');}return {data:{user:{id:owner}}};}},
        rpc:async(name,p)=>{
          if(name==='get_minuta_workspace')return {data:{organizations:[{id:org,current_role:'owner',status:'active'}]}};
          assert.equal(name,'record_minuta_report_file');
          const values=['organization','request','start','end','performer','location','segment','phone_mode','format','result','attempt'].map(k=>p['p_'+k]);
          state.calls.push(p);
          const data=(await as(owner,()=>first('select public.record_minuta_report_file($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) r',values))).r;
          if(p.p_result==='prepared'&&state.waitPrepared) {
            const wait=state.waitPrepared;state.waitPrepared=null;state.blocked=true;await wait;
          }
          if(p.p_result==='prepared'&&state.lose>0){state.lose--;throw Error('response lost after commit');}
          if(p.p_result==='prepared'&&state.lastAuth){state.deny=true;state.lastAuth=false;}
          return {data};
        }
      }
    };
    vm.createContext(context);
    vm.runInContext(source+'\nreportExportScope=getScope;reportExportScopeCurrent=sameScope;reportExportPreparedData=prepare;',context);
    state.submit=()=>vm.runInContext("exportBookingsCsv('masked')",context);
    return state;
  }
  const a=tab();let release;
  a.hold=new Promise(resolve=>{release=resolve;});
  const firstCall=a.submit();
  for(let n=0;n<200&&!a.prepared;n++)await new Promise(r=>setTimeout(r,5));
  eq(a.prepared,1);
  const b=tab(a.store);b.error=true;
  try {
    await b.submit();
    eq(b.calls[0].p_request,a.calls[0].p_request);
    eq(b.calls[0].p_attempt!==a.calls[0].p_attempt,true);
    eq(b.prepared,0);eq(b.calls.length,1);eq(b.downloads,0);
  } finally {release();}
  await firstCall;
  eq(a.downloads,1);eq(await count(),baseline+1);
  const same=tab();let resume;
  same.waitPrepared=new Promise(resolve=>{resume=resolve;});
  const prior=same.submit();
  for(let n=0;n<200&&!same.blocked;n++)await new Promise(r=>setTimeout(r,5));
  eq(same.blocked,true);
  try {
    same.period='custom';
    await same.submit();
    eq(same.calls.length,2);eq(same.downloads,0);eq(same.prepared,1);
  } finally {same.period='last31';resume();await prior;}
  eq(same.downloads,1);eq(await count(),baseline+2);
  await same.submit();eq(same.downloads,2);eq(await count(),baseline+3);
  for(const [key,value] of [['lose',2],['lastAuth',true]]){
    const t=tab(),initial=await count();t[key]=value;
    await t.submit();eq(t.downloads,0);eq(await count(),initial+1);
    eq(t.store.size,1);eq([...t.store.values()].includes(t.calls[0].p_attempt),false);
    await t.submit();eq(t.downloads,1);eq(t.store.size,0);
    eq(new Set(t.calls.map(p=>p.p_request)).size,1);eq(new Set(t.calls.map(p=>p.p_attempt)).size,1);
    eq(await count(),initial+1);
  }
  const failed=tab();failed.error=true;await failed.submit();eq(failed.downloads,0);
  eq(failed.calls.map(p=>p.p_result),['requested','failed']);eq(failed.store.size,0);
  const click=tab();click.clickError=true;await click.submit();
  eq(click.downloads,1);eq(click.store.size,0);eq(click.calls.length,2);
  eq(click.messages.some(s=>s.includes('не подтверждено')),true);
};
