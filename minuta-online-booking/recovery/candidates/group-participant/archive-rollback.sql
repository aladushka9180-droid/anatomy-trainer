begin;
set local lock_timeout='10s';
lock table public.group_event_visibility_candidate,public.group_visibility_commands_candidate in access exclusive mode;
do $$ begin
 if exists(select 1 from public.group_event_visibility_candidate) or exists(select 1 from public.group_visibility_commands_candidate) then raise exception 'group_archive_rollback_requires_empty_history';end if;
end $$;
drop trigger hidden_group_event_candidate on public.group_booking_events;
drop trigger hidden_group_participant_candidate on public.group_booking_participants;
drop function public.get_group_workspace_candidate(uuid,date,date,boolean),public.set_group_event_hidden_candidate(uuid,uuid,boolean,text,uuid),public.protect_hidden_group_event_candidate();
drop table public.group_event_visibility_candidate,public.group_visibility_commands_candidate;
commit;
