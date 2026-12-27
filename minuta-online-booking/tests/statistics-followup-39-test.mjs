// Synthetic source-level regression cases. Run node --test tests/statistics-followup-39-test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../' + name, import.meta.url),'utf8').replace(/\r/g,'');
const core = read('provider.js');
const optional = read('statistics-audit-provider.js');
function fn(name, src=core) {
  const i = src.indexOf('\nfunction '+name+'(');
  assert.ok(i>=0, name);
  const e = src.indexOf('\n',i+1);
  return src.slice(i+1,src[e-1]==='}'?e:src.indexOf('\n}',e)+2);
}
function fixture(options={}) {
  const c=vm.createContext({Date, ...options});
  c.window=c;
  vm.runInContext(read('report-reconciliation.js')+'\n'+
    'localIsoDate parseLocalIsoDate reportQueryWindows reportCompletedItems reportReceivedAmount reportRevenue reportEffectivePerformerId'.split(' ').map(n=>fn(n)).join('\n'), c);
  return c;
}

test('A long report keeps a one-day tail across the daylight saving boundary',()=>{
  const previous=process.env.TZ;
  try {
    for (const zone of ['Europe/Berlin','America/New_York','Europe/Samara']) {
      process.env.TZ=zone;
      const c=fixture();
      const windows = c.reportQueryWindows({start:'2015-11-15',end:'2025-09-24'});
      assert.deepEqual(Array.from(windows, w=>[w.start,w.end]),[
        ['2015-11-15','2025-09-23'],['2025-09-24','2025-09-24']
      ],zone);
      assert.equal(c.reportQueryWindows({start:'2015-11-15',end:'2025-09-23'}).length,1);
      assert.equal(c.reportQueryWindows({start:'2024-02-29',end:'2024-02-28'}).length,0);
    }
  } finally {if(previous===undefined) delete process.env.TZ; else process.env.TZ=previous}
});

function journal(team) {
  const day='2024-02-19', range={start:day,end:day};
  const sample=(id,location_id)=>({id,location_id,booking_date:day,booking_time:'10:00',duration_minutes:60,
    status:'confirmed',organization_id:'org',performer_id:'p',outcome:{visit_status:'scheduled'}});
  const a=sample('a','A'),b=sample('b','B'),old={...sample('old',null),is_imported_history:true,outcome:{visit_status:'completed',payment_method:'imported'}};
  const c=fixture({
    currentUser:{id:'p'},sessionGeneration:1,reportCanViewTeam:team,reportPerformerFilter:'all',
    reportDataSource:'own',reportOrganizationId:()=> 'org',reportRange:()=>range, bookingUsesDemoData:()=>false,
    businessTodayIso:()=>day, bookingOutcome:v=>v.outcome, bookingIsCompleted:()=>true,
    allBookings:[a,b], importedBookingHistory:[old], importedHistoryForBookingView:()=>[old],
    reportScopedBookingsState:{status:'ready',rows:[a],key:'A-1'},
    isScheduleBlock:()=>false,BOOKING_RENDER_PAGE_SIZE:100,notify(){},$:()=>null,
    setFilter(k){c.currentFilter=k},setJournalMode(){},updateBookingQueryTools(){},setProviderView(){}
  });
  vm.runInContext(read('statistics-branch-scope.js')+'\n'+
    'reportUsesScopedBookings reportBranchImportedHistory reportSessionKey reportBookings'.split(' ').map(n=>fn(n,optional)).join('\n')+'\n'+
    'reportDrilldownScope bookingSourceItems filteredBookings bookingStatusClass bookingMatchesAnalyticsScope applyBookingQuery openReportBookings handleReportAction minutesFromTime'.split(' ').map(n=>fn(n)).join('\n'),c);
  const branch=c.MinutaStatisticsBranchRuntime=c.MinutaStatisticsBranchScope.create({backendAccepted:true,
    getIdentity:()=>({userId:'p',role:team?'owner':'staff',organizationId:'org',sessionGeneration:c.sessionGeneration})});
  branch.setLocation('A');
  const ids=()=>Array.from(c.applyBookingQuery(c.filteredBookings()),v=>v.id);
  return {c,a,b,branch,ids};
}
for(const team of [false,true]){
  const role=team?'team':'specialist';
  test(role+' pending shortcut respects branch, completion and stale responses',()=>{
    const {c,a,b,ids,branch}=journal(team);
    c.handleReportAction('pending');
    assert.deepEqual(ids(),['a']);
    a.outcome={visit_status:'completed',payment_method:'cash',amount_rub:1200};
    assert.deepEqual(ids(),[]);
    c.reportScopedBookingsState={status:'loading',key:'A-2',rows:[]};
    assert.deepEqual(ids(),[]);
    branch.setLocation('B');
    c.reportScopedBookingsState={status:'ready',key:'B-1',rows:[b]};
    assert.deepEqual(ids(),[]);
  });
  test(role+' chart, visit summary and map exclude another location and unassigned import',()=>{
    const {c,ids,branch}=journal(team);
    const scope=c.reportDrilldownScope();
    for(const extra of [{},{performer:'all'},{analytics:'heatmap',weekday:0,timeFrom:600,timeTo:720}]){
      c.openReportBookings({scope:{...scope,...extra}});
      assert.deepEqual(ids(),['a']);
    }
    branch.setLocation('B');branch.setLocation('A');
    assert.deepEqual(ids(),[]);
  });
}

test('A selected employee stays selected until the staff filter or organization changes',()=>{
  const {c,a,ids}=journal(true);
  c.reportScopedBookingsState.rows.push({...a,id:'colleague',performer_id:'q'});
  c.reportPerformerFilter='p';
  c.openReportBookings();
  assert.deepEqual(ids(),['a']);
  assert.ok(Object.isFrozen(c.bookingAnalyticsScope.reportContext));
  c.reportPerformerFilter='q';
  assert.deepEqual(ids(),[]);
  c.openReportBookings();
  assert.deepEqual(ids(),['colleague']);
  c.reportOrganizationId=()=> 'other';
  assert.deepEqual(ids(),[]);
});

test('An unfiltered journal and the demo journal retain their own data sources',()=>{
  const {c,a}=journal(false);
  c.bookingAnalyticsScope=null;
  assert.deepEqual(Array.from(c.bookingSourceItems(),x=>x.id).sort(),['a','b','old']);
  c.reportDataSource='demo';
  c.bookingUsesDemoData=()=>true;
  c.prepareDemoBookingContext=()=>{};
  c.reportScopedBookingsState.rows=[{...a,id:'demo'}];
  c.openReportBookings();
  assert.deepEqual(Array.from(c.bookingSourceItems(),x=>x.id),['demo']);
});

test('Unknown prior payments cannot manufacture growth or change the three nonfinancial comparisons',()=>{
  const nodes={};
  for(const name of ['Comparison','ComparisonRevenue','ComparisonVisits','ComparisonClients','ComparisonOnline','RevenueTrend','HeroRevenueTrend','Insight'])nodes['#report'+name]={};
  const c=fixture({$:s=>nodes[s],bookingOutcome:v=>v.outcome,money:String,reportDateText:String,reportVisitWord:String,escapeHtml:String,
    setReportText:(s,v)=>{if(nodes[s])nodes[s].textContent=v},previousReportRange:()=>({start:'2024-01-01',end:'2024-01-31'}),
    reportBookings:()=>c.prior,reportClientMetrics:()=>({uniqueClients:40}),reportSourceMetrics:()=>({online:40})});
  const render=fn('renderAnalytics'), hero=fn('renderReportCommandCenter');
  const part=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert.ok(i>=0&&j>i);return s.slice(i,j)};
  const summary=part(render,'  const previousRange = previousReportRange(range);',"  setReportText('#reportUniqueClients'");
  const trend=part(hero,"  setReportText('#reportHeroRevenueTrend'",'  const periodGoal =');
  const note=render.slice(render.indexOf("  const insight = $('#reportInsight');"),render.indexOf('\n  }',render.indexOf("  const insight = $('#reportInsight');"))+4);
  vm.runInContext(fn('setReportTrend')+'\n'+fn('setReportComparison')+'\nfunction calculate(){const range={},completed=Array(49),revenue=98000,clients={uniqueClients:49},sources={online:49},pending=[],debt=0,unknownPaymentCount=0,knownPaymentCount=49,paymentCoverageSufficient=true;'+summary+note+';{'+trend+'}}',c);
  for(const [count,known,allowed] of [[49,39,false],[5,4,true],[49,49,true],[200,159,false],[49,0,false]]){
    c.prior=Array.from({length:count},(_,i)=>({status:'confirmed',outcome:{visit_status:'completed',payment_method:i<known?'cash':'imported',amount_rub:2000}}));
    c.calculate();
    assert.equal(nodes['#reportComparison'].hidden,false);
    assert.ok(nodes['#reportComparisonVisits'].textContent.length>0);
    assert.match(nodes['#reportComparisonClients'].textContent,/^\+9 /);
    assert.match(nodes['#reportComparisonOnline'].textContent,/^\+9 /);
    assert.equal(nodes['#reportComparisonRevenue'].textContent==='Сравнение недоступно',!allowed);
    if(!allowed){
      assert.equal(nodes['#reportComparisonRevenue'].className,'');
      assert.doesNotMatch(nodes['#reportHeroRevenueTrend'].textContent,/к прошлому периоду/);
      assert.doesNotMatch(nodes['#reportInsight'].innerHTML,/больше|меньше/);
    }
  }
});

test('Pending button inside the insight clears stale search and keeps the report range',()=>{
  const {c,a,ids}=journal(false);
  c.bookingAnalyticsScope=null;
  c.bookingSearchQuery='unrelated'; c.bookingStatusFilter='all'; c.bookingSourceFilter='all'; c.bookingAnalyticsFilter='';
  c.allBookings.push({...a,id:'previous',booking_date:'2024-02-18'});
  const i=core.indexOf('  if (openPendingBookings) {'), j=core.indexOf('  if (reportPeriodButton) {',i);
  assert.ok(i>=0 && j>i);
  vm.runInContext('const openPendingBookings=true;'+core.slice(i,j),c);
  assert.equal(c.bookingSearchQuery,'');
  assert.deepEqual(ids(),['a']);
});
