import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{PGlite}=require('@electric-sql/pglite');
const read=n=>readFileSync(new URL('../'+n,import.meta.url),'utf8').replaceAll('\r','');
const native=Boolean(process.env.GROUP_NATIVE_CONFIG);
const db=native?await(await import('./group-native-db.mjs')).connectNative():new PGlite();let checks=0;
const owner='10000000-0000-4000-8000-000000000001',outsider='10000000-0000-4000-8000-000000000002',org='20000000-0000-4000-8000-000000000001',booking='30000000-0000-4000-8000-000000000001';
const uuid=n=>'50000000-0000-4000-8000-'+String(n).padStart(12,'0');let serial=100;
const req=()=>uuid(++serial),scalar=async sql=>Object.values((await db.query(sql)).rows[0]||{})[0];
const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};
const rejects=async(sql,name)=>{await assert.rejects(()=>db.exec(sql),e=>String(e.message).includes(name));checks++;};
function definition(file,name){const s=read(file),start=s.indexOf('create or replace function public.'+name+'('),next=s.indexOf('create or replace function ',start+1),f=s.slice(start,next<0?undefined:next),m=f.match(/\bas\s+\$([a-z0-9_]*)\$([\s\S]*?)\$\1\$/i);assert.ok(start>=0&&m);return f.slice(0,m.index+m[0].length)+';';}
const candidate=read('recovery/candidates/group-participant/finance-candidate.sql'),rollback=read('recovery/candidates/group-participant/finance-rollback.sql');
const asOwner=()=>db.exec(`reset role;select set_config('request.jwt.claim.sub','${owner}',false);set role authenticated;`);
try{
 // Reuse the finite existing financial fixture; its digest shim is NOT cryptographic proof.
 // Actual v129 financial tables/functions/checks/triggers/RLS are then installed.
 const original=read('tests/financial-ledger-v129-pglite-test.mjs');
 const setup=original.match(/await db\.exec\(`([\s\S]*?)`\);/)[1].replace(/\$\{(\w+)\}/g,(_,name)=>{
  assert.ok(['owner','outsider','org','booking'].includes(name));return {owner,outsider,org,booking}[name];
 });
 await db.exec(native?setup.replace(/create function extensions\.digest[\s\S]*?\$\$;/,''):setup);
 if(native)await db.exec('create extension pgcrypto with schema extensions');
 await db.exec(definition('supabase-migration-v65.sql','has_organization_role'));
 await db.exec(read('supabase-migration-v129.sql'));
 // The current source's final transaction constraint shape is v147, not v129/v136.
 const v147=read('supabase-migration-v147.sql'),begin=v147.indexOf('alter table public.financial_transactions\n'),end=v147.indexOf('\ncreate table if not exists public.commercial_sales',begin);
 await db.exec(`do $$ declare r record;begin for r in select conname from pg_constraint where conrelid='public.financial_transactions'::regclass and contype='c' and (pg_get_constraintdef(oid) like '%operation_type%' or pg_get_constraintdef(oid) like '%source_type%') loop execute format('alter table public.financial_transactions drop constraint %I',r.conname);end loop;end $$;`+v147.slice(begin,end));
 await db.exec(`create table public.performer_profiles(id uuid primary key references auth.users(id));
 create table public.locations(id uuid primary key,organization_id uuid not null references public.organizations(id),timezone text not null,unique(id,organization_id));
 insert into public.performer_profiles values('${owner}');insert into public.locations values('${uuid(1)}','${org}','Europe/Samara');`);
 const group=read('supabase-migration-v80.sql');
 await db.exec(group.slice(group.indexOf('create table if not exists public.organization_group_booking_settings'),group.indexOf('create index if not exists group_booking_events_schedule_idx')));
 await db.exec(definition('supabase-migration-v65.sql','is_organization_member'));
 await db.exec(group.slice(group.indexOf('alter table public.organization_group_booking_settings enable'),group.indexOf('create or replace function public.get_minuta_group_booking_role')));
 await db.exec(definition('supabase-migration-v80.sql','write_minuta_group_booking_audit'));
 // Empty unrelated source tables permit the real v163 projection to execute.
 // No projected group totals are fabricated by a fixture function.
 await db.exec(`alter table public.locations add column active boolean default true,add column is_primary boolean default true;
 alter table public.bookings add column performer_id uuid,add column service_id uuid,add column booking_date date,add column booking_time time;
 create table public.services(id uuid,name text);
 create table public.financial_debt_settlement_sources(id uuid,organization_id uuid,visit_transaction_id uuid,gross_minor bigint,commission_minor bigint);
 create table public.commercial_sales(id uuid,organization_id uuid,seller_id uuid,booking_id uuid);
 create table public.commercial_sale_refunds(id uuid,organization_id uuid,sale_id uuid);
 create table public.commercial_sale_lines(sale_id uuid,item_name text);
 create table public.financial_expense_sources(id uuid,organization_id uuid,occurred_at timestamptz,supplier_id uuid);
 create table public.financial_suppliers(id uuid,organization_id uuid,name text);
 create table public.financial_manual_expenses_v163(id uuid,organization_id uuid,expense_source_id uuid,performer_id uuid,title text,category_id uuid,category_name_snapshot text,location_id uuid);
 create table public.recurring_expense_occurrences(expense_source_id uuid,organization_id uuid,rule_id uuid);
 create table public.organization_recurring_expenses(id uuid,organization_id uuid,name text);
 create table public.financial_payroll_payment_sources(id uuid,organization_id uuid,performer_id uuid);
 create table public.organization_finance_categories_v163(id uuid,organization_id uuid,system_key text,name text);`);
 await db.exec(definition('supabase-migration-v163.sql','minuta_finance_event_rows_v163'));
 await db.exec(definition('supabase-migration-v163.sql','get_minuta_finance_screen_v163'));
 const v201=read('supabase-migration-v201-branch-finance.sql');
 await db.exec('do $specialize$'+v201.split('do $specialize$')[2].split('end $specialize$;')[0]+'end $specialize$;');
 const projectionState=()=>scalar(`select jsonb_agg(jsonb_build_array(oid,prosrc,proacl::text,proowner) order by oid) from pg_proc where oid in('public.minuta_finance_event_rows_v163(uuid,timestamptz,timestamptz,uuid)'::regprocedure,'public.minuta_branch_finance_v201(uuid,date,date,uuid,integer,timestamptz,text,uuid)'::regprocedure)`);
 const oldProjection=await projectionState();
 const oldChecks=await scalar(`select jsonb_object_agg(conname,pg_get_constraintdef(oid)) from pg_constraint where conrelid='public.financial_transactions'::regclass`);
 await db.exec(`create or replace function public.has_organization_role(p_organization uuid,p_roles text[]) returns boolean language sql stable security definer set search_path='' as $$select true$$;`);
 await rejects(candidate,'group_candidate_unknown_has_organization_role');await db.exec('rollback');
 await db.exec(definition('supabase-migration-v65.sql','has_organization_role'));
 await db.exec(`alter table public.financial_transactions add constraint unexpected_group_gate check(operation_type<>'unknown');`);
 await rejects(candidate,'group_candidate_unknown_finance_checks');await db.exec('rollback');
 await db.exec('alter table public.financial_transactions drop constraint unexpected_group_gate');
 await db.exec('alter table public.group_booking_participants disable row level security');
 await rejects(candidate,'group_candidate_unknown_rls');await db.exec('rollback');
 await db.exec('alter table public.group_booking_participants enable row level security;alter table public.financial_postings disable trigger financial_postings_balanced_v129');
 await rejects(candidate,'group_candidate_unknown_ledger_triggers');await db.exec('rollback');
 await db.exec('alter table public.financial_postings enable trigger financial_postings_balanced_v129');
 await db.exec(candidate);await db.exec(rollback);
 equal(await projectionState(),oldProjection);
 equal(await scalar(`select jsonb_object_agg(conname,pg_get_constraintdef(oid)) from pg_constraint where conrelid='public.financial_transactions'::regclass`),oldChecks);
 await db.exec(candidate);
 await db.exec(`insert into public.group_booking_events(id,organization_id,location_id,performer_id,title,event_date,start_time,duration_minutes,capacity,status)
 values('${uuid(2)}','${org}','${uuid(1)}','${owner}','Past synthetic',current_date-2,'10:00',60,8,'published'),('${uuid(3)}','${org}','${uuid(1)}','${owner}','Future synthetic',current_date+2,'10:00',60,8,'published');
 insert into public.group_booking_participants(id,organization_id,event_id,request_id,booking_code,client_name,client_phone,phone_digits,status) values
 ('${uuid(4)}','${org}','${uuid(2)}','${req()}','GRP-0000000001','Example','79000000001','79000000001','confirmed'),
 ('${uuid(5)}','${org}','${uuid(3)}','${req()}','GRP-0000000002','Future','79000000002','79000000002','attended'),
 ('${uuid(6)}','${org}','${uuid(2)}','${req()}','GRP-0000000003','Adjust','79000000003','79000000003','attended');`);
 await asOwner();await db.exec(`select public.set_minuta_finance_enabled_v129('${org}',true)`);
 const cash=await scalar(`select public.create_minuta_financial_account_v129('${org}','${req()}','Synthetic cash','cash')`);
 const sql=(participant,command,amount,account=null,reference=null,version=1,request=req(),organization=org)=>`select public.record_group_finance_candidate('${organization}','${participant}','${command}',${amount},${account?"'"+account+"'":'null'},${reference?"'"+reference+"'":'null'},${version},'${request}')`;
 const p=uuid(4),pFuture=uuid(5),adjust=uuid(6);
 const terms=await scalar(sql(p,'terms',10000,null,null,0));equal(terms.transaction_id,null);equal(terms.terms_revision,1);
 equal(Number(await scalar('select count(*) from public.financial_transactions')),0);
 await rejects(sql(p,'complete_and_accrue',10000),'group_service_not_manually_completed');
 await scalar(sql(pFuture,'terms',10000,null,null,0));
 await rejects(sql(pFuture,'complete_and_accrue',10000),'group_service_not_manually_completed');
 await rejects(sql(pFuture,'receipt',1000,cash.id),'group_receipt_exceeds_posted_debt');
 await db.exec(`reset role;update public.group_booking_participants set status='attended' where id='${p}';`);await asOwner();
 const accrueRequest=req(),accrueSQL=sql(p,'complete_and_accrue',10000,null,null,1,accrueRequest);
 const accrued=await scalar(accrueSQL);equal((await scalar(accrueSQL)).replayed,true);
 equal(accrued.location_id,uuid(1));equal(accrued.performer_id,owner);equal(accrued.timezone,'Europe/Samara');assert.ok(accrued.event_end_at);checks++;
 await rejects(sql(p,'complete_and_accrue',10000),'group_charge_already_posted');
 await rejects(sql(p,'complete_and_accrue',10001,null,null,1,accrueRequest),'group_finance_request_conflict');
 await rejects(sql(p,'terms',12000,null,null,1),'void_group_charge_before_terms_change');
 const recv=await scalar(`select id from public.financial_accounts where organization_id='${org}' and system_key='receivable'`);
 const receivable=participant=>scalar(`select coalesce(sum(case posting.side when 'debit' then posting.amount_minor else -posting.amount_minor end),0) from public.financial_postings posting join public.group_finance_sources_candidate source on source.transaction_id=posting.transaction_id where source.participant_id='${participant}' and posting.account_id='${recv}'`);
 await db.exec(`reset role;update public.group_booking_participants set status='no_show' where id='${p}';`);await asOwner();
 await rejects(sql(p,'receipt',100,cash.id),'group_completion_evidence_changed');
 await db.exec(`reset role;update public.group_booking_participants set status='attended' where id='${p}';update public.group_booking_events set event_date=current_date+2 where id='${uuid(2)}';`);await asOwner();
 await rejects(sql(p,'receipt',100,cash.id),'group_completion_evidence_changed');
 await db.exec(`reset role;update public.group_booking_events set event_date=current_date-2 where id='${uuid(2)}';`);await asOwner();
 await db.exec(`reset role;insert into public.locations(id,organization_id,timezone) values('${uuid(7)}','${org}','Europe/Samara');
 insert into public.performer_profiles values('${outsider}');insert into public.organization_memberships values('${org}','${outsider}','specialist',true);
 update public.group_booking_events set location_id='${uuid(7)}' where id='${uuid(2)}';`);await asOwner();
 await rejects(sql(p,'receipt',100,cash.id),'group_completion_evidence_changed');
 await db.exec(`reset role;update public.group_booking_events set location_id='${uuid(1)}',performer_id='${outsider}' where id='${uuid(2)}';`);await asOwner();
 await rejects(sql(p,'receipt',100,cash.id),'group_completion_evidence_changed');
 await db.exec(`reset role;update public.group_booking_events set performer_id='${owner}' where id='${uuid(2)}';update public.locations set timezone='Pacific/Honolulu' where id='${uuid(1)}';`);await asOwner();
 await rejects(sql(p,'receipt',100,cash.id),'group_completion_evidence_changed');
 await db.exec(`reset role;update public.locations set timezone='Europe/Samara' where id='${uuid(1)}';`);await asOwner();
 const unchanged=await scalar(`select explanation from public.financial_transactions where id='${accrued.transaction_id}'`);
 equal(unchanged.location_id,uuid(1));equal(unchanged.performer_id,owner);equal(unchanged.timezone,'Europe/Samara');equal(unchanged.event_end_at,accrued.event_end_at);
 const receipt=await scalar(sql(p,'receipt',6000,cash.id));equal(Number(await receivable(p)),4000);
 await scalar(sql(p,'refund',2000,cash.id,receipt.source_id));equal(Number(await receivable(p)),6000);
 const second=await scalar(sql(p,'receipt',6000,cash.id));equal(Number(await receivable(p)),0);
 await rejects(sql(p,'receipt',1,cash.id),'group_receipt_exceeds_posted_debt');
 await db.exec(`reset role;update public.group_booking_participants set status='cancelled' where id='${p}';`);await asOwner();
 await rejects(sql(p,'refund',4000,cash.id,receipt.source_id),'void_cancelled_group_charge_before_refund');
 const voidSQL=sql(p,'void',10000,null,accrued.source_id);await scalar(voidSQL);equal(Number(await receivable(p)),-10000);
 const refundSQL=sql(p,'refund',4000,cash.id,receipt.source_id);await scalar(refundSQL);equal(Number(await receivable(p)),-6000);
 equal((await scalar(refundSQL)).replayed,true);await scalar(sql(p,'refund',6000,cash.id,second.source_id));equal(Number(await receivable(p)),0);
 await rejects(sql(p,'refund',1,cash.id,receipt.source_id),'group_refund_exceeds_receipt');
 await rejects(sql(p,'receipt',1,cash.id),'group_service_cancelled');equal((await scalar(accrueSQL)).replayed,true);
 await scalar(sql(adjust,'terms',10000,null,null,0));const a=await scalar(sql(adjust,'complete_and_accrue',10000));await scalar(sql(adjust,'receipt',6000,cash.id));await scalar(sql(adjust,'void',10000,null,a.source_id));
 await scalar(sql(adjust,'terms',5000,null,null,1));await rejects(sql(adjust,'complete_and_accrue',5000,null,null,2),'group_charge_below_retained_receipts');
 await scalar(sql(adjust,'terms',12000,null,null,2));await scalar(sql(adjust,'complete_and_accrue',12000,null,null,3));equal(Number(await receivable(adjust)),6000);
 await rejects(sql(adjust,'receipt',1,cash.id,null,1),'group_terms_changed');
 // Real ledger + the real extended v163 projection: 1000 charge / 600 cash /
 // void / 200 refund => 400 cash, 400 credit, zero debt. Refund keeps the
 // original scope even after the event moves and its account is archived.
 await db.exec(`reset role;insert into public.group_booking_events(id,organization_id,location_id,performer_id,title,event_date,start_time,duration_minutes,capacity,status)
 values('${uuid(31)}','${org}','${uuid(1)}','${owner}','Cash projection',current_date-2,'10:00',60,8,'published');
 insert into public.group_booking_participants(id,organization_id,event_id,request_id,booking_code,client_name,client_phone,phone_digits,status)
 values('${uuid(30)}','${org}','${uuid(31)}','${req()}','GRP-0000000030','Synthetic','79000000030','79000000030','attended');`);await asOwner();
 const separateCash=await scalar(`select public.create_minuta_financial_account_v129('${org}','${req()}','Correction cash','cash')`);
 await scalar(sql(uuid(30),'terms',100000,null,null,0));const projectionCharge=await scalar(sql(uuid(30),'complete_and_accrue',100000));
 const projectionReceipt=await scalar(sql(uuid(30),'receipt',60000,separateCash.id));
 await scalar(sql(uuid(30),'void',100000,null,projectionCharge.source_id));
 await rejects(sql(uuid(30),'refund',20000,cash.id,projectionReceipt.source_id),'invalid_group_receipt_refund');
 await db.exec(`reset role;update public.financial_accounts set active=false where id='${separateCash.id}';
 update public.group_booking_events set location_id='${uuid(7)}',performer_id='${outsider}',status='cancelled' where id='${uuid(31)}';`);await asOwner();
 const projectionRefund=await scalar(sql(uuid(30),'refund',20000,separateCash.id,projectionReceipt.source_id));
 equal(projectionRefund.location_id,uuid(1));equal(projectionRefund.performer_id,owner);
 equal(Number(await receivable(uuid(30))),-40000);
 const projected=(await db.query(`select * from public.minuta_finance_event_rows_v163('${org}',now()-interval '1 hour',now()+interval '1 hour','${owner}') where transaction_id in('${projectionReceipt.transaction_id}','${projectionRefund.transaction_id}','${projectionCharge.transaction_id}')`)).rows;
 equal(projected.length,2);equal(projected.reduce((n,r)=>n+Number(r.flow_minor),0),40000);
 equal(Number(await scalar(`select count(*) from public.minuta_finance_event_rows_v163('${org}',now()-interval '1 hour',now()+interval '1 hour','${outsider}') where transaction_id in('${projectionReceipt.transaction_id}','${projectionRefund.transaction_id}')`)),0);
 equal(Number(await scalar(`select sum(case side when 'debit' then amount_minor else -amount_minor end) from public.financial_postings where account_id='${separateCash.id}'`)),40000);
 await rejects(sql(adjust,'receipt',1,uuid(999),null,3),'group_account_unavailable');
 await rejects(sql(uuid(999),'terms',10000,null,null,0),'group_finance_scope_denied');
 await db.exec(`reset role;select set_config('request.jwt.claim.sub','${outsider}',false);set role authenticated;`);
 await rejects(sql(adjust,'receipt',1,cash.id),'group_finance_manager_required');equal(Number(await scalar('select count(*) from public.group_finance_sources_candidate')),0);
 await db.exec('reset role;set role anon');await rejects(sql(adjust,'receipt',1,cash.id),'permission denied');
 await asOwner();
 // Old personal posting/reversal executes unchanged after the new source extension.
 const personal=await scalar(`select public.post_minuta_visit_finance_v129('${org}','${booking}','${cash.id}','${req()}')`);
 const oldReverse=await scalar(`select public.reverse_minuta_financial_transaction_v129('${org}','${personal.id}','${req()}','source_corrected')`);assert.ok(oldReverse.id);checks++;
 equal(Number(await scalar(`select count(*) from (select transaction_id from public.financial_postings group by transaction_id having sum(case side when 'debit' then amount_minor else -amount_minor end)<>0) invalid`)),0);
 await rejects(`update public.group_finance_sources_candidate set amount_minor=1`,'permission denied');
 await db.exec('reset role');await rejects(`update public.group_finance_sources_candidate set amount_minor=1`,'financial_ledger_is_append_only');
 await rejects(rollback,'group_candidate_rollback_requires_empty_sources');await db.exec('rollback');
 if(native){
  // Two real concurrent RPCs compete for the same remaining debt and last seat.
  const clients=await Promise.all([db.connect(),db.connect()]);
  try{
   for(const c of clients)await c.exec(`select set_config('request.jwt.claim.sub','${owner}',false);set role authenticated`);
   const results=await Promise.allSettled(clients.map(c=>c.query(sql(adjust,'receipt',4000,cash.id,null,3))));
   equal(results.filter(r=>r.status==='fulfilled').length,1);equal(results.filter(r=>r.status==='rejected'&&r.reason.message.includes('group_receipt_exceeds_posted_debt')).length,1);
   await clients[0].exec(`reset role;begin;select 1 from public.group_booking_participants where id='${adjust}' for update`);
   await rejects(sql(adjust,'receipt',100,cash.id,null,3),'group_participant_busy');
   await clients[0].exec('rollback;set role authenticated');
   await db.exec(`alter table public.organizations add column public_booking_enabled boolean default true;
    insert into public.organization_group_booking_settings(organization_id,enabled) values('${org}',true);
    insert into public.group_booking_events(id,organization_id,location_id,performer_id,title,event_date,start_time,duration_minutes,capacity,status)
    values('${uuid(20)}','${org}','${uuid(1)}','${owner}','Race synthetic',current_date+2,'12:00',60,2,'published');
    insert into public.group_booking_participants(id,organization_id,event_id,request_id,booking_code,client_name,client_phone,phone_digits,status)
    values('${uuid(21)}','${org}','${uuid(20)}','${req()}','GRP-0000000004','First','79000000011','79000000011','confirmed');`);
   await db.exec(definition('supabase-migration-v80.sql','book_minuta_group_event'));
   await db.exec('grant execute on function public.book_minuta_group_event(uuid,uuid,text,text,text) to anon');
   for(const c of clients)await c.exec('reset role;set role anon');
   const requests=[req(),req()],calls=requests.map((r,i)=>`select public.book_minuta_group_event('${r}','${uuid(20)}','Race ${i}','7900000001${i+2}','')`);
   const seats=await Promise.allSettled(clients.map((c,i)=>c.query(calls[i])));
   equal(seats.filter(r=>r.status==='fulfilled').length,1);equal(seats.filter(r=>r.status==='rejected'&&r.reason.message.includes('group_event_full')).length,1);
   equal(Number(await scalar(`select count(*) from public.group_booking_participants where event_id='${uuid(20)}' and status<>'cancelled'`)),2);
   const win=seats.findIndex(r=>r.status==='fulfilled');equal(Object.values((await clients[win].query(calls[win])).rows[0])[0].idempotent,true);
   // Permission is revoked while the RPC waits for the ledger lock. Both the
   // terms branch and the exact-replay fast path must recheck after waiting.
   for(const pendingSQL of [sql(adjust,'terms',12000,null,null,3),accrueSQL]){
    await clients[0].exec(`reset role;begin;select pg_advisory_xact_lock(hashtextextended('${org}:financial-ledger',129))`);
    await clients[1].exec(`reset role;select set_config('request.jwt.claim.sub','${owner}',false);set role authenticated`);
    const pid=Object.values((await clients[1].query('select pg_backend_pid()')).rows[0])[0];
    const pending=clients[1].query(pendingSQL).then(()=>({ok:true}),error=>({ok:false,error}));
    let blocked=false;
    for(let i=0;i<100;i++){
     blocked=Boolean(await scalar(`select cardinality(pg_blocking_pids(${pid}))>0`));
     if(blocked)break;await new Promise(r=>setTimeout(r,10));
    }
    equal(blocked,true);
    await db.exec(`update public.organization_memberships set active=false where organization_id='${org}' and user_id='${owner}'`);
    await clients[0].exec('rollback');
    const result=await pending;equal(result.ok,false);equal(result.error?.message,'group_finance_manager_required');
    await db.exec(`update public.organization_memberships set active=true where organization_id='${org}' and user_id='${owner}'`);
   }
  }finally{await Promise.all(clients.map(c=>c.close()));}
 }
 await db.exec(`reset role;alter table public.performer_profiles add column display_name text default 'Synthetic';
  alter table public.locations add column if not exists active boolean default true,add column name text default 'Synthetic branch',add column address text default '';
  alter table public.organization_memberships add column is_bookable boolean default true;
  insert into public.organization_group_booking_settings(organization_id,enabled) values('${org}',true) on conflict(organization_id) do update set enabled=true;
  create table public.group_reminder_settings_candidate(organization_id uuid primary key,enabled boolean default false,worker_ready boolean default false);
  create table public.notification_outbox(id uuid primary key,organization_id uuid,group_participant_id uuid,dispatcher text,status text,channel text,next_attempt_at timestamptz,last_error_code text,created_at timestamptz);`);
 await db.exec(definition('supabase-migration-v100.sql','get_minuta_group_booking_role'));
 await db.exec(definition('supabase-migration-v80.sql','get_minuta_group_booking_admin'));
 await db.exec(read('recovery/candidates/group-participant/archive-candidate.sql'));await db.exec(read('recovery/candidates/group-participant/archive-rollback.sql'));
 await db.exec(read('recovery/candidates/group-participant/archive-candidate.sql'));
 await asOwner();
 const hide=(hidden,request=req(),event=uuid(2),organization=org)=>`select public.set_group_event_hidden_candidate('${organization}','${event}',${hidden},'Synthetic correction','${request}')`;
 await rejects(hide(true),'cancel_event_and_participants_before_hiding');
 await db.exec(`reset role;update public.group_booking_events set status='cancelled' where id='${uuid(2)}';`);await asOwner();
 await rejects(hide(true),'cancel_event_and_participants_before_hiding');
 await db.exec(`reset role;update public.group_booking_participants set status='cancelled' where event_id='${uuid(2)}';`);await asOwner();
 const hideRequest=req(),hidden=await scalar(hide(true,hideRequest));equal(hidden.hidden,true);equal((await scalar(hide(true,hideRequest))).replayed,true);
 await db.exec(`reset role;update public.organization_memberships set role='admin' where user_id='${outsider}';select set_config('request.jwt.claim.sub','${outsider}',false);set role authenticated`);
 await rejects(accrueSQL,'group_finance_request_conflict');
 await rejects(hide(true,hideRequest),'group_visibility_request_conflict');
 await db.exec(`reset role;update public.organization_memberships set role='specialist' where user_id='${outsider}'`);await asOwner();
 await rejects(hide(false,hideRequest),'group_visibility_request_conflict');
 await rejects(hide(true,req(),uuid(999)),'group_visibility_event_denied');
 const workspace=include=>scalar(`select public.get_group_workspace_candidate('${org}',current_date-30,current_date+30,${include})`);
 const projectionSummary=(await workspace(true)).events.find(e=>e.id===uuid(31)).participants.find(x=>x.id===uuid(30)).finance;
 equal(projectionSummary.net_received_minor,40000);equal(projectionSummary.credit_minor,40000);equal(projectionSummary.debt_minor,0);
 equal((await workspace(false)).events.some(e=>e.id===uuid(2)),false);
 const restoredHistory=(await workspace(true)).events.find(e=>e.id===uuid(2));equal(restoredHistory.hidden,true);
 equal(restoredHistory.participants.find(x=>x.id===p).finance.net_received_minor,0);
 equal(restoredHistory.participants.find(x=>x.id===adjust).finance.debt_minor,2000*(native?1:3));
 await rejects(`update public.group_event_visibility_candidate set hidden=false`,'permission denied');
 await db.exec('reset role');await rejects(`update public.group_booking_events set title='Changed' where id='${uuid(2)}'`,'restore_hidden_group_before_editing');
 await rejects(`update public.group_booking_participants set status='confirmed' where id='${p}'`,'restore_hidden_group_before_editing');
 await asOwner();await scalar(hide(false));equal((await workspace(false)).events.some(e=>e.id===uuid(2)),true);
 await db.exec(`reset role;select set_config('request.jwt.claim.sub','${outsider}',false);set role authenticated`);
 await rejects(hide(true),'group_visibility_manager_required');await rejects(`select public.get_group_workspace_candidate('${org}',current_date-30,current_date+30,true)`,'group_visibility_manager_required');
 const specialist=await workspace(false);equal(specialist.role,'specialist');equal(specialist.events.every(e=>e.participants.every(x=>!Object.hasOwn(x,'finance'))),true);
 await db.exec('reset role');await rejects(read('recovery/candidates/group-participant/archive-rollback.sql'),'group_archive_rollback_requires_empty_history');await db.exec('rollback');
 console.log('PASS '+checks+' group finance/archive candidate checks ('+(native?'native PostgreSQL/real pgcrypto/two-connection debt and last-seat races; synthetic cluster':'isolated PGlite/digest shim, not concurrency proof')+')');
}catch(error){console.error(String(error.message).slice(0,600));process.exitCode=1;}
finally{await db.close();}
