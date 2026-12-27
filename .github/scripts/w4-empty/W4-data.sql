\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL row_security = off;
SET LOCAL timezone = 'UTC';
SET LOCAL datestyle = 'ISO, YMD';
SET LOCAL intervalstyle = 'postgres';
SET LOCAL bytea_output = 'hex';
SET LOCAL extra_float_digits = 3;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SELECT current_database() = 'eldion_rehearsal'
 AND (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
 AND NOT EXISTS (SELECT FROM pg_stat_activity WHERE datid = (SELECT oid FROM pg_database WHERE datname=current_database()) AND pid <> pg_backend_pid())
 AND NOT EXISTS (SELECT FROM pg_prepared_xacts WHERE database=current_database())
 AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind='f') AS w4_safe
\gset
\if :w4_safe
\else
\quit 78
\endif
SELECT 'W4_DATA_BEGIN_V1';
-- Lock every stored user relation in the same read-only snapshot. Parent tables
-- are included; ONLY prevents counting partition rows more than once.
SELECT format('LOCK TABLE ONLY %I.%I IN ACCESS SHARE MODE;', n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p')
ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C"
\gexec
SELECT format('SELECT %L;', 'T|' || jsonb_build_array(n.nspname,c.relname,c.relkind,pg_get_userbyid(c.relowner),c.relacl,c.relrowsecurity,c.relforcerowsecurity,c.reloptions,
 (SELECT jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,a.attisdropped,a.attacl,a.attcollation,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
 FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0))::text)
 || E'\n' || format('COPY (SELECT ''R'',encode(record_send(t),''hex'') FROM ONLY %I.%I t ORDER BY record_send(t)) TO STDOUT;',n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','m')
ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C"
\gexec
SELECT format('SELECT %L;', 'S|' || jsonb_build_array(n.nspname,c.relname,pg_get_userbyid(c.relowner),c.relacl,to_jsonb(s)-'seqrelid')::text)
 || E'\n' || format('COPY (SELECT ''V'',last_value,is_called FROM %I.%I) TO STDOUT;',n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_sequence s ON s.seqrelid=c.oid
WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind='S'
ORDER BY n.nspname COLLATE "C",c.relname COLLATE "C"
\gexec
-- Large objects are stored outside user schemas; preserve contents and ACLs too.
COPY (SELECT 'L',oid,lomowner,lomacl::text FROM pg_largeobject_metadata ORDER BY oid) TO STDOUT;
COPY (SELECT 'B',loid,pageno,encode(data,'hex') FROM pg_largeobject ORDER BY loid,pageno) TO STDOUT;
SELECT 'W4_DATA_END_V1';
ROLLBACK;
