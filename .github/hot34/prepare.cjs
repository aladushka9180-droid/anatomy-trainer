// Input is a neutral 12-row result. No SQL or paths from the test service are ever executed here.
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const hash=t=>crypto.createHash('sha256').update(t).digest('hex');
const rules=[["auth.uid",[""],[]],["public.book_minuta_appointment",["uuid,text,uuid,uuid,date,time without time zone,text,text"],[[68,341,432]]],["public.book_minuta_appointment_v2",["uuid,text,uuid,uuid,date,time without time zone,text,text,integer,integer"],[[153,260,441]]],["public.book_minuta_appointment_v3",["uuid,text,uuid,uuid,date,time without time zone,text,text,integer,integer,text"],[[170,21,106]]],["public.get_minuta_schedule_role",["uuid"],[[71,150,163]]],["public.get_minuta_staff_report_availability",["uuid,date,date,uuid"],[[103,4,45]]],["public.get_public_minuta_available_slots_v101",["text,uuid,uuid,date,date"],[[192,376,392],[168,95,98]]],["public.get_reschedule_slots_v5",["uuid,date,date"],[[76,609,642]]],["public.lookup_primetime_booking_request_v154",["uuid"],[[154,186,250]]],["public.reschedule_booking_v2",["uuid,date,time without time zone","uuid,date,time without time zone,uuid"],[[76,644,668],[122,22,55]]],["public.resolve_minuta_booking_policy",["uuid,uuid,uuid"],[[76,192,208]]],["public.client_visit_v236",["uuid,uuid[],date,time without time zone,text"],[["visit",6,128]]]];
const id=i=>String(i).padStart(2,'0');
try{
 assert(!process.env.MINUTA_TEST_DATABASE_URL);
 const dir=process.env.HOT_DIR;assert(/^\/dev\/shm\/hw34-[a-zA-Z0-9]{8}$/.test(dir));
 const output=(file,src)=>fs.writeFileSync(dir+'/input/'+file,src,{flag:'wx',mode:0o400});
 const src=fs.readFileSync(dir+'/source.tsv','utf8'),rows=src.trimEnd().split('\n');
 assert.equal(rows.length,rules.length);
 assert(rows.every((r,i)=>r===id(i)+'|OK'||(i>0&&r===id(i)+'|ABSENT'))&&rows.filter(s=>s.endsWith('|ABSENT')).length<=1);
 const good=rules.map((_,i)=>id(i)+'|OK').join('\n')+'\n';
 output('source.tsv',src);output('full.tsv',good);
 const selected=rows.findIndex(s=>s.endsWith('|ABSENT'));
 const manifest=fs.readFileSync('.github/hot34/fragments.json','utf8');
 assert.equal(hash(manifest),'308666a34165614cd42cbd90a55a8c5b7d26380f6c6daa2d7bfb281337c2eca9');
 const proof=JSON.parse(manifest);
 let fill='',undo='',confirmed='';
 if(selected>0){
   const [name,signatures,parts]=rules[selected],checked=proof[selected-1];
   assert.equal(checked.name,name);assert.deepEqual(checked.signatures,signatures);assert.deepEqual(checked.parts,parts);
   const get=(n,a,b)=>fs.readFileSync('minuta-online-booking/'+(n==='visit'?'recovery/visit-edit-v236.sql':'supabase-migration-v'+n+'.sql'),'utf8').replaceAll('\r\n','\n').split('\n').slice(a-1,b).join('\n');
   const body=parts.map(p=>get(...p)).join('\n')+'\n';
   assert.equal(hash(body),checked.sourceHash);assert(/^[a-f0-9]{64}$/.test(checked.functionDigest));
   fill='begin;\n'+body+'commit;\n';
   undo='begin;\n'+[...signatures].reverse().map(args=>'drop function '+name+'('+args+');').join('\n')+'\ncommit;\n';
   confirmed='function|'+name+'|t|'+checked.functionDigest+'\n';
 }
 output('fill.sql',fill);output('undo.sql',undo);output('proof.txt',confirmed);
}catch{console.error('STOP SOURCE_PIN');process.exitCode=1}