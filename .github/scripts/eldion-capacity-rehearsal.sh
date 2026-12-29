set -euo pipefail
umask 077
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p' | head -n 1)" = "c982801d168ed85032524657f06a8a9abc33893f"
source_path=.github/workflows/eldion-verify-archive-access.yml
test "$(git hash-object --no-filters "$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
python3 - "$source_path" <<'PY'
from pathlib import Path
import os, sys, textwrap
parts=Path(sys.argv[1]).read_text().split('      - name: Verify access on isolated PostgreSQL with no network\n')
if len(parts)!=2: raise SystemExit('archive tool boundary changed')
script=textwrap.dedent(parts[1].split('        run: |\n',1)[1])
if script.count('$RUNNER_TEMP/encrypted/')!=1: raise SystemExit('archive path drift')
script=script.replace('$RUNNER_TEMP/encrypted/','$RUNNER_TEMP/sealed/')
(Path(os.environ['RUNNER_TEMP'])/'capacity-check.sh').write_text(script, encoding='utf-8')
PY
cat >> "$RUNNER_TEMP/capacity-check.sh" <<'CAPACITY'

stage=capacity-isolation
test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$db")" = none
test "$(docker inspect -f '{{len .HostConfig.PortBindings}}' "$db")" = 0
test "$(sql -c "select current_database()='eldion_rehearsal' and current_setting('max_worker_processes')='0' and current_setting('cron.launch_active_jobs')='off'")" = t

# Compare hashes inside the private directory. No retained row or identifier.
capacity_snapshot(){
  sql -f - > "$1" 2>snap.err <<'SQL'
begin isolation level repeatable read read only;
select count(*),sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8'))
  from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from public.organization_memberships t) s;
select count(*),sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8'))
  from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from public.locations t) s;
select count(*),sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8'))
  from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from public.minuta_org_plan_contour_v233 t) s;
select count(*),sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8'))
  from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from public.minuta_org_licenses_v233 t) s;
select count(*),sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8'))
  from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from public.minuta_org_plans_v233 t) s;
select count(*),sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8'))
  from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from public.minuta_org_license_receipts_v233 t) s;
commit;
SQL
  test "$(wc -l < "$1")" = 6
}
capacity_snapshot original.sha
step=0
for action in apply rollback apply; do
  step=$((step+1))
  stage="capacity-$action"
  file="minuta-online-booking/sql-candidates/org-plan-license/capacity/$action.sql"
  git -C "$GITHUB_WORKSPACE" cat-file blob "HEAD:$file" > step.sql
  case "$action" in
    apply) expected=49afdd62116bb43fc6c7c9b31ed3129e8402c105f17d1f63bb30eeee74cd9cf1 ;;
    rollback) expected=b20ce9ffd1666e0f7f5efce0a4835f74c6c56402e13daaa30704432e669d339b ;;
  esac
  test "$(sha256sum step.sql | cut -d' ' -f1)" = "$expected"
  docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -U postgres \
    -d eldion_rehearsal -f - < step.sql > step.out 2>step.err
  test ! -s step.out
  test ! -s step.err
  stage=capacity-preservation
  sql < roles.sql > result.json 2>access.err
  python3 compare.py >check.log 2>&1
  capacity_snapshot current.sha
  cmp -s original.sha current.sha
  echo "CAPACITY_OK $step $action $expected ACL+data"
done
stage=capacity-cleanup
cleanup
test ! -e "$private"
trap - EXIT
CAPACITY
test -f "$RUNNER_TEMP/sealed/SHA256SUMS"
test "$(wc -l < "$RUNNER_TEMP/sealed/SHA256SUMS")" = 4
(cd "$RUNNER_TEMP/sealed" && sha256sum --strict -c SHA256SUMS >/dev/null)
bash -n "$RUNNER_TEMP/capacity-check.sh"
bash "$RUNNER_TEMP/capacity-check.sh"
name="eldion-verify-access-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
test -z "$(docker ps -aq --filter "name=^/$name$")"
echo 'CAPACITY_CLEANUP_OK'
