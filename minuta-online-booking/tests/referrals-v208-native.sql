\set ON_ERROR_STOP on
begin;
set local test.uid='00000000-0000-4000-8000-000000000001';
select public.set_minuta_loyalty_program_v166('00000000-0000-4000-8000-000000000010',true,2,'text',null,'Synthetic reward','Synthetic terms',null,'90000000-0000-4000-8000-000000000001');
select public.set_minuta_referrals_v208('00000000-0000-4000-8000-000000000010',true,0);
insert into public.bookings(id,organization_id,client_account_id,status,booking_date,booking_time,client_name,client_phone)
 select ('a0000000-0000-4000-8000-0000000000'||n)::uuid,'00000000-0000-4000-8000-000000000010',
 ('00000000-0000-4000-8000-0000000000'||n)::uuid,'active',current_date-2,'10:00','Synthetic','70000000001'
 from generate_series(20,23) n;
insert into public.booking_outcomes(booking_id,visit_status,payment_method,amount_rub)
 values('a0000000-0000-4000-8000-000000000020','completed','cash',100);
do $$declare code text;begin
 code:=public.get_minuta_referral_code_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020')->>'code';
 if code is distinct from (public.get_minuta_referral_code_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020')->>'code') then raise exception 'code changed';end if;
 begin
  perform public.bind_minuta_referral_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020',code);
  raise exception 'self referral admitted';
 exception when invalid_parameter_value then null;end;
 perform public.bind_minuta_referral_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000021',code);
 perform public.bind_minuta_referral_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000021',code);
 if (select count(*) from public.referrals_v208)<>1 then raise exception 'bind duplicated';end if;
end $$;
insert into public.booking_outcomes(booking_id,visit_status,payment_method,amount_rub)
 values('a0000000-0000-4000-8000-000000000021','completed','cash',50);
do $$begin if exists(select 1 from public.referral_credits_v208 where active) then raise exception 'partial payment credited';end if;end $$;
update public.booking_outcomes set amount_rub=100 where booking_id='a0000000-0000-4000-8000-000000000021';
update public.booking_outcomes set amount_rub=100 where booking_id='a0000000-0000-4000-8000-000000000021';
do $$begin
 if (select count(*) from public.referral_credits_v208 where active)<>1 then raise exception 'credit missing or duplicated';end if;
 if (select count(*) from public.loyalty_program_rewards_v166 where status='pending')<>1 then raise exception 'existing reward engine not used';end if;
end $$;
update public.booking_outcomes set amount_rub=0,payment_method='unpaid' where booking_id='a0000000-0000-4000-8000-000000000021';
do $$begin
 if exists(select 1 from public.referral_credits_v208 where active) then raise exception 'refund not reversed';end if;
 if exists(select 1 from public.loyalty_program_rewards_v166 where status='pending') then raise exception 'unearned pending reward survived';end if;
end $$;
update public.booking_outcomes set amount_rub=100,payment_method='cash' where booking_id='a0000000-0000-4000-8000-000000000021';
-- Boundary fixture: the preceding reward has already been consumed elsewhere.
update public.loyalty_program_rewards_v166 set status='redeemed' where status='pending';
update public.booking_outcomes set amount_rub=0,payment_method='unpaid' where booking_id='a0000000-0000-4000-8000-000000000021';
do $$begin
 if (select manual_progress from public.loyalty_program_accounts_v166 where client_account_id='00000000-0000-4000-8000-000000000020')<>-1 then raise exception 'consumed reward debt missing';end if;
end $$;
savepoint manual_debt;
do $$declare p jsonb;begin
 p:=public.preview_minuta_loyalty_adjustment_v166('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020',1);
 if p->>'before'<>'-1' or p->>'after'<>'0' or not (p->>'allowed')::boolean then raise exception 'existing preview cannot settle referral debt';end if;
 perform public.confirm_minuta_loyalty_adjustment_v166('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020',1,'Synthetic debt adjustment','90000000-0000-4000-8000-000000000088',
  (p->>'before')::integer,(p->>'cycle_number')::integer,(p->>'rule_id')::uuid);
 if (select manual_progress from public.loyalty_program_accounts_v166 where client_account_id='00000000-0000-4000-8000-000000000020')<>0 then raise exception 'confirmation did not settle referral debt';end if;
end $$;
rollback to manual_debt;
update public.booking_outcomes set amount_rub=100,payment_method='cash' where booking_id='a0000000-0000-4000-8000-000000000021';
do $$begin
 if (select manual_progress from public.loyalty_program_accounts_v166 where client_account_id='00000000-0000-4000-8000-000000000020')<>0 then raise exception 'restored credit did not settle debt';end if;
 if (select count(*) from public.loyalty_program_rewards_v166 where status='redeemed')<>1 then raise exception 'consumed reward history changed';end if;
 if has_function_privilege('authenticated','public.apply_minuta_loyalty_progress_v208(uuid,uuid,integer,text,uuid,boolean)','execute') then raise exception 'private reward core exposed';end if;
 if has_table_privilege('authenticated','public.referrals_v208','select') then raise exception 'referrals table exposed';end if;
end $$;
-- Another paid visit of the same invited client replaces the refunded basis;
-- it cannot add a second active contribution for that client.
update public.bookings set client_account_id='00000000-0000-4000-8000-000000000021' where id='a0000000-0000-4000-8000-000000000023';
insert into public.booking_outcomes(booking_id,visit_status,payment_method,amount_rub)
 values('a0000000-0000-4000-8000-000000000023','completed','cash',100);
update public.booking_outcomes set payment_method='unpaid',amount_rub=0 where booking_id='a0000000-0000-4000-8000-000000000021';
do $$begin
 if (select count(*) from public.referral_credits_v208 where active)<>1 or
    (select booking_id from public.referral_credits_v208 where active)<>'a0000000-0000-4000-8000-000000000023'::uuid then raise exception 'replacement paid visit duplicated or lost contribution';end if;
end $$;
-- Unknown cost is not proof of full payment.
do $$declare code text;begin
 code:=public.get_minuta_referral_code_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020')->>'code';
 perform public.bind_minuta_referral_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000022',code);
end $$;
update public.bookings set total_price_rub=null where id='a0000000-0000-4000-8000-000000000022';
insert into public.booking_outcomes(booking_id,visit_status,payment_method,amount_rub)
 values('a0000000-0000-4000-8000-000000000022','completed','cash',100);
do $$begin
 if (select count(*) from public.referral_credits_v208 where active)<>1 then raise exception 'unknown total credited';end if;
end $$;
-- Per-minute visits use their actual calculated charge. Paying the original
-- estimate is not full payment when the completed procedure took longer.
update public.booking_outcomes set calculated_amount_rub=200 where booking_id='a0000000-0000-4000-8000-000000000022';
update public.bookings set total_price_rub=100 where id='a0000000-0000-4000-8000-000000000022';
do $$begin
 if (select count(*) from public.referral_credits_v208 where active)<>1 then raise exception 'partial actual charge credited';end if;
end $$;
update public.booking_outcomes set amount_rub=200 where booking_id='a0000000-0000-4000-8000-000000000022';
do $$begin
 if (select count(*) from public.referral_credits_v208 where active)<>2 then raise exception 'full actual charge not credited';end if;
end $$;
insert into auth.users values('00000000-0000-4000-8000-000000000099');
set local test.uid='00000000-0000-4000-8000-000000000099';
do $$begin
 begin perform public.get_minuta_referrals_v208('00000000-0000-4000-8000-000000000010');raise exception 'foreign referral read admitted';exception when insufficient_privilege then null;end;
 begin perform public.get_minuta_referral_code_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020');raise exception 'foreign code write admitted';exception when insufficient_privilege then null;end;
 begin perform public.set_minuta_referrals_v208('00000000-0000-4000-8000-000000000010',false,1);raise exception 'foreign settings write admitted';exception when insufficient_privilege then null;end;
 begin perform public.adjust_minuta_loyalty_progress_v166('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020',1,'Synthetic intrusion','90000000-0000-4000-8000-000000000099');raise exception 'foreign manual adjustment admitted';exception when insufficient_privilege then null;end;
end $$;
rollback;
\echo Referrals first full payment, exact replay, reward issue, refund and consumed-cycle debt checks PASS
