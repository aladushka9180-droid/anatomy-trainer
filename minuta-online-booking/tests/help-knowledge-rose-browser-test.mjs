import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const screenshotRoot = process.env.HELP_ROSE_SCREENSHOT_DIR;
const addedVisualPlan = JSON.parse(await readFile(path.join(root, 'help/tools/additional-visual-plan.json'), 'utf8'));
const addedVisualSteps = new Map([...addedVisualPlan.screens.flatMap(screen => Object.entries(screen.articles)), ...Object.entries(addedVisualPlan.diagrams).map(([slug, diagram]) => [slug, diagram.step])]);
const providerHead = (await readFile(path.join(root, 'provider.html'), 'utf8')).split('</head>')[0].replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, '');
const providerStyles = [...providerHead.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map(match => match[0]).join('\n');
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.webp':'image/webp' };
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/minuta-online-booking/__help-host.html') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
        ${providerStyles}
        <style>body{margin:0;font:16px Arial,sans-serif}.ui-icon{width:18px;height:18px}</style>
        <body class="provider-body" data-provider-theme="sage"><main id="dashboard">
          <a class="provider-help-link" href="help/index.html">База знаний</a>
          <input id="draft" value="Локальный черновик"></main>
        <script src="provider-help-workspace.js"></script></body>`);
      return;
    }
    const relative = decodeURIComponent(url.pathname.replace(/^\/minuta-online-booking\//, ''));
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep)) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', `${mime[path.extname(file)] || 'application/octet-stream'}; charset=utf-8`);
    response.end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const base = `${origin}/minuta-online-booking/help/`;
const errors = [];
let browser;
let assertions = 0;
const verify = (condition, message) => { assert.ok(condition, message); assertions += 1; };
try {
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (existsSync(edge) ? edge : undefined);
  browser = await chromium.launch({ headless:true, ...(executablePath ? { executablePath } : {}) });
  const context = await browser.newContext({ serviceWorkers:'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  if (screenshotRoot) await mkdir(screenshotRoot, { recursive:true });
  const capturePage = async name => {
    // Full-page capture starts at the top after loading lazy article images.
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].filter(img => img.loading !== 'lazy' || img.complete).map(img => img.decode().catch(() => {})));
      window.scrollTo({ top:0, left:0, behavior:'instant' });
    });
    await page.waitForFunction(() => Math.abs(window.scrollY) < 1);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path:path.join(screenshotRoot, name), fullPage:true });
  };
  for (const width of [390, 760, 1440]) {
    await page.setViewportSize({ width, height:900 });
    await page.goto(`${base}index.html?audience=specialist`);
    await page.locator('.quick-start-card').first().waitFor();
    verify(await page.locator('.help-topic-group').count() === 4, `${width}: четыре группы без повторного быстрого старта`);
    verify(await page.locator('.section-card').count() === 13, `${width}: остальные разделы специалиста доступны`);
    verify(await page.locator('#quickStartGuides a[href*="slug=first-booking"]').count() === 1
      && await page.locator('#sectionGrid a[href*="slug=first-booking"]').count() === 0, `${width}: первая запись доступна в одном стартовом блоке`);
    verify(await page.locator('.quick-start-card').count() === 4, `${width}: быстрый старт`);
    verify(await page.evaluate(() => {
      const quick = new Set([...document.querySelectorAll('#quickStartGuides a')].map(link => new URL(link.href).searchParams.get('slug')));
      return [...document.querySelectorAll('#popularGuides a')].every(link => !quick.has(new URL(link.href).searchParams.get('slug')));
    }), `${width}: полезные действия не повторяют быстрый старт`);
    verify(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}: главная без горизонтального переполнения`);
    if (screenshotRoot) await capturePage(`home-${width}.png`);

    const input = page.getByRole('searchbox', { name:'Поиск по базе знаний' });
    const titleResults = await page.evaluate(() => {
      const input = document.querySelector('#helpSearchInput');
      return window.MINUTA_HELP_ARTICLES.map(article => {
        document.querySelector(`button[data-audience="${article.audience}"]`).click();
        input.value = article.title;
        input.dispatchEvent(new Event('input', { bubbles:true }));
        return { slug:article.slug, found:new URL(document.querySelector('#searchResults a')?.href || location.href).searchParams.get('slug') };
      });
    });
    titleResults.forEach(result => verify(result.found === result.slug, `${width}/${result.slug}: поиск по полному заголовку`));
    await page.getByRole('button', { name:'Для специалиста', exact:true }).click();
    await input.fill('как изменить услугу');
    verify(await page.locator('#searchResults a').count() > 0, `${width}: поиск по словам и формам`);
    verify(await page.locator('#searchResults a').first().innerText().then(text => /услуг/i.test(text)), `${width}: релевантная услуга вверху`);
    await input.press('ArrowDown');
    verify(await page.evaluate(() => document.activeElement.closest('#searchResults') !== null), `${width}: переход с клавиатуры к ответам`);
    await page.locator('#searchResults a').first().press('Escape');
    verify(await input.evaluate(element => document.activeElement === element), `${width}: Escape возвращает фокус поиску`);
    verify(!await page.locator('#searchResults').isVisible(), `${width}: Escape закрывает ответы, сохраняя запрос`);
    verify(await input.inputValue() === 'как изменить услугу', `${width}: запрос сохраняется после закрытия ответов`);
    await input.click();
    verify(await page.locator('#searchResults').isVisible(), `${width}: повторный клик открывает ответы без изменения запроса`);
    await page.locator('h1').click();
    verify(!await page.locator('#searchResults').isVisible(), `${width}: клик снаружи закрывает ответы`);
    await input.focus();
    verify(await page.locator('#searchResults').isVisible(), `${width}: возврат фокуса открывает существующий запрос`);
    await page.locator('h1').click();
    await page.keyboard.press('Control+k');
    verify(await page.locator('#searchResults').isVisible(), `${width}: Ctrl+K открывает существующий запрос`);
    await input.press('ArrowDown');
    await page.locator('#searchResults a').first().press('Escape');
    await page.keyboard.press('Control+k');
    verify(await page.locator('#searchResults').isVisible(), `${width}: Ctrl+K открывает ответы и при уже установленном фокусе`);
    verify(await input.getAttribute('aria-expanded') === 'true', `${width}: открытые ответы обозначены для экранного диктора`);
    await input.press('Escape');
    verify(await input.inputValue() === '' && !await page.locator('#searchResults').isVisible(), `${width}: Escape в поле очищает запрос и закрывает ответы`);
    verify(await input.getAttribute('aria-expanded') === 'false', `${width}: закрытые ответы обозначены для экранного диктора`);
    await input.fill('лояльность награда');
    verify(await page.locator('#searchResults a').count() > 0, `${width}: поиск новой программы лояльности`);
    for (const [query, expected] of [
      ['как посчитать прибыль', ['statistics-overview', 'statistics-sections']],
      ['как сделать возврат', ['refund-sale-accounting', 'yookassa-refund']],
      ['как отправить напоминание', ['notification-queue', 'telegram']],
      ['как поменять цвет', ['cabinet-layout-theme', 'client-page-appearance']]
    ]) {
      await input.fill(query);
      const firstSlug = await page.locator('#searchResults a').first().getAttribute('href');
      verify(expected.includes(new URL(firstSlug, base).searchParams.get('slug')), `${width}: понятный запрос «${query}» находит нужную инструкцию`);
    }
    await page.getByRole('button', { name:'Для клиента', exact:true }).click();
    verify(await page.locator('.section-card').count() === 2, `${width}: отдельные клиентские разделы`);
    verify(await page.locator('.section-card').allTextContents().then(texts => texts.every(text => !/зарплат|склад/i.test(text))), `${width}: Pro не смешан с клиентской помощью`);
    verify(await page.evaluate(() => {
      const quick = new Set([...document.querySelectorAll('#quickStartGuides a')].map(link => new URL(link.href).searchParams.get('slug')));
      return [...document.querySelectorAll('#popularGuides a')].every(link => !quick.has(new URL(link.href).searchParams.get('slug')));
    }), `${width}: клиентские полезные действия не повторяют быстрый старт`);
    if (screenshotRoot) await capturePage(`client-home-${width}.png`);
    for (const [query, expected] of [
      ['как получить напоминание', 'connect-telegram'],
      ['что делать если нет времени', 'join-booking-waitlist']]
    ) {
      await input.fill(query);
      const firstSlug = await page.locator('#searchResults a').first().getAttribute('href');
      verify(new URL(firstSlug, base).searchParams.get('slug') === expected, `${width}: клиентский запрос «${query}» находит нужную инструкцию`);
    }
    for (const query of ['расписание', 'график', 'свободные окна']) {
      await input.fill(query);
      const resultSlugs = await page.locator('#searchResults a').evaluateAll(links => links.map(link => new URL(link.href).searchParams.get('slug')));
      verify(resultSlugs[0] === 'book-online', `${width}: клиент находит выбор времени по запросу «${query}»`);
      verify(await page.evaluate(slugs => slugs.every(slug => window.MINUTA_HELP_ARTICLES.find(article => article.slug === slug)?.audience === 'client'), resultSlugs), `${width}: поиск «${query}» показывает только клиентские инструкции`);
    }
    if (screenshotRoot) {
      await input.fill('расписание');
      await capturePage(`client-search-schedule-${width}.png`);
    }
    await input.fill('неопределённый результат');
    verify(await page.locator('#searchResults a').count() > 0, `${width}: помощь при неопределённой записи`);
    await input.fill('zzzzzzzzzzz');
    verify(await page.locator('.search-empty').isVisible(), `${width}: понятный пустой поиск`);

    await page.goto(`${base}article.html?slug=employee-rights`);
    await page.locator('#articleSteps .article-step').first().waitFor();
    verify(await page.locator('#articlePrerequisites').isVisible(), `${width}: условия перед началом`);
    verify(await page.locator('#articleOutcome').isVisible(), `${width}: проверка результата`);
    verify(await page.locator('#articleTroubleshooting').isVisible(), `${width}: решение проблем`);
    verify(await page.locator('#articleSteps .article-step').count() === await page.locator('#articleToc nav a').count(), `${width}: все шаги в содержании`);
    verify(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}: статья без горизонтального переполнения`);
    if (screenshotRoot) await capturePage(`article-${width}.png`);
    await page.locator('#articleToc summary').click();
    await page.locator('#articleToc nav a').first().click();
    verify(await page.url().includes('#step-1'), `${width}: переход к выбранному шагу`);
    const deviceImage = page.locator('.article-visual picture img').first();
    await deviceImage.scrollIntoViewIfNeeded();
    const original = await deviceImage.evaluate(img => img.currentSrc);
    for (const [label, expected] of [['Телефон', '-390.'], ['ПК', '-1440.'], ['Авто', original]]) {
      await page.locator('.guide-devices').getByRole('button', { name:label, exact:true }).click();
      await deviceImage.scrollIntoViewIfNeeded();
      await deviceImage.evaluate(img => img.decode());
      verify((await deviceImage.evaluate(img => img.currentSrc)).includes(expected), width + ': снимок ' + label);
    }
    const zoom = page.locator('.article-visual button').first();
    verify(await zoom.count() > 0, `${width}: иллюстрация инструкции присутствует`);
    await zoom.locator('img').evaluate(image => image.decode());
    verify(await zoom.locator('img').evaluate(image => image.getBoundingClientRect().width <= image.naturalWidth + 1), `${width}: снимок в статье не растягивается сверх исходного размера`);
    await zoom.click();
    verify(await page.locator('#articleVisualDialog').evaluate(element => element.open), `${width}: увеличение изображения`);
    await page.waitForFunction(() => { const image = document.querySelector('#articleVisualFull'); return image.complete && image.naturalWidth > 0; });
    verify(await page.locator('#articleVisualFull').evaluate(image => image.getBoundingClientRect().width <= image.naturalWidth + 1), `${width}: увеличение не растягивает снимок сверх исходного размера`);
    if (screenshotRoot) await capturePage(`zoom-${width}.png`);
    await page.keyboard.press('Escape');
    verify(!await page.locator('#articleVisualDialog').evaluate(element => element.open), `${width}: закрытие увеличения клавишей Escape`);
    await page.locator('#articleTroubleshooting details summary').first().click();
    verify(await page.locator('#articleTroubleshooting details').first().evaluate(element => element.open), `${width}: раскрытие помощи`);
    await page.locator('#articleBackLink').click();
    verify(new URL(page.url()).searchParams.get('audience') === 'specialist', `${width}: возврат сохраняет аудиторию`);
  }

  const provider = '00000000-0000-4000-8000-000000000001';
  await page.goto(`${base}index.html?audience=client&org=rose-demo&provider=${provider}&access_token=synthetic-private-marker`);
  await page.locator('.quick-start-card').first().waitFor();
  const first = page.locator('.quick-start-card').first();
  const link = new URL(await first.getAttribute('href'), page.url());
  verify(link.searchParams.get('org') === 'rose-demo' && link.searchParams.get('provider') === provider, 'Публичный контекст записи сохранён');
  verify(!link.searchParams.has('access_token'), 'Секретный параметр не переносится в помощь');
  await first.click();
  await page.locator('#articlePrerequisites').waitFor({ state:'visible' });
  const returnUrl = new URL(await page.locator('#productLink').getAttribute('href'), page.url());
  verify(returnUrl.searchParams.get('org') === 'rose-demo' && returnUrl.searchParams.get('provider') === provider, `Возврат к записи сохраняет организацию и специалиста: ${returnUrl.pathname}${returnUrl.search}`);
  verify(!returnUrl.searchParams.has('access_token'), 'Секретный параметр не переносится в запись');
  await page.goto(`${base}index.html?audience=client&org=invalid%20organization`);
  await page.locator('.quick-start-card').first().waitFor();
  const freshLink = new URL(await page.locator('.quick-start-card').first().getAttribute('href'), page.url());
  verify(!freshLink.searchParams.has('org') && !freshLink.searchParams.has('provider'), 'Повреждённый новый контекст не подставляет прежнюю организацию');

  await page.goto(`${base}index.html?audience=specialist`);
  const articles = await page.evaluate(() => window.MINUTA_HELP_ARTICLES.map(article => ({ slug:article.slug, title:article.title, steps:article.steps.length, audience:article.audience, updatedAt:article.updatedAt })));
  const categories = await page.evaluate(() => window.MINUTA_HELP_CATEGORIES.map(category => ({ slug:category.slug, title:category.title })));
  const rosePage = () => page.evaluate(() => ({ background:getComputedStyle(document.body).backgroundColor, overflow:document.documentElement.scrollWidth > innerWidth }));
  for (const width of [390, 760, 1440]) {
    await page.setViewportSize({ width, height:900 });
    for (const category of categories) {
      await page.goto(`${base}category.html?category=${encodeURIComponent(category.slug)}`);
      await page.locator('#categoryList a').first().waitFor();
      const appearance = await rosePage();
      verify(appearance.background === 'rgb(255, 247, 250)', `${width}/${category.slug}: нежно-розовое оформление раздела`);
      verify(!appearance.overflow, `${width}/${category.slug}: раздел без переполнения`);
      const shown = await page.locator('#categoryList a').evaluateAll(links => links.map(link => new URL(link.href).searchParams.get('slug')));
      const expected = await page.evaluate(slug => window.MINUTA_HELP_ARTICLES.filter(article => article.categorySlug === slug).map(article => article.slug), category.slug);
      verify(shown.length === expected.length && new Set(shown).size === expected.length && expected.every(slug => shown.includes(slug)), `${width}/${category.slug}: все статьи доступны ровно один раз`);
      if (screenshotRoot && category.slug === 'services') await capturePage(`category-services-${width}.png`);
    }
    for (const article of articles) {
      await page.goto(`${base}article.html?slug=${encodeURIComponent(article.slug)}`);
      await page.locator('#articleSteps .article-step').first().waitFor();
      verify(await page.locator('#articleTitle').innerText() === article.title, `${width}/${article.slug}: статья открывается`);
      verify(await page.locator('#articleSteps .article-step').count() === article.steps, `${width}/${article.slug}: шаги не обрезаны`);
      verify(await page.locator('#articlePrerequisites').isVisible() && await page.locator('#articleOutcome').isVisible() && await page.locator('#articleTroubleshooting').isVisible(), `${width}/${article.slug}: полная структура`);
      verify(await page.locator('#articleMeta').innerText().then(text => text.includes('Обновлено') && !text.includes('Проверено')), `${width}/${article.slug}: честная дата редакции`);
      for (const image of await page.locator('.article-visual img[loading="lazy"]').all()) {
        await image.evaluate(element => {
          const choice = element.closest('.article-action-choice');
          if (choice) choice.open = true;
        });
        await image.scrollIntoViewIfNeeded();
        await image.evaluate(element => element.decode());
      }
      await page.waitForFunction(() => [...document.querySelectorAll('.article-visual img')].every(image => image.complete && image.naturalWidth > 0), undefined, { timeout:5000 });
      verify(await page.locator('.article-visual img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)), `${width}/${article.slug}: изображения загружены`);
      verify(await page.locator('.article-visual img').count() > 0, `${width}/${article.slug}: наглядная инструкция`);
      if (addedVisualSteps.has(article.slug)) {
        const figure = page.locator(`#step-${addedVisualSteps.get(article.slug)} .article-visual`).first();
        verify(await figure.count() === 1, `${width}/${article.slug}: изображение у нужного действия`);
        const button = figure.locator(':scope > button');
        await button.focus(); await button.press('Enter');
        await page.locator('#articleVisualFull').evaluate(image => image.decode());
        verify(await page.locator('#articleVisualDialog').evaluate(dialog => dialog.open), `${width}/${article.slug}: увеличение доступно с клавиатуры`);
        const original = await page.evaluate(() => { const image = document.querySelector('#articleVisualFull'); return image.currentSrc; });
        verify(await figure.locator('img').evaluate((image, src) => image.currentSrc === src, original), `${width}/${article.slug}: увеличивается выбранный оригинал`);
        await page.keyboard.press('Escape');
        verify(!await page.locator('#articleVisualDialog').evaluate(dialog => dialog.open), `${width}/${article.slug}: возврат к инструкции`);
        if (screenshotRoot) await figure.screenshot({path:path.join(screenshotRoot, `added-${article.slug}-${width}.png`)});
      }
      const appearance = await rosePage();
      verify(appearance.background === 'rgb(255, 247, 250)', `${width}/${article.slug}: нежно-розовое оформление статьи`);
      verify(!appearance.overflow, `${width}/${article.slug}: статья без переполнения`);
      const visualFooters = await page.locator('.article-visual > button').evaluateAll(buttons => buttons.every(button => {
        const image = button.querySelector('.article-image-detail') || button.querySelector('img');
        const caption = button.querySelector(':scope > span');
        return !image || (caption && caption.getBoundingClientRect().top >= image.getBoundingClientRect().bottom - 1);
      }));
      verify(visualFooters, `${width}/${article.slug}: увеличение не перекрывает изображение`);
      const spacing = await page.evaluate(() => {
        const steps = [...document.querySelectorAll('.article-step')];
        const figures = [...document.querySelectorAll('.article-visual')];
        return steps.every(step => {
          if (step.classList.contains('article-action-choice')) {
            const summary = step.querySelector(':scope > summary');
            const heading = summary.querySelector('h2'), number = summary.querySelector('.article-step-number');
            return heading.getBoundingClientRect().left >= number.getBoundingClientRect().right + 6;
          }
          const heading = step.querySelector('h2'), number = step.querySelector('.article-step-number');
          const range = document.createRange(); range.selectNodeContents(heading);
          if (range.getBoundingClientRect().left < number.getBoundingClientRect().right + 6) return false;
          const paragraph = step.querySelector('p');
          return innerWidth > 600 || !paragraph || Math.abs(paragraph.getBoundingClientRect().left - step.getBoundingClientRect().left) < 1;
        }) && figures.every(figure => {
          const button = figure.querySelector(':scope > button'), caption = figure.querySelector('figcaption');
          return !button || !caption || Math.abs(button.getBoundingClientRect().left - caption.getBoundingClientRect().left) < 1;
        });
      });
      verify(spacing, `${width}/${article.slug}: номера не перекрывают заголовки, снимки и подписи выровнены`);
      if (screenshotRoot && article.slug === 'view-team-calendar') await capturePage(`schedule-${width}.png`);
      if (screenshotRoot && article.slug === 'find-and-filter-bookings') await capturePage(`bookings-${width}.png`);
      if (screenshotRoot && ['book-online', 'reschedule'].includes(article.slug)) await capturePage(`client-article-${article.slug}-${width}.png`);
      if (screenshotRoot && ['6 октября 2026', '8 октября 2026'].includes(article.updatedAt)) await capturePage(`revised-${article.slug}-${width}.png`);
    }

    await page.goto(`${base}article.html?slug=reschedule`);
    const choices = page.locator('.article-action-choice');
    verify(await choices.count() === 3, `${width}: подтверждение, перенос и отмена — три отдельных варианта`);
    verify(await choices.evaluateAll(items => items.every(item => !item.open)), `${width}: действие не выбрано за читателя`);
    verify(await page.locator('.article-choice-intro').innerText().then(text => text.includes('только нужное действие')), `${width}: нужно выбрать одно действие`);
    verify(await choices.locator('.article-step-number').allTextContents().then(items => items.every(text => !text.trim())), `${width}: варианты не пронумерованы как последовательность`);
    if (screenshotRoot) await capturePage(`action-choice-closed-${width}.png`);
    const expectedActions = ['Да, я приду', 'Сохранить новое время', 'подтвердите отмену'];
    for (let index = 0; index < 3; index += 1) {
      const choice = choices.nth(index);
      await choice.locator(':scope > summary').click();
      verify(await choices.evaluateAll(items => items.filter(item => item.open).length) === 1, `${width}: виден только выбранный вариант ${index}`);
      verify(await choice.locator('.article-choice-content > p').innerText().then(text => text.includes(expectedActions[index])), `${width}: выбранный вариант содержит точное действие`);
      verify(await choice.locator(':scope > summary').boundingBox().then(box => box.height >= 44), `${width}: вариант удобен для касания`);
      for (const figure of await choice.locator('.article-visual').all()) {
        const photo = figure.locator('img');
        await photo.scrollIntoViewIfNeeded();
        await photo.evaluate(image => image.decode());
        if (await figure.locator('.article-image-detail').count()) {
          verify(await figure.evaluate(element => {
            const box = element.querySelector('.article-image-detail').getBoundingClientRect();
            const image = element.querySelector('img').getBoundingClientRect();
            return box.height >= 40 && box.top >= image.top - 1 && box.bottom <= image.bottom + 1;
          }), `${width}: фрагмент выбранного действия находится в оригинале`);
          const source = await photo.evaluate(image => ({src:image.currentSrc,width:image.naturalWidth,height:image.naturalHeight}));
          await figure.locator('button').click();
          await page.waitForFunction(expected => {
            const image = document.querySelector('#articleVisualFull');
            return image.complete && image.currentSrc === expected.src && image.naturalWidth === expected.width && image.naturalHeight === expected.height;
          }, source);
          verify(await page.locator('#visualDialogTitle').innerText() === 'Полный снимок экрана', `${width}: полный оригинал доступен для выбранного действия`);
          await page.keyboard.press('Escape');
        }
      }
      if (screenshotRoot) await capturePage(`action-${index}-${width}.png`);
    }
    await choices.first().locator(':scope > summary').focus();
    await page.keyboard.press('Enter');
    verify(await choices.first().evaluate(item => item.open), `${width}: вариант открывается с клавиатуры`);
    await page.locator('#articleToc summary').click();
    const transferLink = page.locator('#articleToc a[href="#step-3"]');
    await transferLink.click();
    verify(await page.locator('#step-3').evaluate(item => item.open), `${width}: содержание раскрывает нужное действие`);
    await page.locator('#step-3 > summary').click();
    await transferLink.click();
    verify(await page.locator('#step-3').evaluate(item => item.open), `${width}: повторный переход к тому же действию снова раскрывает его`);
    await page.goto(`${base}article.html?slug=reschedule#step-4`);
    verify(await page.locator('#step-4').evaluate(item => item.open), `${width}: прямая ссылка раскрывает нужный вариант`);

    for (const slug of ['statistics-overview', 'statistics-sections', 'refund-sale-accounting']) {
      await page.goto(`${base}article.html?slug=${slug}`);
      verify(await page.locator('.article-step > div > p').allTextContents().then(texts => texts.every(text => text.length <= 220)), `${width}/${slug}: основные шаги короткие`);
      const explanation = page.locator('.article-step-explanation').first();
      verify(await explanation.count() === 1 && !await explanation.evaluate(item => item.open), `${width}/${slug}: подробности доступны отдельно`);
      await explanation.locator('summary').focus();
      await page.keyboard.press('Enter');
      verify(await explanation.locator('p').first().isVisible(), `${width}/${slug}: пояснение читается с клавиатуры`);
      verify(!await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), `${width}/${slug}: раскрытое пояснение без переполнения`);
      if (screenshotRoot) await capturePage(`explanation-${slug}-${width}.png`);
    }
    for (const [slug, source] of [['set-regular-workweek','work-hours-'], ['statistics-overview','statistics-overview-filter-'], ['view-team-calendar','team-calendar-']]) {
      await page.goto(`${base}article.html?slug=${slug}`);
      const figure = page.locator(`.article-visual:has(img[src*="${source}"])`);
      await figure.scrollIntoViewIfNeeded();
      const photo = figure.locator('img');
      await photo.evaluate(image => image.decode());
      const original = await photo.evaluate(image => ({src:image.currentSrc, width:image.naturalWidth, height:image.naturalHeight}));
      verify(await figure.locator('.article-image-detail').count() === 1 && await figure.locator('button > span').innerText() === 'Полный снимок', `${width}/${slug}: фрагмент обозначен и доступен полный снимок`);
      verify(await figure.evaluate(element => {
        const frame = element.querySelector('.article-image-detail').getBoundingClientRect();
        const image = element.querySelector('img').getBoundingClientRect();
        return frame.width > 0 && frame.height > 0 && frame.left >= image.left - 1 && frame.right <= image.right + 1 && frame.top >= image.top - 1 && frame.bottom <= image.bottom + 1;
      }), `${width}/${slug}: фрагмент находится внутри настоящего кадра`);
      verify(await photo.evaluate(image => image.getBoundingClientRect().width <= image.naturalWidth + 1), `${width}/${slug}: фрагмент не растягивает исходные пиксели`);
      await figure.locator('button').click();
      await page.waitForFunction(expected => {
        const image = document.querySelector('#articleVisualFull');
        return image.complete && image.currentSrc === expected.src && image.naturalWidth === expected.width && image.naturalHeight === expected.height;
      }, original);
      verify(await page.locator('#visualDialogTitle').innerText() === 'Полный снимок экрана', `${width}/${slug}: увеличение показывает исходный кадр целиком`);
      await page.keyboard.press('Escape');
      verify(await figure.locator('button').evaluate(button => document.activeElement === button), `${width}/${slug}: закрытие полного кадра возвращает фокус`);
    }
    await page.goto(`${base}article.html?slug=book-online`);
    const nativePhoto = page.locator('.article-visual[data-kind="screenshot"] img').first();
    await nativePhoto.waitFor();
    await nativePhoto.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('.article-visual[data-kind="screenshot"] img')?.complete);
    const displayedPhoto = await nativePhoto.evaluate(image => image.currentSrc);
    verify(displayedPhoto.endsWith(`client-service-picker-rose-20261007-${width}.webp`), `${width}: снимок показывает соответствующий размер интерфейса`);
    await page.locator('.article-visual[data-kind="screenshot"] button').first().click();
    verify(await page.locator('#articleVisualFull').getAttribute('src') === displayedPhoto, `${width}: увеличение открывает показанный снимок`);
    await page.keyboard.press('Escape');
    await page.goto(`${base}article.html?slug=view-team-calendar`);
    const providerPhoto = page.locator('.article-visual[data-kind="screenshot"] img').first();
    await providerPhoto.waitFor();
    await providerPhoto.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('.article-visual[data-kind="screenshot"] img')?.complete);
    const displayedProviderPhoto = await providerPhoto.evaluate(image => image.currentSrc);
    verify(displayedProviderPhoto.endsWith(`personal-calendar-${width}.webp`), `${width}: основной снимок показывает личное расписание в соответствующем размере`);
    await page.locator('.article-visual[data-kind="screenshot"] button').first().click();
    verify(await page.locator('#articleVisualFull').getAttribute('src') === displayedProviderPhoto, `${width}: увеличение снимка кабинета сохраняет выбранную версию`);
    await page.keyboard.press('Escape');
    const teamPhoto = page.locator('.article-visual[data-kind="screenshot"] img[src*="team-calendar-"]');
    await teamPhoto.scrollIntoViewIfNeeded();
    await teamPhoto.evaluate(image => image.decode());
    const displayedTeamPhoto = await teamPhoto.evaluate(image => image.currentSrc);
    verify(displayedTeamPhoto.endsWith(`team-calendar-${width}.webp`), `${width}: фильтры команды показаны отдельным адаптивным снимком`);
    const teamImageBox = await page.locator('.article-visual:has(img[src*="team-calendar-"]) .article-image-detail').boundingBox();
    const teamZoomBox = await page.locator('.article-visual:has(img[src*="team-calendar-"]) button > span').boundingBox();
    verify(teamZoomBox.y >= teamImageBox.y + teamImageBox.height - 1, `${width}: кнопка увеличения не перекрывает фильтры на узком снимке`);
    await page.locator('.article-visual[data-kind="screenshot"]:has(img[src*="team-calendar-"]) button').click();
    verify(await page.locator('#articleVisualFull').getAttribute('src') === displayedTeamPhoto, `${width}: увеличение фильтров команды открывает их показанную версию`);
    await page.keyboard.press('Escape');
    await page.goto(`${base}article.html?slug=messages-inbox`);
    await page.getByRole('button', {name:'ПК',exact:true}).click();
    await page.locator('.article-visual img').first().evaluate(img => img.decode());
    await page.locator('.article-visual button').first().click();
    const viewer = page.locator('.visual-viewport');
    const scaleButton = page.locator('#visualScale');
    await page.locator('#articleVisualFull').evaluate(img => img.decode());
    if (width === 390) {
      await scaleButton.click({timeout:4000});
      verify(await viewer.evaluate(el => el.scrollWidth > el.clientWidth * 1.5), 'ПК на телефоне можно увеличить и прокрутить');
      if (screenshotRoot) await capturePage('original-390.png');
      await scaleButton.click();
      verify(await viewer.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Возврат к ширине экрана');
    }
    await page.locator('#closeVisualDialog').click();
    await page.goto(`${origin}/minuta-online-booking/__help-host.html?section=organization`);
    await page.getByRole('link', { name:'База знаний', exact:true }).click();
    const frame = page.frameLocator('#providerHelpWorkspace iframe');
    await frame.locator('.quick-start-card').first().waitFor();
    await page.evaluate(() => {
      const notice = document.createElement('aside');
      notice.id = 'siteUpdateNotice';
      notice.style.display = 'flex';
      notice.textContent = 'Доступно обновление интерфейса';
      document.body.append(notice);
    });
    verify(await page.locator('#siteUpdateNotice').isHidden(), 'Баннер не закрывает справку');
    await frame.getByRole('button', { name:'Для специалиста', exact:true }).click();
    verify(await page.locator('.provider-help-workspace-bar').evaluate(element => getComputedStyle(element).backgroundColor) === 'rgb(255, 247, 250)', `${width}: розовая оболочка кабинета`);
    verify(await frame.locator('body').evaluate(element => getComputedStyle(element).backgroundColor) === 'rgb(255, 247, 250)', `${width}: розовая база внутри кабинета`);
    await page.locator('body').evaluate(element => { element.dataset.providerTheme = 'oled-mono'; });
    verify(await page.locator('.provider-help-workspace-bar').evaluate(element => getComputedStyle(element).backgroundColor) === 'rgb(255, 247, 250)', `${width}: розовая оболочка при тёмной теме кабинета`);
    verify(await frame.locator('body').evaluate(element => getComputedStyle(element).backgroundColor) === 'rgb(255, 247, 250)', `${width}: розовая база при тёмной теме кабинета`);
    await page.locator('body').evaluate(element => { element.dataset.providerTheme = 'sage'; });
    if (screenshotRoot) await capturePage(`embedded-${width}.png`);
    await page.getByRole('button', { name:'Назад в Eldion Pro', exact:true }).click();
    verify(await page.locator('#siteUpdateNotice').isVisible(), 'Обновление доступно после возврата');
    verify(await page.locator('#draft').inputValue() === 'Локальный черновик', `${width}: возврат сохраняет состояние кабинета`);
  }
  await page.goto(`${base}article.html?slug=set-regular-workweek`);
  for (const width of [390, 760, 1440]) {
    await page.setViewportSize({ width, height:900 });
    const figure = page.locator('.article-visual:has(img[src*="work-hours-"])');
    await figure.scrollIntoViewIfNeeded();
    await page.waitForFunction(expected => {
      const image = document.querySelector('.article-visual img[src*="work-hours-"]');
      return image.complete && image.currentSrc.endsWith(`work-hours-${expected}.webp`);
    }, width);
    verify(await figure.evaluate(element => {
      const image = element.querySelector('img'), frame = element.querySelector('.article-image-detail');
      const guide = window.MINUTA_HELP_ARTICLES.find(article => article.slug === 'set-regular-workweek');
      const visual = guide.visuals.find(image => image.detail), variant = visual.variants.find(variant => new URL(variant.src, document.baseURI).href === image.currentSrc);
      const box = frame.getBoundingClientRect(), imageBox = image.getBoundingClientRect(), scale = imageBox.width / image.naturalWidth;
      return Math.abs((box.left - imageBox.left) / scale - variant.detail.x) < 1
        && Math.abs((box.top - imageBox.top) / scale - variant.detail.y) < 1
        && Math.abs(box.width / box.height - variant.detail.width / variant.detail.height) < .01;
    }), `${width}: изменение ширины сохраняет правильный фрагмент адаптивного снимка`);
  }
  verify(await page.locator('#step-2 .article-image-detail').count() === 1, 'Шаблон недели показан рядом с шагом выбора шаблона');
  await page.goto(`${base}category.html?category=services`);
  verify(await page.locator('#categoryList a').count() >= 5, 'Услуги: создание, изменение, скрытие/удаление, прайс и виджет');
  await page.goto(`${base}article.html?slug=does-not-exist`);
  verify(await page.locator('#articleTitle').innerText() === 'Инструкция не найдена', 'Повреждённая ссылка объяснена');
  verify(await page.locator('#articleToc').isHidden(), 'Не существует пустого содержания неизвестной статьи');
  verify(errors.length === 0, `Нет ошибок JavaScript: ${errors.join('; ')}`);
  console.log(`Help knowledge rose: PASS (${articles.length} articles, ${assertions} assertions; local isolated fixture, no production access)`);
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
