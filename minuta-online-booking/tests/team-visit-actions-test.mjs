// Isolated controller regression. Never call a sale RPC.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../commerce-management.js',import.meta.url),'utf8');
const refresh = source.slice(source.indexOf('function refreshCatalogMode()'),source.indexOf('\n}',source.indexOf('function refreshCatalogMode()'))+2);
const parts = source.slice(source.indexOf('let teamVisit = null;'),source.indexOf('function renderPaymentAccounts('));
const visit={id:'a',location_id:'L1',client_name:'А',performer_id:'p',booking_date:'2026-12-16',booking_time:'09:00',status:'confirmed',service_name:'Сеанс'};
function test(linked){
  const ui={};
  const field=id=>ui[id]||=( {id,value:'',hidden:false,open:false,options:[],prepend(){},append(){},addEventListener(){},remove(){},querySelector(){return {};},
    set innerHTML(markup){this.options=[...markup.matchAll(/value="([^"]*)"/g)].map(m=>({value:m[1]}));this.value='';},
    add(option){this.options.push(option);}
  });
  const $=sel=>field(sel.slice(1));
  $('#commerceClient').options=[{value:''},{value:'account'}];
  $('#commerceClient').value='stale';
  $('#commerceSeller').options=[{value:'owner'},{value:'p'}];
  const ctx={$,Option:function(label,value){this.value=value;this.label=label;},document:{createElement:()=>field('extra')},
    organization:{id:'org',current_role:'owner'},state:{organization_id:'org',inventory_enabled:true,finance_enabled:true,bookings:linked?[{...visit,client_account_id:'account'}]:[]},
    activeWrites:new Set(),loading:null,notify(){},getCurrentUser:()=>({id:'owner'}),
    clearSaleClaimResult(){},renderItemControls(){},syncSaleFocusMode(){},updateSaleValidity(){},
    dateText:String,selectOptions:items=>items.map(i=>'<option value="'+i.id+'"></option>').join('')};
  vm.createContext(ctx);vm.runInContext('let catalog;\n'+refresh+'\n'+parts,ctx);
  const store={id:'w1',active:true,location_id:'L1',organization_id:'org'};
  $('#commerceWarehouse').options=[{value:'foreign'},{value:'w1'}];
  const start=(org='org',role='owner',entry=visit)=>ctx.startTeamSale(entry,org,role,store);
  assert.equal(ctx.startTeamSale(visit,'org','owner',{...store,location_id:'L2'}),false);
  assert.equal(ctx.startTeamSale(visit,'org','owner',{...store,active:false}),false);
  assert.equal(start('other'),false);
  assert.equal(start('org','specialist'),false);
  assert.equal(start('org','owner',{...visit,status:'cancelled'}),false);
  $('#commerceSaleCreator').open=true;assert.equal(start(),false);
  assert.equal($('#commerceClient').value,'stale');$('#commerceSaleCreator').open=false;
  ctx.state.finance_enabled=false;assert.equal(start(),false);ctx.state.finance_enabled=true;
  ctx.activeWrites.add('org:sale');assert.equal(start(),false);ctx.activeWrites.clear();
  if(linked)assert.equal(start('org','owner',{...visit,booking_time:'10:00'}),false);
  assert.equal(start(),true);assert.equal(ctx.sameTeamVisit(),true);
  assert.equal($('#commerceClient').value,linked?'account':'');
  assert.equal($('#commerceWarehouse').value,'w1');assert.equal($('#commerceSeller').value,'p');assert.equal($('#commerceBooking').value,'a');
  for(const id of ['commerceSeller','commerceBooking','commerceClient','commerceItemKind','commerceWarehouse']){
    const control=field(id),before=control.value;
    control.value='other';assert.equal(ctx.sameTeamVisit(),false);control.value=before;
  }
  ctx.organization.id='new';assert.equal(ctx.sameTeamVisit(),false);
  ctx.clearTeamVisit();assert.equal(ctx.sameTeamVisit(),true);
}
test(true);test(false);
assert.match(source,/function updateSaleValidity\(\)[\s\S]*?sameTeamVisit\(\) && finiteNumbers/);
assert.match(source,/async function submitSale\(event\)[\s\S]*?if \(!updateSaleValidity\(\)\) return;/);
console.log('PASS team sale access, account, draft, scope and item guards');
