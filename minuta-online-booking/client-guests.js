(function () {
  'use strict';

  function request(guest, requestId, params, flow = 'standard', extra = {}) {
    if (!guest?.id || !guest.organizationId || !guest.name?.trim()) throw new Error('invalid_guest_booking');
    return {name:'book_minuta_guest_v207',params:{p_request_id:requestId,p_organization:guest.organizationId,
      p_guest:guest.id,p_guest_name:guest.name.trim(),p_flow:flow,p_params:{...params,...extra}}};
  }
  function fromRpc(guest,name,params) {
    const flow={provider_book_appointment:'standard',create_provider_visit_v198:'visit',provider_repeat_appointment_v164:'repeat',book_minuta_provider_day_v192:'day',book_minuta_day_exception_v192:'day_exception'}[name];
    if(!flow)throw Error('unsupported_guest_booking_flow');
    const {p_request_id,...rest}=params;
    return request(guest,p_request_id,rest,flow);
  }

  // Use the same list order and visible booking data in history and the picker.
  // The label must never become the guest's name in a booking request.
  function guestLabels(guests) {
    const ids=new Set();
    if(!Array.isArray(guests))throw Error('guest_read_failed');
    for(const guest of guests){
      if(typeof guest?.id!=='string'||!guest.id.trim()||ids.has(guest.id)||
         typeof guest.name!=='string'||!guest.name.trim()||!Array.isArray(guest.bookings)||
         guest.bookings.some(b=>!b?.booking_date||!b.booking_time||!b.status))throw Error('guest_read_failed');
      ids.add(guest.id);
    }
    const counts=new Map(),seen=new Map();
    const key=guest=>guest.name.trim().toLocaleLowerCase('ru');
    for(const guest of guests)counts.set(key(guest),(counts.get(key(guest))||0)+1);
    return guests.map(guest=>{
      const name=key(guest);
      if(counts.get(name)===1)return guest.name;
      const index=(seen.get(name)||0)+1;
      seen.set(name,index);
      const booking=guest.bookings?.[0];
      const when=booking?.booking_date?' · '+booking.booking_date.split('-').reverse().join('.')+' '+String(booking.booking_time||'').slice(0,5):'';
      return guest.name+' · №'+index+when;
    });
  }

  function createController({db,container,getScope,normalizePhone,notify,onChange=()=>{}}) {
    const doc=container.ownerDocument;
    const node=(tag,text,attrs={})=>{const el=doc.createElement(tag);if(text)el.textContent=text;for(const [k,v]of Object.entries(attrs))el.setAttribute(k,v);return el;};
    const group=node('details','',{class:'minuta-four-tool organization-create client-guests'});group.append(node('summary','Записать другого гостя'));
    const toggle=node('input','',{type:'checkbox'}),toggleLabel=node('label','');toggleLabel.className='settings-check';
    toggleLabel.append(toggle,node('span','Гость придёт вместо контактного клиента'));
    const select=node('select'),name=node('input','',{type:'text',maxlength:'120',autocomplete:'off'});
    const selectLabel=node('label','Гость'),nameLabel=node('label','Имя гостя');selectLabel.append(select);nameLabel.append(name);
    const status=node('p','',{role:'status'});group.append(toggleLabel,selectLabel,nameLabel,status);container.append(group);
    let phone='',known=false,epoch=0,available=true,newId='',scope='',disposed=false;
    const key=()=>{const c=getScope();return c?.organizationId&&c?.userId?JSON.stringify([c.organizationId,c.userId,c.generation,c.role]):'';};
    const option=(value,title)=>{const o=node('option',title);o.value=value;return o;};
    const clear=()=>{epoch++;scope=key();available=true;newId='';toggle.checked=false;select.replaceChildren(option('new','Новый гость'));name.value='';name.readOnly=false;name.disabled=true;select.disabled=true;name.required=false;status.textContent='История гостя хранится отдельно. Контакт и оплата остаются у заказчика.';};
    async function load() {
      if (!toggle.checked) return;
      const current=++epoch,snapshot=key();scope=snapshot;available=false;select.disabled=true;name.disabled=true;
      if (!/^7\d{10}$/.test(phone)||!snapshot) {status.textContent='Сначала укажите полный телефон контактного клиента.';return;}
      newId=crypto.randomUUID();select.replaceChildren(option('new','Новый гость'));name.value='';name.readOnly=false;
      const currentScope=()=>{
        if(disposed||current!==epoch)return false;
        if(key()===snapshot)return true;
        status.textContent='Доступ изменился. Откройте запись заново.';
        return false;
      };
      if (known) {
        status.textContent='Загружаем гостей…';
        try {
          const result=await db.rpc('get_minuta_client_guests_v207',{p_organization:getScope().organizationId,p_phone:phone});
          if(!currentScope())return;
          if(result.error||result.data?.organization_id!==getScope().organizationId)throw Error('guest_read_failed');
          const guests=result.data.guests, labels=guestLabels(guests);
          for(const [index,guest] of guests.entries()) {
            const o=option(guest.id,labels[index]);o.dataset.guestName=guest.name;select.append(o);
          }
        } catch {if(currentScope())status.textContent='Гости не загрузились. Выключите и снова включите выбор гостя, чтобы повторить.';return;}
      }
      if(disposed||current!==epoch||key()!==snapshot)return;
      available=true;select.disabled=false;name.disabled=false;name.required=true;
      status.textContent='История гостя хранится отдельно. Контакт и оплата остаются у заказчика.';
    }
    toggle.addEventListener('change',async()=>{if(toggle.checked)await load();else clear();if(!disposed&&scope===key())onChange();});
    select.addEventListener('change',()=>{
      if(select.value==='new'){newId=crypto.randomUUID();name.value='';name.readOnly=false;}
      else {name.value=select.selectedOptions[0]?.dataset.guestName||'';name.readOnly=true;}
      onChange();
    });
    name.addEventListener('input',onChange);
    clear();
    return Object.freeze({
      setContact(value,isKnown){const next=normalizePhone(value);if(phone===next&&known===Boolean(isKnown))return;phone=next;known=Boolean(isKnown);clear();},
      selection(value){
        if(!toggle.checked)return null;
        if(!available||scope!==key()||normalizePhone(value)!==phone)throw Error('guest_context_unavailable');
        if(!name.value.trim())throw Error('guest_name_required');
        return Object.freeze({id:select.value==='new'?newId:select.value,name:name.value.trim(),organizationId:getScope().organizationId,phone});
      },
      snapshot(){return toggle.checked&&newId&&phone?{id:select.value==='new'?newId:select.value,name:name.value,organizationId:getScope()?.organizationId,phone}:null;},
      async restore(value){
        if(!value||value.organizationId!==getScope()?.organizationId||normalizePhone(value.phone)!==phone||!/^7\d{10}$/.test(phone)||!/^[a-f0-9-]{36}$/i.test(value.id||''))return;
        group.open=true;toggle.checked=true;await load();if(!available||scope!==key()||normalizePhone(value.phone)!==phone)return;
        const existing=[...select.children].find(o=>o.value===value.id);
        if(existing){select.value=value.id;name.value=existing.dataset.guestName;name.readOnly=true;}
        else{select.value='new';newId=value.id;name.value=String(value.name||'').slice(0,120);name.readOnly=false;}
      },
      reset:clear,destroy(){disposed=true;clear();group.remove();}
    });
  }

  function history(container,groups) {
    const doc=container.ownerDocument;container.replaceChildren();
    const labels=guestLabels(groups);
    for(const [index,guest] of groups.entries()) {
      const section=doc.createElement('details'),heading=doc.createElement('summary');heading.textContent=labels[index];section.append(heading);
      const list=doc.createElement('ul');for(const booking of guest.bookings||[]){const item=doc.createElement('li');item.textContent=`${booking.booking_date} · ${String(booking.booking_time).slice(0,5)} · ${booking.status==='cancelled'?'Отменена':'Запись'}`;list.append(item);}
      section.append(list);container.append(section);
    }
  }
  window.MinutaClientGuests=Object.freeze({request,fromRpc,createController,history});
})();
