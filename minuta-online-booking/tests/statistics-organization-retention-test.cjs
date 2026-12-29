const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const dir=process.argv[2]||path.resolve(__dirname,'..');
const read=n=>fs.readFileSync(path.join(dir,n),'utf8').replace(/\r/g,'');
const provider=read('provider.js'),stats=read('statistics-audit-provider.js');
const fn=(source,n)=>{let i=source.indexOf('function '+n+'(');assert.ok(i>=0,n);return source.slice(i,source.indexOf('\n}',i)+2)};
const cases=[];
for(const lazy of [false,true])for(const by of ['phone','account'])for(const variant of ['none','foreign','same','cancelled','miss','foreignImport','ownImport','scoped']){
 const branch={enabled:false,locationId:''};
 const current={id:'a',client_phone:'70000000001',client_name:'Пример',organization_id:'A',performer_id:'one',booking_date:'2026-03-10',booking_time:'09:00:00',booking_outcomes:{visit_status:'completed'},status:'confirmed',...(by==='account'?{client_account_id:'u1'}:{})};
 const before={...current,id:'b',organization_id:['foreign','foreignImport','scoped'].includes(variant)?'B':'A',booking_date:'2026-02-20',status:variant==='cancelled'?'cancelled':'confirmed',booking_outcomes:{visit_status:variant==='miss'?'no_show':'completed'}};
 const imported=variant.endsWith('Import');
 const ctx={organizationController:{getActiveOrganization:()=>({id:'A',public_slug:'org-a'})},activeClientOrganizationId:'A',REPORT_DEMO_SLUG:'minuta-demo-statistics',SCHEDULE_BLOCK_PHONE:'0000000000',window:{MinutaStatisticsBranchRuntime:branch},bookingOutcomes:new Map(),reportDataSource:'own',reportCanViewTeam:variant==='scoped',reportScopedBookingsState:{status:'ready',rows:[current]},reportPerformerFilter:'all',allBookings:variant==='none'||imported?[current]:[before,current],importedClients:[],importedBookingHistory:imported?[{...before,is_imported_history:true}]:[]};
 vm.runInNewContext(['reportOwnOrganization','reportOrganization','reportOrganizationId','normalizePhone','buildClients','isScheduleBlock','bookingOutcome','clientCompletedVisits','reportCompletedItems','reportClientIdentity','reportUsesScopedBookings','reportBookings','reportClientMetrics'].map(n=>fn(provider,n)).join('\n'),ctx);
 if(lazy)vm.runInNewContext(['reportUsesScopedBookings','reportHistoryBookings','reportBranchImportedHistory','reportBookings','reportClientMetrics'].map(n=>fn(stats,n)).join('\n'),ctx);
 const range={start:'2026-03-01',end:'2026-03-31'},card=ctx.buildClients(false),count=ctx.clientCompletedVisits(card[0]).length;
 const visits=ctx.reportCompletedItems(ctx.reportBookings(range)),metrics=ctx.reportClientMetrics(visits,range);
 assert.equal(card.length,1);assert.equal(count,['same','ownImport'].includes(variant)?2:1);assert.equal(visits.length,1);assert.equal(visits[0].id,'a');assert.equal(metrics.uniqueClients,1);
 cases.push({lazy,by,variant,count,newClients:metrics.newClients,returning:metrics.returningClients,agrees:metrics.returningClients===Number(count===2)});
}
const bad=cases.filter(x=>!x.agrees);
console.log('controls',cases.length-bad.length,'disagree',bad.length, bad.map(x=>[x.lazy,x.by,x.variant]));
assert.equal(bad.length,0,'Prior visits from another organization must not make a client returning');
console.log('PASS 32 isolated cases across core and extension, phone/account, ordinary/imported, completed/cancelled/missed/scoped');
