BEGIN;

-- Keep busy imports working when a normal service occupies the internal calendar name.
create or replace function public.ensure_minuta_integration_block_service_v142(p_performer uuid)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  v_reserved_name constant text := '__PRIMETIME_EXTERNAL_CALENDAR__';
  v_name text := v_reserved_name;
  v_normalized_name text := public.minuta_normalize_service_name_v160(v_reserved_name);
  v_service uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_performer::text,14204));
  select service.id into v_service from public.services service
  where service.performer_id=p_performer and not service.active and service.price_rub=0
    and (service.name=v_reserved_name or service.name=v_reserved_name||':'||service.id::text)
  order by (service.name=v_reserved_name) desc,service.created_at,service.id limit 1 for update;
  if v_service is not null then return v_service; end if;

  -- Coordinate with the service-name constraint while choosing the internal name.
  perform pg_advisory_xact_lock(hashtextextended(p_performer::text||':service-name:'||v_normalized_name,160));
  v_service := extensions.gen_random_uuid();
  if exists(select 1 from public.services service where service.performer_id=p_performer
    and public.minuta_normalize_service_name_v160(service.name)=v_normalized_name) then
    v_name := v_reserved_name||':'||v_service::text;
  end if;
  insert into public.services(id,performer_id,name,duration_minutes,price_rub,active)
  values(v_service,p_performer,v_name,60,0,false);
  return v_service;
end
$$;

COMMIT;
