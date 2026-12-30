import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');const html=fs.readFileSync(path.join(dir,'messages.html'),'utf8');const sw=fs.readFileSync(path.join(dir,'sw.js'),'utf8');
for(const asset of ['messages.html','messages-center.css','messages-core.js','provider-messages-center.js','client-messages.js']){assert.ok(fs.existsSync(path.join(dir,asset)),asset);if(asset!=='messages.html')assert.match(html,new RegExp(`${asset.replaceAll('.','\\.')}\\?v=\\d+`),asset)}
for(const asset of ['./messages.html','./messages-center.css?v=1200','./messages-core.js?v=1200','./provider-messages-center.js?v=1200','./client-messages.js?v=1200'])assert.ok(sw.includes(asset),`${asset} is not cached by sw.js`);
const support=fs.readFileSync(path.join(dir,'support.html'),'utf8');
assert.ok(sw.includes("'./support.html'"));
for(const asset of ['messages-center.css','messages-core.js','provider-messages-center.js','support-console.js','site-update.js']){
 const ref=asset+'?v=1200';
 assert.ok(fs.existsSync(path.join(dir,asset))&&support.includes('"'+ref+'"')&&sw.includes("'./"+ref+"'"),ref);
}
import {runInNewContext} from 'node:vm';
const route=runInNewContext('('+sw.slice(sw.indexOf('function navigationShell('),sw.indexOf('async function navigationResponse('))+')',{URL});
for(const name of ['provider','messages','support','index']){
 assert.equal(route({url:'https://example.invalid/minuta-online-booking/'+name+'.html?from=pro'}),'./'+name+'.html');
}
console.log('messages-pwa-static-test: ok');
