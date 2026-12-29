(function(){"use strict";const MAX_REPORT_DAYS = 31;const t=864e5;function e(t){const e=t.getFullYear();const n=String(t.getMonth()+1).padStart(2,"0")
;const o=String(t.getDate()).padStart(2,"0");return`${e}-${n}-${o}`}function n(t){if(t==null)return"";const e=String(t)
;return/^[=+\-@]/.test(e)?`'${e}`:e}function o(t){let e=4294967295;for(const n of t){e^=n;for(let t=0;t<8;t+=1)e=e>>>1^3988292384&-(e&1)}
return(e^4294967295)>>>0}function a(t){const e=new TextEncoder;const n=[];const a=[];let r=0;const s=t=>[t&255,t>>>8&255]
;const i=t=>[t&255,t>>>8&255,t>>>16&255,t>>>24&255];const c=t=>{n.push(Uint8Array.from(t));r+=t.length};for(const n of t){const t=e.encode(n.name)
;const l=typeof n.data==="string"?e.encode(n.data):n.data;const d=o(l);const u=r
;c([80,75,3,4,...s(20),...s(2048),...s(0),...s(0),...s(0),...i(d),...i(l.length),...i(l.length),...s(t.length),...s(0),...t]);c(l);a.push({name:t,
dataLength:l.length,checksum:d,fileOffset:u})}const l=r;for(const t of a){
c([80,75,1,2,...s(20),...s(20),...s(2048),...s(0),...s(0),...s(0),...i(t.checksum),...i(t.dataLength),...i(t.dataLength),...s(t.name.length),...s(0),...s(0),...s(0),...s(0),...i(0),...i(t.fileOffset),...t.name])
}const d=r-l;c([80,75,5,6,...s(0),...s(0),...s(a.length),...s(a.length),...i(d),...i(l),...s(0)]);return new Blob(n,{type:"application/zip"})}
function r(t,e){const n=URL.createObjectURL(t);const o=document.createElement("a");o.href=n;o.download=e;o.style.display="none"
;document.body.appendChild(o);o.click();o.remove();setTimeout(()=>URL.revokeObjectURL(n),3e4)}async function s(){if(window.XLSX)return window.XLSX
;await new Promise((t,e)=>{const n=document.createElement("script");n.src=new URL("vendor/xlsx-0.20.3.full.min.js",window.location.href).href
;n.onload=t;n.onerror=()=>e(new Error("Не удалось загрузить модуль Excel."));document.head.appendChild(n)})
;if(!window.XLSX)throw new Error("Модуль Excel недоступен.");return window.XLSX}window.MinutaDataGovernance={
createController({db:db,$:o,escapeHtml:i,notify:notify,canWrite:canWrite=()=>navigator.onLine}){let organization=null;let workspace=null
;let contextRevision=0;let c=0;let pending=new Set,consent=0
;const l=["bookingRetentionMonths","visitorRetentionDays","auditRetentionMonths","deletionGraceDays"]
;const d=id=>id.replace(/[A-Z]/g,t=>"_"+t.toLowerCase());const u=o("#dataGovernanceCard");if(!u)return{bind(){},setOrganization(){}}
;const f=o("#dataGovernanceStatus");const p=o("#dataExportFrom");const g=o("#dataExportTo");const m=o("#dataExportRangeHint")
;const _=o("#fullDataExportDialog");const w=o("#fullDataExportConfirm");const h=o("#exportOrganizationDataBtn");const v=o("#exportBookingsExcelBtn")
;const y=o("[data-visit-report-history]");let x=0,E=null,b=false;const L=(t,e="")=>{f.textContent=t;f.dataset.tone=e};const k=async(t,e)=>{
const{data:n,error:o}=await db.rpc(t,e);if(o)throw o;return n};const requireOwner=()=>{
if(!S()||workspace.settings.organization_id!==organization.id||!canWrite())throw new Error("Проверьте соединение и права владельца.")}
;const $=(t,e,n,o)=>{if(!t)return;t.textContent=e?n:o;t.disabled=e||t===h&&!w?.checked};function C(){const t=new Date;const n=new Date(t)
;n.setDate(n.getDate()-(MAX_REPORT_DAYS-1));p.value=e(n);g.value=e(t);D()}function D(){const e=p?.value;const n=g?.value;if(!e||!n){
m.textContent="Укажите начало и конец периода.";m.dataset.tone="warning";v.disabled=true;return null}
const o=Math.round((Date.parse(`${n}T00:00:00`)-Date.parse(`${e}T00:00:00`))/t)+1;const valid=o>0&&o<=MAX_REPORT_DAYS
;const a=o%100>=11&&o%100<=14?"дней":o%10===1?"день":o%10>=2&&o%10<=4?"дня":"дней"
;m.textContent=o<=0?"Дата окончания должна быть не раньше начала.":o>MAX_REPORT_DAYS?`Выбрано ${o} ${a}. Максимум — ${MAX_REPORT_DAYS}.`:`Выбрано ${o} ${a}.`
;m.dataset.tone=valid?"success":"warning";v.disabled=pending.has(v)||!valid||workspace?.role!=="owner";return valid?{from:e,to:n,days:o}:null}
function z(){const t=o("#dataLastExport");const e=workspace?.recent_access||[]
;const n=e.find(t=>String(t.action_type||t.action||"").toLowerCase().includes("export"))
;t.textContent=n?.created_at?`Последняя выгрузка: ${new Date(n.created_at).toLocaleString("ru-RU")}.`:"Последних выгрузок в журнале нет."}
function S(){return Boolean(organization?.id&&organization.current_role==="owner"&&workspace?.role==="owner")}function R(){if(!y)return;++x;b=false
;E=null;o("[data-visit-report-rows]").replaceChildren();o("[data-visit-report-status]").textContent="";o("[data-visit-report-more]").hidden=true
;o("[data-visit-report-refresh]").disabled=false}function q(t){const e=t.filters;const n={all:"Все клиенты",new:"Новые клиенты",
returning:"Повторные клиенты"}[e.segment];const o={none:"без телефонов",masked:"телефоны скрыты частично",full:"телефоны полностью"}[e.phone_mode]
;const a={requested:"Формируется",prepared:"Сформирован",failed:"Не сформирован",unconfirmed:"Результат не подтверждён"}[t.result]
;if(!n||!o||!a||t.report!=="visits"||!["csv","pdf","xlsx"].includes(e.format))throw Error("invalid_report")
;const r=organization.locations?.find(t=>t.id===e.location);const s=organization.members?.find(t=>t.user_id===e.performer)
;const i=t.author||(t.actor?"Сотрудник · "+t.actor.slice(-6):"Удалённый аккаунт")
;const c=!e.performer?"Все специалисты":s?.display_name||s?.name||"Специалист · "+e.performer.slice(-6)
;const l=!e.location?"Все филиалы":r?.name||"Филиал · "+e.location.slice(-6);const d=t=>new Date(t+"T12:00:00").toLocaleDateString("ru-RU")
;const u=document.createElement("div"),f=document.createElement("span");u.className="data-request-row";f.style.overflowWrap="anywhere"
;const p=document.createElement("strong");p.textContent="Визиты · "+e.format.toUpperCase()+" · "+a;f.append(p)
;for(const a of[new Date(t.created_at).toLocaleString("ru-RU")+" · "+i,d(e.start)+" — "+d(e.end),l+" · "+c,n+" · "+o]){
const t=document.createElement("small");t.textContent=a;f.append(t)}u.append(f);return u}async function U(t=false){if(!y?.open||!S()||b||t&&!E)return
;const e=contextRevision,n=++x,id=organization.id;const current=()=>e===contextRevision&&n===x&&y.open&&S()&&organization.id===id
;const a=o("[data-visit-report-rows]"),r=o("[data-visit-report-status]");const s=o("[data-visit-report-more]"),i=o("[data-visit-report-refresh]")
;const c=t?E:null;b=s.disabled=i.disabled=true;r.textContent="Загружаем историю…";try{const e=await k("list_minuta_report_files",{p_organization:id,
p_before:c});if(!current())return;if(e?.organization_id!==id||!Array.isArray(e.items)||e.items.length>21)throw Error("invalid_response");let n=c
;for(const t of e.items){if(typeof t.id!=="string"||!/^[1-9]\d*$/.test(t.id)||n&&BigInt(t.id)>=BigInt(n))throw Error("invalid_page");n=t.id}
const o=e.items.slice(0,20).map(q);if(t)a.append(...o);else a.replaceChildren(...o);E=e.items.length>20?e.items[19].id:null;s.hidden=!E
;r.textContent=a.childElementCount?"":"Запросов пока нет."}catch{if(!current())return;a.replaceChildren();E=null;s.hidden=true
;r.textContent="История недоступна. Проверьте права и обновите список."}finally{if(n===x)b=s.disabled=i.disabled=false}}const render=()=>{
const t=workspace?.settings||{};l.forEach(id=>{const e=o(`#${id}`);const n=d(id);e.value=t[n]??"";e.disabled=workspace?.role!=="owner"})
;u.dataset.owner=workspace?.role==="owner"?"true":"false";if(y){y.hidden=!S();if(y.hidden){y.open=false;R()}}D();z()
;const e=o("#dataGovernanceRequests");const n=workspace?.requests||[];const a={account_deletion:"Удаление аккаунта",
organization_deletion:"Удаление организации",export:"Выгрузка",correction:"Исправление",restriction:"Ограничение",erasure:"Удаление данных",
pending:"Ожидает",cancelled:"Отменён",completed:"Выполнен",in_progress:"В работе",rejected:"Отклонён"};const r=t=>i(a[t]||t)
;e.innerHTML=n.length?n.map(t=>`<div class="data-request-row"><span><strong>${r(t.request_type)}</strong><small>Создан ${i(new Date(t.created_at).toLocaleString("ru-RU"))}</small>${t.execute_after&&t.status==="pending"?"<small>Исполнение с "+i(new Date(t.execute_after).toLocaleString("ru-RU"))+"</small>":""}</span><span class="data-request-status">${r(t.status)}</span>${workspace.role==="owner"&&t.status==="pending"?`<button type="button" class="text-button" data-cancel-data-request="${i(t.id)}">Отменить</button>`:""}</div>`).join(""):'<p class="settings-hint">Активных запросов нет.</p>'
};const load=async(t=false)=>{const e=t&&workspace?.settings;const n=organization?.id;if(!n)return;const a=organization.current_role
;const r=contextRevision;const s=++c;const i=()=>r===contextRevision&&s===c&&organization?.id===n&&organization.current_role===a
;L("Загружаем настройки...");try{const t=await k("get_minuta_data_governance_workspace_v110",{p_organization:n});if(!i())return
;if(!t?.settings||!Array.isArray(t.requests)||!Array.isArray(t.recent_access)||t.settings.organization_id!=null&&!l.every(e=>Number.isInteger(t.settings[d(e)]))||!t.role||t.role==="owner"&&a!=="owner"||t.settings.organization_id!=null&&t.settings.organization_id!==n)throw Error()
;const r=e&&l.map(t=>o("#"+t).value);workspace=t;render();if(r&&S())l.forEach((t,n)=>{if(r[n]!==String(e[d(t)]))o("#"+t).value=r[n]})
;L(workspace?.role==="owner"?"Настройки и журнал запросов загружены.":"Просмотр доступен. Экспортом и сроками управляет владелец.","success")
}catch(t){if(i()){workspace=null;render();L("Настройки недоступны. Проверьте права и соединение, затем обновите страницу.","warning")}}}
;const run=async(t,e,action)=>{if(pending.has(t))return;const n=pending,o=t.textContent,id=organization?.id
;const current=()=>n===pending&&organization?.id===id&&S()&&canWrite();try{requireOwner()}catch(t){notify(t.message);return}n.add(t)
;t.dataset.readyText=o;$(t,true,e);try{await action(id,current)}catch(e){if(n!==pending)return
;if(t===A||t.matches("[data-data-request],[data-cancel-data-request],#runPrivacyCleanupBtn")){await load(true);if(n!==pending)return
;notify("Результат не подтверждён. Проверьте данные перед повтором.")}else notify(e.message||"Результат не подтверждён. Обновите данные.")}finally{
if(n===pending&&organization?.current_role!=="owner")setOrganization(organization);if(n===pending){n.delete(t);$(t,false,"",o);if(t===v)D()}}}
;const A=o("#saveDataGovernanceBtn");const saveRules=async(id,current)=>{const t={p_organization:id};for(const e of l){const n=o("#"+e)
;if(!n.value||!n.reportValidity()){n.focus();notify("Укажите целое число от 1 до "+n.max+".");return}t["p_"+d(e)]=Number(n.value)}
const e=await k("save_minuta_data_governance_v110",t);if(!current())return
;if(e?.organization_id!==id||l.some(n=>e[d(n)]!==t["p_"+d(n)]))throw Error("Сохранение не подтверждено. Обновите данные.");workspace.settings=e
;notify("Правила хранения сохранены.")};const payloadFor=async(id,current)=>{const t=await k("export_minuta_organization_data_v110",{p_organization:id
});if(!current())return
;if(t?.organization?.id!==id||!Array.isArray(t.bookings)||Object.values(t).some(t=>Array.isArray(t)&&t.some(t=>!t||t.organization_id!=null&&t.organization_id!==id)))throw Error("Данные выгрузки не подтверждены.")
;return t};const exportBookings=async(id,current)=>{const t=D();if(!t)throw new Error("Исправьте период выгрузки.")
;const e=await payloadFor(id,current);if(!e||!current())return;const o=new Map((e.locations||[]).map(t=>[t.id,t.name]))
;const a=new Map((e.services||[]).map(t=>[t.id,t.name]));const i=(e.bookings||[]).filter(e=>e.booking_date>=t.from&&e.booking_date<=t.to)
;const c=i.map(t=>({"Дата":n(t.booking_date),"Время":n(t.booking_time||t.slot_start||""),"Клиент":n(t.client_name||""),
"Телефон":n(t.client_phone||""),"Услуга":n(a.get(t.service_id)||t.service_name||""),"Филиал":n(o.get(t.location_id)||t.location_name||""),
"Статус":n(t.status||""),"Стоимость":Number(t.final_price_rub??t.original_price_rub??t.price??0),"Комментарий":n(t.client_note||t.provider_note||"")
}));const l=await s();if(!current())return;const d=l.utils.book_new()
;const u=["Дата","Время","Клиент","Телефон","Услуга","Филиал","Статус","Стоимость","Комментарий"];const f=l.utils.json_to_sheet(c,{header:u})
;f["!cols"]=[{wch:12},{wch:10},{wch:24},{wch:18},{wch:32},{wch:24},{wch:16},{wch:14},{wch:38}]
;const p=l.utils.aoa_to_sheet([["Отчёт Eldion Pro","Записи"],["Организация",n(organization.name||"")],["Период",`${t.from} — ${t.to}`],["Количество записей",c.length],["Сформирован",(new Date).toLocaleString("ru-RU")]])
;l.utils.book_append_sheet(d,f,"Записи");l.utils.book_append_sheet(d,p,"Сводка");const g=l.write(d,{type:"array",bookType:"xlsx",compression:true})
;r(new Blob([g],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),`eldion-pro-bookings-${t.from}-${t.to}.xlsx`)
;notify("Excel подготовлен. Проверьте загрузки браузера.");await load(true)};const exportFullBackup=async(id,current)=>{const t=consent
;const valid=()=>current()&&t===consent&&_.open&&w.checked;if(!valid())return;const n=await payloadFor(id,valid);if(!n||!valid())return
;const o=e(new Date)
;const s=`Выгрузка данных Eldion Pro\nОрганизация: ${organization.name||id}\nСоздана: ${(new Date).toLocaleString("ru-RU")}\n\nАрхив содержит персональные данные. Храните его в защищённом месте. Это выборочная выгрузка, а не резервная копия базы данных. Автоматического восстановления из ZIP в кабинете нет.\n`
;const i=a([{name:`eldion-pro-data-${o}.json`,data:JSON.stringify(n,null,2)},{name:"README.txt",data:s}]);r(i,`eldion-pro-export-${o}.zip`);_.close()
;w.checked=false;notify("Архив подготовлен. Проверьте загрузки браузера.");await load(true)};function B(){C()
;y?.addEventListener("toggle",()=>y.open?void U():R());o("[data-visit-report-refresh]")?.addEventListener("click",()=>void U())
;o("[data-visit-report-more]")?.addEventListener("click",()=>void U(true));p?.addEventListener("change",D);g?.addEventListener("change",D)
;v.addEventListener("click",()=>run(v,"Готовим Excel...",exportBookings));o("#openFullDataExportBtn").addEventListener("click",()=>{try{requireOwner()
;++consent;w.checked=false;h.disabled=true;_.showModal()}catch(t){notify(t.message)}});w.addEventListener("change",()=>{
h.disabled=!w.checked||pending.has(h)});h.addEventListener("click",()=>run(h,"Готовим ZIP...",exportFullBackup))
;A.addEventListener("click",()=>run(A,"Сохраняем…",saveRules));const t=o("#previewPrivacyCleanupBtn"),e=o("#runPrivacyCleanupBtn")
;for(const n of[t,e])n.addEventListener("click",()=>{const t=n===e
;if(t&&!confirm("Удалить устаревшие технические события и обезличить старые отменённые записи?"))return;run(n,"Проверяем…",async(id,current)=>{
const e=await k("run_minuta_privacy_cleanup_v110",{p_organization:id,p_execute:t});if(!current())return
;if(e?.executed!==t||![e.visitor_events,e.cancelled_bookings,e.access_log].every(Number.isInteger))throw Error()
;L(`${t?"Очищено":"К очистке"}: посещения ${e.visitor_events}, отменённые записи ${e.cancelled_bookings}, журнал ${e.access_log}.`,"success")})})
;u.addEventListener("click",t=>{const e=t.target.closest("[data-data-request]");const n=t.target.closest("[data-cancel-data-request]")
;if(!e&&!n)return;if(e&&!confirm(e.textContent+"? Запрос можно отменить до даты исполнения."))return;run(e||n,"Проверяем…",async(id,current)=>{
const t=e?await k("request_minuta_data_action_v110",{p_organization:id,p_request_type:e.dataset.dataRequest
}):await k("cancel_minuta_data_request_v110",{p_request:n.dataset.cancelDataRequest});if(!current())return
;const o=e?t?.id?"Запрос создан.":"Создание не подтверждено.":t===true?"Запрос отменён.":"Отмена не подтверждена. Проверьте статус запроса."
;await load(true);if(current())notify(o)})})}function setOrganization(t){++contextRevision;organization=t||null;workspace=null
;for(const t of pending){t.textContent=t.dataset.readyText;t.disabled=false}pending=new Set;if(_?.open)_.close();if(w)w.checked=false
;if(h)h.disabled=true;render();if(organization?.id)void load();else L("Выберите организацию для доступа к данным.")}return{bind:B,
setOrganization:setOrganization}}}})();
