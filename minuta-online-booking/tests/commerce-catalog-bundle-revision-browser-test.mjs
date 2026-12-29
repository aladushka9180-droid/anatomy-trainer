import assert from 'node:assert/strict';
import { createFixture, launch } from './commerce-recovery-fixture.mjs';

const browser = await launch();
try {
  const { page, errors, rejected } = await createFixture(browser, { width:390 });
  await page.addStyleTag({url:new URL('commerce-catalog.css',page.url()).href});
  await page.evaluate(async () => {
    const { attachCommerceCatalog } = await import('./commerce-catalog.js');
    const { createCatalogRpcAdapter } = await import('./commerce-catalog-adapter.js');
    const { organization:orgId, owner:actorId, warehouse:warehouseId } = auditIds;
    const panel = document.querySelector('#commercePanel');
    panel.replaceChildren();
    window.setup = () => {
      window.view?.destroy();
      const items = ['A','B','C'].map(name=>({id:crypto.randomUUID(), name, active:true, purpose:'both',
        unit:'ml', sale_unit:'piece', stock_per_sale_unit:50, sale_price_minor:50000, catalog_ready:true}));
      const state = {orgId,actorId,sessionKey:crypto.randomUUID(),revision:1,role:'owner',canManage:true,
        canWrite:true, capabilities:{writes_enabled:true,atomic_cart:true}, items, warehouses:[], options:{}};
      window.saved = []; window.resolved = []; window.unknown = false;
      window.view = attachCommerceCatalog(panel, {state,
        onSaveBundle:async value=>{
          saved.push(value);
          return unknown ? {confirmed:false} : {rolledBack:true,requestId:value.requestId,organizationId:orgId};
        },
        onResolvePending:async value=>{resolved.push(value);return {confirmed:false};}
      });
      window.refresh = patch => { Object.assign(state,patch); view.update({...state,revision:++state.revision}); };
      window.changeItem = patch => {
        refresh({canWrite:false});
        if (patch) Object.assign(items[0],patch); else items.shift();
        refresh({canWrite:true});
      };
    };
    window.checkAdapter = async intent => {
      const org={id:orgId,current_role:'owner'}, state={organization_id:orgId,inventory_enabled:false,finance_enabled:true};
      const requests=[];
      const api=createCatalogRpcAdapter({getCurrentUser:()=>({id:actorId}),getSessionGeneration:()=>1,
        sessionIsCurrent:()=>true, requireWrites:()=>true, db:{rpc:async (name,args)=>{
          requests.push({name,id:args.p_request_id});return {error:{code:'FETCH_FAILED'}};
        }}},()=>({organization:org,state}));
      const scope=api.scope(), requestId=intent.requestId;
      const send=async (kind='bundle',mode='retry')=>{
        try {await api.onResolvePending({scope,kind,mode,intent:kind==='sale'?
          {p_organization:orgId,p_request_id:requestId,p_lines:[]}:intent,requestId});}
        catch(e){if(e.code!=='CATALOG_SCOPE_CHANGED')throw e;}
      };
      await send(); await send('sale'); await send('sale','status');
      state.inventory_enabled=true;state.finance_enabled=false;await send();
      state.finance_enabled=true;org.current_role='admin';await send('import');
      org.current_role='staff';await send();org.current_role='owner';
      org.id=auditIds.secondOrganization;await send();org.id=orgId;await send();
      return requests;
    };
  });
  const button = name => page.getByRole('button',{name,exact:true});
  const dialog = page.locator('.cc-dialog'), save = button('Сохранить набор');
  const select = async () => {
    await page.evaluate(()=>setup());
    await button('Создать набор').click();
    await dialog.getByLabel('Название набора').fill('combo');
    for (const id of ['A','B','C']) await dialog.getByLabel('Включить '+id,{exact:true}).check();
    await dialog.getByLabel('Количество A').fill('2');
  };
  const submit = async () => {
    await dialog.locator('form').evaluate(form=>form.requestSubmit());
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>r())));
  };
  for (const patch of [null,{active:false},{catalog_ready:false},{purpose:'consumable'},
    {sale_unit:'pack'},{unit:'g'},{stock_per_sale_unit:100}]) {
    await select();
    await page.evaluate(patch=>changeItem(patch),patch);
    await submit();
    assert.equal(await page.evaluate(()=>saved.length),0);
    assert.equal(await dialog.getByLabel('Название набора').inputValue(),'combo');
    assert.equal(await dialog.getByLabel('Количество A').inputValue(),'2');
    assert(await dialog.getByLabel('Включить B',{exact:true}).isChecked());
    assert(await dialog.locator('.cc-line-error').first().isVisible());
    const a=dialog.getByLabel('Включить A',{exact:true});
    await a.uncheck();
    if (patch?.sale_unit) await a.check();
    await save.click();
    assert.equal(await page.evaluate(()=>saved.length),1);
    assert.equal(await page.evaluate(()=>saved[0].items.length),patch?.sale_unit?3:2);
  }
  await select();
  await page.evaluate(()=>refresh({canWrite:false}));
  assert(await save.isDisabled());
  await page.evaluate(()=>changeItem({stock_per_sale_unit:'50.000'}));
  await save.click();
  await page.evaluate(()=>changeItem({sale_unit:'pack'}));
  await submit();
  assert.equal(await page.evaluate(()=>saved.length),1);
  await select();
  await page.evaluate(()=>window.unknown=true);
  await save.click();
  await dialog.waitFor({state:'hidden'});
  const retry=button('Повторить тот же запрос'), status=button('Проверить сохранение');
  const pending=await page.evaluate(()=>view.getPending());
  await page.evaluate(()=>refresh({canWrite:false}));
  assert(await retry.isDisabled());
  await status.click();
  const actual=await page.evaluate(()=>checkAdapter(view.getPending().payload));

  assert.deepEqual(actual,[{name:'get_minuta_sales_cart_candidate',id:pending.requestId},
    {name:'save_minuta_sales_bundle_candidate',id:pending.requestId}]);
  for(const patch of [{canWrite:true,role:'staff'},{role:'owner',capabilities:{writes_enabled:false,atomic_cart:true}},
    {capabilities:{writes_enabled:true,atomic_cart:false}}]){
    await page.evaluate(patch=>refresh(patch),patch);
    assert(await retry.isDisabled());
  }
  await page.evaluate(()=>refresh({capabilities:{writes_enabled:true,atomic_cart:true}}));
  assert.deepEqual(await page.evaluate(()=>resolved.map(x=>x.mode)),['status']);
  await retry.click();
  const res=await page.evaluate(()=>resolved);
  assert.equal(res.length,2);
  assert.equal(res[1].requestId,pending.requestId);
  assert.deepEqual(res[1].intent,pending.payload);
  assert.deepEqual(await page.evaluate(()=>view.getPending()),pending);
  assert.deepEqual([...errors,...rejected],[]);
  console.log('PASS saved input, revisions, known rollback, read-only status and explicit exact retry');
} finally {
  await browser.close();
}
