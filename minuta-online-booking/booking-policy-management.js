(function(){"use strict";const e={none:"Без предоплаты",fixed:"Фиксированная",percent:"Процент"};const o={always_full:"Возврат всегда",full_before_cutoff:"Возврат до срока отмены",
nonrefundable:"Без автоматического возврата"};function n(n){const{db:i,escapeHtml:t,notify:l,requireWrites:a,getCurrentUser:r,getSessionGeneration:u,sessionIsCurrent:c,applyWriteAvailability:s}=n
;const d=typeof n.$==="function"?n.$:e=>document.querySelector(e);function f(e){return d(e)}const p=e=>f("#organization"+e);let _=null,y=null,g=null,v=0,m=false,k,b,P;function h(){const e=p("BookingPolicyForm")
;return JSON.stringify(Array.from(e?.elements||[],e=>e.type==="checkbox"?e.checked:e.value))}function B(){p("BookingPolicyRules").innerHTML="";p("BookingPolicyLocation").innerHTML=""
;p("BookingPolicyService").innerHTML="";p("BookingPolicyEditor").open=false;p("BookingPolicyError").hidden=true;p("BookingPolicyError").textContent="";H(null)}async function x(e,o){try{return await i.rpc(e,o)||{error:{
message:"empty_reply"}}}catch(e){return{error:e||{message:"offline"}}}}function $(e){
return/PGRST202|42883|function .*get_minuta_booking_policy_workspace.* does not exist/i.test(`${e?.code||""} ${e?.message||""} ${e?.details||""}`)}function L(e,o){
return Boolean(e&&String(e.organization_id||"")===String(o))}function S(e){const o=f("[data-legacy-booking-policy]");if(o)o.hidden=!e;const n=f('#bookingPolicyForm button[type="submit"]')
;if(n)n.textContent=e?"Сохранить действующие правила":"Сохранить автоматизацию"}function w(){v+=1;if(m?.button)m.button.textContent=m.old;B();_=null;y=null;g=null;m=false;k=b=undefined;p("BookingPolicyPanel").hidden=true
;S(true)}function C(e){p("BookingPolicyPanel")?.querySelectorAll("[data-organization-policy-write]").forEach(o=>{o.disabled=e||o.id==="organizationBookingPoliciesEnabled"&&y?.current_role!=="owner"})}async function M(e){
const o=e?.id?{...e}:null;if(!o||!["owner","admin"].includes(o.current_role)){w();return{ok:false,optional:true}}const n=r()?.id,i=u();if(k!==n||b!==i||_?.id!==o.id||_?.current_role!==o.current_role){w();k=n;b=i
}else if(m)return{ok:false,optional:true,pending:true};_=o;return E()}async function E(){if(m)return{ok:false,optional:true,pending:true};const n=r()?.id,i=u(),t=_?.id,l=++v;if(!n||!t||n!==k||i!==b){w();return{ok:false,
optional:true}}g="loading";y=null;p("BookingPolicyPanel").hidden=false;p("BookingPolicyLoading").hidden=false;p("BookingPolicyUnavailable").hidden=true;p("BookingPolicyWorkspace").hidden=true
;const{data:a,error:s}=await x("get_minuta_booking_policy_workspace",{p_organization:t});if(!c(n,i)||l!==v||_?.id!==t)return{ok:false,optional:true,stale:true};p("BookingPolicyLoading").hidden=true;if(s){
g=$(s)?"unsupported":"error";if(g==="unsupported"){p("BookingPolicyPanel").hidden=true;S(true);return{ok:false,optional:true,unsupported:true}}p("BookingPolicyUnavailable").hidden=false
;p("BookingPolicyUnavailableText").textContent="Записи клиентов продолжают работать по уже сохранённым условиям.";S(true);return{ok:false,optional:true}}if(!L(a,t)){g="error";p("BookingPolicyUnavailable").hidden=false
;p("BookingPolicyUnavailableText").textContent="Сервер вернул правила другой организации. Изменения заблокированы.";S(true);return{ok:false,optional:true}}
if(a.current_role!==_.current_role||typeof a.enabled!=="boolean"||!["locations","services","rules"].every(e=>Array.isArray(a[e])&&a[e].every(e=>e?.id))||a.enabled&&!a.rules.some(e=>!e.location_id&&!e.service_id)){
g="error";p("BookingPolicyUnavailable").hidden=false;p("BookingPolicyUnavailableText").textContent="Получены неполные правила. Обновите их перед изменением.";return{ok:false,optional:true}}
const d=new Set(a.locations.map(e=>e.id));const f=new Set(a.services.map(e=>e.id))
;const P=n=>n&&["cancel_cutoff_hours","reschedule_cutoff_hours","max_reschedules","deposit_value","payment_timeout_minutes"].every(e=>Number.isInteger(n[e]))&&Object.hasOwn(e,n.deposit_mode)&&Object.hasOwn(o,n.refund_policy)&&typeof n.auto_cancel_unpaid==="boolean"&&typeof n.payment_url_template==="string"&&(n.location_id===null||d.has(n.location_id))&&(n.service_id===null||f.has(n.service_id))
;if(!a.rules.every(P)){g="error";p("BookingPolicyUnavailable").hidden=false;p("BookingPolicyUnavailableText").textContent="Получены неполные условия. Обновите правила перед изменением.";return{ok:false,optional:true}}y=a
;g="ready";S(!Boolean(y.enabled));D();return{ok:true,optional:true}}function R(e){return y.locations.find(o=>o.id===e)?.name||"Недоступный филиал"}function U(e){
return y.services.find(o=>o.id===e)?.name||"Недоступная услуга"}function T(e){if(!e.location_id&&!e.service_id)return"Вся организация"
;return[e.location_id?R(e.location_id):"",e.service_id?U(e.service_id):""].filter(Boolean).join(" · ")}function z(e){
const n=e.deposit_mode==="fixed"?`${Number(e.deposit_value||0).toLocaleString("ru-RU")} ₽`:e.deposit_mode==="percent"?`${e.deposit_value}%`:"не требуется";const i=Boolean(e.location_id||e.service_id)
;return`<article class="organization-policy-rule"><div><strong>${t(T(e))}</strong><small>Отмена ${e.cancel_cutoff_hours} ч · перенос ${e.reschedule_cutoff_hours} ч · до ${e.max_reschedules} раз</small><small>Предоплата: ${t(n)} · ${t(o[e.refund_policy]||e.refund_policy)}</small></div><span><button class="secondary-button" type="button" data-policy-edit="${t(e.id)}">Изменить</button>${i?`<button class="danger-button" type="button" data-policy-delete="${t(e.id)}" data-organization-policy-write>Удалить</button>`:""}</span></article>`
}function D(){if(g!=="ready"||!y)return;const e=p("BookingPolicyRuleId").value;const o=p("BookingPolicyLocation").value,n=p("BookingPolicyService").value;const i=P!==undefined&&P!==h();const l=y.rules.find(o=>o.id===e)
;const a=y.rules.find(e=>(e.location_id||"")===o&&(e.service_id||"")===n);p("BookingPolicyWorkspace").hidden=false;p("BookingPolicyUnavailable").hidden=true;p("BookingPoliciesEnabled").checked=Boolean(y.enabled)
;p("BookingPoliciesEnabled").dataset.ownerAuthorized=String(y.current_role==="owner");p("BookingPoliciesEnabled").disabled=y.current_role!=="owner"
;p("BookingPolicyRules").innerHTML=y.rules.length?y.rules.map(z).join(""):'<div class="provider-empty compact-empty"><strong>Нет правил</strong><small>Создайте правило для всей организации.</small></div>'
;p("BookingPolicyLocation").innerHTML='<option value="">Все филиалы</option>'+y.locations.map(e=>`<option value="${t(e.id)}">${t(e.name)}</option>`).join("")
;p("BookingPolicyService").innerHTML='<option value="">Все услуги</option>'+y.services.map(e=>`<option value="${t(e.id)}"${e.available===false?" disabled":""}>${t(e.name)}${e.performer_name?` — ${t(e.performer_name)}`:""}${e.available===false?" (недоступна)":""}</option>`).join("")
;if(i&&(l?l===a:!e&&!a)&&(!o||y.locations.some(e=>e.id===o))&&(!n||y.services.some(e=>e.id===n))){p("BookingPolicyLocation").value=o;p("BookingPolicyService").value=n}else{
H(l||!e&&a||y.rules.find(e=>!e.location_id&&!e.service_id)||null)}C(false);s()}function H(e){p("BookingPolicyRuleId").value=e?.id||"";p("BookingPolicyLocation").value=e?.location_id||""
;p("BookingPolicyService").value=e?.service_id||"";p("CancelCutoffHours").value=String(e?.cancel_cutoff_hours??12);p("RescheduleCutoffHours").value=String(e?.reschedule_cutoff_hours??12)
;p("MaxReschedules").value=String(e?.max_reschedules??2);p("DepositMode").value=e?.deposit_mode||"none";p("DepositValue").value=String(e?.deposit_value||0)
;p("PaymentTimeoutMinutes").value=String(e?.payment_timeout_minutes??30);p("AutoCancelUnpaid").checked=Boolean(e?.auto_cancel_unpaid);p("RefundPolicy").value=e?.refund_policy||"full_before_cutoff"
;p("PaymentUrlTemplate").value=e?.payment_url_template||"";N();P=h()}function A(){const e=p("BookingPolicyLocation").value||null,o=p("BookingPolicyService").value||null
;const n=y?.rules.find(n=>(n.location_id||null)===e&&(n.service_id||null)===o);if(n)H(n);else{p("BookingPolicyRuleId").value=""}}function N(){const e=p("DepositMode").value,o=e!=="none";p("DepositSettings").hidden=!o
;p("DepositValue").disabled=!o;p("DepositValueLabel").textContent=e==="percent"?"Процент от стоимости, %":"Сумма предоплаты, ₽";p("DepositValue").max=e==="percent"?"100":"1000000";if(!o)p("DepositValue").value="0"}
function I(e){const o=`${e?.message||""} ${e?.details||""}`;if(o.includes("scope_mismatch"))return"Филиал или услуга относятся к другой организации."
;if(o.includes("invalid_booking_policy_rule"))return"Проверьте значения правила и безопасную платёжную ссылку.";if(o.includes("owner_required"))return"Включить модуль может только владелец."
;return"Результат изменения не подтверждён. Сверьте список правил перед повтором."}async function O(e,o,n,i){if(!a()||m||g!=="ready"||!L(y,_?.id))return false;if(k!==r()?.id||b!==u()){w();return false}
const t=r()?.id,s=u(),d=_.id,f=++v;const B=n?.textContent;const $=h();m={button:n,old:B};C(true);if(n){n.disabled=true;n.textContent="Сохраняем…"}const{data:S,error:M}=await x(e,o);if(f!==v)return false
;if(n)n.textContent=B;m=false;if(!c(t,s)||_?.id!==d){w();return false}const R=p("BookingPolicyError")
;const U=!M&&L(S,d)&&(e==="set_minuta_booking_policies_enabled"?S.enabled===o.p_enabled:Boolean(S.id)&&(!o.p_rule||S.id===o.p_rule));R.hidden=true;if(U&&e==="upsert_minuta_booking_policy_rule"&&$===h()){
p("BookingPolicyRuleId").value=S.id;P=h()}const T=await E();if(f+1!==v||!c(t,s))return false;if(!U){const e=I(M);R.textContent=e;R.hidden=false;l(e);return false}l(T.ok?i:"Изменение принято. Обновите список правил.")
;return true}async function j(e){e.preventDefault();if(!_||g!=="ready")return;const o=p("DepositMode").value;const n=o==="none"?0:Math.round(Number(p("DepositValue").value)||0)
;await O("upsert_minuta_booking_policy_rule",{p_organization:_.id,p_rule:p("BookingPolicyRuleId").value||null,p_location:p("BookingPolicyLocation").value||null,p_service:p("BookingPolicyService").value||null,
p_cancel_cutoff_hours:Math.round(Number(p("CancelCutoffHours").value)),p_reschedule_cutoff_hours:Math.round(Number(p("RescheduleCutoffHours").value)),p_max_reschedules:Math.round(Number(p("MaxReschedules").value)),
p_deposit_mode:o,p_deposit_value:n,p_payment_timeout_minutes:Math.round(Number(p("PaymentTimeoutMinutes").value)||30),p_auto_cancel_unpaid:p("AutoCancelUnpaid").checked,p_refund_policy:p("RefundPolicy").value,
p_payment_url_template:p("PaymentUrlTemplate").value.trim()},e.submitter,y?.enabled?"Правило сохранено":"Правило сохранено. Оно начнёт действовать после включения модуля")}async function V(e){
const o=e.target.closest?.("[data-policy-edit]");if(o){const e=y?.rules.find(e=>e.id===o.dataset.policyEdit);if(e){H(e);p("BookingPolicyEditor").open=true}return}const n=e.target.closest?.("[data-policy-delete]")
;if(n&&confirm("Удалить это правило? Будет применяться менее точное правило."))await O("delete_minuta_booking_policy_rule",{p_organization:_.id,p_rule:n.dataset.policyDelete},n,"Правило удалено")}function q(){
p("BookingPolicyForm")?.addEventListener("submit",j);p("BookingPoliciesEnabled")?.addEventListener("change",e=>O("set_minuta_booking_policies_enabled",{p_organization:_.id,p_enabled:e.target.checked
},e.target,e.target.checked?"Правила филиалов включены":"Правила филиалов выключены"));p("BookingPolicyLocation")?.addEventListener("change",A);p("BookingPolicyService")?.addEventListener("change",A)
;p("DepositMode")?.addEventListener("change",N);p("BookingPolicyRules")?.addEventListener("click",V);f("#retryOrganizationBookingPolicy")?.addEventListener("click",E)}return{bind:q,setOrganization:M,load:E,reset:w,
get payload(){return y},get availability(){return g}}}window.MinutaBookingPolicies={createController:n}})();
