// Pro: presentation only. The host owns session changes, reads and transactional writes.
(() => {
  'use strict';
  const int = n => Number.isSafeInteger(n) && n >= 0;
  const text = s => typeof s === 'string' && s.trim().length > 0;
  const rubles = n => int(n) && n % 100 === 0;
  const money = n => Number.isSafeInteger(n) ? (n / 100).toLocaleString('ru-RU', {maximumFractionDigits:2}) + ' ₽' : 'Нет данных';
  const field = n => int(n) ? String(n / 100).replace('.', ',') : '';
  function kopecks(value) {
    const raw = String(value).trim();
    return /^\d{1,9}$/.test(raw) ? Number(raw) * 100 : null;
  }
  function discounted(base, pct) {
    return rubles(base) && Number.isSafeInteger(base * 100) && int(pct) && pct > 0 && pct < 100
      ? Math.round((base / 100) * (100 - pct) / 100) * 100 : null;
  }
  const instant = s => text(s) && /(?:Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN;
  function deadline(slot, lead, now) {
    if (!slot || !int(lead) || !int(slot.minLead) || !int(slot.maxLead)
      || lead < slot.minLead || lead > slot.maxLead) return null;
    const start = instant(slot.startsAt), end = instant(slot.endsAt), due = start - lead * 60000;
    return end > start && due > now ? new Date(due).toISOString() : null;
  }
  function hourlyBalance(balance, minutes) {
    if(!Number.isSafeInteger(balance) || !int(minutes) || !minutes || !Number.isSafeInteger(balance*60)) return null;
    return Math.sign(balance)*Math.round(Math.abs(balance)*60/minutes);
  }
  function quote(base, price, floor, cost) {
    let issue = '';
    if (!rubles(base) || !rubles(floor)) issue = 'Обновите цену и правила.';
    else if (!rubles(price) || !price) issue = 'Введите цену в целых рублях.';
    else if (price >= base) issue = 'Укажите цену ниже обычной.';
    else if (price < floor) issue = 'Минимальная цена — ' + money(floor) + '.';
    return {issue, below:int(price) && int(cost) && price < cost,
      balance:int(price) && int(cost) ? price - cost : null,
      saving:int(price) && price < base ? base - price : null};
  }
  const dateOK = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
  const day = date => dateOK(date) ? new Date(date).toLocaleDateString('ru-RU',{timeZone:'UTC',day:'numeric',month:'short'}) : '';
  const stamp = (iso, zone) => new Date(iso).toLocaleString('ru-RU',{timeZone:zone,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  const esc = val => String(val ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const flame = '<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.7"><path d="M12 2c2 6-5 7-3 12-2-1-3-3-3-4-5 7 1 12 6 12 6 0 11-6 5-14 0 3-1 4-2 4 1-3 0-7-3-10Zm-1 20c-3-2 0-5 2-7q4 4 0 7"/></svg>';
  const labels = {active:'Опубликовано',removed:'Снято',expired:'Срок истёк',taken:'Занято'};
  const titles = {list:'Горящие окна',create:'Горящее окно',edit:'Изменить окно',cancel:'Время освободилось',
    active:'Горящее окно',settings:'Настройки',stats:'Итоги',share:'Поделиться',remove:'Снять предложение?',unknown:'Проверить изменения',error:'Горящие окна'};
  const button = (key,label,style='',attrs='') => '<button type="button" class="hw-'+style+'" data-hw="'+key+'" '+attrs+'>'+esc(label)+'</button>';
  const pick = (key,label,chosen,disabled=false) => button(key,label,'pick','aria-pressed="'+chosen+'"'+(disabled?' disabled':''));
  const line = (label,value) => '<div class="hw-row"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';
  const hint = message => '<p class="hw-note">'+esc(message)+'</p>';
  const live = o => o?.state === 'active' && instant(o.expiresAt)>Date.now();
  const status = o => o.state==='active'&&!live(o) ? labels.expired : labels[o.state] || 'Обновите';
  const number = (id,label,n) => '<label>'+label+'<input autocomplete="off" type="text" inputmode="numeric" maxlength="9" data-hw-field="'+id+'" value="'+esc(field(n))+'"></label>';
  const select = (name,label,list,id,required=true) => '<label>'+label+'<select data-hw-field="'+name+'">'+
    (required?'<option value="">Выбрать</option>':'')+list.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===id?' selected':'')+'>'+esc(x.name)+'</option>').join('')+'</select></label>';
  function storyLines(value,measure) {
    const words=String(value).trim().split(/\s+/u);
    const lines=[];
    let row='';
    for(const word of words){
      const combined=row?row+' '+word:word;
      if(row&&measure(combined)>952){lines.push(row);row='';}
      if(measure(word)>952){
        for(const letter of Array.from(word)){
          if(measure(row+letter)>952){lines.push(row);row='';}
          row+=letter;
        }
      }else row=row?row+' '+word:word;
      if(lines.length>=6)return [];
    }
    return row?[...lines,row]:[];
  }
  function mount(host) {
    const dialog = document.createElement('dialog');
    dialog.className='hw34'; dialog.setAttribute('aria-labelledby','hw34-title');
    document.body.append(dialog);
    let version=0, scope, snapshot, screen, draft, current, previous, attempt, busy=false, destroyed=false, timer;
    let pending=null;
    const find = sel => dialog.querySelector(sel);
    const input = k => find('[data-hw-field="'+k+'"]');
    const valid = () => !destroyed && text(scope) && host.scope()===scope;
    const can = name => valid() && snapshot?.capabilities?.[name]===true;
    const message = value => {const node=find('[role=status]'); if(node)node.textContent=value;};
    function clear() {
      version++; clearTimeout(timer);
      busy=false; scope=snapshot=current=draft=attempt=pending=previous=null;
      dialog.close(); dialog.replaceChildren();
    }
    function suspend() {
      const keep=pending;
      clear();
      pending=keep;
    }
    function invalidate(){
      if(pending&&host.interrupted?.(pending.scope)===true)return suspend();
      clear();
    }
    function destroy() { clear(); destroyed=true; dialog.remove(); }
    const selected = () => snapshot.services.find(s=>s.id===snapshot.serviceId);
    const slot = () => screen==='edit' ? current : snapshot.slots.find(s=>s.time===draft.time);
    const base = () => screen==='edit' ? current.base : selected()?.price;
    const cost = () => screen==='edit' && selected()?.id!==current.serviceId ? null : selected()?.cost;
    function render(name,body,actions='',back='',info='') {
      clearTimeout(timer); screen=name;
      dialog.dataset.screen=name;
      dialog.innerHTML='<header>'+(back?button('back','‹','back','aria-label="Назад"'):'')+
        '<h2 id="hw34-title" tabindex="-1">'+esc(titles[name])+'</h2>'+button('close','×','close','aria-label="Закрыть"')+
        '</header><div class="hw-body">'+body+'</div><footer><div aria-live="polite" role="status">'+esc(info)+'</div>'+actions+'</footer>';
      previous=back;
      if(!dialog.open) dialog.showModal();
      find('h2').focus({preventScroll:true});
      const port=find('.hw-body');
      port.scrollTop=0;
      if(port.scrollHeight>port.clientHeight+1) {port.tabIndex=0;port.setAttribute('aria-label',titles[name]);}
      resize();
      const until = current && live(current) ? instant(current.expiresAt) : null;
      if(until && ['active','edit','remove','share'].includes(name)) timer=setTimeout(()=>{
        if(!valid())return invalidate();
        if(!busy && !live(current)) show('active','Срок предложения истёк.');
      },Math.min(2147483647,until-Date.now()+30));
    }
    function resize(){
      if(!dialog.open) return;
      const vp=window.visualViewport;
      const height=vp?.height || window.innerHeight;
      if(vp?.scale>1) return;
      dialog.style.setProperty('--hw-height',height+'px');
      dialog.style.setProperty('--hw-top', (vp?.offsetTop || 0)+'px');
      dialog.toggleAttribute('data-small',height<460);
      const el=document.activeElement;
      if(height>=460 || !dialog.querySelector('.hw-price')) dialog.removeAttribute('data-pricing');
      else if(dialog.contains(el) && el.matches('input')) dialog.toggleAttribute('data-pricing',!!el.closest('.hw-price'));
      if(dialog.contains(document.activeElement)&&document.activeElement.matches('input,select'))
        document.activeElement.scrollIntoView({block:'nearest'});
    }
    const pub = (label,key='commit')=>button(key,label,'primary');
    const card = o => '<div class="hw-card"><b>'+flame+esc(day(o.date)+' · '+o.time)+'</b><span>'+esc(o.name)+' · '+esc(o.duration)+' мин</span>'+
      '<strong>'+esc(money(o.price))+' <s>'+esc(money(o.base))+'</s></strong><span>'+esc(live(o)?'До '+stamp(o.expiresAt,snapshot.timeZone):status(o))+'</span></div>';
    function showList(info) {
      const active=[],archive=[],deadlines=[];
      snapshot.offers.forEach((o,i)=>{
        const available=live(o);
        if(available)deadlines.push({index:i,at:instant(o.expiresAt)});
        const label=available&&text(o.deadline)?'До '+o.deadline:status(o);
        (available?active:archive).push('<button type="button" data-hw="offer-'+i+'" class="hw-item">'+
          '<strong>'+esc(day(o.date)+' · '+o.time)+'</strong><span>'+esc(label)+'</span><span>'+esc(o.name)+
          '</span><strong>'+esc(money(o.price))+'</strong></button>');
      });
      const body='<div class="hw-actions">'+(can('stats')&&snapshot.stats?button('stats','Статистика','link'):'')+
        (can('settings')?button('settings','Настройки','link'):'')+'</div>'+
        (active.length?'<h3>Активные · '+active.length+'</h3>'+active.join(''):hint('Нет активных предложений.'))+
        '<details class="hw-archive"'+(archive.length?'':' hidden')+'><summary>Архив за месяц · '+archive.length+'</summary>'+archive.join('')+'</details>';
      render('list',body,can('publish')?pub('Создать предложение','start'):'','',info);
      // Move only elapsed rows. Do not rebuild the dialog around the reader.
      deadlines.sort((a,b)=>b.at-a.at);
      function schedule(){
        if(!deadlines.length)return;
        timer=setTimeout(()=>{
          if(!valid())return invalidate();
          if(screen!=='list'||!dialog.open)return;
          const port=find('.hw-body'),history=find('.hw-archive'),summary=history.querySelector('summary');
          const top=port.scrollTop,now=Date.now();
          while(deadlines.length&&deadlines.at(-1).at<=now){
            const row=find('[data-hw="offer-'+deadlines.pop().index+'"]');
            const focused=document.activeElement===row;
            row.querySelector('span').textContent=labels.expired;
            history.hidden=false;
            summary.after(row);
            if(focused)(history.open?row:summary).focus({preventScroll:true});
          }
          find('.hw-body>h3').textContent=deadlines.length?'Активные · '+deadlines.length:'Нет активных предложений.';
          summary.textContent='Архив за месяц · '+(snapshot.offers.length-deadlines.length);
          port.scrollTop=top;
          schedule();
        },Math.min(2147483647,Math.max(1,deadlines.at(-1).at-Date.now()+30)));
      }
      schedule();
    }
    function urlFor(o) {
      if(!live(o)||!can('share')||!text(o.url))return '';
      try {
        const u=new URL(o.url);
        if(u.protocol==='https:'&&!u.username&&!u.password&&host.allowedUrl?.(o.url)===true)return o.url;
      } catch {}
      return '';
    }
    function showOffer(info) {
      if(!current)return showList(info);
      const active=live(current);
      render('active',card(current)+
        (int(current.views)?line('Просмотры',current.views):'')+(int(current.clicks)?line('Переходы по ссылке',current.clicks):'')+
        (urlFor(current)&&host.preview?button('preview','Как видит клиент','link'):'')+
        (active&&can('edit')?button('edit','Изменить цену и срок','link'):'')+
        (active&&can('remove')?button('remove','Снять предложение','plain'):''),
        urlFor(current)?pub('Поделиться','share'):'','list',info);
    }
    function showStats(){
      const r=snapshot.stats;
      if(!r||!can('stats')) return showList();
      const count=n=>int(n)?n:'Нет данных';
      render('stats',hint(r.period)+line('Выручка',money(r.revenue))+line('Скидки',money(r.discount))+
        line('Опубликовано',count(r.published))+line('Забронировано',count(r.booked))+line('Состоялось',count(r.completed))+
        (int(r.booked)&&int(r.published)&&r.published>0&&r.booked<=r.published?line('Заполнено',r.booked+' из '+r.published+' · '+Math.round(100*r.booked/r.published)+'%'):'')+
        '<h3>Доход за доступный час</h3>'+line('Текущий период',money(r.perHour))+line('Предыдущий',money(r.previousPerHour)),
        button('list','К предложениям','link'),'list');
    }
    function showSettings(){
      if(!can('settings'))return showList();
      const cfg=snapshot.settings;
      const check=(key,label)=>'<label class="hw-check">'+label+'<input type="checkbox" data-hw-field="'+key+'"'+(cfg[key]?' checked':'')+'></label>';
      render('settings','<div class="hw-settings"><label>Скидка, %<input type="number" min="1" max="99" inputmode="numeric" data-hw-field="discount" value="'+esc(cfg.discount)+'"></label>'+
        number('floor','Минимум, ₽',cfg.minPrice)+'<label>За сколько минут снимать<input type="number" inputmode="numeric" min="15" max="10080" data-hw-field="lead" value="'+esc(cfg.lead)+'"></label>'+
        check('afterCancel','Предлагать после отмены')+(can('bonuses')?check('bonuses','Разрешать бонусы'):'')+
        select('transfer','При переносе',[{id:'reprice',name:'Пересчитать с подтверждением'},{id:'keep',name:'Сохранить цену'}],cfg.transfer,false)+
        '</div>'+hint(can('bonuses')?'Правила действуют для новых предложений.':'Только для новых предложений. Списание бонусов онлайн недоступно.'),pub('Сохранить'),'list');
    }

    function setup(edit,time) {
      const cfg=snapshot.settings;
      const s=edit?current:snapshot.slots.find(x=>x.time===time);
      draft={time:s?.time||'',pct:edit?null:cfg.discount,lead:edit?current.lead:cfg.lead,
        price:edit?current.price:discounted(selected()?.price,cfg.discount)};
      if(s && !edit)draft.lead=Math.min(s.maxLead,Math.max(s.minLead,draft.lead));
    }
    function editor(edit,info='') {
      if(!can(edit?'edit':'publish') || (edit && !live(current)))return showList('Проверьте доступность предложения.');
      const x=snapshot,service=selected();
      const slots=x.slots.map((v,i)=>pick('time-'+i,v.time,v.time===draft.time,!deadline(v,v.minLead,Date.now()))).join('');
      const locations=x.locations.length>1 || (x.locations.length===1 && !x.locationId);
      const fields=edit?line(day(current.date)+' · '+current.time,current.name):'<div class="hw-when'+(locations?' hw-two':'')+'">'+
        '<label>Дата<input type="date" data-hw-field="date" required min="'+esc(x.today)+'"'+(x.lastDay?' max="'+esc(x.lastDay)+'"':'')+' value="'+esc(x.date)+'"></label>'+
        (locations?select('locationId','Филиал',x.locations,x.locationId):'')+'</div>'+
        select('serviceId','Услуга',x.services,x.serviceId)+
        (service?'<div class="hw-service">'+esc(service.name)+' · '+esc(service.duration)+' мин</div>':'')+
        (slots?'<div class="hw-times" aria-label="Свободное время" role="group">'+slots+'</div>':
        hint(x.lastDay&&(x.date<x.today||x.date>x.lastDay)?'Выберите дату с '+day(x.today)+' по '+day(x.lastDay)+'.':
          service?'Нет доступного времени. Измените дату или услугу.':'Выберите услугу, чтобы увидеть время.'));
      render(edit?'edit':'create',fields+'<div class="hw-price">'+line('Обычная цена',money(edit?current.base:service?.price))+
        '<div class="hw-grid">'+[10,15,20].map(v=>pick('price-'+v,'−'+v+'%',draft.pct===v)).join('')+
        pick('custom','Своя',draft.pct===null)+'</div><div class="hw-two">'+number('amount','Цена, ₽',draft.price)+
        '<label>Снять за (мин)<input type="number" min="15" step="1" inputmode="numeric" data-hw-field="lead" value="'+esc(draft.lead)+'"></label></div>'+
        '<div class="hw-grid hw-deadline">'+[15,30,60].map(v=>pick('lead-'+v,v+' мин',false)).join('')+'</div>'+
        '<div class="hw-result" aria-live="polite"></div></div>',pub('Опубликовать'),edit?'active':'list',info);
      update();
      const el=find('.hw-times [aria-pressed=true]');
      if(el)el.parentNode.scrollTop=el.offsetTop;
    }
    function calculation(){
      const s=slot(),q=quote(base(),draft.price,snapshot.settings.minPrice,cost());
      const expiresAt=deadline(s,draft.lead,Date.now());
      const issue=!s?'Выберите время.':!expiresAt?'Срок недоступен. Измените время или срок.':q.issue;
      return {...q,issue,expiresAt};
    }
    function update(){
      if(screen==='edit'&&!live(current))return show('active','Срок предложения истёк.');
      const q=calculation(),s=slot();
      for(const b of dialog.querySelectorAll('.hw-pick')){
        const [type,n]=b.dataset.hw.split('-');
        const on=type==='custom'?draft.pct===null:type==='price'?draft.pct===+n:type==='lead'?draft.lead===+n:snapshot.slots[n]?.time===draft.time;
        b.setAttribute('aria-pressed',String(on));
        if(type==='lead')b.disabled=!deadline(s,+n,Date.now());
      }
      const result=find('.hw-result');
      result.classList.toggle('hw-warn',!!q.issue||q.below);
      const sum=q.balance===null ? (q.saving?'Скидка '+money(q.saving):'') :
        (q.below?'Ниже затрат на '+money(-q.balance):'После затрат '+money(q.balance));
      const rate=hourlyBalance(q.balance,screen==='edit'?current.duration:selected()?.duration);
      result.textContent=[q.issue?.replace(/\.$/,'')||'До '+stamp(q.expiresAt,snapshot.timeZone),sum,!q.issue&&rate!==null?money(rate).replace(/ /g,'\u00a0')+'/ч':null].filter(Boolean).join(' · ');
      const btn=find('[data-hw=commit]');
      btn.textContent=(screen==='edit'?'Сохранить':'Опубликовать')+(int(draft.price)?' за '+money(draft.price):'');
      btn.disabled=!!q.issue;
      clearTimeout(timer);
      const next=Math.min(q.expiresAt?instant(q.expiresAt):Infinity,screen==='edit'?instant(current.expiresAt):Infinity);
      if(Number.isFinite(next)){
        timer=setTimeout(()=>{if(!valid())return invalidate();if(!busy)update();},
          Math.min(2147483647,Math.max(1,next-Date.now()+25)));
      }
    }
    function show(name,info='') {
      if(!valid())return invalidate();
      if(name==='list')return showList(info);
      if(name==='active')return showOffer(info);
      if(name==='stats')return showStats();
      if(name==='settings')return showSettings();
      if(name==='create'||name==='edit')return editor(name==='edit',info);
      if(name==='cancel')return render(name,line(day(snapshot.date),draft.time)+hint('Создайте разовое предложение. Цена остальных записей останется прежней.'),
        pub('Создать горящее окно','create')+button('close','Оставить свободным','plain'));
      if(name==='remove'&&can('remove')&&live(current))return render(name,card(current)+hint('Прежние визиты сохранят свою цену. Освободившееся время будет доступно по обычной цене.'),pub('Снять предложение')+button('active','Не снимать','plain'),'active');
      if(name==='share'&&urlFor(current))return render(name,card(current)+
        button('copy','Скопировать текст','link')+button('link','Скопировать ссылку','link')+
        button('story','Карточка для истории','link')+
        (can('waitlist')&&host.waitlist?button('wait','Лист ожидания','link'):'')+
        hint('Ссылку к истории добавьте при публикации.'),navigator.share?pub('Поделиться ссылкой','send'):'','active');
      showList(info);
    }
    function detach() {
      if(!valid())return invalidate();
      if(busy && attempt) return;
      suspend();
    }
    function unknown(){
      const name=snapshot.locations.find(l=>l.id===pending.locationId)?.name;
      render('unknown',(name?line('Филиал',name):'')+
        hint('Ответ не получен. Повторите тот же запрос, чтобы проверить результат.'),pub('Повторить тот же запрос','retry'));
    }
    function accept(value) {
      if(!text(value?.role)||value.capabilities?.read!==true || !dateOK(value.today)||!dateOK(value.date)
        ||!text(value.timeZone)||![value.offers,value.locations,value.services,value.slots].every(Array.isArray)
        ||!text(value.settings?.revision))throw Error('invalid_snapshot');
      stamp(value.today+'T00:00:00Z',value.timeZone);
      snapshot=value;
    }
    async function open(options={}) {
      if(destroyed||busy&&attempt)return false;
      const owner=host.scope();
      if(!text(owner)){invalidate();return false;}
      const resume=pending?.scope===owner?pending:null;
      const id=++version;
      scope=owner; pending=resume; current=snapshot=draft=attempt=null;
      busy=true;
      render('list',hint('Проверяем свободное время…'));
      try{
        const selection=resume?{locationId:resume.locationId,view:'list'}:{...options};
        if(resume?.cmd.action==='publish')Object.assign(selection,{date:resume.cmd.date,serviceId:resume.cmd.serviceId});
        const data=await host.read(selection);
        if(id!==version)return false;
        if(!valid()){invalidate();return false;}
        accept(data);
        if(resume){
          if(!can(resume.cmd.action)||!snapshot.locations.some(l=>l.id===resume.locationId&&text(l.name))||!text(resume.locationId)||snapshot.locationId!==resume.locationId){
            pending=null;
            showList('Проверьте филиал и права доступа. Предыдущий запрос не повторён.');
            return false;
          }
          unknown();return true;
        }
        current=snapshot.offers.find(o=>o.offerId===options.offerId);
        if(options.offerId && !current){showList('Предложение уже недоступно.');return false;}
        setup(false,options.time);
        if(options.view==='cancel' && (!draft.time||!snapshot.settings.afterCancel||!can('publish'))){clear();return false;}
        show(options.view || (current?'active':options.time?'create':'list'));
        return true;
      }catch{
        if(id===version){
          if(!valid())invalidate();
          else render('error',hint('Не удалось проверить предложения. Откройте окно заново при подключении к сети.'),button('close','Закрыть','plain'));
        }
        return false;
      }finally{if(id===version)busy=false;}
    }
    function command() {
      if(screen==='settings' && can('settings')){
        const discount=input('discount').valueAsNumber, lead=input('lead').valueAsNumber, minPrice=kopecks(input('floor').value);
        const transfer=input('transfer').value;
        if(!int(lead)||lead<15||lead>10080){message('Срок — от 15 минут до 7 дней.');return;}
        if(!int(discount)||discount<1||discount>99||!int(minPrice)||!['keep','reprice'].includes(transfer)){
          message('Укажите скидку от 1 до 99%, минимальную цену и срок от 15 минут.');return;
        }
        return {action:'settings',settings:{discount,lead,minPrice,transfer,afterCancel:input('afterCancel').checked,bonuses:input('bonuses')?.checked ?? snapshot.settings.bonuses,revision:snapshot.settings.revision}};
      }
      if(screen==='remove' && can('remove') && live(current))return {action:'remove',offerId:current.offerId,revision:current.revision};
      if(!['edit','create'].includes(screen))return;
      if(screen==='edit'&&!live(current)){update();return;}
      const q=calculation();
      if(q.issue){update();return;}
      const common={expiresAt:q.expiresAt,lead:draft.lead,price:draft.price,base:base()};
      if(screen==='edit'&&can('edit')&&live(current))
        return {...common,action:'edit',offerId:current.offerId,revision:current.revision};
      if(screen==='create'&&can('publish')){
        const {date,serviceId,locationId}=snapshot,{startsAt,endsAt,time}=slot();
        return {...common,action:'publish',date,time,serviceId,locationId,startsAt,endsAt,settingsRevision:snapshot.settings.revision};
      }
    }
    async function write(retry){
      if(!valid()||busy)return;
      if(retry && (screen!=='unknown'||pending?.scope!==scope||pending.locationId!==snapshot?.locationId||!can(pending.cmd.action)))return;
      const cmd=retry?pending.cmd:command();
      if(!cmd)return;
      if(!retry)cmd.requestId=crypto.randomUUID();
      const id=++version;
      busy=true;attempt=cmd;pending={scope,cmd,locationId:snapshot.locationId};
      render('list',hint('Проверяем изменения…'));
      try{
        let watchdog, saved;
        try{
          saved=await Promise.race([host.write(cmd),new Promise((_,reject)=>{
            watchdog=setTimeout(()=>reject(new Error('timeout')),20000);
          })]);
        }finally{clearTimeout(watchdog);}
        if(id!==version)return;
        if(!valid())return invalidate();
        accept(saved);
        pending=null;
        current=snapshot.offers.find(o=>o.offerId===saved.savedId);
        show(current?'active':'list','Изменения сохранены.');
        host.onChange?.(snapshot);
      }catch(error){
        if(id!==version)return;
        if(!valid())return invalidate();
        const errors={stale:'Данные изменились.',occupied:'Время уже занято.',denied:'Проверьте права доступа.',expired:'Срок предложения истёк.',price_changed:'Цена изменилась.',invalid:'Проверьте условия.'};
        if(!pending || Object.hasOwn(errors,error?.code)){
          const reason=pending?errors[error.code]:'Изменения сохранены.';
          pending=null;
          render('error',hint(reason+' Обновите список перед следующим действием.'),pub('Обновить','reload'));
        }else unknown();
      }finally{if(id===version){busy=false;attempt=null;}}
    }

    async function share(action) {
      const o=current, url=urlFor(o),id=version;
      if(!url)return showOffer('Проверьте доступность ссылки.');
      const description=[o.name+' · '+o.duration+' мин',day(o.date)+' в '+o.time+' · '+money(o.price),'До '+stamp(o.expiresAt,snapshot.timeZone)].join('\n');
      try{
        if(action==='preview')return await host.preview?.(o);
        if(action==='wait'&&can('waitlist'))return await host.waitlist?.(o);
        if(action==='send'){await navigator.share({text:description,url});return;}
        if(action==='story'){
          const canvas=document.createElement('canvas');
          canvas.width=1080;canvas.height=1920;
          const ctx=canvas.getContext('2d');
          ctx.fillStyle='#ffefe6';ctx.fillRect(0,0,1080,1920);
          const title=(y,str,size,color='#35272e')=>{
            ctx.fillStyle=color;ctx.font='600 '+size+'px sans-serif';ctx.textAlign='center';ctx.fillText(str,540,y,952);
          };
          title(170,'E L D I O N',46,'#9b2b58');title(450,day(o.date)+' · '+o.time,96);
          let rows=[],size=62;
          for(;size>=42;size-=5){
            ctx.font='600 '+size+'px sans-serif';
            rows=storyLines(o.name,s=>ctx.measureText(s).width);
            if(rows.length)break;
          }
          if(!rows.length){message('Название слишком длинное для карточки. Скопируйте текст.');return;}
          rows.forEach((row,i)=>title(820+(i-(rows.length-1)/2)*78,row,size));
          title(1140,money(o.price),120,'#9b2b58');title(1250,'вместо '+money(o.base),57);
          title(1500,'Запись до '+stamp(o.expiresAt,snapshot.timeZone),48);
          const blob=await new Promise(r=>canvas.toBlob(r));
          if(id!==version||!valid()||!urlFor(o))return;
          if(!blob)throw Error();
          const a=document.createElement('a');a.download='eldion-'+o.date+'.png';a.href=URL.createObjectURL(blob);
          a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
          message('Добавьте ссылку при размещении карточки.');return;
        }
        await navigator.clipboard.writeText(action==='link'?url:description+'\n'+url);
        if(id===version&&valid())message('Скопировано.');
      }catch(err){
        if(id===version&&valid()&&err?.name!=='AbortError')message('Действие недоступно на этом устройстве.');
      }
    }
    function onInput(e){
      if(!valid())return invalidate();
      const el=e.target,k=el.dataset.hwField;
      if(busy||!['create','edit'].includes(screen))return;
      if(k==='lead'){draft.lead=el.valueAsNumber;update();}
      if(k==='amount'){draft.price=kopecks(el.value);draft.pct=null;update();}
    }
    dialog.addEventListener('input',onInput);
    dialog.addEventListener('change',e=>{
      const key=e.target.dataset.hwField;
      if(!valid())return invalidate();
      if(busy||screen!=='create'||!['date','serviceId','locationId'].includes(key))return;
      const {date,serviceId,locationId}=snapshot;
      if(key==='date' && (!e.target.validity.valid||!dateOK(e.target.value))){e.target.value=date;return;}
      open({date,serviceId:key==='locationId'?null:serviceId,locationId,[key]:e.target.value,view:'create'});
    });
    dialog.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();});
    dialog.addEventListener('cancel',e=>{e.preventDefault();detach();});
    dialog.addEventListener('close',()=>{if(!dialog.open&&scope)detach();});
    dialog.addEventListener('click',e=>{
      const b=e.target.closest('button[data-hw]');
      if(!b||b.disabled)return;
      if(!valid())return invalidate();
      const key=b.dataset.hw;
      if(key==='close')return detach();
      if(busy)return;
      if(key==='back')return show(previous);
      if(key==='reload')return open({locationId:snapshot.locationId,date:snapshot.date,view:'list'});
      if(key==='commit'||key==='retry')return write(key==='retry');
      if(['send','copy','link','story','preview','wait'].includes(key))return share(key);
      if(key==='start')return open({view:'create',locationId:snapshot.locationId,date:snapshot.date});
      if(key==='edit')setup(true);
      if(key.startsWith('offer-'))return open({view:'active',locationId:snapshot.locationId,date:snapshot.date,
        offerId:snapshot.offers[Number(key.slice(6))].offerId});
      if(key.startsWith('time-')){
        const next=snapshot.slots[Number(key.slice(5))];
        draft.time=next.time;
        draft.lead=Math.min(next.maxLead,Math.max(next.minLead,int(draft.lead)?draft.lead:snapshot.settings.lead));
        input('lead').value=draft.lead;update();return;
      }
      if(key.startsWith('lead-')){draft.lead=Number(key.slice(5));input('lead').value=draft.lead;update();return;}
      if(key==='custom'){draft.pct=null;input('amount').focus();input('amount').select();update();return;}
      if(key.startsWith('price-')){
        draft.pct=Number(key.slice(6));draft.price=discounted(base(),draft.pct);
        input('amount').value=field(draft.price);update();return;
      }
      show(key);
    });
    function badge(o){
      if(!live(o)||!int(o.price)||!text(o.offerId)||!text(host.scope()))return null;
      const bound=host.scope(),b=document.createElement('button');
      b.type='button'; b.className='hw34-badge';
      b.innerHTML=flame+'<span>'+esc(money(o.price))+' · до '+esc(o.deadline)+'</span>';
      b.setAttribute('aria-label','Горящее окно, '+o.time+', '+money(o.price));
      b.addEventListener('click',e=>{e.stopPropagation();if(bound===host.scope())open({offerId:o.offerId,locationId:o.locationId,date:o.date});});
      return b;
    }
    const vp=window.visualViewport;
    dialog.addEventListener('focusin',resize);
    vp?.addEventListener('resize',resize);
    window.addEventListener('resize',resize);
    return {open,clear,suspend,badge,destroy(){vp?.removeEventListener('resize',resize);window.removeEventListener('resize',resize);destroy();}};
  }
  globalThis.MinutaHotWindows=Object.freeze({mount,discounted,quote,kopecks,deadline,hourlyBalance});
})();
