import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';

const read = file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const quick = read('quick-visit.js');
const card = read('new-booking-card.js');
test('hint follows the first actual button beyond a page of six and clears on the last page',()=>{
  const paint=quick.slice(quick.indexOf('      function paint(){'),quick.indexOf('      let finger;'));
  const helper=quick.slice(quick.indexOf('  function nextPageHint('),quick.indexOf('  function action('));
  const more={classList:{toggle:(k,v)=>more[k]=v},setAttribute(k,v){this[k]=v}};
  const grid={replaceChildren(...list){this.visible=list.map(item=>item.dataset.newBookingTime)}};
  const pages={};
  const times=['16:00','16:30','17:00','17:30','18:00','18:30'];
  const context={more,grid,pages,choices:[],homes:[],back:{},status:{},names:['Вечер'],index:0,size:6};
  function show(slots,page){
    context.groups=[slots.map(newBookingTime=>({dataset:{newBookingTime}}))];
    context.page=page;
    runInNewContext(helper+paint+'\npaint()',context);
  }
  show([...times,'19:00','19:30'],0);
  assert.deepEqual(grid.visible,times);
  assert.equal(more.textContent,'Ещё ›\nс 19:00');
  assert.match(more['aria-label'],/19:00/);
  show([...times,'19:30'],0);
  assert.equal(more.textContent,'Ещё ›\nс 19:30');
  show([...times,'19:30'],1);
  assert.equal(more.disabled,true);
  assert.equal(more['qv-more'],false);
  assert.equal(more.textContent,'›');
  assert.deepEqual(grid.visible,['19:30']);
  show(times,0);
  assert.equal(pages.hidden,true);
});
test('date field stays native for keyboard activation and stays formatted after a tap',()=>{
  const line=card.split('\n').find(line=>line.includes("$('#newBookingDate').focus()"));
  for(const [quickVisit,detail,expected] of [['1',1,0],['1',0,1],[undefined,1,1]]){
    let focused=0;
    runInNewContext(line,{open:true,form:{dataset:{quickVisit}},event:{detail},$:()=>({focus:()=>focused++})});
    assert.equal(focused,expected);
  }
});
