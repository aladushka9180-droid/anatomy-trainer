-- Executed only in the new networkless ephemeral container, never by a public app.
do $guard$
begin
  if to_regprocedure('public.create_minuta_offline_client(uuid,uuid,text,text)') is not null then
    raise exception 'offline RPC already exists';
  end if;
  if to_regprocedure('public.normalize_client_phone(text)') is null or
     to_regprocedure('public.has_organization_role(uuid,text[])') is null then
    raise exception 'offline prerequisites absent';
  end if;
  perform organization_id,request_id,actor_id,source_system,payload_hash,input_count,created_count,id from public.client_import_batches limit 0;
  perform organization_id,normalized_phone,display_phone,client_name,source_system,last_import_batch_id from public.organization_imported_clients limit 0;
  perform organization_id,normalized_phone from public.organization_imported_booking_history limit 0;
  perform organization_id,normalized_phone from public.organization_client_profiles limit 0;
  perform organization_id,client_phone from public.bookings limit 0;
end
$guard$;
