// Reuse the existing pure finance DOM port (SHA256 5c3e76de2089992ee78866cfcd48181c1418b6d5d134683567343d6c3251c681).
// Only fake adapter preparation/read outcomes vary; no real storage, RPC or browser.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../finance-center.js'),'utf8');
'use strict';
// Narrow in-memory DOM port for one finance dialog lifecycle case, not a renderer.
const vm=require('node:vm');
const clone=value=>JSON.parse(JSON.stringify(value));
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function createFixture(fixture){
 const mutations=[],timers=new Map(),reads=[],updates=[],notices=[];
 const updateGate=deferred(),refreshGate=deferred();
 const counts={forbidden:0,creates:0,preparations:0,blockedClicks:0,submitEvents:0,uuid:0};
 let document,serial=0,timerId=0,closed=false;
 const dataKey=key=>'data-'+String(key).replace(/[A-Z]/g,c=>'-'+c.toLowerCase());
 const decode=s=>s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'",'&nbsp;':'\u00a0'}[x]));
 function simple(node,selector){
  const negative=[...selector.matchAll(/:not\(([^()]*)\)/g)].map(m=>m[1]);
  let rest=selector.replace(/:not\([^()]*\)/g,'');
  if(negative.some(s=>simple(node,s)))return false;
  const attributes=[...rest.matchAll(/\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]/g)];
  rest=rest.replace(/\[[^\]]*\]/g,'');
  for(const row of attributes){const value=row[2]??row[3]??row[4];if(node.getAttribute(row[1])===null||(value!==undefined&&node.getAttribute(row[1])!==value))return false;}
  const id=rest.match(/#([\w-]+)/)?.[1];if(id&&node.id!==id)return false;
  for(const row of rest.matchAll(/\.([\w-]+)/g))if(!node.className.split(/\s+/).includes(row[1]))return false;
  const tag=rest.match(/^[\w-]+/)?.[0];
  if(tag&&node.tagName!==tag.toUpperCase())return false;
  if(/[^\w.#*-]/.test(rest))throw new Error('FIXTURE_SELECTOR_UNSUPPORTED');
  return true;
 }
 function matches(node,selector){return selector.split(',').some(row=>{
  const pieces=row.trim().split(/\s+/);if(!simple(node,pieces.pop()))return false;
  let parent=node.parentElement;while(pieces.length){const wanted=pieces.pop();while(parent&&!simple(parent,wanted))parent=parent.parentElement;if(!parent)return false;parent=parent.parentElement;}return true;
 });}
 class Element {
  getBoundingClientRect(){return {height:0};}
  constructor(tag){this.uid=++serial;this.tagName=String(tag).toUpperCase();this.parentElement=null;this.children=[];this.attrs=new Map();this.listeners=new Map();this.ownText='';this.rawHtml='';this._value=undefined;this.style={setProperty:(key,value)=>{this.style[key]=String(value);}};
   this.dataset=new Proxy({},{get:(_,key)=>this.getAttribute(dataKey(key))??undefined,set:(_,key,value)=>{this.setAttribute(dataKey(key),value);return true;}});
   this.classList={add:(...names)=>{this.className=[...new Set(this.className.split(/\s+/).filter(Boolean).concat(names))].join(' ');},remove:(...names)=>{this.className=this.className.split(/\s+/).filter(x=>!names.includes(x)).join(' ');},toggle:(name,force)=>{const has=this.className.split(/\s+/).includes(name),next=force===undefined?!has:!!force;next?this.classList.add(name):this.classList.remove(name);return next;},contains:name=>this.className.split(/\s+/).includes(name)};
  }
  note(key){mutations.push({uid:this.uid,key,tag:this.tagName,role:this.getAttribute('data-finance-submit')!==null?'submit':this.getAttribute('data-finance-close')!==null?'close':this.getAttribute('data-finance-cancel')!==null?'cancel':null,text:key==='textContent'?this.textContent:null});}
  get id(){return this.getAttribute('id')||'';}set id(v){this.setAttribute('id',v);}
  get className(){return this.getAttribute('class')||'';}set className(v){this.setAttribute('class',v);}
  get name(){return this.getAttribute('name')||'';}set name(v){this.setAttribute('name',v);}
  get type(){return this.getAttribute('type')||(this.tagName==='BUTTON'?'submit':'text');}set type(v){this.setAttribute('type',v);}
  get disabled(){return this.attrs.has('disabled');}set disabled(v){v?this.attrs.set('disabled',''):this.attrs.delete('disabled');this.note('disabled');}
  get hidden(){return this.attrs.has('hidden');}set hidden(v){v?this.attrs.set('hidden',''):this.attrs.delete('hidden');this.note('hidden');}
  get open(){return this.attrs.has('open');}set open(v){v?this.attrs.set('open',''):this.attrs.delete('open');this.note('open');}
  get options(){return this.querySelectorAll('option');}
  get value(){if(this.tagName==='SELECT')return this._value===undefined?(this.options.find(n=>n.attrs.has('selected'))||this.options[0])?.value||'':this._value;return this._value===undefined?this.getAttribute('value')||'':this._value;}
  set value(v){this._value=String(v);if(this.tagName==='SELECT'&&!this.options.some(n=>n.value===this._value))this._value='';this.note('value');}
  get selectedOptions(){return this.tagName==='SELECT'?this.options.filter(n=>n.value===this.value).slice(0,1):[];}
  get elements(){return Object.fromEntries(this.querySelectorAll('input,select,textarea').filter(n=>n.name).map(n=>[n.name,n]));}
  get isConnected(){return this===document.body||!!this.parentElement?.isConnected;}
  get textContent(){return this.ownText+this.children.map(n=>n.textContent).join('');}
  set textContent(v){this.replaceChildren();this.ownText=String(v??'');this.note('textContent');}
  get innerHTML(){return this.rawHtml;}
  set innerHTML(v){this.replaceChildren();this.rawHtml=String(v);parse(this,this.rawHtml);}
  getAttribute(key){return this.attrs.has(key)?this.attrs.get(key):null;}
  setAttribute(key,value){this.attrs.set(key,String(value));this.note('attribute:'+key);}
  removeAttribute(key){this.attrs.delete(key);this.note('attribute:'+key);}
  append(...nodes){for(const node of nodes){node.remove();node.parentElement=this;this.children.push(node);}}
  prepend(...nodes){for(const node of [...nodes].reverse()){node.remove();node.parentElement=this;this.children.unshift(node);}}
  before(node){if(!this.parentElement)return;node.remove();const list=this.parentElement.children;node.parentElement=this.parentElement;list.splice(list.indexOf(this),0,node);}
  remove(){if(this.parentElement){this.parentElement.children=this.parentElement.children.filter(n=>n!==this);this.parentElement=null;}}
  replaceChildren(...nodes){for(const node of [...this.children])node.remove();this.ownText='';if(this.tagName==='SELECT')this._value=undefined;this.append(...nodes);}
  matches(selector){return matches(this,selector);}
  closest(selector){for(let n=this;n;n=n.parentElement)if(n.matches(selector))return n;return null;}
  contains(node){for(let n=node;n;n=n.parentElement)if(n===this)return true;return false;}
  querySelectorAll(selector){const found=[];const walk=n=>{for(const child of n.children){if(child.matches(selector))found.push(child);walk(child);}};walk(this);return found;}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  addEventListener(type,callback){const list=this.listeners.get(type)||[];list.push(callback);this.listeners.set(type,list);}
  removeEventListener(type,callback){this.listeners.set(type,(this.listeners.get(type)||[]).filter(fn=>fn!==callback));}
  dispatchEvent(event){if(!event.target)event.target=this;for(const callback of [...(this.listeners.get(event.type)||[])])callback(event);if(event.bubbles&&!event.stopped)this.parentElement?.dispatchEvent(event);return !event.defaultPrevented;}
  getClientRects(){return visible(this)?[{}]:[];}
  focus(){document.activeElement=this;}
  showModal(){if(!this.isConnected)throw new Error('FIXTURE_DIALOG_DISCONNECTED');if(this.open)return;this.open=true;document.modals.push(this);}
  close(){if(!this.open)return;this.open=false;document.modals=document.modals.filter(n=>n!==this);this.dispatchEvent(event('close',false));}
  reset(){for(const node of this.querySelectorAll('input,textarea'))node.value=node.getAttribute('value')||'';for(const node of this.querySelectorAll('select')){node._value=undefined;node.note('value');}}
  reportValidity(){return this.querySelectorAll('input,select,textarea').every(n=>n.disabled||!n.attrs.has('required')||!!n.value);}
 }
 function parse(parent,html){
  if(html.length>160000||/<script\b/i.test(html)||/\son[a-z]+\s*=/i.test(html))throw new Error('FIXTURE_HTML_UNSUPPORTED');
  const stack=[parent],voidTags=new Set(['INPUT','BR','HR','IMG','META','LINK','AREA','SOURCE','WBR']);
  for(const part of html.match(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g)||[]){
   if(part.startsWith('<!--'))continue;
   if(part.startsWith('</')){if(stack.length>1)stack.pop();continue;}
   if(part.startsWith('<')){const tag=part.match(/^<([\w-]+)/)?.[1];if(!tag)throw new Error('FIXTURE_HTML_TOKEN');const node=new Element(tag);const attrs=part.slice(tag.length+1).replace(/\/?\s*>$/,'');for(const row of attrs.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g))node.setAttribute(row[1],decode(row[2]??row[3]??row[4]??''));stack.at(-1).append(node);if(!voidTags.has(node.tagName)&&!part.endsWith('/>'))stack.push(node);
   }else stack.at(-1).ownText+=decode(part);
  }
 }
 document={activeElement:null,modals:[],createElement:tag=>new Element(tag),createElementNS:(namespace,tag)=>{const n=new Element(tag);n.namespaceURI=namespace;return n;}};
 document.body=new Element('body');document.querySelector=selector=>document.body.querySelector(selector);
 const root=new Element('div');root.id='fictionalFinanceRoot';document.body.append(root);
 function visible(node){for(let n=node;n;n=n.parentElement)if(n.hidden||n.attrs.has('inert')||(n.tagName==='DIALOG'&&!n.open))return false;return node.isConnected;}
 const userReachable=node=>visible(node)&&(!document.modals.length||document.modals.at(-1).contains(node));
 function event(type,bubbles=true){return {type,bubbles,target:null,defaultPrevented:false,stopped:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;}};}
 const poison=()=>{counts.forbidden++;throw new Error('FIXTURE_REAL_CAPABILITY_REFUSED');};
 class MemoryFormData{constructor(form){this.values=new Map(form.querySelectorAll('input,select,textarea').filter(n=>n.name&&!n.disabled).map(n=>[n.name,n.value]));}get(name){return this.values.get(name)??null;}}
 class FixedDate extends Date{constructor(...args){super(...(args.length?args:[fixture.today+'T12:00:00Z']));}static now(){return Date.parse(fixture.today+'T12:00:00Z');}}
 const sandbox={getComputedStyle:()=>({boxSizing:"border-box"}),Element,document,AbortController,FormData:MemoryFormData,Date:FixedDate,Intl,crypto:{randomUUID:()=>{counts.uuid++;if(counts.uuid!==1)throw new Error('FIXTURE_UUID_OVERFLOW');return fixture.requestId;}},
  fetch:poison,XMLHttpRequest:poison,WebSocket:poison,localStorage:{getItem:poison,setItem:poison},sessionStorage:{getItem:poison,setItem:poison},indexedDB:{open:poison},
  setTimeout:(fn,delay)=>{const id=++timerId;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id),requestAnimationFrame:poison};sandbox.window=sandbox;
 const adapter={
  readDashboard(query){reads.push({period:query.period,masterId:query.masterId,signal:query.signal});if(reads.length===1)return Promise.resolve(clone(fixture.dashboard));if(reads.length===2)return refreshGate.promise;throw new Error('FIXTURE_UNEXPECTED_READ');},
  updateExpense(payload){updates.push(clone(payload));if(updates.length!==1)throw new Error('FIXTURE_SECOND_UPDATE');return updateGate.promise;},
  createExpense(){counts.creates++;throw new Error('FIXTURE_B_SAVE_FORBIDDEN');},
  prepareExpense(){counts.preparations++;throw new Error('FIXTURE_UNEXPECTED_PREPARATION');}
 };
 const ports={root,document,sandbox,adapter,counts,reads,updates,notices,mutations,timers,updateGate,refreshGate,
  async flush(){for(let i=0;i<80;i++)await Promise.resolve();},
  async wait(predicate){for(let i=0;i<100;i++){if(predicate())return;await Promise.resolve();}throw new Error('FIXTURE_PHASE_UNREACHED');},
  select(selector){const n=document.querySelector(selector);if(!n)throw new Error('FIXTURE_SELECTOR_MISSING:'+selector);return n;},
  async userInput(node,value){if(node.disabled||!userReachable(node))throw new Error('FIXTURE_INPUT_NOT_USER_REACHABLE');node.value=value;node.dispatchEvent(event('input'));await ports.flush();},
  async userClick(node){if(node.disabled||!userReachable(node)){counts.blockedClicks++;return false;}const clicked=event('click');node.dispatchEvent(clicked);if(!clicked.defaultPrevented&&node.tagName==='BUTTON'&&node.type==='submit'){const form=node.closest('form');if(form&&form.reportValidity()){counts.submitEvents++;const submitted=event('submit');submitted.submitter=node;form.dispatchEvent(submitted);}}await ports.flush();return true;},
  install(source){if(ports.controller)throw new Error('FIXTURE_FACTORY_REINSTALL');vm.runInContext(source,vm.createContext(sandbox),{filename:'pinned-finance-center.js',timeout:1000});if(typeof sandbox.MinutaFinanceCenter?.init!=='function')throw new Error('FIXTURE_FACTORY_ABI');ports.controller=sandbox.MinutaFinanceCenter.init({root,adapter,initialScope:clone(fixture.scope),today:()=>fixture.today,onNotice:value=>notices.push(String(value))});return ports.controller;},
  cleanup(){if(closed)return;ports.controller?.destroy();closed=true;}
 };
 return ports;
}


function dashboard(label='Synthetic A',period='custom',ready=false){return{
 available:true,financeEnabled:true,resultReliable:true,organizationId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',today:'2030-10-16',timezone:'UTC',periodLabel:label,dateBasis:'operations',bounds:{start:'2030-10-01',end:'2030-10-31'},summary:{receivedMinor:0,expenseMinor:0},movement:[],expenseCategories:[],operations:[],goods:{known:true,quantity:0,amountMinor:0},
 expenseDirectory:ready?[{id:'synthetic-category',name:'Synthetic category'}]:[],paymentAccounts:ready?[{id:'synthetic-cash',name:'Synthetic cash'}]:[],permissions:{canAddExpense:true,canEditExpense:false},
 filters:{periods:[{value:'custom',label:'Synthetic custom'},{value:'day',label:'Synthetic day'}],masters:[{value:'',label:'Synthetic team'}],selectedPeriod:period,selectedMaster:''}
};}
async function mount(){
 const fixture={today:'2030-10-16',requestId:'55555555-5555-4555-8555-555555555555',scope:{period:'custom',masterId:'',bounds:{start:'2030-10-01',end:'2030-10-31'}},dashboard:dashboard()};
 const p=createFixture(fixture),gates=[];
 p.adapter.prepareExpense=()=>{p.counts.preparations++;const gate=deferred();gates.push(gate);return gate.promise};
 const analytics=p.document.createElement('div');analytics.id='analyticsView';analytics.dataset.reportTab='overview';p.document.body.append(analytics);analytics.append(p.root);
 const controller=p.install(source);await controller.ready;
 p.gates=gates;
 p.switchScope=async(ready=false)=>{p.adapter.readDashboard=query=>{p.reads.push({period:query.period,masterId:query.masterId});return Promise.resolve(dashboard('Synthetic B','day',ready))};await controller.setScope({period:'day',masterId:'',bounds:{start:'2030-10-16',end:'2030-10-16'}})};
 p.add=()=>p.userClick(p.select('[data-finance-overview-add]'));
 return p;
}
function noWrites(p){assert.equal(p.counts.creates,0);assert.equal(p.updates.length,0);assert.equal(p.counts.forbidden,0);assert.equal(p.counts.submitEvents,0)}

test('double overview add during preparation cannot reset an opened unsaved draft',async()=>{
 const p=await mount();try{
  assert.equal(await p.add(),true);assert.equal(await p.add(),true);
  p.gates[0].resolve({dashboard:dashboard('Synthetic A','custom',true)});await p.flush();
  const form=p.select('[data-finance-form]');await p.userInput(form.elements.note,'Synthetic unsaved draft');
  for(const gate of p.gates.slice(1))gate.resolve({dashboard:dashboard('Synthetic A','custom',true)});await p.flush();
  assert.equal(form.elements.note.value,'Synthetic unsaved draft');assert.equal(p.counts.preparations,1);assert.equal(p.select('[data-finance-dialog]').open,true);noWrites(p);
 }finally{p.cleanup()}
});

test('old preparation cannot render financial data into a newer period',async()=>{
 const p=await mount();try{
  await p.add();await p.switchScope(true);assert.equal(p.select('[data-finance-period-label]').textContent,'Synthetic B');
  p.gates[0].resolve({dashboard:dashboard('Synthetic A','custom',true)});await p.flush();
  assert.equal(p.select('[data-finance-period-label]').textContent,'Synthetic B');assert.equal(p.controller.getState().period,'day');assert.equal(p.select('[data-finance-dialog]').open,false);noWrites(p);
 }finally{p.cleanup()}
});

test('current rejection releases preparation; retry, cancel and explicit reopen stay available',async()=>{
 const p=await mount();try{
  await p.add();p.gates[0].reject({userMessage:'Synthetic preparation refused'});await p.flush();
  assert.match(p.select('[data-finance-status]').textContent,/Synthetic preparation refused/);assert.equal(p.select('[data-finance-add]').disabled,false);
  await p.add();p.gates[1].resolve({dashboard:dashboard('Synthetic A','custom',true)});await p.flush();
  assert.equal(p.select('[data-finance-dialog]').open,true);await p.userInput(p.select('[data-finance-form]').elements.note,'Synthetic cancelled draft');
  assert.equal(await p.userClick(p.select('[data-finance-cancel]')),true);assert.equal(p.select('[data-finance-dialog]').open,false);
  await p.add();assert.equal(p.select('[data-finance-dialog]').open,true);assert.equal(p.select('[data-finance-form]').elements.note.value,'');assert.equal(p.counts.preparations,2);noWrites(p);
 }finally{p.cleanup()}
});

test('old rejection cannot release newer scope preparation controls or status',async()=>{
 const p=await mount();try{
  await p.add();await p.switchScope(false);await p.add();assert.equal(p.counts.preparations,2);
  p.gates[0].reject({userMessage:'Synthetic stale error'});await p.flush();
  assert.match(p.select('[data-finance-status]').textContent,/Готовим справочники/);assert.equal(p.select('[data-finance-add]').disabled,true);
  p.gates[1].resolve({dashboard:dashboard('Synthetic B','day',true)});await p.flush();
  assert.equal(p.select('[data-finance-period-label]').textContent,'Synthetic B');assert.equal(p.select('[data-finance-dialog]').open,true);noWrites(p);
 }finally{p.cleanup()}
});


test('destroyed controller owns no late preparation render or control release',async()=>{
 const p=await mount();try{
  await p.add();p.cleanup();const mark=p.mutations.length;
  p.gates[0].resolve({dashboard:dashboard('Synthetic A','custom',true)});await p.flush();
  assert.equal(p.mutations.length,mark);noWrites(p);
 }finally{p.cleanup()}
});
