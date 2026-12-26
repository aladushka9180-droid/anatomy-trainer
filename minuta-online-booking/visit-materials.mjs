const units={piece:'шт.',ml:'мл',g:'г',kg:'кг',l:'л',pack:'уп.'};
const errors={
  inventory_management_denied:'Материалы доступны руководителю склада.',
  visit_materials_changed:'Визит изменён. Обновите данные перед исправлением.',
  visit_no_changes:'Расход не изменился.',
  visit_warehouse_changed:'Склад изменился. Нужна сверка остатков.',
  visit_material_unavailable:'Материал или склад отключён.',
  visit_allocation_missing:'Нет исходных партий для возврата. Нужна сверка себестоимости.',
  insufficient_inventory_stock_for_completed_visit:'Недостаточно материалов. Изменения не сохранены.'
};
export function mountVisitMaterials(host,{db,organization,bookingId,isCurrent}){
  if(!bookingId||!organization?.id||!['owner','admin'].includes(organization.current_role)||!isCurrent())throw Error('inventory_management_denied');
  const root=document.createElement('section');
  root.className='visit-materials';
  const add=(parent,tag,text)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    parent.append(node);
    return node;
  };
  const button=(parent,text,fn)=>{
    const el=add(parent,'button',text);
    el.type='button';el.onclick=fn;
    return el;
  };
  add(root,'h3','Материалы');
  const status=add(root,'p');
  status.setAttribute('role','status');
  button(root,'Обновить',()=>load());
  const body=add(root,'div');
  host.replaceChildren(root);
  let busy=false,closed=false;
  function destroy(){closed=true;root.remove();}
  async function load(change){
    if(closed||busy)return;
    if(!isCurrent())return destroy();
    busy=true;root.inert=true;
    status.textContent=change?'Сохраняем расход…':'Загрузка…';
    try{
      const {data,error}=await db.rpc(change?'correct_visit_materials':'visit_material_state',{p_booking:bookingId,...change});
      if(closed||!isCurrent())return destroy();
      if(error)throw error;
      if(data?.booking!==bookingId||data.organization!==organization.id)throw Error('scope');
      render(data);
      status.textContent=change?'Расход сохранён':'';
    }catch(error){
      if(closed||!isCurrent())return destroy();
      if(!change||error.code==='42501'||error.message==='scope')body.replaceChildren();
      status.textContent=errors[error.message]||'Не удалось подтвердить состояние склада. Обновите данные.';
    }finally{busy=false;root.inert=false;}
  }
  function render(data){
    body.replaceChildren();
    if(!data.auto)add(body,'p','Автосписание выключено');
    if(!data.items.length)add(body,'p',data.snapshot?'В повторном визите нет материалов':'Нормы для услуги не заданы');
    const inputs=new Map();
    for(const item of data.items){
      const line=add(body,'article');
      add(line,'strong',item.name);
      const unit=units[item.unit]||item.unit;
      add(line,'span',(data.snapshot?'По снимку повтора':'Норма')+' · '+item.norm+' '+unit);
      if(!data.editable){
        add(line,'span',item.actual==null?'Списание отсутствует':'Списано · '+item.actual+' '+unit);
        continue;
      }
      const input=add(add(line,'label','Факт, '+unit),'input');
      input.inputMode='decimal';input.value=String(item.actual);
      input.setAttribute('aria-label',item.name+', факт, '+unit);
      inputs.set(item.id,input);
    }
    if(data.editable){
      const reason=add(add(body,'label','Причина исправления'),'input');
      reason.maxLength=350;
      let intent;
      button(body,'Сохранить расход',()=>{
        const target={};
        for(const [id,input] of inputs){
          const raw=input.value.trim().replace(',','.');
          if(!/^\d{1,11}(\.\d{1,3})?$/.test(raw)){
            status.textContent='Укажите количество от нуля, до трёх знаков после запятой.';
            input.focus();return;
          }
          target[id]=Number(raw);
        }
        if(data.items.every(i=>Number(i.actual)===target[i.id])){
          status.textContent=errors.visit_no_changes;return;
        }
        const note=reason.value.trim();
        if(note.length<2){status.textContent='Укажите причину исправления.';reason.focus();return;}
        const key=JSON.stringify([target,note]);
        if(intent?.key!==key)intent={key,id:crypto.randomUUID()};
        load({p_reason:note,p_version:data.version,p_target:target,p_request:intent.id});
      });
    }
    if(data.history.length){
      const details=add(body,'details');
      add(details,'summary','Движения материалов · '+data.history.length);
      for(const row of data.history){
        const item=data.items.find(x=>x.id===row.item);
        const line=add(details,'article');
        add(line,'strong',(item?.name||row.item)+' · '+(row.delta>0?'+':'')+row.delta+' '+(units[item?.unit]||''));
        add(line,'span',row.reason);
        const actor=organization.members?.find(m=>m.user_id===row.actor)?.display_name||row.actor||'Автор не указан';
        add(line,'small',new Date(row.time).toLocaleString('ru-RU')+' · '+actor);
      }
    }
  }
  return {ready:load(),destroy};
}
