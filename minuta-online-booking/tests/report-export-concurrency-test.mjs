import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(process.argv[2] || new URL('../report-export-provider.js', import.meta.url), 'utf8');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise, resolve}; };
const tick = async predicate => { for (let i=0; i<100 && !predicate(); i++) await Promise.resolve(); assert.ok(predicate(), 'expected async stage'); };
function harness() {
  const state = {generation:1, org:'org-a', user:'user-a', allowed:true, prepared:0, authCalls:0, downloads:[], workers:[], gates:[]};
  const label = {textContent:'Excel'};
  const button = {disabled:false, querySelector:()=>label};
  const context = {
    Blob, window:{Worker:true, Blob:true, URL:true}, document:{querySelector:()=>null},
    notify(){if(state.notifyThrows)throw Error('synthetic notification failure');}, $:()=>button, setTimeout:()=>1, clearTimeout(){},
    reportExportFilename:(_,format)=>'synthetic.'+format,
    reportExportSheets:data=>[data], reportProfessionalWorkbook:()=>new Blob(['synthetic workbook']),
    reportExportDownload:(blob,name)=>state.downloads.push({blob,name}),
    Worker:class {constructor(){state.workers.push(this);} postMessage(){} terminate(){this.terminated=true;}}
  };
  vm.createContext(context); vm.runInContext(source, context);
  context.testScope=()=>({source:'demo', generation:state.generation, organizationId:state.org, userId:state.user, start:'2026-12-01', end:'2026-12-16'});
  context.testConsent=()=>true;
  context.testAuthorize=async scope=>{ state.authCalls++; const gate=state.gates.shift(); if(gate) await gate.promise; return state.allowed && scope.generation===state.generation && scope.userId===state.user && scope.organizationId===state.org; };
  context.testPrepare=async()=>{state.prepared++; if(state.failPrepare){state.failPrepare=false;throw Error('synthetic unavailable');} return {range:{},headers:['Count'],rows:[[1]]};};
  vm.runInContext('reportExportScope=testScope; reportExportFullConsent=testConsent; reportExportAuthorized=testAuthorize; reportExportPreparedData=testPrepare;', context);
  return {state, button, label, context, run:code=>vm.runInContext(code,context)};
}
const results=[];
async function check(name, run) {try {await run();results.push({name,pass:true});}catch(error){results.push({name,pass:false,error:error.message});}}

for (const name of ['exportBookingsCsv','exportBookingsXlsx']) {
  await check(name+' deduplicates during authorization and allows later request',async()=>{
    const h=harness(),gate=deferred();h.state.gates.push(gate);
    const a=h.run(`${name}('masked')`), b=h.run(`${name}('masked')`);
    await tick(()=>h.state.authCalls>0);gate.resolve();await Promise.all([a,b]);
    assert.equal(h.state.prepared,1);assert.equal(h.state.downloads.length,1);
    await h.run(`${name}('masked')`);assert.equal(h.state.downloads.length,2);
  });
}
await check('background and direct XLSX are one pending request',async()=>{
  const h=harness(),gate=deferred();h.state.gates.push(gate);
  const a=h.run("exportBookingsXlsxInBackground('masked')"), b=h.run("exportBookingsXlsx('masked')");
  gate.resolve();await tick(()=>h.state.workers.length===1);
  h.state.workers[0].onmessage({data:{blob:new Blob(['synthetic result'])}});await Promise.all([a,b]);
  assert.equal(h.state.prepared,1);assert.equal(h.state.downloads.length,1);assert.equal(h.button.disabled,false);
});
await check('worker error produces one fallback download',async()=>{
  const h=harness();const a=h.run("exportBookingsXlsxInBackground('masked')"),b=h.run("exportBookingsXlsxInBackground('masked')");
  await tick(()=>h.state.workers.length>0);assert.equal(h.state.workers.length,1);
  h.state.workers[0].onerror({error:Error('synthetic worker failure')});await Promise.all([a,b]);
  assert.equal(h.state.downloads.length,1);assert.equal(h.state.prepared,1);
});
await check('a notification error after download never enters workbook fallback',async()=>{
  const h=harness();h.state.notifyThrows=true;
  const task=h.run("exportBookingsXlsxInBackground('masked')");
  const rejection=assert.rejects(task,/synthetic notification failure/);
  await tick(()=>h.state.workers.length===1);
  h.state.workers[0].onmessage({data:{blob:new Blob(['synthetic result'])}});await rejection;
  assert.equal(h.state.downloads.length,1);assert.equal(h.button.disabled,false);assert.equal(h.label.textContent,'Excel');
});
for (const first of [0,1]) for (const disabled of [false,true])
await check(`shared button remains busy until both choices finish: order${first}, initial${disabled}`,async()=>{
  const h=harness();h.button.disabled=disabled;
  const tasks=[h.run("exportBookingsXlsxInBackground('masked')"),h.run("exportBookingsXlsxInBackground('none')")];
  await tick(()=>h.state.workers.length===2);
  h.state.workers[first].onmessage({data:{blob:new Blob(['first'])}});await tasks[first];
  assert.equal(h.button.disabled,true);assert.equal(h.label.textContent,'Готовим…');
  h.state.workers[1-first].onmessage({data:{blob:new Blob(['last'])}});await tasks[1-first];
  assert.equal(h.button.disabled,disabled);assert.equal(h.label.textContent,'Excel');assert.equal(h.state.downloads.length,2);
});
await check('without Worker two matching clicks download once',async()=>{
  const h=harness();h.context.window.Worker=false;
  await Promise.all([h.run("exportBookingsXlsxInBackground('masked')"),h.run("exportBookingsXlsxInBackground('masked')")]);
  assert.equal(h.state.prepared,1);assert.equal(h.state.downloads.length,1);
});
await check('CSV and XLSX remain independent explicit choices',async()=>{
  const h=harness();await Promise.all([h.run("exportBookingsCsv('masked')"),h.run("exportBookingsXlsx('masked')")]);
  assert.deepEqual(h.state.downloads.map(x=>x.name).sort(),['synthetic.csv','synthetic.xlsx']);
});
await check('privacy choices never share a pending payload',async()=>{
  const h=harness();await Promise.all([h.run("exportBookingsCsv('none')"),h.run("exportBookingsCsv('masked')")]);
  assert.equal(h.state.prepared,2);assert.equal(h.state.downloads.length,2);
});
await check('failed preparation releases request for explicit retry',async()=>{
  const h=harness();h.state.failPrepare=true;await h.run("exportBookingsCsv('masked')");assert.equal(h.state.downloads.length,0);
  await h.run("exportBookingsCsv('masked')");assert.equal(h.state.downloads.length,1);
});
await check('account change neither reuses nor downloads stale pending request',async()=>{
  const h=harness(),gate=deferred();h.state.gates.push(gate);const a=h.run("exportBookingsCsv('masked')");await tick(()=>h.state.authCalls===1);
  h.state.generation++;h.state.user='user-b';h.state.org='org-b';
  await h.run("exportBookingsCsv('masked')");gate.resolve();await a;
  assert.equal(h.state.prepared,1);assert.equal(h.state.downloads.length,1);
});
await check('a deferred start keeps the session from the original click',async()=>{
  const h=harness();const pending=h.run("exportBookingsCsv('masked')");
  h.state.generation++;h.state.user='user-b';h.state.org='org-b';
  await pending;assert.equal(h.state.prepared,0);assert.equal(h.state.downloads.length,0);
  await h.run("exportBookingsCsv('masked')");assert.equal(h.state.downloads.length,1);
});
await check('PDF deduplicates authorization and releases after denial',async()=>{
  const h=harness(),gate=deferred();h.state.allowed=false;h.state.gates.push(gate);
  const a=h.run('exportBookingsPdf()'),b=h.run('exportBookingsPdf()');gate.resolve();await Promise.all([a,b]);
  assert.equal(h.state.authCalls,1);assert.equal(h.state.downloads.length,0);
  await h.run('exportBookingsPdf()');assert.equal(h.state.authCalls,2);
});
console.log(JSON.stringify({passed:results.filter(x=>x.pass).length,total:results.length,failures:results.filter(x=>!x.pass)},null,2));
if(results.some(x=>!x.pass))process.exitCode=1;
