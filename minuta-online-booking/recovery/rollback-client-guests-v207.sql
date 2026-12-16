begin;
set local lock_timeout='5s';
do $$ begin
 if exists(select 1 from public.client_guests_v207) or exists(select 1 from public.guest_booking_requests_v207) then
  raise exception using errcode='55000',message='client_guest_data_retention_hold';
 end if;
end $$;

-- This executes only before any guest data exists. Restore the exact previous
-- CRM routine; CREATE OR REPLACE preserves its existing owner and privileges.
do $$begin execute (select definition from public.guest_crm_source_v207 where id);end $$;
drop function public.get_minuta_booking_guest_v207(uuid,uuid);
drop function public.get_minuta_client_guests_v207(uuid,text);
drop function public.book_minuta_guest_v207(uuid,uuid,uuid,text,text,jsonb);
drop table public.guest_bookings_v207;
drop table public.guest_booking_requests_v207;
drop table public.client_guests_v207;
drop table public.guest_crm_source_v207;
commit;
