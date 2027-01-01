import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
export function verify(repo){
 assert(!process.env.ALLOW_SYNTHETIC_SYNC);
 const result=spawnSync(process.execPath,['tests/provider-bg-bookings-browser-test.mjs'],{cwd:repo+'/minuta-online-booking',env:process.env,encoding:'utf8'});
 const log=result.stdout||'';
 for(const line of log.split('\n'))if(/^(browser-fired|PASS single|closed |server closed|failed stage|sync registration)/.test(line)) console.log(line.slice(0,116));
 if(result.status!==0)console.log((result.stderr||'').split('\n').filter(l=>/Error|Timeout|at file:/.test(l)).slice(0,5).map(l=>l.slice(0,168)));
 assert.equal(result.status,0);assert.equal(result.signal,null);
 for(const key of ['browser-fired true windows 0','PASS single creation, acknowledged after reopen, native = true','closed true','server closed true'])assert(log.includes(key),key);
 assert(!log.includes('synthetic worker event'));
 return {sync:'browser',windows:0,created:1,duplicate:0,closed:true,serverClosed:true};
}
