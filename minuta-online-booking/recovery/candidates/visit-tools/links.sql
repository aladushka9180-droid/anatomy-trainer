-- Logical grouping only. Never copy, replace or settle an existing booking.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
create table public.visit_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  booking_ids uuid[] not null check(cardinality(booking_ids) between 2 and 50),
  created_by uuid not null, created_at timestamptz not null default now(),
  detached_by uuid, detached_at timestamptz,
  check((detached_by is null)=(detached_at is null))
);
create index visit_links_members on public.visit_links using gin(booking_ids) where detached_at is null;
create table public.visit_link_requests (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_id uuid not null,actor_id uuid not null,command jsonb not null,receipt jsonb not null,
  created_at timestamptz not null default now(),primary key(organization_id,request_id)
);
alter table public.visit_links enable row level security;
alter table public.visit_link_requests enable row level security;
revoke all on public.visit_links,public.visit_link_requests from public,anon,authenticated,service_role;

create function public.get_minuta_visit_links(p_organization uuid,p_booking uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare
  b public.bookings%rowtype;
  link public.visit_links%rowtype;
  contact text;
  guest uuid;
  picks jsonb;
  stale boolean;
begin
  if auth.uid() is null or public.has_organization_role(p_organization,array['owner','admin']) is not true then
    raise exception using errcode='42501',message='visit_link_denied'; end if;
  select * into b from public.bookings where id=p_booking and organization_id=p_organization;
  if not found then raise exception using errcode='42501',message='visit_link_denied'; end if;
  contact:=public.normalize_client_phone(b.client_phone);
  select * into link from public.visit_links where organization_id=p_organization
    and detached_at is null and booking_ids @> array[p_booking];
  select guest_id into guest from public.guest_bookings_v207 where booking_id=p_booking;
  with eligible as (
    select x.id,x.booking_time,x.performer_id,x.booking_date,svc.name as service_name,
      coalesce(pp.display_name,'Специалист') as performer_name,
      coalesce(case when o.visit_status='completed' then o.calculated_amount_rub end,x.total_price_rub,x.original_price_rub,svc.price_rub) as price_rub,
      case when o.visit_status='completed' then o.amount_rub end as received_rub,
      o.visit_status='completed' as completed
    from public.bookings x
    join public.services svc on svc.id=x.service_id
    left join public.performer_profiles pp on pp.id=x.performer_id
    left join public.booking_outcomes o on o.booking_id=x.id
    left join public.guest_bookings_v207 g on g.booking_id=x.id
    left join public.client_guests_v207 profile on profile.id=g.guest_id and profile.organization_id=p_organization
    where x.organization_id=p_organization and x.booking_date=b.booking_date
      and x.status<>'cancelled' and b.status<>'cancelled' and coalesce(o.visit_status,'scheduled')<>'no_show'
      and contact ~ '^7[0-9]{10}$' and public.normalize_client_phone(x.client_phone)=contact
      and x.client_account_id is not distinct from b.client_account_id
      and g.guest_id is not distinct from guest
      and ((guest is null and nullif(btrim(b.client_name),'') is not null and lower(btrim(x.client_name))=lower(btrim(b.client_name)))
        or (g.organization_id=p_organization and profile.booker_phone=contact))
      and ((link.id is not null and x.id=any(link.booking_ids)) or (link.id is null and not exists(
        select from public.visit_links taken where taken.organization_id=p_organization and taken.detached_at is null and taken.booking_ids @> array[x.id])))
  )
  select coalesce(jsonb_agg(to_jsonb(e) order by booking_time,id),'[]') into picks from eligible e;
  stale:=link.id is not null and jsonb_array_length(picks)<>cardinality(link.booking_ids);
  if stale or not exists(select from jsonb_array_elements(picks) item where item->>'id'=p_booking::text)
    then picks:='[]'; end if;
  return jsonb_build_object('organization_id',p_organization,'booking_id',p_booking,'group_id',link.id,
    'stale',stale,'visits',picks);
end $f$;

create function public.set_minuta_visit_links(p_organization uuid,p_booking uuid,p_members uuid[],p_detach uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare
  actor uuid:=auth.uid();
  selected uuid[];
  command_data jsonb;
  old_request public.visit_link_requests%rowtype;
  current_set jsonb;
  result jsonb;
  link_id uuid;
begin
  if actor is null or public.has_organization_role(p_organization,array['owner','admin']) is not true then
    raise exception using errcode='42501',message='visit_link_denied'; end if;
  if p_request is null or p_booking is null or p_organization is null or (p_detach is null)=(p_members is null)
    then raise exception using errcode='22023',message='invalid_link_command'; end if;
  if p_members is not null then
    if cardinality(p_members) not between 2 and 50 or array_ndims(p_members)<>1 then
      raise exception using errcode='22023',message='invalid_link_size'; end if;
    select array_agg(distinct m order by m) into selected from unnest(p_members) as m where m is not null;
    if cardinality(selected) is distinct from cardinality(p_members) or not (p_booking=any(selected))
      then raise exception using errcode='22023',message='invalid_link_selection'; end if;
  end if;
  command_data:=jsonb_build_array(p_booking,selected,p_detach);
  perform pg_advisory_xact_lock(hashtextextended('visit-link:'||p_organization::text,0));
  select * into old_request from public.visit_link_requests where organization_id=p_organization and request_id=p_request;
  if found then
    if old_request.actor_id<>actor or old_request.command<>command_data then
      raise exception using errcode='23505',message='link_request_conflict'; end if;
    return old_request.receipt;
  end if;
  if p_detach is null then
    perform id from public.bookings where organization_id=p_organization and id=any(selected) order by id for update;
    current_set:=public.get_minuta_visit_links(p_organization,p_booking);
    if current_set->>'group_id' is not null or exists(select from unnest(selected) id where not exists(
      select from jsonb_array_elements(current_set->'visits') visit where visit->>'id'=id::text))
      then raise exception using errcode='22023',message='link_selection_changed'; end if;
    insert into public.visit_links(organization_id,booking_ids,created_by) values(p_organization,selected,actor) returning id into link_id;
  else
    update public.visit_links set detached_at=clock_timestamp(),detached_by=actor
      where organization_id=p_organization and id=p_detach and booking_ids @> array[p_booking] and detached_at is null
        and exists(select from public.bookings where organization_id=p_organization and id=p_booking)
      returning id into link_id;
    if not found then raise exception using errcode='22023',message='link_not_active'; end if;
  end if;
  result:=jsonb_build_object('organization_id',p_organization,'booking_id',p_booking,'group_id',link_id,'linked',p_detach is null,'request_id',p_request);
  insert into public.visit_link_requests(organization_id,request_id,actor_id,command,receipt) values(p_organization,p_request,actor,command_data,result);
  return result;
end $f$;
revoke all on function public.get_minuta_visit_links(uuid,uuid),public.set_minuta_visit_links(uuid,uuid,uuid[],uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_visit_links(uuid,uuid),public.set_minuta_visit_links(uuid,uuid,uuid[],uuid,uuid) to authenticated;
commit;
