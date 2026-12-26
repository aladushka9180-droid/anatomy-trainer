-- Disable the new path while retaining any bookings and their terms.
begin;
set local lock_timeout = '10s';
drop function public.create_provider_visit_v198(uuid,uuid,uuid,uuid,date,time,text,text,integer,integer);
drop trigger a00_bookings_visit_creation_v198 on public.bookings;
drop trigger booking_session_visit_creation_v198 on public.booking_session_revisions;
drop function public.bind_provider_visit_creation_v198();
drop function public.bind_provider_visit_revision_v198();
-- Keep confirmed receipts for idempotency if the migration is reapplied.
do $$
begin
  if not exists (select 1 from public.provider_visit_creation_v198) then
    drop table public.provider_visit_creation_v198;
  end if;
end $$;
notify pgrst,'reload schema';
commit;
