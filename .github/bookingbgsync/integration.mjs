import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const pub=kind==='public';
const before=false;let prep,proof;
if(!before){
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"d1e6a4f7b23affa947c9cbf7970fdb94e7377c4a98b529d2ab827f1088f11a27".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,1222);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,378);
check.deepEqual(proof.files,prep.files);check.deepEqual(proof.aliases,prep.aliases);
for(const [n,p] of Object.entries(proof.files)){check(!n.includes('..')&&!path.isAbsolute(n)&&n!=='config.js');const b=fs.readFileSync((pub?dir+'/published/':repo+'/minuta-online-booking/')+n);check.equal(b.length,p.bytes);check.equal(hash(b),p.sha256)}
check.equal(head,prep.head);
for(const key of ['provider-bg-worker.js','provider-bg-auth.js','provider-read-fetch.js','reliability.js','support-console.js','provider.js','waitlist-offer-provider.js','sw.js','provider.html','support.html','waitlist-offer-provider.html']){
 const name=repo+'/minuta-online-booking/'+key;
 check.equal(hash(fs.readFileSync(name)),proof.files[key].sha256,key);
}
if(command==='--check'){console.log('manifest pinned',head);process.exit(0)}
check.equal(command,'--run');
}
import {verify} from './served-fixture.mjs';
const result=verify(repo);
fs.writeFileSync(process.env.QA+'/result.json',JSON.stringify({head,tree:proof.tree,kind,result},null,2));
