set +x
set -euo pipefail
umask 077
messages_backup="$BACKUP_ENCRYPTION_PASSWORD"
export -n messages_backup
unset BACKUP_ENCRYPTION_PASSWORD
test -n "$messages_backup"
test "$#" = 0
[[ "$MESSAGES_CONTAINER_OWNER" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$ ]]
test "$MESSAGES_CONTAINER_NAME" = "eldion-messages-$MESSAGES_CONTAINER_OWNER"
test "${HOME%/*}" = "${RUNNER_TEMP%/*}"
test "${MESSAGES_INPUT_DIR%/*}" = "${RUNNER_TEMP%/*}"
test "$HOME" != "$MESSAGES_INPUT_DIR"
test "$RUNNER_TEMP" != "$MESSAGES_INPUT_DIR"
test -z "${KMSG+x}${MMSG+x}${MESSAGES_METADATA_TOKEN+x}${PGHOST+x}${PGPORT+x}${PGSERVICE+x}${PGPASSWORD+x}${PGOPTIONS+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}${GH_TOKEN+x}${GITHUB_TOKEN+x}${DOCKER_HOST+x}${DOCKER_CONTEXT+x}"
cd "$RUNNER_TEMP"
test -f "$MESSAGES_SOURCE_TEMP/sealed/SHA256SUMS"
test "$(wc -l < "$MESSAGES_SOURCE_TEMP/sealed/SHA256SUMS")" = 4
(cd "$MESSAGES_SOURCE_TEMP/sealed"; sha256sum --strict -c SHA256SUMS >/dev/null)
cat > "$RUNNER_TEMP/helper.sh" <<'MESSAGES_EXACT_HELPER'
set -euo pipefail
umask 077
password="$BACKUP_ENCRYPTION_PASSWORD"
export -n password
unset BACKUP_ENCRYPTION_PASSWORD
img=supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8
start_cluster(){
  test -z "$(docker --host unix:///var/run/docker.sock ps -aq --filter name=^/${db}$)"
  POSTGRES_PASSWORD="$(openssl rand -hex 28)" docker --host unix:///var/run/docker.sock run -d --name "$db" --label "eldion.messages.owner=$MESSAGES_CONTAINER_OWNER" --log-driver=none --network none --no-healthcheck --pids-limit 256 \
    --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=1073741824 -e POSTGRES_PASSWORD "$img" postgres \
    -c shared_preload_libraries=pg_cron,pg_net -c max_worker_processes=0 \
    -c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null
  created_id="$(docker --host unix:///var/run/docker.sock inspect --type container -f '{{.Id}}' "$db")"
  [[ "$created_id" =~ ^[0-9a-f]{64}$ ]]
  printf '%s\n' "$created_id" >> "$MESSAGES_ID_LOG"
  db="$created_id"
  env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-messages-mounts.py" --container "$db" "$MESSAGES_IMAGE_PROOF" "$MESSAGES_CONTAINER_OWNER" "$MESSAGES_CONTAINER_NAME" > "$RUNNER_TEMP/pre-restore-mounts.out" 2> "$RUNNER_TEMP/pre-restore-mounts.err"
  test ! -s "$RUNNER_TEMP/pre-restore-mounts.err"
  test "$(cat "$RUNNER_TEMP/pre-restore-mounts.out")" = MESSAGES_PRE_RESTORE_MOUNTS_OK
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
db="$MESSAGES_CONTAINER_NAME"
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
decrypt(){ gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 --decrypt "$MESSAGES_SOURCE_TEMP/sealed/$1.gpg" 3< <(printf '%s\n' "$password") 2>/dev/null; }
decrypt database.dump > local.dump
decrypt access.json > target.json
mkdir -m 700 "$RUNNER_TEMP/source-config"
decrypt configuration.tgz | tar -xzOf - source-config/v204-rights > "$RUNNER_TEMP/source-config/v204-rights"
decrypt configuration.tgz | tar -xzOf - source-config/series197-settings > "$RUNNER_TEMP/source-config/series197-settings"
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
fi

stage=messages-checkpoint
messages_id="$db"
[[ "$messages_id" =~ ^[0-9a-f]{64}$ ]]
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
stage=messages-access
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

stage=messages-checkpoint
env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-messages-checkpoint.py" "$messages_id" "$RUNNER_TEMP/source-config/series197-settings" "$private/target.json" "$GITHUB_WORKSPACE/.github/scripts/eldion-messages-checkpoint-source.py" "$MESSAGES_CONTAINER_OWNER" "$MESSAGES_CONTAINER_NAME" > "$private/checkpoint.out" 2> "$private/checkpoint.err"
test ! -s "$private/checkpoint.err"
test "$(cat "$private/checkpoint.out")" = MESSAGES_SOURCE_CHECKPOINT_OK
stage=messages-flags-query
sql > "$private/flags-before" 2> "$private/flags-before.err" <<'MESSAGE_FLAGS'
begin read only;
set local search_path=pg_catalog;
set local statement_timeout='10s';
set local lock_timeout='2s';
with cfg as (
  select count(*) filter (where client_chat_enabled)=2 as client_ok,
         count(*) filter (where support_enabled is not false)=0 as support_ok
    from public.message_center_settings_v162
), operators as (
  select count(*) filter (where active is not false)=0 as operators_ok
    from public.message_support_agents_v162
), rows_to_check as (
  select 's'::text as kind, to_jsonb(s)::text as row_text from public.message_center_settings_v162 s
  union all
  select 'a', to_jsonb(a)::text from public.message_support_agents_v162 a
), fingerprints as (
  select encode(sha256(convert_to(kind||row_text,'UTF8')),'hex') as d from rows_to_check
)
select client_ok,support_ok,operators_ok,
       (select encode(sha256(convert_to(string_agg(d,'' order by d collate "C"),'UTF8')),'hex') from fingerprints)
from cfg cross join operators;
rollback;
MESSAGE_FLAGS
stage=messages-flags-stderr
test ! -s "$private/flags-before.err"
stage=messages-flags-result
test "$(wc -c < "$private/flags-before")" = 71
test "$(wc -l < "$private/flags-before")" = 1
grep -Exq '[tf]\|[tf]\|[tf]\|[a-f0-9]{64}' "$private/flags-before"
stage=messages-flags-chat
test "$(cut -d'|' -f1 "$private/flags-before")" = t
stage=messages-flags-support
test "$(cut -d'|' -f2 "$private/flags-before")" = t
stage=messages-flags-agents
test "$(cut -d'|' -f3 "$private/flags-before")" = t
stage=messages-nine-query
sql > "$private/existing-nine-before.json" 2> "$private/existing-nine-before.err" <<'MESSAGES_EXISTING_NINE'
begin read only; set local search_path=pg_catalog; select jsonb_agg(to_jsonb(p)-'prosrc' order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('get_minuta_client_message_capability_v162','open_minuta_client_conversation_v162','open_minuta_client_support_v162','claim_minuta_support_request_v162','send_minuta_support_message_v162','minuta_message_client_can_access_v162','list_minuta_client_conversations_v162','minuta_message_provider_can_access_v162','set_minuta_support_agent_v162'); rollback;
MESSAGES_EXISTING_NINE
stage=messages-nine-stderr
test ! -s "$private/existing-nine-before.err"
stage=messages-inner
inner_rc=0
env -i PATH="$PATH" HOME="$HOME" bash "$GITHUB_WORKSPACE/.github/scripts/eldion-messages-inner.sh" "$messages_id" "$MESSAGES_ID_LOG" "$MESSAGES_INPUT_DIR" "$private" "$MESSAGES_CONTAINER_OWNER" > "$private/inner.out" 2> "$private/inner.err" || inner_rc=$?
if test "$inner_rc" != 0; then
  stage=messages-inner-receipt
  env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-messages-post.py" --failure "$private" "$RUNNER_TEMP/messages-failure.json"
  exit 1
fi
stage=messages-inner-protocol
env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-messages-post.py" --inner "$private/inner.out" "$private/inner.err" > "$private/inner-protocol.out" 2> "$private/inner-protocol.err"
test ! -s "$private/inner-protocol.err"
test "$(cat "$private/inner-protocol.out")" = MESSAGES_INNER_PROTOCOL_OK
stage=messages-flags-query
sql > "$private/flags-after" 2> "$private/flags-after.err" <<'MESSAGE_FLAGS'
begin read only;
set local search_path=pg_catalog;
set local statement_timeout='10s';
set local lock_timeout='2s';
with cfg as (
  select count(*) filter (where client_chat_enabled)=2 as client_ok,
         count(*) filter (where support_enabled is not false)=0 as support_ok
    from public.message_center_settings_v162
), operators as (
  select count(*) filter (where active is not false)=0 as operators_ok
    from public.message_support_agents_v162
), rows_to_check as (
  select 's'::text as kind, to_jsonb(s)::text as row_text from public.message_center_settings_v162 s
  union all
  select 'a', to_jsonb(a)::text from public.message_support_agents_v162 a
), fingerprints as (
  select encode(sha256(convert_to(kind||row_text,'UTF8')),'hex') as d from rows_to_check
)
select client_ok,support_ok,operators_ok,
       (select encode(sha256(convert_to(string_agg(d,'' order by d collate "C"),'UTF8')),'hex') from fingerprints)
from cfg cross join operators;
rollback;
MESSAGE_FLAGS
stage=messages-flags-stderr
test ! -s "$private/flags-after.err"
stage=messages-flags-result
test "$(wc -c < "$private/flags-after")" = 71
test "$(wc -l < "$private/flags-after")" = 1
grep -Exq '[tf]\|[tf]\|[tf]\|[a-f0-9]{64}' "$private/flags-after"
stage=messages-flags-chat
test "$(cut -d'|' -f1 "$private/flags-after")" = t
stage=messages-flags-support
test "$(cut -d'|' -f2 "$private/flags-after")" = t
stage=messages-flags-agents
test "$(cut -d'|' -f3 "$private/flags-after")" = t
stage=messages-flags-parity
cmp -s "$private/flags-before" "$private/flags-after"
stage=messages-post-parity
sql > "$private/existing-nine-after.json" 2> "$private/existing-nine-after.err" <<'MESSAGES_EXISTING_NINE'
begin read only; set local search_path=pg_catalog; select jsonb_agg(to_jsonb(p)-'prosrc' order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('get_minuta_client_message_capability_v162','open_minuta_client_conversation_v162','open_minuta_client_support_v162','claim_minuta_support_request_v162','send_minuta_support_message_v162','minuta_message_client_can_access_v162','list_minuta_client_conversations_v162','minuta_message_provider_can_access_v162','set_minuta_support_agent_v162'); rollback;
MESSAGES_EXISTING_NINE
test ! -s "$private/existing-nine-after.err"
cmp -s "$private/existing-nine-before.json" "$private/existing-nine-after.json"
sql < roles.sql > result.json
stage=messages-five-rpc-catalog
sql > "$private/new-five.json" 2> "$private/new-five.err" <<'MESSAGES_NEW_FIVE'
begin read only;
set local search_path=pg_catalog;
select coalesce(jsonb_agg(jsonb_build_object(
 'signature',n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')',
 'schema',n.nspname,'owner',pg_get_userbyid(p.proowner),'language',l.lanname,
 'returnType',format_type(p.prorettype,null),
 'argTypes',(select coalesce(jsonb_agg(format_type(t,null) order by ord),'[]'::jsonb) from unnest(p.proargtypes::oid[]) with ordinality a(t,ord)),
 'defaults',coalesce(pg_get_expr(p.proargdefaults,0),''),
 'acl',(select jsonb_agg(v order by v::text collate "C") from
   (select jsonb_build_array(pg_get_userbyid(a.grantor),coalesce(pg_get_userbyid(nullif(a.grantee,0)),''),a.privilege_type,a.is_grantable) v from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a) acl),
 'supportOid',p.prosupport::oid::bigint,'variadicOid',p.provariadic::bigint,
 'bodySHA256',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),
 'metadata',to_jsonb(p)-array['oid','prosrc','pronamespace','proowner','prolang','prorettype','proargtypes','proargdefaults','proacl','prosupport','provariadic']
 ) order by p.oid),'[]'::jsonb)
from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
where n.nspname='public' and p.proname in ('get_minuta_support_capability_v1','list_minuta_support_conversations_v1','claim_minuta_support_request_v1','mark_minuta_support_message_read_v1','resolve_minuta_support_request_v1');
rollback;
MESSAGES_NEW_FIVE
test ! -s "$private/new-five.err"
stage=messages-five-rpc-post
env -i PATH="$PATH" HOME="$HOME" python3 -I -S -B "$GITHUB_WORKSPACE/.github/scripts/eldion-messages-post.py" --post "$private/new-five.json" "$private/target.json" "$private/result.json" "$private/result-filtered.json" > "$private/new-five.out" 2> "$private/new-five-check.err"
test ! -s "$private/new-five-check.err"
test "$(cat "$private/new-five.out")" = MESSAGES_FIVE_EXACT_RPC_POST_OK
mv result.json result-full-final14.json
mv result-filtered.json result.json
python3 compare.py > "$private/post-access.out" 2> "$private/post-access.err"
test ! -s "$private/post-access.err"
env -i PATH="$PATH" HOME="$HOME" docker --host unix:///var/run/docker.sock exec -i "$messages_id" env -i PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin HOME=/tmp psql -X -qAt -w -h /var/run/postgresql -U supabase_admin -d eldion_rehearsal -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate > "$private/post-checkpoint" 2> "$private/post-checkpoint.err" <<'MESSAGES_READBACK'
begin read only; select jsonb_build_object('settings',(select coalesce(jsonb_agg(jsonb_build_array(setdatabase=0,coalesce(pg_get_userbyid(nullif(setrole,0)),''),setconfig) order by setdatabase=0,coalesce(pg_get_userbyid(nullif(setrole,0)),'')),'[]'::jsonb) from pg_db_role_setting where setdatabase=0 or setdatabase=(select oid from pg_database where datname=current_database())),'public',(select jsonb_build_object(
 'databaseOwner',(select pg_get_userbyid(datdba) from pg_database where datname=current_database()),
 'owner',pg_get_userbyid(nspowner),
 'acl',(select jsonb_agg(v order by v::text collate "C") from
   (select jsonb_build_array(pg_get_userbyid(a.grantor),coalesce(pg_get_userbyid(nullif(a.grantee,0)),''),a.privilege_type,a.is_grantable) v
    from aclexplode(coalesce(nspacl,acldefault('n',nspowner))) a) acl))
 from pg_namespace where nspname='public'))::text; rollback;
MESSAGES_READBACK
test ! -s "$private/post-checkpoint.err"
cmp -s "$RUNNER_TEMP/source-config/series197-settings" "$private/post-checkpoint"
check_rights
cmp -s "$RUNNER_TEMP/source-config/v204-rights" "$private/observed-rights"
MESSAGES_EXACT_HELPER
test "$(sha256sum "$RUNNER_TEMP/helper.sh" | cut -d' ' -f1)" = f506b076a4ba5fb00d7a5b2cb71f8aaefe401b9bd6c648ba72d1646b83fa68ba
helper_rc=0
BACKUP_ENCRYPTION_PASSWORD="$messages_backup" bash "$RUNNER_TEMP/helper.sh" > "$RUNNER_TEMP/helper.out" 2> "$RUNNER_TEMP/helper.err" || helper_rc=$?
unset messages_backup
test "$helper_rc" = 0
test ! -s "$RUNNER_TEMP/helper.err"
echo MESSAGES_EXACT_COPY_PASS
