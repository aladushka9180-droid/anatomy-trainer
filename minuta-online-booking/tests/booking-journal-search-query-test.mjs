import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

// Actual journal predicate, synthetic rows; no transport, authentication or client-card changes.
const source=readFileSync(process.env.MINUTA_PROVIDER_SOURCE || new URL('../provider.js',import.meta.url),'utf8');
const start=source.indexOf('function applyBookingQuery('),end=source.indexOf('\nfunction ',start+1),code=source.slice(start,end);
const rows=[1,2,3,4].map((n,i)=>({id:'A'+n,client_name:'Пример '+n,client_phone:['70000000011','70000000012','70000000022','70000000033'][i],services:{name:n===2?'Сеанс 5':'Стрижка'},sessions:n===1?[{title:'Доп 3'}]:[],note:n===2?'Заметка 3':'',status:n===4?'cancelled':'confirmed',source:n===4?'online':'manual'}));
const cases=[
['', ['A1','A2','A3','A4']],['Пример 3',['A3']],[' ПРИМЕР 3 ',['A3']],['пример',['A1','A2','A3','A4']],['Пример 4',['A4']],
['3',['A1','A2','A3','A4']],['33',['A4']],['70000000033',['A4']],['+7 (000) 000-00-33',['A4']],['7.000.000.00.33',['A4']],['7 000 000 00 33',['A4']],['7-000-000-00-33',['A4']],['00000033',['A4']],
['Стрижка',['A1','A3','A4']],['Сеанс 5',['A2']],['Доп 3',['A1']],['Заметка 3',['A2']],['Пример 3 70000000022',['A3']],['Пример 3 +7 (000) 000-00-22',[]],['3 Пример',[]],['Пример 3 отсутствует',[]],['Телефон 33',[]],['+()-',[]],['999999',[]],['Пример  3',[]],['Пример-3',[]]
];
const ctx=vm.createContext({currentFilter:'all',bookingSearchQuery:'',bookingStatusFilter:'all',bookingSourceFilter:'all',bookingAnalyticsFilter:null,bookingAnalyticsScope:null,
bookingStatusClass:x=>x.status,reportBookingSource:x=>x.source,bookingMatchesAnalyticsScope:()=>true,reportDebtAmount:()=>0,bookingOutcome:()=>({visit_status:'completed'}),serviceName:x=>x,bookingSession:x=>x.sessions,bookingDisplayNote:x=>x.note});
vm.runInContext(code,ctx);
const out=cases.map(([q,expected])=>{ctx.bookingSearchQuery=q;const got=Array.from(ctx.applyBookingQuery(rows),x=>x.id);return {q,expected,got,pass:JSON.stringify(got)===JSON.stringify(expected)}});
ctx.bookingSearchQuery='Пример 3';ctx.bookingStatusFilter='cancelled';out.push({filter:'cancelled',got:Array.from(ctx.applyBookingQuery(rows),x=>x.id),expected:[]});
ctx.bookingStatusFilter='all';ctx.bookingSourceFilter='online';out.push({filter:'online',got:Array.from(ctx.applyBookingQuery(rows),x=>x.id),expected:[]});
ctx.bookingSourceFilter='all';ctx.bookingAnalyticsFilter='debt';out.push({filter:'debt',got:Array.from(ctx.applyBookingQuery(rows),x=>x.id),expected:[]});
ctx.bookingAnalyticsFilter=null;ctx.currentFilter='day';out.push({filter:'day unchanged',got:Array.from(ctx.applyBookingQuery(rows),x=>x.id),expected:rows.map(x=>x.id)});
ctx.currentFilter='all';ctx.bookingAnalyticsScope={serviceKey:'stable'};out.push({filter:'analytics service unchanged',got:Array.from(ctx.applyBookingQuery(rows),x=>x.id),expected:rows.map(x=>x.id)});
for(const x of out)test(x.q === '' ? 'empty query preserves rows' : (x.q || x.filter),()=>assert.deepEqual(x.got,x.expected));
