import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8').replaceAll('\r\n','\n');
const provider=read('provider.js'),presets=read('service-presets.js');
function extract(source, name) {
  const start=source.indexOf('function '+name+'(');
  assert.ok(start>=0,name);
  const end=source.indexOf(name==='setCustomSaving'?'\n  }':'\n}',start);
  return (name==='setCustomSaving'?'':'async ')+source.slice(start,end+(name==='setCustomSaving'?4:2));
}
for (const point of ['insert','rejected insert','image','upload','card','duration','short name']) {
  test('late '+point+' cannot read, close or unlock another Studio',async()=>{
    let release,started;
    const signal=new Promise(r=>{started=r;});
    const events=[];
    const step=async(name,value)=>{
      events.push(name);
      if(name===point){started();await new Promise(r=>{release=r;});}
      return value;
    };
    const button={},form={dataset:{ownerId:'A'},reset(){events.push('reset');}};
    const ctx={
      currentUser:{id:'A'},sessionGeneration:1,
      $:id=>id==='#serviceForm'?form:{value:id==='#serviceDuration'?'1':id==='#servicePrice'?'35':'Sample',checked:true},
      requireWrites:()=>true,clearFormError(){},normalizePerMinuteDuration:()=>90,
      showFormError(){events.push('error');},serviceCreateErrorMessage:String,
      readServicePublicCardFields:()=>{events.push('read');return {highlights:[],file:true};},
      prepareServiceImage:()=>step('image',{}),createPortfolioPhotoId:()=>1,SERVICE_IMAGE_BUCKET:'images',
      serviceDurationDefaults:{},serviceScheduleNames:{},serviceScheduleNamesUpdatedAt:1,serviceScheduleNamesPending:false,
      persistLocalServiceScheduleNames(){},navigator:{onLine:true},
      db:{
        from:()=>({insert:()=>({select:()=>({single:()=>point==='rejected insert'?step(point,{error:'fail'}):step('insert',{data:{id:'service'}})})})}),
        storage:{from:()=>({upload:()=>step('upload',{})})},
        rpc:()=>step('card',{data:{saved:true}}),
        auth:{updateUser:({data})=>step(data.provider_service_duration_defaults?'duration':'short name',{data:{user:{id:'A'}}})}
      },
      window:{}
    };
    runInNewContext('let savingCustom=false;'+extract(presets,'setCustomSaving')+
      ';window.MinutaServicePresets={setCustomSaving,isCustomSaving:()=>!!savingCustom};'+
      ['addService','saveServiceForm','persistServiceWithPublicCard','saveServiceDefaultDuration','saveServiceScheduleName','syncServiceScheduleNames'].map(n=>extract(provider,n)).join('\n'),ctx);
    const pending=ctx.addService({preventDefault(){},target:form,submitter:button});
    await Promise.race([signal,pending.then(()=>assert.fail('did not reach '+point))]);
    const before=events.slice();
    ctx.sessionGeneration++;ctx.currentUser={id:'B'};form.dataset.ownerId='B';
    const api=ctx.window.MinutaServicePresets;
    api.setCustomSaving(false);
    const active=api.setCustomSaving(true);
    release();await pending;
    assert.equal(ctx.currentUser.id,'B');
    assert.equal(active(),true);
    assert.equal(button.disabled,true);
    assert.deepEqual(events,before);
  });
}


function photoLifecycleFixture() {
  const map=new Map(),files={edit:[{name:'selected.png'}],create:[{name:'other.png'}]},replies=[],revoked=[];
  for(const prefix of ['edit','create']) {
    for(const suffix of ['', 'Preview','PreviewImage','Remove'])map.set('#'+prefix+'ServicePhoto'+suffix,{isConnected:true,dataset:{},hidden:false,checked:false,removeAttribute(k){delete this[k];}});
    Object.defineProperties(map.get('#'+prefix+'ServicePhoto'),{files:{get:()=>files[prefix]},value:{set:value=>{assert.equal(value,'');files[prefix]=[];}}});
  }
  const ctx={currentUser:{id:'A'},sessionGeneration:7,$:id=>map.get(id),SERVICE_IMAGE_BUCKET:'fixture',
    URL:{revokeObjectURL:url=>revoked.push(url),createObjectURL:file=>'blob:'+file.name},
    db:{storage:{from:()=>({createSignedUrl:()=>new Promise(resolve=>replies.push(resolve))})}}};
  const functions=['sessionIsCurrent','bindServicePublicCardEditor','resetServicePublicCardPhotoPreview'].map(name=>{
    const start=provider.indexOf('function '+name+'('),end=provider.indexOf('\n}',start);
    assert(start>=0&&end>start,name);return provider.slice(start,end+2);
  }).join('\n');
  runInNewContext(functions,ctx);
  return {ctx,map,files,replies,revoked,image:map.get('#editServicePhotoPreviewImage'),input:map.get('#editServicePhoto')};
}
const photoTick=()=>new Promise(resolve=>setImmediate(resolve));
test('closing a photo editor clears only its connected FileList and cancels the late preview',async()=>{
  const f=photoLifecycleFixture();f.ctx.bindServicePublicCardEditor('edit',{photo_storage_path:'saved'});f.input.onchange();
  f.ctx.resetServicePublicCardPhotoPreview('edit');f.ctx.resetServicePublicCardPhotoPreview('edit');
  f.replies[0]({data:{signedUrl:'late'}});await photoTick();
  assert.equal(f.input.isConnected,true);assert.equal(f.files.edit.length,0);assert.equal(f.files.create.length,1);
  assert.equal(f.image.src,undefined);assert.equal(f.image.dataset.objectUrl,undefined);assert.deepEqual(f.revoked,['blob:selected.png']);
  assert.equal(f.map.get('#editServicePhotoPreview').hidden,true);
});
test('a new photo binding wins over the older response while local selection and undo remain usable',async()=>{
  const f=photoLifecycleFixture();f.ctx.bindServicePublicCardEditor('edit',{photo_storage_path:'old'});
  f.ctx.resetServicePublicCardPhotoPreview('edit');f.ctx.bindServicePublicCardEditor('edit',{photo_storage_path:'new'});
  f.replies[1]({data:{signedUrl:'new'}});await photoTick();f.replies[0]({data:{signedUrl:'old'}});await photoTick();assert.equal(f.image.src,'new');
  f.files.edit=[{name:'current.png'}];f.input.onchange();const remove=f.map.get('#editServicePhotoRemove');remove.checked=true;remove.onchange();
  assert.equal(f.map.get('#editServicePhotoPreview').hidden,true);remove.checked=false;remove.onchange();
  assert.equal(f.image.src,'blob:current.png');assert.equal(f.files.edit.length,1);
});
for(const changed of ['owner','generation','detached'])test('a delayed photo URL is ignored after '+changed,async()=>{
  const f=photoLifecycleFixture();f.ctx.bindServicePublicCardEditor('edit',{photo_storage_path:'saved'});
  if(changed==='owner')f.ctx.currentUser={id:'B'};else if(changed==='generation')f.ctx.sessionGeneration++;else f.image.isConnected=false;
  f.replies[0]({data:{signedUrl:'stale'}});await photoTick();assert.equal(f.image.src,undefined);
});
