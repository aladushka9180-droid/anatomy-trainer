begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create table public.client_guests_v207(
 id uuid primary key,
 organization_id uuid not null references public.organizations(id) on delete restrict,
 -- The existing CRM contact is organization + normalized phone. This is not
 -- a client identity claim; v155 deliberately leaves new bookings unbound.
 booker_phone text not null check(booker_phone ~ '^7[0-9]{10}$'),
 name text not null check(char_length(btrim(name)) between 1 and 120),
 created_at timestamptz not null default now(),
 unique(id,organization_id)
);
create index client_guests_contact_v207_idx on public.client_guests_v207(organization_id,booker_phone);
create table public.guest_bookings_v207(
 booking_id uuid primary key references public.bookings(id) on delete cascade,
 organization_id uuid not null,
 guest_id uuid not null,
 foreign key(guest_id,organization_id) references public.client_guests_v207(id,organization_id) on delete restrict
);
create table public.guest_booking_requests_v207(
 request_id uuid primary key,
 actor_id uuid not null references auth.users(id) on delete restrict,
 organization_id uuid not null references public.organizations(id) on delete restrict,
 fingerprint text not null,
 receipt jsonb
);
alter table public.client_guests_v207 enable row level security;
alter table public.guest_bookings_v207 enable row level security;
alter table public.guest_booking_requests_v207 enable row level security;
revoke all on public.client_guests_v207,public.guest_bookings_v207,public.guest_booking_requests_v207 from public,anon,authenticated,service_role;

-- CRM_V134_COMPAT_BEGIN
-- Generated from the pinned existing v134 rename; preserve its API and ACL.
create table public.guest_crm_source_v207(id boolean primary key default true check(id),definition text not null);
alter table public.guest_crm_source_v207 enable row level security;
revoke all on public.guest_crm_source_v207 from public,anon,authenticated,service_role;
do $crm$ declare v_oid oid;v_body text;v_definition text;begin
 v_oid:=to_regprocedure('public.save_minuta_client_identity_v134(uuid,text,text,text)');
 select replace(prosrc,chr(13),'') into v_body from pg_proc where oid=v_oid;
 if v_oid is null or encode(pg_catalog.sha256(convert_to(v_body,'UTF8')),'hex') is distinct from '7bbbd117c6a9f880dca8678f97bee237f3ace0e31683155b5366ff3a8b178701' then
  raise exception using errcode='55000',message='guest_crm_source_drift';end if;
 v_definition:=pg_get_functiondef(v_oid);
 insert into public.guest_crm_source_v207(definition) values(v_definition);
 v_definition:=replace(v_definition,chr(13),'');
 v_definition:=replace(v_definition,$old$    or exists(select 1 from public.client_result_series result where result.organization_id=p_organization and result.client_phone=v_new_phone)$old$,$new$    or exists(select 1 from public.client_result_series result where result.organization_id=p_organization and result.client_phone=v_new_phone)
    or exists(select 1 from public.client_guests_v207 guest where guest.organization_id=p_organization and guest.booker_phone=v_new_phone)$new$);
 v_definition:=replace(v_definition,$old$  return jsonb_build_object($old$,$new$  -- Include every profile of this CRM contact, including profiles whose last
  -- future booking was deleted. Never merge with another contact's metadata.
  if v_new_phone<>v_old_phone then
    update public.client_guests_v207 set booker_phone=v_new_phone
    where organization_id=p_organization and booker_phone=v_old_phone;
  end if;
  return jsonb_build_object($new$);
 execute v_definition;
end $crm$;
-- CRM_V134_COMPAT_END

create function public.book_minuta_guest_v207(
 p_request_id uuid,p_organization uuid,p_guest uuid,p_guest_name text,p_flow text,p_params jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid();v_role text;v_fingerprint text;v_receipt jsonb;v_phone text;v_locked_phone text;
 v_request public.guest_booking_requests_v207%rowtype;
 v_guest public.client_guests_v207%rowtype;v_booking public.bookings%rowtype;
begin
 select m.role into v_role from public.organization_memberships m
 join public.organizations o on o.id=m.organization_id and o.status='active'
 where m.organization_id=p_organization and m.user_id=v_actor and m.active;
 if v_role not in ('owner','admin','specialist') or v_role is null then raise exception using errcode='42501',message='guest_booking_access_denied';end if;
 if p_request_id is null or p_guest is null or p_flow is null or p_flow not in ('standard','visit','day','day_exception','repeat')
   or jsonb_typeof(p_params) is distinct from 'object' or char_length(btrim(coalesce(p_guest_name,''))) not between 1 and 120 then
   raise exception using errcode='22023',message='invalid_guest_booking';end if;
 v_fingerprint:=encode(pg_catalog.sha256(convert_to(jsonb_build_array(p_organization,p_guest,btrim(p_guest_name),p_flow,p_params)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,20701));
 select * into v_request from public.guest_booking_requests_v207 where request_id=p_request_id;
 if found then
   if v_request.actor_id<>v_actor or v_request.fingerprint<>v_fingerprint or v_request.receipt is null then
     raise exception using errcode='P0001',message='guest_booking_request_conflict';end if;
   return v_request.receipt;
 end if;
 if exists(select 1 from public.bookings where request_id=p_request_id) then
   raise exception using errcode='P0001',message='guest_booking_request_conflict';end if;
 v_locked_phone:=public.normalize_client_phone(p_params->>'p_client_phone');
 if v_locked_phone is null or v_locked_phone !~ '^7[0-9]{10}$' then
   raise exception using errcode='42501',message='guest_booking_scope_unconfirmed';end if;
 -- Same contact lock as the existing v134 rename, before any booking/profile
 -- row is locked. Never acquire a second phone after delegating the write.
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':'||v_locked_phone,134));
 -- No generic RPC execution. Each existing writer keeps its authorization,
 -- slot locks, duration, payment snapshots and request identity.
 insert into public.guest_booking_requests_v207(request_id,actor_id,organization_id,fingerprint)
 values(p_request_id,v_actor,p_organization,v_fingerprint);
 if p_flow='standard' then
   v_receipt:=public.provider_book_appointment(p_request_id,(p_params->>'p_service')::uuid,(p_params->>'p_date')::date,
     (p_params->>'p_time')::time,p_params->>'p_client_name',p_params->>'p_client_phone');
 elsif p_flow='visit' then
   v_receipt:=public.create_provider_visit_v198(p_request_id,p_organization,(p_params->>'p_location')::uuid,
     (p_params->>'p_service')::uuid,(p_params->>'p_date')::date,(p_params->>'p_time')::time,
     p_params->>'p_client_name',p_params->>'p_client_phone',(p_params->>'p_minute_rate')::integer,(p_params->>'p_duration_minutes')::integer);
 elsif p_flow in ('day','day_exception') then
   if p_flow='day' then
     v_receipt:=public.book_minuta_provider_day_v192(p_organization,(p_params->>'p_location')::uuid,p_request_id,
       (p_params->>'p_service')::uuid,(p_params->>'p_date')::date,(p_params->>'p_time')::time,
       p_params->>'p_client_name',p_params->>'p_client_phone',(p_params->>'p_expected_price_rub')::integer,(p_params->>'p_expected_duration_minutes')::integer);
   else
     v_receipt:=public.book_minuta_day_exception_v192(p_organization,(p_params->>'p_location')::uuid,p_request_id,
       (p_params->>'p_service')::uuid,(p_params->>'p_date')::date,(p_params->>'p_time')::time,
       p_params->>'p_client_name',p_params->>'p_client_phone',(p_params->>'p_expected_price_rub')::integer,(p_params->>'p_expected_duration_minutes')::integer);
   end if;
 else
   v_receipt:=public.provider_repeat_appointment_v164(p_request_id,(p_params->>'p_source_booking')::uuid,p_params->>'p_source_signature',
     (p_params->>'p_date')::date,(p_params->>'p_time')::time,p_params->>'p_client_name',p_params->>'p_client_phone',
     (p_params->>'p_total_price_rub')::integer,coalesce(p_params->>'p_comment',''));
 end if;
 select * into v_booking from public.bookings where request_id=p_request_id for update;
 if not found or row(v_booking.performer_id,v_booking.organization_id) is distinct from row(v_actor,p_organization) then
   raise exception using errcode='42501',message='guest_booking_scope_unconfirmed';end if;
 v_phone:=public.normalize_client_phone(v_booking.client_phone);
 if v_phone is null or v_phone !~ '^7[0-9]{10}$' or v_phone is distinct from v_locked_phone then
   raise exception using errcode='42501',message='guest_booking_scope_unconfirmed';end if;
 -- Derive the CRM key from the actual booking, never from a global phone
 -- identity lookup. Leave client_account_id, status and identity grants intact.
 perform pg_advisory_xact_lock(hashtextextended(p_guest::text,20702));
 select * into v_guest from public.client_guests_v207 where id=p_guest for update;
 if found then
   if row(v_guest.organization_id,v_guest.booker_phone,v_guest.name) is distinct from
      row(p_organization,v_phone,btrim(p_guest_name)) then
     raise exception using errcode='42501',message='guest_contact_conflict';end if;
 else
   insert into public.client_guests_v207(id,organization_id,booker_phone,name)
     values(p_guest,p_organization,v_phone,btrim(p_guest_name));
 end if;
 insert into public.guest_bookings_v207(booking_id,organization_id,guest_id) values(v_booking.id,p_organization,p_guest);
 v_receipt:=v_receipt||jsonb_build_object('guest_id',p_guest,'guest_name',btrim(p_guest_name));
 update public.guest_booking_requests_v207 set receipt=v_receipt where request_id=p_request_id;
 return v_receipt;
end $$;

create function public.get_minuta_client_guests_v207(p_organization uuid,p_phone text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_role text;v_phone text:=public.normalize_client_phone(p_phone);
begin
 v_role:=public.require_minuta_client_field_access(p_organization,v_phone,false);
 return jsonb_build_object('organization_id',p_organization,'guests',coalesce((
   select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'bookings',coalesce((
     select jsonb_agg(jsonb_build_object('id',b.id,'booking_date',b.booking_date,'booking_time',b.booking_time,
       'status',b.status,'service_id',b.service_id) order by b.booking_date desc,b.booking_time desc,b.id)
     from public.guest_bookings_v207 link join public.bookings b on b.id=link.booking_id
     where link.guest_id=g.id and link.organization_id=g.organization_id and b.organization_id=g.organization_id
       and public.normalize_client_phone(b.client_phone)=g.booker_phone and (v_role in ('owner','admin') or b.performer_id=auth.uid())
   ),'[]'::jsonb)) order by g.name,g.id)
   from public.client_guests_v207 g
   where g.organization_id=p_organization and g.booker_phone=v_phone
     and (not exists(select 1 from public.guest_bookings_v207 link where link.guest_id=g.id)
       or exists(select 1 from public.guest_bookings_v207 link join public.bookings b on b.id=link.booking_id
         where link.guest_id=g.id and link.organization_id=g.organization_id and b.organization_id=g.organization_id
           and public.normalize_client_phone(b.client_phone)=g.booker_phone))
     and (v_role in ('owner','admin') or exists(select 1 from public.guest_bookings_v207 link
       join public.bookings b on b.id=link.booking_id where link.guest_id=g.id and b.performer_id=auth.uid()
         and link.organization_id=g.organization_id and b.organization_id=g.organization_id
         and public.normalize_client_phone(b.client_phone)=g.booker_phone))
 ),'[]'::jsonb));
end $$;
create function public.get_minuta_booking_guest_v207(p_organization uuid,p_booking uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare b public.bookings%rowtype;v_role text;begin
 select * into b from public.bookings where id=p_booking and organization_id=p_organization;
 if not found then raise exception using errcode='42501',message='guest_booking_access_denied';end if;
 v_role:=public.require_minuta_client_field_access(p_organization,b.client_phone,false);
 if v_role is null or (v_role not in ('owner','admin') and b.performer_id is distinct from auth.uid()) then
  raise exception using errcode='42501',message='guest_booking_access_denied';end if;
 return jsonb_build_object('organization_id',p_organization,'booking_id',p_booking,'guest',(
  select jsonb_build_object('id',g.id,'name',g.name) from public.guest_bookings_v207 link
  join public.client_guests_v207 g on g.id=link.guest_id where link.booking_id=p_booking
    and link.organization_id=p_organization and g.organization_id=p_organization
    and g.booker_phone=public.normalize_client_phone(b.client_phone)));
end $$;
revoke all on function public.get_minuta_booking_guest_v207(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_booking_guest_v207(uuid,uuid) to authenticated;
revoke all on function public.book_minuta_guest_v207(uuid,uuid,uuid,text,text,jsonb),
 public.get_minuta_client_guests_v207(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.book_minuta_guest_v207(uuid,uuid,uuid,text,text,jsonb),
 public.get_minuta_client_guests_v207(uuid,text) to authenticated;
commit;
