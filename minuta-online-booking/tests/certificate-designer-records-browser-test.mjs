import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {startServer,showOptions} from './certificate-designer-fixture-server.mjs';

const {chromium} = await import(process.env.MINUTA_PLAYWRIGHT_MODULE ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE) : 'playwright');
const {server,url} = await startServer();
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({viewport:{width:390,height:880},serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  const errors = [], result = {};
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route('**/*', route => {
    const target = route.request().url();
    if (target.startsWith(url+'/') || target.startsWith('blob:')) return route.continue();
    errors.push(target);
    return route.abort();
  });
  const field = key => page.locator('[data-'+key+']');
  const tab = name => page.locator('[data-tab="'+name+'"]').click();
  const rows = field('history').locator('article');
  const numbers = () => rows.locator('strong').evaluateAll(nodes => nodes.map(n => n.innerText.split(' ')[1]));
  await page.goto(url+'/fixture.html?store=cards');
  const prepareCertificate = async number => {
    await field('canvas').waitFor();
    await field('service').selectOption({index:1});
    await field('date').fill('2026-10-03');
    await field('number').fill(number);
    await showOptions(page);
    await field('expiry').waitFor();
    assert.ok(await field('expiry').inputValue());
    await page.waitForFunction(() => !document.querySelector('[data-download]').disabled);
  };
  await page.waitForFunction(() => window.certificateFixture && !document.querySelector('[data-issue]').disabled);
  await prepareCertificate('267');
  await field('issue').click();await field('confirm-issue').click();
  await field('new').waitFor();
  await page.evaluate(() => {
    const f = certificateFixture, repo = f.repository, sample = f.getState().records[0];
    const samplePage = repo.history;
    window.calls = [];
    repo.history = async (org, query, filter, cursor) => {
      const data = await samplePage(org,'','all',null);
      const record = number => ({...sample,number,id:crypto.randomUUID()});
      calls.push([query,filter,cursor]);
      if (filter === 'expired' && !cursor) await new Promise(resolve => window.finishFilter = resolve);
      if (cursor && window.stopPage) await new Promise(resolve => window.finishPage = resolve);
      if (query === 'ошибка') throw new Error('unavailable');
      const list = filter === 'expired' ? ['301'] : query ? [] : cursor ? ['203'] : ['201','202'];
      return {...data, records:list.map(record), next_cursor:!cursor && filter==='all' && !query ? 'page-2' : null};
    };
    const readTemplate = repo.template;
    repo.template = async (...args) => {
      if (window.delayOne) {
        window.delayOne=false;
        await new Promise(resolve => window.resumeTemplate = resolve);
      }
      return readTemplate(...args);
    };
  });
  await tab('history');
  await field('more').waitFor();
  const pressIfAvailable = async key => {
    if (await field(key).isVisible() && await field(key).isEnabled()) await field(key).click({timeout:1500});
  };
  await field('period=expired').click();
  await page.waitForFunction(() => window.finishFilter);
  await pressIfAvailable('more');
  await page.evaluate(() => finishFilter());
  await field('history-state').waitFor({state:'hidden'});
  result.filtered = await numbers();
  await field('period=all').click();
  await field('more').waitFor();
  await page.evaluate(() => window.stopPage = true);
  await field('more').click();
  await page.waitForFunction(() => window.finishPage);
  const repeated = await field('more').isVisible() && await field('more').isEnabled();
  if (repeated) await field('more').click();
  await page.evaluate(() => finishPage());
  await rows.nth(2).waitFor();
  result.pages = await numbers();
  result.appendCalls = await page.evaluate(() => calls.filter(c => c[2]).length);
  await field('search').fill('ошибка');
  await page.waitForFunction(() => document.querySelector('[data-history-state]').textContent.includes('Не удалось'));
  result.staleAfterError = await numbers();
  await field('search').fill('');
  await field('more').waitFor();
  result.recovered = await field('history-state').isHidden();
  await page.evaluate(() => window.delayOne = true);
  await rows.nth(0).locator('button').click();
  await page.waitForFunction(() => window.resumeTemplate);
  await rows.nth(1).locator('button').click();
  await field('new').waitFor();
  result.selected = await field('number').inputValue();
  result.label = (await field('canvas').getAttribute('aria-label')).includes('Номер 202.');
  await page.evaluate(() => resumeTemplate());
  await page.waitForTimeout(350);
  result.afterLate = await field('number').inputValue();
  assert.match(await field('message').textContent(), /Просмотр выданного/);
  await tab('history');
  assert.equal(await field('message').textContent(), '');
  await field('more').waitFor();
  await page.evaluate(() => window.delayOne = true);
  await rows.nth(0).locator('button').click();
  await page.waitForFunction(() => window.delayOne===false);
  await tab('drafts');
  await page.evaluate(() => resumeTemplate());
  await page.waitForTimeout(350);
  result.stayed = await field('drafts').isVisible();
  await tab('create');await field('issue').waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-issue]').disabled);
  await prepareCertificate('777');
  await page.evaluate(() => {
    window.sends = 0;
    certificateFixture.repository.issue = async () => { sends++; throw new Error('unavailable'); };
  });
  await field('issue').click();await field('confirm-issue').click();
  await page.waitForFunction(() => document.querySelector('[data-issue]').textContent.includes('Повторить'));
  const original = await field('number').inputValue();
  await tab('history');
  await field('more').waitFor();
  const open = rows.first().locator('button');
  if (await open.isEnabled()) await open.click();
  await page.waitForFunction(() => document.querySelector('[data-message]').textContent.includes('не подтверждено'));
  await tab('create');
  result.retryAvailable = await field('issue').isVisible() && await field('issue').isEnabled() && original===await field('number').inputValue();
  result.sends = await page.evaluate(() => sends);
  console.log(JSON.stringify({result,errors}));
  assert.deepEqual(errors,[]);
  assert.deepEqual(result,{
    filtered:['301'], pages:['201','202','203'], appendCalls:1, staleAfterError:[], recovered:true,
    selected:'202', label:true, afterLate:'202', stayed:true, retryAvailable:true, sends:1
  });
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
