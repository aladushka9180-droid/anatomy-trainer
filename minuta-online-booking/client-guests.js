(function () {
  'use strict';

  function request(guest, requestId, params, flow = 'standard', extra = {}) {
    if (!guest?.id || !guest.organizationId || !guest.name?.trim()) throw new Error('invalid_guest_booking');
    return {name:'book_minuta_guest_v207',params:{p_request_id:requestId,p_organization:guest.organizationId,
      p_guest:guest.id,p_guest_name:guest.name.trim(),p_flow:flow,p_params:{...params,...extra}}};
  }

  function createController({db,container,getScope,normalizePhone,notify}) {
    const doc=container.ownerDocument;
    const node=(tag,text,attrs={})=>{const el=doc.createElement(tag);if(text)el.textContent=text;for(const [k,v]of Object.entries(attrs))el.setAttribute(k,v);return el;};
    const group=node('details','',{class:'organization-create client-guests'});group.append(node('summary','Записать другого гостя'));
    const toggle=node('input','',{type:'checkbox'}),toggleLabel=node('label','');toggleLabel.className='settings-check';
    toggleLabel.append(toggle,node('span','Гость придёт вместо контактного клиента'));
    const select=node('select'),name=node('input','',{type:'text',maxlength:'120',autocomplete:'off'});
    const selectLabel=node('label','Гость'),nameLabel=node('label','Имя гостя');selectLabel.append(select);nameLabel.append(name);
    const status=node('p','',{role:'status'});group.append(toggleLabel,selectLabel,nameLabel,status);container.append(group);
    let phone='',known=false,epoch=0,available=true,newId='',scope='',disposed=false;
    const key=()=>{const c=getScope();return c?.organizationId&&c?.userId?JSON.stringify([c.organizationId,c.userId,c.generation]):'';};
    const option=(value,title)=>{const o=node('option',title);o.value=value;return o;};
    const clear=()=>{epoch++;scope=key();available=true;newId='';toggle.checked=false;select.replaceChildren(option('new','Новый гость'));name.value='';name.readOnly=false;name.disabled=true;select.disabled=true;name.required=false;status.textContent='История гостя хранится отдельно. Контакт и оплата остаются у заказчика.';};
    async function load() {
      if (!toggle.checked) return;
      const current=++epoch,snapshot=key();scope=snapshot;available=false;select.disabled=true;name.disabled=true;
      if (!/^7\d{10}$/.test(phone)||!snapshot) {status.textContent='Сначала укажите полный телефон контактного клиента.';return;}
      newId=crypto.randomUUID();select.replaceChildren(option('new','Новый гость'));name.value='';name.readOnly=false;
      if (known) {
        status.textContent='Загружаем гостей…';
        try {
          const result=await db.rpc('get_minuta_client_guests_v207',{p_organization:getScope().organizationId,p_phone:phone});
          if(disposed||current!==epoch||key()!==snapshot)return;
          if(result.error||result.data?.organization_id!==getScope().organizationId)throw Error('guest_read_failed');
          for(const guest of result.data.guests||[]) {
            const o=option(guest.id,guest.name);o.dataset.guestName=guest.name;select.append(o);
          }
        } catch {if(current===epoch&&key()===snapshot)status.textContent='Гости не загрузились. Выключите и снова включите выбор гостя, чтобы повторить.';return;}
      }
      if(disposed||current!==epoch||key()!==snapshot)return;
      available=true;select.disabled=false;name.disabled=false;name.required=true;
      status.textContent='История гостя хранится отдельно. Контакт и оплата остаются у заказчика.';
    }
    toggle.addEventListener('change',()=>{if(toggle.checked)void load();else clear();});
    select.addEventListener('change',()=>{
      if(select.value==='new'){newId=crypto.randomUUID();name.value='';name.readOnly=false;}
      else {name.value=select.selectedOptions[0]?.dataset.guestName||'';name.readOnly=true;}
    });
    clear();
    return Object.freeze({
      setContact(value,isKnown){const next=normalizePhone(value);if(phone===next&&known===Boolean(isKnown))return;phone=next;known=Boolean(isKnown);clear();},
      selection(value){
        if(!toggle.checked)return null;
        if(!available||scope!==key()||normalizePhone(value)!==phone)throw Error('guest_context_unavailable');
        if(!name.value.trim())throw Error('guest_name_required');
        return Object.freeze({id:select.value==='new'?newId:select.value,name:name.value.trim(),organizationId:getScope().organizationId,phone});
      },
      reset:clear,destroy(){disposed=true;clear();group.remove();}
    });
  }

  function history(container,groups) {
    const doc=container.ownerDocument;container.replaceChildren();
    for(const guest of groups||[]) {
      const section=doc.createElement('details'),heading=doc.createElement('summary');heading.textContent=guest.name;section.append(heading);
      const list=doc.createElement('ul');for(const booking of guest.bookings||[]){const item=doc.createElement('li');item.textContent=`${booking.booking_date} · ${String(booking.booking_time).slice(0,5)} · ${booking.status==='cancelled'?'Отменена':'Запись'}`;list.append(item);}
      section.append(list);container.append(section);
    }
  }
  window.MinutaClientGuests=Object.freeze({request,createController,history});
})();
