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

// Authentication is provided by a synthetic in-memory account. No real users or services.
test('A newer saved goal is read without replacing a draft or unrelated preferences',async()=>{
  const src=core.slice(core.indexOf('async function refreshReportGoalsFromAccount('),core.indexOf('function reportGoals()'));
  const pref=amount=>({theme:'same',analytics_goals_by_scope:{org:{revenue_rub:amount}}});
  const account={id:'p',user_metadata:{provider_display_preferences:{updated_at:20,preferences:pref(345000)}}};
  const c=fixture({
    currentUser:{id:'p'},sessionGeneration:1,providerSessionTrust:'verified',reportDataSource:'own',navigator:{onLine:true},
    reportGoalsScopeKey:()=>c.scope,scope:'org',sessionIsCurrent:(user,generation)=>user===c.currentUser?.id&&generation===c.sessionGeneration,
    displayPreferences:pref(231000),displayPreferencesUpdatedAt:10,displayPreferencesPending:false,displayPreferencesSaveRevision:0,
    normalizeDisplayPreferencesRecord:x=>({preferences:x.preferences,updatedAt:x.updated_at}),
    displayPreferencesEqual:(a,b)=>JSON.stringify(a)===JSON.stringify(b),persistLocalDisplayPreferences:()=>c.saved++,
    reportGoalsDirty:()=>c.dirty,renderAnalytics:()=>c.drawn++,renderReportGoalsForm:()=>c.filled++,reportGoalsFormValues:()=>['345000'],
    $:k=>k==='#dashboard'?{dataset:{activeView:'analytics'}}:{open:c.open},dirty:false,open:true,saved:0,drawn:0,filled:0,
    db:{auth:{getUser:async()=>({data:{user:account}})}}
  });
  assert.match(src,/async function refreshReportGoalsFromAccount/);
  vm.runInContext(src,c);
  const read=()=>c.refreshReportGoalsFromAccount();
  c.dirty=true;await read();c.dirty=false;
  c.displayPreferencesPending=true;await read();c.displayPreferencesPending=false;
  c.reportDataSource='demo';await read();c.reportDataSource='own';
  c.providerSessionTrust='cached';await read();c.providerSessionTrust='verified';
  account.id='another';await read();account.id='p';
  account.user_metadata.provider_display_preferences.preferences.theme='other';await read();
  account.user_metadata.provider_display_preferences.preferences.theme='same';
  const pending=read();c.scope='another';await pending;c.scope='org';
  const late=read();c.sessionGeneration++;await late;
  const editing=read();c.dirty=true;await editing;c.dirty=false;
  const changed=read();c.displayPreferencesSaveRevision++;await changed;
  assert.equal(c.saved,0);
  assert.equal(c.displayPreferences.analytics_goals_by_scope.org.revenue_rub,231000);
  await read();await read();
  assert.equal(c.displayPreferences.analytics_goals_by_scope.org.revenue_rub,345000);
  assert.equal(c.displayPreferencesUpdatedAt,20);assert.deepEqual([c.saved,c.drawn,c.filled],[1,1,1]);
});

test('Export scope is unavailable during logout or an incomplete organization refresh',()=>{
  const a=optional.indexOf('    getScope:() =>'), b=optional.indexOf('    getSegments,',a);
  assert.ok(a>0&&b>a);
  let actor={id:'p'},org={id:'org',current_role:'owner'};
  const c=fixture({
    currentUser:actor,sessionGeneration:1,reportDataSource:'own',reportPerformerFilter:'all',
    reportOrganizationId:()=>org?.id||'',reportOrganization:()=>org,reportPerformerName:()=> 'Все',
    range:()=>({start:'2026-01-01',end:'2026-02-01'}),document:{querySelector:()=>null},
    reportUsesScopedBookings:()=>true,reportScopedBookingsState:{status:'ready'}
  });
  vm.runInContext(read('statistics-branch-scope.js'),c);
  c.MinutaStatisticsBranchRuntime=c.MinutaStatisticsBranchScope.create({backendAccepted:true,
    getIdentity:()=>({userId:c.currentUser?.id,organizationId:org?.id,role:org?.current_role})});
  const scope=vm.runInContext('({'+optional.slice(a,b)+'}).getScope',c);
  assert.equal(scope().status,'ready');
  org.current_role='';assert.equal(scope(),null);
  org=null;assert.equal(scope(),null);
  org={id:'org',current_role:'owner'};c.currentUser=null;assert.equal(scope(),null);
});

test('History and acquisition do not request a branch key while identity is incomplete',async()=>{
  const c=fixture({currentUser:{id:'p'},sessionGeneration:1,reportDataSource:'own',reportOrganizationId:()=>c.org,
    reportOrganization:()=>({current_role:c.role}),reportSessionKey(){throw Error('unexpected branch token')},
    MinutaStatisticsBranchRuntime:{enabled:true},renderReportEvents:rows=>assert.equal(rows.length,0),navigator:{onLine:true}});
  for (const name of ['loadReportEvents','loadReportUtmFunnel']){
    const start=optional.indexOf('async function '+name+'(');
    assert.ok(start>=0);
    vm.runInContext(optional.slice(start,optional.indexOf('\n}',start)+2),c);
    for(const [org,role,user] of [['','owner','p'],['org','','p'],['org','owner','']]){
      c.org=org;c.role=role;c.currentUser=user?{id:user}:null;
      await c[name]({start:'2026-01-01',end:'2026-02-01'});
    }
  }
});

test('Plan rounding preserves a half point and daily targets exclude days before a future period',()=>{
  const body=fn('renderReportCommandCenter');
  const start=body.indexOf('  const periodGoal =');
  const end=body.indexOf("  setReportText('#reportHeroUtilization'",start);
  assert.ok(start>=0 && end>start);
  const text={},c=fixture({businessTodayIso:()=>'2026-12-15',reportTodayIso:()=>'2026-12-15',goals:{revenue_rub:200000},
    money:String,setReportText:(k,v)=>{text[k]=v;}});
  vm.runInContext(['reportGoalForRange','reportRangeDays','reportForecastEnd'].map(n=>fn(n)).join('\n')+
    '\nfunction renderPlan(range,revenue){\n'+body.slice(start,end)+'\n}',c);
  c.renderPlan({period:'month',start:'2026-12-01',end:'2026-12-15'},205000);
  assert.equal(text['#reportPlanProgress'],'103%');
  c.renderPlan({period:'month',start:'2026-12-01',end:'2026-12-15'},40000);
  assert.equal(text['#reportPlanProgressNote'],'40000 из 200000 · нужно 10000/день');
  c.renderPlan({period:'custom',start:'2027-01-01',end:'2027-01-01'},0);
  assert.equal(text['#reportPlanProgressNote'],'0 из 6571 · нужно 6571/день');
  c.renderPlan({period:'custom',start:'2026-12-10',end:'2026-12-15'},0);
  assert.doesNotMatch(text['#reportPlanProgressNote'],/день|NaN|Infinity/);
});
