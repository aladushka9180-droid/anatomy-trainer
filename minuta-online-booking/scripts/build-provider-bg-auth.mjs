// Use terser@5.44.1. The standalone browser distribution also works on workstations without npm.
import {readFileSync,writeFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const bundle=process.env.TERSER_BUNDLE;
const env={};
if(bundle) runInNewContext(readFileSync(bundle,'utf8'),env);
const {minify}=env.Terser || await import('terser');
for(const file of ['provider-bg-auth','reliability','provider-read-fetch']){
  const source=readFileSync(new URL('./'+file+'.src.js',import.meta.url),'utf8');
  const {code}=await minify(source,{ecma:2022,compress:{passes:2},format:{quote_style:1}});
  writeFileSync(new URL('../'+file+'.js',import.meta.url),'// Source: scripts/'+file+'.src.js\n'+code+'\n');
}
