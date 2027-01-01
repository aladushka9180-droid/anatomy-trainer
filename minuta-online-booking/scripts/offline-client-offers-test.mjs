import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {onlyOfferFunctions,verifyOfferDefinitions,verifyOfferTriggers} from './offline-client-offers.mjs';
import {splitRestoreSql} from './crm-snapshot-target-sql.mjs';
import {filterPostData} from './crm-snapshot-postdata.mjs';

const schema='minuta_offer_private';
const names=['sync_resources','refresh_requirement_visits'];
const files=['20261007095040_service_booking_offers.sql','20261007104000_service_offer_resource_lifecycle.sql'];
const toc=names.map((n,i)=>(i+2)+'; 1255 '+(100+i)+' FUNCTION '+schema+' '+n+'() postgres\n').join('');
assert.equal(onlyOfferFunctions(toc+'8; 0 0 TABLE DATA '+schema+' item postgres\n9; 1255 300 FUNCTION '+schema+' unrelated() postgres\n'),toc);
for(const value of [toc+toc,toc.replace('()','(integer)'),toc.replace('FUNCTION','TABLE'),toc.replace(schema,'public')])assert.throws(()=>onlyOfferFunctions(value));
const ddl=names.map((n,i)=>{
  const src=readFileSync(new URL('../../supabase/migrations/'+files[i],import.meta.url),'utf8').replaceAll('\r\n','\n');
  const body=src.split('function '+schema+'.'+n+'()')[1].split('$$')[1];
  return 'CREATE FUNCTION '+schema+'.'+n+'() RETURNS trigger\n    LANGUAGE plpgsql SECURITY DEFINER\n    SET search_path TO \'\'\n    AS $function$'+body+'$function$;\n';
}).join('');
const triggers='CREATE TRIGGER zz_bookings_service_offer_resources AFTER UPDATE OF organization_id, location_id, service_id, booking_date, booking_time, duration_minutes, status ON public.bookings FOR EACH ROW EXECUTE FUNCTION minuta_offer_private.sync_resources();\n'+
  'CREATE CONSTRAINT TRIGGER service_offer_requirements_recheck AFTER INSERT OR DELETE OR UPDATE ON public.service_resource_requirements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION minuta_offer_private.refresh_requirement_visits();\n';
const known='CREATE TRIGGER normal AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.update_row();\n';
const hook="CREATE TRIGGER hook AFTER INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION supabase_functions.http_request('redacted-fixture');\n";
const sql=verifyOfferDefinitions(ddl);
assert.equal(verifyOfferDefinitions("SET statement_timeout = 0;\n"+ddl),sql);
assert(!sql.includes('statement_timeout')&&!sql.includes('CREATE TABLE'));
assert.equal(verifyOfferTriggers(splitRestoreSql(triggers)).size,2);
assert.throws(()=>filterPostData(triggers));
for(const bad of [ddl+ddl,ddl.replace('DEFINER','INVOKER'),ddl.replace('plpgsql','sql'),ddl.replace("TO ''","TO 'test'"),ddl.replace('begin','begin '),ddl.replace(names[0],names[1]),ddl.replace('()','(z text)'),ddl+'CREATE TABLE extra(id int);'])assert.throws(()=>verifyOfferDefinitions(bad));
for(const bad of [triggers+triggers,triggers.replace('AFTER','BEFORE'),triggers.replace('()',"('x')"),triggers.replace(schema,schema+'2'),triggers.replace('INITIALLY DEFERRED','INITIALLY IMMEDIATE'),triggers.replace('public.bookings','public.other')])assert.throws(()=>verifyOfferTriggers(splitRestoreSql(bad)));

const dir=mkdtempSync(join(tmpdir(),'two-functions-')),paths=[];
try{
  const cli=fileURLToPath(new URL('./crm-snapshot-postdata.mjs',import.meta.url));
  let i=0;
  function run(approved,raw,defs,version='offline-client'){
    const [post,out,ddlFile,safe]=['in','out','ddl','checked'].map(s=>join(dir,s+i));
    i++;paths.push(post,out,ddlFile,safe);
    writeFileSync(post,raw,{flag:'wx'});writeFileSync(ddlFile,defs,{flag:'wx'});
    const result=spawnSync(process.execPath,[cli,post,out,ddlFile,safe],{
      env:{...process.env,MINUTA_RESTORE_CANDIDATE_VERSION:version},encoding:'utf8'
    });
    assert.ok(!result.error&&Number.isInteger(result.status));
    assert(!/redacted-fixture|sync_resources|CREATE |EXECUTE |\.sql\b/.test(result.stdout+result.stderr));
    if(approved){
      assert.equal(result.status,0);
      assert.equal(readFileSync(safe,'utf8'),sql);
      assert.equal(readFileSync(out,'utf8').trim(),(triggers+known).trim());
    }else{
      assert.notEqual(result.status,0);
      assert(!existsSync(safe)&&!existsSync(out));
    }
  }
  run(true,triggers+known+hook,ddl);
  run(false,triggers+known+hook,ddl,'v192');
  run(false,triggers+known+hook,ddl.replace('begin','begin '));
  run(false,triggers+known.replace('public.update_row','untrusted.other')+hook,ddl);
  run(false,triggers+known.replace('update_row()',"update_row('redacted-fixture')")+hook,ddl);
  run(false,triggers+triggers+known,ddl);
  run(false,known+hook,ddl);
} finally {
  for(const file of paths)if(existsSync(file))unlinkSync(file);
  rmdirSync(dir);
}
console.log('Pinned offline dependencies, narrow TOC and isolated filter: PASS');
