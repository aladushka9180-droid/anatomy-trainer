import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const root=new URL('../',import.meta.url), context=vm.createContext({window:{},Intl});
for(const name of ['provider-price-list.js','product-price-labels.js','product-price-labels-ui.js']) vm.runInContext(readFileSync(new URL(name,root),'utf8'),context);
function fixture(){
  let scope={organizationId:'orgA',userId:'actorA',generation:1},prints=0;
  let catalog=[{id:'one',name:'Товар',sku:'A'}];
  const nodes=[];
  function make(tag){
    const n={tag,children:[],listeners:{},attributes:{},value:'',style:{},hidden:false,
      append(...items){this.children.push(...items);for(const item of items)item.parent=this;},
      replaceChildren(...items){this.children=[];this.append(...items);this.value='';},
      setAttribute(k,v){this.attributes[k]=v;if(k==='value')this.value=v;},
      addEventListener(k,v){this.listeners[k]=v;},
      remove(){this.removed=true;},
      get options(){return this.children;},
      contentWindow:{print(){prints++;}}};
    if(tag==='select')Object.defineProperty(n,'value',{get(){return this.chosen??this.children[0]?.value??''},set(v){this.chosen=v||undefined}});
    nodes.push(n);return n;
  }
  const container=make('div');container.ownerDocument={createElement:make};
  const c=context.window.MinutaProductPriceLabelsUI.createController({container,getScope:()=>scope,getCatalog:()=>catalog,notify:()=>{}});
  const form=nodes.find(n=>n.tag==='form'),inputs=nodes.filter(n=>n.tag==='input'),print=nodes.find(n=>n.textContent==='Печать');
  return {c,nodes,form,inputs,print,scope:v=>scope=v,catalog:v=>catalog=v,prints:()=>prints,submit(){form.listeners.submit({preventDefault(){}})},frame:()=>nodes.filter(n=>n.tag==='iframe').at(-1)};
}
{
  const f=fixture();f.inputs[0].value='123.45';f.submit();const frame=f.frame();
  assert.ok(frame.srcdoc.includes('123,45 ₽'));assert.equal(f.print.disabled,true);
  frame.listeners.load();assert.equal(f.print.disabled,false);f.print.listeners.click();assert.equal(f.prints(),1);
  f.scope({organizationId:'orgB',userId:'actorA',generation:1});f.print.listeners.click();assert.equal(f.prints(),1);assert.equal(frame.removed,true);
}
{
  const f=fixture();f.inputs[0].value='123';f.submit();const stale=f.frame();
  f.form.listeners.input();stale.listeners.load();assert.equal(f.print.disabled,true);
  f.print.listeners.click();assert.equal(f.prints(),0);
}
{
  const f=fixture();f.inputs[0].value='1';f.submit();const frame=f.frame();
  f.scope({organizationId:'orgA',userId:'actorB',generation:2});frame.listeners.load();assert.equal(f.print.disabled,true);
  f.submit();assert.equal(f.inputs[0].value,'');assert.equal(frame.removed,true);assert.equal(f.prints(),0);
}
for(const value of ['', '1.001','-1','1e2']){
  const f=fixture();f.inputs[0].value=value;f.submit();assert.equal(f.frame(),undefined);assert.equal(f.print.disabled,true);
}
{
  const f=fixture();f.inputs[0].value='0';f.submit();f.frame().listeners.load();assert.equal(f.print.disabled,false);
  f.c.reset();f.print.listeners.click();assert.equal(f.prints(),0);assert.equal(f.inputs[0].value,'');
}
{
  const f=fixture();f.inputs[0].value='1';f.submit();const frame=f.frame();f.c.destroy();frame.listeners.load();f.print.listeners.click();assert.equal(f.prints(),0);
}
console.log('Product label preview, stale organization/session, edit and teardown checks PASS');
