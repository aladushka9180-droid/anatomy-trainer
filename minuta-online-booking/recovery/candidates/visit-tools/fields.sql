-- Visit-specific values. Existing v89 client fields, preferences and visibility remain unchanged.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';

create table public.visit_field_definitions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  field_key text not null check(field_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text not null check(char_length(btrim(label)) between 1 and 80),
  field_type text not null check(field_type in ('text','textarea','number','date','boolean','select')),
  options jsonb not null default '[]',
  required boolean not null default false,
  sort_order integer not null default 0,
  unique(organization_id,field_key)
);
create table public.visit_field_values (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  revision integer not null check(revision>0),
  field_values jsonb not null check(jsonb_typeof(field_values)='object')
);
create table public.visit_field_requests (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_id uuid not null,actor_id uuid not null,booking_id uuid,
  fingerprint bytea not null,receipt jsonb not null,created_at timestamptz not null default now(),
  primary key(organization_id,request_id)
);
alter table public.visit_field_definitions enable row level security;
alter table public.visit_field_values enable row level security;
alter table public.visit_field_requests enable row level security;
revoke all on public.visit_field_definitions,public.visit_field_values,public.visit_field_requests from public,anon,authenticated,service_role;

create function public.get_minuta_visit_fields(p_organization uuid,p_booking uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare
  actor uuid:=auth.uid();
  membership text:=public.get_minuta_client_field_role(p_organization);
  saved public.visit_field_values%rowtype;
begin
  if actor is null or membership is null or membership not in ('owner','admin','specialist')
    or (p_booking is null and membership='specialist')
    or (p_booking is not null and not exists(
      select 1 from public.bookings where organization_id=p_organization and id=p_booking
        and (membership in ('owner','admin') or performer_id=actor)
    )) then raise exception using errcode='42501',message='visit_field_access_denied'; end if;
  select * into saved from public.visit_field_values where booking_id=p_booking and organization_id=p_organization;
  return jsonb_build_object('organization_id',p_organization,'booking_id',p_booking,'current_role',membership,
    'revision',coalesce(saved.revision,0),'values',coalesce(saved.field_values,'{}'::jsonb),
    'definitions',coalesce((select jsonb_agg(to_jsonb(d)-'organization_id' order by d.sort_order,d.label,d.id)
      from public.visit_field_definitions d where d.organization_id=p_organization),'[]'::jsonb));
end $f$;

create function public.save_minuta_visit_fields(p_organization uuid,p_booking uuid,p_revision integer,p_data jsonb,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare
  actor uuid:=auth.uid();
  membership text:=public.get_minuta_client_field_role(p_organization);
  previous public.visit_field_requests%rowtype;
  definition public.visit_field_definitions%rowtype;
  next_fields jsonb:='{}';
  h bytea:=sha256(convert_to(jsonb_build_array(actor,p_booking,p_revision,p_data)::text,'UTF8'));
  created_id uuid;
  answer jsonb;
  ver integer;
begin
  if actor is null or membership is null or membership not in ('owner','admin','specialist') or (p_booking is null and membership='specialist')
    then raise exception using errcode='42501',message='visit_field_access_denied'; end if;
  if p_request is null or p_revision is null or p_revision<0 or jsonb_typeof(p_data) is distinct from 'object'
    then raise exception using errcode='22023',message='invalid_visit_field_input'; end if;
  if p_booking is not null then
    perform 1 from public.bookings where id=p_booking and organization_id=p_organization
      and (membership in ('owner','admin') or performer_id=actor) for update;
    if not found then raise exception using errcode='42501',message='visit_field_access_denied'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('visit-fields:'||p_organization::text,0));
  select * into previous from public.visit_field_requests where organization_id=p_organization and request_id=p_request;
  if found then
    if previous.actor_id<>actor or previous.fingerprint<>h then
      raise exception using errcode='22023',message='visit_field_request_conflict'; end if;
    return previous.receipt;
  end if;
  if p_booking is null then
    if p_revision<>0 then raise exception using errcode='22023',message='invalid_field_definition'; end if;
    insert into public.visit_field_definitions(organization_id,field_key,label,field_type,options,required,sort_order)
    values(p_organization,p_data->>'field_key',btrim(p_data->>'label'),p_data->>'field_type',
      public.validate_minuta_client_field_definition(p_data->>'field_type',p_data->'options'),
      coalesce((p_data->>'required')::boolean,false),coalesce((p_data->>'sort_order')::integer,0))
    returning id into created_id;
    ver:=0;
  else
    select revision into ver from public.visit_field_values where booking_id=p_booking and organization_id=p_organization;
    if coalesce(ver,0)<>p_revision then raise exception using errcode='40001',message='visit_field_changed'; end if;
    if exists(select from jsonb_object_keys(p_data) k where not exists(
      select from public.visit_field_definitions d where d.organization_id=p_organization and d.id::text=k
    )) then raise exception using errcode='22023',message='unknown_visit_field'; end if;
    for definition in select * from public.visit_field_definitions where organization_id=p_organization loop
      if p_data ? definition.id::text then
        next_fields:=next_fields||jsonb_build_object(definition.id::text,
          public.validate_minuta_client_field_value(definition.field_type,definition.options,p_data->definition.id::text));
      elsif definition.required then
        raise exception using errcode='22023',message='required_visit_field';
      end if;
    end loop;
    ver:=p_revision+1;
    insert into public.visit_field_values(booking_id,organization_id,revision,field_values)
      values(p_booking,p_organization,ver,next_fields)
    on conflict(booking_id) do update set field_values=excluded.field_values,revision=excluded.revision
      where visit_field_values.organization_id=excluded.organization_id and visit_field_values.revision=p_revision;
    if not found then raise exception using errcode='40001',message='visit_field_changed'; end if;
  end if;
  answer:=jsonb_build_object('organization_id',p_organization,'booking_id',p_booking,'request_id',p_request,'definition_id',created_id,'revision',ver);
  insert into public.visit_field_requests(organization_id,request_id,actor_id,booking_id,fingerprint,receipt)
    values(p_organization,p_request,actor,p_booking,h,answer);
  return answer;
end $f$;

revoke all on function public.get_minuta_visit_fields(uuid,uuid),public.save_minuta_visit_fields(uuid,uuid,integer,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_visit_fields(uuid,uuid),public.save_minuta_visit_fields(uuid,uuid,integer,jsonb,uuid) to authenticated;
commit;
