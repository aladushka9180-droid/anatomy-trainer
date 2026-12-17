import {labels,readActions,filterActions} from './action-history.mjs?v=1136';

export function mountHistory(host,{db,organization,bookingId,locationId,period,timezone,isCurrent,getOrganization=()=>organization}){
  if(!host || typeof isCurrent!=='function' || !timezone || !bookingId && (!period?.start || !period?.end)) throw Error('history context');
  const stamp=new Intl.DateTimeFormat('ru-RU',{timeZone:timezone,dateStyle:'medium',timeStyle:'short'});
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});
  const root=document.createElement('section');
  root.className='action-history';
  const add=(parent,tag,text)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    parent.append(node);
    return node;
  };
  add(root,'h3',bookingId?'История визита':'Журнал действий');
  const form=add(root,'form');
  function input(label,type,initial=''){
    const el=add(add(form,'label',label),'input');
    el.type=type;
    el.value=initial;
    return el;
  }
  const start=!bookingId&&input('С','date',period.start);
  const end=!bookingId&&input('По','date',period.end);
  const query=input(bookingId?'Изменение':'Объект, действие или ID','search');
  const author=input('Автор','search');
  const source=!bookingId&&add(add(form,'label','Раздел'),'select');
  if(source)for(const [id,title] of Object.entries({'':'Все доступные',...labels})){
    if(organization.current_role==='specialist' && id && id!=='visits')continue;
    add(source,'option',title).value=id;
  }
  const refresh=add(form,'button','Обновить');
  refresh.type='submit';
  const status=add(root,'p');
  status.setAttribute('role','status');
  const list=add(root,'ol'),more=add(root,'button','Показать ещё');
  more.type='button';
  more.hidden=true;
  let controller,result,limit=40;
  function destroy(){
    controller?.abort();
    result=null;
    root.remove();
  }
  function draw(){
    if(!isCurrent())return destroy();
    if(!result)return;
    const rows=filterActions(result.rows,{author:author.value,query:query.value,source:source?.value});
    status.textContent=(result.missing.length?'Неполные данные · '+result.missing.join(', ')+'. ':'')+
      (rows.length?'Найдено действий · '+rows.length:result.missing.length?'Нет доступных совпадений':'Действий не найдено');
    list.replaceChildren();
    more.hidden=limit>=rows.length;
    for(const row of rows.slice(0,limit)){
      const item=add(list,'li');
      add(item,'small',stamp.format(new Date(row.at))+' · '+row.author);
      add(item,'strong',row.title);
      for(const line of row.lines)add(item,'span',line);
      if(!bookingId){
        const detail=add(item,'details');
        add(detail,'summary',labels[row.category]+' · '+String(row.object).slice(0,8));
        add(detail,'span','Объект · '+row.object);
        add(detail,'span','Действие · '+row.id.split(':')[1]);
        const related=[...new Set(row.ids.map(String))].filter(x=>x!==String(row.object)&&x!==row.id.split(':')[1]);
        if(related.length)add(detail,'span','Связано · '+related.join(' · '));
      }
    }
  }
  async function load(){
    if(!isCurrent())return destroy();
    controller?.abort();
    controller=new AbortController();
    const {signal}=controller;
    result=null;
    limit=40;
    list.replaceChildren();
    more.hidden=true;
    if(!bookingId && (!start.value || !end.value || start.value>end.value)){
      status.textContent='Проверьте даты периода';
      return;
    }
    const a=start?.value,b=end?.value;
    status.textContent='Загружаем историю…';
    try {
      // Read a UTC envelope, then compare local calendar dates including DST transitions.
      const bounds=bookingId?{}:{
        from:new Date(Date.parse(a)-86400000).toISOString(),
        to:new Date(Date.parse(b)+2*86400000).toISOString()
      };
      const current=getOrganization();
      if(!current || current.id!==organization.id || current.current_role!==organization.current_role)return destroy();
      const data=await readActions({db,organization:current,bookingId,locationId,...bounds,signal});
      if(signal.aborted)return;
      if(!bookingId)data.rows=data.rows.filter(r=>{
        const local=day.format(new Date(r.at));
        return local>=a && local<=b;
      });
      result=data;
      draw();
    } catch {
      if(!signal.aborted)status.textContent=locationId?'Журнал доступен в режиме всей организации':'Не удалось загрузить историю. Проверьте доступ и повторите.';
    }
  }
  for(const el of [query,author,source].filter(Boolean))el.oninput=()=>{limit=40;draw();};
  if(!bookingId)start.onchange=end.onchange=load;
  form.onsubmit=e=>{e.preventDefault();load();};
  more.onclick=()=>{limit+=40;draw();};
  host.replaceChildren(root);
  return {destroy,ready:load()};
}
