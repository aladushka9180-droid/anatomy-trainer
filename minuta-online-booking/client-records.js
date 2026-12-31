(function initClientRecords(global) {
  'use strict';
  const BUCKET = 'minuta-client-records';
  const PAGE = 30;
  const MAX_BYTES = 10 * 1024 * 1024;
  const icon=name=>`<svg class="ui-icon" aria-hidden="true"><use href="ui-icons.svg#icon-${name}"></use></svg>`;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // Reuse one formatter per render so a device time zone change takes effect on refresh.
  function createDateFormatter() {
    const formatter = new Intl.DateTimeFormat('ru-RU', {day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
    return value => {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? '' : formatter.format(d);
    };
  }
  const money = value => new Intl.NumberFormat('ru-RU', {style:'currency',currency:'RUB',maximumFractionDigits:0}).format(value);
  const size = value => value < 1024 * 1024 ? `${Math.ceil(value / 1024)} КБ` : `${(value / 1024 / 1024).toFixed(1)} МБ`;

  async function prepareFile(file) {
    if (!file || file.size < 1 || file.size > MAX_BYTES) throw new Error('file_size');
    const head = new Uint8Array(await file.slice(0,12).arrayBuffer());
    if (head[0]===37 && head[1]===80 && head[2]===68 && head[3]===70 && head[4]===45) {
      return {blob:file,type:'application/pdf',name:file.name.replace(/\.[^.]+$/, '') + '.pdf'};
    }
    const image = (head[0]===255 && head[1]===216 && head[2]===255)
      || (head[0]===137 && head[1]===80 && head[2]===78 && head[3]===71)
      || (String.fromCharCode(...head.slice(0,4))==='RIFF' && String.fromCharCode(...head.slice(8,12))==='WEBP');
    if (!image || !global.createImageBitmap) throw new Error('file_format');
    const bitmap = await global.createImageBitmap(file);
    try {
      if (bitmap.width * bitmap.height > 40000000) throw new Error('image_dimensions');
      const scale = Math.min(1,2400/Math.max(bitmap.width,bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(bitmap.width*scale));
      canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('file_format');
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/webp',0.9));
      if (!blob || blob.size > MAX_BYTES || blob.size===0) throw new Error('file_size');
      return {blob,type:blob.type,name:file.name.replace(/\.[^.]+$/, '') + (blob.type==='image/webp'?'.webp':'.png')};
    } finally { bitmap.close(); }
  }

  function createController(options) {
    const {db,getContext,requireWrites} = options;
    let organization = null, client = null, rows = [], remote = null;
    let generation = 0, loading = false, busy = false, more = false, offset = 0, historyLimit = 8;
    let expanded=false;
    let currentView = 'history';
    let host = null, errorText = '', pendingNote = null, pendingFile = null, interrupted = false;
    let editing=null, savingNote=false;
    const drafts=new Map();
    const canEdit=row=>row?.kind==='note' && row.can_edit===true &&
      Number.isSafeInteger(row.edit_revision) && row.edit_revision>=0;
    const $ = selector => host?.querySelector(selector);
    function token() { return {generation, ...getContext(), organizationId:organization?.id, phone:client?.phone}; }
    function current(t) {
      const now = getContext();
      return t.generation===generation && t.userId===now.userId && t.sessionGeneration===now.sessionGeneration
        && t.organizationId===organization?.id && t.phone===client?.phone;
    }
    function accessRevoked(error) {
      return /access_denied|42501|permission|membership|suspended|client_records_disabled/i.test(
        [error?.code,error?.message].join(' ')) || Number(error?.statusCode || error?.status) === 403;
    }
    // Only project already-authorized, visit-linked journal entries. Never use
    // the shared contact note or the client's booking comment as a fallback.
    function updateVisitNotes() {
      const latest = new Map();
      if (remote?.enabled === true && client && organization?.id) {
        const visits = new Set((client.bookings || []).map(visit => visit.id));
        for (const entry of rows) {
          if (entry.kind !== 'note' || !entry.booking_id || !visits.has(entry.booking_id)
              || typeof entry.body !== "string" || !entry.body.trim()) continue;
          const prior = latest.get(entry.booking_id);
          if (!prior || Date.parse(entry.created_at) > Date.parse(prior.created_at)) {
            latest.set(entry.booking_id, entry);
          }
        }
      }
      global.PrimeTimeClientProfileCard?.updateVisitNotes?.(client?.phone, getContext().userId + ':' + organization?.id,
        new Map([...latest].map(([id, entry]) => [id, entry.body.trim()])));
    }
    function clearMaterials() {
      drafts.clear();editing=null;savingNote=false;
      expanded=false; rows=[]; offset=0; more=false; pendingNote=null; pendingFile=null; remote=null;
      updateVisitNotes();
    }
    function message(error) {
      const code = String(error?.message || '');
      if (/client_record_conflict/.test(code)) return 'Заметка уже изменилась. Скопируйте свой текст, отмените правку и обновите журнал.';
      if (/client_record_visit_scope/.test(code)) return 'У этого визита другой круг доступа. Оставьте исходный визит или выберите визит того же мастера.';
      if (/client_record_uncertain/.test(code)) return 'Изменение не подтверждено. Обновите журнал перед повтором.';
      if (/client_record_upload_expired/.test(code)) return 'Срок незавершённой загрузки истёк. Нажмите «Загрузить», чтобы начать заново.';
      if (/file_size/.test(code)) return 'Выберите непустой файл размером до 10 МБ.';
      if (/image_dimensions/.test(code)) return 'Слишком большое разрешение фотографии. Уменьшите её и повторите.';
      if (/file_format/.test(code)) return 'Поддерживаются PDF, JPG, PNG и WebP. Попробуйте другой файл.';
      if (/disabled/.test(code)) return 'Файлы и заметки выключены для организации.';
      if (accessRevoked(error)) return 'Нет доступа к этим материалам. Обновите карточку или обратитесь к владельцу.';
      return 'Не удалось завершить действие. Проверьте соединение и повторите.';
    }
    function showActionError(error) {
      errorText=message(error);
      if (accessRevoked(error)) {
        clearMaterials();
        render();
      } else host?.querySelectorAll('.cr-status').forEach(status=>{
        status.textContent=errorText;
        if(!/client_record_(conflict|uncertain)/.test(error?.message))return;
        status.insertAdjacentHTML('beforeend','<button type="button" class="cr-link" data-cr-reload>Обновить журнал</button>');
      });
    }
    async function rpc(name,payload) {
      const result = await db.rpc(name,payload);
      if (result.error) throw result.error;
      return result.data;
    }
    function visitOptions(date) {
      return '<option value="">Без привязки к визиту</option>' + (client?.bookings || []).filter(b=>UUID.test(b.id)).map(b=>
        `<option value="${escape(b.id)}">${escape(date(b.at))} · ${escape(b.title)}</option>`).join('');
    }
    function timeline(kind) {
      const entries = kind === 'history'
        ? (client?.bookings || []).map(b=>({id:b.id,at:b.at,kind:'visit',title:b.title,subtitle:b.status,body:b.payment,can_delete:false}))
        : rows.filter(e=>e.kind==='note').map(e=>({ ...e,at:e.created_at,title:'Заметка',subtitle:e.visit_label,body:e.body}));
      return entries.sort((a,b)=>String(b.at).localeCompare(String(a.at)) || String(b.id).localeCompare(String(a.id)));
    }
    function entryMarkup(e, date) {
      return `<article class="cr-event"><span class="cr-event-dot" aria-hidden="true"></span><div class="cr-event-content"><time>${escape(date(e.at))}</time><strong>${escape(e.title)}</strong>${e.subtitle?`<span class="cr-meta">${escape(e.subtitle)}</span>`:''}${e.body?`<p>${escape(e.body)}</p>`:''}${e.kind==='file'?`<button type="button" class="cr-link" data-cr-download="${escape(e.id)}">Скачать · ${escape(size(e.byte_size))}</button>`:''}</div></article>`;
    }
    function journalMarkup(notes) {
      const currentYear=new Date().getFullYear();
      const day=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long'});
      const fullDay=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric'});
      const clock=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'});
      return notes.map((note,index)=>{
        const at=new Date(note.at), valid=Number.isFinite(at.getTime());
        return `<article class="cr-journal-entry" ${index>=2&&!expanded?'hidden':''}>
          <time>${valid?(at.getFullYear()===currentYear?day:fullDay).format(at):'Дата неизвестна'} <small>${valid?clock.format(at):''}</small></time>
          <div><div class="cr-visit">${note.subtitle?'<svg class="ui-icon" aria-hidden="true"><use href="ui-icons.svg#icon-calendar"></use></svg>':'<span class="cr-event-dot" aria-hidden="true"></span>'}${escape(note.subtitle||'Без привязки к визиту')}</div>
          <p>${escape(note.body)}</p></div>
          ${note.can_delete || canEdit(note)?`<details class="cr-note-menu" data-cr-panel="menu-${escape(note.id)}">
            <summary aria-label="Действия с заметкой">•••</summary><div>
            ${canEdit(note)?`<button type="button" data-cr-edit="${escape(note.id)}">Изменить</button>`:''}
            ${note.can_delete?`<button type="button" data-cr-archive="${escape(note.id)}">Убрать заметку</button>`:''}
            <button type="button" data-cr-dismiss>Отмена</button></div></details>`:''}
        </article>`;
      }).join('');
    }
    function restoreComposer(selector, form) {
      const replacement = $(selector);
      if (!form || !replacement) return;
      const prior = form.querySelector('select');
      const current = replacement.querySelector('select');
      if(editing && selector==='[data-cr-note]')keepBooking(current,editing);
      current.value = prior.value;
      // A removed visit must not silently turn the draft into an unlinked record.
      if (prior.selectedIndex < 0 || current.selectedIndex < 0) {
        current.selectedIndex = -1;
        current.setCustomValidity('Визит больше недоступен. Выберите другой визит или «Без привязки к визиту».');
        current.addEventListener('change', () => current.setCustomValidity(''), {once:true});
      }
      prior.replaceWith(current);
      replacement.replaceWith(form);
    }
    function render() {
      if (!host || !client) return;
      updateVisitNotes();
      const open = new Set([...host.querySelectorAll('details[open]')].map(e=>e.dataset.crPanel));
      const uploadDraft = $('[data-cr-upload]');
      const noteDraft = $('[data-cr-note]');
      const files = rows.filter(e=>e.kind==='file');
      const history = timeline('history');
      const notes = timeline('notes');
      const enabled = remote?.enabled===true;
      const date = createDateFormatter();
      const options = enabled ? visitOptions(date) : '';
      const gate = !remote ? '' : enabled ? '' : `<div class="cr-gate"><p>Файлы и заметки к визитам хранятся в закрытом разделе организации.</p>${remote.can_enable?'<button type="button" class="cr-button" data-cr-enable>Включить файлы и заметки</button>':'<span class="cr-meta">Включить этот раздел может владелец или администратор.</span>'}</div>`;
      const status = `<div class="cr-status" role="status" aria-live="polite">${escape(errorText || (loading?'Загружаем материалы…':interrupted?'Права изменились. Перед повтором проверьте, сохранились ли материалы.':''))}${errorText?'<button type="button" class="cr-link" data-cr-reload>Повторить загрузку</button>':''}</div>`;
      host.innerHTML = `<section class="cr-view" data-cr-view="history">
        <div class="cr-timeline">${history.slice(0,historyLimit).map(entry => entryMarkup(entry, date)).join('') || '<p class="cr-empty">История появится после первой записи.</p>'}</div>
        ${history.length>historyLimit?'<button type="button" class="cr-link" data-cr-history-more>Показать ещё</button>':''}<p class="cr-meta cr-history-note">Оплаты показаны по текущему итогу каждого визита.</p></section>
        <section class="cr-view" data-cr-view="notes" hidden>${status}${gate}
        <div class="cr-journal-title"><h3>Журнал заметок</h3>${enabled?`<span>${notes.length}${more?'+':''}</span>`:''}</div>
        ${enabled?`<details class="cr-composer" data-cr-panel="note">
          <summary><span class="cr-new">${icon('plus')}<span>Добавить<span class="cr-long"> заметку</span></span></span><span class="cr-resume">${icon('edit')}Продолжить</span><span class="cr-fold">Свернуть</span></summary>
          <form data-cr-note>
            <label class="cr-writebox cr-writing"><span class="cr-write-head"><span>Новая заметка</span><small>0 / 2000</small></span>
              <textarea name="note" aria-label="Текст заметки" rows="2" maxlength="2000" placeholder="Что важно помнить к следующему визиту?" required></textarea></label>
            <div class="cr-note-actions">
              <label class="cr-visit-picker">${icon('calendar')}<select aria-label="Привязать к визиту по желанию" name="note_booking">${options}</select></label>
              <input type="reset" data-cr-cancel value="Отмена"><button class="cr-button" type="submit">${icon('check')}<span>Сохранить</span></button>
            </div>
          </form></details>`:''}
        <div class="cr-timeline cr-notes-timeline">${journalMarkup(notes) || (enabled?'<p class="cr-empty">Заметок по визитам пока нет.</p>':'')}</div>
        ${notes.length>2?'<button type="button" class="cr-link" data-cr-expand aria-expanded="'+expanded+'">'+(expanded?'Свернуть журнал':'Показать более ранние заметки')+'</button>':''}
        ${more?'<button type="button" class="cr-link" data-cr-more>Загрузить более ранние заметки</button>':''}</section>
        <section class="cr-view" data-cr-view="files" hidden>${status}${gate}
        ${enabled?`<details class="cr-composer" data-cr-panel="upload"><summary><span>Добавить файл</span><small>PDF или фото до 10 МБ</small></summary><form data-cr-upload><label class="cr-file-picker">Выбрать файл<input type="file" name="file" accept=".pdf,.jpg,.jpeg,.png,.webp" required></label><span class="cr-meta">Фотографии сохраняются без EXIF.</span><label>К какому визиту<select name="file_booking">${options}</select></label><button class="cr-button" type="submit">Загрузить</button></form></details>`:''}
        <div class="cr-files">${files.map(f=>`<article class="cr-file"><span class="cr-file-type" aria-hidden="true">${f.mime_type==='application/pdf'?'PDF':'Фото'}</span><div><strong>${escape(f.file_name)}</strong><span class="cr-meta">${escape(size(f.byte_size))} · ${escape(date(f.created_at))}</span>${f.visit_label?`<span class="cr-meta">${escape(f.visit_label)}</span>`:''}<div class="cr-actions"><button type="button" class="cr-link" data-cr-download="${escape(f.id)}">Скачать</button>${f.can_delete?`<button type="button" class="cr-link" data-cr-archive="${escape(f.id)}">Убрать из карточки</button>`:''}</div></div></article>`).join('') || '<p class="cr-empty">Здесь будут документы и фотографии клиента.</p>'}</div>
        ${more?'<button type="button" class="cr-link" data-cr-more>Загрузить более ранние материалы</button>':''}</section>`;
      host.querySelectorAll('details').forEach(el=>{ el.open=open.has(el.dataset.crPanel); });
      setView(currentView);
      // Keep selected files and unsaved text through refresh/pagination.
      if (enabled) {
        restoreComposer('[data-cr-upload]',uploadDraft);
        restoreComposer('[data-cr-note]',noteDraft);
      }
      setBusy(busy);
    }
    function setBusy(value) {
      busy=value;
      host?.setAttribute('aria-busy',String(value));
      host?.querySelectorAll('button,input,select,textarea').forEach(el=>{el.disabled=value;});
      refreshNote();
    }
    function refreshNote() {
      const form=$('[data-cr-note]');
      if(!form)return;
      const {note,note_booking:visit}=form.elements;
      const panel=form.closest('details');
      panel.classList.toggle('cr-has-draft',Boolean(editing || note.value || visit.value || visit.selectedIndex<0));
      form.querySelector('.cr-write-head span').textContent=editing?'Изменить заметку':'Новая заметка';
      form.querySelector('small').textContent=note.value.length+' / '+note.maxLength;
      const submit=form.querySelector('[type=submit]');
      submit.disabled=busy || !note.value.trim() || Boolean(editing?.conflict);
      submit.querySelector('span').textContent=savingNote?'Сохраняем…':'Сохранить';
    }
    function revealNote(panel) {
      if(!panel.open || !panel.isConnected || busy || currentView!=='notes')return;
      host.dispatchEvent(new CustomEvent('minuta:journal-open',{bubbles:true}));
      panel.querySelector('textarea').focus({preventScroll:true});
      panel.scrollIntoView({block:'nearest'});
    }
    async function load(append=false) {
      if (!client || !organization?.id || loading) return;
      const t=token(); loading=true; errorText='';
      try {
        const data=await rpc('get_minuta_client_records',{p_organization:t.organizationId,p_phone:t.phone,p_offset:append?offset:0});
        if(!current(t)) return;
        if (data?.enabled !== true) { clearMaterials(); remote=data; return; }
        remote=data; const batch=Array.isArray(data.entries)?data.entries:[];
        more=batch.length>PAGE;
        rows=append?[...new Map([...rows,...batch.slice(0,PAGE)].map(e=>[e.id,e])).values()]:batch.slice(0,PAGE);
        offset=(append?offset:0)+Math.min(batch.length,PAGE);
      } catch(error) {
        if(!current(t)) return;
        if(accessRevoked(error)) clearMaterials();
        if(/PGRST202|schema cache|does not exist/.test(String(error.code)+' '+String(error.message))) {
          errorText='Файлы и заметки пока не подключены. История визитов доступна.';
        } else errorText=message(error);
      } finally { if(current(t)){loading=false;render();} }
    }
    async function mutate(action) {
      if(busy || loading || !requireWrites() || !client || !organization?.id) return;
      const t=token(); setBusy(true); errorText='';
      try { await action(t); if(current(t))await load(); }
      catch(error) { if(current(t)){if(/client_record_upload_expired/.test(String(error?.message)))pendingFile=null;showActionError(error);} }
      finally { if(current(t))setBusy(false); }
    }
    function keepBooking(select,row) {
      if(row.booking_id && ![...select.options].some(o=>o.value===row.booking_id)){
        select.add(new Option(row.visit_label || 'Исходный визит',row.booking_id));
      }
    }
    function useDraft(form,draft) {
      editing=draft?.row || null;
      const select=form.elements.note_booking;
      select.innerHTML=visitOptions(createDateFormatter());
      if(editing)keepBooking(select,editing);
      select.value=draft?.booking ?? '';
      if(draft?.missing)select.selectedIndex=-1;
      select.setCustomValidity(select.selectedIndex<0?'Выберите доступный визит или «Без привязки к визиту».':'');
      form.elements.note.value=draft?.body || '';
      refreshNote();
    }
    function editNote(row) {
      const form=$('[data-cr-note]');
      if(!form || !canEdit(row) || loading)return;
      if(editing?.id!==row.id){
        const {note,note_booking:visit}=form.elements;
        if(editing || note.value || visit.value || visit.selectedIndex<0){
          drafts.set(editing?.id,{row:editing,body:note.value,booking:visit.value,missing:visit.selectedIndex<0});
        }
        useDraft(form,drafts.get(row.id) || {row:{...row},body:row.body,booking:row.booking_id});
        drafts.delete(row.id);
      }
      const panel=form.closest('details');
      panel.open=true;
      revealNote(panel);
    }
    function resumeDraft(form) {
      const key=drafts.keys().next().value;
      useDraft(form,drafts.get(key));
      drafts.delete(key);
    }
    async function saveNote(form) {
      const body=form.elements.note.value.trim(),booking=form.elements.note_booking.value||null;
      if(!body || editing?.conflict || !form.checkValidity())return;
      let saved=false;
      await mutate(async t=>{
        savingNote=true;refreshNote();
        const row=editing;
        try {
          if(row){
            const result=await rpc('update_minuta_client_record_note',{p_organization:t.organizationId,p_phone:t.phone,p_id:row.id,
              p_expected_revision:row.edit_revision,p_body:body,p_booking:booking});
            if(result?.id!==row.id || result.edit_revision!==row.edit_revision+1)throw new Error('client_record_uncertain');
          }else{
            const key=JSON.stringify(['note',booking,body]);
            if(pendingNote?.key!==key)pendingNote={key,id:global.crypto.randomUUID()};
            await rpc('create_minuta_client_record',{p_organization:t.organizationId,p_phone:t.phone,p_id:pendingNote.id,p_booking:booking,p_kind:'note',p_body:body});
          }
          if(!current(t))return;
          if(!row)pendingNote=null;
          saved=true;
          form.reset();
        }catch(error){
          if(current(t) && row && /client_record_conflict/.test(error?.message))editing={...row,conflict:true};
          throw error;
        }finally{if(current(t))savingNote=false;}
      });
      if(saved && form.isConnected && !errorText && !form.closest('details').open){
        const feedback=$('[data-cr-view=notes] .cr-status');
        feedback.textContent='✓ Сохранено';
        setTimeout(()=>{if(feedback.textContent==='✓ Сохранено')feedback.textContent='';},1600);
      }
    }
    async function upload(form) {
      const file=form.elements.file.files[0],booking=form.elements.file_booking.value||null;
      if(!file) return;
      await mutate(async t=>{
        if(pendingFile?.file!==file || pendingFile.booking!==booking){
          const prepared=await prepareFile(file);
          if(!current(t))return;
          pendingFile={file,booking,id:global.crypto.randomUUID(),prepared};
        }
        if(!current(t))return;
        const attempt=pendingFile, prepared=attempt.prepared;
        const record=await rpc('create_minuta_client_record',{p_organization:t.organizationId,p_phone:t.phone,p_id:attempt.id,p_booking:booking,
          p_kind:'file',p_body:'',p_file_name:prepared.name.slice(0,180),p_mime_type:prepared.type,p_byte_size:prepared.blob.size});
        if(!current(t))return;
        if(record.ready){pendingFile=null;form.reset();return;}
        if(!attempt.uploaded){
          const result=await db.storage.from(BUCKET).upload(record.object_path,prepared.blob,{contentType:prepared.type,cacheControl:'0',upsert:false});
          // A lost upload response is safe to retry with the same opaque path.
          if(result.error && !/already exists|duplicate/i.test(result.error.message||''))throw result.error;
          attempt.uploaded=true;
        }
        if(!current(t))return;
        await rpc('complete_minuta_client_file',{p_id:record.id});
        if(current(t)){pendingFile=null;form.reset();}
      });
    }
    async function download(id) {
      const row=rows.find(e=>e.id===id && e.kind==='file');
      if(!row || busy || loading)return;
      const t=token(); setBusy(true);
      try {
        const result=await db.storage.from(BUCKET).download(row.object_path);
        if(result.error)throw result.error;
        if(!current(t))return;
        const url=URL.createObjectURL(result.data),link=document.createElement('a');
        link.href=url;link.download=row.file_name;document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      } catch(error){if(current(t))showActionError(error);}
      finally {if(current(t))setBusy(false);}
    }
    function bind() {
      host=document.querySelector('#clientRecords');
      if(!host)return;
      host.addEventListener('input',event=>{
        if(event.target.closest('[data-cr-note]'))refreshNote();
      });
      host.addEventListener('reset',event=>{
        if(!event.target.matches('[data-cr-note]'))return;
        const form=event.target;
        queueMicrotask(()=>{if(form.isConnected)resumeDraft(form);});
        form.elements.note_booking.setCustomValidity('');
        const panel=form.closest('details');
        panel.open=false;
        if(!busy)panel.querySelector('summary').focus();
      });
      function dismiss(menu) {
        menu.open=false;
        menu.querySelector('summary').focus();
      }
      host.addEventListener('change',event=>{
        if(event.target.matches('[name=note_booking]')){event.target.setCustomValidity('');refreshNote();}
      });
      host.addEventListener('keydown',event=>{
        const panel=event.target.closest('[data-cr-panel=note][open]');
        if(panel && !event.isComposing){
          if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!busy)dismiss(panel);}
          if(event.key==='Enter' && (event.ctrlKey || event.metaKey) && !busy){
            event.preventDefault();panel.querySelector('form').requestSubmit();
          }
        }
        const menu=event.target.closest('.cr-note-menu[open]');
        if(menu && event.key==='Escape'){event.preventDefault();event.stopPropagation();dismiss(menu);}
      });
      host.addEventListener('focusout',event=>{
        const menu=event.target.closest('.cr-note-menu[open]');
        if(menu && event.relatedTarget && !menu.contains(event.relatedTarget))menu.open=false;
      });
      host.addEventListener('submit',event=>{
        if(event.target.matches('[data-cr-note]')){event.preventDefault();void saveNote(event.target);}
        if(event.target.matches('[data-cr-upload]')){event.preventDefault();void upload(event.target);}
      });
      host.addEventListener('click',event=>{
        const toggle=event.target.closest('[data-cr-panel=note]>summary');
        if(toggle){
          event.preventDefault();
          if(!busy){
            const panel=toggle.parentElement;
            panel.open=!panel.open;
            if(panel.open)revealNote(panel);
          }
          return;
        }
        const button=event.target.closest('button'); if(!button || busy)return;
        if(button.hasAttribute('data-cr-dismiss'))dismiss(button.closest('details'));
        if(button.dataset.crEdit){
          dismiss(button.closest('details'));
          editNote(rows.find(row=>row.id===button.dataset.crEdit));
        }
        if(button.hasAttribute('data-cr-expand')){
          expanded=!expanded;
          host.querySelectorAll('.cr-journal-entry').forEach((row,i)=>{row.hidden=i>=2&&!expanded;});
          button.textContent=expanded?'Свернуть журнал':'Показать более ранние заметки';
          button.setAttribute('aria-expanded',String(expanded));
        }
        if(button.hasAttribute('data-cr-more') && currentView==='notes')expanded=true;
        if(button.hasAttribute('data-cr-reload'))void load();
        if(button.hasAttribute('data-cr-more'))void load(true);
        if(button.hasAttribute('data-cr-history-more')){
          // Appending visits must not rebuild the two composers and their visit selectors.
          const history=timeline('history');
          const date=createDateFormatter();
          const page=history.slice(historyLimit,historyLimit+12);
          $('.cr-view[data-cr-view="history"] .cr-timeline').insertAdjacentHTML('beforeend',page.map(entry => entryMarkup(entry, date)).join(''));
          historyLimit+=12;
          if(history.length<=historyLimit)button.remove();
        }
        if(button.dataset.crDownload)void download(button.dataset.crDownload);
        if(button.hasAttribute('data-cr-enable'))void mutate(t=>rpc('set_minuta_client_records_enabled',{p_organization:t.organizationId,p_enabled:true}));
        if(button.dataset.crArchive){
          const row=rows.find(e=>e.id===button.dataset.crArchive);
          if(row?.can_delete && global.confirm('Убрать материал из карточки? Он останется в закрытом архиве организации.'))
            void mutate(async t=>{
              const receipt=await rpc('archive_minuta_client_record',{p_id:row.id});
              if(!current(t))return;
              drafts.delete(row.id);
              if(editing?.id===row.id)$('[data-cr-note]')?.reset();
              if(row.kind==='note' && receipt?.archived===true && receipt.id===row.id){
                rows=rows.filter(entry=>entry.id!==row.id);
                offset=Math.max(0,offset-1);
                render();
              }
            });
        }
      });
    }
    function setView(value) {
      currentView = ['history','notes','files'].includes(value) ? value : 'history';
      if (!host) return;
      host.dataset.crView = currentView;
      host.querySelectorAll('[data-cr-view]').forEach(view=>{ view.hidden = view.dataset.crView !== currentView; });
    }
    function reset(){generation++;client=null;clearMaterials();interrupted=false;loading=false;busy=false;historyLimit=8;errorText='';currentView='history';if(host){host.replaceChildren();host.hidden=true;}}
    return {bind,reset,setView,
      setOrganization(value){
        const sameOrganization=organization?.id===value?.id;
        if(sameOrganization && organization?.current_role===value?.current_role)return;
        const previous=sameOrganization && client, view=currentView;
        const uncertain=Boolean(interrupted || busy || pendingNote || pendingFile);
        reset();
        // Keep a snapshot even when the caller updates the same object in place.
        organization=value && {id:value.id,current_role:value.current_role};
        if(previous){
          interrupted=uncertain;
          client=previous;currentView=view;host.hidden=false;
          render();void load();
        }
      },
      setClient(value){
        if(!host)return;
        if(client?.phone===value.phone){client=value;render();return;}
        const requestedView=document.querySelector('#clientProfileContent')?.dataset.clientProfileSection;
        reset();client=value;currentView=['history','notes','files'].includes(requestedView)?requestedView:'history';host.hidden=false;
        render();void load();
      }
    };
  }
  global.MinutaClientRecords={createController,prepareFile};
})(window);
