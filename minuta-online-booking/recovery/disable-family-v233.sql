-- Disable new batches without erasing bookings, guest history or retry evidence.
begin;
revoke execute on function public.book_minuta_family_v233(uuid,text,uuid,text,text,jsonb,uuid) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
