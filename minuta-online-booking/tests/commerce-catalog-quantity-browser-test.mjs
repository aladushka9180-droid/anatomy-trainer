import assert from 'node:assert/strict';
import { createFixture, launch } from './commerce-recovery-fixture.mjs';

const browser = await launch();
try {
  const { page, context, errors, rejected } = await createFixture(browser, { width:390, boot:false });
  page.setDefaultTimeout(5000);
  const mount = async () => {
    await page.addStyleTag({url:new URL('commerce-catalog.css', page.url()).href});
    await page.evaluate(async () => {
      const { attachCommerceCatalog } = await import('./commerce-catalog.js');
      const orgId='test-org', actorId='test-owner', warehouseId='test-warehouse';
      const items=Array.from({length:28},(_,index)=>({
        id:'id-'+index, name:'Товар '+index, active:true, purpose:'both', unit:'ml', sale_unit:'ml',
        stock_per_sale_unit:1, sale_price_minor:10000, metadata_version:1, catalog_ready:true
      }));
      const state={
        orgId,actorId,warehouseId,sessionKey:'test',revision:1,role:'owner',canManage:true,canWrite:true,
        capabilities:{writes_enabled:true,atomic_cart:true,bundles:true},items,
        warehouses:[{id:warehouseId,name:'Склад',active:true}],
        context:{sellerId:actorId,warehouseId,paymentMethod:'cash',paymentAccountId:'cash'},
        options:{sellers:[{id:actorId}],paymentAccounts:[{id:'cash',account_type:'cash'}]},
        balances:items.map(x=>({warehouse_id:warehouseId,inventory_item_id:x.id,quantity:6})),
        bundles:[{id:'bundle',name:'Набор',active:true,version:1,
          items:items.slice(0,2).map(x=>({inventory_item_id:x.id,quantity:1}))}]
      };
      const host=document.createElement('main');
      document.documentElement.classList.remove('provider-booting');
      document.documentElement.classList.add('top-level');
      document.body.replaceChildren(host);
      window.attempts=[];
      const view=attachCommerceCatalog(host,{state,onSubmit:async ({intent})=>{
        attempts.push(intent);
        return {rolledBack:true,requestId:intent.p_request_id,organizationId:orgId};
      }});
      window.revise = (index,patch) => {
        Object.assign(state.items[index],patch);
        view.update({...state,revision:++state.revision});
      };
    });
  };
  await mount();
  const rows=page.locator('.cc-cart-row'), qty=rows.first().locator('input');
  const submit=page.locator('.cc-cart-footer .cc-primary');
  await page.locator('.cc-add').first().click();
  await qty.fill('2,5');
  assert.equal(await qty.evaluate(e=>document.activeElement===e),true);
  assert.match(await page.locator('.cc-total strong').innerText(),/^250,00/);
  await page.reload({waitUntil:'domcontentloaded'});
  await mount();
  assert.equal(await qty.inputValue(),'2,5');
  await qty.fill('3');
  await submit.click();
  assert.deepEqual(await page.evaluate(()=>attempts.map(x=>x.p_lines[0].quantity)),[3]);
  await page.locator('.cc-bundle-choice button').click();
  const second=rows.last().locator('input');
  await second.fill('4');
  assert.equal(await rows.locator('.cc-line-error').count(),2);
  assert(await submit.isDisabled());
  assert.match(await rows.last().locator('small').first().innerText(),/× 4$/);
  await second.fill('1');
  assert.equal(await rows.locator('.cc-line-error').count(),0);
  assert(await submit.isEnabled());
  await page.evaluate(()=>revise(1,{metadata_version:2,stock_per_sale_unit:'1.000'}));
  assert(await submit.isEnabled());
  await page.evaluate(()=>revise(1,{metadata_version:3,sale_unit:'piece',stock_per_sale_unit:2}));
  assert(await submit.isDisabled());
  assert(await second.isDisabled());
  assert(await rows.last().getByRole('button',{name:'Изменить состав'}).isDisabled());
  await rows.last().getByRole('button',{name:'Убрать'}).click();
  assert(await submit.isEnabled());
  await page.evaluate(()=>revise(0,{metadata_version:2,sale_unit:'piece',stock_per_sale_unit:2}));
  assert(await submit.isDisabled());
  assert.equal(await qty.inputValue(),'3');
  await qty.fill('1');
  assert(await submit.isEnabled());
  await page.evaluate(()=>revise(0,{metadata_version:3,stock_per_sale_unit:3}));
  assert(await submit.isDisabled());
  await qty.fill('2');
  assert(await submit.isEnabled());
  await page.locator('.cc-bundle-choice button').click();
  await qty.fill('1');
  await rows.first().getByRole('button',{name:'Убрать'}).click();
  assert.equal(await rows.count(),1);
  await rows.first().getByRole('button',{name:'Убрать'}).click();
  await page.setViewportSize({width:1440,height:900});
  await page.locator('.cc-add').evaluateAll(buttons=>buttons.forEach(b=>b.click()));
  const row=rows.nth(15),list=page.locator('.cc-cart-list');
  await row.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
  const top=await list.evaluate(e=>e.scrollTop);
  assert(top>0);
  await row.locator('input').fill('2');
  await row.locator('input').press('Tab');
  assert(await rows.nth(16).evaluate(e=>e.contains(document.activeElement)));
  assert.equal(await list.evaluate(e=>e.scrollTop),top);
  await row.getByRole('button',{name:'Убрать'}).click();
  assert.equal(await list.evaluate(e=>e.scrollTop),top);
  assert.equal(await rows.count(),27);
  assert.equal(await page.evaluate(()=>attempts.length),1);
  assert.deepEqual([...errors,...rejected],[]);
  console.log('PASS quantity, reload, first click, stock across rows, bundle totals, unit changes, focus and scroll.');
  await context.close();
} finally {
  await browser.close();
}
