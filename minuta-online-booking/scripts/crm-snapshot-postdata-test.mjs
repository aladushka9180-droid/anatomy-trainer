import assert from 'node:assert/strict';
import {filterPostData} from './crm-snapshot-postdata.mjs';
const sql=`CREATE TRIGGER webhook AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION supabase_functions.http_request('https://private.invalid', 'POST', '{"Authorization":"secret"}', '{}', '1000');
CREATE TRIGGER updated BEFORE UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
ALTER TABLE ONLY public.bookings ADD CONSTRAINT booking_pk PRIMARY KEY (id);`;
const result=filterPostData(sql);
assert.equal(result.removed,1);
assert(!result.output.includes('private.invalid'));
assert(!result.output.includes('secret'));
assert(result.output.includes('touch_updated_at'));
assert(result.output.includes('booking_pk'));
assert.throws(()=>filterPostData("CREATE TRIGGER unsafe AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.dispatch('secret');"));
assert.throws(()=>filterPostData("CREATE TRIGGER unsafe AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION other.dispatch();"));
console.log('Post-data webhook filtering and rejection: PASS');

import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,existsSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const folder=mkdtempSync(join(tmpdir(),'crm-filter-'));
const temporary=[];
try{
  const cli=fileURLToPath(new URL('./crm-snapshot-postdata.mjs',import.meta.url));
  const cases=[
    ['READ_MISSING',null],
    ['TRIGGER_SCOPE','CREATE TRIGGER refused AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION other.dispatch();'],
    ['TRIGGER_IDENTIFIER','CREATE TRIGGER refused AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION public."hidden-name"();'],
    ['TRIGGER_PROCEDURE','CREATE TRIGGER refused AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE PROCEDURE public.dispatch();'],
    ['TRIGGER_ARGUMENTS',"CREATE TRIGGER refused AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.dispatch('redacted-value');"],
    ['SPLIT_STRING',"select 'redacted-value;"],
    ['SPLIT_STATEMENT','select 1'],
    ['SPLIT_META','\\echo redacted-value'],
    ['WRITE',sql]
  ];
  for(const [phase,input] of cases){
    const from=join(folder,'input-'+phase),to=phase==='WRITE'?folder:join(folder,'result-'+phase);
    if(input!==null){writeFileSync(from,input,{flag:'wx'});temporary.push(from)}
    for(const version of ['offline-client','v192']){
      const proc=spawnSync(process.execPath,[cli,from,to],{encoding:'utf8',env:{...process.env,MINUTA_RESTORE_CANDIDATE_VERSION:version}});
      assert.equal(proc.status,1);
      assert.equal(proc.stdout,'');
      const code=version==='offline-client'?'Offline-client post-data stage: '+phase+'\n':'';
      assert.equal(proc.stderr.replaceAll('\r',''),code+'Offline post-data filter refused input; private SQL withheld\n');
      if(phase!=='WRITE')assert(!existsSync(to));
    }
  }
 }finally{
  for(const file of temporary)rmSync(file);
  rmdirSync(folder);
}
console.log('Private filter refusal categories: PASS');
