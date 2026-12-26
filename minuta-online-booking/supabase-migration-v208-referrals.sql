-- Generated from the existing v166 engine by scripts/build-referral-migration-v208.cjs.
-- Rewards, balances and cycles remain in the existing loyalty tables.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$begin
 if coalesce((select encode(pg_catalog.sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex')
     from pg_proc where oid='public.adjust_minuta_loyalty_progress_v166(uuid,uuid,integer,text,uuid)'::regprocedure)
    in ('fa371d0e76e67a31960d715e4a48ab3fdd17905e865c1305de3d979f3bb58a65','8aa71f2ab60a24cd5431c1e3e4ab274b6c857ff3d7df9bb415c7103626fe0d75'),false) is not true then
  raise exception using errcode='55000',message='referral_loyalty_source_drift';end if;
end $$;
create table public.referral_source_v208(id boolean primary key default true check(id),definition text not null);
insert into public.referral_source_v208(definition) select pg_get_functiondef('public.adjust_minuta_loyalty_progress_v166(uuid,uuid,integer,text,uuid)'::regprocedure);
create table public.referral_compat_source_v208(signature text primary key,definition text not null);
revoke all on public.referral_compat_source_v208 from public,anon,authenticated,service_role;
-- Existing confirmation/preview also acquire the v166 account lock. Qualify
-- them before installing an organization-first writer, preserving their bodies.
do $compat$ declare r record;v_oid oid;v_body text;v_definition text;begin
 for r in select * from (values ('public.preview_minuta_loyalty_adjustment_v166(uuid,uuid,integer)','cfc75daaf71d2cfb0792bcdbe3fd5d2a7e8898347addf6dac84d22e870f2ac30',$old$perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||p_client_account::text,16602));$old$,$new$perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||p_client_account::text,16602));$new$),('public.confirm_minuta_loyalty_adjustment_v166(uuid,uuid,integer,text,uuid,integer,integer,uuid)','e4dbb0254b765b2afc1c9d08b32ce4f773c7f6079b16366c4306ffa5cbf5cd8b',$old$perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||p_client_account::text,16602));$old$,$new$perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||p_client_account::text,16602));$new$),('public.reconcile_minuta_loyalty_booking_v166(uuid)','842a173e47e6409a940b493e046353aab5bf096c72debf679a4c96d9d31988b9',$old$
declare
  v_booking public.bookings%rowtype; v_outcome public.booking_outcomes%rowtype;
  v_visit public.loyalty_program_visits_v166%rowtype;
  v_rule public.loyalty_program_rules_v166%rowtype;
  v_account public.loyalty_program_accounts_v166%rowtype;
  v_reward public.loyalty_program_rewards_v166%rowtype;
  v_replacement public.loyalty_program_visits_v166%rowtype;
  v_qualifies boolean; v_progress integer; v_count integer;
begin
  if p_booking is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_booking::text,16601));
  select * into v_booking from public.bookings booking where booking.id=p_booking;
  if v_booking.id is null or v_booking.organization_id is null or v_booking.client_account_id is null then return; end if;
  select * into v_outcome from public.booking_outcomes outcome where outcome.booking_id=p_booking;
  v_qualifies:=v_booking.status<>'cancelled' and v_outcome.visit_status='completed'
    and v_booking.booking_date+v_booking.booking_time<=timezone('Europe/Samara',now());
  select * into v_visit from public.loyalty_program_visits_v166 visit where visit.booking_id=p_booking for update;

  if not v_qualifies then
    if v_visit.booking_id is null or v_visit.reversed_at is not null then return; end if;
    update public.loyalty_program_visits_v166 set reversed_at=now(),reversal_reason=
      case when v_booking.status='cancelled' then 'Запись отменена' else 'Визит больше не завершён' end
    where booking_id=p_booking returning * into v_visit;
    select * into v_account from public.loyalty_program_accounts_v166 where id=v_visit.account_id for update;
    select * into v_reward from public.loyalty_program_rewards_v166
      where organization_id=v_visit.organization_id and account_id=v_visit.account_id and cycle_number=v_visit.cycle_number for update;
    if v_reward.status='pending' then
      select * into v_replacement from public.loyalty_program_visits_v166 visit
      where visit.account_id=v_visit.account_id and visit.cycle_number>v_visit.cycle_number and visit.reversed_at is null
      order by visit.cycle_number,visit.credited_at,visit.booking_id limit 1 for update;
      if v_replacement.booking_id is not null then
        -- Keep a still-valid pending entitlement by moving the earliest later
        -- completed visit into the gap left by this reversal.
        update public.loyalty_program_visits_v166 set cycle_number=v_visit.cycle_number,rule_id=v_visit.rule_id
        where booking_id=v_replacement.booking_id;
      else
        update public.loyalty_program_rewards_v166 set status='voided',updated_at=now() where id=v_reward.id;
        insert into public.loyalty_program_history_v166(
          organization_id,client_account_id,account_id,rule_id,booking_id,reward_id,event_type,reason,details
        ) values(v_visit.organization_id,v_visit.client_account_id,v_visit.account_id,v_visit.rule_id,p_booking,
          v_reward.id,'reward_voided','Завершённый визит отменён или изменён',jsonb_build_object('cycle_number',v_visit.cycle_number));
        if v_account.cycle_number=v_visit.cycle_number+1 and v_account.manual_progress=0 then
          update public.loyalty_program_accounts_v166 set cycle_number=v_visit.cycle_number,
            current_rule_id=v_visit.rule_id,updated_at=now() where id=v_account.id;
          v_account.cycle_number:=v_visit.cycle_number;
        end if;
      end if;
    elsif v_reward.status in ('redeemed','expired') and v_account.cycle_number>v_visit.cycle_number then
      -- A final reward stays in history; compensate its invalidated source by
      -- requiring one additional completed visit in the current cycle.
      update public.loyalty_program_accounts_v166 set manual_progress=manual_progress-1,updated_at=now()
      where id=v_account.id returning * into v_account;
    end if;
    select count(*)+case when v_account.cycle_number=v_visit.cycle_number then v_account.manual_progress else 0 end into v_progress
    from public.loyalty_program_visits_v166 visit
    where visit.account_id=v_visit.account_id and visit.cycle_number=v_visit.cycle_number and visit.reversed_at is null;
    insert into public.loyalty_program_history_v166(
      organization_id,client_account_id,account_id,rule_id,booking_id,event_type,progress_delta,progress_after,reason,details
    ) values(v_visit.organization_id,v_visit.client_account_id,v_visit.account_id,v_visit.rule_id,p_booking,
      'visit_reversed',-1,greatest(0,v_progress),v_visit.reversal_reason,jsonb_build_object(
        'cycle_number',v_visit.cycle_number,'replacement_booking_id',v_replacement.booking_id));
    return;
  end if;

  if v_visit.booking_id is not null and v_visit.reversed_at is null then return; end if;
  if not coalesce((select enabled from public.loyalty_program_settings_v166 where organization_id=v_booking.organization_id),false) then return; end if;
  select * into v_rule from public.loyalty_program_rules_v166
  where organization_id=v_booking.organization_id and active;
  -- The completion event is authoritative. A booking may have been scheduled
  -- before the program was enabled and still be the first visit completed
  -- afterwards. Existing outcomes are never backfilled by this migration.
  if v_rule.id is null then return; end if;

  insert into public.loyalty_program_accounts_v166(organization_id,client_account_id,current_rule_id)
  values(v_booking.organization_id,v_booking.client_account_id,v_rule.id)
  on conflict(organization_id,client_account_id) do nothing;
  select * into v_account from public.loyalty_program_accounts_v166
  where organization_id=v_booking.organization_id and client_account_id=v_booking.client_account_id for update;
  select * into v_rule from public.loyalty_program_rules_v166 where id=v_account.current_rule_id;

  if v_visit.booking_id is null then
    insert into public.loyalty_program_visits_v166(
      booking_id,organization_id,account_id,client_account_id,rule_id,cycle_number
    ) values(p_booking,v_booking.organization_id,v_account.id,v_booking.client_account_id,v_rule.id,v_account.cycle_number);
  else
    update public.loyalty_program_visits_v166 set reversed_at=null,reversal_reason=null,credited_at=now(),
      account_id=v_account.id,rule_id=v_rule.id,cycle_number=v_account.cycle_number
    where booking_id=p_booking;
  end if;
  select count(*)+v_account.manual_progress into v_progress
  from public.loyalty_program_visits_v166 visit
  where visit.account_id=v_account.id and visit.cycle_number=v_account.cycle_number and visit.reversed_at is null;
  insert into public.loyalty_program_history_v166(
    organization_id,client_account_id,account_id,rule_id,booking_id,event_type,progress_delta,progress_after,details
  ) values(v_booking.organization_id,v_booking.client_account_id,v_account.id,v_rule.id,p_booking,
    'visit_counted',1,least(v_progress,v_rule.goal_visits),jsonb_build_object('cycle_number',v_account.cycle_number));

  if v_progress>=v_rule.goal_visits then
    insert into public.loyalty_program_rewards_v166(
      organization_id,account_id,client_account_id,rule_id,cycle_number,reward_kind,reward_value,
      reward_title,reward_terms,expires_at
    ) values(
      v_booking.organization_id,v_account.id,v_booking.client_account_id,v_rule.id,v_account.cycle_number,
      v_rule.reward_kind,v_rule.reward_value,v_rule.reward_title,v_rule.reward_terms,
      case when v_rule.validity_days is null then null else now()+make_interval(days=>v_rule.validity_days) end
    ) on conflict(organization_id,account_id,cycle_number) do update set
      status='pending',issued_at=now(),expires_at=excluded.expires_at,redeemed_at=null,redeemed_booking_id=null,
      redemption_request_id=null,redemption_reason=null,updated_at=now()
      where public.loyalty_program_rewards_v166.status='voided'
    returning * into v_reward;
    if v_reward.id is not null then
      insert into public.loyalty_program_history_v166(
        organization_id,client_account_id,account_id,rule_id,booking_id,reward_id,event_type,progress_after,details
      ) values(v_booking.organization_id,v_booking.client_account_id,v_account.id,v_rule.id,p_booking,v_reward.id,
        'reward_issued',0,jsonb_build_object('cycle_number',v_account.cycle_number,'reward_title',v_rule.reward_title));
      select * into v_rule from public.loyalty_program_rules_v166
        where organization_id=v_booking.organization_id and active;
      update public.loyalty_program_accounts_v166 set cycle_number=cycle_number+1,current_rule_id=v_rule.id,
        manual_progress=0,updated_at=now() where id=v_account.id;
    end if;
  end if;
end $old$,$new$
declare
  v_booking public.bookings%rowtype; v_outcome public.booking_outcomes%rowtype;
  v_visit public.loyalty_program_visits_v166%rowtype;
  v_rule public.loyalty_program_rules_v166%rowtype;
  v_account public.loyalty_program_accounts_v166%rowtype;
  v_reward public.loyalty_program_rewards_v166%rowtype;
  v_replacement public.loyalty_program_visits_v166%rowtype;
  v_qualifies boolean; v_progress integer; v_count integer;
begin
  if p_booking is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_booking::text,16601));
  select * into v_booking from public.bookings booking where booking.id=p_booking;
  if v_booking.id is null or v_booking.organization_id is null or v_booking.client_account_id is null then return; end if;
  select * into v_outcome from public.booking_outcomes outcome where outcome.booking_id=p_booking;
  v_qualifies:=v_booking.status<>'cancelled' and v_outcome.visit_status='completed'
    and v_booking.booking_date+v_booking.booking_time<=timezone('Europe/Samara',now());
  select * into v_visit from public.loyalty_program_visits_v166 visit where visit.booking_id=p_booking for update;

  if not v_qualifies then
    if v_visit.booking_id is null or v_visit.reversed_at is not null then return; end if;
    update public.loyalty_program_visits_v166 set reversed_at=now(),reversal_reason=
      case when v_booking.status='cancelled' then 'Запись отменена' else 'Визит больше не завершён' end
    where booking_id=p_booking returning * into v_visit;
    -- Referral accounts use the same cancellation path for both contribution
    -- kinds. Non-referral accounts retain their existing cycle handling.
    if exists(select 1 from public.referral_credits_v208 where account_id=v_visit.account_id) then
      perform public.reverse_minuta_loyalty_unit_v208(v_visit.account_id,v_visit.cycle_number,p_booking,null,false);
      return;
    end if;
    select * into v_account from public.loyalty_program_accounts_v166 where id=v_visit.account_id for update;
    select * into v_reward from public.loyalty_program_rewards_v166
      where organization_id=v_visit.organization_id and account_id=v_visit.account_id and cycle_number=v_visit.cycle_number for update;
    if v_reward.status='pending' then
      select * into v_replacement from public.loyalty_program_visits_v166 visit
      where visit.account_id=v_visit.account_id and visit.cycle_number>v_visit.cycle_number and visit.reversed_at is null
      order by visit.cycle_number,visit.credited_at,visit.booking_id limit 1 for update;
      if v_replacement.booking_id is not null then
        -- Keep a still-valid pending entitlement by moving the earliest later
        -- completed visit into the gap left by this reversal.
        update public.loyalty_program_visits_v166 set cycle_number=v_visit.cycle_number,rule_id=v_visit.rule_id
        where booking_id=v_replacement.booking_id;
      else
        update public.loyalty_program_rewards_v166 set status='voided',updated_at=now() where id=v_reward.id;
        insert into public.loyalty_program_history_v166(
          organization_id,client_account_id,account_id,rule_id,booking_id,reward_id,event_type,reason,details
        ) values(v_visit.organization_id,v_visit.client_account_id,v_visit.account_id,v_visit.rule_id,p_booking,
          v_reward.id,'reward_voided','Завершённый визит отменён или изменён',jsonb_build_object('cycle_number',v_visit.cycle_number));
        if v_account.cycle_number=v_visit.cycle_number+1 and v_account.manual_progress=0 then
          update public.loyalty_program_accounts_v166 set cycle_number=v_visit.cycle_number,
            current_rule_id=v_visit.rule_id,updated_at=now() where id=v_account.id;
          v_account.cycle_number:=v_visit.cycle_number;
        end if;
      end if;
    elsif v_reward.status in ('redeemed','expired') and v_account.cycle_number>v_visit.cycle_number then
      -- A final reward stays in history; compensate its invalidated source by
      -- requiring one additional completed visit in the current cycle.
      update public.loyalty_program_accounts_v166 set manual_progress=manual_progress-1,updated_at=now()
      where id=v_account.id returning * into v_account;
    end if;
    select count(*)+case when v_account.cycle_number=v_visit.cycle_number then v_account.manual_progress else 0 end into v_progress
    from public.loyalty_program_visits_v166 visit
    where visit.account_id=v_visit.account_id and visit.cycle_number=v_visit.cycle_number and visit.reversed_at is null;
    insert into public.loyalty_program_history_v166(
      organization_id,client_account_id,account_id,rule_id,booking_id,event_type,progress_delta,progress_after,reason,details
    ) values(v_visit.organization_id,v_visit.client_account_id,v_visit.account_id,v_visit.rule_id,p_booking,
      'visit_reversed',-1,greatest(0,least(100,v_progress)),v_visit.reversal_reason,jsonb_build_object(
        'cycle_number',v_visit.cycle_number,'replacement_booking_id',v_replacement.booking_id));
    return;
  end if;

  if v_visit.booking_id is not null and v_visit.reversed_at is null then return; end if;
  if not coalesce((select enabled from public.loyalty_program_settings_v166 where organization_id=v_booking.organization_id),false) then return; end if;
  select * into v_rule from public.loyalty_program_rules_v166
  where organization_id=v_booking.organization_id and active;
  -- The completion event is authoritative. A booking may have been scheduled
  -- before the program was enabled and still be the first visit completed
  -- afterwards. Existing outcomes are never backfilled by this migration.
  if v_rule.id is null then return; end if;

  insert into public.loyalty_program_accounts_v166(organization_id,client_account_id,current_rule_id)
  values(v_booking.organization_id,v_booking.client_account_id,v_rule.id)
  on conflict(organization_id,client_account_id) do nothing;
  select * into v_account from public.loyalty_program_accounts_v166
  where organization_id=v_booking.organization_id and client_account_id=v_booking.client_account_id for update;
  select * into v_rule from public.loyalty_program_rules_v166 where id=v_account.current_rule_id;

  if v_visit.booking_id is null then
    insert into public.loyalty_program_visits_v166(
      booking_id,organization_id,account_id,client_account_id,rule_id,cycle_number
    ) values(p_booking,v_booking.organization_id,v_account.id,v_booking.client_account_id,v_rule.id,v_account.cycle_number);
  else
    update public.loyalty_program_visits_v166 set reversed_at=null,reversal_reason=null,credited_at=now(),
      account_id=v_account.id,rule_id=v_rule.id,cycle_number=v_account.cycle_number
    where booking_id=p_booking;
  end if;
  select count(*)+v_account.manual_progress into v_progress
  from public.loyalty_program_visits_v166 visit
  where visit.account_id=v_account.id and visit.cycle_number=v_account.cycle_number and visit.reversed_at is null;
  insert into public.loyalty_program_history_v166(
    organization_id,client_account_id,account_id,rule_id,booking_id,event_type,progress_delta,progress_after,details
  ) values(v_booking.organization_id,v_booking.client_account_id,v_account.id,v_rule.id,p_booking,
    'visit_counted',1,greatest(0,least(v_progress,v_rule.goal_visits)),jsonb_build_object('cycle_number',v_account.cycle_number));

  if v_progress>=v_rule.goal_visits then
    insert into public.loyalty_program_rewards_v166(
      organization_id,account_id,client_account_id,rule_id,cycle_number,reward_kind,reward_value,
      reward_title,reward_terms,expires_at
    ) values(
      v_booking.organization_id,v_account.id,v_booking.client_account_id,v_rule.id,v_account.cycle_number,
      v_rule.reward_kind,v_rule.reward_value,v_rule.reward_title,v_rule.reward_terms,
      case when v_rule.validity_days is null then null else now()+make_interval(days=>v_rule.validity_days) end
    ) on conflict(organization_id,account_id,cycle_number) do update set
      status='pending',rule_id=excluded.rule_id,reward_kind=excluded.reward_kind,reward_value=excluded.reward_value,
      reward_title=excluded.reward_title,reward_terms=excluded.reward_terms,issued_at=now(),expires_at=excluded.expires_at,redeemed_at=null,redeemed_booking_id=null,
      redemption_request_id=null,redemption_reason=null,updated_at=now()
      where public.loyalty_program_rewards_v166.status='voided'
    returning * into v_reward;
    if v_reward.id is not null then
      insert into public.loyalty_program_history_v166(
        organization_id,client_account_id,account_id,rule_id,booking_id,reward_id,event_type,progress_after,details
      ) values(v_booking.organization_id,v_booking.client_account_id,v_account.id,v_rule.id,p_booking,v_reward.id,
        'reward_issued',0,jsonb_build_object('cycle_number',v_account.cycle_number,'reward_title',v_rule.reward_title));
      select * into v_rule from public.loyalty_program_rules_v166
        where organization_id=v_booking.organization_id and active;
      update public.loyalty_program_accounts_v166 set cycle_number=cycle_number+1,current_rule_id=v_rule.id,
        manual_progress=0,updated_at=now() where id=v_account.id;
    end if;
  end if;
end $new$)) as c(signature,expected_hash,old_source,new_source) loop
  v_oid:=to_regprocedure(r.signature);
  if v_oid is null then continue;end if;
  select replace(prosrc,chr(13),'') into v_body from pg_proc where oid=v_oid;
  if encode(pg_catalog.sha256(convert_to(v_body,'UTF8')),'hex')<>r.expected_hash then
   raise exception using errcode='55000',message='referral_preview_source_drift';end if;
  v_definition:=pg_get_functiondef(v_oid);
  insert into public.referral_compat_source_v208 values(r.signature,v_definition);
  execute replace(replace(v_definition,chr(13),''),r.old_source,r.new_source);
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
create or replace function public.apply_minuta_loyalty_progress_v208(
  p_organization uuid,p_client_account uuid,p_delta integer,p_reason text,p_request_id uuid,p_automated boolean
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text; v_account public.loyalty_program_accounts_v166%rowtype;
  v_rule public.loyalty_program_rules_v166%rowtype; v_existing public.loyalty_program_history_v166%rowtype;
  v_visits integer; v_progress integer; v_reward public.loyalty_program_rewards_v166%rowtype;
begin
  -- Authorization belongs to the public wrapper or the private referral reconciler.
  if p_request_id is null or p_delta=0 or p_delta not between -100 and 100
     or char_length(btrim(coalesce(p_reason,''))) not between 3 and 500 then
    raise exception using errcode='22023',message='invalid_loyalty_progress_adjustment';
  end if;
  -- A verified persistent referral link is the automated organization scope.
  -- Deleting the inviter's last future booking cannot reject someone else's
  -- paid visit. Public manual adjustment retains its original booking gate.
  if not exists(select 1 from public.bookings where organization_id=p_organization and client_account_id=p_client_account)
     and not (p_automated is true and exists(select 1 from public.referrals_v208 r
       join public.referral_codes_v208 c on c.organization_id=r.organization_id and c.inviter_account_id=r.inviter_account_id
       where r.organization_id=p_organization and r.inviter_account_id=p_client_account)) then
    raise exception using errcode='42501',message='loyalty_client_not_in_organization';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||p_client_account::text,16602));
  select * into v_existing from public.loyalty_program_history_v166
    where organization_id=p_organization and request_id=p_request_id;
  if found then
    if v_existing.client_account_id<>p_client_account or v_existing.progress_delta<>p_delta
       or v_existing.reason<>btrim(p_reason) then
      raise exception using errcode='23505',message='loyalty_program_request_conflict';
    end if;
    return jsonb_build_object('progress',v_existing.progress_after,'recovered',true);
  end if;
  if not coalesce((select enabled from public.loyalty_program_settings_v166 where organization_id=p_organization),false) then
    raise exception using errcode='55000',message='loyalty_program_disabled';
  end if;
  select * into v_rule from public.loyalty_program_rules_v166 where organization_id=p_organization and active;
  insert into public.loyalty_program_accounts_v166(organization_id,client_account_id,current_rule_id)
    values(p_organization,p_client_account,v_rule.id) on conflict(organization_id,client_account_id) do nothing;
  select * into v_account from public.loyalty_program_accounts_v166
    where organization_id=p_organization and client_account_id=p_client_account for update;
  select * into v_rule from public.loyalty_program_rules_v166 where id=v_account.current_rule_id;
  select count(*) into v_visits from public.loyalty_program_visits_v166
    where account_id=v_account.id and cycle_number=v_account.cycle_number and reversed_at is null;
  v_progress:=v_visits+v_account.manual_progress+p_delta;
  if (v_progress<0 and not p_automated) or v_progress>v_rule.goal_visits then
    raise exception using errcode='22023',message='invalid_loyalty_progress_result';
  end if;
  update public.loyalty_program_accounts_v166 set manual_progress=manual_progress+p_delta,updated_at=now()
    where id=v_account.id;
  insert into public.loyalty_program_history_v166(
    organization_id,client_account_id,account_id,rule_id,event_type,progress_delta,progress_after,reason,request_id,actor_id
  ) values(p_organization,p_client_account,v_account.id,v_rule.id,'manual_adjustment',p_delta,greatest(0,v_progress),btrim(p_reason),p_request_id,auth.uid());
  if v_progress=v_rule.goal_visits then
    insert into public.loyalty_program_rewards_v166(
      organization_id,account_id,client_account_id,rule_id,cycle_number,reward_kind,reward_value,reward_title,reward_terms,expires_at
    ) values(p_organization,v_account.id,p_client_account,v_rule.id,v_account.cycle_number,v_rule.reward_kind,v_rule.reward_value,
      v_rule.reward_title,v_rule.reward_terms,case when v_rule.validity_days is null then null else now()+make_interval(days=>v_rule.validity_days) end)
    on conflict(organization_id,account_id,cycle_number) do update set
      status='pending',rule_id=excluded.rule_id,reward_kind=excluded.reward_kind,reward_value=excluded.reward_value,
      reward_title=excluded.reward_title,reward_terms=excluded.reward_terms,issued_at=now(),expires_at=excluded.expires_at,redeemed_at=null,redeemed_booking_id=null,
      redemption_request_id=null,redemption_reason=null,updated_at=now()
      where public.loyalty_program_rewards_v166.status='voided'
    returning * into v_reward;
    if v_reward.id is not null then
      insert into public.loyalty_program_history_v166(
        organization_id,client_account_id,account_id,rule_id,reward_id,event_type,progress_after,details
      ) values(p_organization,p_client_account,v_account.id,v_rule.id,v_reward.id,'reward_issued',0,
        jsonb_build_object('cycle_number',v_account.cycle_number,'source','manual_adjustment'));
      select * into v_rule from public.loyalty_program_rules_v166 where organization_id=p_organization and active;
      update public.loyalty_program_accounts_v166 set cycle_number=cycle_number+1,current_rule_id=v_rule.id,
        manual_progress=0,updated_at=now() where id=v_account.id;
    end if;
  end if;
  return jsonb_build_object('progress',case when v_reward.id is null then greatest(0,v_progress) else 0 end,'reward_id',v_reward.id,'recovered',false);
end $$;

revoke all on function public.apply_minuta_loyalty_progress_v208(uuid,uuid,integer,text,uuid,boolean) from public,anon,authenticated,service_role;
create or replace function public.adjust_minuta_loyalty_progress_v166(
 p_organization uuid,p_client_account uuid,p_delta integer,p_reason text,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$begin
 if coalesce(public.get_minuta_loyalty_program_role_v166(p_organization) not in ('owner','admin'),true) then
  raise exception using errcode='42501',message='loyalty_program_management_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
 return public.apply_minuta_loyalty_progress_v208(p_organization,p_client_account,p_delta,p_reason,p_request_id,false);
end $$;

-- One missing contribution follows the existing v166 cycles. No second reward
-- ledger: pending/final rewards, visits and account debt stay in v166 tables.
create function public.reverse_minuta_loyalty_unit_v208(
 p_account uuid,p_cycle integer,p_booking uuid,p_credit uuid,p_manual boolean
) returns void language plpgsql security definer set search_path='' as $$
declare a public.loyalty_program_accounts_v166%rowtype;w public.loyalty_program_rewards_v166%rowtype;
 v_hole integer:=p_cycle;v_donor integer;v_open_progress integer;v_count integer;v_goal integer;
 v_visit uuid;v_referral uuid;
begin
 select * into a from public.loyalty_program_accounts_v166 where id=p_account for update;
 if a.id is null then raise exception 'referral_account_missing';end if;
 loop
  select * into w from public.loyalty_program_rewards_v166 where account_id=a.id and cycle_number=v_hole for update;
  if w.status is distinct from 'pending' then
   -- An ordinary open-cycle visit has already been removed from the count.
   -- A referral is manual progress; a final reward always needs compensation.
   if v_hole<>a.cycle_number or p_manual then
    update public.loyalty_program_accounts_v166 set manual_progress=manual_progress-1,updated_at=now() where id=a.id;
   end if;
   exit;
  end if;
  select min(cycle_number) into v_donor from public.loyalty_program_rewards_v166
   where account_id=a.id and cycle_number>v_hole and cycle_number<a.cycle_number and status<>'voided';
  select count(*)+a.manual_progress into v_open_progress from public.loyalty_program_visits_v166
   where account_id=a.id and cycle_number=a.cycle_number and reversed_at is null;
  if v_donor is null and v_open_progress<=0 then
   -- Reopen the last pending cycle with its original rule. Open-cycle debt
   -- and visits survive; closed-cycle manual/referral progress is goal-1.
   select goal_visits into v_goal from public.loyalty_program_rules_v166 where id=w.rule_id;
   update public.loyalty_program_rewards_v166 set status='voided',updated_at=now() where id=w.id;
   update public.loyalty_program_visits_v166 set cycle_number=v_hole,rule_id=w.rule_id
    where account_id=a.id and cycle_number=a.cycle_number and reversed_at is null;
   update public.referral_credits_v208 set cycle_number=v_hole
    where account_id=a.id and cycle_number=a.cycle_number and active;
   select count(*) into v_count from public.loyalty_program_visits_v166
    where account_id=a.id and cycle_number=v_hole and reversed_at is null;
   update public.loyalty_program_accounts_v166 set cycle_number=v_hole,current_rule_id=w.rule_id,
    manual_progress=v_goal-1+v_open_progress-v_count,updated_at=now() where id=a.id;
   insert into public.loyalty_program_history_v166(organization_id,client_account_id,account_id,rule_id,reward_id,event_type,reason,details)
    values(a.organization_id,a.client_account_id,a.id,w.rule_id,w.id,'reward_voided','Вклад в программу отменён',jsonb_build_object('referral_credit',p_credit,'booking_id',p_booking));
   exit;
  end if;
  v_donor:=coalesce(v_donor,a.cycle_number);v_visit:=null;v_referral:=null;
  select booking_id into v_visit from public.loyalty_program_visits_v166
   where account_id=a.id and cycle_number=v_donor and reversed_at is null order by credited_at,booking_id limit 1 for update;
  if v_visit is not null then
   update public.loyalty_program_visits_v166 set cycle_number=v_hole,rule_id=w.rule_id where booking_id=v_visit;
  else
   select id into v_referral from public.referral_credits_v208
    where account_id=a.id and cycle_number=v_donor and active order by created_at,id limit 1 for update;
   if v_referral is not null then update public.referral_credits_v208 set cycle_number=v_hole where id=v_referral;end if;
   -- Closed cycles encode the rest as manual progress. Record the transfer
   -- below and continue through the donor reward, including manual-only ones.
   if v_donor=a.cycle_number then
    update public.loyalty_program_accounts_v166 set manual_progress=manual_progress-1,updated_at=now() where id=a.id;
   end if;
  end if;
  insert into public.loyalty_program_history_v166(organization_id,client_account_id,account_id,rule_id,event_type,progress_delta,progress_after,reason,details)
   values(a.organization_id,a.client_account_id,a.id,w.rule_id,'manual_adjustment',0,0,'Перенос прогресса после отмены вклада',
    jsonb_build_object('referral_credit',p_credit,'from_cycle',v_donor,'to_cycle',v_hole,'booking_id',v_visit,'moved_referral_credit',v_referral));
  if v_donor=a.cycle_number then exit;end if;
  v_hole:=v_donor;
 end loop;
 select * into a from public.loyalty_program_accounts_v166 where id=p_account;
 select count(*)+a.manual_progress into v_count from public.loyalty_program_visits_v166
  where account_id=a.id and cycle_number=a.cycle_number and reversed_at is null;
 insert into public.loyalty_program_history_v166(organization_id,client_account_id,account_id,rule_id,booking_id,event_type,progress_delta,progress_after,reason,details)
  values(a.organization_id,a.client_account_id,a.id,a.current_rule_id,p_booking,
   case when p_manual then 'manual_adjustment' else 'visit_reversed' end,-1,greatest(0,least(100,v_count)),
   'Отмена вклада в программу',jsonb_build_object('referral_credit',p_credit,'cycle_number',p_cycle));
end $$;
revoke all on function public.reverse_minuta_loyalty_unit_v208(uuid,integer,uuid,uuid,boolean) from public,anon,authenticated,service_role;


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
  update public.referral_credits_v208 set active=false,reversed_at=now() where id=c.id;
  perform public.reverse_minuta_loyalty_unit_v208(c.account_id,c.cycle_number,c.booking_id,c.id,true);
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

create function public.set_minuta_referrals_v208(p_organization uuid,p_enabled boolean,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.referral_settings_v208%rowtype;begin
 if public.get_minuta_loyalty_program_role_v166(p_organization) is distinct from 'owner' then raise exception using errcode='42501',message='owner_required';end if;
 if p_enabled is null or p_revision is null or p_revision<0 then raise exception using errcode='22023',message='invalid_referral_setting';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
 select * into v_row from public.referral_settings_v208 where organization_id=p_organization for update;
 if found then
  if v_row.enabled=p_enabled and v_row.revision in(p_revision,p_revision+1) then return to_jsonb(v_row);end if;
  if v_row.revision<>p_revision then raise exception using errcode='40001',message='referral_setting_changed';end if;
  update public.referral_settings_v208 set enabled=p_enabled,revision=revision+1,updated_by=auth.uid(),updated_at=now() where organization_id=p_organization returning * into v_row;
 else
  if p_revision<>0 then raise exception using errcode='40001',message='referral_setting_changed';end if;
  insert into public.referral_settings_v208(organization_id,enabled,updated_by) values(p_organization,p_enabled,auth.uid()) returning * into v_row;
 end if;
 return to_jsonb(v_row);
end $$;
create function public.get_minuta_referral_code_v208(p_organization uuid,p_client_account uuid)
returns jsonb language plpgsql security definer set search_path='' as $$declare v_code text;begin
 if coalesce(public.get_minuta_loyalty_program_role_v166(p_organization) not in ('owner','admin'),true) then raise exception using errcode='42501',message='referral_access_denied';end if;
 if not exists(select 1 from public.bookings where organization_id=p_organization and client_account_id=p_client_account) then
  raise exception using errcode='42501',message='referral_client_scope_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
 select code into v_code from public.referral_codes_v208 where organization_id=p_organization and inviter_account_id=p_client_account;
 if v_code is null then
  v_code:=upper(left(replace(gen_random_uuid()::text,'-',''),12));
  insert into public.referral_codes_v208(organization_id,inviter_account_id,code) values(p_organization,p_client_account,v_code);
 end if;
 return jsonb_build_object('organization_id',p_organization,'client_account_id',p_client_account,'code',v_code);
end $$;
create function public.bind_minuta_referral_v208(p_organization uuid,p_client_account uuid,p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_inviter uuid;r public.referrals_v208%rowtype;begin
 if coalesce(public.get_minuta_loyalty_program_role_v166(p_organization) not in ('owner','admin'),true) then raise exception using errcode='42501',message='referral_access_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text,20800));
 if not coalesce((select enabled from public.referral_settings_v208 where organization_id=p_organization),false) then raise exception using errcode='55000',message='referrals_disabled';end if;
 select inviter_account_id into v_inviter from public.referral_codes_v208 where organization_id=p_organization and code=upper(btrim(p_code));
 if v_inviter is null or v_inviter=p_client_account then raise exception using errcode='22023',message='invalid_referral_code';end if;
 select * into r from public.referrals_v208 where organization_id=p_organization and invited_account_id=p_client_account;
 if found then
  if r.inviter_account_id<>v_inviter then raise exception using errcode='23505',message='referral_already_bound';end if;
  return jsonb_build_object('id',r.id,'recovered',true);
 end if;
 -- An existing relationship survives loss of a future booking (replay above).
 -- A new relationship still requires both clients in this organization.
 if not exists(select 1 from public.bookings where organization_id=p_organization and client_account_id=v_inviter)
  or not exists(select 1 from public.bookings where organization_id=p_organization and client_account_id=p_client_account) then raise exception using errcode='42501',message='referral_client_scope_denied';end if;
 if exists(select 1 from public.bookings b join public.booking_outcomes o on o.booking_id=b.id where b.organization_id=p_organization
   and b.client_account_id=p_client_account and b.status<>'cancelled' and o.visit_status='completed') then
  raise exception using errcode='22023',message='referral_requires_new_client';end if;
 insert into public.referrals_v208(organization_id,inviter_account_id,invited_account_id) values(p_organization,v_inviter,p_client_account) returning * into r;
 return jsonb_build_object('id',r.id,'recovered',false);
end $$;
create function public.get_minuta_referrals_v208(p_organization uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$begin
 if coalesce(public.get_minuta_loyalty_program_role_v166(p_organization) not in ('owner','admin'),true) then raise exception using errcode='42501',message='referral_access_denied';end if;
 return jsonb_build_object('organization_id',p_organization,
 'enabled',coalesce((select enabled from public.referral_settings_v208 where organization_id=p_organization),false),
 'revision',coalesce((select revision from public.referral_settings_v208 where organization_id=p_organization),0),
 'referrals',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'inviter_account_id',r.inviter_account_id,'invited_account_id',r.invited_account_id,
 'credited',exists(select 1 from public.referral_credits_v208 c where c.referral_id=r.id and c.active)) order by r.created_at desc,r.id)
 from public.referrals_v208 r where r.organization_id=p_organization),'[]'::jsonb));
end $$;
revoke all on function public.set_minuta_referrals_v208(uuid,boolean,integer),public.get_minuta_referral_code_v208(uuid,uuid),
 public.bind_minuta_referral_v208(uuid,uuid,text),public.get_minuta_referrals_v208(uuid) from public,anon,authenticated,service_role;
grant execute on function public.set_minuta_referrals_v208(uuid,boolean,integer),public.get_minuta_referral_code_v208(uuid,uuid),
 public.bind_minuta_referral_v208(uuid,uuid,text),public.get_minuta_referrals_v208(uuid) to authenticated;

commit;
