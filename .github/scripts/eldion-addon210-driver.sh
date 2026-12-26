set +x
set -euo pipefail
umask 077
addon210_backup="$BACKUP_ENCRYPTION_PASSWORD"
export -n addon210_backup
unset BACKUP_ENCRYPTION_PASSWORD
test -n "$addon210_backup"
test "$#" = 0
[[ "$ADDON210_CONTAINER_OWNER" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$ ]]
test "$ADDON210_CONTAINER_NAME" = "eldion-addon210-$ADDON210_CONTAINER_OWNER"
test "${HOME%/*}" = "${RUNNER_TEMP%/*}"
test "${ADDON210_INPUT_DIR%/*}" = "${RUNNER_TEMP%/*}"
test "$HOME" != "$ADDON210_INPUT_DIR"
test "$RUNNER_TEMP" != "$ADDON210_INPUT_DIR"
test -z "${K210+x}${M210+x}${ADDON210_METADATA_TOKEN+x}${PGHOST+x}${PGPORT+x}${PGSERVICE+x}${PGPASSWORD+x}${PGOPTIONS+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}${GH_TOKEN+x}${GITHUB_TOKEN+x}${DOCKER_HOST+x}${DOCKER_CONTEXT+x}"
cd "$RUNNER_TEMP"
test -f "$ADDON210_SOURCE_TEMP/sealed/SHA256SUMS"
test "$(wc -l < "$ADDON210_SOURCE_TEMP/sealed/SHA256SUMS")" = 4
(cd "$ADDON210_SOURCE_TEMP/sealed"; sha256sum --strict -c SHA256SUMS >/dev/null)
cat > "$RUNNER_TEMP/helper.sh" <<'ADDON210_EXACT_HELPER'
set -euo pipefail
umask 077
password="$BACKUP_ENCRYPTION_PASSWORD"
export -n password
unset BACKUP_ENCRYPTION_PASSWORD
img=supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8
start_cluster(){
  test -z "$(docker --host unix:///var/run/docker.sock ps -aq --filter name=^/${db}$)"
  POSTGRES_PASSWORD="$(openssl rand -hex 28)" docker --host unix:///var/run/docker.sock run -d --name "$db" --label "eldion.addon210.owner=$ADDON210_CONTAINER_OWNER" --log-driver=none --network none --no-healthcheck --pids-limit 256 \
    --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=1073741824 -e POSTGRES_PASSWORD "$img" postgres \
    -c shared_preload_libraries=pg_cron,pg_net -c max_worker_processes=0 \
    -c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null
  created_id="$(docker --host unix:///var/run/docker.sock inspect --type container -f '{{.Id}}' "$db")"
  [[ "$created_id" =~ ^[0-9a-f]{64}$ ]]
  printf '%s\n' "$created_id" >> "$ADDON210_ID_LOG"
  db="$created_id"
  env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-addon210-mounts.py" --container "$db" "$ADDON210_IMAGE_PROOF" "$ADDON210_CONTAINER_OWNER" "$ADDON210_CONTAINER_NAME" > "$RUNNER_TEMP/pre-restore-mounts.out" 2> "$RUNNER_TEMP/pre-restore-mounts.err"
  test ! -s "$RUNNER_TEMP/pre-restore-mounts.err"
  test "$(cat "$RUNNER_TEMP/pre-restore-mounts.out")" = ADDON210_PRE_RESTORE_MOUNTS_OK
  test "$(docker --host unix:///var/run/docker.sock inspect -f '{{.HostConfig.NetworkMode}}' "$db")" = none
  test "$(docker --host unix:///var/run/docker.sock inspect -f '{{len .HostConfig.PortBindings}}' "$db")" = 0
  for i in $(seq 1 60); do
    if docker --host unix:///var/run/docker.sock exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  test "$(docker --host unix:///var/run/docker.sock exec -i "$db" env -i PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin HOME=/tmp psql -X -qAt -w -h /var/run/postgresql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -c "begin read only; select current_setting('data_directory')='/var/lib/postgresql/data' and inet_server_addr() is null and current_setting('max_worker_processes')='0' and current_setting('cron.launch_active_jobs')='off'; rollback;" < /dev/null)" = t
  docker --host unix:///var/run/docker.sock exec "$db" env -i PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin HOME=/tmp createdb -w -h /var/run/postgresql -U postgres -T template0 eldion_rehearsal
}
sql(){ docker --host unix:///var/run/docker.sock exec -i "$db" env -i PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin HOME=/tmp psql -X -qAt -w -h /var/run/postgresql -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -U supabase_admin -d eldion_rehearsal "$@"; }
render(){
  # The same pinned PostgreSQL 17 clone renders stdin; no untracked sidecar.
  docker --host unix:///var/run/docker.sock exec "$db" pg_restore --version | grep -Eq '^pg_restore \(PostgreSQL\) 17\.'
  docker --host unix:///var/run/docker.sock exec -i "$db" pg_restore --exit-on-error "$@"
}
db="$ADDON210_CONTAINER_NAME"
cd "$RUNNER_TEMP"
private="$(mktemp -d "$RUNNER_TEMP/acl.XXXXXXXX")"
cd "$private"
test -z "$(docker --host unix:///var/run/docker.sock ps -aq --filter name=^/${db}$)"
cleanup(){ :; }
# Independent supervisor owns full-ID/label and private-tree cleanup.
trap cleanup EXIT
stage=decrypt
trap 'printf "Stopped at %s. Sensitive output suppressed.\n" "$stage" >&2' ERR
test -n "$password"
decrypt(){ gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 --decrypt "$ADDON210_SOURCE_TEMP/sealed/$1.gpg" 3< <(printf '%s\n' "$password") 2>/dev/null; }
decrypt database.dump > local.dump
decrypt access.json > target.json
mkdir -m 700 "$RUNNER_TEMP/source-config"
decrypt configuration.tgz | tar -xzOf - source-config/v204-rights > "$RUNNER_TEMP/source-config/v204-rights"
decrypt configuration.tgz | tar -xzOf - source-config/series197-settings > "$RUNNER_TEMP/source-config/series197-settings"
# Additional private source member. Never use this as clone-side evidence.
(set -C; decrypt configuration.tgz | tar -xzOf - source-config/inventory210 > "$private/inventory210-source.json" 2> "$private/inventory210-source.err")
test ! -s "$private/inventory210-source.err"
unset password
stage=bootstrap
cat > roles.sql <<'ROLES'
begin read only;
select jsonb_build_object(
 'roles',(select jsonb_agg(jsonb_build_array(rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls) order by rolname) from pg_roles where rolname !~ '^pg_'),
 'memberships',(select jsonb_agg(jsonb_build_array(pg_get_userbyid(roleid),pg_get_userbyid(member),pg_get_userbyid(grantor),admin_option,inherit_option,set_option)) from pg_auth_members),
 'db',(select jsonb_build_array(datname,pg_get_userbyid(datdba),datacl) from pg_database where datname=current_database()),
 'defaults',(select jsonb_agg(jsonb_build_array(pg_get_userbyid(defaclrole),defaclnamespace::regnamespace::text,defaclobjtype,defaclacl)) from pg_default_acl),
 'routines',(select jsonb_agg(jsonb_build_array(oid::regprocedure::text,pg_get_userbyid(proowner),proacl)) from pg_proc where pronamespace in ('public'::regnamespace,'storage'::regnamespace)),
 'relations',(select jsonb_agg(jsonb_build_array(oid::regclass::text,pg_get_userbyid(relowner),relacl)) from pg_class where relnamespace in ('public'::regnamespace,'storage'::regnamespace) and relkind in ('r','p','S','v','m')));
rollback;
ROLES
cat > prepare.py <<'PY'
import json, re
from pathlib import Path
src, init = [json.loads(Path(f+'.json').read_text()) for f in ('target','initial')]
def ident(x):
    assert re.fullmatch('[a-z_][a-z0-9_]{0,62}',x)
    return '"'+x+'"'
def boolean(x):
    assert type(x) is bool
    return str(x).lower()
def index(d):
    return {name:vals for name,*vals in d['roles']}
roles,base=index(src),index(init)
assert base.keys()<=roles.keys()
assert all(roles[n]==base[n] for n in base)
print("BEGIN;\nDO $$ BEGIN IF current_database() <> 'eldion_rehearsal' OR current_setting('cron.launch_active_jobs') <> 'off' THEN RAISE EXCEPTION 'isolation guard'; END IF; END $$;")
for n in sorted(roles.keys()-base.keys()):
    flags=roles[n]
    assert n in ('cli_login_postgres','supabase_functions_admin','supabase_realtime_admin')
    assert all(type(f) is bool for f in flags) and len(flags)==7
    assert not any(flags[i] for i in [0,3,5,6])
    assert not flags[2] or n=='supabase_functions_admin'
    clauses=' '.join(('' if flags[i] else 'NO')+opt for i,opt in [(1,'INHERIT'),(2,'CREATEROLE'),(4,'LOGIN')])
    print(f'CREATE ROLE {ident(n)} {clauses} PASSWORD NULL;')
assert all(m in src['memberships'] for m in init['memberships'])
for m in src['memberships']:
    if m in init['memberships']: continue
    r,u,g,a,i,s=m
    assert r in roles and u in roles and g=='supabase_admin' and a is False
    assert (u=='supabase_realtime_admin' and r in ('anon','authenticated','service_role')) or (r,u) in [('postgres','cli_login_postgres'),('supabase_functions_admin','postgres')]
    print(f'GRANT {ident(r)} TO {ident(u)} WITH ADMIN {boolean(a)}, INHERIT {boolean(i)}, SET {boolean(s)} GRANTED BY {ident(g)};')
_,owner,acl=src['db']
assert owner==init['db'][1]=='postgres'
if acl is not None:
    assert init['db'][2] is None
    print('REVOKE ALL ON DATABASE eldion_rehearsal FROM PUBLIC, postgres;')
    for item in acl:
        hit=re.fullmatch(r'([a-z0-9_]*)=([CTc*]+)/postgres',item)
        assert hit
        to,privs=hit.groups()
        assert to in roles or to==''
        for p,grant in re.findall(r'([CTc])(\*?)',privs):
            word={'C':'CREATE','T':'TEMPORARY','c':'CONNECT'}[p]
            print('GRANT '+word+' ON DATABASE eldion_rehearsal TO '+(ident(to) if to else 'PUBLIC')+(' WITH GRANT OPTION' if grant else '')+';')
print('COMMIT;')
PY
cat > compare.py <<'PY'
from pathlib import Path
from collections import Counter
import json
a,b=[json.loads(Path(f+'.json').read_text()) for f in ('target','result')]
assert set(a)==set(b)=={'roles','memberships','db','routines','relations','defaults'}
assert b['db'][0]=='eldion_rehearsal'
def rows(d,k):
    data=[d[k][1:]] if k=='db' else d[k]
    assert data
    result=[]
    for row in data:
        if k not in ('roles','memberships') and row[-1] is not None:
            row=row[:-1]+[sorted(row[-1])]
        result.append(json.dumps(row,separators=(',',':'),ensure_ascii=True))
    return Counter(result)
failed=False
for k in sorted(a):
    x,y=rows(a,k),rows(b,k)
    left,right=sum((x-y).values()),sum((y-x).values())
    print(k,'matched',sum((x&y).values()),'missing or changed',left,'unexpected or changed',right)
    failed |= x!=y
if failed: raise SystemExit('Access comparison failed')
print('All captured owner, role, membership, database, default, relation and routine grants verified.')
PY
start_cluster
sed "s/'storage'::regnamespace/to_regnamespace('storage')/g" roles.sql | sql > initial.json
stage=roles
python3 prepare.py > init.sql 2> prepare.log
sql -f - < init.sql >init.log 2>&1
stage=restore
render --list < local.dump > archive.toc
grep -q ' ACL ' archive.toc
if grep -Eq ' SCHEMA - public ' archive.toc; then sql -c 'DROP SCHEMA public' </dev/null; fi
classify(){
  python3 - "$1" <<'PY'
from pathlib import Path
import re,sys
log=Path(sys.argv[1]).read_text(errors='replace')
m=re.search(r'(?m)^psql:(?:<stdin>|-):(\d+):\s+(?:ERROR|FATAL):\s+([A-Z0-9]{5})\s*$',log)
print('SQLSTATE:',m[2] if m else 'unknown')
if m and sys.argv[1]=='load.log':
    ops=('ALTER DEFAULT PRIVILEGES','ALTER TABLE','ALTER SCHEMA','ALTER FUNCTION','ALTER SEQUENCE','ALTER TYPE','ALTER VIEW','ALTER PUBLICATION','ALTER EVENT TRIGGER','ALTER EXTENSION','GRANT','REVOKE','CREATE EXTENSION','CREATE POLICY','CREATE EVENT TRIGGER','CREATE TRIGGER','CREATE PUBLICATION','CREATE FUNCTION','CREATE TABLE','COPY','SET')
    op='other'
    with open('native.sql',errors='replace') as f:
        for i,line in enumerate(f,1):
            if i>int(m[1]): break
            if line.startswith('-- Name: '): op='other'
            op=next((x for x in ops if line.startswith(x+' ')),op)
    print('Native statement category:',op)
PY
}
render --file=- < local.dump >native.sql 2>render.log
if sql -1 -f - < native.sql >load.log 2>&1; then
stage=compare
sql < roles.sql > result.json
if python3 compare.py >exact.log 2>&1; then
  cat exact.log
else
  echo 'Checking for explicit ACLs equivalent to PostgreSQL defaults'
  stage=preserve-explicit-defaults
cat > explicit.sql <<'SQL'
BEGIN;

DO $$
BEGIN
 IF current_database()<>'eldion_rehearsal' OR current_setting('cron.launch_active_jobs')<>'off' THEN
  RAISE EXCEPTION 'isolation guard';
 END IF;
END $$;
CREATE TEMP TABLE saved (data jsonb) ON COMMIT DROP;
\copy saved(data) FROM STDIN WITH (FORMAT csv, QUOTE E'\x01', DELIMITER E'\x02')
@json@
\.
DO $$
DECLARE r record;
BEGIN
 FOR r IN
   SELECT c.oid::regclass AS target, c.relkind AS kind
   FROM saved s CROSS JOIN LATERAL jsonb_array_elements(s.data->'relations') t(item)
   JOIN pg_class c ON c.oid::regclass::text=t.item->>0 JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('public','storage') AND c.relacl IS NULL
     AND c.relkind IN ('r','p','S','v','m') AND t.item->>1=pg_get_userbyid(c.relowner)
     AND t.item->2=to_jsonb(acldefault(CASE WHEN c.relkind='S' THEN 's'::"char" ELSE 'r'::"char" END,c.relowner))
 LOOP
   EXECUTE format('GRANT SELECT ON %s %s TO %I', CASE WHEN r.kind='S' THEN 'SEQUENCE' ELSE 'TABLE' END,r.target,
      (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid=r.target));
 END LOOP;
 FOR r IN
   SELECT p.oid::regprocedure AS target, pg_get_userbyid(p.proowner) AS owner
   FROM saved s CROSS JOIN LATERAL jsonb_array_elements(s.data->'routines') t(item)
   JOIN pg_proc p ON p.oid::regprocedure::text=t.item->>0 JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN ('public','storage') AND p.proacl IS NULL
     AND t.item->>1=pg_get_userbyid(p.proowner)
     AND (SELECT array_agg(v ORDER BY v) FROM jsonb_array_elements_text(NULLIF(t.item->2,'null'::jsonb)) j(v)) =
         (SELECT array_agg(v::text ORDER BY v::text) FROM unnest(acldefault('f',p.proowner)) j(v))
     AND jsonb_typeof(t.item->2)='array'
 LOOP
   EXECUTE format('GRANT EXECUTE ON ROUTINE %s TO %I',r.target,r.owner);
 END LOOP;
END $$;
COMMIT;
SQL
python3 - <<'PY' | sql -f - > explicit.log 2>&1
import json,pathlib
data=json.loads(pathlib.Path("target.json").read_text())
print(pathlib.Path("explicit.sql").read_text().replace("@json@",json.dumps(data,ensure_ascii=True)))
PY
sql < roles.sql > result.json
stage=final-compare
python3 compare.py 2>check.log
fi
  echo 'Native restore verified against the captured access inventory.'
  (set -C; printf '%s\n' native > "$RUNNER_TEMP/addon210-restore-branch")
else
  classify load.log
  echo 'Native transaction rolled back. Retrying with the separate encrypted permissions snapshot.'
  # This is the same empty, network-isolated database. The preceding load used one transaction.
  test "$(sql -c "select to_regclass('public.bookings') is null and to_regclass('storage.objects') is null" </dev/null)" = t
stage=load-portable-dump
render --no-owner --no-acl --file=- < local.dump 2>render.log | sql -1 -f - > portable.log 2>&1 || { classify portable.log; exit 1; }
stage=apply-saved-grants
cat > replay.sql <<'SQL'
BEGIN;
SET LOCAL statement_timeout = '120s';
DO $guard$
BEGIN
 IF current_database()<>'eldion_rehearsal' OR current_setting('cron.launch_active_jobs')<>'off' THEN
  RAISE EXCEPTION 'isolation guard';
 END IF;
END $guard$;
CREATE TEMP TABLE saved (data jsonb) ON COMMIT DROP;
\copy saved(data) FROM STDIN WITH (FORMAT csv, QUOTE E'\x01', DELIMITER E'\x02')
@json@
\.
DO $apply$
DECLARE obj record; priv record; stmt text; grants aclitem[]; current_owner text;
BEGIN
 FOR obj IN
   SELECT 1 rank, format('ALTER DEFAULT PRIVILEGES FOR ROLE %I ', item->>0) ||
     CASE WHEN item->>1='-' THEN '' ELSE format('IN SCHEMA %I ',n.nspname) END prefix,
     CASE item->>2 WHEN 'S' THEN 'SEQUENCES' WHEN 'f' THEN 'FUNCTIONS' WHEN 'r' THEN 'TABLES'
       WHEN 'T' THEN 'TYPES' WHEN 'n' THEN 'SCHEMAS' END target,
     NULL::text alter_target, item->>0 owner_name, item->3 acl, NULL::oid oid, NULL::text group_name
   FROM saved s CROSS JOIN LATERAL jsonb_array_elements(s.data->'defaults') t(item)
   LEFT JOIN pg_namespace n ON n.oid::regnamespace::text=item->>1
   WHERE item->>1='-' OR n.oid IS NOT NULL
   UNION ALL
   SELECT CASE c.relkind WHEN 'S' THEN 3 ELSE 2 END,'',
     format('%s %s',CASE WHEN c.relkind='S' THEN 'SEQUENCE' ELSE 'TABLE' END,c.oid::regclass),
     format('%s %s',CASE c.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,c.oid::regclass),
     item->>1,item->2,c.oid,'relations'
   FROM saved s CROSS JOIN LATERAL jsonb_array_elements(s.data->'relations') t(item)
   JOIN pg_class c ON c.oid::regclass::text=item->>0 JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname IN ('public','storage') AND c.relkind IN ('r','p','S','v','m')
   UNION ALL
   SELECT 4,'', format('ROUTINE %s',p.oid::regprocedure),format('ROUTINE %s',p.oid::regprocedure),
      item->>1,item->2,p.oid,'routines'
   FROM saved s CROSS JOIN LATERAL jsonb_array_elements(s.data->'routines') t(item)
   JOIN pg_proc p ON p.oid::regprocedure::text=item->>0 JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN ('public','storage')
   ORDER BY 1
 LOOP
   IF obj.alter_target IS NOT NULL THEN
     IF obj.group_name='relations' THEN
       SELECT pg_get_userbyid(relowner) INTO current_owner FROM pg_class WHERE oid=obj.oid;
     ELSE
       SELECT pg_get_userbyid(proowner) INTO current_owner FROM pg_proc WHERE oid=obj.oid;
     END IF;
     IF current_owner IS DISTINCT FROM obj.owner_name THEN
       EXECUTE format('ALTER %s OWNER TO %I',obj.alter_target,obj.owner_name);
     END IF;
   END IF;
   IF jsonb_typeof(obj.acl)='null' THEN CONTINUE; END IF;
   SELECT coalesce(array_agg(v::aclitem),ARRAY[]::aclitem[]) INTO grants FROM jsonb_array_elements_text(obj.acl) j(v);
   IF obj.alter_target IS NULL THEN
     -- A global entry replaces built-in defaults. Schema entries are additive.
     IF position(' IN SCHEMA ' IN obj.prefix)=0 THEN
       EXECUTE format('%sREVOKE ALL PRIVILEGES ON %s FROM PUBLIC, %I',obj.prefix,obj.target,obj.owner_name);
     END IF;
   ELSE
     EXECUTE format('REVOKE ALL PRIVILEGES ON %s FROM PUBLIC, %I',obj.target,obj.owner_name);
   END IF;
   FOR priv IN
     SELECT grantor,grantee,is_grantable,string_agg(privilege_type,', ' ORDER BY privilege_type) AS permissions
     FROM aclexplode(grants) GROUP BY grantor,grantee,is_grantable
   LOOP
     IF pg_get_userbyid(priv.grantor)<>obj.owner_name THEN RAISE EXCEPTION 'unexpected grantor'; END IF;
     stmt:=format('%sGRANT %s ON %s TO %s%s',obj.prefix,priv.permissions,obj.target,
       CASE WHEN priv.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(priv.grantee)) END,
       CASE WHEN priv.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
     EXECUTE stmt;
   END LOOP;
 END LOOP;
END $apply$;
COMMIT;
SQL
python3 - <<'PY' | sql -f - > replay.log 2>&1 || { classify replay.log; exit 1; }
import json,pathlib
data=json.loads(pathlib.Path("target.json").read_text())
print(pathlib.Path("replay.sql").read_text().replace("@json@",json.dumps(data,ensure_ascii=True)))
PY
stage=verify-replayed-grants
sql < roles.sql > result.json
python3 compare.py 2>check.log
  echo 'Separate restore verified. Coverage is limited to the captured access inventory.'
  (set -C; printf '%s\n' portable > "$RUNNER_TEMP/addon210-restore-branch")
fi

stage=addon210-checkpoint
addon210_id="$db"
[[ "$addon210_id" =~ ^[0-9a-f]{64}$ ]]
cat > "$private/v204-rights.sql" <<'SQL'
begin read only;
select has_schema_privilege('postgres','public','USAGE'),
       has_schema_privilege('postgres','public','CREATE'),
       has_schema_privilege('postgres','auth','USAGE'),
       has_column_privilege('postgres','auth.users','id','REFERENCES'),
       has_schema_privilege('authenticated','public','USAGE'),
       has_schema_privilege('authenticated','auth','USAGE'),
       has_function_privilege('authenticated','auth.uid()','EXECUTE');
rollback;
SQL
stage=addon210-access
rights="$RUNNER_TEMP/source-config/v204-rights"
if ! grep -Fxq 't|t|t|t|t|t|t' "$rights"; then
  echo 'Required source capability missing. No grant inferred.'
  exit 1
fi
# Each local grant is allowed only after the above read-only source proof.
check_rights(){ sql -f - < "$private/v204-rights.sql" > "$private/observed-rights" 2>"$private/rights.err"; }
check_rights
IFS='|' read -r pu pc au ref cu ca uid < "$private/observed-rights"
mirror(){
  if [[ "$1" == f ]]; then
    echo "Restoring missing local capability: $2"
    sql -c "$3" </dev/null >"$private/grant.log" 2>"$private/grant.err" || { echo "ACL replay failed" >&2; exit 1; }
  fi
}
mirror "$pu" postgres-public-usage 'GRANT USAGE ON SCHEMA public TO postgres'
mirror "$pc" postgres-public-create 'GRANT CREATE ON SCHEMA public TO postgres'
mirror "$au" postgres-auth-usage 'GRANT USAGE ON SCHEMA auth TO postgres'
mirror "$ref" postgres-auth-user-id-references 'GRANT REFERENCES (id) ON auth.users TO postgres'
mirror "$cu" authenticated-public-usage 'GRANT USAGE ON SCHEMA public TO authenticated'
mirror "$ca" authenticated-auth-usage 'GRANT USAGE ON SCHEMA auth TO authenticated'
mirror "$uid" authenticated-uid 'GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated'
check_rights
cmp -s "$rights" "$private/observed-rights"

stage=addon210-checkpoint
env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-addon210-checkpoint.py" "$addon210_id" "$RUNNER_TEMP/source-config/series197-settings" "$private/target.json" "$GITHUB_WORKSPACE/.github/scripts/eldion-addon210-checkpoint-source.py" "$ADDON210_CONTAINER_OWNER" "$ADDON210_CONTAINER_NAME" > "$private/checkpoint.out" 2> "$private/checkpoint.err"
test ! -s "$private/checkpoint.err"
test "$(cat "$private/checkpoint.out")" = ADDON210_SOURCE_CHECKPOINT_OK
# Pinned read-only object ACL inventory; no grant/replay is performed here.
(set -C
cat > "$private/inventory210.sql" <<'ADDON210_PRIVATE_INVENTORY_SQL'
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
ADDON210_PRIVATE_INVENTORY_SQL
cat > "$private/inventory210-compare.py" <<'ADDON210_PRIVATE_INVENTORY_COMPARE'
"""Private files only. stdout is one fixed marker; all refusals exit nonzero."""
import json, os, stat, sys

def need(value):
    if not value:
        raise ValueError()

def unique(pairs):
    obj = dict(pairs)
    need(len(obj) == len(pairs))
    return obj

def read(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        st = os.fstat(fd)
        need(stat.S_ISREG(st.st_mode) and st.st_uid == os.geteuid())
        need(st.st_nlink == 1 and stat.S_IMODE(st.st_mode) == 0o600)
        data = stream.read(1048577)
        need(0 < len(data) <= 1048576 and data.count(b'\n') == 1 and data.endswith(b'\n'))
    obj = json.loads(data.decode('utf8'), object_pairs_hook=unique)
    flags = {'schema_owner_postgres','postgres_usage','postgres_create',
             'target_owner_postgres','target_acl_pin'}
    need(set(obj) == flags | {'inventory','format'} and obj['format'] == 'private210-v1')
    need(all(type(obj[k]) is bool for k in flags))
    rows = obj['inventory']
    need(type(rows) is list and rows)
    seen = set()
    for row in rows:
        need(set(row) == {'kind','identity_text','owner_name','implicit_acl','ordered_proacl','entries'})
        kind, name = row['kind'], row['identity_text']
        need(all(type(x) is str and x for x in (kind,name,row['owner_name'])))
        need((kind,name) not in seen)
        seen.add((kind,name))
        need(type(row['implicit_acl']) is bool)
        if kind.startswith('routine:') and not row['implicit_acl']:
            need(type(row['ordered_proacl']) is str and row['ordered_proacl'])
        else:
            need(row['ordered_proacl'] is None)
        need(type(row['entries']) is list)
        for e in row['entries']:
            need(type(e) is list and len(e)==4 and type(e[0]) is str and
                 (e[1] is None or type(e[1]) is str) and type(e[2]) is str and type(e[3]) is bool)
    schema = 'minuta_offer_private'
    need(('schema',schema) in seen and ('relation:r',schema+'.booking_requests') in seen)
    for sig in ('context(text,uuid,uuid)','terms(text,uuid,uuid,jsonb)',
                'interval_allowed(text,uuid,uuid,date,time without time zone,integer,uuid[])','sync_resources()'):
        need(('routine:f',schema+'.'+sig) in seen)
    return (st.st_dev,st.st_ino), obj

def main():
    need(len(sys.argv)==3)
    try:
        a,x = read(sys.argv[1])
    except Exception:
        return 'ADDON210_PRIVATE_SOURCE_FORM'
    try:
        b,y = read(sys.argv[2])
    except Exception:
        return 'ADDON210_PRIVATE_CLONE_FORM'
    need(a != b)
    if x != y:
        def column(data, *fields):
            return [tuple(row[k] for k in fields) for row in data['inventory']]
        if column(x,'kind','identity_text') != column(y,'kind','identity_text'):
            return 'ADDON210_PRIVATE_OBJECTS'
        flags = []
        if (column(x,'owner_name') != column(y,'owner_name') or
                any(x[k] != y[k] for k in ('schema_owner_postgres','target_owner_postgres'))):
            flags.append('OWNER')
        if any(x[k] != y[k] for k in ('postgres_usage','postgres_create')):
            flags.append('ROLE')
        if (column(x,'entries','implicit_acl') != column(y,'entries','implicit_acl') or
                column(x,'ordered_proacl') != column(y,'ordered_proacl') or
                x['target_acl_pin'] != y['target_acl_pin']):
            flags.append('ACL')
        return 'ADDON210_PRIVATE_' + ('_'.join(flags) or 'MISMATCH')
    if not all(x[k] for k in ('postgres_usage','postgres_create','target_owner_postgres','target_acl_pin')):
        return 'ADDON210_PRIVATE_PREREQUISITE_REFUSED'
    return 'ADDON210_PRIVATE_MATCH'

if __name__ == '__main__':
    try:
        marker = main()
    except Exception:
        marker = 'ADDON210_PRIVATE_INPUT_REFUSED'
    print(marker)
    sys.exit(0 if marker == 'ADDON210_PRIVATE_MATCH' else 1)
ADDON210_PRIVATE_INVENTORY_COMPARE
)
test "$(sha256sum "$private/inventory210.sql" | cut -d' ' -f1)" = ea7e326ebf89725458cf1b1b5a920e5c9b8b85fc42d8207368b225d351096044
test "$(sha256sum "$private/inventory210-compare.py" | cut -d' ' -f1)" = 77df0b18e40265760f3ab8001e3f1622810c4993dbf877a1cf8347987e6b71a1
inventory210_check(){
 test "$#" = 1 || return 74
 case "$1" in before|after-final) ;; *) return 1 ;; esac
 local rc=0
 (set -C; sql -f - < "$private/inventory210.sql" > "$private/inventory210-$1.json" 2> "$private/inventory210-$1.err") || return 71
 test ! -s "$private/inventory210-$1.err" || return 72
 (set -C; env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$private/inventory210-compare.py" "$private/inventory210-source.json" "$private/inventory210-$1.json" > "$private/inventory210-$1.check" 2> "$private/inventory210-$1.compare.err") || rc=$?
 test ! -s "$private/inventory210-$1.compare.err" || return 73
 if (( rc == 0 )); then
  printf '%s\n' ADDON210_PRIVATE_MATCH | cmp -s - "$private/inventory210-$1.check" || return 74
  return 0
 fi
 (( rc == 1 )) || return 73
 if printf '%s\n' ADDON210_PRIVATE_SOURCE_FORM | cmp -s - "$private/inventory210-$1.check"; then return 76; fi
 if printf '%s\n' ADDON210_PRIVATE_CLONE_FORM | cmp -s - "$private/inventory210-$1.check"; then return 77; fi
 if printf '%s\n' ADDON210_PRIVATE_OBJECTS | cmp -s - "$private/inventory210-$1.check"; then return 78; fi
 if printf '%s\n' ADDON210_PRIVATE_OWNER | cmp -s - "$private/inventory210-$1.check"; then return 79; fi
 if printf '%s\n' ADDON210_PRIVATE_ROLE | cmp -s - "$private/inventory210-$1.check"; then return 80; fi
 if printf '%s\n' ADDON210_PRIVATE_ACL | cmp -s - "$private/inventory210-$1.check"; then return 81; fi
 if printf '%s\n' ADDON210_PRIVATE_OWNER_ROLE | cmp -s - "$private/inventory210-$1.check"; then return 82; fi
 if printf '%s\n' ADDON210_PRIVATE_OWNER_ACL | cmp -s - "$private/inventory210-$1.check"; then return 83; fi
 if printf '%s\n' ADDON210_PRIVATE_ROLE_ACL | cmp -s - "$private/inventory210-$1.check"; then return 84; fi
 if printf '%s\n' ADDON210_PRIVATE_OWNER_ROLE_ACL | cmp -s - "$private/inventory210-$1.check"; then return 85; fi
 if printf '%s\n' ADDON210_PRIVATE_MISMATCH | cmp -s - "$private/inventory210-$1.check"; then return 86; fi
 if printf '%s\n' ADDON210_PRIVATE_INPUT_REFUSED | cmp -s - "$private/inventory210-$1.check"; then return 87; fi
 if printf '%s\n' ADDON210_PRIVATE_PREREQUISITE_REFUSED | cmp -s - "$private/inventory210-$1.check"; then return 88; fi
 return 74
}
stage=inventory-before
if printf '%s\n' native | cmp -s - "$RUNNER_TEMP/addon210-restore-branch"; then
 inv_branch=native
elif printf '%s\n' portable | cmp -s - "$RUNNER_TEMP/addon210-restore-branch"; then
 inv_branch=portable
else
 stage=inventory-before-branch
 false
fi
if [[ "$inv_branch" == portable ]]; then
 stage=portable-file
 test -f "$private/inventory210-source.json"
 test ! -L "$private/inventory210-source.json"
 test "$(stat -c '%a:%h:%u' "$private/inventory210-source.json")" = "600:1:$(id -u)"
 stage=portable-source
 test "$(sha256sum "$private/inventory210-source.json" | cut -d' ' -f1)" = 5fa2cbbaabd68c692a0c2a7563582f0fcb6c560c10b9a015ffe038dd7d3fc86d
 stage=portable-script
 (set -C; cat > "$private/repair210.sql" <<'PORTABLE210_FIXED_SQL'
\set ON_ERROR_STOP on
\set VERBOSITY sqlstate
\set SHOW_CONTEXT never
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '2s';
SELECT 1/coalesce((current_database()='eldion_rehearsal' AND inet_server_addr() IS NULL
 AND current_user='supabase_admin' AND session_user=current_user
 AND current_setting('server_version_num')::integer / 10000=17
 AND current_setting('max_worker_processes')='0' AND (pg_has_role('postgres','pg_read_all_data','USAGE') OR pg_has_role('postgres','pg_write_all_data','USAGE'))
 AND :'isolated210'='portable_verified_source'
 AND (SELECT datdba='postgres'::regrole FROM pg_database WHERE datname=current_database())
 AND (SELECT relrowsecurity AND NOT relispartition AND relkind='r' FROM pg_class
       WHERE oid='minuta_offer_private.booking_requests'::regclass)
 AND NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='minuta_offer_private.booking_requests'::regclass AND attacl IS NOT NULL)
 AND NOT EXISTS (SELECT FROM pg_inherits WHERE inhparent='minuta_offer_private.booking_requests'::regclass OR inhrelid='minuta_offer_private.booking_requests'::regclass)
 ),false)::int;
LOCK TABLE ONLY minuta_offer_private.booking_requests IN ACCESS EXCLUSIVE MODE;
CREATE TEMP VIEW portable210_snapshot AS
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
AS payload FROM ns CROSS JOIN target;
-- Pin immutable synthetic PG17.6 fixtures including the newline added by psql.
SELECT 1/(count(*)=1 AND bool_and(encode(sha256(convert_to(payload||chr(10),'UTF8')),'hex')=
 '3894325ccb5214a986e6598ad26c5f134a4b07588cf6b455f984c93ecfd765a6'))::int
 FROM pg_temp.portable210_snapshot;
ALTER SCHEMA minuta_offer_private OWNER TO postgres;
ALTER TABLE ONLY minuta_offer_private.booking_requests OWNER TO postgres;
ALTER FUNCTION minuta_offer_private.context(text,uuid,uuid) OWNER TO postgres;
ALTER FUNCTION minuta_offer_private.terms(text,uuid,uuid,jsonb) OWNER TO postgres;
ALTER FUNCTION minuta_offer_private.interval_allowed(text,uuid,uuid,date,time without time zone,integer,uuid[]) OWNER TO postgres;
ALTER FUNCTION minuta_offer_private.sync_resources() OWNER TO postgres;
ALTER FUNCTION minuta_offer_private.allocate_original_resources(uuid) OWNER TO postgres;
ALTER FUNCTION minuta_offer_private.allocate_addon_resources(uuid) OWNER TO postgres;
ALTER FUNCTION minuta_offer_private.refresh_requirement_visits() OWNER TO postgres;
SET LOCAL ROLE postgres;
REVOKE ALL ON SCHEMA minuta_offer_private FROM PUBLIC;
REVOKE ALL ON TABLE minuta_offer_private.booking_requests FROM PUBLIC;
REVOKE ALL ON FUNCTION minuta_offer_private.context(text,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION minuta_offer_private.terms(text,uuid,uuid,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION minuta_offer_private.interval_allowed(text,uuid,uuid,date,time without time zone,integer,uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION minuta_offer_private.sync_resources() FROM PUBLIC;
REVOKE ALL ON FUNCTION minuta_offer_private.allocate_original_resources(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION minuta_offer_private.allocate_addon_resources(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION minuta_offer_private.refresh_requirement_visits() FROM PUBLIC;
RESET ROLE;
SELECT 1/(count(*)=1 AND bool_and(encode(sha256(convert_to(payload||chr(10),'UTF8')),'hex')=
 '5fa2cbbaabd68c692a0c2a7563582f0fcb6c560c10b9a015ffe038dd7d3fc86d'))::int
 FROM pg_temp.portable210_snapshot;
DROP VIEW pg_temp.portable210_snapshot;
COMMIT;
SELECT 'ADDON210_PORTABLE_MATCH';
PORTABLE210_FIXED_SQL
 )
 test "$(sha256sum "$private/repair210.sql" | cut -d' ' -f1)" = 2044b48b990964b2c0406c3ce6c3e6ddeeb88ff1b110b54decbd5d4ec083df6a
 stage=portable-sql
 repair_rc=0
 (set -C; sql -v isolated210=portable_verified_source -f - < "$private/repair210.sql" > "$private/repair210.out" 2> "$private/repair210.err") || repair_rc=$?
 if (( repair_rc != 0 )); then
  if [[ "$repair_rc" == 3 && -f "$private/repair210.err" ]]; then
   if LC_ALL=C grep -Eq '^psql:(<stdin>|-):18: ERROR:  *[A-Z0-9]{5}$' "$private/repair210.err"; then stage=portable-context
   elif LC_ALL=C grep -Eq '^psql:(<stdin>|-):19: ERROR:  *[A-Z0-9]{5}$' "$private/repair210.err"; then stage=portable-lock
   elif LC_ALL=C grep -Eq '^psql:(<stdin>|-):57: ERROR:  *[A-Z0-9]{5}$' "$private/repair210.err"; then stage=portable-view
   elif LC_ALL=C grep -Eq '^psql:(<stdin>|-):61: ERROR:  *22012$' "$private/repair210.err"; then stage=portable-pre
   elif LC_ALL=C grep -Eq '^psql:(<stdin>|-):(6[2-9]|70): ERROR:  *[A-Z0-9]{5}$' "$private/repair210.err"; then stage=portable-owner
   elif LC_ALL=C grep -Eq '^psql:(<stdin>|-):(7[1-9]|8[01]): ERROR:  *[A-Z0-9]{5}$' "$private/repair210.err"; then stage=portable-acl
   elif LC_ALL=C grep -Eq '^psql:(<stdin>|-):84: ERROR:  *22012$' "$private/repair210.err"; then stage=portable-post
   elif LC_ALL=C grep -Eq '^psql:(<stdin>|-):(85|86|87): ERROR:  *[A-Z0-9]{5}$' "$private/repair210.err"; then stage=portable-final
   fi
  fi
  false
 fi
 stage=portable-stderr
 test ! -s "$private/repair210.err"
 stage=portable-result
 printf '%s\n' 1 1 1 ADDON210_PORTABLE_MATCH | cmp -s - "$private/repair210.out"
fi
stage=inventory-before
inv_rc=0
(inventory210_check before) || inv_rc=$?
if (( inv_rc != 0 )); then
 case "$inv_rc" in
  71) stage="inventory-before-$inv_branch-collect" ;;
  72) stage="inventory-before-$inv_branch-stderr" ;;
  73) stage="inventory-before-$inv_branch-comparator" ;;
  74) stage="inventory-before-$inv_branch-output" ;;
  76) stage="inventory-before-$inv_branch-source-form" ;;
  77) stage="inventory-before-$inv_branch-clone-form" ;;
  78) stage="inventory-before-$inv_branch-objects" ;;
  79) stage="inventory-before-$inv_branch-owner" ;;
  80) stage="inventory-before-$inv_branch-role" ;;
  81) stage="inventory-before-$inv_branch-acl" ;;
  82) stage="inventory-before-$inv_branch-owner-role" ;;
  83) stage="inventory-before-$inv_branch-owner-acl" ;;
  84) stage="inventory-before-$inv_branch-role-acl" ;;
  85) stage="inventory-before-$inv_branch-owner-role-acl" ;;
  86) stage="inventory-before-$inv_branch-mismatch" ;;
  87) stage="inventory-before-$inv_branch-input-refused" ;;
  88) stage="inventory-before-$inv_branch-prerequisite-refused" ;;
  *) stage="inventory-before-$inv_branch-comparator" ;;
 esac
 false
fi
stage=addon210-inputs
test "$(sha256sum "$ADDON210_INPUT_DIR/restore.psql" | cut -d' ' -f1)" = b289cb6d548b866016bcad9dca2c0628d011a54e73b4157cf8200344f920232e
test "$(sha256sum "$ADDON210_INPUT_DIR/measure.sql" | cut -d' ' -f1)" = a8a941e08df08eb450ce8a359190482bc0249b7e3a406023852ba581f3b33ce9
test "$(sha256sum "$ADDON210_INPUT_DIR/preflight.sql" | cut -d' ' -f1)" = 9da09a58afbd88549cc66852ba0855131d6ef8cd3ac7ce8c8f5c993dea03cf58
test "$(sha256sum "$ADDON210_INPUT_DIR/apply.sql" | cut -d' ' -f1)" = 79d9bade27a23787e886c0f81339d72b18f8f81d8c2c670fb02787b8287e78dd
test "$(sha256sum "$ADDON210_INPUT_DIR/readback.sql" | cut -d' ' -f1)" = f787096290ab1a193cc612e088f3f8b4d2864e8a3cc2bad07b4d422a06807b97
test "$(sha256sum "$ADDON210_INPUT_DIR/undo.sql" | cut -d' ' -f1)" = 67e261f2049381abfc0fa9f8ceddb3c915dacd171989d2e8c2dcdc2b4247b8ce
stage=addon210-container-inputs
docker --host unix:///var/run/docker.sock exec "$addon210_id" mkdir -m 700 /tmp/addon210-public3
tar -C "$ADDON210_INPUT_DIR" -cf - restore.psql measure.sql preflight.sql apply.sql readback.sql undo.sql | docker --host unix:///var/run/docker.sock exec -i "$addon210_id" tar -C /tmp/addon210-public3 -xf -
test "$(docker --host unix:///var/run/docker.sock exec "$addon210_id" sha256sum /tmp/addon210-public3/restore.psql | cut -d' ' -f1)" = b289cb6d548b866016bcad9dca2c0628d011a54e73b4157cf8200344f920232e
test "$(docker --host unix:///var/run/docker.sock exec "$addon210_id" sha256sum /tmp/addon210-public3/measure.sql | cut -d' ' -f1)" = a8a941e08df08eb450ce8a359190482bc0249b7e3a406023852ba581f3b33ce9
test "$(docker --host unix:///var/run/docker.sock exec "$addon210_id" sha256sum /tmp/addon210-public3/preflight.sql | cut -d' ' -f1)" = 9da09a58afbd88549cc66852ba0855131d6ef8cd3ac7ce8c8f5c993dea03cf58
test "$(docker --host unix:///var/run/docker.sock exec "$addon210_id" sha256sum /tmp/addon210-public3/apply.sql | cut -d' ' -f1)" = 79d9bade27a23787e886c0f81339d72b18f8f81d8c2c670fb02787b8287e78dd
test "$(docker --host unix:///var/run/docker.sock exec "$addon210_id" sha256sum /tmp/addon210-public3/readback.sql | cut -d' ' -f1)" = f787096290ab1a193cc612e088f3f8b4d2864e8a3cc2bad07b4d422a06807b97
test "$(docker --host unix:///var/run/docker.sock exec "$addon210_id" sha256sum /tmp/addon210-public3/undo.sql | cut -d' ' -f1)" = 67e261f2049381abfc0fa9f8ceddb3c915dacd171989d2e8c2dcdc2b4247b8ce
stage=addon210-sql
addon210_sql_rc=0
env -i PATH="$PATH" HOME="$HOME" docker --host unix:///var/run/docker.sock exec -i "$addon210_id" env -i PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin HOME=/tmp psql -X -qAt -w -h /var/run/postgresql -U supabase_admin -d eldion_rehearsal -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -v isolated210=verified_acl_restore -f /tmp/addon210-public3/restore.psql < /dev/null > "$private/addon210.out" 2> "$private/addon210.err" || addon210_sql_rc=$?
if test "$addon210_sql_rc" != 0; then
  # Diagnostic failure never converts the original psql failure into success.
  env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-addon210-sql-diagnostic.py" --capture "$addon210_sql_rc" "$private/addon210.out" "$private/addon210.err" "$RUNNER_TEMP/addon210-restore-branch" "$RUNNER_TEMP/addon210-sql-diagnostic.json" > "$private/sql-diagnostic.out" 2> "$private/sql-diagnostic.err" || true
  printf '%s\n' 'Stopped at addon210-sql. Sensitive output suppressed.' >&2
  exit "$addon210_sql_rc"
fi
stage=addon210-result
env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-addon210-result.py" "$private/addon210.out" "$private/addon210.err" > "$private/result.out" 2> "$private/result.err"
stage=addon210-result-proof
test ! -s "$private/result.err"
test "$(cat "$private/result.out")" = ADDON210_FIVE_PHASES_TWO_UNDOS_OK
stage=inventory-after
(inventory210_check after-final)
stage=addon210-post-parity
sql < roles.sql > result.json
python3 compare.py > "$private/post-access.out" 2> "$private/post-access.err"
test ! -s "$private/post-access.err"
env -i PATH="$PATH" HOME="$HOME" docker --host unix:///var/run/docker.sock exec -i "$addon210_id" env -i PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin HOME=/tmp psql -X -qAt -w -h /var/run/postgresql -U supabase_admin -d eldion_rehearsal -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate > "$private/post-checkpoint" 2> "$private/post-checkpoint.err" <<'ADDON210_READBACK'
begin read only; select jsonb_build_object('settings',(select coalesce(jsonb_agg(jsonb_build_array(setdatabase=0,coalesce(pg_get_userbyid(nullif(setrole,0)),''),setconfig) order by setdatabase=0,coalesce(pg_get_userbyid(nullif(setrole,0)),'')),'[]'::jsonb) from pg_db_role_setting where setdatabase=0 or setdatabase=(select oid from pg_database where datname=current_database())),'public',(select jsonb_build_object(
 'databaseOwner',(select pg_get_userbyid(datdba) from pg_database where datname=current_database()),
 'owner',pg_get_userbyid(nspowner),
 'acl',(select jsonb_agg(v order by v::text collate "C") from
   (select jsonb_build_array(pg_get_userbyid(a.grantor),coalesce(pg_get_userbyid(nullif(a.grantee,0)),''),a.privilege_type,a.is_grantable) v
    from aclexplode(coalesce(nspacl,acldefault('n',nspowner))) a) acl))
 from pg_namespace where nspname='public'))::text; rollback;
ADDON210_READBACK
test ! -s "$private/post-checkpoint.err"
cmp -s "$RUNNER_TEMP/source-config/series197-settings" "$private/post-checkpoint"
check_rights
cmp -s "$RUNNER_TEMP/source-config/v204-rights" "$private/observed-rights"
ADDON210_EXACT_HELPER
test "$(sha256sum "$RUNNER_TEMP/helper.sh" | cut -d' ' -f1)" = ebeb18c62eb389eab11e80236ea7a332a6064a15e4b39c1211d4ca2cf7c6d962
helper_rc=0
BACKUP_ENCRYPTION_PASSWORD="$addon210_backup" bash "$RUNNER_TEMP/helper.sh" > "$RUNNER_TEMP/helper.out" 2> "$RUNNER_TEMP/helper.err" || helper_rc=$?
unset addon210_backup
test "$helper_rc" = 0
test ! -s "$RUNNER_TEMP/helper.err"
echo ADDON210_EXACT_COPY_PASS
