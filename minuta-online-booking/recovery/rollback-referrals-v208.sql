begin;
set local lock_timeout='5s';
do $$begin
 if exists(select 1 from public.referral_settings_v208) or exists(select 1 from public.referral_codes_v208)
  or exists(select 1 from public.referrals_v208) or exists(select 1 from public.referral_credits_v208) then
  raise exception using errcode='55000',message='referral_data_retention_hold';end if;
end $$;
drop trigger a_referral_scope_v208 on public.booking_outcomes;
drop trigger referral_sync_v208 on public.booking_outcomes;
drop trigger a_referral_scope_v208 on public.bookings;
drop trigger referral_sync_v208 on public.bookings;
do $$begin execute (select definition from public.referral_source_v208 where id);end $$;
drop function public.set_minuta_referrals_v208(uuid,boolean,integer);
drop function public.get_minuta_referral_code_v208(uuid,uuid);
drop function public.bind_minuta_referral_v208(uuid,uuid,text);
drop function public.get_minuta_referrals_v208(uuid);
drop function public.sync_minuta_referral_v208();
drop function public.lock_minuta_referral_scope_v208();
drop function public.reconcile_minuta_referral_v208(uuid);
drop function public.apply_minuta_loyalty_progress_v208(uuid,uuid,integer,text,uuid,boolean);
drop table public.referral_credits_v208;
drop table public.referrals_v208;
drop table public.referral_codes_v208;
drop table public.referral_settings_v208;
drop table public.referral_source_v208;
commit;
