import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const context=vm.createContext({window:{}});
vm.runInContext(readFileSync(new URL('../client-guests.js',import.meta.url),'utf8'),context);
const api=context.window.MinutaClientGuests,guest={id:'guest',organizationId:'org',name:' Имя '},params={p_client_name:'Заказчик',p_client_phone:'70000000001'};
for(const flow of ['standard','visit','day','day_exception','repeat']){
 const r=api.request(guest,'request',params,flow,{p_location:'location'});
 assert.equal(r.name,'book_minuta_guest_v207');assert.equal(r.params.p_guest_name,'Имя');assert.equal(r.params.p_flow,flow);
 assert.equal(r.params.p_params.p_client_name,'Заказчик');assert.equal(r.params.p_params.p_client_phone,'70000000001');assert.equal(r.params.p_params.p_location,'location');
 assert.equal('p_location' in params,false);assert.equal(guest.name,' Имя ');
}
for(const value of [null,{}, {...guest,id:''},{...guest,name:' '},{...guest,organizationId:''}])assert.throws(()=>api.request(value,'id',params),/invalid_guest_booking/);
const names={provider_book_appointment:'standard',create_provider_visit_v198:'visit',provider_repeat_appointment_v164:'repeat',book_minuta_provider_day_v192:'day',book_minuta_day_exception_v192:'day_exception'};
for(const[name,flow]of Object.entries(names)){
 const r=api.fromRpc(guest,name,{p_request_id:'request',...params,p_expected_price_rub:123,p_expected_duration_minutes:90});
 assert.equal(r.params.p_flow,flow);assert.equal(r.params.p_request_id,'request');assert.equal(r.params.p_params.p_expected_price_rub,123);assert.equal('p_request_id' in r.params.p_params,false);
}
assert.throws(()=>api.fromRpc(guest,'unapproved_function',{}),/unsupported_guest_booking_flow/);
console.log('Guest request routing preserves contact and existing writer inputs PASS');

const createElement=()=>({children:[],append(...children){this.children.push(...children);},replaceChildren(){this.children=[];}});
const history={...createElement(),ownerDocument:{createElement}};
const guests=['Ира','Ира','Анна'].map((name,i)=>({name,id:String(i),bookings:[{booking_date:'2026-03-04',booking_time:(10+i)+':00',status:'confirmed'}]}));
api.history(history,guests);
assert.deepEqual(history.children.map(section=>section.children[0].textContent),[
 'Ира · №1 · 04.03.2026 10:00','Ира · №2 · 04.03.2026 11:00','Анна'
]);
assert.deepEqual(guests.map(item=>item.name),['Ира','Ира','Анна']);
