begin;
-- Candidate only. Keep the import journal and unique phone constraint, never merge on conflict.
create function public.create_minuta_offline_client(p_organization uuid,p_request uuid,p_phone text,p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  v_phone text := public.normalize_client_phone(p_phone);
  label text := btrim(p_name);
  fingerprint text;
  batch uuid;
begin
  if actor is null or public.has_organization_role(p_organization,array['owner','admin']) is not true then
    raise exception using errcode='42501', message='organization_write_denied';
  end if;
  if p_request is null or coalesce(v_phone,'') !~ '^7[0-9]{10}$' or length(coalesce(label,'')) not between 2 and 80 then
    raise exception using errcode='22023',message='invalid_client';
  end if;
  fingerprint := encode(sha256(convert_to(jsonb_build_array('offline-client',actor,v_phone,label)::text,'UTF8')),'hex');
  insert into public.client_import_batches(organization_id,request_id,source_system,payload_hash,input_count,created_count,actor_id)
  values(p_organization,p_request,'other',fingerprint,1,1,actor)
  on conflict(organization_id,request_id) do nothing returning id into batch;
  if batch is null then
    if not exists(select from public.client_import_batches b where b.organization_id=p_organization
      and b.request_id=p_request and b.actor_id=actor and b.payload_hash=fingerprint) then
      raise exception using errcode='23505', message='request_conflict';
    end if;
  else
    if exists(select from public.bookings b where b.organization_id=p_organization and public.normalize_client_phone(b.client_phone)=v_phone)
      or exists(select from public.organization_imported_booking_history h where h.organization_id=p_organization and h.normalized_phone=v_phone)
      or exists(select from public.organization_client_profiles c where c.organization_id=p_organization and c.normalized_phone=v_phone) then
      raise exception using errcode='23505',message='client_phone_conflict';
    end if;
    insert into public.organization_imported_clients(organization_id,normalized_phone,display_phone,client_name,source_system,last_import_batch_id)
    values(p_organization,v_phone,v_phone,label,'other',batch);
  end if;
  return jsonb_build_object('request_id',p_request,'organization_id',p_organization);
end $$;
revoke all on function public.create_minuta_offline_client(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.create_minuta_offline_client(uuid,uuid,text,text) to authenticated;
commit;
