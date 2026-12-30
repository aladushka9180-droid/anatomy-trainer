-- Disposable empty PostgreSQL only. No network, real contacts, roles or production adapters.
\set ON_ERROR_STOP on
do $$begin if current_database()<>'family_v233_synthetic' then raise exception 'test database required';end if;end$$;
create role anon;create role authenticated;create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select '00000000-0000-4000-8000-000000000002'::uuid $$;
create table organizations(id uuid primary key,status text,public_booking_enabled boolean,public_slug text);
insert into organizations values('00000000-0000-4000-8000-000000000001','active',true,'studio');
create table organization_memberships as select id organization_id,auth.uid() user_id,true is_bookable,true active,'owner'::text role from organizations;
create table locations as select id,id organization_id,true active,'Europe/Samara'::text timezone from organizations;
create table bookings(id uuid primary key default gen_random_uuid(),request_id uuid unique,organization_id uuid,location_id uuid,performer_id uuid,service_id uuid,client_phone text,booking_date date,booking_time time,duration_minutes int,original_price_rub int,total_price_rub int,booking_code text default 'synthetic',manage_token uuid default gen_random_uuid(),status text default 'new',unique(booking_date,booking_time));
create table auth.users(id uuid primary key);
insert into auth.users values(auth.uid());
create function require_minuta_client_field_access(uuid,text,boolean) returns text language sql as $$ select 'owner'::text $$;
create function get_public_minuta_catalog_v5(text) returns jsonb language sql as $$
 select jsonb_build_object('services',jsonb_build_array(jsonb_build_object(
 'id',id,'performer_id',auth.uid(),'location_ids',jsonb_build_array(id)))) from public.organizations where public_slug=$1
$$;
create table notification_outbox(event_key text primary key,booking_id uuid,audience text,kind text,channel text,recipient_key text,status text,attempts int,payload jsonb);
create function normalize_client_phone(text) returns text language sql as $$select $1$$;
create function book_minuta_appointment_v2(uuid,text,uuid,uuid,date,time,text,text,int,int)
returns table(result_code text,booking_code text,manage_token uuid) language plpgsql as $$
declare b public.bookings%rowtype;
begin
 if $6='14:30' then raise exception 'slot_unavailable';end if;
 insert into public.bookings(request_id,organization_id,location_id,performer_id,service_id,booking_date,booking_time,client_phone,duration_minutes,original_price_rub,total_price_rub)
 values($1,$3,$3,auth.uid(),$4,$5,$6,$8,$10,$9,$9) returning * into b;
 insert into public.notification_outbox values(b.id::text,b.id,'client','booking_created','test','demo','pending',0,'{}');
 return query select 'ok',b.booking_code,b.manage_token;
end $$;
create function provider_book_appointment(uuid,uuid,date,time,text,text) returns jsonb language plpgsql as $$
begin
 perform public.book_minuta_appointment_v2($1,'studio',(select id from public.organizations),$2,$3,$4,$5,$6,800,30);
 return '{}'::jsonb;
end $$;
\ir ../guest-fixture.sql
\ir ../supabase-migration-v233-family.sql
do $$
declare org uuid:=(select id from organizations);req uuid;items jsonb;r jsonb;mode uuid;offset_hour int;
begin
 foreach offset_hour in array array[10,12,14] loop
   req:=gen_random_uuid();mode:=case when offset_hour=12 then org end;
   select jsonb_agg(jsonb_build_object('request_id',gen_random_uuid(),'service_id',org,'guest_name','Demo '||n,
    'booking_date',current_date+2,'booking_time',make_time(offset_hour,0,0)+n*interval '30 minutes',
    'expected_price_rub',800,'expected_duration_minutes',30) order by n) into items from generate_series(0,2) n;
   if mode is null then
     begin
       perform public.book_minuta_family_v233(req,'studio',org,'Contact','70000000001',
         jsonb_set(items,'{1,service_id}',to_jsonb(gen_random_uuid())),mode);
       raise exception 'hidden service accepted';
     exception when others then if sqlerrm<>'multi_service_scope_unavailable' then raise;end if;end;
   end if;
   begin
    r:=public.book_minuta_family_v233(req,'studio',org,'Contact','70000000001',items,mode);
    assert offset_hour<>14 and jsonb_array_length(r->'bookings')=3;
    assert (r->'bookings'->0 ? 'manage_token')=(mode is null);
    assert (public.book_minuta_family_v233(req,'studio',org,'Contact','70000000001',items,mode)->>'idempotent')='true';
    begin
     perform public.book_minuta_family_v233(req,'studio',org,'Changed','70000000001',items,mode);
     raise exception 'expected conflict';
    exception when others then if sqlerrm<>'multi_service_request_conflict' then raise; end if;end;
   exception when others then if offset_hour<>14 or sqlerrm<>'slot_unavailable' then raise;end if;end;
 end loop;
 assert (select count(*)=6 from bookings);
 assert (select count(*)=6 from guest_bookings_v207);
 assert (select count(*)=3 from guest_booking_requests_v207);
 assert jsonb_array_length(public.get_minuta_client_guests_v207(org,'70000000001')->'guests')=6;
 assert (select bool_and((public.get_minuta_booking_guest_v207(org,b.id)#>>'{guest,name}')
    is not distinct from 'Demo '||((extract(epoch from b.booking_time)::int/1800)%4))
    from public.bookings b);
 assert (select count(*)=2 from notification_outbox);
 assert (select count(*)=2 from family_requests_v233);
end$$;
\ir ../recovery/disable-family-v233.sql
do $$begin
 assert not has_function_privilege('anon','public.book_minuta_family_v233(uuid,text,uuid,text,text,jsonb,uuid)','execute');
 assert (select count(*)=6 from bookings);
end$$;
