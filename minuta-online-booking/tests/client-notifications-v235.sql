-- Run after visit-timezone-isolated.sql on the ephemeral database only.
\set ON_ERROR_STOP on
do $$begin if current_database()<>'visit_clock_synthetic' then raise exception 'fixture database required';end if;end$$;
create schema extensions;
create extension pgcrypto with schema extensions;
create role anon;
create role authenticated;
create role service_role;
create table public.organizations(id uuid primary key,name text);
create table public.client_accounts(id uuid primary key);
alter table public.bookings add column client_account_id uuid;
create table public.client_marketing_consents(organization_id uuid,client_account_id uuid,status text,source text,
 note text,changed_at timestamptz,changed_by uuid,primary key(organization_id,client_account_id));
create table public.notification_outbox(organization_id uuid,booking_id uuid,kind text,status text,
 attempts int, audience text,group_participant_id uuid,fallback_of uuid,next_attempt_at timestamptz,unique(booking_id,kind,audience));
create table public.mock_session(session_id uuid,client_account_id uuid,organization_id uuid,session_scope text);
create function public.resolve_client_identity_session_v155(text) returns setof public.mock_session
 language sql as $$ select * from public.mock_session where $1='test' $$;
create or replace function public.enqueue_minuta_booking_notification(uuid,text) returns integer language plpgsql as $$
begin insert into public.notification_outbox select b.organization_id,b.id,$2,'pending',0,a,null,null,now()
 from public.bookings b cross join unnest(array['provider','client']) a where b.id=$1 on conflict do nothing; return found::integer; end$$;
create temp table before_choices as select oid,prosrc,proacl from pg_proc where proname in('enqueue_due_minuta_booking_reminders','minuta_allow_catchup_reminder_claim');
\ir ../recovery/client-notifications-v235.sql
do $test$
declare org uuid:=gen_random_uuid(); other_org uuid:=gen_random_uuid(); client uuid:=gen_random_uuid(); booking uuid:=gen_random_uuid();
 ref text:='ptorg_'||encode(extensions.digest('v155-organization:'||org::text,'sha256'),'hex');
 visit timestamp:=(now() at time zone 'Europe/Samara')+interval '3 hours'; r jsonb;
begin
 insert into public.organizations values(org,'Salon'),(other_org,'Other');
 insert into public.client_accounts values(client);
 insert into public.mock_session values(gen_random_uuid(),client,org,'organization');
 insert into public.organization_notification_settings values(org,true,true,true,'Europe/Samara',60,60);
 insert into public.bookings values(booking,org,null,visit::date,visit::time,'confirmed',client);
 begin perform public.client_notifications_v235('invalid',ref); raise exception 'accepted invalid';
 exception when raise_exception then assert sqlerrm='account_required'; end;
 begin perform public.client_notifications_v235('test','other','marketing',1); raise exception 'accepted another org';
 exception when raise_exception then assert sqlerrm='account_required'; end;
 r:=public.client_notifications_v235('test',ref);
 assert r->>'minutes'='-1' and r->>'marketing'='false';
 r:=public.client_notifications_v235('test',ref,'reminder',180);
 assert r->>'minutes'='180' and r->>'marketing'='false';
 perform public.enqueue_due_minuta_booking_reminders(500);
 perform public.enqueue_due_minuta_booking_reminders(500);
 assert (select count(*)=2 from public.notification_outbox where booking_id=booking);
 assert (select next_attempt_at=now() from public.notification_outbox where booking_id=booking and audience='client');
 assert (select next_attempt_at=now()+interval '2 hours' from public.notification_outbox where booking_id=booking and audience='provider');
 r:=public.client_notifications_v235('test',ref,'marketing',1);
 assert r->>'marketing'='true' and r->>'minutes'='180';
 perform public.client_notifications_v235('test',ref,'reminder',60);
 assert (select next_attempt_at=now()+interval '2 hours' from public.notification_outbox where booking_id=booking and audience='client');
 insert into public.notification_outbox values(org,booking,'booking_confirmed','pending',0,'client',null,null,now());
 r:=public.client_notifications_v235('test',ref,'reminder',0);
 assert r->>'marketing'='true' and r->>'minutes'='0';
 assert (select count(*)=1 from public.notification_outbox where booking_id=booking and status='cancelled' and audience='client' and kind='booking_reminder');
 assert (select count(*)=2 from public.notification_outbox where booking_id=booking and status='pending');
 update public.client_marketing_consents set note='existing evidence' where organization_id=org;
 r:=public.client_notifications_v235('test',ref,'marketing',0);
 assert (select note='existing evidence' from public.client_marketing_consents where organization_id=org);
 begin perform public.client_notifications_v235('test',ref,'reminder',10); raise exception 'accepted invalid minutes';
 exception when raise_exception then assert sqlerrm='invalid_choice'; end;
 update public.mock_session set session_scope='booking';
 begin perform public.client_notifications_v235('test',ref,'marketing',1); raise exception 'accepted booking access';
 exception when raise_exception then assert sqlerrm='account_required'; end;
 assert r->>'marketing'='false' and r->>'minutes'='0';
 assert not has_table_privilege('anon','public.client_reminder_choices_v235','select');
end $test$;
\ir ../recovery/client-notifications-v235-rollback.sql
do $$begin
 assert not exists(select 1 from before_choices b left join pg_proc p on p.oid=b.oid where (b.prosrc,b.proacl) is distinct from (p.prosrc,p.proacl));
 assert (select count(*)=1 from public.client_marketing_consents where status='revoked');
end$$;
