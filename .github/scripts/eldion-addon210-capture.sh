# Pinned source hook. Only the existing read_db function can connect.
[[ $PWD == "$RUNNER_TEMP" && -d source-config && ! -L source-config && -O source-config ]]
[[ $(umask) == 0077 && $GITHUB_EVENT_NAME == push && $GITHUB_REF == refs/heads/main && $GITHUB_RUN_ATTEMPT == 1 ]]
[[ $(type -t read_db) == function && -f private-diagnostics && ! -L private-diagnostics ]]
chmod 700 source-config
[[ $(stat -c %a source-config) == 700 ]]
invfile=source-config/inventory210
[[ ! -e "$invfile" && ! -L "$invfile" ]]
invtmp=$(mktemp -d "$RUNNER_TEMP/i210.XXXXXXXX")
invclean(){
 local code=$?
 trap - EXIT
 if [[ -d "$invtmp" && ! -L "$invtmp" && -O "$invtmp" ]];then
   rm -f -- "$invtmp/post" || code=1
   rmdir -- "$invtmp" || code=1
 else code=1;fi
 if [[ -e "$invfile" ]]; then
   if [[ -f "$invfile" && ! -L "$invfile" && -O "$invfile" ]];then rm -f -- "$invfile" || code=1;else code=1;fi
 fi
 [[ ! -e "$invtmp" && ! -L "$invtmp" && ! -e "$invfile" && ! -L "$invfile" ]] || code=1
 exit "$code"
}
trap invclean EXIT
inv210(){
 local out diag
 case "$1" in
   before) out=$invfile ;;
   after) out=$invtmp/post ;;
   *) return 1 ;;
 esac
 diag=$(stat -c '%d:%i:%s' private-diagnostics)
 [[ ! -e "$out" && ! -L "$out" ]]
 (set -C
 read_db psql -X -qAt -w -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate > "$out" <<'INV210'
-- Private comparison input only. Never emit results to logs or artifacts.
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '2s';
WITH ns AS (
 SELECT oid,nspowner,nspacl FROM pg_namespace
 WHERE nspname='minuta_offer_private'
), objects(kind,identity_text,owner_id,acl,acl_kind) AS (
 SELECT 'schema'::text,'minuta_offer_private'::text,nspowner,nspacl,'n'::"char" FROM ns
 UNION ALL
 SELECT 'routine:'::text||p.prokind::text,p.oid::regprocedure::text,p.proowner,p.proacl,'f'::"char"
 FROM pg_proc p JOIN ns ON ns.oid=p.pronamespace
 UNION ALL
 SELECT 'relation:'||c.relkind::text,c.oid::regclass::text,c.relowner,c.relacl,
        (CASE WHEN c.relkind='S' THEN 's' ELSE 'r' END)::"char"
 FROM pg_class c JOIN ns ON ns.oid=c.relnamespace WHERE c.relkind IN ('r','p','S','v','m','f')
), normalized AS (
 SELECT kind,identity_text,pg_get_userbyid(owner_id) AS owner_name,acl IS NULL AS implicit_acl,
   CASE WHEN kind LIKE 'routine:%' THEN acl::text END AS ordered_proacl,
   (SELECT coalesce(jsonb_agg(jsonb_build_array(pg_get_userbyid(a.grantor),
       CASE WHEN a.grantee=0 THEN NULL ELSE pg_get_userbyid(a.grantee) END,
       a.privilege_type,a.is_grantable) ORDER BY pg_get_userbyid(a.grantor)::text COLLATE "C",
       (CASE WHEN a.grantee=0 THEN NULL ELSE pg_get_userbyid(a.grantee)::text END) COLLATE "C" NULLS FIRST,
       a.privilege_type COLLATE "C",a.is_grantable),'[]'::jsonb)
    FROM aclexplode(coalesce(acl,acldefault(acl_kind,owner_id))) a) AS entries
 FROM objects
), target AS (
 SELECT p.proowner,p.proacl FROM pg_proc p JOIN ns ON ns.oid=p.pronamespace
 WHERE p.oid=to_regprocedure('minuta_offer_private.interval_allowed(text,uuid,uuid,date,time,integer,uuid[])')
)
SELECT jsonb_build_object(
 'format','private210-v1',
 'schema_owner_postgres',pg_get_userbyid(ns.nspowner)='postgres',
 'postgres_usage',has_schema_privilege('postgres',ns.oid,'USAGE'),
 'postgres_create',has_schema_privilege('postgres',ns.oid,'CREATE'),
 'target_owner_postgres',pg_get_userbyid(target.proowner)='postgres',
 'target_acl_pin',coalesce(encode(sha256(convert_to(target.proacl::text,'UTF8')),'hex')=
   'c027e95beca64045f15d2075c66162eeeeb192e6756be61c73f91c7ce14dd4f3',false),
 'inventory',(SELECT jsonb_agg(to_jsonb(n) ORDER BY kind COLLATE "C",identity_text COLLATE "C") FROM normalized n)
)::text
FROM ns CROSS JOIN target;
ROLLBACK;
INV210
 )
 [[ $(stat -c '%d:%i:%s' private-diagnostics) == "$diag" ]]
 [[ -f "$out" && ! -L "$out" && -O "$out" && $(stat -c '%a:%h' "$out") == 600:1 ]]
 [[ $(wc -l < "$out") == 1 && $(wc -c < "$out") -le 1048576 ]]
 if [[ $1 == after ]];then cmp -s "$invfile" "$out";fi
}
inv210 before
