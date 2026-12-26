import assert from 'node:assert/strict';
import {readActions,project,differences,filterActions} from '../action-history.mjs';
const at='2026-12-16T00:00:00Z',from='2026-12-01T00:00:00Z',to='2027-01-01T00:00:00Z';
const organization={id:'a',current_role:'owner',members:[{user_id:'u',display_name:'Олег'}],audit:[]};
const visit={id:1,booking_id:'b',actor_user_id:'u',performer_id:'new',performer_name_snapshot:'Новый',occurred_at:at,event_type:'performer_changed',details:{}};
const data={
  booking_events:[visit,{...visit,id:2,booking_id:'other'}],
  staff_schedule_audit_log:[{id:12,action:'booking_substituted',actor_id:'u',subject_id:'b',details:{new_performer_id:'new',old_performer_id:'old'}}],
  financial_transactions:[
    {id:'pay',source_id:'src',operation_type:'supplier_expense_payment'},
    {id:'undo',source_id:'pay',operation_type:'reversal',reversal_of:'pay'},
    {id:'pay2',source_id:'src2',operation_type:'supplier_expense_payment'}
  ],
  financial_manual_expense_edits_v1:[{id:'change',original_expense_id:'a1',replacement_expense_id:'a2'}],
  financial_manual_expenses_v163:[{id:'a1',title:'Аренда',amount_minor:1800000,payment_transaction_id:'pay'},{id:'a2',title:'Аренда',amount_minor:2000000,payment_transaction_id:'pay2'}],
  organization_finance_category_events_v163:[{id:'cat-event',category_id:'category',event_type:'updated',previous_value:{name:'Аренда',active:true},new_value:{name:'Помещение',active:false}}],
  inventory_movements:[{id:1,inventory_item_id:'x',movement_type:'receipt',quantity_delta:5,quantity_after:5}],
  inventory_items:[{id:'x',name:'Крем'}],
  inventory_audit_log:[{id:1,action:'inventory_movement_recorded',details:{movement_id:1}}],
  group_booking_audit_log:[{id:1,event_id:'class',action:'group_event_updated'}]
};
const calls=[];
function mock(failure){
  return {from(table){
    calls.push(table);
    const filters=[];
    return {
      select(){return this},eq(k,v){filters.push(r=>r[k]===v);return this},
      gte(k,v){filters.push(r=>r[k]>=v);return this},lt(k,v){filters.push(r=>r[k]<v);return this},
      in(k,ids){filters.push(r=>ids.includes(r[k]));return this},order(){return this},
      range(offset){
        if(table===failure)return {error:{code:'42501'}};
        const rows=(data[table]||[]).map(r=>({organization_id:'a',created_at:at,actor_id:'u',...r}));
        rows.push({...rows[0],organization_id:'wrong'});
        return {data:rows.filter(r=>filters.every(fn=>fn(r))).slice(offset,offset+1)};
      }
    };
  }};
}
const options={organization,db:mock(),from,to};
const {rows,missing}=await readActions(options);
assert.deepEqual(missing,[]);
assert.equal(rows.length,9);
assert.equal(filterActions(rows,{query:'помещение'})[0].lines[0],'Аренда → Помещение (архив)');
assert.equal(filterActions(rows,{query:'a1',author:'олЕГ'}).length,4);
assert.equal(filterActions(rows,{query:'pay2',source:'money'}).length,4);
assert.match(rows.find(r=>r.id==='edits:change').lines.join('').replace(/\s/g,''),/18000₽→Аренда20000₽/);
assert.equal(filterActions(rows,{query:'крем'})[0].lines[1],'Остаток · 0 → 5 (+5)');
assert.equal(filterActions(rows,{source:'groups'}).length,1);
const timeline=await readActions({...options,bookingId:'b',from:to});
assert.equal(timeline.rows.length,1);
assert.deepEqual(timeline.rows[0].lines,['Мастер · old → Новый']);
assert.deepEqual(differences(visit),['Мастер · нет данных → Новый']);
assert.deepEqual(differences({details:{old_amount_rub:0,new_amount_rub:500,old_visit_status:'scheduled',new_visit_status:'completed'}}),['Статус визита · Запланирован → Завершён','Оплачено · 0 ₽ → 500 ₽']);
assert.deepEqual(differences({delta_duration_minutes:-10}),['Длительность · изменение -10 мин']);
const part=await readActions({...options,db:mock('financial_transactions')});
assert.deepEqual(part.missing,['Финансы']);
assert.ok(part.rows.some(r=>r.category==='stock'));
calls.length=0;
await readActions({...options,organization:{...organization,current_role:'specialist'}});
assert.deepEqual(calls,Array(3).fill('booking_events'));
await assert.rejects(readActions({...options,locationId:'branch'}),/scope/);
await assert.rejects(readActions({...options,organization:{...organization,current_role:'client'}}),/scope/);
assert.equal(project({visits:[visit,visit]}).rows.length,1);
console.log('PASS history scopes, pagination, corrections, partial failure, roles, deduplication');
