-- Disposable test database only. Pinned pre-change routine bodies, synthetic rows,
-- stubbed queue, no endpoint secrets, provider connections or real recipients.
\set ON_ERROR_STOP on
do $$begin if current_database()<>'visit_clock_synthetic' then raise exception 'fixture database required';end if;end$$;
create schema auth;
create function auth.role() returns text language sql as $$select 'service_role'::text$$;
create table public.locations(id uuid primary key,organization_id uuid,timezone text);
create table public.bookings(id uuid primary key,organization_id uuid,location_id uuid,booking_date date,booking_time time,status text);
create table public.organization_notification_settings(organization_id uuid,enabled boolean,booking_reminder_enabled boolean,booking_confirmation_request_enabled boolean,quiet_hours_timezone text,reminder_minutes_before int,confirmation_request_minutes_before int);
create table public.events(id uuid,kind text,primary key(id,kind));
create function public.enqueue_minuta_booking_notification(uuid,text) returns integer language plpgsql as $$
begin insert into public.events values($1,$2) on conflict do nothing;return found::integer; end$$;
create function public.claim_minuta_notification_outbox_before_catchup_once(p_channels text[], p_limit integer) returns TABLE(outbox_id uuid, lock_token uuid, event_key text, organization_id uuid, performer_id uuid, booking_id uuid, kind text, channel text, audience text, attempt_no integer, destination jsonb, message_payload jsonb) language plpgsql security definer set search_path='' as $routine$
begin
  update public.notification_delivery_attempts attempt
  set outcome='failed',error_code='telegram_delivery_unknown',
    error_message='Результат отправки Telegram неизвестен; автоматический повтор заблокирован',finished_at=now()
  from public.notification_outbox queue
  where attempt.outbox_id=queue.id and attempt.performer_id=queue.performer_id
    and attempt.attempt_no=queue.attempts and queue.dispatcher='unified'
    and queue.channel='telegram' and queue.status='sending'
    and queue.locked_at<now()-interval '15 minutes';
  update public.notification_outbox queue
  set status='failed',locked_at=null,lock_token=null,last_error_code='telegram_delivery_unknown',
    last_error='Результат отправки Telegram неизвестен; автоматический повтор заблокирован',updated_at=now()
  where queue.dispatcher='unified' and queue.channel='telegram'
    and queue.status='sending' and queue.locked_at<now()-interval '15 minutes';
  update public.notification_outbox queue
  set status='cancelled',locked_at=null,lock_token=null,last_error_code='notification_event_stale',
    last_error='Событие больше не соответствует текущей записи',updated_at=now()
  from public.bookings booking
  where queue.booking_id=booking.id and queue.dispatcher='unified' and queue.status='pending' and(
    (booking.status='cancelled' and queue.kind<>'booking_cancelled')
    or(queue.audience='client' and queue.kind in('booking_created','booking_confirmed','booking_confirmation_request','booking_rescheduled','booking_reminder')
      and booking.booking_date+booking.booking_time<=now() at time zone 'Europe/Samara')
    or(queue.kind='booking_confirmed' and booking.status<>'confirmed')
    or(queue.kind='booking_confirmation_request' and(
      booking.status<>'new'
      or coalesce(queue.payload->>'booking_date','')<>booking.booking_date::text
      or left(coalesce(queue.payload->>'booking_time',''),8)<>left(booking.booking_time::text,8)))
    or(queue.kind='booking_reminder' and(
      booking.status<>'confirmed'
      or coalesce(queue.payload->>'booking_date','')<>booking.booking_date::text
      or left(coalesce(queue.payload->>'booking_time',''),8)<>left(booking.booking_time::text,8)
      or booking.booking_date+booking.booking_time<=now() at time zone 'Europe/Samara'))
    or(queue.kind='booking_rescheduled' and(
      coalesce(queue.payload->>'booking_date','')<>booking.booking_date::text
      or left(coalesce(queue.payload->>'booking_time',''),8)<>left(booking.booking_time::text,8)))
  );
  return query
  with picked as(
    select queue.id
    from public.notification_outbox queue
    join public.organization_notification_settings settings
      on settings.organization_id=queue.organization_id and settings.enabled
    join public.organization_notification_channels channel_setting
      on channel_setting.organization_id=queue.organization_id
      and channel_setting.audience=queue.audience
      and channel_setting.channel=queue.channel and channel_setting.enabled
    left join lateral(
      select recipient.destination from public.notification_recipient_endpoints recipient
      where recipient.organization_id=queue.organization_id and recipient.audience=queue.audience
        and recipient.subject_key=queue.recipient_key and recipient.channel=queue.channel and recipient.active
      order by recipient.updated_at desc limit 1
    ) endpoint on true
    where queue.dispatcher='unified'
      and queue.channel=any(coalesce(p_channels,array[]::text[]))
      and(queue.audience<>'client' or queue.channel<>'telegram' or exists(
        select 1 from public.notification_v114_organization_cutovers cutover
        where cutover.organization_id=queue.organization_id))
      and(queue.audience='provider' or endpoint.destination is not null)
      and public.minuta_notification_next_allowed_at_v126(
        queue.organization_id,greatest(queue.next_attempt_at,now()))<=now()
      and((queue.status='pending' and queue.next_attempt_at<=now())
        or(queue.status='sending' and queue.channel<>'telegram'
          and queue.locked_at<now()-interval '15 minutes'))
    order by queue.next_attempt_at,queue.created_at
    for update of queue skip locked
    limit greatest(1,least(coalesce(p_limit,20),100))
  ),claimed as(
    update public.notification_outbox queue set status='sending',attempts=queue.attempts+1,
      locked_at=now(),lock_token=gen_random_uuid(),last_error_code=null,last_error=null
    from picked where queue.id=picked.id returning queue.*
  ),logged as(
    insert into public.notification_delivery_attempts as attempt(outbox_id,performer_id,attempt_no,outcome)
    select claimed.id,claimed.performer_id,claimed.attempts,'sending' from claimed
    on conflict on constraint notification_delivery_attempts_outbox_id_attempt_no_key do nothing
    returning attempt.outbox_id,attempt.attempt_no
  )
  select claimed.id,claimed.lock_token,claimed.event_key,claimed.organization_id,
    claimed.performer_id,claimed.booking_id,claimed.kind,claimed.channel,claimed.audience,
    claimed.attempts,endpoint.destination,claimed.payload
  from claimed
  join logged on logged.outbox_id=claimed.id and logged.attempt_no=claimed.attempts
  left join lateral(
    select recipient.destination from public.notification_recipient_endpoints recipient
    where recipient.organization_id=claimed.organization_id and recipient.audience=claimed.audience
      and recipient.subject_key=claimed.recipient_key and recipient.channel=claimed.channel and recipient.active
    order by recipient.updated_at desc limit 1
  ) endpoint on true
  order by claimed.created_at;
end
$routine$;
create function public.enqueue_due_minuta_booking_reminders(p_limit integer) returns integer language plpgsql security definer set search_path='' as $routine$
declare v_count integer := 0; v_booking record;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception using errcode='42501', message='service_role_required';
  end if;
  for v_booking in
    select booking.id
    from public.bookings booking
    join public.organization_notification_settings settings
      on settings.organization_id=booking.organization_id
     and settings.enabled and settings.booking_reminder_enabled
    where booking.status='confirmed'
      and booking.booking_date + booking.booking_time
        between (now() at time zone 'Europe/Samara')
            + make_interval(mins=>settings.reminder_minutes_before-30)
        and (now() at time zone 'Europe/Samara')
            + make_interval(mins=>settings.reminder_minutes_before+30)
    order by booking.booking_date,booking.booking_time,booking.id
    limit greatest(1,least(coalesce(p_limit,500),2000))
  loop
    v_count := v_count + public.enqueue_minuta_booking_notification(v_booking.id,'booking_reminder');
  end loop;
  return v_count;
end;
$routine$;
create function public.enqueue_due_minuta_booking_confirmation_requests_v126(p_limit integer) returns integer language plpgsql security definer set search_path='' as $routine$
declare v_count integer:=0; v_booking record;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception using errcode='42501',message='service_role_required';
  end if;
  for v_booking in
    select booking.id
    from public.bookings booking
    join public.organization_notification_settings settings
      on settings.organization_id=booking.organization_id
      and settings.enabled and settings.booking_confirmation_request_enabled
    where booking.status='new'
      and booking.booking_date+booking.booking_time
        between (now() at time zone settings.quiet_hours_timezone)
          +make_interval(mins=>settings.confirmation_request_minutes_before-30)
        and (now() at time zone settings.quiet_hours_timezone)
          +make_interval(mins=>settings.confirmation_request_minutes_before+30)
    order by booking.booking_date,booking.booking_time,booking.id
    limit greatest(1,least(coalesce(p_limit,500),2000))
  loop
    v_count:=v_count+public.enqueue_minuta_booking_notification(v_booking.id,'booking_confirmation_request');
  end loop;
  return v_count;
end
$routine$;
create function public.claim_minuta_notification_test_outbox_v128_before_catchup_once(p_organization uuid, p_event_key text, p_channel text) returns TABLE(outbox_id uuid, lock_token uuid, event_key text, organization_id uuid, performer_id uuid, booking_id uuid, kind text, channel text, audience text, attempt_no integer, destination jsonb, message_payload jsonb) language plpgsql security definer set search_path='' as $routine$
declare
  v_rows integer:=0;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception using errcode='42501',message='notification_test_service_role_required';
  end if;
  if p_organization is null
     or p_event_key is null or p_event_key<>trim(p_event_key)
     or char_length(p_event_key) not between 1 and 240
     or p_channel is null or p_channel<>lower(trim(p_channel))
     or p_channel not in('telegram','email','sms','max','push') then
    raise exception using errcode='22023',message='invalid_notification_test_scope';
  end if;

  return query
  with picked as(
    select queue.id
    from public.notification_outbox queue
    join public.bookings booking on booking.id=queue.booking_id
    join public.organization_notification_settings settings
      on settings.organization_id=queue.organization_id and settings.enabled
    join public.organization_notification_channels channel_setting
      on channel_setting.organization_id=queue.organization_id
      and channel_setting.audience=queue.audience
      and channel_setting.channel=queue.channel and channel_setting.enabled
    left join lateral(
      select recipient.destination
      from public.notification_recipient_endpoints recipient
      where recipient.organization_id=queue.organization_id
        and recipient.audience=queue.audience
        and recipient.subject_key=queue.recipient_key
        and recipient.channel=queue.channel and recipient.active
      order by recipient.updated_at desc limit 1
    ) endpoint on true
    where queue.organization_id=p_organization and queue.event_key=p_event_key
      and queue.channel=p_channel and queue.dispatcher='unified'
      and queue.status='pending' and queue.next_attempt_at<=now()
      and(queue.audience<>'client' or queue.channel<>'telegram' or exists(
        select 1 from public.notification_v114_organization_cutovers cutover
        where cutover.organization_id=queue.organization_id))
      and(queue.audience='provider' or endpoint.destination is not null)
      and public.minuta_notification_next_allowed_at_v126(
        queue.organization_id,greatest(queue.next_attempt_at,now()))<=now()
      and not(
        (booking.status='cancelled' and queue.kind<>'booking_cancelled')
        or(queue.audience='client'
          and queue.kind in('booking_created','booking_confirmed','booking_confirmation_request','booking_rescheduled','booking_reminder')
          and booking.booking_date+booking.booking_time<=now() at time zone 'Europe/Samara')
        or(queue.kind='booking_confirmed' and booking.status<>'confirmed')
        or(queue.kind='booking_confirmation_request' and(
          booking.status<>'new'
          or coalesce(queue.payload->>'booking_date','')<>booking.booking_date::text
          or left(coalesce(queue.payload->>'booking_time',''),8)<>left(booking.booking_time::text,8)))
        or(queue.kind='booking_reminder' and(
          booking.status<>'confirmed'
          or coalesce(queue.payload->>'booking_date','')<>booking.booking_date::text
          or left(coalesce(queue.payload->>'booking_time',''),8)<>left(booking.booking_time::text,8)
          or booking.booking_date+booking.booking_time<=now() at time zone 'Europe/Samara'))
        or(queue.kind='booking_rescheduled' and(
          coalesce(queue.payload->>'booking_date','')<>booking.booking_date::text
          or left(coalesce(queue.payload->>'booking_time',''),8)<>left(booking.booking_time::text,8)))
      )
    for update of queue skip locked
  ),claimed as(
    update public.notification_outbox queue
    set status='sending',attempts=queue.attempts+1,locked_at=now(),
      lock_token=gen_random_uuid(),last_error_code=null,last_error=null
    from picked where queue.id=picked.id returning queue.*
  ),logged as(
    insert into public.notification_delivery_attempts as attempt(
      outbox_id,performer_id,attempt_no,outcome
    )
    select claimed.id,claimed.performer_id,claimed.attempts,'sending' from claimed
    on conflict on constraint notification_delivery_attempts_outbox_id_attempt_no_key do nothing
    returning attempt.outbox_id,attempt.attempt_no
  )
  select claimed.id,claimed.lock_token,claimed.event_key,claimed.organization_id,
    claimed.performer_id,claimed.booking_id,claimed.kind,claimed.channel,claimed.audience,
    claimed.attempts,endpoint.destination,claimed.payload
  from claimed
  join logged on logged.outbox_id=claimed.id and logged.attempt_no=claimed.attempts
  left join lateral(
    select recipient.destination
    from public.notification_recipient_endpoints recipient
    where recipient.organization_id=claimed.organization_id
      and recipient.audience=claimed.audience
      and recipient.subject_key=claimed.recipient_key
      and recipient.channel=claimed.channel and recipient.active
    order by recipient.updated_at desc limit 1
  ) endpoint on true;

  get diagnostics v_rows=row_count;
  if v_rows<>1 then
    raise exception using errcode='P0001',message='notification_test_target_not_claimable';
  end if;
end
$routine$;
create function public.minuta_allow_catchup_reminder_claim(p_outbox uuid, p_batch uuid[], p_destination jsonb) returns boolean language plpgsql security definer set search_path='' as $routine$
declare v_job record; v_now timestamp;
begin
  select queue.*,booking.status booking_status,booking.booking_date current_date,
    booking.booking_time current_time,booking.client_phone current_phone,
    booking.performer_id current_performer,settings.reminder_minutes_before,
    coalesce((to_jsonb(booking)->>'notification_schedule_revision')::bigint,0) current_revision
  into v_job from public.notification_outbox queue
  join public.bookings booking on booking.id=queue.booking_id and booking.organization_id=queue.organization_id
  join public.organization_notification_settings settings on settings.organization_id=queue.organization_id
  where queue.id=p_outbox;
  if not found then return false; end if;
  if v_job.kind<>'booking_reminder' then return true; end if;
  v_now:=clock_timestamp() at time zone 'Europe/Samara';
  if v_job.booking_status<>'confirmed' or v_job.current_date+v_job.current_time<=v_now
    or coalesce(v_job.payload->>'booking_date','')<>v_job.current_date::text
    or left(coalesce(v_job.payload->>'booking_time',''),8)<>left(v_job.current_time::text,8)
    or (v_job.audience='client' and v_job.recipient_key<>
      regexp_replace(coalesce(v_job.current_phone,''),'[^0-9]','','g'))
    or (v_job.audience='provider' and v_job.performer_id<>v_job.current_performer)
    or coalesce(substring(v_job.event_key from ':revision:([0-9]+)'),'0')::bigint<>v_job.current_revision
  then return false; end if;
  -- Preserve ordinary early reminders. The shared limit begins at the configured due time.
  if v_job.current_date+v_job.current_time>v_now+make_interval(mins=>v_job.reminder_minutes_before)
  then return true; end if;
  -- A timed-out or retryable send may already have reached its recipient.
  -- Catch-up never retries a claimed event or switches to a second channel.
  if v_job.attempts>1 then return false; end if;
  -- Serialize separate dispatcher transactions without taking booking row locks
  -- after the original claim's outbox locks. Only the returned winner can be sent.
  perform pg_advisory_xact_lock(hashtextextended(
    v_job.booking_id::text||':'||v_job.audience||':'||v_job.current_date::text||':'||v_job.current_time::text||':'||v_job.current_revision::text,0));
  if not exists(select 1 from public.bookings booking
    where booking.id=v_job.booking_id and booking.status='confirmed'
      and booking.booking_date+booking.booking_time>(clock_timestamp() at time zone 'Europe/Samara')
      and booking.booking_date=v_job.current_date and booking.booking_time=v_job.current_time
      and booking.organization_id=v_job.organization_id
      and (v_job.audience<>'client' or v_job.recipient_key=
        regexp_replace(coalesce(booking.client_phone,''),'[^0-9]','','g'))
      and (v_job.audience<>'provider' or booking.performer_id=v_job.performer_id)
      and coalesce((to_jsonb(booking)->>'notification_schedule_revision')::bigint,0)=v_job.current_revision)
  then return false; end if;
  if not exists(select 1 from public.organization_notification_settings settings
    join public.organization_notification_channels channel_setting
      on channel_setting.organization_id=settings.organization_id
      and channel_setting.audience=v_job.audience and channel_setting.channel=v_job.channel
      and channel_setting.enabled
    where settings.organization_id=v_job.organization_id and settings.enabled
      and settings.booking_reminder_enabled
      and public.minuta_notification_next_allowed_at_v126(v_job.organization_id,
        greatest(v_job.next_attempt_at,clock_timestamp()))<=clock_timestamp())
    or (v_job.audience='client' and v_job.channel='telegram' and not exists(
      select 1 from public.notification_v114_organization_cutovers cutover
      where cutover.organization_id=v_job.organization_id))
    or (select recipient.destination from public.notification_recipient_endpoints recipient
      where recipient.organization_id=v_job.organization_id and recipient.audience=v_job.audience
        and recipient.subject_key=v_job.recipient_key and recipient.channel=v_job.channel and recipient.active
      order by recipient.updated_at desc limit 1) is distinct from p_destination
    or (v_job.audience='client' and p_destination is null)
  then return false; end if;
  return not exists(
    select 1 from public.notification_outbox peer
    where peer.booking_id=v_job.booking_id and peer.audience=v_job.audience and peer.id<>v_job.id
      and peer.kind='booking_reminder'
      and peer.payload->>'booking_date'=v_job.current_date::text
      and left(peer.payload->>'booking_time',8)=left(v_job.current_time::text,8)
      and coalesce(substring(peer.event_key from ':revision:([0-9]+)'),'0')::bigint=v_job.current_revision
      and (peer.status in('sent','delivered')
        or (peer.attempts>0 and peer.status<>'sending'
          and (peer.attempts>1 or coalesce(peer.last_error_code,'')<>'reminder_catchup_suppressed'))
        or (peer.status='sending' and (peer.attempts>1
          or not(peer.id=any(coalesce(p_batch,array[]::uuid[]))))))
  );
end
$routine$;
create temp table baseline as select oid,prosrc,proacl from pg_proc where pronamespace='public'::regnamespace;
\ir ../recovery/visit-timezone-candidate.sql
do $test$
declare org uuid:=gen_random_uuid(); east uuid:=gen_random_uuid(); west uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid();
  local_day timestamp; branch uuid;
begin
 insert into public.locations values(east,org,'Asia/Yekaterinburg'),(west,org,'Europe/Moscow');
 insert into public.organization_notification_settings values(org,true,true,true,'Asia/Tokyo',60,60);
 foreach branch in array array[east,west,legacy] loop
   local_day:=(now() at time zone case branch when east then 'Asia/Yekaterinburg' when west then 'Europe/Moscow' else 'Europe/Samara' end)+interval '60 min';
   insert into public.bookings values(gen_random_uuid(),org,branch,local_day::date,local_day::time,'confirmed'),
      (gen_random_uuid(),org,branch,local_day::date,local_day::time,'new');
 end loop;
 local_day:=(now() at time zone 'Europe/Samara')+interval '60 min';
 insert into public.bookings values(gen_random_uuid(),org,east,local_day::date,local_day::time,'confirmed');
 assert public.enqueue_due_minuta_booking_reminders(500)=3;
 assert public.enqueue_due_minuta_booking_confirmation_requests_v126(500)=3;
 assert public.enqueue_due_minuta_booking_reminders(500)=0;
 assert (select count(*)=6 from public.events);
end $test$;
\ir ../recovery/visit-timezone-rollback.sql
do $$begin
 assert not exists(select 1 from baseline b left join pg_proc p on p.oid=b.oid where (b.prosrc,b.proacl) is distinct from (p.prosrc,p.proacl));
 assert (select count(*)=6 from public.events);
end$$;
\ir ../recovery/visit-timezone-candidate.sql
