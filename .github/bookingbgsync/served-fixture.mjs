import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const args=['--disable-background-networking','--disable-component-update','--disable-sync','--disable-quic','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>;127.0.0.1'];
const test=resolve('minuta-online-booking/tests/provider-sections-soft-browser-test.mjs');
const original=readFileSync(test,'utf8');
const read=original.replaceAll("import.meta.url",JSON.stringify(pathToFileURL(test).href))
   .replace('chromium.launch({','chromium.launch({args:'+JSON.stringify(args)+',')
   .replace('await browser.close()', 'await browser.close();assert.equal(browser.isConnected(),false)');
const show='  await native.evaluate(()=>window.__sectionsNative.show());';
const click='  await native.locator(\'.provider-mobile-nav [data-provider-view="more"]\').click();';
assert(read.includes(show)&&read.includes(click));
const marks=`  const before=await native.evaluate(()=>{
  const state=()=>({ready:document.documentElement.classList.contains('provider-ready'),auth:!document.querySelector('#authCard').hidden,board:!document.querySelector('#dashboard').hidden,error:!document.querySelector('#loginError').hidden});
  window.__stamp=[state()];const mo=new MutationObserver(()=>window.__stamp.push(state()));
  for (const n of ['#authCard','#dashboard'])mo.observe(document.querySelector(n),{attributeFilter:['hidden']});
  window.__sectionsNative.show();return window.__stamp[0];
 });`;
const probe=`  await native.waitForFunction(()=>!document.querySelector('#authCard').hidden || (document.readyState==='complete' && document.querySelector('.provider-mobile-nav [data-provider-view=more]').offsetWidth>0));
  console.log('BOOT ORDER',JSON.stringify(await native.evaluate(()=>window.__stamp)));
  console.log('ORIGINAL VISIBILITY',await native.locator('.provider-mobile-nav [data-provider-view="more"]').isVisible());
  await native.close();`;
const check=read.replace(show,marks);const a=check.indexOf(click);
const isolate=check.slice(0,a)+probe+check.slice(check.lastIndexOf('} finally {'));
const patched=read.replace(show,"  await native.waitForFunction(()=>document.documentElement.classList.contains('provider-ready') &&\n    !document.querySelector('#authCard').hidden && document.querySelector('#dashboard').hidden);\n  assert.ok(await native.locator('#loginForm').isVisible(), 'Empty profile has reached sign-in');\n  assert.ok(await native.locator('#loginError').isHidden(), 'Session startup finished without an error');\n"+show);
for(const [kind,src] of [['timing',isolate],['after',patched]]){
 console.log('PHASE',kind);
 try{await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'))}
 catch(error){console.log(kind,error.name,String(error.message).split('data:')[0].slice(0,320));process.exit(1)}
 console.log('CLOSED',kind);
}
