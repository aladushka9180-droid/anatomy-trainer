const names={owner:'Владелец',admin:'Администратор',specialist:'Специалист'};
const reports={full:'Команда, полные телефоны',team:'Команда, без полных телефонов',own:'Свои записи, без полных телефонов',none:'Закрыты'};
const errors={owner_required:'Только активный владелец может менять роли.',assignment_changed:'Назначение уже изменилось. Обновите список.',member_unavailable:'Доступ сотрудника изменился. Обновите список.'};

export function mountNamedRoles(host,{db,organization,isCurrent}){
  const org=organization?.id;
  if(!org || organization.current_role!=='owner'||typeof isCurrent!=='function'||!isCurrent())throw Error('owner_required');
  const root=document.createElement('section');
  root.className='org-named-roles';
  const add=(parent,tag,text)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    parent.append(node);
    return node;
  };
  const button=(parent,text,fn)=>{
    const node=add(parent,'button',text);
    node.type='button';
    node.onclick=fn;
    return node;
  };
  const members=new Map((organization.members||[]).map(m=>[m.user_id,m.display_name]));
  const memberName=id=>members.get(id)||id;
  add(root,'h3','Именованные роли');
  add(root,'p','Шаблон ограничивает базовую роль. Создание шаблона не меняет доступ сотрудников.');
  const status=add(root,'p');
  status.setAttribute('role','status');
  button(root,'Обновить',()=>load());
  const body=add(root,'div');
  host.replaceChildren(root);
  let busy=false,closed=false,events=[];
  function destroy(){closed=true;root.remove();events=[];}
  async function load(change=null,before=null){
    if(closed||busy)return;
    if(!isCurrent())return destroy();
    busy=true;
    status.textContent=change?'Сохраняем…':'Загрузка…';
    root.inert=true;
    try{
      const response=change?await db.rpc('minuta_named_change',{
        p_org:org,p_name:null,p_deny_team:null,p_deny_report:null,p_member:null,p_preset:null,p_expected:null,p_base:null,...change
      }):await db.rpc('minuta_named_workspace',{p_org:org,p_before:before});
      if(closed||!isCurrent())return destroy();
      if(response.error)throw response.error;
      const data=response.data;
      if(data?.organization_id!==org)throw Error('scope');
      events=before?[...events,...data.events]:data.events;
      render(data);
      status.textContent=change?'Сохранено':'';
    }catch(error){
      if(closed||!isCurrent())return destroy();
      body.replaceChildren();
      events=[];
      status.textContent=errors[error.message] || (error.code==='23505'?'Такое название уже есть. Обновите список.':'Не удалось подтвердить состояние прав. Обновите список.');
    }finally{busy=false;root.inert=false;}
  }
  function render({presets,members:rows,events:page}){
    body.replaceChildren();
    const byId=new Map(presets.map(p=>[p.id,p]));
    const title=id=>id?byId.get(id)?.name||'Недоступный шаблон':'Базовые права';
    const rules=p=>[p.deny_team_booking&&'создание через командный календарь',p.deny_report&&'отчёты по визитам и импортированной истории'].filter(Boolean).join(', ');
    const form=add(body,'form');
    add(form,'h4','Новый шаблон');
    const name=add(add(form,'label','Название'),'input');
    name.type='text';name.required=true;name.minLength=2;name.maxLength=60;
    const checkbox=text=>{
      const label=add(form,'label');
      const el=add(label,'input');el.type='checkbox';
      add(label,'span',text);
      return el;
    };
    const team=checkbox('Запретить создание записи через командный календарь');
    const report=checkbox('Запретить выгрузку отчётов по визитам и импортированной истории');
    add(form,'small','Запрет затрагивает и отчёты филиала, которые используют те же данные. Остальные способы записи и просмотра сохраняются.');
    add(form,'button','Создать шаблон').type='submit';
    form.onsubmit=e=>{
      e.preventDefault();
      if(name.value.trim().length<2||(!team.checked&&!report.checked)){
        status.textContent='Укажите название и выберите хотя бы одно ограничение.';
        return;
      }
      load({p_action:'create',p_name:name.value.trim(),p_deny_team:team.checked,p_deny_report:report.checked});
    };
    for(const preset of presets)add(body,'p',preset.name+' · закрыто — '+rules(preset));
    add(body,'h4','Фактические права');
    add(body,'small','Учитываются базовая роль, активность и шаблон. Для записи действуют также условия филиала, услуги и расписания.');
    for(const m of rows){
      const card=add(body,'article');
      add(card,'strong',memberName(m.id)+' · '+names[m.role]+(m.active?'':' · доступ выключен'));
      add(card,'span','Командная запись · '+(m.team?'разрешена':'закрыта'));
      add(card,'span','Отчёты · '+reports[m.reports]);
      add(card,'span','Журнал выгрузок · '+(m.files?'доступен':'закрыт'));
      if(m.role==='owner'||!m.active){
        if(m.preset)add(card,'small','Сохранённый шаблон «'+title(m.preset)+'» сейчас не действует.');
        continue;
      }
      const select=add(add(card,'label','Шаблон для '+memberName(m.id)),'select');
      for(const id of ['',...byId.keys()])add(select,'option',title(id)).value=id;
      select.value=m.preset||'';
      const notice=add(card,'small');
      const apply=button(card,'Применить',()=>load({
        p_action:'assign',p_member:m.id,p_base:m.role,p_preset:select.value||null,p_expected:m.preset
      }));
      select.onchange=()=>{
        apply.disabled=select.value===(m.preset||'');
        const next=byId.get(select.value);
        notice.textContent=apply.disabled?'':next?'Будет закрыто — '+rules(next)+'. Остальные права вернутся к базовым.':'Ограничения будут сняты. Вернутся базовые права.';
      };
      select.onchange();
    }
    add(body,'h4','История назначений');
    if(!events.length)add(body,'p','Назначений пока нет');
    for(const row of events){
      const card=add(body,'article');
      add(card,'small',new Date(row.created_at).toLocaleString('ru-RU')+' · '+memberName(row.actor));
      add(card,'span',row.member_id?memberName(row.member_id)+' · '+title(row.previous_id)+' → '+title(row.next_id):'Создан шаблон «'+title(row.next_id)+'»');
    }
    if(page.length===30)button(body,'Показать ещё',()=>load(null,page.at(-1).id));
  }
  return {ready:load(),destroy};
}
