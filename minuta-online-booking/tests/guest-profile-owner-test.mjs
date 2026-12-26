import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {extractFunctionDeclaration} from './source-function-fixture.mjs';
const source=readFileSync(new URL('../provider.js',import.meta.url),'utf8');
const real=extractFunctionDeclaration(source,'renderClientDetail');
const calls=[];
const box=vm.createContext({selectedClientPhone:'old-client',resetClientCertificates(){},resetClientProfileReturnContext(){},
 buildClients:()=>[],providerFour:(method,phone)=>{calls.push({method,phone,selected:box.selectedClientPhone});},
 renderClients(){throw Error('valid-client-boundary');}});
vm.runInContext(real,box);
box.renderClientDetail('missing-client');assert.deepEqual(calls,[],'Missing client must not add guest histories to an old card');assert.equal(box.selectedClientPhone,'old-client');
box.buildClients=()=>[{phone:'new-client'}];
assert.throws(()=>box.renderClientDetail('new-client'),/valid-client-boundary/);
assert.deepEqual(calls,[{method:'client',phone:'new-client',selected:'new-client'}],'Guest history is attached only after its contact is selected');
console.log('Guest history respects the current client-card owner PASS');
