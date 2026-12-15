const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const base=fs.readFileSync(path.join(root,'supabase-migration-v166.sql'),'utf8').replace(/\r\n/g,'\n');
const start=base.indexOf('create or replace function public.adjust_minuta_loyalty_progress_v166(');
const end=base.indexOf('revoke all on function public.adjust_minuta_loyalty_progress_v166',start);
if(start<0||end<start)throw Error('Missing original loyalty core');
const original=base.slice(start,end),body=original.match(/\$\$([\s\S]*)\$\$/)[1];
function replaceOnce(source,old,next){if(source.split(old).length!==2)throw Error('Loyalty core source drift: '+old);return source.replace(old,next);}
let core=replaceOnce(original,'function public.adjust_minuta_loyalty_progress_v166(','function public.apply_minuta_loyalty_progress_v208(');
core=replaceOnce(core,'p_reason text,p_request_id uuid','p_reason text,p_request_id uuid,p_automated boolean');
core=replaceOnce(core,'v_role:=public.get_minuta_loyalty_program_role_v166(p_organization);','-- Authorization belongs to the public wrapper or the private referral reconciler.');
core=replaceOnce(core,'if v_progress<0 or v_progress>v_rule.goal_visits then','if (v_progress<0 and not p_automated) or v_progress>v_rule.goal_visits then');
core=replaceOnce(core,"'manual_adjustment',p_delta,v_progress,btrim(p_reason)","'manual_adjustment',p_delta,greatest(0,v_progress),btrim(p_reason)");
core=replaceOnce(core,'then v_progress else 0 end','then greatest(0,v_progress) else 0 end');
const hash=crypto.createHash('sha256').update(body).digest('hex');
const protectedBody=replaceOnce(body,'v_role:=public.get_minuta_loyalty_program_role_v166(p_organization);',"v_role:=public.get_minuta_loyalty_program_role_v166(p_organization);\n  -- referral_legacy_scope_protection\n  if v_role is null then raise exception using errcode='42501',message='loyalty_program_management_denied';end if;");
const protectedHash=crypto.createHash('sha256').update(protectedBody).digest('hex');
const previewSource=fs.readFileSync(path.join(root,'supabase-candidate-loyalty-adjustment-preview.sql'),'utf8').replace(/\r\n/g,'\n');
const compat=[['preview_minuta_loyalty_adjustment_v166','uuid,uuid,integer'],['confirm_minuta_loyalty_adjustment_v166','uuid,uuid,integer,text,uuid,integer,integer,uuid']].map(([name,args])=>{
 const start=previewSource.indexOf('create function public.'+name+'('),end=previewSource.indexOf('revoke all on function public.'+name,start);
 if(start<0||end<start)throw Error('Missing existing preview core');
 const body=previewSource.slice(start,end).match(/\$\$([\s\S]*)\$\$/)[1];
 return{signature:'public.'+name+'('+args+')',hash:crypto.createHash('sha256').update(body).digest('hex')};
});
const sql=`-- Generated from the existing v166 engine by scripts/build-referral-migration-v208.cjs.
-- Rewards, balances and cycles remain in the existing loyalty tables.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$begin
 if coalesce((select encode(pg_catalog.sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex')
     from pg_proc where oid='public.adjust_minuta_loyalty_progress_v166(uuid,uuid,integer,text,uuid)'::regprocedure)
    in ('${hash}','${protectedHash}'),false) is not true then
  raise exception using errcode='55000',message='referral_loyalty_source_drift';end if;
end $$;
create table public.referral_source_v208(id boolean primary key default true check(id),definition text not null);
insert into public.referral_source_v208(definition) select pg_get_functiondef('public.adjust_minuta_loyalty_progress_v166(uuid,uuid,integer,text,uuid)'::regprocedure);
create table public.referral_compat_source_v208(signature text primary key,definition text not null);
revoke all on public.referral_compat_source_v208 from public,anon,authenticated,service_role;
-- Existing confirmation/preview also acquire the v166 account lock. Qualify
-- them before installing an organization-first writer, preserving their bodies.
do $compat$ declare r record;v_oid oid;v_body text;v_definition text;begin
 for r in select * from (values ${compat.map(c=>`('${c.signature}','${c.hash}')`).join(',')}) as c(signature,expected_hash) loop
  v_oid:=to_regprocedure(r.signature);
  if v_oid is null then continue;end if;
  select replace(prosrc,chr(13),'') into v_body from pg_proc where oid=v_oid;
  if encode(pg_catalog.sha256(convert_to(v_body,'UTF8')),'hex')<>r.expected_hash then
   raise exception using errcode='55000',message='referral_preview_source_drift';end if;
  v_definition:=pg_get_functiondef(v_oid);
  insert into public.referral_compat_source_v208 values(r.signature,v_definition);
  execute replace(v_definition,
   $old$perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||p_client_account::text,16602));$old$,
   $new$perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||p_client_account::text,16602));$new$);
 end loop;
end $compat$;
create table public.referral_settings_v208(
 organization_id uuid primary key references public.organizations(id) on delete restrict,
 enabled boolean not null default false,revision integer not null default 1,updated_by uuid references auth.users(id),updated_at timestamptz not null default now());
create table public.referral_codes_v208(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id) on delete restrict,
 inviter_account_id uuid not null references public.client_accounts(id) on delete restrict,
 code text not null check(code ~ '^[A-F0-9]{12}$'),unique(organization_id,inviter_account_id),unique(organization_id,code),unique(id,organization_id));
create table public.referrals_v208(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id) on delete restrict,
 inviter_account_id uuid not null references public.client_accounts(id) on delete restrict,
 invited_account_id uuid not null references public.client_accounts(id) on delete restrict,
 created_at timestamptz not null default now(),check(inviter_account_id<>invited_account_id),unique(organization_id,invited_account_id));
create index on public.referrals_v208(organization_id,inviter_account_id);
create table public.referral_credits_v208(
 id uuid primary key,referral_id uuid not null references public.referrals_v208(id) on delete restrict,
 booking_id uuid not null references public.bookings(id) on delete restrict,
 account_id uuid not null references public.loyalty_program_accounts_v166(id) on delete restrict,
 cycle_number integer not null,active boolean not null default true,created_at timestamptz not null default now(),reversed_at timestamptz);
create unique index on public.referral_credits_v208(referral_id) where active;
do $$declare t text;begin
 foreach t in array array['referral_source_v208','referral_settings_v208','referral_codes_v208','referrals_v208','referral_credits_v208'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;
${core}
revoke all on function public.apply_minuta_loyalty_progress_v208(uuid,uuid,integer,text,uuid,boolean) from public,anon,authenticated,service_role;
create or replace function public.adjust_minuta_loyalty_progress_v166(
 p_organization uuid,p_client_account uuid,p_delta integer,p_reason text,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$begin
 if coalesce(public.get_minuta_loyalty_program_role_v166(p_organization) not in ('owner','admin'),true) then
  raise exception using errcode='42501',message='loyalty_program_management_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
 return public.apply_minuta_loyalty_progress_v208(p_organization,p_client_account,p_delta,p_reason,p_request_id,false);
end $$;

create function public.reconcile_minuta_referral_v208(p_referral uuid)
returns void language plpgsql security definer set search_path='' as $$
declare r public.referrals_v208%rowtype;c public.referral_credits_v208%rowtype;
 a public.loyalty_program_accounts_v166%rowtype;w public.loyalty_program_rewards_v166%rowtype;
 v_booking uuid;v_credit uuid;v_cycle integer;v_count integer;v_goal integer;v_result jsonb;v_replacement uuid;
begin
 select * into r from public.referrals_v208 where id=p_referral;
 if not found then return;end if;
 perform pg_advisory_xact_lock(hashtextextended(r.organization_id::text,20800));
 select * into c from public.referral_credits_v208 where referral_id=r.id and active for update;
 -- Use the same completion/time rules as v166, with actual positive full payment.
 select b.id into v_booking from public.bookings b join public.booking_outcomes o on o.booking_id=b.id
 where b.organization_id=r.organization_id and b.client_account_id=r.invited_account_id and b.status<>'cancelled'
   and o.visit_status='completed' and o.payment_method<>'unpaid' and o.amount_rub>0
   and o.amount_rub>=coalesce(nullif(o.calculated_amount_rub,0),b.total_price_rub)
   and b.booking_date+b.booking_time<=timezone('Europe/Samara',now())
 order by b.booking_date,b.booking_time,b.id limit 1;
 if c.id is not null and c.booking_id is not distinct from v_booking then return;end if;
 if c.id is not null then
  perform pg_advisory_xact_lock(hashtextextended(r.organization_id::text||':'||r.inviter_account_id::text,16602));
  select * into a from public.loyalty_program_accounts_v166 where id=c.account_id for update;
  select * into w from public.loyalty_program_rewards_v166 where account_id=a.id and cycle_number=c.cycle_number for update;
  v_replacement:=null;
  if w.status='pending' and a.cycle_number>c.cycle_number then
   select booking_id into v_replacement from public.loyalty_program_visits_v166
    where account_id=a.id and cycle_number>c.cycle_number and reversed_at is null order by cycle_number,credited_at,booking_id limit 1 for update;
  end if;
  if v_replacement is not null then
   update public.loyalty_program_visits_v166 set cycle_number=c.cycle_number,rule_id=w.rule_id where booking_id=v_replacement;
  elsif w.status='pending' and a.cycle_number=c.cycle_number+1 and a.manual_progress=0 then
   select goal_visits into v_goal from public.loyalty_program_rules_v166 where id=w.rule_id;
   select count(*) into v_count from public.loyalty_program_visits_v166 where account_id=a.id and cycle_number=c.cycle_number and reversed_at is null;
   update public.loyalty_program_rewards_v166 set status='voided',updated_at=now() where id=w.id;
   update public.loyalty_program_accounts_v166 set cycle_number=c.cycle_number,current_rule_id=w.rule_id,
    manual_progress=v_goal-v_count-1,updated_at=now() where id=a.id;
   insert into public.loyalty_program_history_v166(organization_id,client_account_id,account_id,rule_id,reward_id,event_type,reason,details)
    values(r.organization_id,r.inviter_account_id,a.id,w.rule_id,w.id,'reward_voided','Реферальный визит отменён',jsonb_build_object('referral_credit',c.id));
  else
   -- Consumed rewards stay in history. Existing negative progress carries debt.
   update public.loyalty_program_accounts_v166 set manual_progress=manual_progress-1,updated_at=now() where id=a.id;
  end if;
  select * into a from public.loyalty_program_accounts_v166 where id=a.id;
  select count(*)+a.manual_progress into v_count from public.loyalty_program_visits_v166 where account_id=a.id and cycle_number=a.cycle_number and reversed_at is null;
  insert into public.loyalty_program_history_v166(organization_id,client_account_id,account_id,rule_id,booking_id,event_type,progress_delta,progress_after,reason,details)
    values(r.organization_id,r.inviter_account_id,a.id,a.current_rule_id,c.booking_id,'manual_adjustment',-1,greatest(0,least(100,v_count)),
    'Отмена реферального прогресса',jsonb_build_object('referral_credit',c.id));
  update public.referral_credits_v208 set active=false,reversed_at=now() where id=c.id;
 end if;
 if v_booking is null or not coalesce((select enabled from public.referral_settings_v208 where organization_id=r.organization_id),false)
   or not coalesce((select enabled from public.loyalty_program_settings_v166 where organization_id=r.organization_id),false)
   or not exists(select 1 from public.loyalty_program_rules_v166 where organization_id=r.organization_id and active) then return;end if;
 perform pg_advisory_xact_lock(hashtextextended(r.organization_id::text||':'||r.inviter_account_id::text,16602));
 select * into a from public.loyalty_program_accounts_v166 where organization_id=r.organization_id and client_account_id=r.inviter_account_id for update;
 v_cycle:=coalesce(a.cycle_number,1);v_credit:=gen_random_uuid();
 v_result:=public.apply_minuta_loyalty_progress_v208(r.organization_id,r.inviter_account_id,1,'Приглашение нового клиента',v_credit,true);
 select * into a from public.loyalty_program_accounts_v166 where organization_id=r.organization_id and client_account_id=r.inviter_account_id;
 insert into public.referral_credits_v208(id,referral_id,booking_id,account_id,cycle_number) values(v_credit,r.id,v_booking,a.id,v_cycle);
end $$;
revoke all on function public.reconcile_minuta_referral_v208(uuid) from public,anon,authenticated,service_role;

create function public.lock_minuta_referral_scope_v208() returns trigger language plpgsql security definer set search_path='' as $$
declare v_org uuid;v_account uuid;v_booking uuid;v_old_org uuid;
begin
 if tg_table_name='bookings' then
  v_org:=new.organization_id;v_account:=new.client_account_id;
  if tg_op='UPDATE' then v_old_org:=old.organization_id;end if;
 else
  if tg_op='DELETE' then v_booking:=old.booking_id;else v_booking:=new.booking_id;end if;
  select organization_id,client_account_id into v_org,v_account from public.bookings where id=v_booking;
 end if;
 -- Stable organization lock order precedes v166 account locks, also on rebind.
 for v_org in select distinct x from unnest(array[v_org,v_old_org]) x where x is not null order by x loop
  if coalesce((select enabled from public.referral_settings_v208 where organization_id=v_org),false)
    or exists(select 1 from public.referrals_v208 where organization_id=v_org) then
    perform pg_advisory_xact_lock(hashtextextended(v_org::text,20800));
  end if;
 end loop;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create function public.sync_minuta_referral_v208() returns trigger language plpgsql security definer set search_path='' as $$
declare v_booking uuid;v_org uuid;v_account uuid;r record;
begin
 if tg_table_name='bookings' then v_booking:=new.id;elsif tg_op='DELETE' then v_booking:=old.booking_id;else v_booking:=new.booking_id;end if;
 select organization_id,client_account_id into v_org,v_account from public.bookings where id=v_booking;
 for r in select ref.id from public.referrals_v208 ref where (ref.organization_id=v_org and ref.invited_account_id=v_account)
  or exists(select 1 from public.referral_credits_v208 c where c.referral_id=ref.id and c.booking_id=v_booking and c.active) loop
  perform public.reconcile_minuta_referral_v208(r.id);
 end loop;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function public.lock_minuta_referral_scope_v208(),public.sync_minuta_referral_v208() from public,anon,authenticated,service_role;
create trigger a_referral_scope_v208 before insert or update or delete on public.booking_outcomes for each row execute function public.lock_minuta_referral_scope_v208();
create trigger referral_sync_v208 after insert or update or delete on public.booking_outcomes for each row execute function public.sync_minuta_referral_v208();
create trigger a_referral_scope_v208 before update on public.bookings for each row execute function public.lock_minuta_referral_scope_v208();
create trigger referral_sync_v208 after update of status,client_account_id,organization_id,booking_date,booking_time,total_price_rub on public.bookings for each row execute function public.sync_minuta_referral_v208();
`;
const rpc=fs.readFileSync(path.join(root,'scripts/referral-rpc-v208.sql'),'utf8');
fs.writeFileSync(path.join(root,'supabase-migration-v208-referrals.sql'),sql+'\n'+rpc+'\ncommit;\n');
console.log('Referral migration generated from pinned v166 core '+hash);
