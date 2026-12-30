\set ON_ERROR_STOP on
-- Read-only verification on the target database. No rows from the Telegram
-- tables are selected; only catalog metadata and effective privileges.
begin read only;

select rolname,rolbypassrls,rolsuper
from pg_roles
where rolname in('service_role','anon','authenticated')
order by rolname;

select relation.relname,relation.relrowsecurity,
  has_table_privilege('service_role',relation.oid,'SELECT') as service_role_select,
  has_table_privilege('service_role',relation.oid,'INSERT') as service_role_insert,
  has_table_privilege('service_role',relation.oid,'UPDATE') as service_role_update,
  has_table_privilege('service_role',relation.oid,'DELETE') as service_role_delete,
  has_table_privilege('service_role',relation.oid,'TRUNCATE') as service_role_truncate,
  has_table_privilege('anon',relation.oid,'SELECT') as anon_select,
  has_table_privilege('authenticated',relation.oid,'SELECT') as authenticated_select
from pg_class relation
where relation.oid in('public.client_telegram_subscriptions'::regclass,
    'public.telegram_notification_log'::regclass)
order by relation.relname;

select relation.relname,
  case when privilege.grantee=0 then 'PUBLIC' else pg_get_userbyid(privilege.grantee) end as grantee,
  pg_get_userbyid(privilege.grantor) as grantor,
  privilege.privilege_type,
  privilege.is_grantable
from pg_class relation
cross join lateral aclexplode(coalesce(relation.relacl,acldefault('r',relation.relowner))) privilege
where relation.oid in('public.client_telegram_subscriptions'::regclass,
    'public.telegram_notification_log'::regclass)
order by relation.relname,grantee,privilege.privilege_type;

select relation.relname,relation.relrowsecurity,
  case when privilege.grantee=0 then 'PUBLIC' else pg_get_userbyid(privilege.grantee) end as grantee,
  privilege.privilege_type
from pg_class relation
cross join lateral aclexplode(coalesce(relation.relacl,acldefault('r',relation.relowner))) privilege
where relation.oid='public.minuta_telegram_grant_install_state'::regclass
order by grantee,privilege.privilege_type;

rollback;
