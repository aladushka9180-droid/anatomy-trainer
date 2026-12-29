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
