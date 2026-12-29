import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, showOptions } from './certificate-designer-fixture-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.MINUTA_PLAYWRIGHT_MODULE || 'playwright');
const { server, url } = await startServer();
const browser = await chromium.launch({ headless:true });
try {
  const page = await browser.newPage({ viewport:{width:390,height:880}, serviceWorkers:'block' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    if (route.request().url().startsWith(url+'/')) return route.continue();
    errors.push('Unexpected request');
    return route.abort();
  });
  page.setDefaultTimeout(5000);
  const field = key => page.locator('[data-'+key+']');
  const read = () => page.evaluate(() => {
    const {templates,drafts} = certificateFixture.getState();
    return {count:templates.length,layout:templates.at(-1).layout.procedure,drafts:drafts.length};
  });
  const fillCertificate = async () => {
    await field('canvas').waitFor();
    await page.waitForFunction(()=>window.certificateFixture && !document.querySelector('[data-service]').disabled);
    for (const key of ['service','date','expiry','number']) assert.equal(await field(key).inputValue(),'');
    assert(await field('download').isDisabled());
    await field('service').selectOption({index:1});
    await field('date').fill('2026-10-03');
    await field('number').fill('267');
    await page.waitForFunction(()=>!document.querySelector('[data-download]').disabled);
  };
  await page.goto(url+'/fixture.html?store=layout-test');
  await fillCertificate();
  await showOptions(page);
  await field('template-settings').locator('summary').click();
  const original = await read();
  for (const [key,value] of [['width','2'],['y',''],['size','15'],['x','1'],['width','99'],['size','2.25']]) {
    const previous = await field(key).inputValue();
    await field(key).fill(value);
    await field('number').fill('TEST-'+key);
    // Invalid controls disable the inline save button. Also exercise the handler guard.
    assert(await field('save-template').isDisabled());
    await field('save-template').dispatchEvent('click');
    await field('save-draft').click();
    assert(await field('error').isVisible(), key);
    assert(await field('issue').isDisabled());
    assert(await field('download').isDisabled());
    assert.deepEqual(await read(),original);
    await field(key).fill(previous);
  }
  await field('width').fill('');
  await field('field').selectOption('date');
  await page.waitForFunction(()=>!document.querySelector('[data-download]').disabled);
  assert(await field('error').isHidden());
  await page.reload();
  await fillCertificate();
  await showOptions(page);
  await field('template-settings').locator('summary').click();
  await field('x').fill('10');
  await field('x').press('Tab');
  await field('save-template').click();
  await field('message').filter({hasText:'Макет сохранён'}).waitFor();
  const saved = await read();
  assert.equal(saved.count,original.count+1);
  assert.equal(saved.layout.width,0.2);
  assert.equal(await field('width').inputValue(),'20');
  assert.equal(saved.layout.size,original.layout.size);
  assert.equal(saved.layout.y,original.layout.y);
  await field('width').fill('');
  assert(!((await field('message').textContent()).includes('Макет сохранён')));
  // The full studio permits a centered 98% field. A collapsed simple form must not reject it.
  await page.reload();
  await fillCertificate();
  const studio = page.locator('[data-certificate-studio]');
  await studio.getByText('Расположение и интервалы',{exact:true}).click();
  await studio.locator('#width').fill('98');
  await studio.locator('#width').blur();
  await field('studio-save').click();
  await field('message').filter({hasText:'Макет сохранён'}).waitFor();
  assert.equal((await read()).layout.width,0.98);
  assert(await field('form').evaluate(el=>el.checkValidity()));
  assert(await field('issue').isEnabled());
  assert.deepEqual(errors,[]);
  console.log('PASS invalid geometry, draft and export guards, recovery, normalized width and unchanged precision, studio width');
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
