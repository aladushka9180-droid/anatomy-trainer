\set ON_ERROR_STOP on
begin;
set local test.uid='00000000-0000-4000-8000-000000000001';
select public.set_minuta_loyalty_program_v166('00000000-0000-4000-8000-000000000010',true,2,'text',null,'Synthetic reward','Synthetic terms',null,'90000000-0000-4000-8000-000000000001');
select public.set_minuta_referrals_v208('00000000-0000-4000-8000-000000000010',true,0);
insert into public.bookings(id,organization_id,client_account_id,status,booking_date,booking_time,client_name,client_phone)
 select ('b0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000010',
 case when n between 20 and 23 then ('00000000-0000-4000-8000-0000000000'||n)::uuid else '00000000-0000-4000-8000-000000000020'::uuid end,
 'active',current_date-2,'10:00','Synthetic','70000000001' from unnest(array[20,21,22,23,100,101,102,103,104]) n;
do $$declare code text;n integer;begin
 code:=public.get_minuta_referral_code_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020')->>'code';
 for n in 21..23 loop perform public.bind_minuta_referral_v208('00000000-0000-4000-8000-000000000010',('00000000-0000-4000-8000-0000000000'||n)::uuid,code);end loop;
end $$;
-- Helpers exist only inside this rolled-back synthetic transaction.
create function pg_temp.pay(n integer,paid boolean default true) returns void language sql as $$
 insert into public.booking_outcomes(booking_id,visit_status,payment_method,amount_rub)
 values(('b0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'completed',case when paid then 'cash' else 'unpaid' end,case when paid then 100 else 0 end)
 on conflict(booking_id) do update set payment_method=excluded.payment_method,amount_rub=excluded.amount_rub;
$$;
create function pg_temp.visit(n integer,completed boolean) returns void language plpgsql as $$begin
 if exists(select 1 from public.booking_outcomes where booking_id=('b0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid) then
  update public.booking_outcomes set visit_status=case when completed then 'completed' else 'scheduled' end where booking_id=('b0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
 else perform pg_temp.pay(n);end if;
end $$;
create function pg_temp.expect_state(pending integer,redeemed integer,progress integer) returns void language plpgsql as $$declare v integer;begin
 if (select count(*) from public.loyalty_program_rewards_v166 where client_account_id='00000000-0000-4000-8000-000000000020' and status='pending')<>pending then raise exception 'pending entitlement mismatch';end if;
 if (select count(*) from public.loyalty_program_rewards_v166 where client_account_id='00000000-0000-4000-8000-000000000020' and status='redeemed')<>redeemed then raise exception 'used reward changed';end if;
 select a.manual_progress+(select count(*) from public.loyalty_program_visits_v166 v where v.account_id=a.id and v.cycle_number=a.cycle_number and v.reversed_at is null)
 into v from public.loyalty_program_accounts_v166 a where client_account_id='00000000-0000-4000-8000-000000000020';
 if v is distinct from progress then raise exception 'expected progress %, actual %',progress,v;end if;
end $$;
savepoint scenario;
-- Two refunded invitations after redemption leave -2. Ordinary visits settle
-- -2 -> -1 -> 0 without violating the display-only history CHECK.
select pg_temp.pay(21),pg_temp.pay(22);
update public.loyalty_program_rewards_v166 set status='redeemed' where client_account_id='00000000-0000-4000-8000-000000000020' and status='pending';
select pg_temp.pay(21,false),pg_temp.pay(22,false);
select pg_temp.expect_state(0,1,-2);
select pg_temp.visit(20,true);select pg_temp.expect_state(0,1,-1);
select pg_temp.visit(100,true);select pg_temp.expect_state(0,1,0);
select pg_temp.visit(101,true),pg_temp.visit(102,true);select pg_temp.expect_state(1,1,0);
rollback to scenario;
-- A moved visit cannot leave its donor cycle's second pending reward intact.
select pg_temp.visit(20,true),pg_temp.pay(21),pg_temp.visit(100,true),pg_temp.visit(101,true);
select pg_temp.expect_state(2,0,0);
select pg_temp.pay(21,false);select pg_temp.expect_state(1,0,1);
select pg_temp.pay(21);select pg_temp.expect_state(2,0,0);
rollback to scenario;
-- Both orders of ordinary/referral cancellation and re-completion.
select pg_temp.visit(20,true),pg_temp.pay(21);
select pg_temp.visit(20,false);select pg_temp.expect_state(0,0,1);
select pg_temp.visit(20,true);select pg_temp.expect_state(1,0,0);
select pg_temp.visit(20,false),pg_temp.pay(21,false);select pg_temp.expect_state(0,0,0);
select pg_temp.pay(21),pg_temp.visit(20,true);select pg_temp.expect_state(1,0,0);
select pg_temp.pay(21,false),pg_temp.visit(20,false);select pg_temp.expect_state(0,0,0);
select pg_temp.visit(20,true),pg_temp.pay(21);select pg_temp.expect_state(1,0,0);
rollback to scenario;
-- A later cycle made entirely from existing manual adjustments also cascades.
select pg_temp.visit(20,true),pg_temp.pay(21);
select public.adjust_minuta_loyalty_progress_v166('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020',2,'Synthetic manual cycle','90000000-0000-4000-8000-000000000002');
select pg_temp.pay(21,false);select pg_temp.expect_state(1,0,1);
select pg_temp.pay(21);select pg_temp.expect_state(2,0,0);
rollback to scenario;
-- A later consumed cycle remains final and transfers its deficit to debt.
select pg_temp.visit(20,true),pg_temp.pay(21),pg_temp.visit(100,true),pg_temp.visit(101,true);
update public.loyalty_program_rewards_v166 set status='redeemed' where client_account_id='00000000-0000-4000-8000-000000000020' and cycle_number=2;
select pg_temp.pay(21,false);select pg_temp.expect_state(1,1,-1);
select pg_temp.pay(21);select pg_temp.expect_state(1,1,0);
rollback to scenario;
-- Moving a later referral updates its cycle too; subsequent refunds remain
-- correct without counting the same manual history or contribution twice.
select pg_temp.visit(20,true),pg_temp.pay(21),pg_temp.pay(22),pg_temp.pay(23);
select pg_temp.pay(21,false);select pg_temp.expect_state(1,0,1);
select pg_temp.pay(22,false);select pg_temp.expect_state(1,0,0);
select pg_temp.pay(23,false);select pg_temp.expect_state(0,0,1);
select pg_temp.visit(20,false);select pg_temp.expect_state(0,0,0);
rollback to scenario;
-- Reopening preserves the later cycle's different rule and its original goal.
select pg_temp.visit(20,true),pg_temp.pay(21);
select public.set_minuta_loyalty_program_v166('00000000-0000-4000-8000-000000000010',true,3,'text',null,'New reward','New terms',null,'90000000-0000-4000-8000-000000000003');
-- The already-open cycle 2 deliberately retains the original rule. Close it,
-- then cycle 3 uses the new rule.
select pg_temp.visit(100,true),pg_temp.visit(101,true);
select pg_temp.visit(102,true),pg_temp.visit(103,true),pg_temp.visit(104,true);
select pg_temp.pay(21,false);select pg_temp.expect_state(2,0,2);
do $$begin
 if (select r.goal_visits from public.loyalty_program_accounts_v166 a join public.loyalty_program_rules_v166 r on r.id=a.current_rule_id where a.client_account_id='00000000-0000-4000-8000-000000000020')<>3 then raise exception 'reopened cycle lost its original rule';end if;
end $$;
select pg_temp.pay(21);select pg_temp.expect_state(3,0,0);
rollback to scenario;
-- Goal 100 with two units of debt needs 102 physical visits. Cancelling one
-- must retain the real 99, while every displayed history value stays 0..100.
select public.set_minuta_loyalty_program_v166('00000000-0000-4000-8000-000000000010',true,100,'text',null,'Large reward','Synthetic terms',null,'90000000-0000-4000-8000-000000000004');
insert into public.bookings(id,organization_id,client_account_id,status,booking_date,booking_time,client_name,client_phone)
 select ('b0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020',
 'active',current_date-2,'10:00','Synthetic','70000000001' from generate_series(900,1099) n;
select pg_temp.pay(21),pg_temp.pay(22);
do $$declare n integer;begin for n in 900..997 loop perform pg_temp.visit(n,true);end loop;end $$;
update public.loyalty_program_rewards_v166 set status='redeemed' where client_account_id='00000000-0000-4000-8000-000000000020' and status='pending';
select pg_temp.pay(21,false),pg_temp.pay(22,false);select pg_temp.expect_state(0,1,-2);
do $$declare n integer;begin for n in 998..1099 loop perform pg_temp.visit(n,true);end loop;end $$;
select pg_temp.expect_state(1,1,0);
select pg_temp.visit(1099,false);select pg_temp.expect_state(0,1,99);
select pg_temp.visit(1099,true);select pg_temp.expect_state(1,1,0);
rollback;
\echo Referral multi-cycle, ordinary cancellation, deep debt and exact re-credit checks PASS
