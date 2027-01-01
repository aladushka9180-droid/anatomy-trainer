import fs from 'node:fs';import crypto from 'node:crypto';import path from 'node:path';import check from 'node:assert/strict';
const [repo,head,kind,command]=process.argv.slice(2);
check(['local','public'].includes(kind));
const pub=kind==='public';
const before=false;let prep,proof;
if(!before){
const dir=path.join(path.dirname(new URL(import.meta.url).pathname),'publish-'+head.slice(0,9)),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),expected=fs.readFileSync(dir+'/PREPUBLIC.json');
check.equal(hash(expected.toString().replaceAll('\r\n','\n')),"ff7f3219aea01c452c1d991f2618d7c5f178d8a8e336eb2d84c04330c2f5f8bf".replace(' ',''));
prep=JSON.parse(expected);proof=pub?JSON.parse(fs.readFileSync(dir+'/PUBLIC.json')):prep;
check.equal(proof.head,prep.head);check.equal(proof.tree,prep.tree);check.equal(proof.version,1218);check.equal(proof.publishedVerified,pub);check.equal(proof.verifiedURLs,343);
check.deepEqual(proof.files,prep.files);check.deepEqual(proof.aliases,prep.aliases);
for(const [n,p] of Object.entries(proof.files)){check(!n.includes('..')&&!path.isAbsolute(n)&&n!=='config.js');const b=fs.readFileSync((pub?dir+'/published/':repo+'/minuta-online-booking/')+n);check.equal(b.length,p.bytes);check.equal(hash(b),p.sha256)}
check.equal(head,prep.head);
if(command==='--check'){console.log('manifest pinned',head);process.exit(0)}
check.equal(command,'--run');
}
check(!pub);
process.env.CERT_APP=path.join(repo,'minuta-online-booking');
await import('./served-fixture.mjs');
