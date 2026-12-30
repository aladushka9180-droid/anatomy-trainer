\set ON_ERROR_STOP on
do $$begin if current_database()<>'visit_clock_synthetic' or inet_server_addr()<>'127.0.0.1' then raise exception 'isolated database required';end if;end$$;
set plpgsql.check_asserts=on;
\ir ../../../tests/visit-timezone-isolated.sql
\ir ../../../tests/client-notifications-v235.sql
\ir ../../client-notifications-v235.sql
set timezone='America/New_York';
alter table public.bookings add client_phone text default '12345', add performer_id uuid,
 add service_id uuid, add booking_code text, add client_name text;
create table public.services(id uuid,name text);
create table public.performer_profiles(id uuid,display_name text);
create table public.booking_client_timezones(booking_id uuid primary key, timezone text);
create table public.organization_notification_channels(organization_id uuid,audience text,channel text,enabled boolean);
alter table public.notification_outbox drop constraint notification_outbox_booking_id_kind_audience_key,
 add id uuid default gen_random_uuid(),add event_key text unique,add channel text,add payload jsonb,
 add performer_id uuid,add recipient_key text,add dispatcher text,add last_error_code text,
 alter status set default 'pending',alter attempts set default 0;
create function public.minuta_notification_event_enabled(public.organization_notification_settings,text)
returns boolean language sql as $$select ($1).booking_reminder_enabled$$;
create table public.notification_v114_organization_cutovers(organization_id uuid);
create table public.notification_recipient_endpoints(organization_id uuid,audience text,subject_key text,
 channel text,active boolean,updated_at timestamptz,destination jsonb);
create function public.minuta_notification_next_allowed_at_v126(uuid,timestamptz)
returns timestamptz language sql as $$select $2$$;
-- Exact source from supabase/migrations/20261218120000_booking_client_timezone.sql.
drop function public.enqueue_minuta_booking_notification(uuid,text);
create or replace function public.enqueue_minuta_booking_notification(p_booking uuid,p_kind text)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  v_booking public.bookings%rowtype;
  v_settings public.organization_notification_settings%rowtype;
  v_payload jsonb; v_recipient text; v_event_key text;
  v_inserted integer:=0; v_row record;
begin
  if p_kind not in('booking_created','booking_confirmed','booking_confirmation_request',
    'booking_rescheduled','booking_cancelled','booking_reminder') then
    raise exception using errcode='22023',message='invalid_notification_kind';
  end if;
  select * into v_booking from public.bookings where id=p_booking;
  if not found or regexp_replace(coalesce(v_booking.client_phone,''),'[^0-9]','','g')='0000000000' then return 0; end if;
  select * into v_settings from public.organization_notification_settings
    where organization_id=v_booking.organization_id;
  if not found or not v_settings.enabled
     or not public.minuta_notification_event_enabled(v_settings,p_kind) then return 0; end if;

  select jsonb_build_object(
    'booking_code',v_booking.booking_code,'client_name',v_booking.client_name,
    'client_phone',v_booking.client_phone,'booking_date',v_booking.booking_date,
    'booking_time',v_booking.booking_time,'service_name',service.name,
    'performer_name',profile.display_name,
    'client_timezone',(select stored.timezone from public.booking_client_timezones stored
      where stored.booking_id=v_booking.id)
  ) into v_payload
  from public.services service
  join public.performer_profiles profile on profile.id=v_booking.performer_id
  where service.id=v_booking.service_id;
  for v_row in
    select channel.audience,channel.channel
    from public.organization_notification_channels channel
    where channel.organization_id=v_booking.organization_id and channel.enabled
      and(p_kind<>'booking_confirmation_request' or channel.audience='client')
    order by channel.audience,channel.channel
  loop
    v_recipient:=case when v_row.audience='provider' then v_booking.performer_id::text
      else regexp_replace(coalesce(v_booking.client_phone,''),'[^0-9]','','g') end;
    if coalesce(v_recipient,'')='' then continue; end if;
    v_event_key:=case
      when p_kind='booking_created' and v_row.audience='provider' and v_row.channel='telegram'
        then 'booking:'||v_booking.id::text||':created:telegram'
      when p_kind in('booking_rescheduled','booking_reminder','booking_confirmation_request')
        then 'booking:'||v_booking.id::text||':'||p_kind||':'||v_booking.booking_date::text||':'||v_booking.booking_time::text||':'||v_row.audience||':'||v_row.channel
      else 'booking:'||v_booking.id::text||':'||p_kind||':'||v_row.audience||':'||v_row.channel
    end;
    insert into public.notification_outbox(
      performer_id,booking_id,organization_id,event_key,kind,channel,
      audience,recipient_key,payload,dispatcher,next_attempt_at
    ) values(
      v_booking.performer_id,v_booking.id,v_booking.organization_id,v_event_key,p_kind,v_row.channel,
      v_row.audience,v_recipient,v_payload,'unified',now()
    ) on conflict(event_key) do nothing;
    if found then v_inserted:=v_inserted+1; end if;
  end loop;
  return v_inserted;
end
$$;
revoke all on function public.enqueue_minuta_booking_notification(uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.enqueue_due_minuta_booking_reminders(integer) from public,anon,authenticated;
grant execute on function public.enqueue_due_minuta_booking_reminders(integer) to service_role;
create temp table initial as select oid,proowner,proacl,prosrc from pg_proc where proname in
 ('enqueue_due_minuta_booking_reminders','enqueue_minuta_booking_notification','minuta_allow_catchup_reminder_claim');
\ir forward.sql
\ir rollback.sql
do $$begin
 assert (select count(*)=3 from initial i join pg_proc p using(oid)
   where (i.proowner,i.proacl,i.prosrc) is not distinct from (p.proowner,p.proacl,p.prosrc));
 assert not exists(select from pg_attribute where attrelid='public.bookings'::regclass and attname='notification_schedule_revision');
end$$;
\ir forward.sql
begin;
do $test$
declare org uuid:=gen_random_uuid(); loc uuid:=gen_random_uuid(); agent uuid:=gen_random_uuid();
 svc uuid:=gen_random_uuid(); b uuid; c uuid; slot timestamp; job uuid; r record; earlier uuid;
begin
 assert not exists(select from initial i join pg_proc p using(oid) where
 (p.proowner,p.proacl) is distinct from (i.proowner,i.proacl) or
 (p.proname='minuta_allow_catchup_reminder_claim' and i.prosrc<>p.prosrc));
 insert into public.organizations values(org,'synthetic');
 insert into public.locations values(loc,org,'Asia/Tokyo');
 insert into public.organization_notification_settings values(org,true,true,true,'UTC',180,60);
 insert into public.services values(svc,'test');
 insert into public.performer_profiles values(agent,'test');
 insert into public.organization_notification_channels values(org,'provider','telegram',true),(org,'client','telegram',true);
 insert into public.notification_v114_organization_cutovers values(org);
 insert into public.notification_recipient_endpoints values(org,'client','12345','telegram',true,now(),'{}');
 for r in select * from (values
   (10,null,'confirmed',2),(100,60,'confirmed',2),(20,0,'confirmed',2),
   (600,1440,'confirmed',2),(220,null,'confirmed',0),(1471,1440,'confirmed',0),
   (-1,180,'confirmed',0),(0,180,'confirmed',0),(8,60,'new',0),(9,60,'cancelled',0),
   (40,180,'confirmed',2)) x(delta,choice,state,expected)
 loop
   b:=gen_random_uuid(); c:=gen_random_uuid();
   slot:=(now()+make_interval(mins=>r.delta)) at time zone (case when r.delta=40 then 'Europe/Samara' else 'Asia/Tokyo' end);
   insert into public.client_accounts values(c);
   if r.choice is not null then insert into public.client_reminder_choices_v235 values(org,c,r.choice); end if;
   insert into public.bookings(id,organization_id,location_id,booking_date,booking_time,status,client_account_id,performer_id,service_id)
    values(b,org,case when r.delta=40 then null else loc end,slot::date,slot::time,r.state,c,agent,svc);
   insert into public.booking_client_timezones values(b,'Europe/London');
   assert public.enqueue_due_minuta_booking_reminders(1)=r.expected, 'delta='||r.delta;
   assert public.enqueue_due_minuta_booking_reminders(500)=0;
   assert (select count(*)=r.expected from public.notification_outbox where booking_id=b and payload->>'client_timezone'='Europe/London');
   select id into job from public.notification_outbox where booking_id=b and audience='client';
   if r.delta=600 then
     assert (select next_attempt_at=now()+interval '420 minutes' from public.notification_outbox where booking_id=b and audience='provider');
     assert (select next_attempt_at=now() from public.notification_outbox where id=job);
   elsif r.delta=100 then
     assert (select next_attempt_at=now()+interval '40 minutes' from public.notification_outbox where id=job);
     assert (select next_attempt_at=now() from public.notification_outbox where booking_id=b and audience='provider');
   elsif r.delta=20 then
     assert (select status='cancelled' from public.notification_outbox where id=job);
     assert not public.minuta_allow_catchup_reminder_claim(job,'{}','{}');
     assert (select status='pending' from public.notification_outbox where booking_id=b and audience='provider');
   elsif r.delta=10 then
     earlier:=b;
     assert public.minuta_allow_catchup_reminder_claim(job,'{}','{}');
     update public.notification_outbox set attempts=2 where id=job;
     assert not public.minuta_allow_catchup_reminder_claim(job,'{}','{}');
     update public.notification_outbox set attempts=1 where id=job;
     insert into public.notification_outbox(booking_id,audience,kind,event_key,status,attempts,payload,last_error_code)
       select b,'client',kind,event_key||':peer','failed',1,payload,'telegram_delivery_unknown' from public.notification_outbox where id=job;
     assert not public.minuta_allow_catchup_reminder_claim(job,'{}','{}');
   end if;
 end loop;
 update public.bookings set booking_date=slot::date+1 where id=b;
 update public.bookings set booking_date=slot::date,client_phone='000-000-0000' where id=b;
 assert public.enqueue_due_minuta_booking_reminders(1)=0;
 update public.bookings set client_phone='12345' where id=b;
 update public.organization_notification_channels set enabled=false where organization_id=org;
 assert public.enqueue_due_minuta_booking_reminders(1)=0;
 update public.organization_notification_channels set enabled=true where organization_id=org;
 update public.organization_notification_settings set booking_reminder_enabled=false where organization_id=org;
 assert public.enqueue_due_minuta_booking_reminders(1)=0;
 update public.organization_notification_settings set booking_reminder_enabled=true where organization_id=org;
 assert public.enqueue_due_minuta_booking_reminders(1)=2;
 update public.bookings set notification_schedule_revision=77 where id=b;
 assert (select notification_schedule_revision=2 from public.bookings where id=b);
 update public.bookings set booking_time=booking_time+interval '1 minute' where id=earlier;
 update public.bookings set booking_time=booking_time-interval '1 minute' where id=earlier;
 assert public.enqueue_due_minuta_booking_reminders(1)=2;
 assert (select count(*)=2 from public.notification_outbox where booking_id=earlier and event_key like '%:revision:2');
 assert public.enqueue_due_minuta_booking_reminders(1)=0;
 select id into job from public.notification_outbox where booking_id=earlier and audience='client' and event_key like '%:revision:2';
 assert public.minuta_allow_catchup_reminder_claim(job,'{}','{}');
end $test$;
rollback;
\ir rollback.sql
\echo Scheduler v235 PASS
