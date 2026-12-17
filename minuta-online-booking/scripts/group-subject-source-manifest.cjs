// Source evidence only. No database connection, secrets, worker or network access.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const sha=process.argv[2];if(!/^[a-f0-9]{40}$/.test(sha||''))throw Error('Exact source SHA required');
const git=(...args)=>execFileSync('git',args,{maxBuffer:25000000});
const files=git('ls-tree','-r','--name-only',sha,'minuta-online-booking','supabase/functions').toString().trim().split('\n');
const names=new Set(['has_organization_role','get_minuta_group_booking_role','get_minuta_group_booking_admin','book_minuta_group_event','set_minuta_group_participant_status','set_minuta_group_event_status','register_payment_operation','process_payment_webhook','minuta_refresh_booking_payment_status','minuta_financial_booking_source_v129','post_minuta_visit_finance_v129','reverse_minuta_financial_transaction_v129','get_minuta_financial_workspace_v129','require_minuta_financial_manager_v129','minuta_financial_sha256_v129','claim_notification_outbox','claim_minuta_notification_outbox','claim_minuta_notification_test_outbox_v128','get_minuta_notification_workspace','enqueue_minuta_booking_notification','confirm_minuta_notification_delivery_v126','fail_notification_outbox','retry_notification_outbox']);
const sql=files.filter(f=>/\/supabase-migration-v\d+[^/]*\.sql$/.test(f)&&!/rollback/.test(f)).sort((a,b)=>Number(a.match(/-v(\d+)/)[1])-Number(b.match(/-v(\d+)/)[1])||a.localeCompare(b));
const dependencies=[],definitions={};
for(const file of sql){
 const bytes=git('cat-file','blob',sha+':'+file),text=bytes.toString();
 if(!/group_booking_(events|participants|audit_log)|financial_(transactions|postings)|notification_outbox/.test(text)&&![...names].some(n=>text.includes('function public.'+n+'(')))continue;
 dependencies.push({file,blob:git('rev-parse',sha+':'+file).toString().trim(),sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
 for(const m of text.matchAll(/create\s+or\s+replace\s+function\s+public\.([a-z0-9_]+)\s*\(/gi))if(names.has(m[1]))definitions[m[1]]={file,line:text.slice(0,m.index).split('\n').length};
}
const adapters=['supabase/functions/notification-dispatcher/index.ts','supabase/functions/notification-dispatcher/adapters.ts','supabase/functions/process-notifications/index.ts','minuta-online-booking/finance-center.js','minuta-online-booking/finance-center-provider.js','minuta-online-booking/notification-center.js','minuta-online-booking/statistics-audit-provider.js','minuta-online-booking/group-bookings.js'];
for(const file of adapters){const bytes=git('cat-file','blob',sha+':'+file);dependencies.push({file,blob:git('rev-parse',sha+':'+file).toString().trim(),sha256:crypto.createHash('sha256').update(bytes).digest('hex')});}
const out=path.resolve(__dirname,'../recovery/candidates/group-participant/source-dependencies.json');fs.mkdirSync(path.dirname(out),{recursive:true});
fs.writeFileSync(out,JSON.stringify({sha,proof:'Git source dependency inventory; not installed catalog, SQL qualification or live proof',dependencies,latestNamedDefinitions:definitions,missingNames:[...names].filter(n=>!definitions[n]),catalogGate:['Final pg_get_functiondef/prosrc, owner, security/search_path, ACL, RLS policies and grants','All checks/FKs/unique indexes/trigger definitions and enabled states','Exact old/new worker capability and active cutover lease/readiness state','No production catalogue queried by this source script']},null,2)+'\n');
console.log(JSON.stringify({sha,files:dependencies.length,definitions:Object.keys(definitions).length,missing:[...names].filter(n=>!definitions[n])}));
