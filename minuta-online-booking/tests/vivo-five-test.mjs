import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';

const read = file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const quick = read('quick-visit.js');
const card = read('new-booking-card.js');
test('eight evening starts fit before pagination, including 19:00 and 19:30',()=>{
  const paint=quick.slice(quick.indexOf('      function paint(){'),quick.indexOf('      let finger;'));
  const size=Number(quick.match(/const size = (\d+);/)[1]);
  assert.equal(size,8);
  const more={setAttribute(k,v){this[k]=v}};
  const grid={replaceChildren(...list){this.visible=list.map(item=>item.dataset.newBookingTime)}};
  const pages={},status={setAttribute(k,v){this[k]=v}};
  const times=['16:00','16:30','17:00','17:30','18:00','18:30','19:00','19:30'];
  const context={more,grid,pages,choices:[],homes:[],back:{},status,names:['Вечер'],index:0,size};
  function show(slots,page){
    context.groups=[slots.map(newBookingTime=>({dataset:{newBookingTime}}))];
    context.page=page;
    runInNewContext(paint+'\npaint()',context);
  }
  show(times,0);
  assert.deepEqual(grid.visible,times);
  assert.equal(pages.hidden,true);
  show([...times,'19:45'],0);
  assert.equal(pages.hidden,false);
  assert.equal(status.textContent,'1/2');
  assert.match(more['aria-label'],/19:45/);
  show([...times,'19:45'],1);
  assert.equal(more.disabled,true);
  assert.equal(status.textContent,'2/2');
  assert.equal(context.back.disabled,false);
  assert.deepEqual(grid.visible,['19:45']);
  show(times.slice(0,4),0);
  assert.equal(pages.hidden,true);
  assert.doesNotMatch(more['aria-label'],/19:45/);
});
test('date field stays native for keyboard activation and stays formatted after a tap',()=>{
  const line=card.split('\n').find(line=>line.includes("$('#newBookingDate').focus()"));
  for(const [quickVisit,detail,expected] of [['1',1,0],['1',0,1],[undefined,1,1]]){
    let focused=0;
    runInNewContext(line,{open:true,form:{dataset:{quickVisit}},event:{detail},$:()=>({focus:()=>focused++})});
    assert.equal(focused,expected);
  }
});
