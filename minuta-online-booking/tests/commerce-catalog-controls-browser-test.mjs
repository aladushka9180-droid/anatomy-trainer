import assert from 'node:assert/strict';
import { createFixture, launch } from './commerce-recovery-fixture.mjs';

const browser = await launch();
try {
  const { page, context, rejected, errors } = await createFixture(browser, { width:390, boot:false });
  page.setDefaultTimeout(5000);
  await page.addStyleTag({url:new URL('commerce-catalog.css',page.url()).href});
  await page.evaluate(async () => {
    const { attachCommerceCatalog } = await import('./commerce-catalog.js');
    const panel = document.createElement('main');
    document.documentElement.classList.remove('provider-booting');
    document.documentElement.classList.add('top-level');
    document.body.replaceChildren(panel);
    const items = Array.from({ length:24 }, (_, i) => ({
      id:'item-'+i, name:'Товар '+i, variant_label:'Вариант '+i, group_key:'group',
      active:true, purpose:'both', unit:'piece', sale_unit:'piece', stock_per_sale_unit:1,
      sale_price_minor:12000, metadata_version:1, catalog_ready:true
    }));
    const state = {
      orgId:'org', actorId:'owner', revision:1, sessionKey:'test', role:'owner', canWrite:true, canManage:true,
      capabilities:{writes_enabled:true,atomic_cart:true}, items,
      warehouses:[{id:'one', name:'Склад', active:true}],
      context:{warehouseId:'one',sellerId:'owner',paymentAccountId:'cash',paymentMethod:'cash'},
      options:{
        clients:Array.from({length:1000}, (_,i) => ({id:'client-'+i, name:'Клиент '+i})),
        sellers:[{id:'owner'}], paymentAccounts:[{id:'cash',account_type:'cash'}]
      },
      balances:items.map(x=>({warehouse_id:'one',inventory_item_id:x.id,quantity:10})), bundles:[]
    };
    attachCommerceCatalog(panel, { state });
  });
  const client = page.locator('.cc-settings select[aria-label="Клиент"]');
  await page.locator('.cc-settings summary').click();
  await client.focus();
  for (const [key,expected] of [['ArrowDown','client-0'],['ArrowDown','client-1'],['End','client-999']]) {
    await page.keyboard.press(key);
    assert.equal(await client.inputValue(), expected);
    assert(await client.evaluate(el => document.activeElement===el));
  }
  await page.locator('[data-catalog-open]').first().click();
  const variant = page.locator('.cc-dialog .cc-detail select');
  await variant.press('ArrowDown');
  assert(await variant.evaluate(el=>document.activeElement===el && el.selectedIndex===1));
  await page.locator('.cc-dialog').getByText('Добавить в корзину',{exact:true}).click();
  const cartVariant = page.locator('.cc-cart-row select');
  await cartVariant.press('Home');
  assert(await cartVariant.evaluate(el=>document.activeElement===el && el.selectedIndex===0));
  await page.getByText('Импорт',{exact:true}).click();
  const input = page.locator('.cc-dialog input[type=file]');
  await input.setInputFiles({name:'test.csv',mimeType:'text/csv',
    buffer:Buffer.from('Название;Артикул;Цена;Другая цена\nТовар;Т1;90;120')});
  await page.locator('.cc-mapping summary').click();
  const price = page.locator('.cc-mapping select[aria-label="Цена в рублях"]');
  await price.press('End');
  assert(await price.evaluate(el=>document.activeElement===el && el.closest('details').open));
  assert.match(await page.locator('.cc-import-row').innerText(),/120/);
  await page.locator('.cc-dialog').getByText('Закрыть',{exact:true}).click();
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
  const result = await page.locator('.cc-total-toggle').evaluate(async total => {
    const cart = document.querySelector('.cc-cart');
    const from = cart.getBoundingClientRect().top;
    const target = Math.min(from,document.scrollingElement.scrollHeight-innerHeight);
    total.click();
    await new Promise(resolve=>requestAnimationFrame(resolve));
    return {from, target, at:scrollY, bottom:cart.getBoundingClientRect().bottom, height:innerHeight};
  });
  assert(result.from>900 && Math.abs(result.target-result.at)<1 && result.bottom<=result.height, JSON.stringify(result));
  assert.deepEqual([...rejected,...errors],[]);
  await context.close();
  console.log('PASS keyboard selection, 1000 clients, variants, price mapping and reduced motion');
} finally {
  await browser.close();
}
