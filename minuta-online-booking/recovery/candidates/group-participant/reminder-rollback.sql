-- Offline-only. Lock before emptiness checks; do not erase any group job or receipt.
begin;
set local lock_timeout='10s';
lock table public.notification_outbox,public.group_reminder_settings_candidate,public.group_event_epochs_candidate,
 public.group_participant_epochs_candidate,public.group_notification_receipts_candidate,public.group_notification_leases_candidate in access exclusive mode;
do $$ begin
 if exists(select 1 from public.notification_outbox where dispatcher='group_candidate' or group_participant_id is not null)
  or exists(select 1 from public.group_reminder_settings_candidate)
  or exists(select 1 from public.group_event_epochs_candidate)
  or exists(select 1 from public.group_participant_epochs_candidate)
  or exists(select 1 from public.group_notification_receipts_candidate)
  or exists(select 1 from public.group_notification_leases_candidate) then
  raise exception 'group_reminder_rollback_requires_empty_sources';end if;
end $$;
do $$ declare item record;begin
 if(select count(*) from public.group_reminder_original_functions_candidate)<>2 then raise exception 'group_reminder_missing_original_functions';end if;
 for item in select * from public.group_reminder_original_functions_candidate loop
  if not exists(select 1 from pg_proc where oid=to_regprocedure(item.identity) and md5(prosrc)=item.applied_md5) then raise exception 'group_reminder_unknown_applied_function';end if;
  execute item.definition;
 end loop;
 if(select count(*) from public.group_reminder_original_checks_candidate)<>2 then raise exception 'group_reminder_missing_original_checks';end if;
 for item in select * from public.group_reminder_original_checks_candidate loop
  if not exists(select 1 from pg_constraint where conrelid='public.notification_outbox'::regclass and conname=item.name and pg_get_constraintdef(oid)=item.applied_definition) then raise exception 'group_reminder_unknown_applied_check';end if;
  execute format('alter table public.notification_outbox drop constraint %I',item.name);
  execute format('alter table public.notification_outbox add constraint %I %s',item.name,item.definition);
 end loop;
end $$;
drop policy group_outbox_current_staff_candidate on public.notification_outbox;
drop trigger group_outbox_subject_candidate on public.notification_outbox;
drop trigger group_event_reminder_epoch_candidate on public.group_booking_events;
drop trigger group_participant_reminder_epoch_candidate on public.group_booking_participants;
drop trigger group_location_reminder_epoch_candidate on public.locations;
drop function public.claim_group_notifications_candidate(text[],integer),public.fail_group_notification_candidate(uuid,uuid,text,text,boolean,integer),
 public.confirm_group_notification_delivery_candidate(uuid,text,text,timestamptz,text),public.ack_group_notification_candidate(uuid,uuid,text,text,timestamptz,text),
 public.authorize_group_notification_candidate(uuid,uuid),public.retry_group_reminder_candidate(uuid),public.enqueue_due_group_reminders_candidate(integer),
 public.enqueue_group_reminder_candidate(uuid),public.track_group_location_reminders_candidate(),public.track_group_reminder_epoch_candidate(),
 public.protect_group_outbox_candidate(),public.group_reminder_payload_candidate(public.notification_outbox),public.group_reminder_current_candidate(public.notification_outbox),
 public.group_event_start_candidate(date,time,text);
drop table public.group_notification_leases_candidate,public.group_notification_receipts_candidate,public.group_event_epochs_candidate,public.group_participant_epochs_candidate,
 public.group_reminder_settings_candidate,public.group_reminder_original_functions_candidate,public.group_reminder_original_checks_candidate;
drop index public.group_outbox_due_candidate,public.group_outbox_subject_candidate,public.group_outbox_delivery_target_candidate;
alter table public.notification_outbox drop constraint group_outbox_subject_shape_candidate,drop constraint group_outbox_participant_fk_candidate;
alter table public.notification_outbox drop column group_participant_id,alter column booking_id set not null;
commit;
