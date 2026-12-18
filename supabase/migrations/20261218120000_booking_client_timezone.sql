\set ON_ERROR_STOP on
begin;
set local lock_timeout='5s';
set local statement_timeout='2min';

-- Client time zone captured from the browser for reminders. Kept out of public.bookings
-- so saving it never fires booking triggers (integration webhook, revision, referral).
do $guard$
begin
  if to_regclass('public.bookings') is null
    or to_regprocedure('public.enqueue_minuta_booking_notification(uuid,text)') is null then
    raise exception 'booking_client_timezone_requires_booking_schema';
  end if;
  if to_regclass('public.booking_client_timezones') is not null
    or to_regprocedure('public.set_minuta_booking_client_timezone(uuid,text)') is not null then
    raise exception 'booking_client_timezone_already_installed';
  end if;
  if position('client_timezone' in pg_get_functiondef('public.enqueue_minuta_booking_notification(uuid,text)'::regprocedure)) > 0 then
    raise exception 'booking_client_timezone_unexpected_enqueue';
  end if;
end
$guard$;

create table public.booking_client_timezones(
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  timezone text not null,
  updated_at timestamptz not null default now(),
  constraint booking_client_timezones_timezone_check
    check (char_length(timezone) between 1 and 64
      and timezone ~ '^[A-Za-z][A-Za-z0-9_+.-]*(/[A-Za-z0-9_+.-]+)*$')
);
alter table public.booking_client_timezones enable row level security;
revoke all on table public.booking_client_timezones from public,anon,authenticated,service_role;

create or replace function public.set_minuta_booking_client_timezone(p_token uuid,p_timezone text)
returns boolean language plpgsql security definer set search_path to '' as $$
declare v_id uuid; v_zone text:=btrim(coalesce(p_timezone,''));
begin
  if p_token is null or v_zone='' or char_length(v_zone)>64
    or v_zone !~ '^[A-Za-z][A-Za-z0-9_+.-]*(/[A-Za-z0-9_+.-]+)*$'
    or not exists(select 1 from pg_catalog.pg_timezone_names zone where zone.name=v_zone) then
    return false;
  end if;
  select booking.id into v_id from public.bookings booking where booking.manage_token=p_token;
  if v_id is null then return false; end if;
  insert into public.booking_client_timezones as stored(booking_id,timezone)
  values(v_id,v_zone)
  on conflict(booking_id) do update set timezone=excluded.timezone,updated_at=now()
    where stored.timezone is distinct from excluded.timezone;
  return true;
end
$$;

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

revoke all on function public.set_minuta_booking_client_timezone(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.set_minuta_booking_client_timezone(uuid,text) to anon,authenticated;
revoke all on function public.enqueue_minuta_booking_notification(uuid,text) from public,anon,authenticated,service_role;
commit;
