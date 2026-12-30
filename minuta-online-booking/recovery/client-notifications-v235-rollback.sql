begin;
set local lock_timeout='3s';
do $guard$ declare fn regprocedure:='public.enqueue_due_minuta_booking_reminders(integer)'::regprocedure; original text; src text; ddl text;
begin
 select prosrc,pg_get_functiondef(oid) into strict original,ddl from pg_proc where oid=fn and prosecdef;
 if md5(original)<>'ef39413da3dd8e2094a3b3adeefc143b' then raise exception 'unexpected source %',fn; end if;
 src:=original;
 src:=replace(src,$a$v_count := v_count + public.enqueue_minuta_booking_notification(v_booking.id,'booking_reminder');
    if v_booking.choice is not null then
      -- Existing dispatcher still applies quiet hours and the channel settings.
      update public.notification_outbox q set
        next_attempt_at=greatest(q.next_attempt_at,v_booking.visit_at-make_interval(mins=>
          case when q.audience='client' then v_booking.choice else v_booking.standard end)),
        status=case when q.audience='client' and v_booking.choice=0 then 'cancelled' else q.status end
      where q.booking_id=v_booking.id and q.kind='booking_reminder' and q.status='pending'
        and q.audience in ('provider','client') and q.group_participant_id is null
        and q.fallback_of is null and q.attempts=0;
    end if;$a$,$b$v_count := v_count + public.enqueue_minuta_booking_notification(v_booking.id,'booking_reminder');$b$);
 src:=replace(src,$a$settings.reminder_minutes_before+30)
        or (pref.minutes>settings.reminder_minutes_before and ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara')) between
          now()+make_interval(mins=>pref.minutes-30) and now()+make_interval(mins=>pref.minutes+30)))$a$,$b$settings.reminder_minutes_before+30)$b$);
 src:=replace(src,$a$and (((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))
        between now()$a$,$b$and ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))
        between now()$b$);
 src:=replace(src,$a$left join public.client_reminder_choices_v235 pref
      on pref.organization_id=booking.organization_id and pref.client_account_id=booking.client_account_id
    where booking.status='confirmed'$a$,$b$where booking.status='confirmed'$b$);
 src:=replace(src,$a$select booking.id, pref.minutes choice, settings.reminder_minutes_before standard, ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara')) visit_at
$a$,$b$select booking.id
$b$);
 if md5(src)<>'22c23b95d92d32e55c0785d49ab0273e' or position(original in ddl)=0 then raise exception 'patch mismatch %',fn; end if;
 execute replace(ddl,original,src);
end $guard$;
do $guard$ declare fn regprocedure:='public.minuta_allow_catchup_reminder_claim(uuid,uuid[],jsonb)'::regprocedure; original text; src text; ddl text;
begin
 select prosrc,pg_get_functiondef(oid) into strict original,ddl from pg_proc where oid=fn and prosecdef;
 if md5(original)<>'76fb9f5d6b096ce538b99653256ee722' then raise exception 'unexpected source %',fn; end if;
 src:=original;
 src:=replace(src,$a$if v_job.kind<>'booking_reminder' then return true; end if;
  if v_job.audience='client' and v_job.group_participant_id is null and v_job.opted_out then return false; end if;$a$,$b$if v_job.kind<>'booking_reminder' then return true; end if;$b$);
 src:=replace(src,$a$coalesce((select c.minutes from public.client_reminder_choices_v235 c
        where queue.audience='client' and queue.group_participant_id is null and c.organization_id=booking.organization_id
          and c.client_account_id=booking.client_account_id),settings.reminder_minutes_before) reminder_minutes_before,
    exists(select 1 from public.client_reminder_choices_v235 c where c.organization_id=booking.organization_id
        and c.client_account_id=booking.client_account_id and c.minutes=0) opted_out,$a$,$b$settings.reminder_minutes_before,$b$);
 if md5(src)<>'7b3f343fc9e69245fa57aca3a6f37161' or position(original in ddl)=0 then raise exception 'patch mismatch %',fn; end if;
 execute replace(ddl,original,src);
end $guard$;
drop function public.client_notifications_v235(text,text,text,integer);
-- Keep account choices for recovery. Marketing revocations stay in effect.
alter table public.client_reminder_choices_v235 rename to client_reminder_choices_v235_saved;
notify pgrst,'reload schema';
commit;
