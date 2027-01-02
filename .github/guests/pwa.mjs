import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const [repo,head,dir,kind]=process.argv.slice(2);
const test=repo+'/minuta-online-booking/tests/pwa-resource-update-browser-test.mjs';
let body=fs.readFileSync(test,'utf8');
function once(a,b){
  assert.equal(body.split(a).length,2,a);
  body=body.replace(a,()=>b);
}
once("fileURLToPath(import.meta.url)",JSON.stringify(test));
once("chromium.launch({ headless:true,","chromium.launch({ headless:true,args:['--disable-background-networking','--disable-dns-prefetch','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=127.0.0.1'],");
once("  ['provider.html', scheduleFiles],","  ['provider.html', scheduleFiles],\n  ['provider.html', ['provider-list-scroll.js','provider-list-scroll.css','quick-visit.js','quick-visit.css','booking-twelve.js','booking-twelve.css','family-bookings.js','provider-offline-views.js','provider-feedback-inbox.js','organization-group-navigation.css','organization-flow.js','certificate-designer.css','new-booking-card.js','new-booking-card.css']],");
const marker="organizationRequests['provider-telegram-access.js'] = './provider-telegram-access.js?v=1229';";
once(marker,marker+`
{
 const fontFiles = Array.from(newFile('certificate-designer.css').toString('utf8').matchAll(/url\\("(certificate-fonts\\/[a-z-]+\\.woff2)"\\)/g),x=>x[1]);
 assert.equal(fontFiles.length,22);assert.equal(new Set(fontFiles).size,22);
 for(const name of fontFiles)organizationRequests[name]='./'+name;
 const provider=newFile('provider.js').toString('utf8');
 const designer=newFile('certificate-designer.js').toString('utf8');
 const studio=newFile('certificate-studio.js').toString('utf8');
 for (const fragment of ["script:'certificate-designer.js'","await loadProviderFeatureScript(definition.script)","?v=\${encodeURIComponent(providerAssetVersion)}"]) assert.ok(provider.includes(fragment),fragment);
 for (const fragment of ["const sourceURL = document.currentScript?.src;","new URL('certificate-studio.js', sourceURL)","file.search = new URL(sourceURL).search;","await import(file.href)"]) assert.ok(designer.includes(fragment),fragment);
 for (const fragment of ["new URL('certificate-studio.css', import.meta.url)","url.search = new URL(import.meta.url).search;","link.href = url.href;"]) assert.ok(studio.includes(fragment),fragment);
 const q=organizationRequests['certificate-designer.css'].split('?')[1];
 assert.equal(q,'v=1229');
 for (const name of ['certificate-designer.js','certificate-studio.js','certificate-studio.css'])organizationRequests[name]='./'+name+'?'+q;
}`);
once("...helpStatisticsFiles, 'pro-settings-soft.css', 'telegram-account-qr.js']","...helpStatisticsFiles, 'pro-settings-soft.css', 'telegram-account-qr.js','provider-list-scroll.js','provider-list-scroll.css','quick-visit.js','quick-visit.css','booking-twelve.js','booking-twelve.css','family-bookings.js','provider-offline-views.js','provider-feedback-inbox.js','organization-group-navigation.css','organization-flow.js','certificate-studio.js','certificate-studio.css','certificate-designer.js','certificate-designer.css']");
once("const newCoreModules = ['group-bookings.js', 'provider.js',","const newCoreModules = ['group-bookings.js', 'provider.js','provider-offline.js','provider-offline.css','organization.js','reliability.js',");
if(kind==='public'){
 const publicRoot=dir+'/published/';
 const f=JSON.parse(fs.readFileSync(dir+'/PUBLIC.json'));
 assert(f.head===head && f.publishedVerified && f.verifiedURLs===378);
 for(const [name,info] of Object.entries(f.files)){
   assert.equal(createHash('sha256').update(fs.readFileSync(publicRoot+name)).digest('hex'),info.sha256);
 }
 once("const newFile = path => readFileSync(resolve(appRoot, path));",
 "const newFile = path => {const verified=readFileSync(resolve(appRoot,path));if(['config.js','loyalty-management.js'].includes(path))return verified;const bytes=readFileSync("+JSON.stringify(publicRoot)+"+path);assert(bytes.equals(verified),path);return bytes;};");
}
once('if (browser) await browser.close();','if (browser) {await browser.close(); assert(!browser.isConnected());}');
await import('data:text/javascript;base64,'+Buffer.from(body).toString('base64')).catch(e=>{console.error(e.name,String(e.message).slice(0,550));process.exitCode=1;});
