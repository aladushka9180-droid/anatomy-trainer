set -euo pipefail
umask 077
[[ "$#" = 0 || ( "$#" = 1 && "$1" = --metadata-only ) ]] || exit 1
if test -n "${BACKUP_ENCRYPTION_PASSWORD-}"; then
  visit194_backup="$BACKUP_ENCRYPTION_PASSWORD"
  export -n visit194_backup
  unset BACKUP_ENCRYPTION_PASSWORD
fi
test -n "${VISIT194_METADATA_TOKEN-}"
visit194_metadata="$VISIT194_METADATA_TOKEN"
export -n visit194_metadata
unset VISIT194_METADATA_TOKEN
expected_parent=b8eb30ae1496dbc2dd82b9ebfbc5e5fe1434b7b5
visit194_head=38f774d70aeab40ef64ef5ee604ab586fe51bf21
test "$GITHUB_REPOSITORY" = aladushka9180-droid/anatomy-trainer
test "$GITHUB_REF" = refs/heads/main
test "$GITHUB_RUN_ATTEMPT" = 1
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
parents="$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')"
test "$parents" = "$expected_parent"
test -z "${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${PGHOST+x}${PGSERVICE+x}${PGPASSWORD+x}"

# Read only public GitHub metadata. No database credentials are used here.
VISIT194_METADATA_TOKEN="$visit194_metadata" python3 -I -S -B - "$GITHUB_SHA" "$visit194_head" <<'VISIT194_REFS'
import json, os, sys, urllib.error, urllib.request
base='https://api.github.com/repos/aladushka9180-droid/anatomy-trainer/'
token=os.environ.pop('VISIT194_METADATA_TOKEN','')
if not token: raise SystemExit('VISIT194_METADATA_TOKEN_MISSING')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None
opener=urllib.request.build_opener(NoRedirect)
def read(path):
    if path not in ('git/ref/heads/main','pulls/194'): raise SystemExit('VISIT194_METADATA_PATH')
    req=urllib.request.Request(base+path,headers={'Accept':'application/vnd.github+json','User-Agent':'Eldion-visit194-rehearsal','Authorization':'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'})
    try:
        with opener.open(req,timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise SystemExit('VISIT194_METADATA_HTTP_'+str(error.code)) from None
    except (OSError,ValueError):
        raise SystemExit('VISIT194_METADATA_UNAVAILABLE') from None
assert read('git/ref/heads/main')['object']['sha']==sys.argv[1], 'main changed'
pr=read('pulls/194')
assert pr['state']=='open' and pr['head']['sha']==sys.argv[2] and not pr['merged'], 'PR194 changed'
assert pr['base']['ref']=='main', 'PR194 target branch changed'
assert pr['base']['repo']['full_name']=='aladushka9180-droid/anatomy-trainer', 'PR194 base repository changed'
assert pr['head']['repo']['full_name']=='aladushka9180-droid/anatomy-trainer', 'PR194 head repository changed'
VISIT194_REFS
unset visit194_metadata
if test "${1-}" = --metadata-only; then
  unset visit194_backup
  echo "VISIT194_METADATA_OK run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
  exit 0
fi
test -n "${visit194_backup-}"
db="eldion-verify-access-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
initial_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\$")" || exit 1
test -z "$initial_ids"
git fetch --no-tags --depth=1 origin "$expected_parent" "$visit194_head" >/dev/null 2>&1
test "$(git diff --name-only "$expected_parent" HEAD)" = "$(printf '%s\n' .github/scripts/eldion-visit194-v1-rehearsal.sh .github/workflows/eldion-full-recovery-check.yml)"
test "$(git rev-parse "$expected_parent:.github/workflows/eldion-full-recovery-check.yml")" = d872b89a7952af7b32b1d7f42b02442176c8b2be


check="$RUNNER_TEMP/visit194-check-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.sh"
id_file="$RUNNER_TEMP/visit194-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"
test ! -e "$check"; test ! -e "$id_file"
cleanup_source(){ unset visit194_backup; rm -f -- "$check" "$id_file"; }
trap cleanup_source EXIT
test "$(git --no-replace-objects rev-parse "$visit194_head^{commit}")" = "$visit194_head"
source_path=.github/workflows/eldion-verify-archive-access.yml
test "$(git rev-parse "HEAD:$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
test "$(git hash-object --no-filters "$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
python3 -I -S -B - "$source_path" "$check" <<'VISIT194_EXTRACT'
from pathlib import Path
import sys,textwrap
parts=Path(sys.argv[1]).read_text().split('      - name: Verify access on isolated PostgreSQL with no network\n')
assert len(parts)==2, 'archive helper boundary changed'
script=textwrap.dedent(parts[1].split('        run: |\n',1)[1])
assert script.count('$RUNNER_TEMP/encrypted/')==1, 'archive input changed'
script=script.replace('$RUNNER_TEMP/encrypted/','$RUNNER_TEMP/sealed/')
assert script.count('unset password\n')==1
script=script.replace('unset password\n','decrypt configuration.tgz | tar -xzOf - source-config/v204-rights > \"$RUNNER_TEMP/source-config/v204-rights\"\nunset password\n')
assert script.count('-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n')==1
script=script.replace('-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n','-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n  created_id="$(docker --host unix:///var/run/docker.sock inspect --type container -f \'{{.Id}}\' "$db")" || exit 1\n  [[ "$created_id" =~ ^[0-9a-f]{64}$ ]]\n  printf \'%s\\n\' "$created_id" >> "$RUNNER_TEMP/visit194-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"\n')
assert script.count('test -z "$(docker ps -aq --filter name=^/${db}$)"')==2
script=script.replace('test -z "$(docker ps -aq --filter name=^/${db}$)"','helper_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\\$")" || exit 1\ntest -z "$helper_ids"')
Path(sys.argv[2]).write_text(script,encoding='utf-8')
VISIT194_EXTRACT
cat >> "$check" <<'VISIT194_CHECK'

stage=visit194-isolation
test -z "${BACKUP_ENCRYPTION_PASSWORD+x}${password+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}"
test -z "${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${PGHOST+x}${PGSERVICE+x}${PGPASSWORD+x}"
docker --host unix:///var/run/docker.sock inspect --type container "$db" > "$private/visit194-container.json"
visit194_id="$(python3 -I -S -B - "$private/visit194-container.json" "$db" <<'VISIT194_CONTAINER'
import json,re,sys
info=json.load(open(sys.argv[1],encoding='utf-8'))
assert len(info)==1
x=info[0]; h=x['HostConfig']
assert re.fullmatch('[0-9a-f]{64}',x['Id']) and x['Name']=='/'+sys.argv[2] and x['State']['Running']
assert x['Config']['Image']=='supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8'
assert h['NetworkMode']=='none' and not h['PortBindings'] and not h['Privileged']
assert not h.get('PidMode') and not h.get('Devices') and not h.get('CapAdd')
assert '/var/lib/postgresql/data' in h.get('Tmpfs',{})
assert not any(m['Type']=='bind' for m in x['Mounts'])
for value in x['Config'].get('Env') or []:
    assert value.split('=',1)[0] not in ('PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGDATABASE','PGUSER','PGPASSWORD','PGPASSFILE','PGOPTIONS','PGPORT')
print(x['Id'])
VISIT194_CONTAINER
)"
grep -Fxq "$visit194_id" "$RUNNER_TEMP/visit194-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"
test "$(sql -c "select current_database()='eldion_rehearsal' and current_user='supabase_admin'
  and inet_client_addr() is null and current_setting('cron.launch_active_jobs')='off'
  and current_setting('max_worker_processes')='0'
  and not exists(select from pg_stat_activity where datname=current_database()
    and pid<>pg_backend_pid() and backend_type='client backend')" </dev/null)" = t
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
stage=visit194-access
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
stage=visit194-rehearsal
cd "$GITHUB_WORKSPACE"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
owner="$private/visit194"
mkdir -m 700 "$owner" "$owner/scripts" "$owner/recovery"
git --no-replace-objects cat-file blob "38f774d70aeab40ef64ef5ee604ab586fe51bf21:minuta-online-booking/supabase-migration-v188.sql" > "$owner/supabase-migration-v188.sql"
git --no-replace-objects cat-file blob "38f774d70aeab40ef64ef5ee604ab586fe51bf21:minuta-online-booking/supabase-migration-v188-rollback.sql" > "$owner/supabase-migration-v188-rollback.sql"
git --no-replace-objects cat-file blob "38f774d70aeab40ef64ef5ee604ab586fe51bf21:minuta-online-booking/supabase-migration-v189.sql" > "$owner/supabase-migration-v189.sql"
git --no-replace-objects cat-file blob "38f774d70aeab40ef64ef5ee604ab586fe51bf21:minuta-online-booking/supabase-migration-v189-rollback.sql" > "$owner/supabase-migration-v189-rollback.sql"
git --no-replace-objects cat-file blob "38f774d70aeab40ef64ef5ee604ab586fe51bf21:minuta-online-booking/scripts/same-location-v189-bundle.mjs" > "$owner/scripts/same-location-v189-bundle.mjs"
cat > "$owner/recovery/same-location-194.mjs" <<'VISIT194_mjs'
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Owner-only input for the already verified, networkless full recovery container.
// No connection parameters, data export, or production mode.
const pinned = {
  'scripts/same-location-v189-bundle.mjs':'004ef93b470911af62349a5a65ac48bb523f0dcc712e0e7a5b07f013d0388137',
  'supabase-migration-v188.sql':'fa695065dcdd7cd6c49ae069a014e24356d8b7c3505f5b0fea5da12c75ac430d',
  'supabase-migration-v188-rollback.sql':'02a77da3a697d7f170ea404f4e94a35b0198869cb4fc7cee84779c416c5bc346',
  'supabase-migration-v189.sql':'8af744577c55ba5a797254b61a5ef35f08a690b2219fe71cfd77ec4e2caa8f2e',
  'supabase-migration-v189-rollback.sql':'fd21bf139f3393806d326a14c318754709a86ff0c3772eba87f37ac4a29f15af'
};
for (const [file, digest] of Object.entries(pinned)) {
  const source = readFileSync(new URL('../'+file, import.meta.url),'utf8').replaceAll('\r\n','\n');
  assert.equal(createHash('sha256').update(source).digest('hex'),digest,file);
}
const { bundle } = await import('../scripts/same-location-v189-bundle.mjs');
const single = 'public.book_minuta_appointment_v2(uuid,text,uuid,uuid,date,time without time zone,text,text,integer,integer)';
const route = 'public.book_minuta_multi_service_route_v167(uuid,text,uuid,text,text,jsonb)';
const wrapper = 'public.book_minuta_same_location_route_v189(uuid,text,text,jsonb)';
const internal = 'public.book_minuta_multi_resource_route_v176(uuid,text,text,jsonb,jsonb)';
const tables = ['public_route_travel_evidence_v176','public_multi_resource_routes_v176','public_multi_resource_route_items_v176'];
export const isolation = `do $isolation$
begin
  if (current_database()='eldion_rehearsal' and current_user='postgres'
      and inet_client_addr() is null and current_setting('cron.launch_active_jobs',true)='off'
      and current_setting('max_worker_processes')='0'
      and not exists(select from pg_stat_activity where datname=current_database()
        and pid<>pg_backend_pid() and backend_type='client backend')) is not true
  then raise exception 'visit194_wrong_target'; end if;
  if (select obj_description(oid,'pg_proc') like 'minuta_atomic_create_v153:sha256=%'
      and encode(extensions.digest(convert_to(replace(prosrc,chr(13),''),'UTF8'),'sha256'),'hex')
      ='5920e1426745c8c5425cb15822474952557781b9959d3557f9f3b965e2aae1be'
      from pg_proc where oid='${single}'::regprocedure) is not true
  then raise exception 'visit194_legacy_drift'; end if;
end $isolation$;`;
const snapshot = `select p.oid,pg_get_functiondef(p.oid) def,p.proacl,p.proowner,obj_description(p.oid,'pg_proc') marker
from pg_proc p where p.oid in ('${single}'::regprocedure,'${route}'::regprocedure)`;
const rows = `select 'b' kind,id,sha256(convert_to(to_jsonb(b)::text,'UTF8')) digest from public.bookings b
union all select 'r',request_id,sha256(convert_to(to_jsonb(r)::text,'UTF8')) from public.public_multi_service_routes_v167 r`;
const unchanged = (before,sql) => `exists((table pg_temp.${before} except all (${sql}))
  union all ((${sql}) except all table pg_temp.${before}))`;
export const rehearsal = `${isolation}
set statement_timeout='100s';
do $fresh$ begin
  if to_regprocedure('${internal}') is not null or to_regprocedure('${wrapper}') is not null
     or ${tables.map(t=>"to_regclass('public."+t+"') is not null").join(' or ')}
  then raise exception 'visit194_require_clean_restore'; end if;
end $fresh$;
create temp table visit194_functions as ${snapshot};
create temp table visit194_rows as ${rows};
${['apply','rollback','apply'].map((direction,index)=>`
${bundle(direction)}
do $verify194$ begin
  if ${unchanged('visit194_functions',snapshot)} or ${unchanged('visit194_rows',rows)}
    or ${tables.map(t=>'exists(table public.'+t+')').join(' or ')}
  then raise exception 'visit194_content_changed'; end if;
  if exists(select from pg_proc where oid in ('${wrapper}'::regprocedure,'${internal}'::regprocedure)
    and (not prosecdef or proconfig is distinct from array['search_path=""']::text[]
      or proowner<>'postgres'::regrole)) then raise exception 'visit194_rpc_metadata'; end if;
end $verify194$;
set role service_role;
do $probe$ begin
  begin
    perform public.book_minuta_same_location_route_v189(null,null,null,'[]'::jsonb);
    raise exception 'visit194_empty_accepted';
  exception when ${direction==='apply'?"sqlstate '22023'":"insufficient_privilege"} then
    ${direction==='apply'?"if sqlerrm <> 'same_location_route_size_invalid' then raise; end if;":"if sqlerrm not like '%book_minuta_same_location_route_v189%' then raise; end if;"}
  end;
end $probe$;
reset role;
select 'VISIT194_${index+1}_${direction}_OK';`).join('\n')}`;
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) process.stdout.write(rehearsal+'\n');
VISIT194_mjs
cat > "$owner/recovery/same-location-194.sh" <<'VISIT194_sh'
#!/usr/bin/env bash
# Called only by ROOT after full restore and ACL verification, before teardown.
set -euo pipefail
umask 077
[[ "${GITHUB_ACTIONS:-}" == true && "${GITHUB_REF:-}" == refs/heads/main ]]
[[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ ]]
[[ "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
[[ "${VISIT194_VERIFIED_RESTORE:-}" =~ ^[a-f0-9]{64}$ ]]
db="eldion-verify-access-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
engine=(docker --host unix:///var/run/docker.sock)
"${engine[@]}" inspect --type container "$VISIT194_VERIFIED_RESTORE" | node -e '
const assert=require("node:assert/strict");
const all=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
assert.equal(all.length,1);
const x=all[0],h=x.HostConfig;
assert.equal(x.Id,process.env.VISIT194_VERIFIED_RESTORE);
assert.equal(x.Name,"/"+process.argv[1]);
assert.equal(x.Config.Image,"supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8");
assert.ok(x.State.Running && h.NetworkMode==="none" && !h.Privileged && !h.PidMode);
assert.ok(!Object.keys(h.PortBindings||{}).length && !h.Devices?.length && !h.CapAdd?.length);
assert.ok(Object.hasOwn(h.Tmpfs,"/var/lib/postgresql/data") && !x.Mounts.some(m=>m.Type==="bind"));
assert.ok(!x.Config.Env.some(e=>/^PG(HOST|HOSTADDR|SERVICE|SERVICEFILE|DATABASE|USER|PASSWORD|PASSFILE|OPTIONS|PORT)=/.test(e)));
' "$db"
dir="$(cd "$(dirname "$0")" && pwd)"
result="$(node "$dir/same-location-194.mjs" |
  "${engine[@]}" exec -i "$VISIT194_VERIFIED_RESTORE" psql -X -qAt -w -h /var/run/postgresql \
    -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -U postgres -d eldion_rehearsal -f - 2> >(sed -nE 's/^psql:(<stdin>|-):([0-9]+): ERROR: +([A-Z0-9]{5}).*/visit194 line=\2 state=\3/p' >&2))"
test "$result" = "$(printf '%s\n' VISIT194_1_apply_OK VISIT194_2_rollback_OK VISIT194_3_apply_OK)"
echo "VISIT194_REHEARSAL_OK main=$GITHUB_SHA run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
VISIT194_sh
test "$(sha256sum "$owner/supabase-migration-v188.sql" | cut -d' ' -f1)" = fa695065dcdd7cd6c49ae069a014e24356d8b7c3505f5b0fea5da12c75ac430d
test "$(sha256sum "$owner/supabase-migration-v188-rollback.sql" | cut -d' ' -f1)" = 02a77da3a697d7f170ea404f4e94a35b0198869cb4fc7cee84779c416c5bc346
test "$(sha256sum "$owner/supabase-migration-v189.sql" | cut -d' ' -f1)" = 8af744577c55ba5a797254b61a5ef35f08a690b2219fe71cfd77ec4e2caa8f2e
test "$(sha256sum "$owner/supabase-migration-v189-rollback.sql" | cut -d' ' -f1)" = fd21bf139f3393806d326a14c318754709a86ff0c3772eba87f37ac4a29f15af
test "$(sha256sum "$owner/scripts/same-location-v189-bundle.mjs" | cut -d' ' -f1)" = 004ef93b470911af62349a5a65ac48bb523f0dcc712e0e7a5b07f013d0388137
test "$(sha256sum "$owner/recovery/same-location-194.mjs" | cut -d' ' -f1)" = 74945a89e87cd22b0d2e3956c1ee54e5470f79289a27481f81ddacc3a2c342ba
test "$(sha256sum "$owner/recovery/same-location-194.sh" | cut -d' ' -f1)" = fdd31aee42be815af9307bf6566bbf8ed00b2b15057f87d80eb4e5915f519295
bash -n "$owner/recovery/same-location-194.sh"
if ! env -i PATH="$PATH" HOME="$private" GITHUB_ACTIONS=true RUNNER_OS=Linux \
 GITHUB_REF="$GITHUB_REF" GITHUB_SHA="$GITHUB_SHA" \
 GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
 VISIT194_VERIFIED_RESTORE="$visit194_id" bash "$owner/recovery/same-location-194.sh" \
 > "$private/visit194-result.log" 2> "$private/visit194-error.log"; then
  grep -E '^visit194 line=[0-9]+ state=[A-Z0-9]{5}$' "$private/visit194-error.log" >&2 || true
  exit 1
fi
test "$(cat "$private/visit194-result.log")" = "VISIT194_REHEARSAL_OK main=$GITHUB_SHA run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
test ! -s "$private/visit194-error.log"
VISIT194_CHECK
test -f "$RUNNER_TEMP/sealed/SHA256SUMS"
test "$(wc -l < "$RUNNER_TEMP/sealed/SHA256SUMS")" = 4
(cd "$RUNNER_TEMP/sealed" && sha256sum --strict -c SHA256SUMS >/dev/null)
bash -n "$check"
rc=0
BACKUP_ENCRYPTION_PASSWORD="$visit194_backup" bash "$check" || rc=$?
unset visit194_backup
remaining_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\$")" || exit 1
test -z "$remaining_ids"
if test -s "$id_file"; then
  checked_ids=0
  while IFS= read -r saved_id; do
    [[ "$saved_id" =~ ^[0-9a-f]{64}$ ]] || exit 1
    remaining_exact="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "id=$saved_id")" || exit 1
    test -z "$remaining_exact" || exit 1
    checked_ids=$((checked_ids+1))
  done < "$id_file"
  test "$checked_ids" -gt 0
  echo "VISIT194_CLEANUP_VERIFIED run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT ids=$checked_ids"
else
  echo 'VISIT194_CLEANUP_NAME_ONLY no identity receipt' >&2
  test "$rc" != 0 || exit 1
fi
test "$rc" = 0
echo "VISIT194_TEARDOWN_OK run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
echo "VISIT194_REHEARSAL_OK head=38f774d70aeab40ef64ef5ee604ab586fe51bf21 run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
