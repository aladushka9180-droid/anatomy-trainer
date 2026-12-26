begin;

set local search_path = public, extensions, pg_catalog;

do $$
begin
  if to_regprocedure('public.bootstrap_client_identity_session_from_booking(uuid,text)') is null then
    raise exception using errcode='P0001',message='v232_requires_v231';
  end if;
end $$;

alter table public.client_accounts
  add column if not exists vk_user_id text;

do $$
begin
  if not exists(
    select 1 from pg_constraint
    where conname='client_accounts_vk_user_id_check'
      and conrelid='public.client_accounts'::regclass
  ) then
    alter table public.client_accounts
      add constraint client_accounts_vk_user_id_check
      check (vk_user_id is null or vk_user_id ~ '^[0-9]{1,20}$');
  end if;
end $$;

create unique index if not exists client_accounts_vk_user_id_uidx
  on public.client_accounts (vk_user_id)
  where vk_user_id is not null;

-- A profile can be linked to either a Telegram identity (auth_user_id) or a
-- VK ID identity, never both, so the booking-link flow must refuse accounts
-- that already carry a VK link.
create or replace function public.bootstrap_client_identity_session_from_booking(
  p_manage_token uuid,
  p_device_name text default null
)
returns table(session_token text,session_expires_at timestamptz,error_code text)
language plpgsql
security definer
set search_path to 'pg_catalog','extensions'
as $$
declare
  v_user_id uuid:=auth.uid();
  v_account_id uuid;
  v_booking_account_id uuid;
  v_target_auth_user_id uuid;
  v_target_vk_user_id text;
  v_session_token text;
  v_session_expires_at timestamptz:=now()+interval '90 days';
begin
  if v_user_id is null then
    raise exception using errcode='42501',message='client_social_auth_required';
  end if;
  if p_manage_token is null then
    return query select null::text,null::timestamptz,'booking_unavailable'::text;
    return;
  end if;
  if p_device_name is not null and char_length(btrim(p_device_name)) not between 1 and 120 then
    return query select null::text,null::timestamptz,'invalid_access'::text;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('client-auth:'||v_user_id::text,0));
  select account.id into v_account_id
  from public.client_accounts account
  where account.auth_user_id=v_user_id
  for update;

  if v_account_id is not null then
    v_session_token:=encode(gen_random_bytes(32),'hex');
    insert into public.client_device_sessions(client_account_id,token_hash,device_name,expires_at)
    values(
      v_account_id,
      encode(digest(v_session_token,'sha256'),'hex'),
      nullif(btrim(p_device_name),''),
      v_session_expires_at
    );
    return query select v_session_token,v_session_expires_at,null::text;
    return;
  end if;

  select booking.client_account_id into v_booking_account_id
  from public.bookings booking
  where booking.manage_token=p_manage_token;
  if v_booking_account_id is null then
    return query select null::text,null::timestamptz,'booking_unavailable'::text;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('client-account-id:'||v_booking_account_id::text,0));
  select account.auth_user_id,account.vk_user_id into v_target_auth_user_id,v_target_vk_user_id
  from public.client_accounts account
  where account.id=v_booking_account_id
  for update;
  if v_target_auth_user_id is not null and v_target_auth_user_id<>v_user_id then
    return query select null::text,null::timestamptz,'client_identity_conflict'::text;
    return;
  end if;
  if v_target_vk_user_id is not null then
    return query select null::text,null::timestamptz,'client_identity_conflict'::text;
    return;
  end if;

  select account.id into v_account_id
  from public.client_accounts account
  where account.auth_user_id=v_user_id
  for update;
  if v_account_id is not null and v_account_id<>v_booking_account_id then
    return query select null::text,null::timestamptz,'client_identity_conflict'::text;
    return;
  end if;

  update public.client_accounts
  set auth_user_id=v_user_id,updated_at=now()
  where id=v_booking_account_id and auth_user_id is null;

  v_session_token:=encode(gen_random_bytes(32),'hex');
  insert into public.client_device_sessions(client_account_id,token_hash,device_name,expires_at)
  values(
    v_booking_account_id,
    encode(digest(v_session_token,'sha256'),'hex'),
    nullif(btrim(p_device_name),''),
    v_session_expires_at
  );
  return query select v_session_token,v_session_expires_at,null::text;
end;
$$;

-- VK ID login: the edge function exchanges the PKCE code with VK ID and calls
-- this function with the service role. The first successful login must carry
-- a booking manage link; later logins open the linked account directly.
create or replace function public.bootstrap_client_vk_session(
  p_vk_user_id text,
  p_manage_token uuid default null,
  p_device_name text default null
)
returns table(session_token text,session_expires_at timestamptz,error_code text)
language plpgsql
security definer
set search_path to 'pg_catalog','extensions'
as $$
declare
  v_account_id uuid;
  v_booking_account_id uuid;
  v_target_auth_user_id uuid;
  v_target_vk_user_id text;
  v_session_token text;
  v_session_expires_at timestamptz:=now()+interval '90 days';
begin
  if p_vk_user_id is null or p_vk_user_id !~ '^[0-9]{1,20}$' then
    return query select null::text,null::timestamptz,'invalid_access'::text;
    return;
  end if;
  if p_device_name is not null and char_length(btrim(p_device_name)) not between 1 and 120 then
    return query select null::text,null::timestamptz,'invalid_access'::text;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('client-vk:'||p_vk_user_id,0));
  select account.id into v_account_id
  from public.client_accounts account
  where account.vk_user_id=p_vk_user_id
  for update;

  if v_account_id is not null then
    v_session_token:=encode(gen_random_bytes(32),'hex');
    insert into public.client_device_sessions(client_account_id,token_hash,device_name,expires_at)
    values(
      v_account_id,
      encode(digest(v_session_token,'sha256'),'hex'),
      nullif(btrim(p_device_name),''),
      v_session_expires_at
    );
    return query select v_session_token,v_session_expires_at,null::text;
    return;
  end if;

  if p_manage_token is null then
    return query select null::text,null::timestamptz,'client_identity_not_linked'::text;
    return;
  end if;

  select booking.client_account_id into v_booking_account_id
  from public.bookings booking
  where booking.manage_token=p_manage_token;
  if v_booking_account_id is null then
    return query select null::text,null::timestamptz,'booking_unavailable'::text;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('client-account-id:'||v_booking_account_id::text,0));
  select account.auth_user_id,account.vk_user_id into v_target_auth_user_id,v_target_vk_user_id
  from public.client_accounts account
  where account.id=v_booking_account_id
  for update;
  if v_target_auth_user_id is not null then
    return query select null::text,null::timestamptz,'client_identity_conflict'::text;
    return;
  end if;
  if v_target_vk_user_id is not null and v_target_vk_user_id<>p_vk_user_id then
    return query select null::text,null::timestamptz,'client_identity_conflict'::text;
    return;
  end if;

  select account.id into v_account_id
  from public.client_accounts account
  where account.vk_user_id=p_vk_user_id
  for update;
  if v_account_id is not null and v_account_id<>v_booking_account_id then
    return query select null::text,null::timestamptz,'client_identity_conflict'::text;
    return;
  end if;

  update public.client_accounts
  set vk_user_id=p_vk_user_id,updated_at=now()
  where id=v_booking_account_id and vk_user_id is null;

  v_session_token:=encode(gen_random_bytes(32),'hex');
  insert into public.client_device_sessions(client_account_id,token_hash,device_name,expires_at)
  values(
    v_booking_account_id,
    encode(digest(v_session_token,'sha256'),'hex'),
    nullif(btrim(p_device_name),''),
    v_session_expires_at
  );
  return query select v_session_token,v_session_expires_at,null::text;
end;
$$;

revoke all on function public.bootstrap_client_identity_session_from_booking(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.bootstrap_client_identity_session_from_booking(uuid,text) to authenticated;

revoke all on function public.bootstrap_client_vk_session(text,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.bootstrap_client_vk_session(text,uuid,text) to service_role;

commit;
