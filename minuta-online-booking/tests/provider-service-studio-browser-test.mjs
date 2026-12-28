// Run under the shared browser QA wrapper. All application requests stay in this fixture.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(resolve(root, file), 'utf8');
const imported = await import(process.env.MINUTA_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const { chromium } = imported.default || imported;
const pageHtml = read('provider.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
const browser = await chromium.launch({ headless:true });
try {
  for (const width of [390,760,761,840,841,1440]) {
    const page = await browser.newPage({ viewport:{ width,height:844 }, serviceWorkers:'block' });
    const faults = [];
    page.on('pageerror', err => faults.push(err.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://studio.invalid' || route.request().method() !== 'GET') return route.abort();
      if (url.pathname === '/provider.html') return route.fulfill({ contentType:'text/html',body:pageHtml });
      const path = resolve(root, '.' + url.pathname);
      if (!path.startsWith(root+sep) || !/\.(css|js|woff2|svg|png|webp)$/.test(path)) return route.abort();
      return route.fulfill({ path });
    });
    try {
      await page.goto('https://studio.invalid/provider.html');
      await page.evaluate(() => {
        document.documentElement.className = 'provider-ready top-level';
        document.body.dataset.providerTheme = 'pink-porcelain';
        document.body.dataset.providerLayout = 'soft';
        document.querySelectorAll('#providerBoot,#siteUpdateNotice').forEach(el => {el.hidden = true;});
      });
      assert.ok(pageHtml.includes('provider-service-studio.css'));
      for (const src of ['provider-selects','service-presets-catalog','provider-service-studio','service-presets']) {
        await page.addScriptTag({url:'/'+src+'.js'});
      }
      await page.evaluate(() => {
        const form = document.getElementById('serviceForm');
        const submit = form.querySelector('button[type=submit]');
        window.testForm = form;
        window.submissions = [];
        form.addEventListener('submit', event => {
          event.preventDefault();
          window.submissions.push(event.submitter === submit);
        });
        window.MinutaServicePresets.open({prepareCustom:()=>form.reset()});
      });
      const start = page.locator('[data-start-custom-service]');
      const mount = () => start.click();
      await mount();
      const save = page.locator('.service-studio .ss-save');
      await save.click();
      assert.equal(await page.evaluate(()=>window.submissions.length), 0);
      assert.equal(await page.locator('.ss-side').isVisible(), width > 840);
      if (width <= 840) await page.locator('.ss-eye').click();
      assert.ok(await page.locator('.ss-empty').isVisible());
      await page.locator('[data-ss-tab=list]').click();
      assert.equal(await page.locator('.ss-row button').isVisible(), false);
      await page.locator('[data-ss-tab=card]').click();
      await page.locator('.ss-empty button').click();
      assert.ok(await page.locator('.ss-popup .ss-desc').isVisible());
      await page.keyboard.press('Escape');
      for (const minutes of ['30','60','90']) {
        const quick = page.locator('[data-ss-minutes="'+minutes+'"]');
        await quick.click();
        assert.equal(await page.inputValue('#serviceDuration'), minutes);
        assert.equal(await quick.getAttribute('aria-pressed'),'true');
      }
      await page.fill('#serviceName', 'Спортивный массаж <b>тест</b>');
      await page.fill('#servicePrice', '2500');
      await page.locator('.ss-card').click();
      const copy = page.locator('.ss-popup .ss-desc textarea');
      await copy.fill('Черновик');
      await page.locator('.ss-upload').evaluate(async el => {
        const canvas = document.createElement('canvas');
        const blob = await new Promise(resolve => canvas.toBlob(resolve));
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([blob], 'probe.png', {type:'image/png'}));
        el.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer}));
      });
      await page.waitForFunction(() => document.querySelector('.ss-upload img').naturalWidth > 0);
      assert.equal(await page.locator('.ss-upload input').evaluate(el=>el.files.length),1);
      await page.keyboard.press('Escape');
      assert.equal(await page.inputValue('#createServiceShortDescription'), '');
      assert.equal(await page.locator('#createServicePhoto').evaluate(el=>el.files.length),0);
      await page.locator('.ss-card').click();
      await copy.fill('Для тех, кто регулярно тренируется.');
      await page.locator('.ss-options button').first().click();
      await page.locator('.ss-extras input').first().fill('Особенность');
      await page.locator('.ss-popup .ss-save').click();
      assert.equal(await page.locator('[data-create-service-highlight]').first().inputValue(), 'Особенность');
      if (width <= 840) await page.locator('.ss-eye').click();
      const preview = page.locator('.ss-client:visible');
      assert.equal(await preview.locator('h3').innerText(), 'Спортивный массаж <b>тест</b>');
      assert.equal(await preview.locator('h3 b').count(), 0);
      assert.ok(await page.locator('.ss-no-photo').isVisible());
      assert.equal(await preview.locator('img').isVisible(),false);
      assert.match(await preview.locator('.ss-meta span').innerText(), /^90 мин/);
      await preview.locator('.ss-book').click();
      assert.deepEqual(await page.evaluate(()=>window.submissions),[]);
      await page.locator('[data-ss-tab=list]').click();
      assert.equal(await page.locator('.ss-row small').innerText(),'1 ч 30 мин');
      await page.locator('.ss-row button').click();
      assert.ok(await preview.isVisible());
      assert.match(await preview.locator('.ss-meta').innerText(), /2\s500 ₽/);
      if (width <= 840) await page.keyboard.press('Escape');
      await page.locator('.ss-back').click();
      await mount();
      assert.equal(await page.inputValue('#createServiceShortDescription'), 'Для тех, кто регулярно тренируется.');
      await page.evaluate(()=>document.fonts.ready);
      assert.ok(await save.evaluate(el => {
        const box = el.getBoundingClientRect();
        const d = el.closest('dialog');
        return box.top >= 0 && box.bottom <= innerHeight && d.scrollWidth <= d.clientWidth + 1
          && el.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2));
      }), 'Save must be accessible without scrolling at '+width);
      await save.click();
      assert.deepEqual(await page.evaluate(()=>window.submissions), [true]);
      assert.equal(await page.evaluate(()=>document.querySelector('#serviceForm') === window.testForm),true);
      if (width > 840) {
        for (const [duration, price, minutes] of [['40','1900','40'], ['1','35','90']]) {
          // Mirror duplicateService, which assigns the final fields without input events.
          await page.evaluate(([duration, price, minutes]) => {
            window.MinutaServicePresets.open({prepareCustom:()=>window.testForm.reset()});
            document.querySelector('[data-start-custom-service]').click();
            const name = document.querySelector('#serviceName');
            name.value = 'Тест (копия)';
            name.dispatchEvent(new Event('input',{bubbles:true}));
            const select = document.querySelector('#serviceDuration');
            if (![...select.options].some(o=>o.value===duration)) select.add(new Option(duration,duration));
            select.value = duration;
            select.dispatchEvent(new Event('change',{bubbles:true}));
            document.querySelector('#servicePrice').value = price;
            if (duration === '1') document.querySelector('#serviceDefaultDuration').value = minutes;
          }, [duration, price, minutes]);
          const meta = page.locator('.ss-side .ss-row');
          assert.ok(await meta.isVisible());
          assert.equal(await meta.locator('small').innerText(), duration==='1' ? 'Поминутная оплата' : minutes+' мин');
          if (duration==='1') assert.equal(await page.inputValue('#serviceDefaultDuration'),minutes);
          assert.equal(await page.locator('.ss-other.ss-picked > span[aria-hidden]').innerText(),duration+' мин');
          assert.equal((await meta.locator('b').innerText()).replace(/\s/g,''),price+'₽'+(duration==='1'?'/мин':''));
        }
      }
      assert.deepEqual(faults, []);
      console.log('Service Studio OK',width);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
