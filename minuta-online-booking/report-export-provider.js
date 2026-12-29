function reportExportScope() {
  const range = reportRange();
  const organizationId = String(reportOrganizationId() || '');
  const performer = reportCanViewTeam ? String(reportPerformerFilter || 'all') : String(currentUser?.id || '');
  const previous = reportUsesScopedBookings() ? previousReportRange(range) : null;
  const query = reportUsesScopedBookings()
    ? reportDataQueryRange({ start:previous?.start || range.start, end:reportForecastEnd(range) }) : null;
  const expectedKey = query ? reportSessionKey(organizationId, query.start, query.end, performer) : '';
  const branch = window.MinutaStatisticsBranchRuntime;
  const locationId = branch?.enabled ? branch.locationId || 'all' : String(document.querySelector('#reportExportLocation')?.value || 'all');
  const segment = String(document.querySelector('#reportExportSegment')?.value || 'all');
  return { userId:String(currentUser?.id || ''), generation:sessionGeneration,
    organizationId, activeOrganizationId:String(organizationController?.getActiveOrganization?.()?.id || ''),
    source:reportDataSource, start:range.start, end:range.end, period:reportPeriod, locationId, segment,
    performer, branchToken:branch?.enabled ? branch.token : '', scopedKey:reportUsesScopedBookings() ? reportScopedBookingsState.key : '',
    scopedStatus:reportUsesScopedBookings() && reportScopedBookingsState.key === expectedKey
      ? reportScopedBookingsState.status : reportUsesScopedBookings() ? 'stale' : 'ready' };
}
function reportExportScopeCurrent(scope) {
  const current = reportExportScope();
  return Boolean(scope.userId && scope.organizationId && scope.start && scope.end && scope.start <= scope.end
    && ['all','new','returning'].includes(scope.segment) && scope.locationId
    && (!reportUsesScopedBookings() || scope.scopedStatus === 'ready')
    && Object.keys(scope).every(key => scope[key] === current[key]));
}
function reportExportFullConsent() {
  return Boolean(document.querySelector('.report-export-review .report-audit-consent input:checked'));
}
const reportExportPending = new Map();
const reportExportButtons = new WeakMap();
function reportExportBusyButton(button) {
  if (!button) return () => {};
  let state = reportExportButtons.get(button);
  if (!state) {
    const label = button.querySelector('strong');
    state = { count:0, disabled:button.disabled, label, text:label?.textContent };
    reportExportButtons.set(button, state);
  }
  state.count += 1;
  button.disabled = true;
  if (state.label) state.label.textContent = 'Готовим…';
  return () => {
    state.count -= 1;
    if (state.count) return;
    reportExportButtons.delete(button);
    button.disabled = state.disabled;
    if (state.label) state.label.textContent = state.text;
  };
}
const reportFileJobs = new WeakMap();
const reportFileActive = new Map();
const reportFileRetries = new Map();

async function reportFileReceipt(job, result) {
  const { scope, filters, request, attempt } = job;
  const args = { p_organization:scope.organizationId, p_request:request, p_start:filters.start, p_end:filters.end,
    p_performer:filters.performer, p_location:filters.location, p_segment:filters.segment,
    p_phone_mode:filters.phone_mode, p_format:filters.format, p_result:result,
    p_attempt:attempt };
  for (let n=0; n<2; n++) {
    if (reportFileActive.get(job.key) !== job || !reportExportScopeCurrent(scope)) throw Error('export_scope_changed');
    let reply;
    try { reply = await db.rpc('record_minuta_report_file', args); }
    catch (error) { if (!n) continue; throw error; }
    if (reply.error) {
      if (!n && (!reply.status || reply.status >= 500) && !reply.error.code) continue;
      throw reply.error;
    }
    const row = reply.data;
    if (!reportExportScopeCurrent(scope) || row?.organization_id !== scope.organizationId
      || row.actor_id !== scope.userId || row.request_id !== request || !/^[1-9]\d*$/.test(row.id)
      || (job.id && row.id !== job.id) || !row.filters
      || Object.keys(filters).some(key => row.filters[key] !== filters[key])
      || !['requested','prepared','failed'].includes(row.result)
      || (result !== 'requested' && row.result !== result)) throw Error('invalid_export_receipt');
    job.id = row.id;
    return row;
  }
}

function reportFileForget(job) {
  if (reportFileRetries.get(job.key)?.attempt === job.attempt) reportFileRetries.delete(job.key);
  try {
    if (sessionStorage.getItem(job.key) === job.request) sessionStorage.removeItem(job.key);
  } catch { /* The in-flight operation still owns its request and attempt. */ }
}

async function reportFileStart(scope, privacy, consent) {
  if (!await reportExportAuthorized(scope, privacy, consent)) { reportExportDenied(); return false; }
  const job = reportFileJobs.get(scope);
  if (!job) return false;
  if (scope.source === 'demo') return true;
  if (scope.source !== 'own') return false;
  try {
    job.filters = { start:scope.start, end:scope.end, performer:scope.performer === 'all' ? null : scope.performer,
      location:scope.locationId === 'all' ? null : scope.locationId, segment:scope.segment,
      phone_mode:privacy, format:job.format };
    // Persist only the retry identity, never the delivery nonce, file, names, or filter values.
    const fingerprint = JSON.stringify([scope.organizationId,scope.userId,job.filters]);
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprint));
    job.key = 'minuta-visit-report:' + Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    // Presets and manually selected dates can describe exactly the same file.
    // Claim the canonical key before reading either retry store.
    if (!reportExportScopeCurrent(scope)) return false;
    if (reportFileActive.has(job.key)) { notify('Этот отчёт уже формируется.'); return false; }
    reportFileActive.set(job.key, job);
    const now = Date.now();
    for (const [key,previous] of reportFileRetries) {
      if (previous.expires <= now || previous.generation !== scope.generation) reportFileRetries.delete(key);
    }
    const retry = reportFileRetries.get(job.key);
    job.attempt = retry?.attempt || crypto.randomUUID();
    job.request = retry?.request || crypto.randomUUID();
    try {
      const prior = sessionStorage.getItem(job.key);
      if (!retry && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(prior)) job.request = prior;
      else sessionStorage.setItem(job.key, job.request);
    } catch { /* Retries without storage are limited to this operation. */ }
    reportFileRetries.set(job.key,{request:job.request,attempt:job.attempt,
      expires:retry?.expires || now+15*60*1000,generation:scope.generation});
    const receipt = await reportFileReceipt(job,'requested');
    if (receipt.owns_request !== true) {
      reportFileForget(job);
      notify(receipt.result === 'requested' ? 'Отчёт формируется в другой вкладке.'
        : 'Предыдущий запрос завершён. Для нового файла повторите выгрузку.');
      return false;
    }
    if (receipt.result === 'requested' || (receipt.result === 'prepared' && retry)) {
      job.pending = true;
      job.alreadyPrepared = receipt.result === 'prepared';
      return true;
    }
    reportFileForget(job);
    notify('Предыдущий запрос завершён. Если нужен новый файл, повторите выгрузку.');
  } catch (error) {
    if (['55000','55006','22023','42501'].includes(error?.code)) reportFileForget(job);
    notify(error?.message === 'named_role_denied' ? 'Действие ограничено ролью' : error?.code === '55006' ? 'Такой отчёт уже формируется в другой вкладке.'
      : 'Не удалось подтвердить запрос отчёта. Проверьте доступ и повторите выгрузку.');
  }
  return false;
}

async function reportFileDeliver(scope, blob, name) {
  const job = reportFileJobs.get(scope);
  if (!job || job.used || job.finishing) return false;
  job.finishing = true;
  if (scope.source !== 'demo') {
    if (!job.pending) return false;
    try {
      const receipt = await reportFileReceipt(job,'prepared');
      if (receipt.owns_request !== true || receipt.can_deliver !== true) {
        reportFileForget(job);
        notify('Эта вкладка не может выдать отчёт.');
        return false;
      }
    } catch {
      notify('Скачивание не подтверждено. Повторите выгрузку в этой вкладке.');
      return false;
    }
  }
  if (!await reportExportAuthorized(scope,job.privacy,job.consent)) {
    notify('Скачивание не началось. Проверьте доступ и повторите выгрузку в этой вкладке.');
    return false;
  }
  if (job.used || reportFileJobs.get(scope) !== job) return false;
  if (scope.source !== 'demo' && (reportFileActive.get(job.key) !== job || !reportExportScopeCurrent(scope))) return false;
  job.used = true;
  reportFileForget(job);
  try { reportExportDownload(blob,name); }
  catch {
    notify('Скачивание не подтверждено. Проверьте загрузки браузера перед новым запросом.');
    return false;
  }
  return true;
}

async function reportFileRun(scope, format, privacy, consent, work) {
  const job = {scope,format,privacy,consent};
  reportFileJobs.set(scope,job);
  try { return await work(scope,consent); }
  finally {
    reportFileJobs.delete(scope);
    try {
      if (job.pending && !job.finishing && !job.alreadyPrepared && reportFileActive.get(job.key) === job
          && await reportExportAuthorized(scope,privacy,consent)) {
        await reportFileReceipt(job,'failed');
        reportFileForget(job);
      }
    } catch { /* Missing confirmation is displayed as unknown, never as success. */ }
    finally {
      if (reportFileActive.get(job.key) === job) reportFileActive.delete(job.key);
    }
  }
}

function reportExportOnce(format, privacy, work) {
  const scope = reportExportScope();
  // The review dialog clears its checkbox on close after confirmation.
  // Consent belongs to this request; role and scope are still rechecked before delivery.
  const consent = privacy === 'full' && reportExportFullConsent();
  const key = JSON.stringify([format, privacy, consent, scope]);
  if (reportExportPending.has(key)) return reportExportPending.get(key);
  // Publish the pending request before asynchronous authorization or data reads.
  // Keep the original scope so a deferred start cannot adopt a new session.
  const pending = Promise.resolve().then(() => reportFileRun(scope, format, privacy, consent, work)).finally(() => {
    if (reportExportPending.get(key) === pending) reportExportPending.delete(key);
  });
  reportExportPending.set(key, pending);
  return pending;
}
async function reportExportAuthorized(scope, privacy, fullConsent) {
  if (!['none', 'masked', 'full'].includes(privacy) || !reportExportScopeCurrent(scope)) return false;
  if (privacy === 'full' && (!fullConsent || scope.source !== 'own')) return false;
  try {
    const identity = await db.auth.getUser();
    if (identity.error || String(identity.data?.user?.id || '') !== scope.userId || !reportExportScopeCurrent(scope)) return false;
    const workspace = await db.rpc('get_minuta_workspace');
    const organization = Array.isArray(workspace.data?.organizations)
      ? workspace.data.organizations.find(item => String(item.id || '') === scope.organizationId) : null;
    return !workspace.error && organization?.status === 'active'
      && (['owner','admin'].includes(organization.current_role) || scope.performer === scope.userId)
      && (scope.locationId === 'all' || Array.isArray(organization.locations)
        && organization.locations.some(item => String(item.id || '') === scope.locationId))
      && (privacy !== 'full' || organization.current_role === 'owner') && reportExportScopeCurrent(scope);
  } catch { return false; }
}
function reportExportDenied() { notify('Экспорт остановлен: проверьте аккаунт, организацию и права, затем повторите.'); }
function reportExportFailed(error) {
  if (String(error?.code || '') === '42501') { reportExportDenied(); return; }
  const messages = {
    report_export_too_large: 'В отчёте слишком много записей. Сократите период и повторите выгрузку.',
    report_export_context_changed: 'Не удалось подтвердить доступ к отчёту. Проверьте подключение, аккаунт и выбранную организацию, затем повторите выгрузку.',
    report_export_scope_mismatch: 'Данные отчёта не соответствуют выбранным фильтрам. Обновите статистику и повторите выгрузку.',
    report_export_row_scope_mismatch: 'Данные отчёта не соответствуют выбранным фильтрам. Обновите статистику и повторите выгрузку.',
    report_export_page_mismatch: 'Отчёт получен не полностью. Повторите выгрузку.'
  };
  const key = String(error?.message || '');
  notify(Object.prototype.hasOwnProperty.call(messages, key)
    ? messages[key] : 'Не удалось подготовить отчёт. Повторите выгрузку позже.');
}
function reportExportSegmentItems(items, segment) {
  if (segment === 'all') return items;
  const firstVisits = new Map();
  reportCompletedItems(items).forEach(item => {
    const key = reportClientIdentity(item);
    if (!key) return;
    const when = `${item.booking_date || ''}T${String(item.booking_time || '00:00').slice(0,5)}`;
    if (!firstVisits.has(key) || when < firstVisits.get(key).when) firstVisits.set(key, { when, prior:Boolean(item.client_had_previous) });
  });
  const keys = new Set([...firstVisits].filter(([,value]) => value.prior === (segment === 'returning')).map(([key]) => key));
  return items.filter(item => keys.has(reportClientIdentity(item)));
}
async function reportExportItems(scope, privacy, fullConsent) {
  if (scope.source === 'demo') return null;
  const selectedLocation = scope.locationId === 'all' ? null : scope.locationId;
  const params = { p_organization:scope.organizationId, p_start:scope.start, p_end:scope.end,
    p_performer:scope.performer === 'all' ? null : scope.performer, p_location:selectedLocation,
    p_phone_mode:privacy, p_limit:1000, p_offset:0 };
  const rows = [];
  const sources = selectedLocation ? ['get_minuta_report_export_bookings']
    : ['get_minuta_report_export_bookings','get_minuta_report_export_imported_history'];
  for (const name of sources) {
    let offset = 0;
    do {
      if (!await reportExportAuthorized(scope, privacy, fullConsent)) throw new Error('report_export_context_changed');
      const result = await db.rpc(name, { ...params, p_offset:offset });
      if (result.error) throw result.error;
      const payload = result.data;
      if (!payload || String(payload.organization_id || '') !== scope.organizationId
        || (payload.location_id || null) !== (name === 'get_minuta_report_export_bookings' ? selectedLocation : null)
        || String(payload.performer_id || 'all') !== scope.performer
        || payload.phone_mode !== privacy || !Array.isArray(payload.bookings)
        || payload.bookings.length > 1000) throw new Error('report_export_scope_mismatch');
      for (const item of payload.bookings) {
        if (!item || String(item.organization_id || '') !== scope.organizationId
          || item.booking_date < scope.start || item.booking_date > scope.end
          || (scope.performer !== 'all' && String(item.performer_id || '') !== scope.performer)
          || (selectedLocation && (String(item.location_id || '') !== selectedLocation || item.is_imported_history))
          || (privacy !== 'full' && /\d{6,}/.test(String(item.client_phone || '').replaceAll(/[^\d]/g,''))))
          throw new Error('report_export_row_scope_mismatch');
        rows.push({ ...item, is_report_export:true });
      }
      if (rows.length > 100000) throw new Error('report_export_too_large');
      if (!payload.has_more) break;
      if (payload.next_offset !== offset + 1000 || !payload.bookings.length) throw new Error('report_export_page_mismatch');
      offset = payload.next_offset;
    } while (true);
  }
  return reportExportSegmentItems(rows, scope.segment);
}
async function reportExportPreparedData(scope, privacy, fullConsent) {
  const items = await reportExportItems(scope, privacy, fullConsent);
  if (!await reportExportAuthorized(scope, privacy, fullConsent)) throw new Error('report_export_context_changed');
  const data = reportExportData(privacy, items, scope);
  if (scope.locationId !== 'all') notify('Выбранный филиал: импортированные визиты без филиала исключены из этого отчёта.');
  return data;
}
async function exportBookingsXlsx(privacy='masked') {
  return reportExportOnce('xlsx', privacy, (scope, consent) => reportExportXlsx(privacy, scope, consent));
}
async function reportExportXlsx(privacy, scope, consent) {
  if (!await reportFileStart(scope, privacy, consent)) return;
  let data;
  try { data = await reportExportPreparedData(scope, privacy, consent); }
  catch (error) { reportExportFailed(error); return; }
  const blob = reportProfessionalWorkbook(reportExportSheets(data));
  if (await reportFileDeliver(scope, blob,reportExportFilename(data.range,'xlsx'))) notify('Готовый отчёт Excel скачан');
}
async function exportBookingsCsv(privacy='masked') {
  return reportExportOnce('csv', privacy, (scope, consent) => reportExportCsv(privacy, scope, consent));
}
async function reportExportCsv(privacy, scope, consent) {
  if (!await reportFileStart(scope, privacy, consent)) return;
  let data;
  try { data = await reportExportPreparedData(scope, privacy, consent); }
  catch (error) { reportExportFailed(error); return; }
  const quote = (value, column) => {
    let text = String(value ?? '').replace(/\0/g, '');
    // Keep free text literal in spreadsheet readers without changing formatted phones or amounts.
    if (typeof value === 'string' && [3, 5, 6, 15, 16].includes(column)) {
      text = text.replace(/^(?=[^\S\r\n]*(?:[=+\-@]|0\d+[^\S\r\n]*$))/gm, "'");
    }
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const csv = [data.headers, ...data.rows].map(row => row.map(quote).join(';')).join('\r\n');
  if (await reportFileDeliver(scope, new Blob([`\ufeff${csv}`],{type:'text/csv;charset=utf-8'}),reportExportFilename(data.range,'csv'))) notify('Таблица CSV скачана');
}
function reportPdfText(ctx,text,x,y,maxWidth){let value=String(text??'');if(ctx.measureText(value).width<=maxWidth){ctx.fillText(value,x,y);return;}while(value.length&&ctx.measureText(`${value}…`).width>maxWidth)value=value.slice(0,-1);ctx.fillText(`${value}…`,x,y);}
function reportPdfPage(title,subtitle){const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=1131;const ctx=canvas.getContext('2d');ctx.fillStyle='#f6f1ea';ctx.fillRect(0,0,1600,1131);ctx.fillStyle='#a9664c';ctx.fillRect(55,45,1490,105);ctx.fillStyle='#fff';ctx.font='700 34px Arial';ctx.fillText(title,85,92);ctx.font='20px Arial';ctx.fillText(subtitle,85,128);return {canvas,ctx};}
function reportPdfImageBytes(canvas){const base64=canvas.toDataURL('image/jpeg',.92).split(',')[1],binary=atob(base64),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i+=1)bytes[i]=binary.charCodeAt(i);return bytes;}
function reportPdfBlob(images){const encoder=new TextEncoder(),objects=[],pageIds=images.map((_,i)=>3+i*3);objects[0]=encoder.encode('<< /Type /Catalog /Pages 2 0 R >>');objects[1]=encoder.encode(`<< /Type /Pages /Kids [${pageIds.map(id=>`${id} 0 R`).join(' ')}] /Count ${images.length} >>`);images.forEach((image,index)=>{const pageId=pageIds[index],contentId=pageId+1,imageId=pageId+2,content=`q 842 0 0 595 0 0 cm /Im${index+1} Do Q`;objects[pageId-1]=encoder.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im${index+1} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);objects[contentId-1]=encoder.encode(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);const head=encoder.encode(`<< /Type /XObject /Subtype /Image /Width 1600 /Height 1131 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`),tail=encoder.encode('\nendstream');objects[imageId-1]=new Blob([head,image,tail]);});const chunks=[encoder.encode('%PDF-1.4\n%PDF\n')],offsets=[0];let offset=chunks[0].length;objects.forEach((object,index)=>{offsets[index+1]=offset;const head=encoder.encode(`${index+1} 0 obj\n`),tail=encoder.encode('\nendobj\n');chunks.push(head,object,tail);offset+=head.length+(object.size??object.length)+tail.length;});const xref=offset;let table=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;for(let i=1;i<=objects.length;i+=1)table+=`${String(offsets[i]).padStart(10,'0')} 00000 n \n`;chunks.push(encoder.encode(`${table}trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`));return new Blob(chunks,{type:'application/pdf'});}
async function exportBookingsPdf(){
  return reportExportOnce('pdf', 'none', scope => reportExportPdf(scope));
}
async function reportExportPdf(scope){
  if (!await reportFileStart(scope, 'none', false)) return;
  let data;
  try { data = await reportExportPreparedData(scope, 'none', false); }
  catch (error) { reportExportFailed(error); return; }
  const period=`${reportExportDate(data.range.start)} — ${reportExportDate(data.range.end)}`,images=[];
  let page=reportPdfPage('Отчёт Eldion Pro',`Период: ${period}`),ctx=page.ctx;const cards=[['Оплаты по визитам',money(data.revenue)],['Оказано на',money(data.completedValue)],['Визиты',data.completed.length],['Клиенты',data.clients.uniqueClients]];cards.forEach((card,index)=>{const x=55+index*378;ctx.fillStyle='#fffdfa';ctx.fillRect(x,180,352,125);ctx.fillStyle='#78695f';ctx.font='20px Arial';ctx.fillText(card[0],x+22,218);ctx.fillStyle='#332923';ctx.font='700 32px Arial';ctx.fillText(String(card[1]),x+22,270);});ctx.fillStyle='#78695f';ctx.font='16px Arial';ctx.fillText(data.unknownPaymentCount ? `Оплата не указана: ${money(data.importedValue)} · визитов: ${data.unknownPaymentCount} из ${data.completed.length}; это не подтверждённый долг.` : 'Отчёт по датам визитов. Получено — отмеченные оплаты, не банковская выписка.',55,334);ctx.fillStyle='#332923';ctx.font='700 26px Arial';ctx.fillText('Результаты мастеров',55,365);const teamHeaders=['Мастер','Визиты','Клиенты','Минуты','Выручка','Средний чек'];ctx.font='700 17px Arial';teamHeaders.forEach((value,index)=>ctx.fillText(value,65+[0,460,610,760,940,1170][index],410));ctx.font='17px Arial';data.team.slice(0,12).forEach((row,rowIndex)=>{const y=450+rowIndex*45;ctx.fillStyle=rowIndex%2?'#fffdfa':'#f2e6dd';ctx.fillRect(55,y-28,1490,40);ctx.fillStyle='#332923';row.slice(0,6).forEach((value,index)=>reportPdfText(ctx,index>=4&&typeof value==='number'?money(value):value,65+[0,460,610,760,940,1170][index],y,index===0?390:190));});images.push(reportPdfImageBytes(page.canvas));
  const perPage=22;for(let start=0;start<data.rows.length;start+=perPage){page=reportPdfPage('Реестр записей',`${period} · строки ${start+1}–${Math.min(start+perPage,data.rows.length)}`);ctx=page.ctx;const columns=[['Дата',0,120],['Время',125,90],['Клиент',220,260],['Услуга',485,420],['Мастер',910,210],['Мин.',1125,80],['Получено',1210,155],['Результат',1370,170]];ctx.fillStyle='#332923';ctx.font='700 16px Arial';columns.forEach(column=>ctx.fillText(column[0],60+column[1],190));ctx.font='15px Arial';data.rows.slice(start,start+perPage).forEach((row,rowIndex)=>{const y=230+rowIndex*38;ctx.fillStyle=rowIndex%2?'#fffdfa':'#f2e6dd';ctx.fillRect(55,y-25,1490,34);ctx.fillStyle='#332923';const values=[row[0],row[1],row[3],row[5],row[6],row[7],row[10] === null ? 'Нет данных' : money(row[10]),row[13]];values.forEach((value,index)=>reportPdfText(ctx,value,60+columns[index][1],y,columns[index][2]-10));});images.push(reportPdfImageBytes(page.canvas));}
  const blob=reportPdfBlob(images);
  if (await reportFileDeliver(scope, blob,reportExportFilename(data.range,'pdf'))) notify('Готовый отчёт PDF скачан');
}

async function exportBookingsXlsxInBackground(privacy='masked') {
  if (!window.Worker || !window.Blob || !window.URL) { await exportBookingsXlsx(privacy); return; }
  return reportExportOnce('xlsx', privacy, (scope, consent) => reportExportXlsxInBackground(privacy, scope, consent));
}
async function reportExportXlsxInBackground(privacy, scope, consent) {
  if (!await reportFileStart(scope, privacy, consent)) return;
  let data;
  try { data = await reportExportPreparedData(scope, privacy, consent); }
  catch (error) { reportExportFailed(error); return; }
  const button = $('[data-report-export="xlsx"]');
  const releaseButton = reportExportBusyButton(button);
  let worker, workerTimeout;
  try {
    let result;
    try {
      worker = new Worker('./report-worker.js?v=811');
      result = await new Promise((resolve, reject) => {
        workerTimeout = setTimeout(() => reject(new Error('report_worker_timeout')), 20000);
        worker.onmessage = event => {
          clearTimeout(workerTimeout);
          if (event.data?.error || !event.data?.blob) reject(new Error(event.data?.error || 'report_worker_failed'));
          else resolve(event.data.blob);
        };
        worker.onerror = event => { clearTimeout(workerTimeout); reject(event.error || new Error('report_worker_failed')); };
        worker.postMessage({ sheets:reportExportSheets(data) });
      });
    } catch {
      if (!await reportExportAuthorized(scope, privacy, consent)) { reportExportDenied(); return; }
      result = reportProfessionalWorkbook(reportExportSheets(data));
    }
    if (await reportFileDeliver(scope, result, reportExportFilename(data.range, 'xlsx'))) notify('Готовый отчёт Excel скачан');
  } finally {
    clearTimeout(workerTimeout);
    worker?.terminate();
    releaseButton();
  }
}
