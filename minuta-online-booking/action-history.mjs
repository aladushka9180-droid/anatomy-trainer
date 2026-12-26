// Read the v97 snapshots directly under RLS. The report RPC filters by booking
// date, so it cannot return a complete timeline after several reschedules.
const tables = {
  visits: ['booking_events','booking_id,event_type,actor_user_id,actor_role,occurred_at,booking_date,previous_booking_date,performer_id,performer_name_snapshot,service_name_snapshot,details,delta_duration_minutes,delta_planned_rub,delta_completed_rub,delta_received_rub'],
  changes: ['staff_schedule_audit_log','actor_id,subject_id,action,details'],
  money: ['financial_transactions','operation_type,source_id,reversal_of,created_by,occurred_at'],
  categories: ['organization_finance_category_events_v163','category_id,event_type,previous_value,new_value,actor_id'],
  expenses: ['financial_manual_expenses_v163','payment_transaction_id,title,amount_minor'],
  items: ['inventory_items','name'],
  edits: ['financial_manual_expense_edits_v1','original_expense_id,replacement_expense_id,created_by'],
  stock: ['inventory_movements','inventory_item_id,booking_id,actor_id,warehouse_id,transfer_document_id,movement_type,quantity_delta,quantity_after'],
  audit: ['inventory_audit_log','actor_id,subject_id,action,details'],
  groups: ['group_booking_audit_log','actor_id,event_id,participant_id,action']
};
export const labels = {visits:'Записи', money:'Финансы', stock:'Склад', groups:'Группы', team:'Организация'};
const category = key => ({changes:'visits',categories:'money',items:'stock',expenses:'money',edits:'money',audit:'stock'})[key] || key;
const titles = {
  created:'Создана категория расходов',updated:'Изменена категория расходов',
  booking_created_manual:'Создана запись',booking_created_admin:'Создана запись администратором',booking_created_online:'Онлайн-запись',
  booking_updated:'Изменён визит',booking_rescheduled:'Перенос записи',booking_cancelled:'Отмена записи',booking_restored:'Запись восстановлена',
  performer_changed:'Замена мастера',booking_substituted:'Замена мастера',service_changed:'Смена услуги',duration_changed:'Изменена длительность',
  visit_completed:'Визит завершён',visit_no_show:'Клиент не пришёл',visit_reopened:'Визит открыт повторно',
  payment_received:'Оплата визита',payment_adjusted:'Изменена сумма оплаты',payment_method_changed:'Изменён способ оплаты',
  visit_service:'Проведена оплата визита',reversal:'Сторно',commercial_sale:'Продажа',commercial_refund:'Возврат',
  supplier_expense_payment:'Оплата расхода',payroll_payment:'Выплата зарплаты',customer_debt_settlement:'Погашение долга',edits:'Исправлен расход',
  inventory:'Инвентаризация',receipt:'Приход',write_off:'Списание',service_use:'Расход на услугу',transfer_in:'Приём перемещения',transfer_out:'Отправка перемещения',
  inventory_item_saved:'Изменение товара',inventory_usage_saved:'Норма расхода',inventory_warehouse_saved:'Изменение склада',
  inventory_settings_changed:'Настройки склада',inventory_movement_recorded:'Движение товара',inventory_booking_consumed:'Расход на визит',inventory_transfer_recorded:'Перемещение',
  group_event_created:'Создано занятие',group_event_updated:'Изменено занятие',group_event_status_changed:'Изменён статус занятия',
  group_participant_public_booked:'Запись на занятие',group_participant_status_changed:'Изменён статус участника',
  member_invited:'Приглашение сотрудника',member_joined:'Сотрудник присоединился',member_updated:'Изменён сотрудник',organization_updated:'Изменена организация',
  location_created:'Создан филиал',location_updated:'Изменён филиал'
};
const words = {completed:'Завершён',scheduled:'Запланирован',cancelled:'Отменён',confirmed:'Подтверждён',pending:'Ожидает',no_show:'Неявка',cash:'Наличные',card:'Карта',online:'Онлайн'};
const value = x => words[x] || x;
const date = x => x.split('-').reverse().join('.');
const money = x => Number(x).toLocaleString('ru-RU')+' ₽';

export function differences(row, members = new Map()) {
  const d = row.details || {}, result = [];
  function pair(label,a,b,format=String) {
    if (a===b || (a==null && b==null)) return;
    const show = x => x==null ? 'нет данных' : format(x);
    result.push(label+' · '+(row.event_type?.startsWith('booking_created_') && a==null ? show(b) : show(a)+' → '+show(b)));
  }
  if(row.previous_booking_date || row.event_type?.startsWith('booking_created_')) pair('Дата',row.previous_booking_date,row.booking_date,date);
  pair('Время',d.old_time,d.new_time,x=>String(x).slice(0,5));
  pair('Статус записи',d.old_status,d.new_status,value);
  pair('Статус визита',d.old_visit_status,d.new_visit_status,value);
  if(d.old_performer_id!==d.new_performer_id || row.event_type==='performer_changed') {
    const next = d.new_performer_id || row.performer_id;
    const before=d.old_performer_name || members.get(d.old_performer_id) || d.old_performer_id;
    const after=row.performer_name_snapshot || members.get(next) || next;
    if(before && before===after && d.old_performer_id!==next)pair('Мастер',d.old_performer_id,next);
    else pair('Мастер',before,after);
  }
  if(d.old_service_id!==d.new_service_id) pair('Услуга',d.old_service_id,row.service_name_snapshot || d.new_service_id);
  pair('Длительность',d.old_duration_minutes,d.new_duration_minutes,x=>x+' мин');
  pair('Фактически',d.old_actual_minutes,d.new_actual_minutes,x=>x+' мин');
  pair('По плану',d.old_planned_rub,d.new_planned_rub,money);
  pair('Стоимость',d.old_calculated_rub,d.new_calculated_rub,money);
  pair('Оплачено',d.old_amount_rub,d.new_amount_rub,money);
  pair('Способ оплаты',d.old_payment_method,d.new_payment_method,value);
  for(const [field,label,known,unit] of [
    ['delta_duration_minutes','Длительность',d.new_duration_minutes ?? d.new_actual_minutes,' мин'],
    ['delta_planned_rub','По плану',d.new_planned_rub,' ₽'],['delta_completed_rub','Стоимость',d.new_calculated_rub,' ₽'],
    ['delta_received_rub','Оплата',d.new_amount_rub,' ₽']
  ]) if(row[field] && known==null) result.push(label+' · изменение '+(row[field]>0?'+':'')+row[field]+unit);
  return result;
}

const fold = x => String(x ?? '').trim().toLowerCase().replaceAll('ё','е');
export function filterActions(rows,{query='',author='',source=''}={}) {
  return rows.filter(r=>(!source || source===r.category) && fold([r.author,r.actor].join(' ')).includes(fold(author))
    && fold([r.title,r.object,...r.ids,...r.lines].join(' ')).includes(fold(query)));
}

async function pages(db,org,key,filter,signal) {
  const [table,cols]=tables[key], time=key==='visits'?'occurred_at':'created_at';
  const rows=[];
  for(let offset=0;;) {
    signal?.throwIfAborted();
    let q=db.from(table).select('id,organization_id,'+(key==='visits'?'':'created_at,')+cols).eq('organization_id',org);
    q=filter(q,time).order(time,{ascending:false}).order('id',{ascending:false}).range(offset,offset+499);
    const {data,error}=await (signal?q.abortSignal(signal):q);
    if(error || !Array.isArray(data)) throw Error('source');
    if(!data.length) return rows;
    if(data.some(r=>r.organization_id!==org)) throw Error('scope');
    if(offset && rows.at(-1).id===data.at(-1).id) throw Error('pagination');
    rows.push(...data);
    offset+=data.length;
  }
}

export async function readActions({db,organization,bookingId,from,to,signal,locationId}) {
  const org=organization?.id, role=organization?.current_role;
  const manager=['owner','admin'].includes(role);
  if(bookingId!=null && !bookingId)throw Error('booking');
  if(!org || (!manager && role!=='specialist') || locationId) throw Error('scope');
  if(!bookingId && !(Date.parse(from)<Date.parse(to))) throw Error('period');
  const members=new Map((organization.members||[]).map(m=>[m.user_id,m.display_name]));
  const keys=!manager?['visits']:bookingId?['visits','changes']:Object.keys(tables).filter(k=>!['expenses','items'].includes(k));
  const missing=new Set(), sources={};
  await Promise.all(keys.map(async key=>{
    try {
      sources[key]=await pages(db,org,key,(q,time)=>{
        if(key==='changes') q=q.eq('action','booking_substituted');
        return bookingId?q.eq(key==='changes'?'subject_id':'booking_id',bookingId):q.gte(time,from).lt(time,to);
      },signal);
    } catch { missing.add(labels[category(key)]); }
  }));
  const lookup=async (key,ids)=>{
    sources[key]=[];
    const values=[...new Set(ids.filter(Boolean))];
    for(let i=0;i<values.length;i+=75) {
      try {
        sources[key].push(...await pages(db,org,key,q=>q.in('id',values.slice(i,i+75)),signal));
      } catch { missing.add(labels[category(key)]); break; }
    }
  };
  if(manager && !bookingId){
    await Promise.all([
      lookup('expenses',(sources.edits||[]).flatMap(e=>[e.original_expense_id,e.replacement_expense_id])),
      lookup('items',(sources.stock||[]).map(r=>r.inventory_item_id))
    ]);
  }
  signal?.throwIfAborted();
  if(manager && !bookingId){
    sources.team=(organization.audit||[]).filter(r=>Date.parse(r.created_at)>=Date.parse(from)&&Date.parse(r.created_at)<Date.parse(to));
    if(!Array.isArray(organization.audit)||organization.audit.length>=20) missing.add('Организация (только последние события)');
  }
  return project(sources,members,missing);
}

export function project(sources,members=new Map(),missing=new Set()) {
  const rows=[], seen=new Set(), links=new Map(), families=new Map();
  function link(a,b){
    if(!a||!b)return;
    for(const [x,y] of [[a,b],[b,a]]) {
      if(!links.has(x))links.set(x,new Set());
      links.get(x).add(y);
    }
  }
  for(const t of sources.money||[]) link(t.id,t.reversal_of || t.source_id);
  for(const e of sources.edits||[]) link(e.original_expense_id,e.replacement_expense_id);
  for(const e of sources.expenses||[]) link(e.id,e.payment_transaction_id);
  const changes=new Map((sources.changes||[]).map(r=>[r.subject_id+'@'+r.created_at,r]));
  const merged=new Set(), supplements=new Map();
  for(const r of sources.visits||[]){
    const match=changes.get(r.booking_id+'@'+r.occurred_at);
    if(match && ['performer_changed','booking_rescheduled','service_changed'].includes(r.event_type) && match.actor_id===r.actor_user_id && match.details?.new_performer_id===r.performer_id){
      supplements.set(r,{...match.details,...r.details});
      merged.add(match.id);
    }
  }
  const expenses=new Map((sources.expenses||[]).map(e=>[e.id,e]));
  const items=new Map((sources.items||[]).map(i=>[i.id,i.name]));
  const movements=new Set(), transfers=new Set(), consumed=new Set();
  for(const m of sources.stock||[]){
    movements.add(String(m.id));
    if(m.transfer_document_id)transfers.add(m.transfer_document_id);
    if(m.movement_type==='service_use')consumed.add(m.booking_id+'@'+m.created_at);
  }
  for(const [key,list] of Object.entries(sources)){
    if(key==='expenses'||key==='items')continue;
    for(const r of list){
      const id=key+':'+r.id;
      if(seen.has(id)||key==='changes'&&merged.has(r.id))continue;
      seen.add(id);
      const code=r.event_type||r.action||r.operation_type||r.movement_type||key;
      if(key==='audit' && (code==='inventory_movement_recorded'&&movements.has(String(r.details?.movement_id))
        ||code==='inventory_transfer_recorded'&&transfers.has(r.subject_id)
        ||code==='inventory_booking_consumed'&&consumed.has(r.subject_id+'@'+r.created_at)))continue;
      const actor=r.actor_user_id||r.created_by||r.actor_id;
      const author=members.get(actor)||(r.actor_role==='client'?'Клиент':actor?'Сотрудник · '+actor:r.actor_role==='system'?'Система':'Автор неизвестен');
      const object=r.booking_id||r.category_id||r.subject_id||r.event_id||r.inventory_item_id||r.source_id||r.original_expense_id||r.id;
      const ids=[r.id,r.details?.movement_id,r.details?.old_performer_id,r.details?.new_performer_id,object,r.inventory_item_id,r.warehouse_id,r.transfer_document_id,r.participant_id,r.replacement_expense_id].filter(Boolean);
      const lines=key==='visits'||key==='changes'?differences(supplements.has(r)?{...r,details:supplements.get(r)}:r,members):[];
      if(key==='categories'){
        const describe=v=>v.name+(v.active?'':' (архив)');
        lines.push((r.previous_value?describe(r.previous_value)+' → ':'')+describe(r.new_value));
      }
      if(key==='visits' && r.service_name_snapshot)lines.unshift(r.service_name_snapshot);
      if(key==='stock' && items.has(r.inventory_item_id))lines.push(items.get(r.inventory_item_id));
      if(key==='stock')lines.push('Остаток · '+Number((r.quantity_after-r.quantity_delta).toFixed(3))+' → '+r.quantity_after+' ('+(r.quantity_delta>0?'+':'')+r.quantity_delta+')');
      if(key==='edits'){
        const describe=id=>expenses.has(id)?expenses.get(id).title+' '+money(expenses.get(id).amount_minor/100):id;
        lines.push('Расход · '+describe(r.original_expense_id)+' → '+describe(r.replacement_expense_id));
      }
      if(key==='money' && r.reversal_of)lines.push('Исходная операция · '+r.reversal_of);
      if(key==='money'||key==='edits'){
        const seed=key==='money'?r.id:object;
        const related=families.get(seed)||new Set([seed]);
        if(!families.has(seed))for(const x of related){
          families.set(x,related);
          for(const y of links.get(x)||[])related.add(y);
        }
        ids.push(...related);
      }
      rows.push({id,category:category(key),title:titles[code]||code,at:r.created_at||r.occurred_at,author,actor,object,ids,lines});
    }
  }
  return {rows:rows.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||b.id.localeCompare(a.id,'en',{numeric:true})),missing:[...missing]};
}
