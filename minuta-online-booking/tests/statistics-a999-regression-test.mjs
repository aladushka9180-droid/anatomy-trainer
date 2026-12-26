// Run with node --test tests/statistics-a999-regression-test.mjs from minuta-online-booking.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const provider = read('provider.js');
const extension = read('statistics-audit-provider.js');

function body(name, source = provider) {
  const index = source.indexOf('\nfunction ' + name + '(');
  assert.notEqual(index, -1, name);
  const line = source.indexOf('\n', index + 1);
  return source.slice(index + 1, source[line - 1] === '}' ? line : source.indexOf('\n}', line) + 2);
}

function fixture(names, options = {}) {
  const ctx = vm.createContext({
    Date, Intl, escapeHtml:String, reportDateText:String, money:String, requestAnimationFrame() {},
    reportCanViewTeam:false, reportSessionKey:()=>'local', reportUsesScopedBookings:() => false, bookingOutcome:item => item.outcome,
    bookingAnalyticsFilter:'', reportDataSource:'own', scheduleRows:[], daysOff:[],
    setReportText() {}, $:() => null, ...options
  });
  ctx.window = ctx;
  vm.runInContext(names.split(' ').map(name => body(name)).join('\n'), ctx);
  return ctx;
}

test('S01 only admit an index and comparison with at least four in five known payments', () => {
  for (const fn of ['renderReportCommandCenter', 'renderAnalytics']) {
    const expression = body(fn).match(/const paymentCoverageSufficient = ([^;]+);/)[1];
    for (const [n, k, expected] of [[0,0,true], [4,3,false], [5,4,true], [49,39,false], [200,159,false], [200,160,true]]) {
      const actual = vm.runInNewContext(expression, {
        completed:{length:n}, knownPaymentCount:k, paymentCoverage:n ? Math.round(100*k/n) : null
      });
      assert.equal(actual, expected, fn + ' ' + k + '/' + n);
    }
  }
});

test('S02 daily and heatmap minutes count overlapping closures only once in both implementations', () => {
  const range = { start:'2024-02-12', end:'2024-02-12' };
  for (const source of [provider, extension]) {
    const ctx = fixture('minutesFromTime localIsoDate parseLocalIsoDate reportRangeDays', {
      scheduleRows:Array.from({length:7}, (_, i) => ({
        weekday:i+1, start_time:'09:00', end_time:'17:00', break_enabled:true, break_start:'13:00', break_end:'14:00'
      })),
      daysOff:[{date:range.start, start_time:'13:30', end_time:'14:30'}]
    });
    if (provider.includes('function reportOpenMinutes(')) vm.runInContext(body('reportOpenMinutes'), ctx);
    vm.runInContext(body('reportAvailableScheduleMinutes', source) + '\n' + body('reportHeatmapAvailability', source), ctx);
    assert.equal(ctx.reportAvailableScheduleMinutes(range), 390);
    assert.equal(ctx.reportHeatmapAvailability(range, [{from:720,to:840}]).minutes[0][0], 60);
    ctx.daysOff.push({...ctx.daysOff[0]});
    assert.equal(ctx.reportAvailableScheduleMinutes(range), 390);
    ctx.daysOff.push({date:range.start, all_day:true});
    assert.equal(ctx.reportAvailableScheduleMinutes(range), 0);
    ctx.scheduleRows.pop();
    assert.equal(ctx.reportAvailableScheduleMinutes(range), null);
  }
});

test('S03 seven local dates keep seven separate values over spring DST', () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const chart = {};
    const ctx = fixture('localIsoDate parseLocalIsoDate reportTrendMarkup', {
      $:s => s === '#reportRevenueChart' ? chart : null, reportReceivedAmount:b => b.amount,
      MinutaReportReconciliation:{paymentUnknown:() => false}
    });
    const dates = Array.from({length:7}, (_, i) => '2024-03-' + String(i+8).padStart(2, '0'));
    ctx.reportTrendMarkup(dates.map((booking_date, i) => ({booking_date, amount:i+1})), {start:dates[0], end:dates.at(-1)});
    const buckets = [...chart.innerHTML.matchAll(/data-report-start="([^"]+)" data-report-end="([^"]+)"[^>]+data-report-value="(\d+)"/g)];
    assert.deepEqual(buckets.map(m => m.slice(1)), dates.map((date, i) => [date,date,String(i+1)]));
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('S04 demand covers early and late visits and the end of a long session', () => {
  const holder = { setAttribute() {} };
  const ctx = fixture('minutesFromTime timeFromMinutes localIsoDate parseLocalIsoDate reportHeatmapIntensity reportHeatmapScale renderReportHeatmap', {
    $:s => s === '#reportHeatmap' ? holder : null, reportHeatmapAvailability:() => null,
    reportHours:String, seriesBookingCountLabel:String
  });
  const day = '2024-02-12';
  const bands = rows => {
    ctx.renderReportHeatmap(rows.map(([booking_time,duration_minutes]) => ({booking_time,duration_minutes,booking_date:day})), {start:day,end:day});
    return [...holder.innerHTML.matchAll(/data-report-heatmap-from="(\d+)"/g)].map(m => Number(m[1]));
  };
  assert.deepEqual(bands([['01:00',60],['21:00',60]]), [0,1200]);
  assert.deepEqual(bands([['19:30',270]]), [1080,1200,1320]);
});

test('S05 service drilldown respects session identity, outcome, time, and organization', () => {
  const ctx = fixture('bookingMatchesAnalyticsScope applyBookingQuery', {
    bookingSession:b => b.entries, serviceName:String, isScheduleBlock:b => !!b.block, currentFilter:'all',
    bookingStatusFilter:'all', bookingSourceFilter:'all', bookingSearchQuery:'Массаж', bookingDisplayNote:b => b.note,
    bookingAnalyticsScope:{start:'2024-02-01',end:'2024-02-29',organization:'org',source:'own',serviceKey:'service:a'}
  });
  const row = {booking_date:'2024-02-12', organization_id:'org', outcome:{visit_status:'completed'}, entries:[{title:'Массаж',service_id:'a'}]};
  const other = { ...row, entries:[{title:'Массаж',service_id:'b'}] };
  const addon = { ...other, entries:[...other.entries, {title:'Старое имя',service_id:'a'}] };
  const legacy = {...row, entries:[{title:'Массаж'}]};
  const items = [row, other, addon, legacy, {...row, status:'cancelled'}, {...row, outcome:{visit_status:'scheduled'}},
    {...row, organization_id:'other'}, {...row, entries:[], note:'Массаж'}, {...row, booking_date:'2023-12-20'}];
  assert.deepEqual(ctx.applyBookingQuery(items), [row,addon]);
  ctx.bookingAnalyticsScope.serviceKey = 'title:массаж';
  assert.deepEqual(ctx.applyBookingQuery(items), [legacy]);
  ctx.bookingAnalyticsScope = null;
  assert.deepEqual(ctx.applyBookingQuery(items), items);
});

test('S06 ledger dates reuse a formatter and follow zone switches even after a rejected zone', () => {
  let calls = 0;
  const ctx = fixture('parseLocalIsoDate', {Intl:{DateTimeFormat:class extends Intl.DateTimeFormat {
    constructor(...args) { super(...args); calls++; }
  }}});
  vm.runInContext(read('finance-center-provider.js'), ctx);
  const rows = Array.from({length:100}, (_,i) => ({id:String(i),occurred_at:'2024-02-01T21:30:00Z',operation_type:'visit_service',
    financial_postings:[{amount_minor:100,side:'debit',financial_accounts:{account_class:'asset',account_type:'bank'}}]}));
  const amount = timezone => ctx.MinutaFinanceProvider.projectCashLedger(rows, {bounds:{start:'2024-02-02',end:'2024-02-02'},timezone}).receivedMinor;
  assert.equal(amount('Europe/Samara'),10000);
  assert.equal(amount('UTC'),0);
  assert.throws(() => amount('Not/AZone'), RangeError);
  assert.equal(amount('UTC'),0);
  assert.equal(amount('Europe/Samara'),10000);
  assert.ok(calls < 20, 'formatters per batch: ' + calls);
});

test('S07 blank and leap dates need no per-cell formatter', () => {
  let calls = 0;
  const ctx = fixture('localIsoDate parseLocalIsoDate reportExportDate', {Intl:{DateTimeFormat:class extends Intl.DateTimeFormat {
    constructor(...args) { super(...args); calls++; }
  }}});
  assert.equal(ctx.reportExportDate(''), '');
  for (let i=0;i<100;i++) assert.equal(ctx.reportExportDate('2024-02-29'), '29.02.2024');
  assert.ok(calls <= 1);
});

test('S08 report outcomes and booking sources retain their filters without changing the regular journal', () => {
  const items = ['completed','scheduled','scheduled','no_show','scheduled','scheduled'].map((visit_status,id) => ({
    id, booking_date:'2024-02-20', outcome:{visit_status}, status:id===5 ? 'cancelled' : 'confirmed', block:id===4
  }));
  const ctx = fixture('reportDrilldownScope openReportBookings filteredBookings bookingMatchesAnalyticsScope applyBookingQuery', {
    reportRange:() => ({start:'2024-02-01',end:'2024-02-29'}), reportOrganizationId:() => 'org',
    businessTodayIso:() => '2024-02-20', bookingSourceItems:() => items, bookingUsesDemoData:() => false,
    BOOKING_RENDER_PAGE_SIZE:100, setJournalMode() {}, updateBookingQueryTools() {}, setProviderView() {},
    setFilter(value) { ctx.currentFilter = value; }, isScheduleBlock:b => b.block, bookingIsCompleted:b => b.id === 2,
    reportBookingSource:() => 'manual'
  });
  const i = provider.indexOf('  if (reportBookingSourceButton) openReportBookings');
  const j = provider.indexOf('  if (reportViewButton)', i);
  assert.ok(i >= 0 && j > i);
  vm.runInContext('function tap(reportOutcomeButton,reportBookingSourceButton){' + provider.slice(i,j) + '}', ctx);
  const ids = () => ctx.applyBookingQuery(ctx.filteredBookings()).map(b => b.id);
  ctx.tap({dataset:{reportOutcome:'upcoming', reportStatus:'all', reportFilter:'upcoming'}}, null);
  assert.deepEqual(ids(),[1]);
  ctx.bookingAnalyticsScope = null;
  assert.deepEqual(ids(),[0,1,2,3,4]);
  ctx.tap(null,{dataset:{reportBookingSource:'manual'}});
  assert.deepEqual(ids(),[0,1,2,3,5]);
});

test('S01 money comparison clears stale style and delta while preserving visits, clients and online', () => {
  const nodes = {};
  for (const name of ['Comparison','ComparisonRevenue','ComparisonVisits','ComparisonClients','ComparisonOnline','RevenueTrend']) {
    nodes['#report'+name] = {className:'is-negative', textContent:'−20%', hidden:false};
  }
  const ctx = fixture('setReportComparison setReportTrend', {$:s => nodes[s]});
  const render = body('renderAnalytics');
  const i = render.indexOf("  setReportText('#reportComparisonCaption'");
  const j = render.indexOf("  setReportText('#reportUniqueClients'",i);
  assert.ok(i >= 0 && j > i);
  const coverage = render.match(/const paymentCoverageSufficient = [^;]+;/)[0];
  vm.runInContext('function show(knownPaymentCount){const completed=Array(49), previousCompleted=Array(49), revenue=knownPaymentCount*2000, previousRevenue=98000, hasPreviousData=true, previousRange=null, clients={uniqueClients:45},previousClients={uniqueClients:40},sources={online:20},previousSources={online:25};'+coverage+render.slice(i,j)+'}',ctx);
  const other = () => ['Visits','Clients','Online'].map(k => nodes['#reportComparison'+k].textContent);
  ctx.show(40);
  const good = other();
  assert.deepEqual(good,['0 · 0%','+5 · +13%','−5 · −20%']);
  assert.equal(nodes['#reportComparisonRevenue'].className, 'is-negative');
  ctx.show(39);
  assert.equal(nodes['#reportComparison'].hidden,false);
  assert.deepEqual(other(),good);
  for(const id of ['#reportComparisonRevenue','#reportRevenueTrend']) {
    assert.equal(nodes[id].textContent,'Сравнение недоступно');
    assert.equal(nodes[id].className,'');
  }
  ctx.show(49);
  assert.equal(nodes['#reportComparisonRevenue'].textContent,'0 · 0%');
});

for (const team of [false,true]) test('S05/S08 selected branch stays exact for '+(team?'team':'specialist')+' and rejects stale results', () => {
  const b = {booking_date:'2024-02-20', booking_time:'08:00', organization_id:'org', outcome:{visit_status:'completed'},status:'confirmed'};
  const A={...b,id:'A1',location_id:'A'}, B={...b,id:'B1',location_id:'B'}, imported={...b,id:'old',is_imported_history:true};
  const ctx = fixture('reportDrilldownScope openReportBookings bookingSourceItems bookingStatusClass filteredBookings bookingMatchesAnalyticsScope applyBookingQuery', {
    reportRange:() => ({start:'2024-02-01',end:'2024-02-29'}), reportOrganizationId:() => 'org',
    reportCanViewTeam:team, reportPerformerFilter:'all', sessionGeneration:3,currentUser:{id:'staff'},
    businessTodayIso:() => '2024-02-20', bookingUsesDemoData:() => false, bookingSession:() => [{service_id:'a',title:'Массаж'}],
    importedBookingHistory:[imported], importedHistoryForBookingView:() => [imported], allBookings:[A,B],
    reportScopedBookingsState:{key:'ready-A',status:'ready',rows:[A]}, BOOKING_RENDER_PAGE_SIZE:100,
    setJournalMode() {}, updateBookingQueryTools() {}, setProviderView() {}, setFilter(value) { ctx.currentFilter=value; },
    isScheduleBlock:() => false, reportBookingSource:() => 'manual',serviceName:String,bookingDisplayNote:()=>''
  });
  vm.runInContext(read('statistics-branch-scope.js')+'\n'+['reportUsesScopedBookings','reportBranchImportedHistory','reportBookings','reportSessionKey'].map(n=>body(n,extension)).join('\n'),ctx);
  const runtime = ctx.MinutaStatisticsBranchRuntime = ctx.MinutaStatisticsBranchScope.create({
    backendAccepted:true, getIdentity:() => ({userId:'staff',organizationId:'org',role:team?'owner':'staff',sessionGeneration:ctx.sessionGeneration})
  });
  runtime.setLocation('A');
  const i=provider.indexOf('  if (reportServiceRow) openReportBookings'), j=provider.indexOf('  if (reportViewButton)',i);
  assert.ok(i>=0 && j>i);
  vm.runInContext('function tap(reportServiceRow,reportOutcomeButton,reportBookingSourceButton){'+provider.slice(i,j)+'}',ctx);
  const ids = () => Array.from(ctx.applyBookingQuery(ctx.filteredBookings()), v=>v.id);
  const taps = [
    () => ctx.tap({dataset:{reportService:'Массаж',reportServiceKey:'service:a'}}),
    () => ctx.tap(null,{dataset:{reportOutcome:'completed',reportStatus:'visited',reportFilter:'all'}}),
    () => ctx.tap(null,null,{dataset:{reportBookingSource:'manual'}})
  ];
  for(const tap of taps){
    ctx.reportScopedBookingsState={status:'ready',key:'ready-A',rows:[A]};
    assert.deepEqual(Array.from(ctx.reportBookings(),v=>v.id),['A1']);
    tap();
    assert.deepEqual(ids(),['A1']);
    assert.ok(Object.isFrozen(ctx.bookingAnalyticsScope));
    ctx.reportScopedBookingsState={status:'loading',key:'ready-A',rows:[]};
    assert.deepEqual(ids(),[]);
    ctx.reportScopedBookingsState={status:'ready',key:'late-B',rows:[B]};
    assert.deepEqual(ids(),[]);
    ctx.reportScopedBookingsState={status:'ready',key:'ready-A',rows:[B]};
    assert.deepEqual(ids(),[]);
    ctx.reportScopedBookingsState={status:'ready',key:'ready-A',rows:[A]};
    runtime.setLocation('B');
    assert.deepEqual(ids(),[]);
    runtime.setLocation('A');
    assert.deepEqual(ids(),[]);
    tap();
    assert.deepEqual(ids(),['A1']);
    ctx.sessionGeneration++;
    assert.deepEqual(ids(),[]);
  }
  runtime.setLocation(null);
  ctx.reportScopedBookingsState={status:'ready',key:'all',rows:[A,B]};
  taps[1]();
  assert.deepEqual(ids().sort(),['A1','B1','old']);
  ctx.bookingAnalyticsScope=null;
  assert.deepEqual(ids().sort(),['A1','B1','old']);
});

test('S07 export dates stay calendar dates across a device timezone change', () => {
  const original=process.env.TZ;
  try {
    const ctx=fixture('localIsoDate parseLocalIsoDate reportExportDate');
    for (const zone of ['Asia/Yekaterinburg','America/Los_Angeles','Pacific/Kiritimati','Pacific/Pago_Pago']) {
      process.env.TZ=zone;
      assert.equal(ctx.reportExportDate('2024-02-29'),'29.02.2024',zone);
      assert.equal(ctx.reportExportDate('2024-12-31'),'31.12.2024',zone);
    }
    assert.equal(ctx.reportExportDate('2023-02-29'),'');
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ=original;
  }
});
