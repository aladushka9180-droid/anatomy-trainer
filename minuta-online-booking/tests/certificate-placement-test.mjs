// Optional external blanks are read locally only. Never connect the form to a real repository.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './certificate-designer-fixture-server.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.MINUTA_PLAYWRIGHT_MODULE || 'playwright');
const samples=process.env.CERT_SAMPLES;
const output=process.env.MINUTA_CERTIFICATE_OUTPUT;
if(output) mkdirSync(output,{recursive:true});
const cases=samples ? [
  ['0.jpg', [[.535,.55],[.41,.90],[.71,.90]]],
  ['26.jpg',[[.74,.63],[.65,.947],[.90,.947]]],
  ['7.jpg', [[.546,.616],[.24,.91],[.40,.91]]],
  ['18.png',[[.50,.705],[.525,.886],[.87,.13]]],
  ['17.jpg',[[.50,.387],[.542,.54],[.419,.433]]]
] : [['test.png',[[.50,.53],[.23,.74],[.76,.74]]]];
const errors=[],report=[];
const {url,server}=await startServer();
const browser=await chromium.launch({headless:true});
try {
  for(const width of (process.env.CERT_WIDTHS || '390,760,1440').split(',').map(Number)){
    const touch=width<=760;
    for(const [file,points] of cases){
      const page=await browser.newPage({viewport:{width,height:width===390?844:960},hasTouch:touch,isMobile:touch,serviceWorkers:'block',locale:'ru-RU'});
      page.setDefaultTimeout(8000);
      const el=k=>page.locator('#certificateDesignerPanel [data-'+k+']');
      const shot=async name=>{if(output)await page.screenshot({path:join(output,width+'-'+file+'-'+name+'.png')});};
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',r=>{
        const req=r.request();
        if(req.method()==='GET'&&req.url().startsWith(url+'/'))return r.continue();
        errors.push('unexpected request');return r.abort();
      });
      const surface=el('placement');
      const tap=async ([x,y])=>{
        const box=await surface.boundingBox();
        assert.ok(box&&box.width>100);
        const position={x:x*box.width,y:y*box.height};
        if(touch)await surface.tap({position});else await surface.click({position});
      };
      const blank=async()=>{
        for(const k of ['date','number','service'])assert.equal(await el(k).inputValue(),'');
        assert.equal(await el('canvas').getAttribute('aria-label'),'Пустой бланк сертификата');
      };
      try{
        await page.goto(url+'/fixture.html?store=placing-'+width+'-'+file);
        await el('canvas').waitFor();
        await blank();
        const image=samples?join(samples,file):{name:file,mimeType:'image/png',buffer:Buffer.from(await el('canvas').evaluate(c=>c.toDataURL().split(',')[1]),'base64')};
        await el('studio-image').setInputFiles(image);
        await el('guide-edit').waitFor({timeout:75000});
        assert.equal(await el('guide-save').textContent(),'Всё верно');
        assert.ok(await surface.isHidden(),'No mandatory taps on upload');
        const marks=el('marks').locator('button');
        await marks.nth(2).waitFor();
        assert.deepEqual(await marks.evaluateAll(bs=>bs.map(b=>b.dataset.caption)),['Услуга','Дата','№']);
        await blank();
        await shot('automatic');
        if(!samples){
          const readPositions=()=>marks.evaluateAll(nodes=>nodes.map(b=>parseFloat(b.style.left)/100));
          const before=await readPositions();
          if(touch){
            await el('guide-edit').click();
            const box=await marks.nth(1).boundingBox();
            const x=box.x+box.width/2,y=box.y+box.height/2;
            await page.mouse.move(x,y);await page.mouse.down();
            await page.mouse.move(x+16,y,{steps:4});await page.mouse.up();
            const after=await readPositions();
            assert.ok(after[1]>before[1]);
            assert.equal(after[0],before[0]);assert.equal(after[2],before[2]);
          }
          const expected=await readPositions();
          await el('guide-save').click();
          await el('message').filter({hasText:'Макет сохранён'}).waitFor();
          const id=await el('template').inputValue();
          const saved=await page.evaluate(id=>certificateFixture.getState().templates.find(t=>t.id===id).layout,id);
          for(const [i,k] of ['procedure','date','number'].entries())assert.ok(Math.abs(saved[k].x-expected[i])<.0001);
          await blank();
          assert.ok(await el('guide-result').isHidden());
          assert.equal(await el('marks').getAttribute('data-proposed'),null);
        }
        await el('guide-start').click();
        await surface.waitFor();
        const detected=await el('detection').textContent();
        assert.match(detected,/Найден/);
        if(file==='17.jpg')assert.ok(parseFloat(await marks.nth(2).evaluate(b=>b.style.top))<45,'keep serial above amount line');
        await blank();
        await shot('start');
        if(file===cases[0][0]){
          await tap(points[0]);await tap(points[0]);
          assert.match(await el('guide-note').textContent(),/пересекаются/);
          await el('guide-back').click();
          assert.match(await el('guide-step').textContent(),/1 из 3/);
          await el('guide-exit').click();
          assert.ok(await surface.isHidden());
          await el('guide-start').click();
        }
        const hints=[];
        for(const [i,point] of points.entries()){
          assert.match(await el('guide-step').textContent(),new RegExp((i+1)+' из 3'));
          if(await surface.locator('[data-hint]').count())hints.push(i);
          await tap(point);
        }
        await el('guide-save').waitFor();
        await blank();
        assert.ok(await surface.isHidden());
        assert.equal(await el('issue').isDisabled(),true);
        await el('guide-save').click();
        await el('message').filter({hasText:'Макет сохранён'}).waitFor();
        const templateId=await el('template').inputValue();
        const layout=await page.evaluate(id=>certificateFixture.getState().templates.find(t=>t.id===id).layout,templateId);
        for(const [i,key] of ['procedure','date','number'].entries()){
          const p=layout[key],expected=points[i];
          assert.ok(Math.abs(p.x-expected[0])<.025 && Math.abs(p.y-expected[1])<.025,JSON.stringify({file,key,p,expected}));
        }
        const originalWidth=await el('canvas').evaluate(c=>c.width);
        await page.reload();
        await el('canvas').waitFor();
        await el('pick').click();
        await el('choices').locator('button[value="'+templateId+'"]').click();
        assert.equal(await el('template').inputValue(),templateId);
        await page.waitForFunction(w=>document.querySelector('[data-canvas]').width===w,originalWidth);
        await page.waitForFunction(()=>!document.querySelector('[data-service]').disabled);
        await blank();
        assert.equal(await surface.isVisible(),false);
        await el('service').selectOption({label:'Массаж спины'});
        await el('date').fill('2026-12-29');await el('number').fill('Т-07');
        await page.waitForFunction(()=>document.querySelector('[data-canvas]').getAttribute('aria-label')?.includes('Т-07'));
        await el('paper-view').evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        const png=await el('canvas').evaluate(c=>c.toDataURL().split(',')[1]);
        const hash=createHash('sha256').update(png).digest('hex');
        const proof=await el('canvas').evaluate((c,layout)=>{
          const check=document.createElement('canvas');
          const img=new Image();
          img.src=certificateFixture.getState().templates.find(t=>t.id===document.querySelector('[data-template]').value).image_data;
          return img.decode().then(()=>{
            const R=MinutaCertificateRenderer;
            R.renderPreview(check,img,{procedure:R.procedureLabel('Массаж спины',1,30),issued_on:'2026-12-29',number:'Т-07'},layout);
            return check.toDataURL()===c.toDataURL();
          });
        },layout);
        assert.equal(proof,true,'reloading must restore the exact custom layout, without guide marks');
        if(output)writeFileSync(join(output,width+'-'+file+'-preview.png'),Buffer.from(png,'base64'));
        await shot('ready');
        assert.equal(await page.evaluate(()=>certificateFixture.getState().records.length),0);
        report.push({file,width,hints,detected,layout,hash});
        console.log(width,file,'PASS',hints);
        if(output)writeFileSync(join(output,'placement.json'),JSON.stringify({report,errors},null,2));
      }catch(e){
        console.log(width,file,errors.slice(0,3),await el('error').textContent().catch(()=>''));
        await shot('failure');throw e;
      }finally{await page.close();}
    }
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close();server.close();}
