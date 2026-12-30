import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const day = {start:'2026-12-01',end:'2026-12-16'};
const next = {start:'2026-12-02',end:'2026-12-17'};
for (const file of ['provider.js','statistics-audit-provider.js']) {
  const text = readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r','');
  function fixture(){
    let now=1000;
    const queue=[];
    const rpc = (name,args)=>new Promise((resolve,reject)=>queue.push({name,args,resolve,reject}));
    const box={
      window:{},
      reportSessionKey:(...parts)=>parts.join(':'),reportOrganizationId:()=>'org',
      reportCanViewTeam:true,reportUsesScopedBookings:()=>true,currentUser:{id:'u'},sessionGeneration:1,
      navigator:{onLine:true},sessionIsCurrent:(user,g)=>user===box.currentUser.id&&g===box.sessionGeneration,
      db:{rpc},reportStatisticsRpc:rpc,Date:{now:()=>now},queue,advance:ms=>now+=ms,
      reportAvailabilityState:{},reportEventState:{},renders:0,shown:[],
      renderAnalytics(){box.renders++},renderReportEvents(rows){box.shown=Array.from(rows,x=>x.id)}
    };
    for(const name of ['loadReportAvailability','loadReportEvents']){
      const start=text.indexOf('async function '+name+'(');
      assert.ok(start>=0);
      vm.runInNewContext(text.slice(start,text.indexOf('\n}',start)+2),box);
    }
    return box;
  }
  for(const kind of ['availability','history']){
    const load=(b,range=day)=>kind==='availability'?b.loadReportAvailability(range,'all'):b.loadReportEvents(range);
    const success=n=>({data:{complete:true,completeness_version:2,available_minutes:n,events:[{id:n}]}});
    const result=b=>kind==='availability'?b.reportAvailabilityState.availableMinutes:b.shown[0];
    test(file+' '+kind+' does not start a request on every repaint after a rejected scope',async()=>{
      const b=fixture(),first=load(b);
      b.queue[0].resolve({error:{code:'S10_METRIC_UNAVAILABLE'}});
      await first;
      for(let i=0;i<80;i++)void load(b);
      assert.equal(b.queue.length,1);
      assert.ok(result(b)==null);
      b.advance(16000);
      const retry=load(b);
      assert.equal(b.queue.length,2);
      b.queue[1].resolve(success(17));await retry;
      assert.equal(result(b),17);
    });
    test(file+' '+kind+' never blocks a new period or accepts a late reply after A-B-A',async()=>{
      const b=fixture(),one=load(b),repeat=load(b),two=load(b,next),three=load(b);
      assert.equal(b.queue.length,3);
      b.queue[2].resolve(success(3));await three;
      b.queue[0].resolve(success(1));b.queue[1].resolve(success(2));
      await Promise.all([one,two,repeat]);
      assert.equal(result(b),3);
    });
    test(file+' '+kind+' recovers from transport exceptions without showing stale data',async()=>{
      const b=fixture(),first=load(b);
      b.queue[0].reject(new Error('offline'));await first;
      assert.ok(result(b)==null);
      const changed=load(b,next);
      assert.equal(b.queue.length,2);b.queue[1].resolve(success(24));await changed;
      assert.equal(result(b),24);
    });
    test(file+' '+kind+' ignores stale session data',async()=>{
      const b=fixture(),one=load(b);b.sessionGeneration++;
      b.queue[0].resolve(success(900));await one;
      assert.ok(result(b)==null);
    });
  }
}

for (const file of ['provider.js','statistics-audit-provider.js']) {
  test(file+' S27 failed read waits for retry, late response cannot replace a newer read of the same range', async()=>{
    const source=readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r','');
    const core=readFileSync(new URL('../provider.js',import.meta.url),'utf8').replaceAll('\r','');
    const fn=(text,key)=>{const j=text.indexOf(key);assert.ok(j>=0);return text.slice(j,text.indexOf('\n}',j)+2)};
    const queue=[];
    const rpc=(name,args)=>new Promise((resolve,reject)=>queue.push({name,args,resolve,reject}));
    const box=vm.createContext({
      reportSessionKey:(...parts)=>parts.join(':'),reportOrganizationId:()=>'org',
      reportCanViewTeam:true,currentUser:{id:'u'},sessionGeneration:1,sessionIsCurrent:()=>true,
      reportScopedBookingsState:{key:'',status:'idle',rows:[]},navigator:{onLine:true},bookingUsesDemoData:()=>false,
      reportDataQueryRange:r=>r,reportQueryWindows:r=>[r],reportStatisticsRpc:rpc,db:{rpc},
      reportRange:()=>day,previousReportRange:()=>null,reportForecastEnd:r=>r.end,reportPerformerFilter:'all',
      document:{body:{classList:{add(){},remove(){}}}},$:()=>null,renderAnalytics(){},notify(){}
    });
    vm.runInContext(fn(source,'async function loadReportScopedBookings(')+'\n'+fn(core,'function retryReportScopedBookings('),box);
    const read=(r=day)=>box.loadReportScopedBookings(r,'all');
    const failed=read();
    queue[0].reject(new Error('offline'));await failed;
    assert.equal(box.reportScopedBookingsState.status,'failed');
    void read();assert.equal(queue.length,1);
    box.retryReportScopedBookings();box.retryReportScopedBookings();
    assert.equal(queue.length,2);
    assert.equal(queue[1].args.p_start,day.start);
    queue[1].resolve({error:{code:'TEST'}});await new Promise(r=>setImmediate(r));
    assert.equal(box.reportScopedBookingsState.status,'failed');
    void read();assert.equal(queue.length,2);
    const reply=id=>({data:{bookings:[{id}],has_more:false}});
    const b=read(next);queue[2].resolve(reply(2));await b;
    const old=read(),other=read(next),fresh=read();
    queue[5].resolve(reply(3));await fresh;
    const selected=box.reportScopedBookingsState;
    queue[3].resolve(reply(1));queue[4].resolve({error:{code:'PGRST202'}});await Promise.all([old,other]);
    assert.equal(queue.length,6);
    assert.equal(box.reportScopedBookingsState,selected);
    assert.equal(selected.rows[0].id,3);
    box.navigator.onLine=false;
    await read(next);
    assert.equal(box.reportScopedBookingsState.status,'failed');
    box.navigator.onLine=true;
    const reconnected=read(next);queue[6].resolve(reply(4));await reconnected;
    assert.equal(box.reportScopedBookingsState.rows[0].id,4);
  });
}
test('S27 stale booking page cannot replace the new branch cache or its cursor',async()=>{
  const window={};
  vm.runInNewContext(readFileSync(new URL('../statistics-branch-scope.js',import.meta.url),'utf8'),{window});
  let release;
  const scope=window.MinutaStatisticsBranchScope.create({backendAccepted:true,getIdentity:()=>({userId:'actor',organizationId:'org',role:'owner'}),rpc:async(name,p)=>{
    const reply=id=>({data:{contract:'s10-branch-v1',source:'bookings',scope:{actor_id:'actor',organization_id:'org',role:'owner',start:p.p_start,end:p.p_end},available:true,data:{bookings:[{id}]},next_cursor:{offset:1000,rev:id}}});
    if(!release)return new Promise(r=>{release=()=>r(reply('old'))});
    return reply('fresh');
  }});
  const old=scope.read('bookings',day);
  await scope.read('bookings',next);await scope.read('bookings',day);
  release();await assert.rejects(old,/stale_branch_reply/);
  const stored=scope.cached('bookings',day);
  assert.equal(stored.data.bookings[0].id,'fresh');assert.equal(stored.cursor.server.rev,'fresh');
});
