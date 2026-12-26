const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(__dirname+'/app/src/main/assets/caller.js','utf8');
process.env.TZ = 'UTC';
const now = Date.now(), phone='79990000000';
const b = (delta,status='active',visit_status='')=>{
 const t = new Date(now+delta*60000).toISOString();
 return {booking_date:t.slice(0,10),booking_time:t.slice(11,19),status,visit_status,services:{name:'Test'}};
};
const button = {dataset:{}};
const ctx = {currentUser:{id:'a'},providerSessionTrust:'verified',providerVerifiedSessionExpiresAt:now+50000,
 document:{querySelector:s=>s==='#clientSearch'?{}:null,getElementById:()=>button},
 activeClientOrganizationId:'x',organizationController:{getActiveOrganization:()=>({id:'x'})},
 bookingUsesDemoData:()=>false, clientLabel:()=>({vip:true}),bookingOutcome:x=>x,serviceName:x=>x,
 buildClients:()=>[{phone,name:'Example',bookings:[b(-15,'active','completed'),b(2,'cancelled'),b(30),b(8),b(-3,'active','no_show')]}],
 clientNotes:new Map([[phone,'private']]),readNewBookingDraft:()=>null,openNewBookingSheet:()=>{},receiveNewBookingRecentCall:x=>ctx.called=x};
const run = vm.runInNewContext('('+source+')',ctx);
const opts={enabled:true,refresh:true,tags:true,visits:true,missed:true,next:true,last:true};
const data=run(opts), row=data.rows[phone];
assert.equal(row.tags,'VIP');
assert.equal(row.next.length,2);
assert.ok(row.next[0].time<row.next[1].time && row.last.time<now);
assert.equal(row.info,'Визитов: 1 · Неявок: 1');
assert.equal(run({enabled:false}).rows,undefined);
run(opts,{scope:'other',phone,book:true});
assert.equal(ctx.called,undefined);
run(opts,{scope:data.scope,phone,book:true});
assert.equal(ctx.called,phone);
ctx.activeClientOrganizationId='other';
assert.equal(run(opts),null);
ctx.currentUser=null;
assert.equal(run(opts),null);
console.log('PASS caller identity, isolation, history, counts, privacy, booking');
ctx.currentUser={id:'a'};
ctx.activeClientOrganizationId='x';
ctx.called=null;
ctx.notify=()=>{};
ctx.readNewBookingDraft=()=>({phone:'79990000001'});
assert.equal(run(opts,{scope:data.scope,phone,book:true}).blocked,true);
assert.equal(ctx.called,null);
ctx.providerVerifiedSessionExpiresAt=now-1000;
assert.equal(run(opts),null);
console.log('PASS draft protection and expired session');
