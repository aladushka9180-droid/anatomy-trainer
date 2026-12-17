const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const context={window:{}};
vm.runInNewContext(fs.readFileSync(require.resolve('../portfolio-reviews.js'),'utf8'),context);
const {select,csv}=context.window.MinutaPortfolioReviews;
const at=(n,t)=>new Date(2026,11,n,t,59,59).toISOString();
const a={review_id:'private-id',service_id:'a',service_name:'Одинаковое название',rating:5,created_at:at(15,23),
  client_name:'PRIVATE',published:true,approved:true,eligible:true,removed:false,review_text:'Текст с "кавычками"; строка\nЕщё одна'};
const b={...a,service_id:'b',created_at:at(16,0),rating:2,published:false,approved:false};
const c={...b,removed:true};
const rows=[a,b,c];
for(const [f,want] of [
  [{},[a,b]],[{state:'removed'},[c]],[{state:'published'},[a]],[{state:'hidden'},[b]],[{state:'widget'},[a]],
  [{service:'b'},[b]],[{rating:'5',service:'a'},[a]],[{rating:'3'},[]],[{from:'2026-12-16'},[b]],
  [{from:'2026-12-15',to:'2026-12-15'},[a]],[{from:'2026-12-17',to:'2026-12-15'},[]]
])test('filter '+JSON.stringify(f),()=>assert.deepEqual(select(rows,f),want));
test('CSV contains only selected columns and safely quoted text',()=>{
  const text=csv([a]);
  assert.match(text,/^\ufeff/);assert.match(text,/""кавычками""; строка\nЕщё одна/);
  assert.doesNotMatch(text,/private-id|PRIVATE/);
  for(const start of ['=','-','+','@',' \t=','\ufeff@']){
    const out=csv([{...b,service_name:start+'x',review_text:start+'y'}]);
    assert.ok(out.includes("\"'"+start+"x\"")&&out.includes("\"'"+start+"y\""));
  }
});
