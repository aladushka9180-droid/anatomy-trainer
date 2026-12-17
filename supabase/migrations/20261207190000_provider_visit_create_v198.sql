-- Atomic creation of a single provider visit with an individual per-minute rate.
begin;
set local lock_timeout = '10s';

create table if not exists public.provider_visit_creation_v198 (
  request_id uuid primary key,
  actor_id uuid not null,
  organization_id uuid not null,
  location_id uuid not null,
  service_id uuid not null,
  booking_date date not null,
  booking_time time not null,
  minute_rate integer not null check (minute_rate between 0 and 1000000),
  duration_minutes integer not null check (duration_minutes between 1 and 480),
  fingerprint text not null,
  insertion_transaction xid8 not null,
  receipt jsonb
);
alter table public.provider_visit_creation_v198 enable row level security;
revoke all on public.provider_visit_creation_v198 from public, anon, authenticated, service_role;

-- The pending row is private and can authorize only this request in this transaction.
-- The existing price, scheduling and session triggers then see the final terms.
create function public.bind_provider_visit_creation_v198()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_terms public.provider_visit_creation_v198%rowtype;
begin
  select * into v_terms from public.provider_visit_creation_v198
  where request_id = new.request_id and insertion_transaction = pg_current_xact_id_if_assigned()
    and receipt is null;
  if not found then return new; end if;
  if row(new.performer_id,new.service_id,new.booking_date,new.booking_time)
       is distinct from row(v_terms.actor_id,v_terms.service_id,v_terms.booking_date,v_terms.booking_time)
    or auth.uid() is distinct from v_terms.actor_id then
    raise exception using errcode = '55000', message = 'visit_creation_scope_mismatch';
  end if;
  if not public.minuta_block_slot_valid_v141(v_terms.organization_id,v_terms.location_id,v_terms.booking_date,
       v_terms.booking_time,v_terms.duration_minutes,null)
     or not public.minuta_slot_respects_booking_buffer(v_terms.service_id,v_terms.booking_date,
       v_terms.booking_time,v_terms.duration_minutes,null) then
    raise exception using errcode = '23P01', message = 'slot_unavailable';
  end if;
  new.duration_minutes := v_terms.duration_minutes;
  new.original_price_rub := v_terms.minute_rate;
  new.total_price_rub := v_terms.minute_rate * v_terms.duration_minutes;
  return new;
end $$;
revoke all on function public.bind_provider_visit_creation_v198() from public,anon,authenticated,service_role;
create trigger a00_bookings_visit_creation_v198 before insert on public.bookings
for each row execute function public.bind_provider_visit_creation_v198();

-- The legacy initializer rounds its revision to five minutes. Preserve the
-- exact duration for the first revision of this new route only.
create function public.bind_provider_visit_revision_v198()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_minutes integer;
begin
  select terms.duration_minutes into v_minutes
  from public.bookings booking join public.provider_visit_creation_v198 terms on terms.request_id=booking.request_id
  where booking.id=new.booking_id and booking.performer_id=terms.actor_id
    and terms.insertion_transaction=pg_current_xact_id_if_assigned() and terms.receipt is null;
  if found then new.total_duration_minutes := v_minutes; end if;
  return new;
end $$;
revoke all on function public.bind_provider_visit_revision_v198() from public,anon,authenticated,service_role;
create trigger booking_session_visit_creation_v198 before insert on public.booking_session_revisions
for each row execute function public.bind_provider_visit_revision_v198();

create function public.create_provider_visit_v198(
  p_request_id uuid, p_organization uuid, p_location uuid, p_service uuid, p_date date, p_time time,
  p_client_name text, p_client_phone text, p_minute_rate integer, p_duration_minutes integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_service public.services%rowtype;
  v_request public.provider_visit_creation_v198%rowtype;
  v_booking public.bookings%rowtype;
  v_fingerprint text;
  v_result jsonb;
  v_amount integer;
begin
  perform public.minuta_validate_day_scope_v192(p_organization,p_location,p_date);
  if p_request_id is null or p_time is null or p_minute_rate is null or p_duration_minutes is null
    or p_minute_rate not between 0 and 1000000 or p_duration_minutes not between 1 and 480
    or p_minute_rate::bigint*p_duration_minutes > 1000000 then
    raise exception using errcode = '22023', message = 'invalid_visit_creation_terms';
  end if;
  v_amount := p_minute_rate * p_duration_minutes;
  v_fingerprint := encode(pg_catalog.sha256(convert_to(jsonb_build_array(p_organization,p_location,p_service,p_date,p_time,
    btrim(p_client_name),regexp_replace(p_client_phone,'[^0-9]','','g'),p_minute_rate,p_duration_minutes)::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('booking-request:'||p_request_id::text,0));
  select * into v_request from public.provider_visit_creation_v198 where request_id=p_request_id;
  if found then
    if v_request.actor_id is distinct from v_actor or v_request.fingerprint is distinct from v_fingerprint
       or v_request.receipt is null then
      raise exception using errcode = 'P0001', message = 'request_conflict';
    end if;
    return v_request.receipt;
  end if;
  if exists(select 1 from public.bookings where request_id=p_request_id) then
    raise exception using errcode = 'P0001', message = 'request_conflict';
  end if;
  select * into v_service from public.services
  where id=p_service and performer_id=v_actor and active and duration_minutes=1 for share;
  if not found then raise exception using errcode = 'P0001', message = 'service_unavailable'; end if;
  insert into public.provider_visit_creation_v198(request_id,actor_id,organization_id,location_id,service_id,booking_date,booking_time,
     minute_rate,duration_minutes,fingerprint,insertion_transaction)
  values(p_request_id,v_actor,p_organization,p_location,p_service,p_date,p_time,p_minute_rate,p_duration_minutes,
     v_fingerprint,pg_current_xact_id());
  -- The terms trigger sets the duration before insert. Pass the catalog duration
  -- to v192 so its legacy post-insert adjustment does not overwrite these terms.
  v_result := public.book_minuta_provider_day_v192(p_organization,p_location,p_request_id,p_service,p_date,p_time,
     p_client_name,p_client_phone,v_service.price_rub,1);
  select * into v_booking from public.bookings where request_id=p_request_id;
  if not found or row(v_booking.id,v_booking.performer_id,v_booking.organization_id,v_booking.location_id,
       v_booking.duration_minutes,v_booking.original_price_rub,v_booking.total_price_rub)
      is distinct from row((v_result->>'booking_id')::uuid,v_actor,p_organization,p_location,p_duration_minutes,p_minute_rate,v_amount)
    or not exists(select 1 from public.booking_session_items where booking_id=v_booking.id and performer_id=v_actor
      and item_kind='primary' and service_id=p_service and duration_minutes=p_duration_minutes and price_rub=v_amount)
    or not exists(select 1 from public.booking_session_revisions where booking_id=v_booking.id and performer_id=v_actor
      and total_duration_minutes=p_duration_minutes and total_price_rub=v_amount) then
    raise exception using errcode = '55000', message = 'visit_creation_acknowledgement_mismatch';
  end if;
  v_result := v_result || jsonb_build_object('organization_id',p_organization,'location_id',p_location,
    'minute_rate_rub',p_minute_rate,'duration_minutes',p_duration_minutes,'total_price_rub',v_amount);
  update public.provider_visit_creation_v198 set receipt=v_result where request_id=p_request_id;
  return v_result;
end $$;
revoke all on function public.create_provider_visit_v198(uuid,uuid,uuid,uuid,date,time,text,text,integer,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.create_provider_visit_v198(uuid,uuid,uuid,uuid,date,time,text,text,integer,integer) to authenticated;
notify pgrst,'reload schema';
commit;
