const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');
const root = path.resolve(__dirname,'..');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.MINUTA_BROWSER_CHANNEL?{channel:process.env.MINUTA_BROWSER_CHANNEL}:{})});
  try {
    const page=await browser.newPage({viewport:{width:390,height:1000}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.abort());
    await page.route('http://localhost/client-records-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));
    await page.goto('http://localhost/client-records-test');
    await page.setContent('<body class="provider-body" data-provider-theme="sage" data-provider-layout="bento"><main style="max-width:700px;margin:auto;padding:16px;background:var(--theme-surface)"><div id="clientRecords"></div><details><div id="clientHistory"></div></details></main></body>');
    const styles=[...fs.readFileSync(path.join(root,'provider.html'),'utf8').matchAll(/<link\s+rel="stylesheet"\s+href="([^"?]+)/g)].map(m=>m[1]);
    for(const name of styles)await page.addStyleTag({content:fs.readFileSync(path.join(root,name),'utf8')});
    await page.addScriptTag({content:fs.readFileSync(path.join(root,'client-records.js'),'utf8')});
    await page.evaluate(()=>{
      window.ctx={userId:'user1',sessionGeneration:1};window.calls=[];window.data=[];window.serverEnabled=true;
      window.db={rpc:async(name,p)=>{
        calls.push({name,p});
        if(name==='get_minuta_client_records'){
          if(p.p_phone==='79999999992')await new Promise(r=>setTimeout(r,150));
          return {data:{enabled:serverEnabled,can_enable:true,entries:data.slice(p.p_offset,p.p_offset+31)}};
        }
        if(name==='create_minuta_client_record'){
          if(!data.some(e=>e.id===p.p_id))data.unshift({id:p.p_id,kind:p.p_kind,body:p.p_body,file_name:p.p_file_name||'',
            byte_size:p.p_byte_size,mime_type:p.p_mime_type,object_path:'org/'+p.p_id,created_at:new Date().toISOString(),can_delete:true});
          if(window.failNote){window.failNote=false;return {error:{message:'lost response'}};}
          return {data:{id:p.p_id,object_path:'org/'+p.p_id,ready:false}};
        }
        if(name==='set_minuta_client_records_enabled'){serverEnabled=p.p_enabled;return {data:null};}
        return {data:null};
      },storage:{from:()=>({upload:async()=>({data:{}}),download:async()=>({data:new Blob(['file'])})})}};
      window.client={phone:'79999999991',bookings:[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',at:'2026-09-05T10:00:00+04:00',title:'Массаж спины',status:'Завершён',payment:'Получено 3 000 ₽'}]};
      window.controller=MinutaClientRecords.createController({db,getContext:()=>ctx,requireWrites:()=>true});
      controller.bind();controller.setOrganization({id:'org1'});controller.setClient(client);
    });
    assert.equal(await page.locator('#clientRecords > [data-cr-view="history"]:not([hidden])').count(),1,'history is the only initial records view');
    assert.equal(await page.locator('#clientRecords > [data-cr-view="history"] :is([data-cr-note],[data-cr-upload])').count(),0,'history contains visits only');
    await page.evaluate(()=>controller.setView('notes'));
    await page.locator('[data-cr-panel="note"]>summary').click();
    await page.locator('[name="note"]').fill('Клиент предпочитает спокойную музыку. <script>window.leak=true</script>');
    await page.evaluate(()=>{controller.setView('files');controller.setView('notes');});
    assert.match(await page.locator('[name="note"]').inputValue(),/спокойную музыку/,'view switches preserve an unsaved note');
    await page.evaluate(()=>{window.failNote=true;});
    await page.locator('[data-cr-note] button').click();
    await page.waitForFunction(()=>document.querySelector('.cr-status').textContent.includes('Не удалось'));
    await page.locator('[data-cr-note] button').click();
    await page.waitForFunction(()=>document.querySelector('#clientRecords > [data-cr-view="notes"] .cr-timeline').textContent.includes('спокойную музыку'));
    const saved=await page.evaluate(()=>calls.filter(c=>c.name==='create_minuta_client_record'));
    assert.equal(saved[0].p.p_id,saved[1].p.p_id,'retry must reuse UUID');
    assert.equal(await page.evaluate(()=>window.leak),undefined,'notes must be escaped');
    assert.equal(await page.locator('[data-cr-edit]').count(),0,'delete does not grant edit');
    await page.evaluate(()=>{
      const rpc=db.rpc;
      const row=data[0];
      Object.assign(row,{can_edit:true,edit_revision:0,booking_id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',visit_label:'Ранее назначенный визит'});
      db.rpc=async(name,p)=>{
        if(name!=='update_minuta_client_record_note')return rpc(name,p);
        calls.push({name,p});
        if(p.p_expected_revision!==row.edit_revision)return {error:{message:'client_record_conflict'}};
        if(window.rejectEdit)return {error:{message:'offline'}};
        row.edit_revision++;row.body=p.p_body;row.booking_id=p.p_booking;
        return {data:{id:row.id,edit_revision:row.edit_revision}};
      };
    });
    await page.evaluate(()=>controller.setOrganization({id:'org1',current_role:'owner'}));
    await page.waitForSelector('[data-cr-edit]',{state:'attached'});
    const composer=page.locator('[data-cr-panel=note]');
    await composer.locator('summary').click();
    await composer.locator('textarea').fill('Отдельный черновик');
    await composer.locator('textarea').press('Escape');
    await page.locator('.cr-note-menu summary').click();
    await page.locator('[data-cr-edit]').click();
    assert.equal(await composer.locator('select').inputValue(),'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    await composer.locator('textarea').fill('Исправление');
    await page.evaluate(()=>window.rejectEdit=true);
    await composer.locator('button').click();
    assert.equal(await composer.locator('textarea').inputValue(),'Исправление');
    await page.evaluate(()=>window.rejectEdit=false);
    await composer.locator('button').click();
    await page.waitForFunction(()=>document.querySelector('.cr-journal-entry p').textContent==='Исправление');
    assert.equal(await composer.locator('textarea').inputValue(),'Отдельный черновик');
    assert.equal(await page.evaluate(()=>data.length),1);
    await page.locator('.cr-note-menu summary').click();
    await page.locator('[data-cr-edit]').click();
    await composer.locator('textarea').fill('Конфликт');
    await page.evaluate(()=>data[0].edit_revision++);
    await composer.locator('button').click();
    assert.equal(await composer.locator('textarea').inputValue(),'Конфликт');
    assert.equal(await composer.locator('button').isDisabled(),true);
    assert.equal(await page.evaluate(()=>data[0].body),'Исправление');
    await composer.locator('[data-cr-cancel]').click();
    await page.evaluate(()=>controller.setOrganization({id:'org1'}));
    await page.waitForSelector('[data-cr-upload]',{state:'attached'});
    await page.evaluate(()=>controller.setView('files'));
    await page.locator('[data-cr-panel="upload"]>summary').click();
    await page.locator('[name="file"]').setInputFiles({name:'Памятка.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\ntest')});
    await page.evaluate(()=>{controller.setOrganization({id:'org1'});controller.setClient(client);});
    assert.equal(await page.locator('[name="file"]').evaluate(el=>el.files.length),1,'refresh preserves selected file');
    await page.locator('[data-cr-upload] button').click();
    await page.waitForFunction(()=>document.querySelector('.cr-files').textContent.includes('Памятка.pdf'));
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='complete_minuta_client_file').length),1);
    assert.equal(await page.locator('#clientRecords > [data-cr-view="files"]:not([hidden])').count(),1,'files view is isolated');
    assert.equal(await page.locator('#clientRecords > [data-cr-view="files"] [data-cr-note]').count(),0,'files view does not repeat note controls');
    await page.evaluate(()=>{data[0].file_name='Очень_длинное_название_файла_без_пробелов_'.repeat(5)+'.pdf';controller.setClient(client);});
    const failures=[];
    for(const width of [320,390,760,1440]) {
      await page.setViewportSize({width,height:1100});
      for(const theme of ['sage','graphite','luxury']) {
        await page.evaluate(theme=>{document.body.dataset.providerTheme=theme;},theme);
        const violations=await page.evaluate(()=>{
          const result=[];
          for(const el of document.querySelectorAll('#clientRecords button,#clientRecords input,#clientRecords select,#clientRecords textarea,#clientRecords strong')){
            if(!el.getClientRects().length)continue;const r=el.getBoundingClientRect();
            if(r.left<0 || r.right>innerWidth+1)result.push('overflow '+el.tagName);
            if(el.tagName==='BUTTON' && r.height<44)result.push('small button');
          }
          return result;
        });failures.push(...violations.map(v=>`${width}/${theme}: ${v}`));
      }
    }
    assert.deepEqual(failures,[]);
    await page.setViewportSize({width:390,height:1100});
    await page.evaluate(()=>{document.body.dataset.providerTheme='sage';});
    const preview=path.join(os.tmpdir(),'minuta-client-records-preview.png');
    await page.screenshot({path:preview,fullPage:true});
    const cdp=await page.context().newCDPSession(page);
    const localDates=[];
    for(const timezoneId of ['UTC','Asia/Yekaterinburg','UTC']){
      await cdp.send('Emulation.setTimezoneOverride',{timezoneId});
      localDates.push(await page.evaluate(()=>{
        controller.setClient({...client,bookings:[{...client.bookings[0],at:'2026-01-02T23:05:00Z'}]});
        return ['note_booking','file_booking'].map(name=>document.querySelector('[name="'+name+'"]').options[1].text);
      }));
    }
    await cdp.send('Emulation.setTimezoneOverride',{timezoneId:''});
    await cdp.detach();
    for(const [index,labels] of localDates.entries()){
      for(const label of labels)assert.match(label,index===1?/3 янв.*04:05/:/2 янв.*23:05/);
    }
    const timeline=await page.evaluate(()=>{
      const bookings=Array.from({length:21},(_,i)=>({...client.bookings[0],
        id:'aaaaaaaa-aaaa-4aaa-8aaa-'+String(i).padStart(12,'0'),
        at:new Date(Date.UTC(2025,0,i+1)).toISOString(),title:i===0?'<i>test</i>':'Visit '+i}));
      controller.setClient({...client,bookings});controller.setView('history');
      const events=()=>Array.from(document.querySelectorAll('.cr-view[data-cr-view="history"] .cr-event'));
      const first=events()[0],upload=document.querySelector('[data-cr-upload] select');
      const more=()=>document.querySelector('[data-cr-history-more]');
      const counts=[events().length];
      const before=calls.length;
      more().click();counts.push(events().length);more().click();counts.push(events().length);
      const result={counts,first:first===events()[0],select:upload===document.querySelector('[data-cr-upload] select'),
        done:!more(),calls:calls.length-before,latest:events()[0].querySelector('strong').textContent,
        last:events().at(-1).querySelector('strong').textContent,safe:!events().at(-1).querySelector('i')};
      controller.setClient(client);controller.setView('files');
      return result;
    });
    assert.deepEqual(timeline,{counts:[8,20,21],first:true,select:true,done:true,calls:0,
      latest:'Visit 20',last:'<i>test</i>',safe:true});
    const originalRpc=await page.evaluateHandle(()=>db.rpc);
    const checks=await page.evaluate(async()=>{
      const one=s=>document.querySelector(s);
      const upload=()=>one('[data-cr-upload]');
      const done=async()=>{
        for(let i=0;i<50;i++) {
          if(one('#clientRecords').getAttribute('aria-busy')!=='true')return;
          await new Promise(ok=>setTimeout(ok,10));
        }
        throw new Error('stuck busy');
      };
      const selected=tag=>{
        const files=new DataTransfer();
        files.items.add(new File(['%PDF-'+tag],'same.pdf',{type:'application/pdf',lastModified:123}));
        upload().elements.file.files=files.files;
      };
      const bodies=[];
      db.storage.from=()=>({upload:async(path,blob)=>{
        bodies.push(await blob.text());
        return bodies.length===1?{error:{message:'offline'}}:{data:{}};
      }});
      selected('A');upload().requestSubmit();await done();
      selected('B');upload().requestSubmit();await done();
      selected('C');
      const booking=client.bookings[0].id;
      upload().elements.file_booking.value=booking;
      one('[data-cr-note]').elements.note_booking.value=booking;
      one('[data-cr-note]').elements.note.value='Draft';
      controller.setClient({...client,bookings:[]});
      const draft=one('[data-cr-note]').elements.note.value;
      const invalid=!upload().checkValidity()&&!one('[data-cr-note]').checkValidity();
      const retained=await upload().elements.file.files[0].text();
      const before=calls.length;
      upload().requestSubmit();one('[data-cr-note]').requestSubmit();await done();
      const blocked=calls.length===before;
      const field=upload().elements.file_booking;
      field.value='';field.dispatchEvent(new Event('change',{bubbles:true}));
      const unlinked=upload().checkValidity();
      const cleared=[];
      for(const response of [{data:{enabled:false,entries:[]}},{error:{code:'42501'}}]){
        db.rpc=async(name,p)=>p.p_offset?response:{data:{enabled:true,entries:Array.from({length:31},(_,i)=>({
          id:String(i),kind:i===1?'note':'file',file_name:'private.pdf',body:'private note',byte_size:10
        }))}};
        controller.setOrganization({id:'org-'+cleared.length});controller.setClient(client);
        await new Promise(ok=>setTimeout(ok,0));
        if(!one('.cr-file'))throw new Error('no initial page');
        one('[data-cr-view="files"] [data-cr-more]').click();
        await new Promise(ok=>setTimeout(ok,0));
        cleared.push(!one('.cr-file')&&!one('[data-cr-upload]')&&!one('#clientRecords').textContent.includes('private note'));
      }
      const attempts=[], offsets=[], committed=new Set();
      const org={id:'same',current_role:'admin'};
      const tick=()=>new Promise(ok=>setTimeout(ok,0));
      let release, completes=0, loseNote=false;
      db.rpc=async(name,p)=>{
        if(name==='get_minuta_client_records'){
          offsets.push(p.p_offset);
          const entries=org.current_role==='admin'?Array.from({length:31},(_,i)=>({
            id:String(i+p.p_offset),kind:'file',file_name:'restricted.pdf',byte_size:10
          })):[];
          if(p.p_offset)await new Promise(ok=>{release=ok;});
          return {data:{enabled:true,entries}};
        }
        if(name==='complete_minuta_client_file'){
          completes++;committed.add(p.p_id);return {error:{message:'offline'}};
        }
        attempts.push(p.p_id);
        const ready=committed.has(p.p_id);
        if(p.p_kind==='note'){
          committed.add(p.p_id);
          if(loseNote){loseNote=false;return {error:{message:'offline'}};}
        }
        return {data:{id:p.p_id,ready,object_path:'synthetic'}};
      };
      controller.setOrganization(org);controller.setClient(client);await tick();
      db.storage.from=()=>({upload:async()=>({data:{}})});
      const note=async text=>{
        const form=one('[data-cr-note]');form.elements.note.value=text;form.requestSubmit();await done();
      };
      selected('D');upload().elements.file_booking.value=booking;upload().requestSubmit();await done();
      await note('one');upload().requestSubmit();await done();
      loseNote=true;await note('two');selected('E');upload().requestSubmit();await done();await note('two');
      const stable=attempts.length===6 && attempts[0]===attempts[2] && attempts[3]===attempts[5] && completes===2;
      offsets.length=0;
      one('[data-cr-view="files"] [data-cr-more]').click();
      org.current_role='specialist';controller.setOrganization(org);
      const immediate=!one('.cr-file')&&!one('[data-cr-upload]');
      release();await tick();
      const scoped=immediate&&!one('.cr-file')&&Boolean(upload())&&upload().elements.file.files.length===0;
      return {bodies,draft,invalid,retained,blocked,unlinked,cleared,stable,scoped,offsets};
    });
    assert.deepEqual(checks,{bodies:['%PDF-A','%PDF-B'],draft:'Draft',invalid:true,retained:'%PDF-C',blocked:true,unlinked:true,cleared:[true,true],stable:true,scoped:true,offsets:[30,0]});
    await page.evaluate(rpc=>{db.rpc=rpc;},originalRpc);
    await originalRpc.dispose();
    // Delayed reads cannot repopulate a signed-out user's DOM.
    await page.evaluate(()=>{controller.setClient({...client,phone:'79999999992'});ctx.sessionGeneration++;controller.reset();});
    await page.waitForTimeout(180);
    assert.equal(await page.locator('#clientRecords').innerText(),'');
    assert.deepEqual(errors,[]);
    console.log('Client records: isolated views, note retry, XSS escaping, draft preservation, file upload, session isolation and 12 responsive/theme cases passed. Preview: '+preview);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
