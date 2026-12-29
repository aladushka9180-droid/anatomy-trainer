import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {startServer} from './certificate-designer-fixture-server.mjs';
const {chromium} = await import(process.env.MINUTA_PLAYWRIGHT_MODULE ?
  pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await chromium.launch();
const {server,url} = await startServer();
try {
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*', r=>(r.request().url().startsWith(url+'/') || r.request().url().startsWith('blob:')) ? r.continue() : r.abort());
  await page.goto(url+'/fixture.html?store=follow-'+Date.now());
  const studio = page.locator('[data-certificate-studio]');
  const preview = studio.locator('#follow');
  const canvas = page.locator('[data-canvas]');
  const settle = () => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  async function place(el,top) {
    await el.evaluate((e,y)=>scrollBy({top:e.getBoundingClientRect().top-y,behavior:'instant'}),top);
    await settle();
  }
  async function visible(label) {
    await preview.waitFor({state:'visible'});
    assert.equal(await preview.locator('strong').textContent(),label);
    const rect = await preview.boundingBox();
    assert.ok(rect.y>=-1 && rect.y+rect.height<=page.viewportSize().height+1);
    assert.ok(rect.x>=0 && rect.x+rect.width<=page.viewportSize().width);
  }
  const pixels = () => preview.locator('canvas').last().evaluate(c=>c.toDataURL());
  const text = page.locator('[data-custom-text]');
  await studio.locator('#fields').waitFor();
  await page.selectOption('[data-content-mode]','custom');
  await text.fill('Массаж');
  await place(text,90);
  await visible('Процедура');
  const old = await pixels();
  await text.fill('Массаж спины');
  await settle();
  assert.ok(await pixels() !== old);
  await text.blur();
  await page.fill('[data-number]','271');
  await page.fill('[data-date]','2026-12-28');
  await page.locator('[data-date]').blur();
  await place(canvas,40);
  assert.ok(await preview.isHidden());
  const width = (await canvas.boundingBox()).width;
  const source = await canvas.evaluate(c=>c.toDataURL());
  await place(studio,175);
  await visible('Процедура');
  const before = await pixels();
  await studio.locator('#bold').tap();
  await settle();
  assert.ok(await pixels() !== before);
  await studio.locator('#undo').tap();
  await settle();
  assert.ok(await canvas.evaluate(c=>c.toDataURL()) === source);
  await studio.locator('#fields button').last().tap();
  await settle();
  await visible('Номер');
  await studio.locator('summary').tap();
  const spacing = studio.locator('#spacing');
  await place(spacing,320);
  await visible('Номер');
  await spacing.fill('2');
  await page.setViewportSize({width:390,height:418});
  await place(spacing,205);
  await visible('Номер');
  const input = await spacing.boundingBox(), bar = await preview.boundingBox();
  assert.ok(input.y>=bar.y+bar.height || input.y+input.height<=bar.y);
  await spacing.press('Enter');
  await page.setViewportSize({width:390,height:844});
  await place(studio,175);
  assert.equal((await canvas.boundingBox()).width,width);
  await page.locator('[data-paper-view]').evaluate(el=>el.toggleAttribute('data-placing',true));
  await settle();
  assert.ok(await preview.isHidden());
  await page.locator('[data-paper-view]').evaluate(el=>el.removeAttribute('data-placing'));
  await settle();
  await visible('Номер');
  await page.setViewportSize({width:760,height:930});
  await settle();
  assert.ok(await preview.isHidden());
  assert.deepEqual(errors,[]);
  console.log('PASS certificate mobile preview, text and layout, undo, reduced height, placement and tablet');
} finally {
  await browser.close();
  server.close();
}
