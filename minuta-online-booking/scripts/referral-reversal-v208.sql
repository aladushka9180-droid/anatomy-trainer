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
