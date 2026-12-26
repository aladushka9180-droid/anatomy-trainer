import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8').replace(/\r\n/g,'\n');
const source=read('provider.js');
const start=source.indexOf('const openHistoryViews ='),end=source.indexOf('function openBookingSheet(id)',start);
assert.ok(start>0&&end>start);
let toggle,destroyed=0,mounted,latest='Анна',fresh=1;
const host={replaceChildren(){this.textContent=''},textContent:''};
const panel={isConnected:true,open:false,hidden:false,querySelector:()=>host,addEventListener:(name,fn)=>{if(name==='toggle')toggle=fn}};
const org=()=>({id:'org',current_role:'owner',can_manage:true,locations:[],members:[{display_name:latest}]});
const doc={querySelector:s=>s==='#analyticsView'?{prepend(){},querySelector:()=>null}:true,createElement:()=>({setAttribute(){},addEventListener(){},append(){}})};
const context=vm.createContext({
  $:s=>s==='#organizationAuditPanel'?panel:null,currentUser:{id:'manager'},sessionGeneration:1,organizationFeatureContextRevision:1,
  sessionIsCurrent:()=>true,organizationController:{getActiveOrganization:org,getAuditSnapshot:()=>[{id:fresh}]},
  document:doc,reportDataSource:'own',reportOrganizationId:()=>'org',reportOrganization:org,
  db:{},businessTodayIso:()=>'2026-12-16',parseLocalIsoDate:s=>new Date(s),localIsoDate:d=>d.toISOString().slice(0,10),
  MinutaStatisticsAuditProvider:{branchSourceReady:true,refresh(){}},MutationObserver:class{observe(){}},
  reportScopedBookingsState:{},reportAvailabilityState:{},reportTeamAnalyticsState:{},reportEventState:{},reportUtmFunnelState:{},reportCanViewTeam:true,
  loadSelectedReportData(){},renderAnalytics(){},testModule:{mountHistory(_,opts){
    mounted=opts;host.textContent='Только вся организация';return {ready:Promise.resolve(),destroy(){destroyed++}};
  }}
});
context.window=context;
vm.runInContext(source.slice(start,end).replace(/await import\('\.\/action-history-ui\.mjs\?v=\d+'\)/,'testModule'),context);
vm.runInContext(read('statistics-branch-scope.js'),context);
vm.runInContext(read('statistics-branch-provider.js'),context);
context.attachHistoryView(panel,'all');
const scope=context.MinutaStatisticsBranchProvider.activate({backendAccepted:true,document:doc});
panel.open=true;await toggle();
assert.ok(mounted?.isCurrent());
const old=mounted;assert.equal(old.getOrganization().audit[0].id,1);
fresh=2;latest='Мария';
assert.equal(old.getOrganization().members[0].display_name,'Мария');assert.equal(old.getOrganization().audit[0].id,2);
scope.setLocation('A');
assert.equal(panel.open,false);assert.equal(destroyed,1);assert.equal(host.textContent,'');assert.equal(old.isCurrent(),false);
panel.open=true;await toggle();assert.match(host.textContent,/все филиалы/);
scope.setLocation(null);assert.equal(panel.open,false);assert.equal(host.textContent,'');assert.equal(old.getOrganization(),null);
panel.open=true;await toggle();assert.notEqual(mounted,old);assert.equal(mounted.isCurrent(),true);
context.resetHistoryViews();assert.equal(mounted.isCurrent(),false);assert.equal(destroyed,2);
console.log('PASS current team snapshot, branch scope reset and all → branch → all');
