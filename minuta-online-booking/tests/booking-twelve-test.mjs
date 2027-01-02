import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r','');
function extract(file,key){
  const source=read(file);
  const start=source.indexOf('  function '+key+'(');
  assert.notEqual(start,-1);
  return source.slice(start,source.indexOf('\n  }',start)+4);
}
const phone=vm.runInNewContext('('+extract('booking-twelve.js','phoneText')+')');
test('recent visit column has Russian plurals, a valid local date, and no duplicates',()=>{
  const js=read('booking-twelve.js');
  const document={createElement:()=>({children:[],append(child){this.children.push(child)},setAttribute(){}})};
  const render=vm.runInNewContext(js.slice(js.indexOf('  const visitForms='),js.indexOf('  function showInitials('))+'\nrecentVisit',{document});
  for(const [n,word] of [[1,'визит'],[2,'визита'],[11,'визитов'],[13,'визитов'],[21,'визит'],[104,'визита'],[0,null]]){
    const output=[];
    const label={dataset:{lastVisit:n===13?'2026-12-12':n===2?'2026-02-31':''},parentElement:{after:el=>output.push(el)}};
    const row={querySelector:s=>s==='.bt-visits'?output[0]:s==='.client-framed-count'?{textContent:String(n)}:label};
    render(row);render(row);
    assert.equal(output.length,n?1:0);
    if(!n)continue;
    const [count,date]=output[0].children;
    assert.equal(count.textContent,n+' '+word);
    if(n===13)assert.equal(date.textContent,'12 дек. 2026');
    else assert.equal(date,undefined);
  }
});
const issue=vm.runInNewContext('('+extract('family-bookings.js','contactIssue')+')');
test('phone paste and progressive entry preserve digits without rewriting international numbers',()=>{
  for(const s of ['80000000001','0000000001','70000000001','+7 (000) 000-00-01'])
    assert.equal(phone(s,true),'+7 (000) 000-00-01');
  for(const s of ['+44 1234 567890','+49 12345678','00331111','1234','+7'])assert.equal(phone(s,true),s);
  assert.equal(phone('+7 (000) 000-00-0',true),'+7 (000) 000-00-0');
  let typed='';
  for(const digit of '70000000001')typed=phone(typed+digit,false);
  assert.equal(typed,'+7 (000) 000-00-01');
});
test('missing contact fields in order',()=>{
  assert.equal(issue('','','')[0],'Name');
  assert.equal(issue('Анна','','')[0],'Phone');
  assert.equal(issue('Анна','70000000001','')[0],'Date');
  assert.equal(issue('Анна','70000000001','2027-03-14'),undefined);
});
test('periods preserve all actual slots and selected page',()=>{
  const inventory=vm.runInNewContext('const names=[0,1,2],size=8,period=t=>t<"13:00"?0:t<"16:00"?1:2;('+extract('quick-visit.js','inventory')+')');
  const slots=['08:00','08:15','09:00','09:30','10:00','10:30','11:30','12:00','12:55','13:00','15:59','16:00','19:30'];
  for(const [i,t] of slots.entries()){
    const entries=slots.map(time=>({dataset:{newBookingTime:time},getAttribute:()=>String(time===t)}));
    const view=inventory(entries,slots,t);
    assert.equal(view.index,i<9?0:i<11?1:2);
    assert.equal(view.page,i===8?1:0);
    assert.equal(view.groups.flat().length,slots.length);
    assert.equal(inventory(entries.slice(1),slots,t),null);
  }
});
test('only the list scrolls by default in the client step, with accessible fallback',()=>{
  const css=read('booking-twelve.css');
  assert.match(css,/overscroll-behavior-y:contain/);
  assert.match(css,/repeat\(2,minmax\(44px,auto\)\)/);
  assert.doesNotMatch(css,/overflow-y:hidden/);
  assert.doesNotMatch(read('booking-twelve.js'),/\.submit\(|fetch\(|localStorage|\.rpc\(/);
});
test('compact search uses native fields, hides only zero counts and restores both fields',()=>{
  const js=read('booking-twelve.js'),css=read('booking-twelve.css');
  assert.match(js,/lookup&&reduced&&!results\.dataset\.recent/);
  assert.match(js,/button\.setAttribute\('aria-controls',input\.id\)/);
  assert.match(js,/else delete form\.dataset\.btField/);
  const apply=js.match(/badge\.toggleAttribute\('data-bt-zero'.*?\);/)[0];
  for(const count of ['0',' 0 ','1','10','100','']){
    let hidden;
    vm.runInNewContext(apply,{badge:{textContent:count,toggleAttribute:(_,value)=>{hidden=value}}});
    assert.equal(hidden,count.trim()==='0');
  }
  assert.match(css,/data-bt-field=name.*#newBookingPhone/);
  assert.match(css,/data-bt-field=phone.*\.new-booking-name-field/);
});
test('only explicit selected-client time editor stays expanded, edit resets it',()=>{
  const source=read('booking-twelve.js');
  const handler=source.split("form.addEventListener('click',e=>{")[1].split('},opts);')[0];
  for(const selected of [false,true]){
    const form={dataset:{}};
    const apply=kind=>vm.runInNewContext(handler,{form,String,
      get:id=>({hidden:id!=='DateTimeEditor'&&!selected}),
      e:{target:{closest:s=>s.startsWith(kind)}}});
    apply('.qv-grid');
    assert.equal(form.dataset.whenExpanded,String(selected));
    apply('#newBookingSelectedClient');
    assert.equal(form.dataset.whenExpanded,'false');
  }
});

test('mobile client matches use visible characters only, preserving original text',()=>{
  const match=vm.runInNewContext('('+extract('booking-twelve.js','matchRange')+')');
  const marked=(text,q,number=false)=>{
    const span=match(text,q,number);
    return span?text.slice(...span):null;
  };
  assert.equal(marked('Анна Миронова',' ан '),'Ан');
  assert.equal(marked('Антон Мельников','МЕЛЬ'),'Мель');
  assert.equal(marked('Анна',''),null);
  assert.equal(marked('••• 1234','70001234',true),null);
  assert.equal(marked('••• 1234','1234',true),'1234');
  assert.equal(marked('+7 (000) 000-12-30','1230',true),'12-30');
  assert.equal(marked('+7 (000) 000-12-30','+7 (000) 000-12',true),'7 (000) 000-12');
  assert.equal(marked('••• 1234','Ан',true),null);
});
test('markup stays literal and selection text is unchanged',()=>{
  const label={textContent:'Анна <img>',tagName:'STRONG',replaceChildren(a,b,c){
    assert.equal(b.textContent,'<img>');
    assert.equal(a+b.textContent+c,this.textContent);
  }};
  const highlight=vm.runInNewContext(extract('booking-twelve.js','matchRange')+'\n('+extract('booking-twelve.js','highlight')+')',
    {document:{createElement:tag=>{assert.equal(tag,'mark');return {};}}});
  highlight({querySelectorAll:()=>[label]},'<img>');
});
test('list preserves hit height and aligned controls with transient scroll indicator',()=>{
  const css=read('booking-twelve.css');
  assert.match(css,/\.new-booking-phone-control \{margin-top:0\}/);
  assert.match(css,/\.client-framed-photo \{inset:2px;width:32px;height:32px/);
  assert.match(css,/min-height:58px/);
  assert.match(css,/scrollbar-color:transparent transparent/);
  assert.match(css,/\[data-bt-scrolling\] \{scrollbar-color:/);
});

test('service results keep pages reachable across viewport changes',()=>{
  const size=vm.runInNewContext('('+extract('booking-twelve.js','servicePageSize')+')');
  for(const [h,n] of [[0,1],[110,1],[112,2],[168,3],[280,5],[448,8],[560,10]]){
    assert.equal(size(h),n);
    for(const old of [1,2,4,5]){
      for(let i=0;i<17;i+=old){
        const start=Math.floor(i/n)*n;
        assert(start<=i&&i<start+n);
      }
    }
  }
});
test('selected badge, palette and guest view preserve controls',()=>{
  const js=read('booking-twelve.js'),css=read('booking-twelve.css'),family=read('family-bookings.js');
  for(const count of ['0',' 0 ','1','12','']){
    let hidden=false;
    vm.runInNewContext(js.match(/selectedBadge\.toggleAttribute\('data-bt-zero'.*?\);/)[0],
      {selectedBadge:{textContent:count,toggleAttribute:(_,v)=>hidden=v}});
    assert.equal(hidden,count.trim()==='0');
  }
  assert.match(css,/minmax\(44px,1fr\)/);
  assert.match(css,/input:checked\+span::after/);
  assert.match(css,/button\.bt-guest:not\(\[hidden\]\)/);
  assert.match(family,/viewport\.removeEventListener\('resize',positionGuest\)/);
  assert.match(family,/viewport\.removeEventListener\('scroll',positionGuest\)/);
});

test('wrap long services onto complete reachable pages in the measured list',()=>{
  const starts=vm.runInNewContext('('+extract('booking-twelve.js','servicePageStarts')+')');
  assert.deepEqual([...starts([],300,5)],[]);
  assert.deepEqual([...starts([68,56,105,105,123,105,105,105,105,105],470,5)],[0,5,9]);
  assert.deepEqual([...starts([99,99,99],184,2)],[0,1,2]);
  assert.deepEqual([...starts([60,60,64],184,2)],[0,2]);
  assert.deepEqual([...starts([234,60,70],180,2)],[0,1]);
  for(const height of [110,121,184,228,324,470,515,689]){
    const data=Array.from({length:31},(_,i)=>54+i%7*8.75);
    for(const limit of [1,2,4,5]){
      const pages=[...starts(data,height,limit),data.length];
      assert.equal(pages[0],0);
      for(let i=1;i<pages.length;i++){
        const rows=data.slice(pages[i-1],pages[i]);
        assert(rows.length&&rows.length<=limit);
        assert(rows.reduce((a,b)=>a+b,0)<=height);
      }
    }
  }
});

test('use available service height and keep both long and short rows together',()=>{
  const size=vm.runInNewContext('('+extract('booking-twelve.js','servicePageSize')+')');
  const pages=vm.runInNewContext('('+extract('booking-twelve.js','servicePageStarts')+')');
  for(const [space,expected] of [[168,3],[448,8],[504,9]]){
    assert.equal(pages(Array(12).fill(56),space,size(space))[1],expected);
  }
  assert.deepEqual([...pages([74,105,66,74,105],182,size(182))],[0,2,4]);
});
test('service swipe ignores vertical scrolling and short contacts',()=>{
  const step=vm.runInNewContext('('+extract('booking-twelve.js','swipeStep')+')');
  assert.equal(step(43,0),0);assert.equal(step(-45,34),0);
  assert.equal(step(84,-12),-1);assert.equal(step(-44,0),1);
});
test('display ranges without changing dates across years',()=>{
  const range=vm.runInNewContext('('+extract('repeat-series-plan.js','compactRange')+')');
  assert.equal(range('2027-01-06','2027-01-13'),'6–13 января 2027');
  assert.equal(range('2027-01-06','2027-01-06'),'6 января 2027');
  assert.equal(range('2026-12-30','2027-01-06'),'30.12.2026–06.01.2027');
});
test('service matches are rendered as text and cleared on reset',()=>{
  const label={textContent:'<Массаж> спины',replaceChildren(...args){this.nodes=args}};
  let cleared=false;
  const list={querySelectorAll:s=>s.startsWith('button')?[label]:label.nodes?[label.nodes[1]]:[]};
  const mark=vm.runInNewContext(extract('booking-twelve.js','matchRange')+'\n('+extract('booking-twelve.js','serviceMarks')+')',
    {document:{createElement:()=>({dataset:{},replaceWith(t){cleared=t}})}});
  mark(list,'мас');assert.equal(label.nodes[1].textContent,'Мас');
  assert.equal(label.nodes[0],'<');assert.equal(label.nodes[2],'саж> спины');
  mark(list,'');assert.equal(cleared,'Мас');
});
test('mobile total uses only the native matching range and approved price',()=>{
  const caption=vm.runInNewContext('('+extract('quick-visit.js','caption')+')');
  const meta='40 мин · 2 500 ₽';
  assert.equal(caption(meta,'14:00','6 января · 14:00–14:40'),'14:00–14:40 · 2 500 ₽');
  assert.equal(caption(meta,'23:30','6 января · 23:30–00:10 (+1 день)'),'23:30–00:10 (+1 день) · 2 500 ₽');
  assert.equal(caption(meta,'15:00','6 января · 14:00–14:40'),'15:00 · 2 500 ₽');
  assert.equal(caption(meta,'14:00'),'14:00 · 2 500 ₽');
  assert.equal(caption(meta,''),'');
  assert.equal(caption('Цена уточняется','14:00'),'');
});
test('recent people use visible names only and retain the existing picture',()=>{
  const show=vm.runInNewContext(extract('booking-twelve.js','initials')+'\n('+extract('booking-twelve.js','showInitials')+')');
  const avatar={textContent:'А',childElementCount:0,closest:()=>({querySelector:()=>({textContent:'Анна Миронова'})}),querySelector:()=>null};
  show(avatar);assert.equal(avatar.textContent,'АМ');
  avatar.querySelector=()=>({});avatar.textContent='Фото';show(avatar);assert.equal(avatar.textContent,'Фото');
});
test('only available native blocking durations may be selected',()=>{
  const allowed=vm.runInNewContext('('+extract('booking-twelve.js','durationAllowed')+')');
  const select={matches:()=>false,options:['15','30','45','60','90','120'].map(value=>({value,matches:()=>false}))};
  for(const n of ['15','30','45','60','90','120'])assert(allowed(select,n));
  select.options[0].hidden=true;select.options[1].matches=()=>true;
  for(const n of ['15','30','75'])assert(!allowed(select,n));
  select.matches=()=>true;assert(!allowed(select,'60'));
});
test('duration shortcuts use the existing selector once and ignore duplicates',()=>{
  const source=read('booking-twelve.js');
  const code=source.slice(source.indexOf("    for(const value of ['15','30','60','90'])"),source.indexOf('    const brokenPhoto='));
  const form={isConnected:true},shortcuts=[],events=[];
  const select={value:'60',dispatchEvent:event=>events.push([event.type,select.value])};
  const ctx={form,current:{form},sheet:{hidden:false},newBookingMode:'block',durationField:{hidden:false},select,get:()=>select,durationAllowed:()=>true,Event,
    shortcuts:{append:b=>shortcuts.push(b)},control:(label,click)=>({label,click,dataset:{}})};
  vm.runInNewContext(code,ctx);
  assert.deepEqual(shortcuts.map(b=>b.label),['15 мин','30 мин','60 мин','90 мин']);
  shortcuts[0].click();shortcuts[0].click();ctx.newBookingMode='client';shortcuts[1].click();
  assert.deepEqual(events,[['change','15']]);
});
test('series count has a line of its own and motion leaves grid geometry untouched',()=>{
  const css=read('booking-twelve.css');
  assert(read('repeat-series-plan.js').includes('visits(plan.length)+"\\n"+compactRange'));
  assert(css.includes('white-space:pre-line'));
  assert(css.includes('prefers-reduced-motion:no-preference'));
  for(const name of ['morning','day','evening']){
    const frames=css.split('@keyframes bt-'+name+' ')[1].split('\n')[0];
    assert.match(frames,/opacity/);assert.doesNotMatch(frames,/transform|height|margin|padding/);
  }
});

test('service paging keeps the measured partition until the viewport or search changes',()=>{
  const body=read('booking-twelve.js');
  const code=body.slice(body.indexOf('    function draw(reset=false,step=0){'),body.indexOf('    new MutationObserver(()=>draw(true))'));
  const els=Array.from({length:10},(_,i)=>({i,hidden:false,away:false,
    getBoundingClientRect:()=>({height:i===4?fifth:100}),getAttribute:()=>null,
    removeAttribute(){this.away=false},toggleAttribute(_,v){this.away=v}
  }));
  let fifth=160;
  const sandbox={dialog:{open:true},list:{clientHeight:521,querySelectorAll:()=>els},
    label:{},nav:{toggleAttribute(){}},next:{},back:{},position(){},current:{},enabled:()=>true,search:{value:''},serviceMarks(){}};
  const draw=vm.runInNewContext(['servicePageStarts','servicePageSize','sameServiceRows'].map(k=>extract('booking-twelve.js',k)).join('\n')+
    '\nlet anchor=0,layout;\n'+code+'\ndraw',sandbox);
  function ids(){return els.filter(r=>!r.hidden&&!r.away).map(r=>r.i)}
  draw(true);assert.deepEqual(ids(),[0,1,2,3]);
  fifth=100;draw(false,1);assert.deepEqual(ids(),[4,5,6,7]);
  draw(false,1);assert.deepEqual(ids(),[8,9]);
  draw(false,-1);assert.deepEqual(ids(),[4,5,6,7]);
  draw();assert.deepEqual(ids(),[0,1,2,3,4]);
  els[2].hidden=true;draw(false,1);assert.deepEqual(ids(),[0,1,3,4,5]);
});

test('a late service list resize reflows the open picker and skips a closed one',()=>{
  const text=read('booking-twelve.js'),start=text.indexOf("    if(typeof ResizeObserver==='function'){",text.indexOf('  function services(){'));
  assert(start>0);
  let onResize,run,count=0;
  const list={},dialog={open:true};
  const ctx={list,dialog,current:{},enabled:()=>true,draw:()=>count++,
    requestAnimationFrame(fn){run=fn;return 1},cancelAnimationFrame(){run=null},
    ResizeObserver:class {constructor(cb){onResize=cb}observe(node){assert.equal(node,list)}}};
  vm.runInNewContext(text.slice(start,text.indexOf('\n  }\n  services();',start)),ctx);
  onResize();onResize();run();assert.equal(count,1);
  onResize();dialog.open=false;run();assert.equal(count,1);
  onResize();assert.equal(run,null);
});

test('periods have equal widths independently of the pager below the grid',()=>{
  const css=read('booking-twelve.css');
  const pad=Number(css.match(/\.qv-tabs \{padding-inline:(\d+)px!important/)[1]);
  const gap=Number(css.match(/--gap:(\d+)px/)[1]);
  assert.match(css,/justify-content:space-between!important;gap:0!important/);
  assert.ok(css.includes('--pad:'+pad+'px'));
  assert.ok(css.includes('padding-inline:'+pad+'px!important;gap:'+gap+'px'));
  for(const width of [320,360,390,760]){
    const inner=width-32;
    const tab=(inner-2*pad-2*gap)/3;
    assert.ok(tab>=44 && pad===2);
    assert.ok((inner-3*gap)/4>=44);
    assert.match(css,/\.qv-grid \{grid-template-columns:repeat\(4,minmax\(0,1fr\)\);grid-template-rows:repeat\(2,minmax\(44px,auto\)\)/);
    assert.match(css,/& button \{width:44px;min-height:44px;font-size:23px\}/);
    const last=pad+2*(tab+gap)+tab;
    assert.ok(Math.abs(last-(inner-pad))<0.01);
  }
});

test('Android phone row reserves family and call controls, with a named call button',()=>{
  const css=read('quick-visit.css');
  assert.match(css,/#newBookingPhone \{flex:1 1 10\.5em;width:auto;box-sizing:border-box;height:44px;min-height:44px;padding-block:4px\}/);
  assert.match(css,/#newBookingRecentCalls \{width:44px;min-height:44px/);
  assert.match(read('provider.js'),/id="newBookingRecentCalls"[^>]+aria-label="Выбрать из недавних входящих звонков"/);
  assert.ok(10.5*16+44*3+2+4<=360-32);
  const series=read('booking-twelve.css');
  assert.match(series,/\.series-stepper \{[^}]*>span \{gap:8px;flex-wrap:wrap/);
  assert.match(series,/#seriesCountInput \{[^}]*min-width:44px;[^}]*min-height:44px/);
});

test('mobile review fits two visit dates and lets longer status labels wrap',()=>{
  const css=read('booking-twelve.css');
  assert.match(css,/\.series-visit em \{[^}]*white-space:normal;overflow-wrap:anywhere/);
  assert.match(css,/\.series-overlay-footer button \{min-height:44px/);
  assert.match(css,/\.series-visit \{grid-template-columns:24px minmax\(0,1fr\) fit-content\(36%\)/);
  assert.match(css,/\.bt-reasons button\[aria-pressed=true\] \{\s*color:var\(--theme-accent\)/);
});
test('client validation keeps the error readable and preserves the safe footer',()=>{
  const css=read('quick-visit.css');
  const error=css.split('&:has(#newBookingError:not([hidden])) {')[1].split('& #newBookingDateTimeEditor')[0];
  assert.match(error,/padding-block:4px max\(4px,env\(safe-area-inset-bottom\)\)/);
  assert.doesNotMatch(error,/display:none|overflow:hidden|visibility:hidden/);
  assert.match(css,/#newBookingError:not\(\[hidden\]\) \{\s*font-size:14px;[^}]*overflow-wrap:anywhere/);
  assert.match(css,/\.new-booking-phone-actions button \.ui-icon \{width:22px;height:22px/);
  const short=css.split('#newBookingForm[data-bt=client][data-quick-visit]:has(#newBookingError:not([hidden])) {')[1].split('\n  }')[0];
  assert.match(short,/#newBookingServiceOpen \{min-height:48px/);
  assert.match(short,/\.qv-grid \{margin-top:3px;row-gap:4px/);
  assert.doesNotMatch(short,/display:none|overflow:hidden|visibility:hidden/);
});
