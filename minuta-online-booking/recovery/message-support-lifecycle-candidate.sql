-- Five additive RPCs and a guarded private-support access rule. Preserve business rows.
-- Production requires exact-release backup/restore proof and separate approval.
begin;
set local lock_timeout='10s';
set local statement_timeout='60s';
do $$ begin
 if to_regprocedure('public.list_minuta_support_requests_v162(text,timestamp with time zone,uuid,integer)') is null then
  raise exception using errcode='55000',message='message_support_v162_required';
 end if;
end $$;
do $contract$
declare v record;v_proc pg_proc%rowtype;
begin
 for v in select * from (values ('public.get_minuta_support_capability_v1()','476175b53585607fda1851c341c73aa5'),('public.list_minuta_support_conversations_v1(timestamp with time zone,uuid,integer,text)','eb3c21aa54e4f2316a50397bd2979171'),('public.claim_minuta_support_request_v1(uuid,uuid)','dadf0dccda765de1e69469c29cc51815'),('public.mark_minuta_support_message_read_v1(uuid,bigint)','84379a88a70ab7cf0df471826dd40ce1'),('public.resolve_minuta_support_request_v1(uuid,uuid)','c0e6af87786f9bb731c50a741e8f6a64')) manifest(signature,body_md5) loop
  select * into v_proc from pg_proc where oid=to_regprocedure(v.signature);
  if found and (md5(replace(v_proc.prosrc,E'\r',''))<>v.body_md5 or not v_proc.prosecdef or v_proc.prorettype<>'jsonb'::regtype) then
   raise exception using errcode='55000',message='support_lifecycle_definition_changed',detail=v.signature;
  end if;
 end loop;
end $contract$;
do $privacy_contract$
declare v_proc pg_proc%rowtype;
begin
 select * into v_proc from pg_proc where oid=to_regprocedure('public.minuta_message_provider_can_access_v162(uuid)');
 if not found or md5(replace(v_proc.prosrc,E'\r','')) not in('7a091603bca87418591053b831acd8cd','4ed08d2db3c6807a7554dd570e3c7db1')
    or not v_proc.prosecdef or v_proc.prorettype<>'boolean'::regtype then
  raise exception using errcode='55000',message='support_privacy_definition_changed';
 end if;
end $privacy_contract$;
do $booking_guard$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.get_minuta_client_message_capability_v162(text,text)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('36a92d3c9fe933dacba42eb03c848768','8a162ff950e14410f12d115fb341dbed')) then
  raise exception using errcode='55000',message='message_booking_definition_changed';
 end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.open_minuta_client_conversation_v162(text,text,uuid)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('146cddb6d4d5b136d0f4a3428eb848b5','b58c6fe3ff52e1d13160325ba56f86ad')) then
  raise exception using errcode='55000',message='message_booking_definition_changed';
 end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.open_minuta_client_support_v162(text,text,uuid,text,jsonb,boolean)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('7c4665373bb90ad6adcdd0398480670b','e5c411d4842e93e4e6d5eec4446992bc')) then
  raise exception using errcode='55000',message='message_booking_definition_changed';
 end if;
end $booking_guard$;
create or replace function public.get_minuta_client_message_capability_v162(
  p_session_token text,p_booking_code text default null
) returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_identity record;v_booking public.bookings%rowtype;v_organization uuid;
  v_client_enabled boolean:=false;v_support_enabled boolean:=false;
begin
  select * into v_identity from public.minuta_message_client_identity_v162(p_session_token);
  if v_identity.session_id is null then raise exception using errcode='42501',message='invalid_client_session'; end if;
  if p_booking_code is not null then
    select * into v_booking from public.bookings where booking_code=btrim(p_booking_code);
    if v_booking.id is null or not coalesce((
      (v_identity.session_scope='booking' and v_identity.claimed_booking_id=v_booking.id)
      or (v_identity.session_scope='organization' and v_booking.client_account_id=v_identity.client_account_id and v_booking.organization_id=v_identity.organization_id)
      or (v_identity.session_scope='account' and v_booking.client_account_id=v_identity.client_account_id)
    ),false) then raise exception using errcode='42501',message='message_booking_denied'; end if;
    v_organization:=v_booking.organization_id;
  elsif v_identity.session_scope='organization' then v_organization:=v_identity.organization_id;
  elsif v_identity.session_scope='booking' then
    select organization_id into v_organization from public.bookings where id=v_identity.claimed_booking_id;
  end if;
  if v_organization is not null then
    select coalesce(settings.client_chat_enabled,false),coalesce(settings.support_enabled,false)
      into v_client_enabled,v_support_enabled
    from public.message_center_settings_v162 settings where settings.organization_id=v_organization;
  elsif v_identity.session_scope='account' then
    with accessible_organizations as (
      select booking.organization_id from public.bookings booking
      where booking.client_account_id=v_identity.client_account_id and booking.organization_id is not null
      union
      select conversation.organization_id from public.message_conversations_v162 conversation
      where conversation.client_account_id=v_identity.client_account_id and conversation.organization_id is not null
    )
    select coalesce(bool_or(settings.client_chat_enabled),false),coalesce(bool_or(settings.support_enabled),false)
      into v_client_enabled,v_support_enabled
    from accessible_organizations allowed
    join public.message_center_settings_v162 settings on settings.organization_id=allowed.organization_id;
  end if;
  return jsonb_build_object('client_chat_enabled',coalesce(v_client_enabled,false),
    'support_enabled',coalesce(v_support_enabled,false),'media_enabled',false,'transcription_enabled',false);
end
$$;
create or replace function public.open_minuta_client_conversation_v162(
  p_session_token text,p_booking_code text,p_request_id uuid
) returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_identity record;v_booking public.bookings%rowtype;v_conversation uuid;v_actor_key text;
  v_hash text;v_response jsonb;v_created boolean:=false;
begin
  if p_request_id is null then raise exception using errcode='22023',message='invalid_message_request'; end if;
  select * into v_identity from public.minuta_message_client_identity_v162(p_session_token);
  if v_identity.session_id is null then raise exception using errcode='42501',message='invalid_client_session'; end if;
  if char_length(btrim(coalesce(p_booking_code,''))) not between 1 and 80 then
    raise exception using errcode='22023',message='invalid_booking_code';
  end if;
  select * into v_booking from public.bookings booking where booking.booking_code=btrim(p_booking_code);
  if not found or not coalesce((
    (v_identity.session_scope='booking' and v_identity.claimed_booking_id=v_booking.id)
    or (v_identity.session_scope='organization' and v_booking.client_account_id=v_identity.client_account_id
      and v_booking.organization_id=v_identity.organization_id)
    or (v_identity.session_scope='account' and v_booking.client_account_id=v_identity.client_account_id)
  ),false) then raise exception using errcode='42501',message='message_booking_denied'; end if;
  if not exists(select 1 from public.message_center_settings_v162 settings
    where settings.organization_id=v_booking.organization_id and settings.client_chat_enabled) then
    raise exception using errcode='P0001',message='message_center_disabled';
  end if;
  v_actor_key:='client-session:'||v_identity.session_id::text;
  v_hash:=encode(extensions.digest(convert_to(v_booking.id::text,'UTF8'),'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended('message-request:'||v_actor_key||':'||p_request_id::text,16001));
  v_response:=public.minuta_message_receipt_v162(v_actor_key,'open_client_conversation',p_request_id,v_hash);
  if v_response is not null then return v_response; end if;
  perform pg_advisory_xact_lock(hashtextextended('message-booking:'||v_booking.id::text,16002));
  select id into v_conversation from public.message_conversations_v162
  where conversation_kind='client' and primary_booking_id=v_booking.id;
  if v_conversation is null then
    insert into public.message_conversations_v162(
      conversation_kind,organization_id,primary_booking_id,client_account_id,subject
    ) values('client',v_booking.organization_id,v_booking.id,v_booking.client_account_id,'')
    returning id into v_conversation;
    v_created:=true;
  end if;
  perform public.minuta_message_ensure_booking_participants_v162(v_conversation,v_booking,null,null);
  v_response:=jsonb_build_object('conversation_id',v_conversation,'kind','client','booking_code',v_booking.booking_code,
    'created',v_created,'replayed',false);
  insert into public.message_idempotency_receipts_v162(actor_key,operation,request_id,request_sha256,response)
  values(v_actor_key,'open_client_conversation',p_request_id,v_hash,v_response);
  insert into public.message_audit_events_v162(organization_id,conversation_id,actor_kind,actor_ref,event_type,request_id,details)
  values(v_booking.organization_id,v_conversation,'client',v_actor_key,'conversation_opened',p_request_id,
    jsonb_build_object('kind','client','booking_ref','booking:'||v_booking.id::text,'created',v_created));
  return v_response;
end
$$;
create or replace function public.open_minuta_client_support_v162(
  p_session_token text,p_booking_code text,p_request_id uuid,p_message text,
  p_diagnostics jsonb default '{}'::jsonb,p_diagnostics_consent boolean default false
) returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_identity record;v_booking public.bookings%rowtype;v_conversation uuid;v_participant uuid;v_support uuid;
  v_actor_key text;v_hash text;v_response jsonb;v_diag jsonb:=coalesce(p_diagnostics,'{}'::jsonb);
begin
  select * into v_identity from public.minuta_message_client_identity_v162(p_session_token);
  select * into v_booking from public.bookings where booking_code=btrim(coalesce(p_booking_code,''));
  if v_identity.session_id is null or v_booking.id is null or p_request_id is null or not coalesce((
    (v_identity.session_scope='booking' and v_identity.claimed_booking_id=v_booking.id)
    or (v_identity.session_scope='organization' and v_booking.client_account_id=v_identity.client_account_id and v_booking.organization_id=v_identity.organization_id)
    or (v_identity.session_scope='account' and v_booking.client_account_id=v_identity.client_account_id)
  ),false) then raise exception using errcode='42501',message='message_support_denied'; end if;
  if not exists(select 1 from public.message_center_settings_v162 where organization_id=v_booking.organization_id and support_enabled) then
    raise exception using errcode='P0001',message='message_support_disabled';
  end if;
  if not public.minuta_message_diagnostics_valid_v162(v_diag)
     or (not coalesce(p_diagnostics_consent,false) and v_diag<>'{}'::jsonb) then
    raise exception using errcode='22023',message='invalid_support_diagnostics';
  end if;
  v_actor_key:='client-session:'||v_identity.session_id::text;
  v_hash:=encode(extensions.digest(convert_to(concat_ws('|',v_booking.id,btrim(p_message),v_diag::text,p_diagnostics_consent),'UTF8'),'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended('message-request:'||v_actor_key||':'||p_request_id::text,16001));
  v_response:=public.minuta_message_receipt_v162(v_actor_key,'open_support',p_request_id,v_hash);
  if v_response is not null then return v_response; end if;
  insert into public.message_conversations_v162(conversation_kind,organization_id,primary_booking_id,client_account_id,subject)
  values('support',v_booking.organization_id,v_booking.id,v_booking.client_account_id,'Техподдержка PrimeTime') returning id into v_conversation;
  if v_identity.session_scope='booking' then
    insert into public.message_participants_v162(conversation_id,participant_kind,booking_id,participant_role)
    values(v_conversation,'booking_client',v_booking.id,'client') returning id into v_participant;
  else
    insert into public.message_participants_v162(conversation_id,participant_kind,client_account_id,participant_role)
    values(v_conversation,'client_account',v_identity.client_account_id,'client') returning id into v_participant;
  end if;
  insert into public.message_support_requests_v162(
    conversation_id,organization_id,requester_participant_id,diagnostics_consent_at,diagnostics_preview_sha256,diagnostics
  ) values(v_conversation,v_booking.organization_id,v_participant,case when p_diagnostics_consent and v_diag<>'{}'::jsonb then now() end,
    case when p_diagnostics_consent and v_diag<>'{}'::jsonb then encode(extensions.digest(convert_to(v_diag::text,'UTF8'),'sha256'),'hex') end,
    case when p_diagnostics_consent then v_diag else '{}'::jsonb end) returning id into v_support;
  perform public.minuta_send_message_core_v162(v_conversation,v_participant,'client',v_actor_key,p_request_id,p_message);
  v_response:=jsonb_build_object('support_request_id',v_support,'conversation_id',v_conversation,
    'state','waiting_for_human','diagnostics_attached',p_diagnostics_consent and v_diag<>'{}'::jsonb,
    'created',true,'replayed',false);
  insert into public.message_idempotency_receipts_v162 values(v_actor_key,'open_support',p_request_id,v_hash,v_response,now());
  return v_response;
end
$$;

do $legacy_guard$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.claim_minuta_support_request_v162(uuid,uuid)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('1566e07824d6297b4b00d0261c5a59a9','57b26d0ee311280a9773198977786f5f')) then
  raise exception using errcode='55000',message='support_assignment_definition_changed';
 end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.send_minuta_support_message_v162(uuid,uuid,text)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('c4d2c567ce7d2c2ee81830032a6ab2a3','8e60a6951f4077134d76d80d0960dbf8')) then
  raise exception using errcode='55000',message='support_assignment_definition_changed';
 end if;
end $legacy_guard$;
create or replace function public.claim_minuta_support_request_v162(p_support_request uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_actor uuid:=auth.uid();v_request public.message_support_requests_v162%rowtype;v_response jsonb;v_hash text;
begin
  if v_actor is null or p_request_id is null or not exists(select 1 from public.message_support_agents_v162 where user_id=v_actor and active) then
    raise exception using errcode='42501',message='support_claim_denied';
  end if;
  v_hash:=encode(extensions.digest(convert_to(p_support_request::text,'UTF8'),'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended('message-request:support:'||v_actor::text||':'||p_request_id::text,16001));
  v_response:=public.minuta_message_receipt_v162('support:'||v_actor::text,'claim_support',p_request_id,v_hash);
  if v_response is not null then return v_response; end if;
  select * into v_request from public.message_support_requests_v162 where id=p_support_request for update;
  if not found or v_request.state not in ('waiting_for_human','assigned') or (v_request.assigned_support_user_id is not null and v_request.assigned_support_user_id<>v_actor) then
    raise exception using errcode='P0001',message='support_request_unavailable';
  end if;
  update public.message_support_requests_v162 set assigned_support_user_id=v_actor,state='assigned',updated_at=now()
  where id=p_support_request;
  insert into public.message_participants_v162(conversation_id,participant_kind,user_id,participant_role)
  values(v_request.conversation_id,'support_user',v_actor,'support') on conflict do nothing;
  v_response:=jsonb_build_object('support_request_id',p_support_request,'conversation_id',v_request.conversation_id,
    'state','assigned','replayed',false);
  insert into public.message_idempotency_receipts_v162 values('support:'||v_actor::text,'claim_support',p_request_id,v_hash,v_response,now());
  return v_response;
end
$$;
create or replace function public.send_minuta_support_message_v162(p_conversation uuid,p_request_id uuid,p_body text)
returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_actor uuid:=auth.uid();v_sender uuid;
begin
  if v_actor is null or not public.minuta_message_support_can_access_v162(p_conversation) then
    raise exception using errcode='42501',message='support_conversation_denied';
  end if;
  perform 1 from public.message_support_requests_v162 where conversation_id=p_conversation and state='assigned' and (assigned_support_user_id=v_actor or exists(select 1 from public.message_support_agents_v162 where user_id=v_actor and active and support_role='lead')) for update;
  if not found then raise exception using errcode='42501',message='support_assignment_required'; end if;
  insert into public.message_participants_v162(conversation_id,participant_kind,user_id,participant_role)
  values(p_conversation,'support_user',v_actor,'support') on conflict do nothing;
  select id into v_sender from public.message_participants_v162 where conversation_id=p_conversation
    and participant_kind='support_user' and user_id=v_actor and active;
  return public.minuta_send_message_core_v162(p_conversation,v_sender,'support','support:'||v_actor::text,p_request_id,p_body);
end
$$;

do $client_privacy$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.minuta_message_client_can_access_v162(text,uuid)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('d130ad7031202fdbc8d777ed7e5f220b','45634a2cb3ec464209c691fc22163d69')) then
  raise exception using errcode='55000',message='support_client_privacy_definition_changed';
 end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.list_minuta_client_conversations_v162(text,timestamptz,uuid,integer,text)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('e8c2aae0100053798889f64bc2fa73af','d7954f3650e78e2fd190a40426073c76')) then
  raise exception using errcode='55000',message='support_client_privacy_definition_changed';
 end if;
end $client_privacy$;
create or replace function public.minuta_message_client_can_access_v162(p_session_token text,p_conversation uuid)
returns boolean language plpgsql volatile security definer set search_path to '' as $$
declare v_identity record;v_conversation public.message_conversations_v162%rowtype;
begin
  select * into v_identity from public.minuta_message_client_identity_v162(p_session_token);
  if v_identity.session_id is null then return false; end if;
  select * into v_conversation from public.message_conversations_v162 where id=p_conversation;
  if not found then return false; end if;
  if v_conversation.conversation_kind='support' and not exists (
      select 1 from public.message_support_requests_v162 r
      join public.message_participants_v162 p on p.id=r.requester_participant_id and p.conversation_id=r.conversation_id
      where r.conversation_id=v_conversation.id and p.active and (
        (v_identity.session_scope='booking' and p.participant_kind='booking_client' and p.booking_id=v_identity.claimed_booking_id)
        or (v_identity.session_scope in ('organization','account') and p.participant_kind='client_account' and p.client_account_id=v_identity.client_account_id)
      )
    ) then return false; end if;
  return coalesce(case v_identity.session_scope
    when 'booking' then v_conversation.primary_booking_id=v_identity.claimed_booking_id
    when 'organization' then v_conversation.client_account_id=v_identity.client_account_id
      and v_conversation.organization_id=v_identity.organization_id
    when 'account' then v_conversation.client_account_id=v_identity.client_account_id
    else false end,false);
end
$$;
create or replace function public.list_minuta_client_conversations_v162(
  p_session_token text,p_before_activity timestamptz default null,p_before_id uuid default null,
  p_limit integer default 30,p_query text default ''
) returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_identity record;v_items jsonb;v_last_activity timestamptz;v_last_id uuid;
begin
  select * into v_identity from public.minuta_message_client_identity_v162(p_session_token);
  if v_identity.session_id is null then raise exception using errcode='42501',message='invalid_client_session'; end if;
  if coalesce(p_limit,0) not between 1 and 50 or ((p_before_activity is null)<>(p_before_id is null))
     or char_length(btrim(coalesce(p_query,'')))>80 then
    raise exception using errcode='22023',message='invalid_conversation_cursor';
  end if;
  with page as (
    select conversation.*,booking.booking_code,booking.client_name,service.name service_name,
      coalesce((select message.body from public.conversation_messages_v162 message
        where message.conversation_id=conversation.id order by message.sequence desc limit 1),'') last_preview,
      greatest(conversation.next_sequence-coalesce((select receipt.last_read_sequence
        from public.message_read_receipts_v162 receipt join public.message_participants_v162 participant
          on participant.id=receipt.participant_id
        where receipt.conversation_id=conversation.id and participant.active and (
          (v_identity.session_scope='booking' and participant.booking_id=v_identity.claimed_booking_id)
          or (v_identity.session_scope<>'booking' and participant.client_account_id=v_identity.client_account_id)) limit 1),0),0) unread_count
    from public.message_conversations_v162 conversation
    left join public.bookings booking on booking.id=conversation.primary_booking_id
    left join public.services service on service.id=booking.service_id
    where (
      (v_identity.session_scope='booking' and conversation.primary_booking_id=v_identity.claimed_booking_id)
      or (v_identity.session_scope='organization' and conversation.client_account_id=v_identity.client_account_id
        and conversation.organization_id=v_identity.organization_id)
      or (v_identity.session_scope='account' and conversation.client_account_id=v_identity.client_account_id)
    ) and (conversation.conversation_kind<>'support' or exists (
      select 1 from public.message_support_requests_v162 r
      join public.message_participants_v162 p on p.id=r.requester_participant_id and p.conversation_id=r.conversation_id
      where r.conversation_id=conversation.id and p.active and (
        (v_identity.session_scope='booking' and p.participant_kind='booking_client' and p.booking_id=v_identity.claimed_booking_id)
        or (v_identity.session_scope in ('organization','account') and p.participant_kind='client_account' and p.client_account_id=v_identity.client_account_id)
      )
    ))
    and (p_before_activity is null or (conversation.last_activity_at,conversation.id)<(p_before_activity,p_before_id))
      and (btrim(coalesce(p_query,''))='' or concat_ws(' ',booking.booking_code,service.name)
        ilike '%'||btrim(p_query)||'%')
    order by conversation.last_activity_at desc,conversation.id desc limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'conversation_id',page.id,'kind',page.conversation_kind,'state',page.state,
    'booking_code',page.booking_code,'client_name',coalesce(page.client_name,''),
    'service_name',coalesce(page.service_name,''),'last_activity_at',page.last_activity_at,
    'last_preview',page.last_preview,'last_sequence',page.next_sequence,'unread_count',page.unread_count,
    'can_send',page.state='open' and exists(select 1 from public.message_center_settings_v162 settings
      where settings.organization_id=page.organization_id and case when page.conversation_kind='client' then settings.client_chat_enabled else settings.support_enabled end)
  ) order by page.last_activity_at desc,page.id desc),'[]'::jsonb),
  (array_agg(page.last_activity_at order by page.last_activity_at desc,page.id desc))[count(*)::integer],
  (array_agg(page.id order by page.last_activity_at desc,page.id desc))[count(*)::integer]
  into v_items,v_last_activity,v_last_id from page;
  return jsonb_build_object('items',v_items,'next_cursor',case when v_last_id is null then null else
    jsonb_build_object('before_activity',v_last_activity,'before_id',v_last_id) end);
end
$$;


create or replace function public.minuta_message_provider_can_access_v162(p_conversation uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists(
    select 1 from public.message_conversations_v162 conversation
    join public.organization_memberships membership on membership.organization_id=conversation.organization_id
      and membership.user_id=auth.uid() and membership.active
    left join public.bookings booking on booking.id=conversation.primary_booking_id
    where conversation.id=p_conversation and case when conversation.conversation_kind='support' then
      membership.role in('owner','admin','specialist') and exists(
        select 1 from public.message_support_requests_v162 request
        join public.message_participants_v162 requester on requester.id=request.requester_participant_id
          and requester.conversation_id=request.conversation_id
        where request.conversation_id=conversation.id and requester.participant_kind='organization_user'
          and requester.user_id=auth.uid() and requester.active
      )
    else (
      membership.role in('owner','admin')
      or (membership.role='specialist' and (
        booking.performer_id=auth.uid() or exists(select 1 from public.message_participants_v162 participant
          where participant.conversation_id=conversation.id and participant.user_id=auth.uid() and participant.active)
      ))
    ) end
  );
$$;
create or replace function public.get_minuta_support_capability_v1()
returns jsonb language sql stable security definer set search_path to '' as $$
 select jsonb_build_object('enabled',exists(select 1 from public.message_support_agents_v162 where user_id=auth.uid() and active),'support_enabled',false);
$$;
create or replace function public.list_minuta_support_conversations_v1(
 p_before_activity timestamptz default null,p_before_id uuid default null,p_limit integer default 30,p_query text default ''
) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid:=auth.uid();v_role text;v_items jsonb;v_last_activity timestamptz;v_last_id uuid;
begin
 select support_role into v_role from public.message_support_agents_v162 where user_id=v_actor and active;
 if v_role is null then raise exception using errcode='42501',message='support_queue_denied'; end if;
 if coalesce(p_limit,0) not between 1 and 50 or ((p_before_activity is null)<>(p_before_id is null)) or char_length(coalesce(p_query,''))>80 then
  raise exception using errcode='22023',message='invalid_conversation_cursor';
 end if;
 with page as (
  select r.id request_id,r.state request_state,r.assigned_support_user_id,c.*,
   coalesce((select body from public.conversation_messages_v162 where conversation_id=c.id order by sequence desc limit 1),'') preview,
   greatest(c.next_sequence-coalesce((select receipt.last_read_sequence from public.message_read_receipts_v162 receipt
    join public.message_participants_v162 participant on participant.id=receipt.participant_id
    where receipt.conversation_id=c.id and participant.user_id=v_actor and participant.active limit 1),0),0) unread_count
  from public.message_support_requests_v162 r join public.message_conversations_v162 c on c.id=r.conversation_id
  where (r.assigned_support_user_id is null or r.assigned_support_user_id=v_actor or v_role='lead')
   and (p_before_activity is null or (c.last_activity_at,c.id)<(p_before_activity,p_before_id))
   and (btrim(coalesce(p_query,''))='' or r.id::text ilike '%'||p_query||'%' or c.subject ilike '%'||p_query||'%'
    or exists(select 1 from public.conversation_messages_v162 m where m.conversation_id=c.id and m.body ilike '%'||p_query||'%'))
  order by c.last_activity_at desc,c.id desc limit p_limit
 ) select coalesce(jsonb_agg(jsonb_build_object('conversation_id',id,'conversation_kind','support','support_request_id',request_id,
  'support_state',request_state,'title','Обращение '||left(request_id::text,8),
  'subtitle',case request_state when 'waiting_for_human' then 'Ожидает ответа' when 'assigned' then 'В работе' else 'Завершено' end,
  'preview',preview,'last_activity_at',last_activity_at,'unread_count',unread_count,'state',state,
  'can_send',state='open' and request_state='assigned' and (assigned_support_user_id=v_actor or v_role='lead')) order by last_activity_at desc,id desc),'[]'::jsonb),
  (array_agg(last_activity_at order by last_activity_at desc,id desc))[count(*)::integer],
  (array_agg(id order by last_activity_at desc,id desc))[count(*)::integer]
 into v_items,v_last_activity,v_last_id from page;
 return jsonb_build_object('items',v_items,'next_cursor',case when v_last_id is null then null else jsonb_build_object('before_activity',v_last_activity,'before_id',v_last_id) end);
end $$;
create or replace function public.claim_minuta_support_request_v1(p_support_request uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_actor uuid:=auth.uid();v_state text;v_receipt jsonb;v_hash text;
begin
 if v_actor is null or p_request_id is null or not exists(select 1 from public.message_support_agents_v162 where user_id=v_actor and active) then
  raise exception using errcode='42501',message='support_claim_denied';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('message-request:support:'||v_actor::text||':'||p_request_id::text,16001));
 v_hash:=encode(extensions.digest(convert_to(p_support_request::text,'UTF8'),'sha256'),'hex');
 v_receipt:=public.minuta_message_receipt_v162('support:'||v_actor::text,'claim_support',p_request_id,v_hash);
 if v_receipt is not null then return v_receipt; end if;
 select state into v_state from public.message_support_requests_v162 where id=p_support_request for update;
 if v_state is null or v_state not in('waiting_for_human','assigned') then raise exception using errcode='P0001',message='support_request_unavailable'; end if;
 return public.claim_minuta_support_request_v162(p_support_request,p_request_id);
end $$;
create or replace function public.mark_minuta_support_message_read_v1(p_conversation uuid,p_sequence bigint)
returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_actor uuid:=auth.uid();v_participant uuid;
begin
 if v_actor is null or not public.minuta_message_support_can_access_v162(p_conversation) then raise exception using errcode='42501',message='support_conversation_denied'; end if;
 insert into public.message_participants_v162(conversation_id,participant_kind,user_id,participant_role) values(p_conversation,'support_user',v_actor,'support') on conflict do nothing;
 select id into v_participant from public.message_participants_v162 where conversation_id=p_conversation and participant_kind='support_user' and user_id=v_actor and active;
 return public.minuta_mark_message_read_core_v162(p_conversation,v_participant,p_sequence);
end $$;
create or replace function public.resolve_minuta_support_request_v1(p_support_request uuid,p_request_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to '' as $$
declare v_actor uuid:=auth.uid();v_request public.message_support_requests_v162%rowtype;v_hash text;v_result jsonb;
begin
 if v_actor is null or p_request_id is null or not exists(select 1 from public.message_support_agents_v162 where user_id=v_actor and active) then raise exception using errcode='42501',message='support_resolve_denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended('message-request:support:'||v_actor::text||':'||p_request_id::text,16001));
 v_hash:=encode(extensions.digest(convert_to(p_support_request::text,'UTF8'),'sha256'),'hex');
 v_result:=public.minuta_message_receipt_v162('support:'||v_actor::text,'resolve_support_v1',p_request_id,v_hash);
 if v_result is not null then return v_result; end if;
 select * into v_request from public.message_support_requests_v162 where id=p_support_request for update;
 if not found or not public.minuta_message_support_can_access_v162(v_request.conversation_id) then raise exception using errcode='42501',message='support_resolve_denied'; end if;
 if v_request.state<>'assigned' then raise exception using errcode='P0001',message='support_request_unavailable'; end if;
 if not exists(select 1 from public.conversation_messages_v162 m join public.message_participants_v162 p on p.id=m.sender_participant_id
  where m.conversation_id=v_request.conversation_id and p.participant_kind='support_user' and m.message_kind='text') then raise exception using errcode='P0001',message='support_reply_required'; end if;
 update public.message_support_requests_v162 set state='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp() where id=p_support_request;
 update public.message_conversations_v162 set state='closed',last_activity_at=clock_timestamp() where id=v_request.conversation_id;
 insert into public.message_audit_events_v162(organization_id,conversation_id,actor_kind,actor_ref,event_type,details)
  values(v_request.organization_id,v_request.conversation_id,'support','support:'||v_actor::text,'support_request_resolved',jsonb_build_object('state','resolved'));
 v_result:=jsonb_build_object('support_request_id',p_support_request,'conversation_id',v_request.conversation_id,'state','resolved','replayed',false);
 insert into public.message_idempotency_receipts_v162 values('support:'||v_actor::text,'resolve_support_v1',p_request_id,v_hash,v_result,clock_timestamp());
 return v_result;
end $$;
revoke all on function public.get_minuta_support_capability_v1() from public,anon,authenticated,service_role;
revoke all on function public.list_minuta_support_conversations_v1(timestamptz,uuid,integer,text) from public,anon,authenticated,service_role;
revoke all on function public.claim_minuta_support_request_v1(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.mark_minuta_support_message_read_v1(uuid,bigint) from public,anon,authenticated,service_role;
revoke all on function public.resolve_minuta_support_request_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_support_capability_v1(),public.list_minuta_support_conversations_v1(timestamptz,uuid,integer,text),
 public.claim_minuta_support_request_v1(uuid,uuid),public.mark_minuta_support_message_read_v1(uuid,bigint),public.resolve_minuta_support_request_v1(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
