// Use terser@5.44.1. The standalone browser distribution also works on workstations without npm.
import {readFileSync,writeFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const bundle=process.env.TERSER_BUNDLE;
const env={};
if(bundle) runInNewContext(readFileSync(bundle,'utf8'),env);
const {minify}=env.Terser || await import('terser');
const source=readFileSync(new URL('./provider-offline.src.js',import.meta.url),'utf8');
const {code}=await minify(source,{ecma:2022,compress:{passes:2}});
writeFileSync(new URL('../provider-offline.js',import.meta.url),'// Source: scripts/provider-offline.src.js\n'+code+'\n');
