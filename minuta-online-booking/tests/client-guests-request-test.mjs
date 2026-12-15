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
console.log('Guest request routing preserves contact and existing writer inputs PASS');
