// Account data stays in IndexedDB. Never put REST responses or credentials in Cache Storage.
(function (global) {
  'use strict';
  const compact = (row, keys) => Object.fromEntries(keys.split(' ').map(k => [k,row[k] ?? null]));
  const rows = value => Array.isArray(value) ? value : [];
  const same = (a,b) => Object.keys(b).every(k => (a[k] ?? null) === b[k]);
  const transient = e => !e?.code || /^(08|PGRST00|NETWORK|Abort|Timeout)/.test(e.code);
  const operations = ['booking','service','schedule','client'];
  const columns = {
    service:'name price_rub duration_minutes active',
    schedule:'enabled start_time end_time break_start break_end slot_interval_minutes',
    booking:'booking_date booking_time duration_minutes status service_id'
  };
  const target = (type,row) => type === 'schedule' ? row.weekday : row.id;
  const tables = {service:'services',schedule:'provider_schedule',booking:'bookings'};
  const clock = x => String(x || '').slice(0,5);
  const validTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  const changes = {
    service: v => ({name:v.name.trim(),price_rub:Number(v.price)}),
    schedule: v => ({start_time:v.start,end_time:v.end,enabled:v.enabled==='on'}),
    booking: v => ({booking_date:v.date,booking_time:v.time}),
    client: v => ({name:v.name.trim(),phone:normalizePhone(v.phone)})
  };
  function validate(type,v,base) {
    const nameOk = v.name?.length >= 2 && v.name.length <= (type==='client'?80:120);
    switch (type) {
      case 'service': return nameOk && Number.isSafeInteger(v.price_rub) && v.price_rub>=0 && v.price_rub<=1000000;
      case 'schedule': return validTime(v.start_time) && validTime(v.end_time) && v.start_time<v.end_time &&
        (!base.break_start || (clock(base.break_start)>=v.start_time && clock(base.break_end)<=v.end_time));
      case 'booking': return /^\d{4}-\d\d-\d\d$/.test(v.booking_date) && validTime(v.booking_time);
      case 'client': return nameOk && /^7\d{10}$/.test(v.phone);
      default: return false;
    }
  }
  // Only send the explicit fields of a supported action, never a stored query or arbitrary patch.
  async function replay(db,job,scope,valid) {
    const {type,base,value:v,id,request}=job;
    const {user,org}=scope;
    if (job.user!==user || job.org!==org || job.role!==scope.role || job.manage!==scope.manage) return 'blocked';
    if (!operations.includes(type) || !validate(type,v,base) || !valid()) return 'blocked';
    if (type==='client') {
      if (!scope.manage) return 'blocked';
      const {data,error}=await db.rpc('create_minuta_offline_client',{
        p_organization:org,p_request:request,p_phone:v.phone,p_name:v.name
      });
      if (error) throw error;
      return data?.request_id===request && data?.organization_id===org ? 'done' : 'blocked';
    }
    const key=type==='schedule'?'weekday':'id';
    const ref=job.ref;
    if (!ref || id!==type+':'+ref) return 'blocked';
    const fields=columns[type].split(' ');
    const select=fields.join(',')+(type==='booking'?',organization_id':'');
    const lookup=query=>query.eq('performer_id',user).eq(key,ref);
    const {data:row,error}=await lookup(db.from(tables[type]).select(select)).maybeSingle();
    if (error) throw error;
    if (!valid()) return 'pending';
    if (!row || (type==='booking' && row.organization_id!==org)) return 'conflict';
    const patch=type==='service'?{name:v.name,price_rub:v.price_rub}:type==='schedule'
      ?{start_time:v.start_time,end_time:v.end_time,enabled:v.enabled}
      :{booking_date:v.booking_date,booking_time:v.booking_time};
    const matches=r=>r && Object.keys(patch).every(k=>/_time$/.test(k)?clock(r[k])===patch[k]:r[k]===patch[k]);
    if (matches(row)) return type!=='booking' || (row.status===base.status && row.service_id===base.service_id && row.duration_minutes===base.duration_minutes) ? 'done':'conflict';
    if (!fields.every(k=>Object.hasOwn(base,k)) || !same(row,compact(base,columns[type]))) return 'conflict';
    if (type==='booking') {
      if (row.status!=='confirmed') return 'conflict';
      const result=await db.rpc('reschedule_minuta_provider_booking_v143',{
        p_booking:ref,p_date:v.booking_date,p_time:v.booking_time,
        p_expected_date:base.booking_date,p_expected_time:base.booking_time
      });
      if (result.error) throw result.error;
      return result.data?.booking_id===ref && result.data.performer_id===user && matches(result.data) ? 'done':'pending';
    }
    // Compare and update in one statement. Another device may have edited the row since the read.
    let update=lookup(db.from(tables[type]).update(patch));
    for (const k of fields) update=base[k]==null?update.is(k,null):update.eq(k,base[k]);
    const saved=await update.select(select).maybeSingle();
    if (saved.error) throw saved.error;
    return matches(saved.data)?'done':'conflict';
  }

  function create(api) {
    const {db,store}=api;
    let issue='', lastTime=0, snapshot=null, queue=[], epoch=0, timer, lastFetch=0, syncing=false;
    const cacheName='workspace-read-v1';
    const queueKey=s=>'provider-offline-edits-v1:'+s.user+':'+s.org;
    const current=s=>s && s.generation===api.generation() && s.user===api.user() && s.epoch===epoch && s===snapshot;
    const manager=o=>o?.can_manage===true && ['owner','admin'].includes(o.current_role);
    const matchesScope=(s,o)=>o?.id===s.org && o.current_role===s.role && manager(o)===s.manage;
    const verified=s=>current(s) && api.canSend() && matchesScope(s,api.organization());
    const offline=()=>!navigator.onLine || api.cached();
    const protect=async(s,action)=>{
      if (!navigator.locks?.request) return action();
      return navigator.locks.request(queueKey(s),action);
    };
    const fresh=s=>s && s.user===api.user() && s.time<=Date.now()+300000 && Date.now()-s.time<api.ttl;
    const readQueue=async s=>rows((await store.get(queueKey(s)))?.data).filter(j=>j?.user===s.user && j.org===s.org && j.role===s.role && j.manage===s.manage && j.value && operations.includes(j.type));
    function reset(){
      issue='';lastTime=0;++epoch; clearTimeout(timer); lastFetch=0; snapshot=null; queue=[]; syncing=false;
      document.querySelectorAll('.provider-local-copy').forEach(el=>el.remove());
      document.querySelectorAll('.provider-local-only').forEach(el=>el.classList.remove('provider-local-only'));
    }
    async function restore(){
      const user=api.user(), rev=epoch, generation=api.generation();
      const saved=await api.read(cacheName,user);
      if (rev!==epoch || generation!==api.generation() || user!==api.user() || !offline()) return;
      const marker=api.marker?.(user);
      lastTime=marker?.time || 0;
      issue=marker?.issue || (lastTime && Date.now()-lastTime>=api.ttl?'expired':'');
      if (fresh(saved?.data) && saved.data.org && saved.data.role && (!api.organization() || matchesScope(saved.data,api.organization()))) {
        const s=snapshot={...saved.data,epoch,generation};
        const items=await readQueue(s);
        if (!current(s) || !offline()) return;
        queue=items;
        api.restore(s);
      }
      render();
    }
    async function prefetch(s) {
      const scope={p_organization:s.org};
      const today=api.today();
      const rpc=async(name,args=scope)=>{
        const {data,error}=await db.rpc(name,args);
        if (error && transient(error)) throw error;
        if (error || !data || (data.organization_id && data.organization_id!==s.org)) return null;
        return data;
      };
      const tasks={
        notifications:async()=>api.notifications(),
        settings:async()=>api.settings(),
        portfolio:async()=> {
          const {data,error}=await db.from('portfolio_items').select('procedure_name,description').eq('performer_id',s.user).limit(100);
          return error?null:data?.map(i=>[i.procedure_name,i.description]);
        },
        waitlist:async()=> {
          const results=await Promise.all(['booking_waitlist_requests','organization_waitlist_requests'].map((t,i)=>
            db.from(t).select('desired_date,client_name,time_period').eq(i?'organization_id':'performer_id',i?s.org:s.user)
              .in('status',['waiting','contacted']).order('desired_date').limit(200)));
          return results.some(r=>r.error)?null:results.flatMap(r=>rows(r.data).map(i=>[i.client_name,i.desired_date,i.time_period]));
        },
        messages:async()=>{
          const data=await rpc('list_minuta_provider_conversations_v162',{...scope,p_limit:50,p_before_activity:null,p_before_id:null,p_query:''});
          const list=data?.items || data?.conversations || data;
          return Array.isArray(list)?list.map(i=>[i.title||i.counterparty_name||i.client_name||'Диалог',i.last_message_preview||i.last_preview||i.preview]):null;
        },
        'feedback-inbox':async()=> {
          const data=await rpc('get_minuta_feedback_inbox_v146');
          return data?.items?.map(i=>[i.request_number,i.message]);
        },
        analytics:async()=>{
          const start=today.slice(0,8)+'01';
          const data=await rpc('get_minuta_finance_screen_v163',{...scope,p_start:start,p_end:today,p_performer:null,p_limit:30,p_before_occurred_at:null,p_before_key:null});
          const summary=data?.summary;
          if (!data?.finance_enabled || data.currency!=='RUB' || !Number.isSafeInteger(summary?.received_minor) || !Number.isSafeInteger(summary.expense_minor)) return null;
          return [['Финансы за '+start+' — '+today],['Поступления',summary.received_minor/100+' ₽'],['Расходы',summary.expense_minor/100+' ₽']];
        }
      };
      await Promise.allSettled(Object.entries(tasks).map(async ([key,task])=>{
        let data;
        try {data=await task();}
        catch {if (verified(s)) s.states[key]='error';return;}
        if (verified(s)) {
          s.states[key]=data?'ready':'error';
          if (data) {s.panels[key]=data.slice(0,400).map(entry=>entry.map(v=>String(v??'').slice(0,240)));s.times[key]=Date.now();}
          else {delete s.panels[key];delete s.times[key];}
        }
      }));
      if (verified(s)) {
        s.clients=api.clients();
        await persist(s);
      }
    }
    function serial(s) {
      const {epoch,generation,...data}=s;
      // Keep one bounded workspace per user. A queued edit is never evicted with its read model.
      const copy=structuredClone(data);
      const size=()=>new TextEncoder().encode(JSON.stringify(copy)).length;
      for (const key of ['feedback-inbox','portfolio','messages','waitlist']) {
        if (size()<=524288) break;
        if (copy.panels[key]) copy.states[key]='limit';
        delete copy.panels[key];
      }
      // Oversized copies must not prevent an already durable queue from draining.
      if(size()>524288) return null;
      return copy;
    }
    async function persist(s) {
      if (!verified(s)) return;
      try {
        const data=serial(s);
        if(data) {
          const saved=await api.save(cacheName,data,s.user);
          if(verified(s)) issue=saved?'':'error';
        } else {
          issue='limit';
          await api.remove(cacheName,s.user);
        }
        if (verified(s)) {
          lastTime=issue ? api.marker?.(s.user)?.time || 0 : s.time;
          api.stamp?.(s.user,issue,lastTime);
        }
      } catch { if(verified(s)) issue='error'; }
    }
    async function online() {
      const org=api.organization(),user=api.user();
      if (!user || !org?.id || !org.current_role || !api.canSend()) {render();return;}
      if (!current(snapshot) || !matchesScope(snapshot,org)) reset();
      const s=snapshot ||= {org:org.id,user,role:org.current_role,generation:api.generation(),epoch,panels:{},times:{},states:{}};
      Object.assign(s,{time:Date.now(),statistics:api.statistics(org.id),name:org.name,manage:manager(org),
        members:rows(org.members).filter(i=>i.active).map(i=>[i.display_name]),
        locations:rows(org.locations).filter(i=>i.active).map(i=>[i.name,i.address]),clients:api.clients()});
      await persist(s);
      const items=await readQueue(s);
      if (!verified(s)) return;
      queue=items;
      render();
      if (Date.now()-lastFetch>300000) {
        lastFetch=Date.now();
        void prefetch(s).catch(()=>{lastFetch=0});
      }
      await protect(s,()=>flush(s));
    }
    async function flush(s) {
      if (!verified(s) || syncing || !queue.some(j=>j.status==='pending')) return;
      syncing=true;
      let changed=false;
      try {
        const items=await readQueue(s);
        for (const job of items) {
          if (!verified(s)) break;
          if (job.status!=='pending') continue;
          if (job.org!==s.org || job.user!==s.user) continue;

          let status;
          try { status=await replay(db,job,s,()=>verified(s)); }
          catch(e){status=transient(e)?'pending':e.code==='23505'?'conflict':'blocked';}
          if (!verified(s)) break;
          if (status==='pending') continue;
          if (await store.changeQueue(queueKey(s),[job],status==='done'?[]:[{...job,status}])) changed ||= status==='done';
        }
        const remaining=await readQueue(s);
        if (!current(s)) return;
        queue=remaining; render();
        if (changed) {lastFetch=0;api.refresh(()=>verified(s));}
      } finally {
        if (current(s)) {
          syncing=false;
          clearTimeout(timer);
          if (queue.some(j=>j.status==='pending')) timer=setTimeout(()=>protect(s,()=>flush(s)).catch(()=>{}),30000);
        }
      }
    }

    const labels={bookings:'Записи',services:'Услуги',schedule:'Расписание',clients:'Клиенты',organization:'Организация',
      portfolio:'Портфолио',messages:'Сообщения',waitlist:'Лист ожидания','feedback-inbox':'Обращения',analytics:'Статистика'};
    const localOnly=['organization','messages','waitlist','portfolio','feedback-inbox'];
    function add(parent,tag,text='',attrs={}) {
      const node=document.createElement(tag);
      node.textContent=text;
      Object.assign(node,attrs);
      parent.append(node);
      return node;
    }
    function editor(box,s,type) {
      const source=api.source(type,s);
      if (type==='client'?!s.manage:!source.length) return;
      const details=add(box,'details');
      add(details,'summary',({service:'Изменить услугу',booking:'Перенести запись',client:'Добавить клиента',schedule:'Изменить рабочие часы'})[type]);
      const form=add(details,'form');
      const field=(text,name,kind='text',props={})=>{
        const label=add(form,'label',text);
        return add(label,'input','',{type:kind,name,required:kind!=='checkbox',...props});
      };
      let select;
      if (type!=='client') {
        select=add(add(form,'label',({service:'Услуга',booking:'Запись',schedule:'День недели'})[type]),'select');
        source.forEach((item,i)=>add(select,'option',item.label,{value:String(i)}));
      }
      const fields=add(form,'div');
      const inputs={};
      function fill() {
        const row=source[Number(select?.value)] || {};
        for (const input of Object.values(inputs)) input.parentElement.remove();
        if(type==='service' || type==='client') inputs.name=field(type==='client'?'Имя':'Название','name','text',{value:row.name || '',maxLength:type==='client'?80:120,minLength:2});
        if(type==='service') inputs.price=field('Цена, ₽','price','number',{value:row.price_rub,min:0,max:1000000,step:1});
        if(type==='client') inputs.phone=field('Телефон','phone','tel');
        if(type==='booking'){
          inputs.date=field('Новая дата','date','date',{value:row.booking_date,min:api.today()});
          inputs.time=field('Начало','time','time',{value:clock(row.booking_time)});
        }
        if(type==='schedule'){
          inputs.enabled=field('Рабочий день','enabled','checkbox',{checked:row.enabled});
          inputs.start=field('Начало','start','time',{value:clock(row.start_time)});
          inputs.end=field('Окончание','end','time',{value:clock(row.end_time)});
          fields.textContent=row.break_start?'Перерыв '+clock(row.break_start)+'–'+clock(row.break_end):'';
        }
        form.append(button,notice);
      }
      const button=add(form,'button','Сохранить на устройстве',{type:'submit'});
      const notice=add(form,'small');
      notice.setAttribute('role','status');
      fill();
      select?.addEventListener('change',fill);
      form.addEventListener('submit',async e=>{
        e.preventDefault();
        if (button.disabled) return;
        if (!current(s) || !fresh(s) || !offline() || !api.ready()) {
          notice.textContent='Данные изменились. Откройте раздел заново.';return;
        }
        const row=source[Number(select?.value)];
        const value=changes[type](Object.fromEntries(new FormData(form)));
        const base=row?compact(row,columns[type]):{};
        if (!validate(type,value,base)) {notice.textContent='Проверьте данные и время перерыва.';return;}
        if (type==='client' && api.hasPhone(value.phone)) {notice.textContent='Клиент с таким телефоном уже есть.';return;}
        const ref=row?target(type,row):value.phone;
        const id=type+':'+ref;
        const label=row?.label || value.name;
        const job={id,ref,type,base,value,label,user:s.user,org:s.org,role:s.role,manage:s.manage,request:crypto.randomUUID(),status:'pending'};
        button.disabled=true;
        try {
          if (!await store.changeQueue(queueKey(s),[],[job])) {
            notice.textContent='Уже есть изменение для этой строки. Проверьте очередь.';return;
          }
          const next=await readQueue(s);
          if (!current(s)) return;
          queue=next;render();
          if (verified(s)) void protect(s,()=>flush(s)).catch(()=>{});
        } catch {notice.textContent='Сохранить не удалось. Проверьте свободное место.';}
        finally {button.disabled=false;}
      });
    }
    function render(){
      const view=document.querySelector('#dashboard')?.dataset.activeView;
      const panel=document.querySelector('[data-provider-panel="'+view+'"]');
      if (!panel || !api.user()) return;
      const s=current(snapshot) && fresh(snapshot)?snapshot:null;
      const local=offline();
      panel.querySelector('.provider-local-copy')?.remove();
      panel.classList.toggle('provider-local-only',local && localOnly.includes(view));
      if (view==='more' || (!local && !queue.length)) return;
      const box=document.createElement('section');
      box.className='panel provider-local-copy';
      const anchor=panel.querySelector(':scope > .view-title');
      if (!localOnly.includes(view) && anchor) anchor.after(box);
      else panel.prepend(box);
      if (local && localOnly.includes(view)) add(box,'h2',labels[view]);
      const at=s?.times?.[view];
      const scoped=['portfolio','messages','feedback-inbox','waitlist','analytics','settings','notifications'].includes(view);
      const expired=at && Date.now()-at>=api.ttl;
      const state=expired?'expired':issue || s?.states?.[view] || (scoped&&!at?'missing':'');
      const stamp=scoped && s?at:s?.time || lastTime;
      if(local) {
        add(box,'small',(navigator.onLine?'Проверяем связь':'Нет интернета')+(stamp?' · Данные на '+new Date(stamp).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):''));
        const reason=({error:'Не удалось обновить копию',limit:'Копия не поместилась на устройстве',expired:'Срок копии истёк',missing:'Сводка ещё не загружена'})[state];
        if(reason) add(box,'small',reason);
      }
      if (queue.length && s) {
        const details=add(box,'details');
        const count=queue.filter(j=>j.status!=='pending').length;
        add(details,'summary','Ожидают отправки · '+(queue.length-count)+(count?' · Требуют проверки · '+count:''));
        for (const item of queue) {
          const line=add(details,'p',item.label+' → '+Object.values(item.value).map(v=>typeof v==='boolean'?(v?'Рабочий':'Выходной'):v).join(' · '));
          if (item.status==='pending') continue;
          add(line,'small',item.status==='conflict'?'Данные изменились. Сверьте с сервером.':'Сервер не подтвердил изменение. Проверьте доступ и данные.');
          const remove=add(line,'button','Отменить локальную правку',{type:'button'});
          remove.onclick=async()=>{
            if (!current(s) || !confirm('Отменить только эту локальную правку?')) return;
            await store.changeQueue(queueKey(s),[item],[]);
            const next=await readQueue(s);
            if(current(s)){queue=next;render();}
          };
        }
      }
      if (!local) return;
      const type=({services:'service',clients:'client',bookings:'booking',schedule:'schedule'})[view];
      if(type && s && api.ready()) editor(box,s,type);
      let list=s?.panels[view];
      if (list && (expired || !at)) list=null;
      if (view==='analytics' && s) list=[...rows(s.statistics),...rows(list)];
      if (view==='organization' && s) {
        add(box,'h3',s.name);
        list=[['Сотрудники · '+s.members.length],...s.members,['Филиалы · '+s.locations.length],...s.locations];
      }
      if (list) {
        if (!list.length) add(box,'p','На момент обновления данных нет.');
        for (const entry of list) {
          const line=add(box,'div');
          add(line,'strong',String(entry[0] || ''));
          if (entry.length>1) add(line,'span',entry.slice(1).filter(Boolean).join(' · '));
        }
      } else if (localOnly.includes(view)) add(box,'p','Раздел обновится при подключении.');
    }
    function scopeChanged(org,temporary) {
      if (!snapshot || temporary || (!org && !navigator.onLine)) return;
      if (matchesScope(snapshot,org)) return;
      const user=snapshot.user;
      reset();
      void api.remove(cacheName,user).catch(()=>{});
      try {api.stamp?.(user,'',0);} catch {}
    }
    function clientsLoaded(){
      const s=snapshot;
      if (!verified(s)) return;
      s.clients=api.clients();
      void persist(s);
    }
    async function confirmLogout(user) {
      const generation=api.generation();
      const valid=()=>user===api.user() && generation===api.generation();
      let items;
      try {
        await api.pending();
        items=await store.reviewQueues(user);
      } catch {
        return valid() && confirm('Не удалось проверить очередь. Выйти без удаления отложенных изменений?');
      }
      if (!valid()) return false;
      const count=items.reduce((n,[,entry])=>n+entry.data.length,0);
      const attempt=api.attempt(user);
      if ((count || attempt) && !confirm('Несинхронизированных изменений во всех организациях на этом устройстве — '+count+'. '+
        (attempt?'Создание записи ещё не подтверждено. ':'')+'Выйти и удалить эти локальные данные?')) return false;
      try {
        await store.reviewQueues(user,items,valid);
        return valid();
      } catch {
        if(valid()) api.notice('Не удалось подтвердить состав очереди. Изменения сохранены. Повторите выход.');
        return false;
      }
    }
    return {render,reset,online,restore,offline,scopeChanged,clientsLoaded,count:()=>queue.length,confirmLogout,clear:user=>store.removePrefix('provider-offline-edits-v1:'+user+':')};
  }
  const attach=()=>create({
  db, store:reliability, ttl:PROVIDER_CACHE_MAX_AGE, today:businessTodayIso,
  pending:()=>offlineBookingSavePromise,attempt:readProviderBookingAttempt,notice:notify,
  generation:()=>sessionGeneration, user:()=>currentUser?.id, organization:()=>organizationController.getActiveOrganization(),
  read:readProviderCache, save:saveProviderCache,
  stamp:(user,issue,time)=>localStorage.setItem('workspace-stamp:'+user,JSON.stringify({issue,time})),
  marker:user=>{
    try {
      const item=JSON.parse(localStorage.getItem('workspace-stamp:'+user));
      return item;
    } catch {return null;}
  },
  remove:(name,user)=>reliability.remove(providerCacheKey(name,user)),
  cached:()=>providerSessionTrust==='cached' || bookingReadConnectionUnavailable,
  canSend:()=>navigator.onLine && writesAllowed && providerSessionTrust==='verified' &&
    organizationController.availability==='ready' && !bookingUsesDemoData(),
  ready:()=>offlineBookingInputsReady && offlineBookingAccessReady && offlineBookingSnapshotFresh(),
  notifications:()=>notificationOutboxRemoteAvailable ? [['Последние уведомления · '+notificationOutbox.length],
    ['В очереди',String(notificationOutbox.filter(i=>['pending','sending'].includes(i.status)).length)],
    ['Ошибки доставки',String(notificationOutbox.filter(i=>i.status==='failed').length)]] : null,
  settings:()=>notificationSettingsRemoteAvailable ? [['Условия записи'],
    ['Отмена за',bookingPolicy.cancel_cutoff_hours+' ч'],['Перенос за',bookingPolicy.reschedule_cutoff_hours+' ч']]
    .filter(row=>!row[1] || !/undefined|null/.test(row[1])) : null,
  statistics:org=>{
    const today=businessTodayIso();
    const visits=allBookings.filter(i=>i.performer_id===currentUser.id && i.organization_id===org &&
      i.booking_date>=today.slice(0,8)+'01' && i.booking_date<=today && !isScheduleBlock(i));
    return [['Мои записи с начала месяца',String(visits.length)],['Отменены',String(visits.filter(i=>i.status==='cancelled').length)]];
  },
  clients:()=>importedClients.slice(0,500).map(({name,phone})=>({name,phone})),
  hasPhone:phone=>buildClients().some(row=>row.phone===phone),
  restore:s=>{
    if (providerSessionTrust==='cached') {
      activeClientOrganizationId=s.org;
      importedClients=s.clients;
      renderBookingData();
    }
  },
  source:(type,s)=>{
    if (type==='service') return ownServices.filter(row=>row.performer_id===s.user && (!row.organization_id || row.organization_id===s.org))
      .map(row=>({...row,label:row.name}));
    if (type==='schedule') return scheduleRows.filter(row=>row.performer_id===s.user)
      .map(row=>({...row,label:weekdayNames[row.weekday-1]}));
    if (type==='booking') return allBookings.filter(row=>row.performer_id===s.user && row.organization_id===s.org &&
      row.status==='confirmed' && row.booking_date>=businessTodayIso() && !row.series_id && !row.group_id && !isScheduleBlock(row))
      .map(row=>({...row,label:row.booking_date+' '+row.booking_time.slice(0,5)+' · '+row.client_name}));
    return [];
  },
  refresh:valid=>setTimeout(()=>{ if(valid()) {
    void clientImportController.load({background:true});
    void synchronizeProvider();
  }},0)
});
  global.MinutaOfflineWorkspace={create,replay,attach};
})(window);
