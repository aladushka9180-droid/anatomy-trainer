-- Restore the v142 helper while keeping imported events and their services.
BEGIN;

create or replace function public.ensure_minuta_integration_block_service_v142(p_performer uuid)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_service uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_performer::text,14204));
  select service.id into v_service from public.services service
  where service.performer_id=p_performer and service.name='__PRIMETIME_EXTERNAL_CALENDAR__'
    and not service.active and service.price_rub=0
  order by service.created_at,service.id limit 1 for update;
  if v_service is null then
    insert into public.services(id,performer_id,name,duration_minutes,price_rub,active)
    values(extensions.gen_random_uuid(),p_performer,'__PRIMETIME_EXTERNAL_CALENDAR__',60,0,false)
    returning id into v_service;
  end if;
  return v_service;
end
$$;

COMMIT;
