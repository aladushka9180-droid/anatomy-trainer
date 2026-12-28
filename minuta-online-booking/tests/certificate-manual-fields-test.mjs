// Run with node --experimental-vm-modules. No browser, network or persistent storage.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {Script} from 'node:vm';
import {setImmediate as settle} from 'node:timers/promises';
const {JSDOM}=createRequire(process.env.MINUTA_JSDOM_PACKAGE || import.meta.url)('jsdom');
const renderer=createRequire(import.meta.url)('../certificate-renderer.js');
const source=readFileSync(new URL('../certificate-designer.js',import.meta.url),'utf8');
const studio=await import('data:text/javascript,'+encodeURIComponent(`
  export function openStudio({host,layout,apply}) {
    const edit=host.ownerDocument.createElement('button');
    edit.type='button';
    edit.onclick=()=>apply({...layout(),date:{...layout().date,bold:true}});
    host.replaceChildren(edit);
    return {sync(){}};
  }
`));
const dom=new JSDOM('<section id="certificateDesignerPanel"></section>',{url:'https://example.invalid/',runScripts:'outside-only'});
const w=dom.window, root=w.document.querySelector('section');
const field=key=>root.querySelector('[data-'+key+']');
const value=key=>field(key).value;
const input=(key,next)=>{
  field(key).value=next;
  field(key).dispatchEvent(new w.Event(key==='number-mode'?'change':'input',{bubbles:true}));
};
Object.defineProperty(w.document,'currentScript',{value:{src:'https://example.invalid/certificate-designer.js'}});
w.HTMLDialogElement.prototype.close=()=>{};
w.structuredClone=structuredClone;
w.MinutaCertificateRenderer={...renderer,loadImage:async()=>({width:700,height:990}),renderPreview:()=>{},render:()=>{}};
new Script(source,{importModuleDynamically:async()=>studio}).runInContext(dom.getInternalVMContext());
let draft;
const template={id:'layout',name:'Test',layout:renderer.fields,image_data:'test',font_files:{}};
const workspace=async org=>({organization_id:org,current_role:'owner',templates:[template],services:[],next_number:'38'});
const repository={
  workspace,
  template:async org=>({organization_id:org,template}),
  history:async org=>({organization_id:org,records:[],expiring_count:0}),
  saveDraft:async(org,id,body,expected,revision)=>{
    draft={organization_id:org,id,revision,body,updated_at:'2026-12-28T15:00:00Z'};
    return draft;
  },
  drafts:async org=>({organization_id:org,drafts:draft?[draft]:[]}),
  draft:async()=>draft
};
const ctl=w.MinutaCertificateDesigner.createController({root,repository,getCurrentUser:()=>({id:'demo'})});
// The provider shell inserts a separate empty-state trigger before the preview.
const trigger=w.document.createElement('button');
trigger.type='button';
trigger.className='pro-select-trigger';
trigger.dataset.empty='true';
trigger.textContent='Выберите услугу';
field('service').after(trigger);
const reset=async(org='org')=>{
  repository.workspace=workspace;
  await ctl.setOrganization(null);
  await ctl.setOrganization({id:org});
  assert.equal(field('canvas').hidden,false);
  assert.equal(field('certificate-empty').hidden,true);
  assert.equal(trigger.hidden,false);
  assert.equal(trigger.textContent,'Выберите услугу');
};
const resume=async()=>{
  await reset();
  root.querySelector('[data-tab=drafts]').click();
  await settle();
  field('drafts').querySelector('button').click();
  await settle();
};
const assertManual=()=>{
  assert.equal(value('number-mode'),'manual');
  assert.equal(value('number'),'A-45');
  assert.equal(field('number').readOnly,false);
  assert.equal(field('number').disabled,false);
};
try {
  await reset();
  input('number','A-45');
  field('options').open=true;
  input('expiry','2027-12-31');
  field('options').open=false;
  field('save-draft').click();
  await settle();
  assert.equal(draft.body.form.date,'');
  for(const fromDraft of [false,true]){
    if(fromDraft)await resume();
    assertManual();
    for (const fail of ['reject','empty','spaces']){
      repository.workspace=async org=>{
        if(fail==='reject')throw Error('unavailable');
        return {...await workspace(org),next_number:fail==='empty'?'':'   '};
      };
      input('number-mode','auto');
      await settle();
      assertManual();
      assert.equal(field('error').hidden,false);
    }
    input('date','2027-01-01');
    assert.equal(value('expiry'),'2027-12-31');
    input('date','');
    assert.equal(value('expiry'),'2027-12-31');
    input('date','2027-01-01');
    field('design').querySelector('button').click();
    await settle();
    assert.equal(field('studio-save').hidden,false);
    assert.equal(value('date'),'2027-01-01');
    assert.equal(value('expiry'),'2027-12-31');
  }
  delete draft.body.manual_expiry;
  await resume();
  input('date','2027-01-01');
  assert.equal(value('expiry'),'2027-12-31');
  input('expiry','');
  input('date','2027-01-02');
  assert.equal(value('expiry'),'2027-07-02');
  field('save-draft').click();await settle();
  await resume();
  input('date','2027-02-01');
  assert.equal(value('expiry'),'2027-08-01');
  input('number-mode','auto');await settle();
  assert.equal(value('number'),'38');
  input('number-mode','manual');await settle();
  assert.equal(value('number'),'');
  for(const success of [true,false]){
    input('number','A-45');
    let finish;
    repository.workspace=()=>new Promise((resolve,reject)=>{
      finish=()=>success?resolve(workspace('org')):reject(Error('unavailable'));
    });
    input('number-mode','auto');
    await reset('other');
    input('number','B-12');await settle();
    finish();await settle();
    assert.equal(value('number'),'B-12');
    assert.equal(field('error').hidden,true);
    await reset();
  }
  // Invalidate the scope between the failed request's preview and its error handler.
  input('number','A-45');await settle();
  repository.workspace=async()=>{throw Error('unavailable')};
  let switched=false;
  w.MinutaCertificateRenderer.renderPreview=()=>{
    queueMicrotask(()=>{ switched=true;void ctl.setOrganization(null); });
  };
  input('number-mode','auto');await settle();
  assert.equal(switched,true);
  assert.equal(field('error').hidden,true);
  assert.equal(value('number'),'');
  console.log('PASS: manual number, failed/empty auto, explicit expiry, new and legacy drafts, Studio apply callback, automatic expiry, stale success and failure');
} finally { w.close(); }
