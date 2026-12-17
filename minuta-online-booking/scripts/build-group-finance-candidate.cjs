const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),base='f6c024f53fe5117646056cbe85bbb5217c9cb2a2';
const read=name=>execFileSync('git',['cat-file','blob',base+':minuta-online-booking/'+name],{maxBuffer:20000000}).toString().replaceAll('\r','');
function definition(file,name){const text=read(file),start=text.indexOf('create or replace function public.'+name+'(');if(start<0)throw Error('Missing '+name);
 const next=text.indexOf('create or replace function ',start+1),fragment=text.slice(start,next<0?undefined:next);
 const m=fragment.match(/\bas\s+\$([a-z0-9_]*)\$([\s\S]*?)\$\1\$/i);if(!m)throw Error('Unknown function syntax '+name);return {body:m[2],sql:fragment.slice(0,m.index+m[0].length)+';'};
}
const guards=[['supabase-migration-v65.sql','has_organization_role','uuid,text[]'],['supabase-migration-v80.sql','write_minuta_group_booking_audit','uuid,text,uuid,uuid,jsonb'],
 ...['minuta_financial_sha256_v129','require_minuta_financial_manager_v129','protect_minuta_financial_ledger_v129','assert_minuta_financial_transaction_balanced_v129','assert_minuta_financial_postings_balanced_v129'].map(n=>['supabase-migration-v129.sql',n,n.includes('sha256')?'jsonb':n.includes('require_')?'uuid':''])];
const assertFns=guards.map(([file,name,args])=>{const {body,sql}=definition(file,name),hash=crypto.createHash('md5').update(body).digest('hex');return `if not exists(select 1 from pg_proc where oid=to_regprocedure('public.${name}(${args})') and prosecdef=${/security\s+definer/i.test(sql)} and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres' and md5(replace(prosrc,chr(13),''))='${hash}') then raise exception using errcode='55000',message='group_candidate_unknown_${name}'; end if;`;}).join('\n');
const commercial=read('supabase-migration-v147.sql');
const start=commercial.indexOf('alter table public.financial_transactions\n'),end=commercial.indexOf('\ncreate table if not exists public.commercial_sales',start);
if(start<0||end<0)throw Error('Unknown v147 constraint source');
const expected=commercial.slice(start,end).replace('alter table public.financial_transactions','alter table group_expected_finance_constraints');
const prefix=`begin;
set local lock_timeout='10s';set local statement_timeout='2min';
do $guard$ begin
 ${assertFns}
 if to_regclass('public.group_booking_events') is null or to_regclass('public.group_booking_participants') is null
  or to_regclass('public.financial_transactions') is null or to_regclass('public.financial_postings') is null then
  raise exception using errcode='55000',message='group_candidate_missing_schema';end if;
end $guard$;
do $state$ declare item record;begin
 for item in select unnest(array['group_booking_events','group_booking_participants','group_booking_audit_log','financial_transactions','financial_postings']) name loop
  if not exists(select 1 from pg_class where oid=to_regclass('public.'||item.name) and relrowsecurity) then raise exception 'group_candidate_unknown_rls:%',item.name;end if;
 end loop;
 if (select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and (
  (tgrelid='public.financial_transactions'::regclass and tgname='financial_transactions_immutable_v129' and tgtype=27 and tgfoid='public.protect_minuta_financial_ledger_v129()'::regprocedure)
  or (tgrelid='public.financial_postings'::regclass and tgname='financial_postings_immutable_v129' and tgtype=27 and tgfoid='public.protect_minuta_financial_ledger_v129()'::regprocedure)
  or (tgrelid='public.financial_transactions'::regclass and tgname='financial_transactions_balanced_v129' and tgtype=21 and tgdeferrable and tginitdeferred and tgfoid='public.assert_minuta_financial_transaction_balanced_v129()'::regprocedure)
  or (tgrelid='public.financial_postings'::regclass and tgname='financial_postings_balanced_v129' and tgtype=29 and tgdeferrable and tginitdeferred and tgfoid='public.assert_minuta_financial_postings_balanced_v129()'::regprocedure)))<>4 then raise exception 'group_candidate_unknown_ledger_triggers';end if;
end $state$;
create temporary table group_expected_finance_constraints(operation_type text,source_type text,reversal_of uuid,source_id uuid) on commit drop;
${expected}
create table public.group_finance_original_checks_candidate(name text primary key,definition text not null,applied_definition text);
alter table public.group_finance_original_checks_candidate enable row level security;
revoke all on public.group_finance_original_checks_candidate from public,anon,authenticated,service_role;
do $checks$ declare item record; new_shape text:=$shape$(operation_type in('group_complete_and_accrue','group_receipt','group_refund') and source_type='group_finance_source' and reversal_of is null)$shape$;
begin
 if (select count(*) from pg_constraint where conrelid='public.financial_transactions'::regclass and contype='c' and (pg_get_constraintdef(oid) like '%operation_type%' or pg_get_constraintdef(oid) like '%source_type%'))<>3 then raise exception 'group_candidate_unknown_finance_checks';end if;
 for item in select expected.conname,pg_get_constraintdef(expected.oid) definition,actual.oid actual_oid from pg_constraint expected
  left join pg_constraint actual on actual.conrelid='public.financial_transactions'::regclass and actual.conname=expected.conname
  where expected.conrelid='group_expected_finance_constraints'::regclass loop
  if item.actual_oid is null or pg_get_constraintdef(item.actual_oid)<>item.definition or not (select convalidated from pg_constraint where oid=item.actual_oid) then raise exception 'group_candidate_unknown_finance_check:%',item.conname;end if;
  insert into public.group_finance_original_checks_candidate(name,definition) values(item.conname,item.definition);
  execute format('alter table public.financial_transactions drop constraint %I',item.conname);
  execute format('alter table public.financial_transactions add constraint %I check ((%s) or (%s))',item.conname,substring(item.definition from 7),new_shape);
  update public.group_finance_original_checks_candidate set applied_definition=(select pg_get_constraintdef(oid) from pg_constraint where conrelid='public.financial_transactions'::regclass and conname=item.conname) where name=item.conname;
 end loop;
end $checks$;
`;
const dir=path.join(root,'recovery/candidates/group-participant');
// Accept the two exact published v163 bodies (before/after v201 date fix).
// Snapshot the actual definition, not an inferred recreation of its grants.
const projection=`
create table public.group_finance_original_functions_candidate(identity text primary key,definition text not null,applied_md5 text);
alter table public.group_finance_original_functions_candidate enable row level security;
revoke all on public.group_finance_original_functions_candidate from public,anon,authenticated,service_role;
do $projection$ declare target regprocedure;body text;ddl text;begin
 target:='public.minuta_finance_event_rows_v163(uuid,timestamptz,timestamptz,uuid)'::regprocedure;
 select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into strict body,ddl from pg_proc
  where oid=target and prosecdef and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres';
 if md5(body) not in('f3a1722dab47096327201a2d25986beb','eb94d6b0217f318dd6afdd00e1c6417f','bdd4f0d7ecb01d143e6f9d0a8775953f') then raise exception 'group_finance_unknown_projection';end if;
 insert into public.group_finance_original_functions_candidate values(target::text,pg_get_functiondef(target),null);
 execute replace(ddl,body,body||E'\\n union all select * from public.group_finance_cash_rows_candidate(p_organization,p_period_start,p_period_end,p_performer)\\n');
 target:=to_regprocedure('public.minuta_branch_finance_v201(uuid,date,date,uuid,integer,timestamptz,text,uuid)');
 if target is not null then
  select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into strict body,ddl from pg_proc
   where oid=target and prosecdef and proconfig=array['search_path=""']::text[] and pg_get_userbyid(proowner)='postgres';
  if md5(body)<>'a585bac5de5d1aa837b5cce774ab1834' then raise exception 'group_finance_unknown_branch_projection';end if;
  insert into public.group_finance_original_functions_candidate values(target::text,pg_get_functiondef(target),null);
  ddl:=replace(ddl,'where coalesce(b.location_id,manual.location_id,period.location_id)=p_location',
   'where coalesce(case when base.source_type=''group_finance_source'' then (select (s.receipt->>''location_id'')::uuid from public.group_finance_sources_candidate s where s.id=base.source_id and s.organization_id=p_organization and s.transaction_id=base.id) end,b.location_id,manual.location_id,period.location_id)=p_location');
  if ddl=replace(pg_get_functiondef(target),chr(13),'') then raise exception 'group_finance_missing_branch_anchor';end if;
  execute ddl;
 end if;
 update public.group_finance_original_functions_candidate original set applied_md5=(select md5(prosrc) from pg_proc where oid=to_regprocedure(original.identity));
end $projection$;
`;
const result=prefix+fs.readFileSync(path.join(dir,'finance-body.sql'),'utf8')+'\n'+fs.readFileSync(path.join(dir,'finance-projection.sql'),'utf8')+projection+'\ncommit;\n';
fs.writeFileSync(path.join(dir,'finance-candidate.sql'),result);
console.log('Generated guarded unnumbered finance candidate; source only, not applied.');
