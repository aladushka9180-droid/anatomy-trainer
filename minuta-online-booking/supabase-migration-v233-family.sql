-- Apply only after v167/v207, rehearsal, backup and rollback verification.
begin;
set local lock_timeout='5s';
create table public.family_requests_v233(
 id uuid primary key, fingerprint text not null, organization_id uuid not null references public.organizations(id),
 actor uuid, item_ids uuid[] not null, created_at timestamptz not null default now(),
 check(cardinality(item_ids) between 2 and 6)
);
alter table public.family_requests_v233 enable row level security;
revoke all on public.family_requests_v233 from public,anon,authenticated,service_role;

-- A public request can only use the existing public v2 writer. A provider
-- request must additionally pass v207's authenticated role and ownership checks.
create function public.book_minuta_family_v233(
 p_request_id uuid, p_slug text, p_location uuid, p_client_name text,
 p_client_phone text, p_items jsonb, p_provider_organization uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 pro boolean := p_provider_organization is not null;
 actor_id uuid := case when pro then auth.uid() end;
 org uuid; performer uuid; contact text := public.normalize_client_phone(p_client_phone);
 fp text; prior public.family_requests_v233%rowtype;
 item jsonb; ids uuid[] := '{}'; visit_ids uuid[] := '{}'; rid uuid; sid uuid;
 visit public.bookings%rowtype; created record; gid uuid; guest text;
 day_key date; start_day date; at_time time; price integer; minutes integer;
 catalog jsonb; last_end timestamp; receipt jsonb; summary text;
begin
 if p_request_id is null or p_location is null or jsonb_typeof(p_items) is distinct from 'array'
    or coalesce(length(btrim(p_client_name)),0) not between 2 and 80
    or coalesce(contact,'') !~ '^7[0-9]{10}$' then raise exception 'invalid_family'; end if;
 if jsonb_array_length(p_items) not between 2 and 6 then raise exception 'invalid_family_size'; end if;
 if pro then
   select m.organization_id into org from public.organization_memberships m
   join public.organizations o on o.id=m.organization_id and o.status='active'
   where m.organization_id=p_provider_organization and m.user_id=actor_id
   and m.active and m.role in ('owner','admin','specialist') for share;
 else
   select id into org from public.organizations
   where public_slug=p_slug and status='active' and public_booking_enabled for share;
 end if;
 if org is null then raise exception 'family_access_denied' using errcode='42501'; end if;
 -- Existing public v2 and Pro standard writers currently use Samara wall time.
 perform 1 from public.locations where organization_id=org and id=p_location and active
   and timezone='Europe/Samara' for share;
 if not found then raise exception 'location_unavailable'; end if;
 fp:=encode(pg_catalog.sha256(convert_to(jsonb_build_array(org,actor_id,p_location,btrim(p_client_name),contact,p_items)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,233));
 select * into prior from public.family_requests_v233 where id=p_request_id for update;
 if found then
   if prior.fingerprint<>fp or prior.actor is distinct from actor_id or prior.organization_id<>org
      then raise exception 'multi_service_request_conflict'; end if;
   ids:=prior.item_ids;
 else
   perform pg_advisory_xact_lock(hashtextextended(org::text||':'||contact,134));
   -- Keep the public catalog restrictions even when the caller skips the quote.
   -- Repeating a visible service for different guests is intentional.
   if not pro then catalog:=public.get_public_minuta_catalog_v5(p_slug); end if;
   for item in select value from jsonb_array_elements(p_items) loop
     rid:=(item->>'request_id')::uuid; sid:=(item->>'service_id')::uuid;
     day_key:=(item->>'booking_date')::date; at_time:=(item->>'booking_time')::time;
     price:=(item->>'expected_price_rub')::integer; minutes:=(item->>'expected_duration_minutes')::integer;
     guest:=btrim(item->>'guest_name'); start_day:=coalesce(start_day,day_key);
     if rid is null or sid is null or rid=p_request_id or rid=any(ids)
       or day_key is null or day_key<>start_day or at_time is null or extract(second from at_time)<>0
       or day_key+at_time < last_end or day_key+at_time > last_end+interval '180 minutes'
       or day_key+at_time <= (now() at time zone 'Europe/Samara') or day_key>current_date+31
       or coalesce(price,-1) not between 0 and 10000000 or coalesce(minutes,0) not between 1 and 480
       or coalesce(length(guest),0) not between 1 and 80 or guest ~ '[[:cntrl:]]'
       or jsonb_typeof(item->'guest_name') is distinct from 'string'
       then raise exception 'invalid_family_item'; end if;
     last_end:=day_key+at_time+make_interval(mins=>minutes);
     if last_end>(start_day+1)::timestamp then raise exception 'invalid_family_item'; end if;
     if exists(select 1 from public.bookings where request_id=rid) then raise exception 'multi_service_item_request_conflict'; end if;
     gid:=gen_random_uuid();
     if pro then
       perform public.book_minuta_guest_v207(rid,org,gid,guest,'standard',jsonb_build_object(
         'p_service',sid,'p_date',day_key,'p_time',at_time,'p_client_name',btrim(p_client_name),'p_client_phone',contact));
     else
       if not exists(
         select 1 from jsonb_array_elements(catalog->'services') s
         join public.organization_memberships m on m.user_id::text=s->>'performer_id'
           and m.organization_id=org and m.active and m.is_bookable
         where s->>'id'=sid::text and (s->'location_ids') ? p_location::text
       ) then raise exception 'multi_service_scope_unavailable'; end if;
       select * into created from public.book_minuta_appointment_v2(rid,p_slug,p_location,sid,
         day_key,at_time,btrim(p_client_name),contact,price,minutes);
       if created.result_code is distinct from 'ok' then raise exception 'multi_service_terms_changed'; end if;
     end if;
     select * into strict visit from public.bookings where request_id=rid for update;
     performer:=coalesce(performer,visit.performer_id);
     if performer is null or (pro and performer<>actor_id)
       or row(visit.organization_id,visit.location_id,visit.performer_id,visit.service_id,visit.booking_date,
              visit.booking_time,visit.duration_minutes,visit.original_price_rub,visit.total_price_rub,public.normalize_client_phone(visit.client_phone))
          is distinct from row(org,p_location,performer,sid,day_key,at_time,minutes,price,price,contact)
       then raise exception 'multi_service_terms_changed'; end if;
     if not pro then
       if visit.manage_token is distinct from created.manage_token or visit.booking_code is distinct from created.booking_code
          then raise exception 'family_ack_invalid'; end if;
       insert into public.client_guests_v207(id,organization_id,booker_phone,name) values(gid,org,contact,guest);
       insert into public.guest_bookings_v207(booking_id,organization_id,guest_id) values(visit.id,org,gid);
     end if;
     ids:=array_append(ids,rid); visit_ids:=array_append(visit_ids,visit.id);
   end loop;
   insert into public.family_requests_v233(id,fingerprint,organization_id,actor,item_ids)
     values(p_request_id,fp,org,actor_id,ids);
   -- Only newly enqueued initial client messages, one per enabled channel.
   -- Do not expose guest names, change staff alerts or touch later reminders.
   select 'Записи на семью · '||string_agg(to_char(b.booking_time,'HH24:MI'),', ' order by b.booking_time)
     into summary from public.bookings b where b.id=any(visit_ids);
   with pending as (
     select event_key,row_number() over(partition by channel,recipient_key order by array_position(visit_ids,booking_id),event_key) n
     from public.notification_outbox where booking_id=any(visit_ids) and audience='client'
       and kind in ('booking_created','booking_confirmed') and status='pending' and attempts=0
   ), removed as (
     delete from public.notification_outbox q using pending p where q.event_key=p.event_key and p.n>1
       and q.booking_id=any(visit_ids) and q.audience='client' and q.status='pending' and q.attempts=0
   )
   update public.notification_outbox q set payload=q.payload||jsonb_build_object('service_name',summary)
    from pending p where q.event_key=p.event_key and p.n=1 and q.booking_id=any(visit_ids) and q.audience='client';
 end if;
 select jsonb_agg(jsonb_build_object('position',u.pos,'request_id',b.request_id,
    'booking_code',b.booking_code,'service_id',b.service_id,'booking_date',b.booking_date,
    'booking_time',b.booking_time,'duration_minutes',b.duration_minutes,
    'original_price_rub',b.original_price_rub,'total_price_rub',b.total_price_rub,'status',b.status)
    || case when pro then jsonb_build_object('booking_id',b.id) else jsonb_build_object('manage_token',b.manage_token) end
    order by u.pos) into receipt
 from unnest(ids) with ordinality u(req,pos) join public.bookings b on b.request_id=u.req
 where b.organization_id=org and (not pro or b.performer_id=actor_id);
 if jsonb_array_length(receipt) is distinct from cardinality(ids) then raise exception 'family_incomplete'; end if;
 return jsonb_build_object('result_code','ok','request_id',p_request_id,'request_fingerprint',fp,
    'idempotent',prior.id is not null,'bookings',receipt);
end $$;
revoke all on function public.book_minuta_family_v233(uuid,text,uuid,text,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.book_minuta_family_v233(uuid,text,uuid,text,text,jsonb,uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
