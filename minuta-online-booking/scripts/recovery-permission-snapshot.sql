BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;

WITH scoped_schemas AS (
  SELECT oid, nspname, nspowner, nspacl
  FROM pg_namespace
  WHERE nspname IN ('public', 'auth', 'storage')
), objects AS (
  SELECT 'database' AS kind, '<database>' AS object_name, datdba AS owner,
         datacl AS acl, acldefault('d', datdba) AS default_acl, NULL::jsonb AS flags
  FROM pg_database WHERE datname = current_database()
  UNION ALL
  SELECT 'schemas', nspname::text, nspowner, nspacl, acldefault('n', nspowner), NULL
  FROM scoped_schemas
  UNION ALL
  SELECT CASE WHEN c.relkind = 'S' THEN 'sequences' ELSE 'relations' END,
         format('%I.%I', n.nspname, c.relname), c.relowner, c.relacl,
         acldefault(CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END::"char", c.relowner),
         jsonb_build_array(c.relkind, c.relrowsecurity, c.relforcerowsecurity)
  FROM pg_class c JOIN scoped_schemas n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
  UNION ALL
  SELECT 'columns', format('%I.%I.%I', n.nspname, c.relname, a.attname),
         c.relowner, a.attacl, '{}'::aclitem[], NULL
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
  JOIN scoped_schemas n ON n.oid = c.relnamespace
  WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
  UNION ALL
  SELECT 'routines', format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)),
         p.proowner, p.proacl, acldefault('f', p.proowner),
         jsonb_build_array(p.prokind, p.prosecdef)
  FROM pg_proc p JOIN scoped_schemas n ON n.oid = p.pronamespace
  UNION ALL
  SELECT 'default grants', format('%I/%s/%s', pg_get_userbyid(d.defaclrole),
         coalesce(n.nspname, '<global>'), d.defaclobjtype),
         d.defaclrole, d.defaclacl, '{}'::aclitem[], NULL
  FROM pg_default_acl d LEFT JOIN scoped_schemas n ON n.oid = d.defaclnamespace
  WHERE d.defaclnamespace = 0 OR n.oid IS NOT NULL
), entries AS (
  SELECT kind, object_name AS key, jsonb_build_object(
    'owner', pg_get_userbyid(owner), 'explicit_acl', acl IS NOT NULL, 'flags', flags,
    'grants', coalesce((
      SELECT jsonb_agg(grant_entry ORDER BY grant_entry)
      FROM (
        SELECT jsonb_build_array(pg_get_userbyid(grantor),
                 CASE WHEN grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(grantee) END,
                 privilege_type, is_grantable) AS grant_entry
        FROM aclexplode(coalesce(acl, default_acl))
      ) grants
    ), '[]'::jsonb)) AS value
  FROM objects
  UNION ALL
  SELECT 'roles', rolname::text, jsonb_build_array(rolcanlogin, rolsuper, rolinherit,
    rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolconnlimit)
  FROM pg_roles
  UNION ALL
  SELECT 'memberships', format('%I/%I/%I', pg_get_userbyid(roleid),
    pg_get_userbyid(member), pg_get_userbyid(grantor)),
    jsonb_build_array(admin_option, inherit_option, set_option)
  FROM pg_auth_members
  UNION ALL
  SELECT 'RLS', format('%I.%I.%I', schemaname, tablename, policyname),
    jsonb_build_array(permissive, roles, cmd, md5(qual), md5(with_check))
  FROM pg_policies
  WHERE schemaname IN ('public', 'auth', 'storage')
), grouped AS (
  SELECT kind, count(*) AS entries, jsonb_object_agg(key, value) AS snapshot,
         jsonb_agg(jsonb_build_array(key, value) ORDER BY key COLLATE "C", value) AS records
  FROM entries
  GROUP BY kind
)
SELECT jsonb_build_object(
  'format', 1,
  'read_only', current_setting('transaction_read_only') = 'on',
  'captured_at', transaction_timestamp(),
  'groups', jsonb_object_agg(kind, jsonb_build_object(
    'entries', entries, 'digest', md5(snapshot::text), 'records', records)))
FROM grouped;

ROLLBACK;
