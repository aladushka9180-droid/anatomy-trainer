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
    page.setDefaultTimeout(5500);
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
        // The application normally installs this preview binding in prepareServiceCreator.
        const image = form.querySelector('#createServicePhotoPreviewImage');
        const clearPhoto = () => {
          if (image.dataset.objectUrl) URL.revokeObjectURL(image.dataset.objectUrl);
          delete image.dataset.objectUrl;
        };
        form.querySelector('#createServicePhoto').onchange = event => {
          clearPhoto();
          image.dataset.objectUrl = URL.createObjectURL(event.target.files[0]);
        };
        form.addEventListener('reset', clearPhoto);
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
      // Switch while the dialog is open, including the separate mobile preview.
      async function checkPalette(locator) {
        if (width !== 390 && width !== 1440) return;
        const samples = await locator.evaluate(el => {
          const { dataset } = document.body;
          const initial = dataset.providerTheme;
          try {
            return ['midnight','sage'].map(theme => {
              dataset.providerTheme = theme;
              const style = getComputedStyle(el);
              return [style.backgroundColor,style.backgroundImage,style.color];
            });
          } finally {
            dataset.providerTheme = initial;
          }
        });
        assert.notDeepEqual(samples[0], samples[1], 'Expected live palette change for '+locator);
      }
      await checkPalette(save);
      await checkPalette(page.locator('#serviceName'));
      await save.click();
      assert.equal(await page.evaluate(()=>window.submissions.length), 0);
      assert.equal(await page.locator('.ss-side').isVisible(), width > 840);
      if (width <= 840) await page.locator('.ss-eye').click();
      assert.ok(await page.locator('.ss-empty').isVisible());
      await page.locator('[data-ss-tab=list]').click();
      assert.equal(await page.locator('.ss-row button').isVisible(), false);
      await page.locator('[data-ss-tab=card]').click();
      await page.locator('.ss-empty button').click();
      assert.ok(await page.locator('.ss-editor .ss-desc').isVisible());
      await page.keyboard.press('Escape');
      for (const minutes of ['30','60','90']) {
        const quick = page.locator('[data-ss-minutes="'+minutes+'"]');
        await quick.click();
        assert.equal(await page.inputValue('#serviceDuration'), minutes);
        assert.equal(await quick.getAttribute('aria-pressed'),'true');
      }
      await page.fill('#serviceName', 'Спортивный массаж <b>тест</b>');
      await page.fill('#servicePrice', '2500');
      await page.locator('#servicePrice').blur();
      assert.ok(await page.locator('.ss-amount').isVisible());
      await page.evaluate(() => { document.body.dataset.providerTheme = 'midnight'; });
      assert.equal(await page.locator('#servicePrice').evaluate(el => getComputedStyle(el).webkitTextFillColor),
        'rgba(0, 0, 0, 0)', 'Dark themes must not paint the native price under the grouped amount');
      await page.evaluate(() => { document.body.dataset.providerTheme = 'pink-porcelain'; });
      await page.locator('[data-rate=minute]').click();
      assert.equal(await page.inputValue('#serviceDuration'),'1');
      assert.equal(await page.inputValue('#servicePrice'),'');
      await page.fill('#servicePrice','35');
      await page.locator('[data-ss-minutes="90"]').click();
      assert.equal(await page.inputValue('#serviceDefaultDuration'),'90');
      assert.match(await page.innerText('.ss-estimate'),/90 мин × 35 ₽ = 3\s150 ₽/);
      await page.locator('[data-rate=fixed]').click();
      assert.equal(await page.inputValue('#servicePrice'),'2500');
      assert.equal(await page.inputValue('#serviceDuration'),'90');
      await page.locator('[data-rate=minute]').click();
      assert.equal(await page.inputValue('#servicePrice'),'35');
      await page.locator('[data-rate=fixed]').click();
      await page.locator('.ss-card').click();
      const copy = page.locator('.ss-editor .ss-desc textarea');
      await checkPalette(copy);
      await copy.fill('Черновик');
      if (width <= 840) await page.locator('.ss-eye').click();
      assert.equal(await page.innerText('.ss-copy > p'),'Черновик');
      if (width <= 840) await page.keyboard.press('Escape');
      assert.ok(await copy.isVisible());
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
      await page.locator('.ss-extra').click();
      await page.locator('.ss-extras input').first().fill('Особенность');
      await page.locator('.ss-extra').click();
      await page.locator('.ss-extra').click();
      assert.equal(await page.locator('.ss-extra').isVisible(),false);
      await page.locator('.ss-point button').last().click();
      await page.locator('.ss-caution button').click();
      await page.fill('#studioNote','Заметка');
      await page.locator('.ss-editor .ss-save').click();
      assert.equal(await page.inputValue('#createServiceImportantNote'),'Заметка');
      await page.locator('.ss-card').click();
      await copy.fill('Изменение без сохранения');
      await page.locator('.ss-back').click();
      assert.equal(await page.inputValue('#createServiceShortDescription'),'Для тех, кто регулярно тренируется.');
      assert.equal(await page.locator('[data-create-service-highlight]').first().inputValue(), 'Особенность');
      if (width <= 840) await page.locator('.ss-eye').click();
      const preview = page.locator('.ss-client:visible');
      await checkPalette(preview);
      assert.equal(await preview.locator('h3').innerText(), 'Спортивный массаж <b>тест</b>');
      assert.equal(await preview.locator('h3 b').count(), 0);
      assert.equal(await preview.locator('li').innerText(),'Особенность');
      assert.equal(await preview.locator('img').isVisible(),false);
      assert.match(await preview.locator('.ss-meta > span').innerText(), /^90 мин/);
      await preview.locator('.ss-book').click();
      assert.deepEqual(await page.evaluate(()=>window.submissions),[]);
      await page.locator('[data-ss-tab=list]').click();
      assert.equal(await page.locator('.ss-row small').innerText(),'1 ч 30 мин');
      await page.locator('.ss-row button').click();
      assert.ok(await preview.isVisible());
      assert.match(await preview.locator('.ss-meta').innerText(), /2\s500 ₽/);
      if (width <= 840) await page.keyboard.press('Escape');
      // A successful upload must keep both the image and caption inside the clickable card.
      await page.locator('.ss-card').click();
      const valid = await page.evaluate(() => document.createElement('canvas').toDataURL());
      await page.locator('.ss-upload input').setInputFiles({
        name:'cover.png',mimeType:'image/png',buffer:Buffer.from(valid.split(',')[1],'base64')
      });
      await page.locator('.ss-editor .ss-save').click();
      assert.ok(await page.locator('.ss-card').evaluate(button => {
        const frame = button.getBoundingClientRect();
        const title = button.querySelector('strong').getBoundingClientRect();
        const image = button.querySelector('img').getBoundingClientRect();
        return image.width > 40 && image.height > 40 && title.width > 90
          && title.right <= frame.right && title.bottom <= frame.bottom
          && (image.bottom <= title.top || image.right <= title.left)
          && button.scrollWidth <= button.clientWidth + 1;
      }), 'The photo must not displace the title at '+width);
      await page.locator('.ss-card').click();
      await page.locator('.ss-remove').click();
      await page.locator('.ss-cancel').click();
      assert.equal(await page.locator('#createServicePhoto').evaluate(el=>el.files.length),1);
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
          assert.equal(await page.locator('[data-rate][aria-pressed=true]').getAttribute('data-rate'),duration==='1'?'minute':'fixed');
          if (duration==='1') {
            assert.equal(await page.locator('[data-ss-minutes="90"]').getAttribute('aria-pressed'),'true');
            assert.match(await page.innerText('.ss-estimate'),/3\s150 ₽/);
          } else assert.equal(await page.locator('.ss-other.ss-picked > span[aria-hidden]').innerText(),duration+' мин');
          assert.equal((await meta.locator('b').innerText()).replace(/\s/g,''),price+'₽'+(duration==='1'?'/мин':''));
        }
      }
      if (width === 390 || width === 1440) {
        await page.evaluate(() => {
          window.ownServices = ['Услуга A1','Услуга A2'].map(name=>({
            name,active:true,performer_id:'A',duration_minutes:30,price_rub:4400
          }));
          window.startFor = owner => {
            window.MinutaServicePresets.open({
              prepareCustom:() => {
                window.testForm.reset();
                window.testForm.dataset.ownerId = owner;
              },
              onCustomClose:() => { window.closedOwner = owner; }
            });
            document.querySelector('[data-start-custom-service]').click();
          };
          window.startFor('A');
        });
        assert.equal(await page.locator('.ss-neighbor').count(),2);
        await page.fill('#serviceName','Черновик A');
        await page.fill('#servicePrice','4400');
        await page.locator('[data-rate=minute]').click();
        await page.fill('#servicePrice','77');
        await page.locator('.ss-card').click();
        await copy.fill('Описание A');
        const photo = { name:'A.png',mimeType:'image/png',buffer:Buffer.from(valid.split(',')[1],'base64') };
        await page.locator('.ss-upload input').setInputFiles(photo);
        await page.locator('.ss-editor .ss-save').click();
        assert.equal(await page.locator('#createServicePhoto').evaluate(el=>el.files.length),1);
        await page.locator('.ss-card').click();
        await copy.fill('Новый текст A');
        await page.locator('.ss-upload img').evaluate(el=>{
          window.savedURL = document.querySelector('#createServicePhotoPreviewImage').dataset.objectUrl;
          window.revoked = [];
          const revoke = URL.revokeObjectURL.bind(URL);
          URL.revokeObjectURL = url => { window.revoked.push(url); revoke(url); };
          el.decode = () => new Promise(resolve=>{ window.finishPhoto = resolve; });
        });
        await page.locator('.ss-upload input').setInputFiles(photo);
        if (width === 390) await page.locator('.ss-eye').click();
        const cleared = await page.evaluate(() => {
          const oldDone = document.querySelector('.ss-editor .ss-save');
          const pending = document.querySelector('.ss-upload img').src;
          window.dispatchEvent(new CustomEvent('minuta:provider-session-reset'));
          const clean = !document.querySelector('#servicePresetsDialog[open],#serviceStudioPopup,.ss-neighbor') &&
            !document.querySelector('#serviceName').value && !document.querySelector('#servicePrice').value &&
            !document.querySelector('#createServicePhoto').files.length && !window.testForm.dataset.ownerId &&
            window.revoked.includes(window.savedURL) && window.revoked.includes(pending);
          // Reopen before A's queued close and decode callbacks finish.
          window.startFor('B');
          document.querySelector('.ss-card').click();
          window.finishPhoto();
          oldDone.click();
          return clean;
        });
        assert.ok(cleared);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(await page.evaluate(()=>window.closedOwner),undefined);
        assert.equal(await copy.inputValue(),'');
        assert.equal(await page.locator('.ss-neighbor').count(),0);
        assert.equal(await page.locator('.ss-upload img').isVisible(),false);
        await copy.fill('Карточка B');
        await page.locator('.ss-editor .ss-save').click();
        assert.equal(await page.inputValue('#createServiceShortDescription'),'Карточка B');
        for (const rate of ['minute','fixed']) {
          await page.locator('[data-rate="'+rate+'"]').click();
          assert.equal(await page.inputValue('#servicePrice'),'');
        }
        assert.equal(await page.inputValue('#serviceDuration'),'60');
      }
      assert.deepEqual(faults, []);
      console.log('Service Studio OK',width);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
