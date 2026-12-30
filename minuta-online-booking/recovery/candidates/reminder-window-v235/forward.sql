\set ON_ERROR_STOP on
-- Unnumbered. Use LF source, v235 + booking_client_timezone only. No dispatcher or Telegram ACL changes.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
set local search_path=pg_catalog;
lock table public.bookings in access exclusive mode;
alter table public.bookings add column notification_schedule_revision bigint not null default 0;
create function public.touch_minuta_notification_schedule_revision() returns trigger language plpgsql set search_path='' as $body$
begin
  if tg_op='INSERT' then
    new.notification_schedule_revision:=0;
  elsif (old.booking_date,old.booking_time,old.location_id) is distinct from
        (new.booking_date,new.booking_time,new.location_id) then
    new.notification_schedule_revision:=old.notification_schedule_revision+1;
  else
    new.notification_schedule_revision:=old.notification_schedule_revision;
  end if;
  return new;
end
$body$;
revoke all on function public.touch_minuta_notification_schedule_revision() from public,anon,authenticated,service_role;
create trigger zzz_bookings_notification_schedule_revision before insert or update on public.bookings
for each row execute function public.touch_minuta_notification_schedule_revision();
do $patch$
declare fn regprocedure; original text; src text; ddl text;
begin
  if not exists(select from pg_proc where oid='public.minuta_allow_catchup_reminder_claim(uuid,uuid[],jsonb)'::regprocedure
      and prosecdef and md5(prosrc)='76fb9f5d6b096ce538b99653256ee722') then
    raise exception 'expected v235 claim';
  end if;
  fn:='public.enqueue_due_minuta_booking_reminders(integer)'::regprocedure;
  select prosrc,pg_get_functiondef(oid) into strict original,ddl from pg_proc where oid=fn and prosecdef;
  if md5(original)<>'ef39413da3dd8e2094a3b3adeefc143b' or position(original in ddl)=0 then raise exception 'unexpected source %',fn; end if;
  src:=original;
  src:=replace(src,$before$    select booking.id, pref.minutes choice, settings.reminder_minutes_before standard, ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara')) visit_at
    from public.bookings booking
    join public.organization_notification_settings settings
      on settings.organization_id=booking.organization_id
     and settings.enabled and settings.booking_reminder_enabled
    left join public.client_reminder_choices_v235 pref
      on pref.organization_id=booking.organization_id and pref.client_account_id=booking.client_account_id
    where booking.status='confirmed'
      and (((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))
        between now()
            + make_interval(mins=>settings.reminder_minutes_before-30)
        and now()
            + make_interval(mins=>settings.reminder_minutes_before+30)
        or (pref.minutes>settings.reminder_minutes_before and ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara')) between
          now()+make_interval(mins=>pref.minutes-30) and now()+make_interval(mins=>pref.minutes+30)))
    order by booking.booking_date,booking.booking_time,booking.id
$before$,$after$    select booking.id, pref.minutes choice, settings.reminder_minutes_before standard,
      slot.visit_at, slot.prefix, slot.suffix
    from public.bookings booking
    join public.organization_notification_settings settings
      on settings.organization_id=booking.organization_id
     and settings.enabled and settings.booking_reminder_enabled
    left join public.client_reminder_choices_v235 pref
      on pref.organization_id=booking.organization_id and pref.client_account_id=booking.client_account_id
    cross join lateral (select
      ((booking.booking_date+booking.booking_time) at time zone coalesce(
        (select z.timezone from public.locations z where z.id=booking.location_id
          and z.organization_id=booking.organization_id),'Europe/Samara')) visit_at,
      'booking:'||booking.id::text||':booking_reminder:'||
        booking.booking_date::text||':'||booking.booking_time::text||':' as prefix,
      case when booking.notification_schedule_revision>0
        then ':revision:'||booking.notification_schedule_revision::text else '' end as suffix
    ) slot
    where booking.status='confirmed'
      and regexp_replace(coalesce(booking.client_phone,''),'[^0-9]','','g')<>'0000000000'
      and slot.visit_at>statement_timestamp()
      and slot.visit_at<=now()+make_interval(mins=>greatest(settings.reminder_minutes_before,pref.minutes)+30)
      and exists(
        select 1 from public.organization_notification_channels ch
        where ch.organization_id=booking.organization_id and ch.enabled
          and ((ch.audience='provider' and booking.performer_id is not null)
            or (ch.audience='client' and pref.minutes is distinct from 0
              and regexp_replace(coalesce(booking.client_phone,''),'[^0-9]','','g')<>''))
          and not exists(select 1 from public.notification_outbox q
            where q.event_key=slot.prefix||ch.audience||':'||ch.channel||slot.suffix)
      )
    order by slot.visit_at,booking.id
    for update of booking skip locked
$after$);
  src:=replace(src,$before$    v_count := v_count +$before$,$after$    if v_booking.visit_at<=clock_timestamp() then continue; end if;
    v_count := v_count +$after$);
  src:=replace(src,$before$and q.fallback_of is null and q.attempts=0;$before$,$after$and q.fallback_of is null and q.attempts=0
        and q.event_key=v_booking.prefix||q.audience||':'||q.channel||v_booking.suffix;$after$);
  if md5(src)<>'93e7787c4dae84a4b70e849554b5b30d' then raise exception 'patch mismatch %',fn; end if;
  execute replace(ddl,original,src);
  fn:='public.enqueue_minuta_booking_notification(uuid,text)'::regprocedure;
  select prosrc,pg_get_functiondef(oid) into strict original,ddl from pg_proc where oid=fn and prosecdef;
  if md5(original)<>'40d038bebc796e8fb8e6e2cfe58ac906' or position(original in ddl)=0 then raise exception 'unexpected source %',fn; end if;
  src:=original;
  src:=replace(src,$before$    insert into public.notification_outbox($before$,$after$    if p_kind='booking_reminder' and v_booking.notification_schedule_revision>0 then
      v_event_key:=v_event_key||':revision:'||v_booking.notification_schedule_revision::text;
    end if;
    insert into public.notification_outbox($after$);
  if md5(src)<>'259fd9709703b7e607ddf73f140aba57' then raise exception 'patch mismatch %',fn; end if;
  execute replace(ddl,original,src);
end $patch$;
commit;
