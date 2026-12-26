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
-- Restore the previous engine while retaining the explicit missing-membership
-- refusal discovered at this boundary. Rollback must not reopen that access.
do $restore$ declare d text;begin
 d:=(select definition from public.referral_source_v208 where id);
 if position('referral_legacy_scope_protection' in d)=0 then
  d:=replace(d,'v_role:=public.get_minuta_loyalty_program_role_v166(p_organization);',
    E'v_role:=public.get_minuta_loyalty_program_role_v166(p_organization);\n  -- referral_legacy_scope_protection\n  if v_role is null then raise exception using errcode=''42501'',message=''loyalty_program_management_denied'';end if;');
 end if;
 execute d;
end $restore$;
do $compat$ declare r record;begin
 for r in select definition from public.referral_compat_source_v208 loop execute r.definition;end loop;
end $compat$;
drop function public.set_minuta_referrals_v208(uuid,boolean,integer);
drop function public.get_minuta_referral_code_v208(uuid,uuid);
drop function public.bind_minuta_referral_v208(uuid,uuid,text);
drop function public.get_minuta_referrals_v208(uuid);
drop function public.sync_minuta_referral_v208();
drop function public.lock_minuta_referral_scope_v208();
drop function public.reconcile_minuta_referral_v208(uuid);
drop function public.reverse_minuta_loyalty_unit_v208(uuid,integer,uuid,uuid,boolean);
drop function public.apply_minuta_loyalty_progress_v208(uuid,uuid,integer,text,uuid,boolean);
drop table public.referral_credits_v208;
drop table public.referrals_v208;
drop table public.referral_codes_v208;
drop table public.referral_settings_v208;
drop table public.referral_source_v208;
drop table public.referral_compat_source_v208;
commit;
