-- Disposable referrals_test database, after rollback/reapply checks only.
set test.uid='00000000-0000-4000-8000-000000000001';
select public.set_minuta_loyalty_program_v166('00000000-0000-4000-8000-000000000010',true,2,'text',null,'Synthetic concurrent reward','Synthetic terms',null,'90000000-0000-4000-8000-000000000010');
select public.set_minuta_referrals_v208('00000000-0000-4000-8000-000000000010',true,0);
insert into public.bookings(id,organization_id,client_account_id,status,booking_date,booking_time,client_name,client_phone)
 select ('a0000000-0000-4000-8000-0000000000'||n)::uuid,'00000000-0000-4000-8000-000000000010',
 ('00000000-0000-4000-8000-0000000000'||n)::uuid,'active',current_date-2,'10:00','Synthetic','70000000001'
 from generate_series(20,22) n;
do $$declare code text;begin
 code:=public.get_minuta_referral_code_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020')->>'code';
 perform public.bind_minuta_referral_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000021',code);
 perform public.bind_minuta_referral_v208('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000022',code);
end $$;
