\set ON_ERROR_STOP on
create role anon;create role authenticated;create role service_role;
create schema minuta_offer_private;
create table public.bookings(id uuid primary key,manage_token uuid,service_id uuid,booking_code text,performer_id uuid,organization_id uuid,location_id uuid,booking_date date,booking_time time,duration_minutes int,total_price_rub int,status text,client_phone text,booking_policy_snapshot jsonb,reschedule_count int default 0,deposit_amount_rub int,payment_status text,refund_status text,client_confirmed_at timestamptz,slot_start timestamp generated always as (booking_date+booking_time) stored,slot_end timestamp generated always as (booking_date+booking_time+make_interval(mins=>duration_minutes)) stored,created_at timestamptz default now());
create table public.services(id uuid,performer_id uuid,name text,price_rub int,duration_minutes int,active boolean);
create table organizations(id uuid,public_slug text,status text,public_booking_enabled boolean);
create table locations(id uuid,organization_id uuid,timezone text,active boolean);
create table performer_profiles(id uuid,display_name text);
create table booking_session_items(booking_id uuid,performer_id uuid,position int,item_kind text,service_id uuid,title text,duration_minutes int,price_rub int,extends_duration boolean);
create table booking_session_revisions(booking_id uuid,performer_id uuid,items jsonb,total_price_rub int,total_duration_minutes int);
create table booking_policies(performer_id uuid,deposit_enabled boolean);
create table booking_outcomes(booking_id uuid,visit_status text,amount_rub int);
create table benefit_redemptions(booking_id uuid,status text);
create table loyalty_redemptions(booking_id uuid);
create table minuta_offer_private.booking_requests(booking_id uuid);
create table public_multi_resource_route_items_v176(booking_id uuid);
create table public_multi_service_route_items_v167(booking_id uuid);
create table flexible_booking_requests_v180(booking_id uuid);
create table organization_booking_policy_settings(organization_id uuid,enabled boolean);
create table service_resource_requirements(service_id uuid,organization_id uuid,active boolean);
create table group_booking_events(performer_id uuid,event_date date,status text,start_time time,duration_minutes int);
create table client_guests_v207(id uuid,organization_id uuid,name text);
create table guest_bookings_v207(booking_id uuid,organization_id uuid,guest_id uuid);
create table inventory_items(id uuid,organization_id uuid,name text,unit text);
create table message_conversations_v162(id uuid primary key,primary_booking_id uuid);
create table message_support_requests_v162(conversation_id uuid,state text,created_at timestamptz);
create table message_support_agents_v162(active boolean);
create function minuta_message_support_can_access_v162(uuid) returns boolean language sql as 'select false';
create function get_public_minuta_catalog_v5(text) returns jsonb language sql as $$
select jsonb_build_object('services',jsonb_agg(jsonb_build_object('id',s.id,'performer_id',s.performer_id,'location_ids',jsonb_build_array(l.id)))) from public.services s cross join public.locations l where s.active$$;
create function get_available_slots(uuid,date,date,uuid) returns table(booking_time time) language sql as $$values(time '10:00'),(time '11:00'),(time '12:00'),(time '13:00')$$;
create function minuta_effective_day_schedule_v192(uuid,date,uuid,uuid) returns table(start_time time,end_time time,break_start time,break_end time) language sql as $$select time '09:00',time '18:00',time '12:00',time '13:00'$$;
create function minuta_effective_days_off_v192(uuid,date,uuid,uuid) returns table(all_day boolean,start_time time,end_time time) language sql as $$select false,null::time,null::time where false$$;
create function minuta_booking_fits_active_shift(uuid,uuid,uuid,date,time,int) returns boolean language sql as 'select true';
create function minuta_slot_respects_booking_buffer(uuid,date,time,int,uuid) returns boolean language sql as 'select true';
create function get_minuta_inventory_role(uuid) returns text language sql as $$select 'owner'::text$$;
create function visit_material_actual(uuid) returns table(item uuid,actual numeric) language sql as $$select id,4.5::numeric from public.inventory_items$$;
\ir ../recovery/visit-edit-v236.sql
\ir ../recovery/visit-edit-v236-rollback.sql
\ir ../recovery/visit-edit-v236.sql
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); loc uuid:=gen_random_uuid();m uuid:=gen_random_uuid(); d date:=current_date+5; q jsonb; f uuid; guest uuid:=gen_random_uuid();
begin
 insert into organizations values(org,'studio','active',true); insert into locations values(loc,org,'Europe/Samara',true);
 insert into performer_profiles values(m,'Мастер');insert into services values(a,m,'Спина',2000,60,true),(b,m,'Ноги',1000,30,true);
 insert into bookings(id,manage_token,service_id,booking_code,performer_id,organization_id,location_id,booking_date,booking_time,duration_minutes,total_price_rub,status,client_phone,booking_policy_snapshot)
 values(v,k,a,'demo',m,org,loc,d,'10:00',60,2000,'confirmed','test','{"max_reschedules":2}'),(gen_random_uuid(),gen_random_uuid(),b,'busy',m,org,loc,d,'11:00',30,1000,'confirmed','test','{}');
 q:=client_visit_v236(k,array[a,b],d);
 assert (q->>'price')::int=3000 and (q->>'duration')::int=90 and q->'slots'='["13:00"]'::jsonb,q::text;
 begin perform client_visit_v236(k,array[a,b],d,'10:00',q->>'revision');raise exception 'conflict not blocked';exception when others then assert sqlerrm='slot_unavailable',sqlerrm;end;
 assert (select duration_minutes=60 and reschedule_count=0 from bookings where id=v);
 f:=(visit_subscription_v236(k,'subscribe')->>'key')::uuid;
 perform client_visit_v236(k,array[a,b],d,'13:00',q->>'revision');
 assert (visit_calendar_v236(f)->>'duration')::int=90;
 begin perform client_visit_v236(k,array[a,b],d,'13:00',q->>'revision');raise exception 'stale not blocked';exception when others then assert sqlerrm='stale_selection',sqlerrm;end;
 q:=client_visit_v236(k,array[a],d+1);
 perform client_visit_v236(k,array[a],d+1,'10:00',q->>'revision');
 assert (select duration_minutes=60 and total_price_rub=2000 and reschedule_count=2 from bookings where id=v);
 begin perform client_visit_v236(k);raise exception 'limit not blocked';exception when others then assert sqlerrm='reschedule_too_late',sqlerrm;end;
 insert into booking_outcomes values(v,'completed',2000);
 insert into inventory_items values(gen_random_uuid(),org,'Масло','мл');
 assert history_materials_v236(array[v],org)->v::text->0->>'name'='Масло';
 insert into client_guests_v207 values(guest,org,'Гость');insert into guest_bookings_v207 values(v,org,guest);
 assert visit_family_v236(array[k])='["Гость"]'::jsonb and visit_family_v236(array[gen_random_uuid()])='[]'::jsonb;
 update bookings set status='cancelled' where id=v;
 assert visit_calendar_v236(f)->>'cancelled'='true';
 perform visit_subscription_v236(k,'revoke');assert visit_calendar_v236(f) is null;
 assert not has_table_privilege('anon','public.visit_feed_v236','SELECT');
 assert not has_function_privilege('anon','public.history_materials_v236(uuid[],uuid)','EXECUTE');
end $$;
