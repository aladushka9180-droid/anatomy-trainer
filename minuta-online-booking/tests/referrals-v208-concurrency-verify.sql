do $$begin
 if (select count(*) from public.referral_credits_v208 where active)<>2 then raise exception 'concurrent referral credit missing or duplicated';end if;
 if (select count(*) from public.loyalty_program_rewards_v166 where status='pending')<>1 then raise exception 'concurrent reward missing or duplicated';end if;
end $$;
\echo Concurrent payments, shared inviter serialization and one reward PASS
