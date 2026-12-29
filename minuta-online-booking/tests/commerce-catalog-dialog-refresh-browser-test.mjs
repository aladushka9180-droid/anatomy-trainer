import assert from 'node:assert/strict';
import { createFixture, launch } from './commerce-recovery-fixture.mjs';

const browser = await launch();
try {
  const { page, errors, rejected } = await createFixture(browser, { width:390 });
  page.setDefaultTimeout(5000);
  await page.addStyleTag({url:new URL('commerce-catalog.css',page.url()).href});
  await page.evaluate(async () => {
    const { attachCommerceCatalog } = await import('./commerce-catalog.js');
    const { organization:orgId, owner:actorId, warehouse:warehouseId, item:id } = auditIds;
    const panel = document.querySelector('#commercePanel');
    panel.replaceChildren();
    const item = {id, name:'Масло', sku:'OIL', active:true, purpose:'both', unit:'ml', sale_unit:'piece',
      stock_per_sale_unit:50, sale_price_minor:50000, catalog_ready:true, metadata_version:1};
    const state = {orgId, actorId, warehouseId, sessionKey:'test', revision:1, role:'owner',
      canManage:true, canWrite:true, capabilities:{writes_enabled:true,atomic_cart:true},
      warehouses:[{id:warehouseId,name:'Склад'}], items:[item], options:{},
      balances:[{warehouse_id:warehouseId,inventory_item_id:id,quantity:1000}]};
    window.writes = 0;
    const unexpected = () => { window.writes++; };
    const catalog = attachCommerceCatalog(panel, {state,onSaveBundle:unexpected,onSaveCatalog:unexpected,onSubmit:unexpected});
    window.refresh = (change = {}) => {
      Object.assign(state,change);
      return catalog.update({...state, revision:++state.revision});
    };
    window.changeStock = quantity => { state.balances[0].quantity = quantity; refresh(); };
    window.changeUnit = () => { item.sale_unit = 'pack'; refresh(); };
  });
  const button = name => page.getByRole('button',{name,exact:true});
  const dialog = page.locator('.cc-dialog');
  const quantity = dialog.getByLabel('Количество',{exact:true});
  const card = page.locator('.cc-product-open').first();
  const escape = async () => {
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
  };
  const refresh = async () => {
    assert(await page.evaluate(() => window.refresh({canWrite:false})));
    assert(await page.evaluate(() => window.refresh({canWrite:true})));
  };
  await card.click();
  await escape();
  await button('Создать набор').click();
  await dialog.getByLabel('Название набора').fill('Набор №7');
  await dialog.getByLabel('Включить Масло').check();
  await dialog.getByLabel('Количество Масло').fill('3');
  await refresh();
  assert.equal(await dialog.getByLabel('Название набора').inputValue(),'Набор №7');
  assert(await dialog.getByLabel('Включить Масло').isChecked());
  assert.equal(await dialog.getByLabel('Количество Масло').inputValue(),'3');
  await escape();
  await page.waitForFunction(()=>document.activeElement?.textContent==='Создать набор');
  await card.click();
  await escape();
  await button('Библиотека примеров').click();
  await dialog.locator('summary').first().click();
  await refresh();
  assert(await dialog.locator('details').first().evaluate(n=>n.open));
  await escape();
  await page.waitForFunction(()=>document.activeElement?.textContent==='Библиотека примеров');
  await card.click();
  await quantity.fill('4');
  await quantity.selectText();
  await refresh();
  assert.deepEqual(await quantity.evaluate(n=>[n.value,n===document.activeElement,n.selectionStart,n.selectionEnd]),['4',true,0,1]);
  const add = button('Добавить в корзину');
  assert(await add.isEnabled());
  await page.evaluate(()=>window.changeStock(100));
  assert.equal(await quantity.inputValue(),'4');
  assert(await add.isDisabled());
  await quantity.fill('');
  await refresh();
  assert.equal(await quantity.inputValue(),'');
  assert(await add.isDisabled());
  await quantity.fill('2');
  await page.evaluate(()=>window.changeUnit());
  assert.equal(await quantity.inputValue(),'1');
  await page.evaluate(()=>window.refresh({items:[]}));
  assert(!await dialog.isVisible());
  assert.equal(await page.evaluate(()=>window.writes),0);
  assert.deepEqual([...errors,...rejected],[]);
  console.log('PASS dialog refresh, bundle, templates, quantity, selection, stock, units and removal. No writes.');
  await page.evaluate(async () => {
    const { attachCommerceCatalog } = await import('./commerce-catalog.js');
    const { organization:orgId, owner:actorId } = auditIds;
    const state = {orgId,actorId,sessionKey:'save',revision:1,role:'owner',canManage:true,canWrite:true,
      capabilities:{writes_enabled:true,atomic_cart:true},items:[],warehouses:[],options:{}};
    window.calls = [];
    window.saveView = attachCommerceCatalog(document.querySelector('#commercePanel'), {state,
      onSaveCatalog:({requestId,item})=>new Promise(resolve=>{
        calls.push({requestId,item});
        window.finishSave = result => resolve({organizationId:orgId,requestId,...result});
      })});
  });
  await button('Добавить товар').click();
  const name = dialog.getByLabel('Название',{exact:true});
  await name.fill('Новая позиция');
  await dialog.getByLabel('Артикул',{exact:true}).fill('ABC');
  await dialog.getByLabel('Цена, ₽',{exact:true}).fill('125');
  const save = dialog.locator('button[type=submit]');
  await save.click();
  assert(await dialog.isVisible());
  assert(await save.isDisabled());
  await page.evaluate(()=>window.finishSave({rolledBack:true,error:{code:'23505',message:'catalog_sku_conflict'}}));
  await dialog.getByText('Артикул уже занят.',{exact:true}).waitFor();
  assert.equal(await name.inputValue(),'Новая позиция');
  assert(await save.isEnabled());
  assert.equal(await page.evaluate(()=>saveView.getPending()),null);
  await dialog.getByLabel('Артикул',{exact:true}).fill('DEF');
  await save.click();
  await page.evaluate(()=>window.finishSave({confirmed:false}));
  await dialog.waitFor({state:'hidden'});
  const data = await page.evaluate(()=>({
    skus:calls.map(c=>c.item.sku), distinct:calls[0].requestId!==calls[1].requestId,
    pending:saveView.getPending()?.requestId===calls[1].requestId
  }));
  assert.deepEqual(data,{skus:['ABC','DEF'],distinct:true,pending:true});
  assert.deepEqual([...errors,...rejected],[]);
  console.log('PASS editor rollback retained, corrected SKU and unmatched outcome kept pending. Synthetic callbacks only.');
} finally {
  await browser.close();
}
