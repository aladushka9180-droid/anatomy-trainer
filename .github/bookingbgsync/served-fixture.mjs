import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const tests=['auth-accessibility-browser-test','messages-auth-outbox-open-regression-test','waitlist-offer-candidate-browser-test'];
const args=['--disable-background-networking','--disable-component-update','--disable-sync','--disable-quic','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>;127.0.0.1'];
process.env.BROWSER_CHANNEL='chromium';
for(const file of tests){
 const test=resolve('minuta-online-booking/tests/'+file+'.mjs');
 const original=readFileSync(test,'utf8');
 assert.equal(original.split("chromium.launch({").length,2);
 assert.equal(original.split("await browser.close()").length,2);
 const script=original.replaceAll("import.meta.url",JSON.stringify(pathToFileURL(test).href))
   .replace('chromium.launch({','chromium.launch({args:'+JSON.stringify(args)+',')
   .replace('await browser.close()', 'await browser.close();assert.equal(browser.isConnected(),false)');
 try{await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'))}
 catch(error){console.log(file,error.name,String(error.message).split('data:')[0].slice(0,200));process.exit(1)}
 console.log('CLOSED',file);
}
