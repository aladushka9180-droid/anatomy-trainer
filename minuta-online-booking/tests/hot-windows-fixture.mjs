// No connection strings. Synthetic catalogue, availability and base writer for the isolated v2/v3 and v122 RPCs.
import { readFileSync } from 'node:fs';
export const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
export const migration = read('supabase-candidate-hot-windows.sql');
export const rollback = read('supabase-candidate-hot-windows-rollback.sql');
function snippet(n, begin, end) {
  const script=read('supabase-migration-v'+n+'.sql').replaceAll('\r\n','\n');
  const at=script.indexOf(begin),to=script.indexOf(end,at+begin.length);
  if (at<0 || to<0) throw Error('missing fixture dependency: '+n);
  return script.slice(at,to);
}
export const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
export const org=id(1),loc=id(2),svc=id(3),owner=id(4),staff=id(5),other=id(6);
function fragment(path,begin,end) {
 const s=read(path),i=s.indexOf(begin),j=s.indexOf(end,i+1);
 if(i<0||j<=i)throw Error('missing fixture segment: '+begin);
 return s.slice(i,j);
}
const visitFixture=(a,b)=>fragment('tests/visit-edit-v236.sql',a,b);
export const fixture=`
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema extensions;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function extensions.digest(text,text) returns bytea language sql immutable as $$
 select sha256(convert_to($1,'UTF8')) where $2='sha256'
$$;
create table public.organizations(id uuid primary key,status text,public_slug text,public_booking_enabled boolean);
create table public.locations(id uuid primary key,organization_id uuid,name text,active boolean,timezone text);
create table public.services(id uuid primary key,performer_id uuid,name text,active boolean,price_rub int,duration_minutes int);
create table public.organization_memberships(organization_id uuid,user_id uuid,role text,active boolean,is_bookable boolean);
create table public.organization_booking_policy_settings(organization_id uuid,enabled boolean);
create function public.resolve_minuta_booking_policy(uuid,uuid,uuid) returns jsonb language sql as $$
 select '{"deposit_mode":"fixed"}'::jsonb
$$;
create table public.bookings(
 id uuid primary key default gen_random_uuid(), organization_id uuid,location_id uuid,service_id uuid,performer_id uuid,
 client_name text,client_phone text,provider_note text,booking_date date,booking_time time,status text default 'new',
 booking_code text default gen_random_uuid()::text,manage_token uuid default gen_random_uuid() unique,request_id uuid unique,
 request_fingerprint text,duration_minutes int,total_price_rub int,original_price_rub int,booking_policy_snapshot jsonb default '{}',
 payment_status text default 'not_required',deposit_amount_rub int default 0,reschedule_count int default 0
);
create unique index occupied on public.bookings(performer_id,booking_date,booking_time) where status<>'cancelled';
-- Exercise both outcomes of v154 without credentials. A synthetic flag exists in this in-memory fixture only.
create function public.lookup_primetime_booking_request_v154(uuid) returns setof public.bookings language sql stable as $$
 select * from public.bookings where request_id=$1 and current_setting('test.lookup_enabled',true)='yes'
$$;
create table public.booking_outcomes(booking_id uuid primary key,visit_status text,payment_method text,amount_rub int);
create function public.get_minuta_staff_report_availability(uuid,date,date,uuid) returns jsonb language sql as $$
 select jsonb_build_object('complete',current_setting('test.incomplete',true) is distinct from 'yes',
   'completeness_version',2,'available_minutes',120)
$$;
create table public.benefit_redemptions(booking_id uuid,status text);
create table public.loyalty_redemptions(booking_id uuid);
create table public.client_reschedule_requests(request_id uuid primary key,booking_id uuid,requested_date date,requested_time time,result_code text);
create table public.performer_profiles(id uuid primary key);
insert into public.performer_profiles values ('${staff}'),('${other}');
insert into public.organizations values ('${org}','active','demo',true);
insert into public.locations values ('${loc}','${org}','Тест',true,'Europe/Samara');
insert into public.services values ('${svc}','${staff}','Массаж спины',true,2500,60),
 ('${id(7)}','${other}','Дополнительный мастер',true,3200,30),('${id(8)}','${staff}','Поминутно',true,60,1);
insert into public.organization_memberships values ('${org}','${owner}','owner',true,false),
 ('${org}','${staff}','specialist',true,true),('${org}','${other}','specialist',true,true);
create function public.get_public_minuta_available_slots_v101(text,uuid,uuid,date,date)
 returns table(booking_date date,booking_time time) language sql stable as $$
 select $4+i, make_time(n,0,0)
 from generate_series(0,$5-$4) i cross join generate_series(8,20) n
 where $1='demo' and $2='${loc}' and not exists(select 1 from public.bookings b join public.services s on s.id=$3
   where b.performer_id=s.performer_id and b.status<>'cancelled' and b.booking_date=$4+i and b.booking_time=make_time(n,0,0))
$$;
create function public.get_reschedule_slots_v5(uuid,date,date)
 returns table(booking_date date,booking_time time) language sql stable as $$
 select a.* from public.bookings b cross join lateral public.get_public_minuta_available_slots_v101(
  'demo',b.location_id,b.service_id,$2,$3) a where b.manage_token=$1
$$;
create function public.book_minuta_appointment(p_request_id uuid,p_slug text,p_location uuid,p_service uuid,p_date date,
 p_time time,p_client_name text,p_client_phone text) returns table(booking_code text,manage_token uuid) language plpgsql as $$
declare s public.services;
begin
 select * into strict s from public.services where id=p_service;
 perform pg_advisory_xact_lock(hashtextextended(s.performer_id::text||p_date::text,0));
 if not exists(select 1 from public.get_public_minuta_available_slots_v101(p_slug,p_location,p_service,p_date,p_date) a
  where a.booking_time=p_time) then raise exception 'slot_unavailable';end if;
 return query insert into public.bookings as b(organization_id,location_id,service_id,performer_id,
   booking_date,booking_time,client_name,client_phone,duration_minutes,request_id,request_fingerprint)
 values('${org}',p_location,p_service,s.performer_id,p_date,p_time,p_client_name,p_client_phone,s.duration_minutes,p_request_id,
  encode(extensions.digest(p_service::text||chr(31)||p_date::text||chr(31)||p_time::text||chr(31)||trim(p_client_name)||chr(31)||
   regexp_replace(p_client_phone,'[^0-9]','','g'),'sha256'),'hex'))
 returning b.booking_code,b.manage_token;
end $$;
${snippet(71,'create or replace function public.get_minuta_schedule_role','revoke all on function public.get_minuta_schedule_role')}
${snippet(53,'create table if not exists public.booking_session_items','for each row execute function public.initialize_booking_session_item();')}for each row execute function public.initialize_booking_session_item();
${snippet(153,'create or replace function public.book_minuta_appointment_v2','alter function public.book_minuta_appointment_v2')}
${snippet(170,'create or replace function public.book_minuta_appointment_v3','alter function public.book_minuta_appointment_v3')}
${snippet(76,'create or replace function public.reschedule_booking_v2','revoke all on function public.reschedule_booking_v2')}
${snippet(122,'create or replace function public.reschedule_booking_v2','revoke all on function public.reschedule_booking_v2')}
alter table public.bookings add column refund_status text,add column client_confirmed_at timestamptz,
 add column slot_start timestamp generated always as (booking_date+booking_time) stored,
 add column slot_end timestamp generated always as (booking_date+booking_time+make_interval(mins=>duration_minutes)) stored;
create schema minuta_offer_private;
${visitFixture('create table booking_policies','create table booking_outcomes')}
${visitFixture('create table minuta_offer_private.booking_requests','create table organization_booking_policy_settings')}
${visitFixture('create table service_resource_requirements','create table client_guests_v207')}
${visitFixture('create function get_public_minuta_catalog_v5','create function get_minuta_inventory_role')}
${fragment('recovery/visit-edit-v236.sql','create function public.client_visit_v236','-- The account supplies only tokens')}
`;
