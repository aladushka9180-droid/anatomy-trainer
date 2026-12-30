\set ON_ERROR_STOP on
-- UNNUMBERED CANDIDATE. Release owner assigns the migration number separately.
-- Closes the repository gap: production had manual service_role grants on
-- Telegram tables, but no committed migration records them. This script grants
-- only what the Telegram edge function uses and records only newly added bits.
begin;
set local lock_timeout='5s';
set local statement_timeout='2min';

do $guard$
begin
  if to_regclass('public.client_telegram_subscriptions') is null
     or to_regclass('public.telegram_notification_log') is null then
    raise exception 'telegram_grant_requires_telegram_tables';
  end if;
  if not exists(select 1 from pg_roles where rolname='service_role')
     or not exists(select 1 from pg_roles where rolname='anon')
     or not exists(select 1 from pg_roles where rolname='authenticated') then
    raise exception 'telegram_grant_requires_roles';
  end if;
  if not exists(select 1 from pg_roles where rolname='service_role' and rolbypassrls) then
    raise exception 'telegram_grant_requires_service_role_bypassrls';
  end if;
  if exists(select 1 from pg_class relation
    where relation.oid in('public.client_telegram_subscriptions'::regclass,
      'public.telegram_notification_log'::regclass)
      and not relation.relrowsecurity) then
    raise exception 'telegram_grant_requires_rls';
  end if;
  if exists(select 1 from pg_class relation
    cross join lateral aclexplode(coalesce(relation.relacl,acldefault('r',relation.relowner))) privilege
    where relation.oid in('public.client_telegram_subscriptions'::regclass,
        'public.telegram_notification_log'::regclass)
      and privilege.grantee in(0,'anon'::regrole::oid,'authenticated'::regrole::oid)) then
    raise exception 'telegram_grant_public_acl_drift';
  end if;
  if to_regclass('public.minuta_telegram_grant_install_state') is not null then
    if exists(select 1 from pg_class relation
      cross join lateral aclexplode(coalesce(relation.relacl,acldefault('r',relation.relowner))) privilege
      where relation.oid='public.minuta_telegram_grant_install_state'::regclass
        and privilege.grantee<>relation.relowner) then
      raise exception 'telegram_grant_state_acl_drift';
    end if;
    if (select count(*) from public.minuta_telegram_grant_install_state)<>1
       or not exists(select 1 from public.minuta_telegram_grant_install_state where installed) then
      raise exception 'telegram_grant_state_invalid';
    end if;
    if not has_table_privilege('service_role','public.client_telegram_subscriptions','SELECT')
       or not has_table_privilege('service_role','public.client_telegram_subscriptions','INSERT')
       or not has_table_privilege('service_role','public.client_telegram_subscriptions','UPDATE')
       or not has_table_privilege('service_role','public.telegram_notification_log','SELECT') then
      raise exception 'telegram_grant_install_state_drift';
    end if;
    if exists(select 1 from public.minuta_telegram_grant_install_state state
      where jsonb_typeof(state.added_privileges)<>'object'
        or not(state.added_privileges ? 'public.client_telegram_subscriptions')
        or not(state.added_privileges ? 'public.telegram_notification_log')) then
      raise exception 'telegram_grant_state_invalid';
    end if;
    if exists(
      select 1 from public.minuta_telegram_grant_install_state state
      cross join lateral jsonb_each(state.added_privileges) entry
      where jsonb_typeof(entry.value)<>'array'
        or entry.key not in('public.client_telegram_subscriptions','public.telegram_notification_log')
        or(entry.key='public.client_telegram_subscriptions' and exists(
          select 1 from jsonb_array_elements_text(entry.value) added
          where added not in('SELECT','INSERT','UPDATE')))
        or(entry.key='public.telegram_notification_log' and exists(
          select 1 from jsonb_array_elements_text(entry.value) added
          where added not in('SELECT')))
    ) then
      raise exception 'telegram_grant_state_invalid';
    end if;
  end if;
end
$guard$;

create table if not exists public.minuta_telegram_grant_install_state(
  installed boolean primary key default true check(installed),
  added_privileges jsonb not null check(jsonb_typeof(added_privileges)='object')
);
alter table public.minuta_telegram_grant_install_state enable row level security;
revoke all on table public.minuta_telegram_grant_install_state
  from public,anon,authenticated,service_role;

do $install$
declare
  v_sub text[]:=array[]::text[];
  v_log text[]:=array[]::text[];
begin
  if exists(select 1 from public.minuta_telegram_grant_install_state state where state.installed) then
    raise notice 'telegram_grant_already_installed';
    return;
  end if;
  if not has_table_privilege('service_role','public.client_telegram_subscriptions','SELECT') then
    execute 'grant select on table public.client_telegram_subscriptions to service_role';
    v_sub:=array_append(v_sub,'SELECT');
  end if;
  if not has_table_privilege('service_role','public.client_telegram_subscriptions','INSERT') then
    execute 'grant insert on table public.client_telegram_subscriptions to service_role';
    v_sub:=array_append(v_sub,'INSERT');
  end if;
  if not has_table_privilege('service_role','public.client_telegram_subscriptions','UPDATE') then
    execute 'grant update on table public.client_telegram_subscriptions to service_role';
    v_sub:=array_append(v_sub,'UPDATE');
  end if;
  if not has_table_privilege('service_role','public.telegram_notification_log','SELECT') then
    execute 'grant select on table public.telegram_notification_log to service_role';
    v_log:=array_append(v_log,'SELECT');
  end if;
  insert into public.minuta_telegram_grant_install_state(installed,added_privileges)
  values(true,jsonb_build_object(
    'public.client_telegram_subscriptions',to_jsonb(v_sub),
    'public.telegram_notification_log',to_jsonb(v_log)
  ));
end
$install$;

do $verify$
begin
  if not has_table_privilege('service_role','public.client_telegram_subscriptions','SELECT')
     or not has_table_privilege('service_role','public.client_telegram_subscriptions','INSERT')
     or not has_table_privilege('service_role','public.client_telegram_subscriptions','UPDATE')
     or not has_table_privilege('service_role','public.telegram_notification_log','SELECT') then
    raise exception 'telegram_grant_install_verification_failed';
  end if;
  if (select count(*) from public.minuta_telegram_grant_install_state state where state.installed)<>1 then
    raise exception 'telegram_grant_install_verification_failed';
  end if;
  if exists(select 1 from pg_class relation
    cross join lateral aclexplode(coalesce(relation.relacl,acldefault('r',relation.relowner))) privilege
    where relation.oid in('public.client_telegram_subscriptions'::regclass,
        'public.telegram_notification_log'::regclass,
        'public.minuta_telegram_grant_install_state'::regclass)
      and privilege.grantee in(0,'anon'::regrole::oid,'authenticated'::regrole::oid)) then
    raise exception 'telegram_grant_install_verification_failed';
  end if;
  if exists(select 1 from pg_class relation
    cross join lateral aclexplode(coalesce(relation.relacl,acldefault('r',relation.relowner))) privilege
    where relation.oid='public.minuta_telegram_grant_install_state'::regclass
      and privilege.grantee<>relation.relowner) then
    raise exception 'telegram_grant_install_verification_failed';
  end if;
  if exists(
    select 1 from public.minuta_telegram_grant_install_state state
    cross join lateral jsonb_each(state.added_privileges) entry
    cross join lateral jsonb_array_elements_text(entry.value) added
    where not (
      (entry.key='public.client_telegram_subscriptions'
        and has_table_privilege('service_role','public.client_telegram_subscriptions',added))
      or(entry.key='public.telegram_notification_log'
        and has_table_privilege('service_role','public.telegram_notification_log',added))
    )
  ) then
    raise exception 'telegram_grant_install_verification_failed';
  end if;
end
$verify$;

notify pgrst,'reload schema';
commit;
