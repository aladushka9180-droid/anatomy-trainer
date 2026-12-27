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
