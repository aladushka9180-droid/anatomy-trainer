begin;
set local lock_timeout='10s';set local statement_timeout='2min';
do $$ begin if not exists(select 1 from pg_proc where oid=to_regprocedure('public.get_minuta_group_booking_role(uuid)') and pg_get_userbyid(proowner)='postgres' and prosecdef and proconfig=array['search_path=""']::text[] and md5(replace(prosrc,chr(13),''))='2a0426f4beb28c689ee450b7dc66f7b3') then raise exception 'group_archive_unknown_get_minuta_group_booking_role';end if;
if not exists(select 1 from pg_proc where oid=to_regprocedure('public.get_minuta_group_booking_admin(uuid,date,date)') and pg_get_userbyid(proowner)='postgres' and prosecdef and proconfig=array['search_path=""']::text[] and md5(replace(prosrc,chr(13),''))='15be688877a275f32d4a84a67120714f') then raise exception 'group_archive_unknown_get_minuta_group_booking_admin';end if;
if not exists(select 1 from pg_proc where oid=to_regprocedure('public.write_minuta_group_booking_audit(uuid,text,uuid,uuid,jsonb)') and pg_get_userbyid(proowner)='postgres' and prosecdef and proconfig=array['search_path=""']::text[] and md5(replace(prosrc,chr(13),''))='b6342a87fa3d7c9bc0803f4a52c9ae5d') then raise exception 'group_archive_unknown_write_minuta_group_booking_audit';end if;
 if to_regclass('public.group_participant_terms_candidate') is null or to_regclass('public.group_finance_sources_candidate') is null
  or not exists(select 1 from pg_attribute where attrelid='public.notification_outbox'::regclass and attname='group_participant_id' and not attisdropped) then raise exception 'group_archive_requires_group_finance_reminder_candidate';end if;
end $$;
-- Separate auditable soft removal. An erroneous event must first be cancelled;
-- no participant, event, audit or money row is physically deleted.
create table public.group_event_visibility_candidate(
 organization_id uuid not null,event_id uuid not null,hidden boolean not null,
 reason text not null check(length(trim(reason)) between 2 and 200),
 updated_at timestamptz not null default now(),updated_by uuid not null references auth.users(id),
 primary key(organization_id,event_id),
 foreign key(event_id,organization_id) references public.group_booking_events(id,organization_id) on delete restrict
);
create table public.group_visibility_commands_candidate(
 organization_id uuid not null,event_id uuid not null,request_id uuid not null,
 actor_id uuid not null references auth.users(id),
 hidden boolean not null,reason text not null,receipt jsonb not null,
 primary key(organization_id,request_id),
 foreign key(event_id,organization_id) references public.group_booking_events(id,organization_id) on delete restrict
);
alter table public.group_event_visibility_candidate enable row level security;
alter table public.group_visibility_commands_candidate enable row level security;
revoke all on public.group_event_visibility_candidate,public.group_visibility_commands_candidate from public,anon,authenticated,service_role;
create policy group_visibility_read_candidate on public.group_event_visibility_candidate for select to authenticated
 using(public.has_organization_role(organization_id,array['owner','admin']::text[]));
grant select on public.group_event_visibility_candidate to authenticated;

create function public.set_group_event_hidden_candidate(p_organization uuid,p_event uuid,p_hidden boolean,p_reason text,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_old public.group_visibility_commands_candidate%rowtype;v_event public.group_booking_events%rowtype;v_receipt jsonb;
begin
 if auth.uid() is null or not public.has_organization_role(p_organization,array['owner','admin']::text[]) then raise exception using errcode='42501',message='group_visibility_manager_required';end if;
 if p_event is null or p_request is null or p_hidden is null or p_reason is null or length(trim(p_reason)) not between 2 and 200 then raise exception using errcode='22023',message='invalid_group_visibility_command';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization::text||':group-visibility:'||p_request::text,80));
 select * into v_old from public.group_visibility_commands_candidate where organization_id=p_organization and request_id=p_request;
 if found then
  if v_old.actor_id<>auth.uid() or v_old.event_id<>p_event or v_old.hidden<>p_hidden or v_old.reason<>trim(p_reason) then raise exception using errcode='23505',message='group_visibility_request_conflict';end if;
  return v_old.receipt||jsonb_build_object('replayed',true);
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,8002));
 select * into v_event from public.group_booking_events where id=p_event and organization_id=p_organization for update;
 if not found then raise exception using errcode='42501',message='group_visibility_event_denied';end if;
 if p_hidden and (v_event.status<>'cancelled' or exists(select 1 from public.group_booking_participants where event_id=p_event and organization_id=p_organization and status<>'cancelled')) then
  raise exception using errcode='55000',message='cancel_event_and_participants_before_hiding';end if;
 insert into public.group_event_visibility_candidate(organization_id,event_id,hidden,reason,updated_by)
  values(p_organization,p_event,p_hidden,trim(p_reason),auth.uid())
  on conflict(organization_id,event_id) do update set hidden=excluded.hidden,reason=excluded.reason,updated_by=excluded.updated_by,updated_at=now();
 v_receipt:=jsonb_build_object('organization_id',p_organization,'event_id',p_event,'request_id',p_request,'hidden',p_hidden,'replayed',false);
 insert into public.group_visibility_commands_candidate values(p_organization,p_event,p_request,auth.uid(),p_hidden,trim(p_reason),v_receipt);
 perform public.write_minuta_group_booking_audit(p_organization,case when p_hidden then 'group_event_hidden' else 'group_event_restored' end,p_event,null,jsonb_build_object('reason',trim(p_reason),'request_id',p_request));
 return v_receipt;
end $$;

create function public.protect_hidden_group_event_candidate()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_event uuid;v_org uuid;
begin
 if tg_table_name='group_booking_events' then v_event:=new.id;v_org:=new.organization_id;
 else v_event:=new.event_id;v_org:=new.organization_id;end if;
 if exists(select 1 from public.group_event_visibility_candidate where organization_id=v_org and event_id=v_event and hidden) then
  raise exception using errcode='55000',message='restore_hidden_group_before_editing';end if;
 if tg_op='UPDATE' and tg_table_name='group_booking_participants' then
  if old.event_id<>new.event_id and exists(select 1 from public.group_event_visibility_candidate where organization_id=old.organization_id and event_id=old.event_id and hidden) then
   raise exception using errcode='55000',message='restore_hidden_group_before_editing';end if;
 end if;
 return new;
end $$;
create trigger hidden_group_event_candidate before update on public.group_booking_events for each row execute function public.protect_hidden_group_event_candidate();
create trigger hidden_group_participant_candidate before insert or update on public.group_booking_participants for each row execute function public.protect_hidden_group_event_candidate();

create function public.get_group_workspace_candidate(p_organization uuid,p_start date,p_end date,p_include_hidden boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare data jsonb;item jsonb;person jsonb;events jsonb:='[]';people jsonb;visibility public.group_event_visibility_candidate%rowtype;
 v_manager boolean;v_terms public.group_participant_terms_candidate%rowtype;v_charge public.group_finance_sources_candidate%rowtype;
 v_net bigint;v_receipts jsonb;v_reminders jsonb;
begin
 data:=public.get_minuta_group_booking_admin(p_organization,p_start,p_end);
 v_manager:=data->>'role' in('owner','admin');
 if coalesce(p_include_hidden,false) and not v_manager then raise exception using errcode='42501',message='group_visibility_manager_required';end if;
 for item in select value from jsonb_array_elements(data->'events') loop
  select * into visibility from public.group_event_visibility_candidate where organization_id=p_organization and event_id=(item->>'id')::uuid;
  if coalesce(visibility.hidden,false) and not coalesce(p_include_hidden,false) then continue;end if;
  item:=item||jsonb_build_object('hidden',coalesce(visibility.hidden,false));
  people:='[]';
  for person in select value from jsonb_array_elements(item->'participants') loop
   if v_manager then
    select * into v_terms from public.group_participant_terms_candidate where organization_id=p_organization and participant_id=(person->>'id')::uuid;
    select * into v_charge from public.group_finance_sources_candidate source where source.organization_id=p_organization and source.participant_id=(person->>'id')::uuid and command='complete_and_accrue'
     and not exists(select 1 from public.financial_transactions reversal where reversal.organization_id=p_organization and reversal.reversal_of=source.transaction_id);
    select coalesce(sum(case when command='receipt' then amount_minor when command='refund' then -amount_minor else 0 end),0) into v_net from public.group_finance_sources_candidate where organization_id=p_organization and participant_id=(person->>'id')::uuid;
    select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'amount_minor',r.amount_minor,'account_id',r.account_id,'refunded_minor',coalesce((select sum(amount_minor) from public.group_finance_sources_candidate f where f.organization_id=p_organization and f.command='refund' and f.reference_id=r.id),0)) order by r.created_at,r.id),'[]') into v_receipts from public.group_finance_sources_candidate r where r.organization_id=p_organization and r.participant_id=(person->>'id')::uuid and r.command='receipt';
    select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'status',q.status,'channel',q.channel,'next_attempt_at',q.next_attempt_at,'last_error_code',q.last_error_code) order by q.created_at desc),'[]') into v_reminders from (select * from public.notification_outbox where organization_id=p_organization and group_participant_id=(person->>'id')::uuid and dispatcher='group_candidate' order by created_at desc limit 20) q;
    person:=person||jsonb_build_object('finance',jsonb_build_object('terms_minor',v_terms.amount_minor,'terms_revision',coalesce(v_terms.revision,0),
     'charge_id',v_charge.id,'posted_minor',coalesce(v_charge.amount_minor,0),'net_received_minor',v_net,
     'debt_minor',greatest(0,coalesce(v_charge.amount_minor,0)-v_net),'credit_minor',greatest(0,v_net-coalesce(v_charge.amount_minor,0)),'receipts',v_receipts),'reminders',v_reminders);
   end if;
   people:=people||jsonb_build_array(person);
  end loop;
  events:=events||jsonb_build_array(item||jsonb_build_object('participants',people));
 end loop;
 return data||jsonb_build_object('organization_id',p_organization,'events',events,'group_tools',jsonb_build_object('available',true,'can_manage',v_manager,
   'delivery_enabled',coalesce((select enabled and worker_ready from public.group_reminder_settings_candidate where organization_id=p_organization),false)),
  'accounts',case when v_manager then coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'account_type',account_type) order by name,id) from public.financial_accounts where organization_id=p_organization and active and account_type in('cash','bank')),'[]') else '[]'::jsonb end);
end $$;
revoke all on function public.set_group_event_hidden_candidate(uuid,uuid,boolean,text,uuid),public.protect_hidden_group_event_candidate(),public.get_group_workspace_candidate(uuid,date,date,boolean) from public,anon,authenticated,service_role;
grant execute on function public.set_group_event_hidden_candidate(uuid,uuid,boolean,text,uuid),public.get_group_workspace_candidate(uuid,date,date,boolean) to authenticated;

commit;
