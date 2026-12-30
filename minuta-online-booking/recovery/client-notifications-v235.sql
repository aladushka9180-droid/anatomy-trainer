-- Per organization, accessible only from a verified v155 account session.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
create table public.client_reminder_choices_v235(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 client_account_id uuid not null references public.client_accounts(id) on delete cascade,
 minutes integer not null check(minutes in(0,60,180,1440)),
 primary key(organization_id,client_account_id)
);
alter table public.client_reminder_choices_v235 enable row level security;
revoke all on public.client_reminder_choices_v235 from public,anon,authenticated,service_role;

create function public.client_notifications_v235(p_session_token text, p_org_ref text,
 p_action text default 'read',p_value integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s record; org uuid; label text; minutes_before integer; ads boolean; org_enabled boolean;
begin
 select * into s from public.resolve_client_identity_session_v155(p_session_token);
 if s.session_id is null or s.client_account_id is null or s.session_scope is null
    or s.session_scope not in ('organization','account') then raise exception 'account_required'; end if;
 select o.id,o.name into org,label from public.organizations o
 where ('ptorg_'||encode(extensions.digest('v155-organization:'||o.id::text,'sha256'),'hex'))=p_org_ref
 and ((s.session_scope='organization' and s.organization_id=o.id)
   or (s.session_scope='account' and exists(select 1 from public.bookings b
       where b.client_account_id=s.client_account_id and b.organization_id=o.id)));
 if org is null then raise exception 'account_required'; end if;
 if p_action='reminder' and p_value in(-1,0,60,180,1440) then
   if p_value=-1 then
     delete from public.client_reminder_choices_v235 c where c.organization_id=org and c.client_account_id=s.client_account_id;
   else
     insert into public.client_reminder_choices_v235 values(org,s.client_account_id,p_value)
       on conflict(organization_id,client_account_id) do update set minutes=excluded.minutes;
   end if;
   -- Adjust only unsent individual client reminders. Never replay an attempted send.
   update public.notification_outbox q set
     next_attempt_at=case when p_value=0 then q.next_attempt_at else greatest(now(),
       ((b.booking_date+b.booking_time) at time zone coalesce(l.timezone,'Europe/Samara'))
        -make_interval(mins=>case when p_value=-1 then cfg.reminder_minutes_before else p_value end)) end,
     status=case when p_value=0 then 'cancelled' else q.status end
   from public.bookings b join public.organization_notification_settings cfg on cfg.organization_id=b.organization_id
   left join public.locations l on l.id=b.location_id and l.organization_id=b.organization_id
   where q.organization_id=org and b.organization_id=org and b.client_account_id=s.client_account_id and q.booking_id=b.id
   and q.status='pending' and q.attempts=0 and q.audience='client' and q.kind='booking_reminder'
   and q.group_participant_id is null and q.fallback_of is null;
 elsif p_action='marketing' and p_value in(0,1) then
   insert into public.client_marketing_consents(organization_id,client_account_id,status,source,changed_at)
    values(org,s.client_account_id,case when p_value=1 then 'granted' else 'revoked' end,'client',now())
    on conflict(organization_id,client_account_id) do update set status=excluded.status,source='client',
       changed_at=now(),changed_by=null,note=null where client_marketing_consents.status<>excluded.status;
 elsif p_action is distinct from 'read' or p_value is not null then raise exception 'invalid_choice';
 end if;
 select c.minutes into minutes_before from public.client_reminder_choices_v235 c
  where c.organization_id=org and c.client_account_id=s.client_account_id;
 select c.status='granted' into ads from public.client_marketing_consents c
  where c.organization_id=org and c.client_account_id=s.client_account_id;
 select enabled and booking_reminder_enabled into org_enabled from public.organization_notification_settings where organization_id=org;
 return jsonb_build_object('organization',label,'minutes',coalesce(minutes_before,-1),'marketing',coalesce(ads,false),
   'available',coalesce(org_enabled,false));
end $$;
revoke all on function public.client_notifications_v235(text,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.client_notifications_v235(text,text,text,integer) to anon,authenticated;
do $guard$ declare fn regprocedure:='public.enqueue_due_minuta_booking_reminders(integer)'::regprocedure; original text; src text; ddl text;
begin
 select prosrc,pg_get_functiondef(oid) into strict original,ddl from pg_proc where oid=fn and prosecdef;
 if md5(original)<>'22c23b95d92d32e55c0785d49ab0273e' then raise exception 'unexpected source %',fn; end if;
 src:=original;
 src:=replace(src,$a$select booking.id
$a$,$b$select booking.id, pref.minutes choice, settings.reminder_minutes_before standard, ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara')) visit_at
$b$);
 src:=replace(src,$a$where booking.status='confirmed'$a$,$b$left join public.client_reminder_choices_v235 pref
      on pref.organization_id=booking.organization_id and pref.client_account_id=booking.client_account_id
    where booking.status='confirmed'$b$);
 src:=replace(src,$a$and ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))
        between now()$a$,$b$and (((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara'))
        between now()$b$);
 src:=replace(src,$a$settings.reminder_minutes_before+30)$a$,$b$settings.reminder_minutes_before+30)
        or (pref.minutes>settings.reminder_minutes_before and ((booking.booking_date+booking.booking_time) at time zone coalesce((select z.timezone from public.locations z where z.id=booking.location_id and z.organization_id=booking.organization_id),'Europe/Samara')) between
          now()+make_interval(mins=>pref.minutes-30) and now()+make_interval(mins=>pref.minutes+30)))$b$);
 src:=replace(src,$a$v_count := v_count + public.enqueue_minuta_booking_notification(v_booking.id,'booking_reminder');$a$,$b$v_count := v_count + public.enqueue_minuta_booking_notification(v_booking.id,'booking_reminder');
    if v_booking.choice is not null then
      -- Existing dispatcher still applies quiet hours and the channel settings.
      update public.notification_outbox q set
        next_attempt_at=greatest(q.next_attempt_at,v_booking.visit_at-make_interval(mins=>
          case when q.audience='client' then v_booking.choice else v_booking.standard end)),
        status=case when q.audience='client' and v_booking.choice=0 then 'cancelled' else q.status end
      where q.booking_id=v_booking.id and q.kind='booking_reminder' and q.status='pending'
        and q.audience in ('provider','client') and q.group_participant_id is null
        and q.fallback_of is null and q.attempts=0;
    end if;$b$);
 if md5(src)<>'ef39413da3dd8e2094a3b3adeefc143b' or position(original in ddl)=0 then raise exception 'patch mismatch %',fn; end if;
 execute replace(ddl,original,src);
end $guard$;
do $guard$ declare fn regprocedure:='public.minuta_allow_catchup_reminder_claim(uuid,uuid[],jsonb)'::regprocedure; original text; src text; ddl text;
begin
 select prosrc,pg_get_functiondef(oid) into strict original,ddl from pg_proc where oid=fn and prosecdef;
 if md5(original)<>'7b3f343fc9e69245fa57aca3a6f37161' then raise exception 'unexpected source %',fn; end if;
 src:=original;
 src:=replace(src,$a$settings.reminder_minutes_before,$a$,$b$coalesce((select c.minutes from public.client_reminder_choices_v235 c
        where queue.audience='client' and queue.group_participant_id is null and c.organization_id=booking.organization_id
          and c.client_account_id=booking.client_account_id),settings.reminder_minutes_before) reminder_minutes_before,
    exists(select 1 from public.client_reminder_choices_v235 c where c.organization_id=booking.organization_id
        and c.client_account_id=booking.client_account_id and c.minutes=0) opted_out,$b$);
 src:=replace(src,$a$if v_job.kind<>'booking_reminder' then return true; end if;$a$,$b$if v_job.kind<>'booking_reminder' then return true; end if;
  if v_job.audience='client' and v_job.group_participant_id is null and v_job.opted_out then return false; end if;$b$);
 if md5(src)<>'76fb9f5d6b096ce538b99653256ee722' or position(original in ddl)=0 then raise exception 'patch mismatch %',fn; end if;
 execute replace(ddl,original,src);
end $guard$;
notify pgrst,'reload schema';
commit;
