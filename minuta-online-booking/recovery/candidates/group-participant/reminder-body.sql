-- Unnumbered SOURCE. The guarded wrapper adds the discriminated outbox subject.
-- No public activation or destination-registration API is introduced.
create table public.group_reminder_settings_candidate(
 organization_id uuid primary key references public.organizations(id) on delete restrict,
 enabled boolean not null default false, worker_ready boolean not null default false,
 protocol integer not null default 1 check(protocol=1), check(not enabled or worker_ready)
);
create table public.group_event_epochs_candidate(
 event_id uuid primary key,organization_id uuid not null,revision bigint not null check(revision>0),
 foreign key(event_id,organization_id) references public.group_booking_events(id,organization_id) on delete restrict
);
create table public.group_participant_epochs_candidate(
 participant_id uuid primary key,organization_id uuid not null,revision bigint not null check(revision>0),
 foreign key(participant_id,organization_id) references public.group_booking_participants(id,organization_id) on delete restrict
);
alter table public.group_reminder_settings_candidate enable row level security;
alter table public.group_event_epochs_candidate enable row level security;
alter table public.group_participant_epochs_candidate enable row level security;
revoke all on public.group_reminder_settings_candidate,public.group_event_epochs_candidate,public.group_participant_epochs_candidate from public,anon,authenticated,service_role;
create table public.group_notification_receipts_candidate(
 outbox_id uuid not null references public.notification_outbox(id) on delete cascade,
 lock_token uuid not null,arguments jsonb not null,result text not null,
 created_at timestamptz not null default now(),primary key(outbox_id,lock_token)
);
alter table public.group_notification_receipts_candidate enable row level security;
revoke all on public.group_notification_receipts_candidate from public,anon,authenticated,service_role;
-- Bind every lease to the exact endpoint and consent observed at claim time.
create table public.group_notification_leases_candidate(
 outbox_id uuid not null references public.notification_outbox(id) on delete cascade,
 lock_token uuid not null,endpoint_digest text not null check(endpoint_digest~'^[a-f0-9]{64}$'),
 primary key(outbox_id,lock_token)
);
alter table public.group_notification_leases_candidate enable row level security;
revoke all on public.group_notification_leases_candidate from public,anon,authenticated,service_role;
-- Historical group contact data follows current staff scope, even after assignment changes.
-- Existing permissive policies and all legacy booking rows remain unchanged.
create policy group_outbox_current_staff_candidate on public.notification_outbox as restrictive for select to authenticated using(
 dispatcher<>'group_candidate' or public.has_organization_role(organization_id,array['owner','admin']::text[])
 or exists(select 1 from public.group_booking_participants participant join public.group_booking_events event on event.id=participant.event_id and event.organization_id=participant.organization_id
  where participant.id=notification_outbox.group_participant_id and participant.organization_id=notification_outbox.organization_id and event.performer_id=auth.uid()
   and public.has_organization_role(notification_outbox.organization_id,array['specialist']::text[])));

create function public.group_event_start_candidate(p_date date,p_time time,p_zone text)
returns timestamptz language plpgsql stable security definer set search_path='' as $$
begin
 if p_date is null or p_time is null or p_zone is null or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_zone) then return null;end if;
 return (p_date+p_time) at time zone p_zone;
end $$;

create function public.group_reminder_current_candidate(p_job public.notification_outbox)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.group_booking_participants participant
 join public.group_booking_events event on event.id=participant.event_id and event.organization_id=participant.organization_id
 join public.organizations organization on organization.id=event.organization_id and organization.status='active'
 join public.locations location on location.id=event.location_id and location.organization_id=event.organization_id and location.active
 join public.organization_memberships staff on staff.organization_id=event.organization_id and staff.user_id=event.performer_id and staff.active and staff.is_bookable
 join public.group_reminder_settings_candidate capability on capability.organization_id=event.organization_id and capability.enabled and capability.worker_ready and capability.protocol=1
 join public.organization_group_booking_settings group_setting on group_setting.organization_id=event.organization_id and group_setting.enabled
 join public.organization_notification_settings settings on settings.organization_id=event.organization_id and settings.enabled and settings.booking_reminder_enabled and settings.reminder_minutes_before between 15 and 10080
 join public.organization_notification_channels channel on channel.organization_id=event.organization_id and channel.audience='client' and channel.channel=p_job.channel and channel.enabled
 left join public.group_event_epochs_candidate event_epoch on event_epoch.event_id=event.id
 left join public.group_participant_epochs_candidate participant_epoch on participant_epoch.participant_id=participant.id
 where p_job.dispatcher='group_candidate' and p_job.kind='group_reminder' and p_job.booking_id is null and p_job.audience='client'
  and participant.id=p_job.group_participant_id and participant.organization_id=p_job.organization_id
  and event.performer_id=p_job.performer_id and participant.status='confirmed' and event.status in('published','closed')
  and public.group_event_start_candidate(event.event_date,event.start_time,location.timezone)>now()
  and regexp_replace(participant.client_phone,'[^0-9]','','g')=p_job.recipient_key
  and p_job.payload->>'event_revision'=coalesce(event_epoch.revision,0)::text
  and p_job.payload->>'participant_revision'=coalesce(participant_epoch.revision,0)::text
  and p_job.payload->>'timezone'=location.timezone
  and p_job.payload->>'schedule_fingerprint'=jsonb_build_array(event.event_date,event.start_time,event.duration_minutes,event.location_id,event.performer_id,
   extract(epoch from public.group_event_start_candidate(event.event_date,event.start_time,location.timezone)))::text
  and (p_job.payload->>'event_start_at')::timestamptz is not distinct from public.group_event_start_candidate(event.event_date,event.start_time,location.timezone)
  and exists(select 1 from public.notification_recipient_endpoints endpoint where endpoint.organization_id=p_job.organization_id
   and endpoint.audience='client' and endpoint.channel=p_job.channel and endpoint.subject_key=p_job.recipient_key
   and endpoint.active and endpoint.consent_at is not null and length(trim(endpoint.consent_source))>0)
  and (p_job.channel<>'telegram' or exists(select 1 from public.notification_v114_organization_cutovers cutover where cutover.organization_id=p_job.organization_id))
  and not exists(select 1 from public.notification_outbox other where other.dispatcher='group_candidate' and other.organization_id=p_job.organization_id
   and other.group_participant_id=p_job.group_participant_id and other.recipient_key=p_job.recipient_key and other.channel=p_job.channel
   and other.id is distinct from p_job.id and other.payload->>'schedule_fingerprint'=p_job.payload->>'schedule_fingerprint'
   and (other.status in('pending','sending','sent') or other.status='failed' and other.last_error_code like '%delivery_unknown%')))
$$;

create function public.group_reminder_payload_candidate(p_job public.notification_outbox)
returns jsonb language sql stable security definer set search_path='' as $$
 select p_job.payload||jsonb_build_object('booking_code',participant.booking_code,'client_name',participant.client_name,
  'booking_date',event.event_date,'booking_time',event.start_time,'service_name',event.title,'performer_name',profile.display_name)
 from public.group_booking_participants participant join public.group_booking_events event on event.id=participant.event_id and event.organization_id=participant.organization_id
 join public.performer_profiles profile on profile.id=event.performer_id
 where participant.id=p_job.group_participant_id and participant.organization_id=p_job.organization_id
$$;

create function public.protect_group_outbox_candidate()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_context text:=coalesce(current_setting('minuta.group_notification_context_candidate',true),'');v_service boolean:=coalesce(auth.role(),'')='service_role';
begin
 if tg_op='UPDATE' and old.dispatcher='group_candidate' then
  if (new.dispatcher,new.kind,new.group_participant_id,new.booking_id,new.organization_id,new.performer_id,new.audience,new.channel,new.recipient_key,new.event_key,new.payload)
   is distinct from (old.dispatcher,old.kind,old.group_participant_id,old.booking_id,old.organization_id,old.performer_id,old.audience,old.channel,old.recipient_key,old.event_key,old.payload) then
   raise exception using errcode='55000',message='group_notification_subject_immutable';end if;
 end if;
 if new.dispatcher<>'group_candidate' then return new;end if;
 if tg_op='INSERT' then
  if not v_service or (v_context<>'enqueue' and v_context not like 'fail:%') or new.status<>'pending'
   or not public.group_reminder_current_candidate(new) then raise exception using errcode='42501',message='group_notification_enqueue_denied';end if;
  return new;
 end if;
 -- Cancellation can only remove an unsent job. Existing scoped group writers
 -- may cancel their own event/participant; no new write grant is introduced.
 if old.status='pending' and new.status='cancelled' and new.attempts=old.attempts and new.lock_token is null and new.locked_at is null then return new;end if;
 if v_service and v_context='claim' and new.status in('sending','failed','cancelled') then
  if new.status<>'sending' or public.group_reminder_current_candidate(new) then return new;end if;
 end if;
 if v_service and v_context='ack:'||old.id::text||':'||old.lock_token::text and old.status='sending' and new.status='sent' and public.group_reminder_current_candidate(new) then return new;end if;
 if v_service and v_context='receipt:'||old.id::text and old.status='sent' and new.status='sent'
  and new.provider_message_id is not distinct from old.provider_message_id and new.sent_at is not distinct from old.sent_at then return new;end if;
 if v_service and v_context='fail:'||old.id::text||':'||old.lock_token::text and old.status='sending'
  and (new.status='failed' or new.status='pending' and public.group_reminder_current_candidate(new)) then return new;end if;
 if new.status='pending' and new.attempts=old.attempts and new.lock_token is null and new.locked_at is null and public.group_reminder_current_candidate(new) then
  if v_service and v_context='enqueue' and old.status='cancelled' and old.attempts=0 and old.sent_at is null then return new;end if;
  if v_context='retry:'||old.id::text and old.status='failed'
   and (public.has_organization_role(old.organization_id,array['owner','admin']::text[])
    or old.performer_id=auth.uid() and public.has_organization_role(old.organization_id,array['specialist']::text[])) then return new;end if;
 end if;
 raise exception using errcode='42501',message='group_notification_private_writer_required';
end $$;
create trigger group_outbox_subject_candidate before insert or update on public.notification_outbox for each row execute function public.protect_group_outbox_candidate();

create function public.track_group_reminder_epoch_candidate()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_changed boolean;
begin
 if tg_table_name='group_booking_events' then
  v_changed:=(old.location_id,old.performer_id,old.event_date,old.start_time,old.duration_minutes,old.status in('published','closed'))
   is distinct from (new.location_id,new.performer_id,new.event_date,new.start_time,new.duration_minutes,new.status in('published','closed'));
  if v_changed then
   insert into public.group_event_epochs_candidate(event_id,organization_id,revision) values(new.id,new.organization_id,1)
    on conflict(event_id) do update set revision=public.group_event_epochs_candidate.revision+1;
   update public.notification_outbox set status='cancelled',lock_token=null,locked_at=null,last_error_code='group_event_stale'
    where dispatcher='group_candidate' and organization_id=old.organization_id and status='pending'
    and group_participant_id in(select id from public.group_booking_participants where event_id=old.id and organization_id=old.organization_id);
  end if;
 else
  v_changed:=(old.event_id,old.status,regexp_replace(old.client_phone,'[^0-9]','','g')) is distinct from (new.event_id,new.status,regexp_replace(new.client_phone,'[^0-9]','','g'));
  if v_changed then
   insert into public.group_participant_epochs_candidate(participant_id,organization_id,revision) values(new.id,new.organization_id,1)
    on conflict(participant_id) do update set revision=public.group_participant_epochs_candidate.revision+1;
   update public.notification_outbox set status='cancelled',lock_token=null,locked_at=null,last_error_code='group_participant_stale'
    where dispatcher='group_candidate' and organization_id=old.organization_id and group_participant_id=old.id and status='pending';
  end if;
 end if;
 return new;
end $$;
create trigger group_event_reminder_epoch_candidate after update of location_id,performer_id,event_date,start_time,duration_minutes,status on public.group_booking_events
 for each row execute function public.track_group_reminder_epoch_candidate();
create trigger group_participant_reminder_epoch_candidate after update of event_id,status,client_phone on public.group_booking_participants
 for each row execute function public.track_group_reminder_epoch_candidate();

create function public.track_group_location_reminders_candidate()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (old.timezone,old.active) is distinct from (new.timezone,new.active) then
  insert into public.group_event_epochs_candidate(event_id,organization_id,revision)
   select id,organization_id,1 from public.group_booking_events where location_id=new.id and organization_id=new.organization_id
   on conflict(event_id) do update set revision=public.group_event_epochs_candidate.revision+1;
  update public.notification_outbox set status='cancelled',lock_token=null,locked_at=null,last_error_code='group_location_stale'
   where dispatcher='group_candidate' and organization_id=old.organization_id and status='pending'
    and group_participant_id in(select participant.id from public.group_booking_participants participant join public.group_booking_events event on event.id=participant.event_id and event.organization_id=participant.organization_id where event.location_id=old.id and event.organization_id=old.organization_id);
 end if;
 return new;
end $$;
create trigger group_location_reminder_epoch_candidate after update of timezone,active on public.locations for each row execute function public.track_group_location_reminders_candidate();

create function public.enqueue_group_reminder_candidate(p_participant uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare p public.group_booking_participants%rowtype;e public.group_booking_events%rowtype;j public.notification_outbox%rowtype;
 v_timezone text;v_minutes integer;v_start timestamptz;v_context text;v_row record;v_count integer:=0;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='service_role_required';end if;
 perform pg_advisory_xact_lock(hashtextextended('group-notification:'||p_participant::text,80));
 select * into p from public.group_booking_participants where id=p_participant;
 if not found then return 0;end if;
 select * into e from public.group_booking_events where id=p.event_id and organization_id=p.organization_id for share;
 select timezone into v_timezone from public.locations where id=e.location_id and organization_id=e.organization_id;
 if v_timezone is null then return 0;end if;
 v_start:=public.group_event_start_candidate(e.event_date,e.start_time,v_timezone);
 if v_start is null then return 0;end if;
 select reminder_minutes_before into v_minutes from public.organization_notification_settings where organization_id=e.organization_id;
 if v_minutes is null or v_minutes<15 or v_minutes>10080 then return 0;end if;
 j.performer_id:=e.performer_id;j.booking_id:=null;j.group_participant_id:=p.id;j.organization_id:=e.organization_id;
 j.kind:='group_reminder';j.audience:='client';j.dispatcher:='group_candidate';j.status:='pending';j.attempts:=0;
 j.recipient_key:=regexp_replace(p.client_phone,'[^0-9]','','g');
 j.payload:=jsonb_build_object('event_revision',coalesce((select revision from public.group_event_epochs_candidate where event_id=e.id),0),
  'participant_revision',coalesce((select revision from public.group_participant_epochs_candidate where participant_id=p.id),0),
  'timezone',v_timezone,'event_start_at',v_start,'group_event_id',e.id,'group_participant_id',p.id,
  'schedule_fingerprint',jsonb_build_array(e.event_date,e.start_time,e.duration_minutes,e.location_id,e.performer_id,extract(epoch from v_start))::text,
  'client_name',p.client_name,'service_name',e.title,'booking_date',e.event_date,'booking_time',e.start_time);
 j.next_attempt_at:=public.minuta_notification_next_allowed_at_v126(e.organization_id,greatest(now(),v_start-make_interval(mins=>v_minutes)));
 if j.next_attempt_at>=v_start then return 0;end if;
 v_context:=coalesce(current_setting('minuta.group_notification_context_candidate',true),'');
 perform set_config('minuta.group_notification_context_candidate','enqueue',true);
 for v_row in select channel from public.organization_notification_channels where organization_id=e.organization_id and audience='client' and enabled order by channel loop
  j.channel:=v_row.channel;
  if not public.group_reminder_current_candidate(j) then continue;end if;
  j.event_key:='group:'||p.id::text||':reminder:'||(j.payload->>'event_revision')||':'||(j.payload->>'participant_revision')||':'||j.channel;
  insert into public.notification_outbox as q(performer_id,booking_id,group_participant_id,organization_id,event_key,kind,channel,audience,recipient_key,payload,dispatcher,next_attempt_at)
   values(j.performer_id,null,j.group_participant_id,j.organization_id,j.event_key,j.kind,j.channel,j.audience,j.recipient_key,j.payload,j.dispatcher,j.next_attempt_at)
   on conflict(event_key) do update set status='pending',next_attempt_at=excluded.next_attempt_at,last_error=null,last_error_code=null
    where q.status='cancelled' and q.attempts=0 and q.sent_at is null;
  if found then v_count:=v_count+1;end if;
 end loop;
 perform set_config('minuta.group_notification_context_candidate',v_context,true);return v_count;
end $$;

create function public.enqueue_due_group_reminders_candidate(p_limit integer default 500)
returns integer language plpgsql security definer set search_path='' as $$
declare item record;v_count integer:=0;v_added integer;v_subjects integer:=0;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='service_role_required';end if;
 for item in with event_times as materialized(
  -- Timezone catalogue validation is per event, not per participant/prefix row.
  select event.*,settings.reminder_minutes_before,
   public.group_event_start_candidate(event.event_date,event.start_time,location.timezone) event_start
  from public.group_booking_events event
  join public.locations location on location.id=event.location_id and location.organization_id=event.organization_id
  join public.organization_notification_settings settings on settings.organization_id=event.organization_id and settings.enabled
  join public.group_reminder_settings_candidate ready on ready.organization_id=event.organization_id and ready.enabled and ready.worker_ready
  where event.status in('published','closed')
 ) select participant.id from event_times event
  join public.group_booking_participants participant on event.id=participant.event_id and event.organization_id=participant.organization_id
  where participant.status='confirmed' and event.event_start>now()
   and event.event_start-make_interval(mins=>event.reminder_minutes_before)<=now()+interval '5 minutes'
   -- Read-only prefilter: an already covered channel must not acquire and keep
   -- a participant lock while the scheduler searches beyond its prefix.
   and exists(select 1 from public.organization_notification_channels channel
    join public.notification_recipient_endpoints endpoint on endpoint.organization_id=channel.organization_id
     and endpoint.audience='client' and endpoint.channel=channel.channel
     and endpoint.subject_key=regexp_replace(participant.client_phone,'[^0-9]','','g')
     and endpoint.active and endpoint.consent_at is not null and length(trim(endpoint.consent_source))>0
    where channel.organization_id=event.organization_id and channel.audience='client' and channel.enabled
     and (channel.channel<>'telegram' or exists(select 1 from public.notification_v114_organization_cutovers c where c.organization_id=event.organization_id))
     and not exists(select 1 from public.notification_outbox other where other.dispatcher='group_candidate'
      and other.organization_id=event.organization_id and other.group_participant_id=participant.id
      and other.recipient_key=endpoint.subject_key and other.channel=channel.channel
      and other.payload->>'schedule_fingerprint'=jsonb_build_array(event.event_date,event.start_time,event.duration_minutes,event.location_id,event.performer_id,
       extract(epoch from event.event_start))::text
      and (other.status in('pending','sending','sent') or other.status='failed' and other.last_error_code like '%delivery_unknown%')))
  order by event.event_date,event.start_time,participant.id loop
  -- The budget counts eligible subjects, not an already-sent prefix. A full
  -- prefix must not starve later due participants on every scheduler pass.
  begin
   -- Busy subjects are retried on a later pass; no blocking on a busy prefix.
   if not pg_try_advisory_xact_lock(hashtextextended('group-notification:'||item.id::text,80)) then continue;end if;
   v_added:=public.enqueue_group_reminder_candidate(item.id);
   -- Release locks from skipped/ineligible subjects via subtransaction rollback.
   if v_added=0 then raise exception using errcode='PZ001',message='group_enqueue_noop';end if;
  exception when sqlstate 'PZ001' then continue;
  end;
  v_count:=v_count+v_added;
  if v_added>0 then v_subjects:=v_subjects+1;end if;
  exit when v_subjects>=greatest(1,least(coalesce(p_limit,500),2000));
 end loop;
 return v_count;
end $$;

create function public.retry_group_reminder_candidate(p_outbox uuid)
returns text language plpgsql security definer set search_path='' as $$
declare j public.notification_outbox%rowtype;v_context text;result text;
begin
 perform pg_advisory_xact_lock(hashtextextended('group-notification:'||(select group_participant_id::text from public.notification_outbox where id=p_outbox and dispatcher='group_candidate'),80));
 select * into j from public.notification_outbox where id=p_outbox and dispatcher='group_candidate' for update;
 if not found or not (public.has_organization_role(j.organization_id,array['owner','admin']::text[])
  or j.performer_id=auth.uid() and public.has_organization_role(j.organization_id,array['specialist']::text[])) then
  raise exception using errcode='42501',message='group_notification_retry_denied';end if;
 if j.last_error_code like '%delivery_unknown%' then raise exception 'notification_retry_blocked_ambiguous_delivery';end if;
 if not public.group_reminder_current_candidate(j) then raise exception 'group_notification_not_current';end if;
 v_context:=coalesce(current_setting('minuta.group_notification_context_candidate',true),'');
 perform set_config('minuta.group_notification_context_candidate','retry:'||j.id::text,true);
 result:=public.retry_notification_outbox(p_outbox);
 perform set_config('minuta.group_notification_context_candidate',v_context,true);return result;
end $$;

create function public.authorize_group_notification_candidate(p_outbox uuid,p_lock_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare j public.notification_outbox%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='service_role_required';end if;
 select * into j from public.notification_outbox where id=p_outbox and dispatcher='group_candidate' and status='sending' and lock_token=p_lock_token;
 return found and public.group_reminder_current_candidate(j) and exists(
  select 1 from public.group_notification_leases_candidate lease
  join public.notification_recipient_endpoints endpoint on endpoint.organization_id=j.organization_id
   and endpoint.audience=j.audience and endpoint.subject_key=j.recipient_key and endpoint.channel=j.channel
  where lease.outbox_id=j.id and lease.lock_token=j.lock_token
   and lease.endpoint_digest=encode(sha256(convert_to(to_jsonb(endpoint)::text,'UTF8')),'hex'));
end $$;

create function public.ack_group_notification_candidate(p_outbox uuid,p_lock_token uuid,p_provider_message_id text default null,p_delivery_state text default 'sent',p_delivered_at timestamptz default null,p_receipt_source text default null)
returns text language plpgsql security definer set search_path='' as $$
declare j public.notification_outbox%rowtype;v_context text;result text;v_args jsonb;v_saved public.group_notification_receipts_candidate%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='service_role_required';end if;
 if p_outbox is null or p_lock_token is null or p_delivery_state is null or p_delivery_state not in('sent','delivered') then raise exception 'invalid_delivery_state';end if;
 perform pg_advisory_xact_lock(hashtextextended('group-ack:'||p_outbox::text,80));
 v_args:=jsonb_build_array(nullif(left(trim(coalesce(p_provider_message_id,'')),240),''),p_delivery_state,
  case when p_delivery_state='delivered' then extract(epoch from p_delivered_at) else null end,
  case when p_delivery_state='delivered' then nullif(left(trim(coalesce(p_receipt_source,'')),120),'') else null end);
 select * into v_saved from public.group_notification_receipts_candidate where outbox_id=p_outbox and lock_token=p_lock_token;
 if found then
  if v_saved.arguments<>v_args then raise exception 'group_ack_request_conflict';end if;
  return v_saved.result;
 end if;
 select * into j from public.notification_outbox where id=p_outbox and dispatcher='group_candidate' and status='sending' and lock_token=p_lock_token for update;
 if not found then raise exception 'notification_lease_lost';end if;
 if not public.group_reminder_current_candidate(j) then raise exception 'group_notification_not_current';end if;
 v_context:=coalesce(current_setting('minuta.group_notification_context_candidate',true),'');
 perform set_config('minuta.group_notification_context_candidate','ack:'||p_outbox::text||':'||p_lock_token::text,true);
 result:=public.ack_minuta_notification_outbox_v114(p_outbox,p_lock_token,p_provider_message_id,p_delivery_state,p_delivered_at,p_receipt_source);
 insert into public.group_notification_receipts_candidate(outbox_id,lock_token,arguments,result) values(p_outbox,p_lock_token,v_args,result);
 perform set_config('minuta.group_notification_context_candidate',v_context,true);return result;
end $$;

create function public.confirm_group_notification_delivery_candidate(p_outbox uuid,p_channel text,p_provider_message_id text,p_delivered_at timestamptz,p_receipt_source text)
returns text language plpgsql security definer set search_path='' as $$
declare j public.notification_outbox%rowtype;v_context text;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='service_role_required';end if;
 if p_delivered_at is null or nullif(trim(p_receipt_source),'') is null or nullif(trim(p_provider_message_id),'') is null then raise exception 'delivery_receipt_required';end if;
 select * into j from public.notification_outbox where id=p_outbox and dispatcher='group_candidate' and status='sent'
  and channel=p_channel and provider_message_id=left(trim(p_provider_message_id),240) for update;
 if not found then return 'not_found';end if;
 if j.delivered_at is not null then
  if j.delivered_at<>p_delivered_at or j.delivery_receipt_source is distinct from left(trim(p_receipt_source),120) then
   raise exception using errcode='23505',message='group_delivery_receipt_conflict';end if;
  return 'delivered';
 end if;
 -- This records a receipt of an already-sent job, never starts/retries delivery.
 v_context:=coalesce(current_setting('minuta.group_notification_context_candidate',true),'');
 perform set_config('minuta.group_notification_context_candidate','receipt:'||p_outbox::text,true);
 update public.notification_outbox set delivered_at=coalesce(delivered_at,p_delivered_at),delivery_receipt_at=now(),delivery_receipt_source=left(trim(p_receipt_source),120) where id=j.id;
 update public.notification_delivery_attempts set delivered_at=coalesce(delivered_at,p_delivered_at),delivery_receipt_source=left(trim(p_receipt_source),120) where outbox_id=j.id and outcome='sent';
 perform set_config('minuta.group_notification_context_candidate',v_context,true);return 'delivered';
end $$;
