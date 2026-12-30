\set ON_ERROR_STOP on
-- UNNUMBERED CANDIDATE ROLLBACK.
-- Revokes only privileges recorded as newly added by forward.sql.
-- Earlier grants (for example, the production grantfix) are not revoked.
begin;
set local lock_timeout='5s';
set local statement_timeout='2min';

do $rollback$
declare
  v_state public.minuta_telegram_grant_install_state%rowtype;
  v_entry record;
  v_priv text;
begin
  if to_regclass('public.minuta_telegram_grant_install_state') is null then
    raise exception 'telegram_grant_not_installed';
  end if;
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
  select * into v_state from public.minuta_telegram_grant_install_state where installed for update;
  if exists(select 1 from pg_class relation
    cross join lateral aclexplode(coalesce(relation.relacl,acldefault('r',relation.relowner))) privilege
    where relation.oid in('public.client_telegram_subscriptions'::regclass,
        'public.telegram_notification_log'::regclass)
      and privilege.grantee in(0,'anon'::regrole::oid,'authenticated'::regrole::oid)) then
    raise exception 'telegram_grant_public_acl_drift';
  end if;
  if jsonb_typeof(v_state.added_privileges)<>'object'
     or not(v_state.added_privileges ? 'public.client_telegram_subscriptions')
     or not(v_state.added_privileges ? 'public.telegram_notification_log') then
    raise exception 'telegram_grant_state_invalid';
  end if;
  -- Validate the complete recorded set before issuing any REVOKE.
  for v_entry in
    select entry.key,entry.value from jsonb_each(v_state.added_privileges) entry
  loop
    if jsonb_typeof(v_entry.value)<>'array'
       or v_entry.key not in('public.client_telegram_subscriptions','public.telegram_notification_log') then
      raise exception 'telegram_grant_state_invalid';
    end if;
    if v_entry.key='public.client_telegram_subscriptions' then
      if exists(select 1 from jsonb_array_elements_text(v_entry.value) added
        where added not in('SELECT','INSERT','UPDATE')) then
        raise exception 'telegram_grant_state_invalid';
      end if;
    elsif exists(select 1 from jsonb_array_elements_text(v_entry.value) added
      where added not in('SELECT')) then
      raise exception 'telegram_grant_state_invalid';
    end if;
  end loop;
  for v_entry in
    select entry.key,entry.value from jsonb_each(v_state.added_privileges) entry
  loop
    for v_priv in select jsonb_array_elements_text(v_entry.value) loop
      if v_entry.key='public.client_telegram_subscriptions' then
        execute format('revoke %s on table public.client_telegram_subscriptions from service_role',v_priv);
      else
        execute format('revoke %s on table public.telegram_notification_log from service_role',v_priv);
      end if;
    end loop;
  end loop;
  execute 'drop table public.minuta_telegram_grant_install_state';
end
$rollback$;

notify pgrst,'reload schema';
commit;
