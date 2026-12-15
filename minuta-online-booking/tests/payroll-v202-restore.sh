#!/usr/bin/env bash
# Sourced only inside the disposable access rehearsal after its inventory matched.
set -euo pipefail
stage=payroll-isolation
test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$db")" = none
test "$(docker inspect -f '{{len .HostConfig.PortBindings}}' "$db")" = 0
a="$GITHUB_WORKSPACE/minuta-online-booking"
pg202(){ docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -U postgres -d eldion_rehearsal "$@"; }
test "$(pg202 -c "select current_database()='eldion_rehearsal' and current_setting('cron.launch_active_jobs')='off'" </dev/null)" = t
check202(){
  local operation="$1"
  stage="payroll-$operation"
  (cd "$a"; bash recovery/render-payroll-v202.sh "$operation") > operation.sql
  pg202 -f - <operation.sql >pay.log 2>&1 || { classify pay.log; exit 1; }
  echo "PASS payroll $operation"
}
check202 before
check202 rehearse
check202 before
check202 apply
stage=payroll-scenarios
sql -f - < "$a/tests/payroll-receipts-v202-integration.sql" >pay.log 2>&1 || { classify pay.log; exit 1; }
grep -q '^PASS v202 roles, adjustments, full vs split, retries, reversal, approval' pay.log
echo 'PASS isolated payroll scenarios, reversals, approvals and role boundaries'
stage=payroll-rollback
sed -e '/^\\ir payroll-v202-check.sql$/ { ' -e "r $a/recovery/payroll-v202-check.sql" -e 'd' -e '}' "$a/recovery/rollback-payroll-calculation-v202.sql" | pg202 -f - >pay.log 2>&1 || { classify pay.log; exit 1; }
check202 rollback
echo 'PASS calculation rollback preserves the scoped workspace and policies'
(cd "$a"; bash recovery/render-payroll-v202.sh reapply) > operation.sql
pg202 -f - <operation.sql >pay.log 2>&1 || { classify pay.log; exit 1; }
check202 after
stage=restored-integration-counts
sql -f - < "$a/recovery/connection-counts-v202.sql" > restored-counts.log 2>&1 || { classify restored-counts.log; exit 1; }
echo 'Configuration on the restored checkpoint (scheduler history may be absent)'
grep -Ex 'external=[0-9]+,webhooks=[0-9]+,yandex=[0-9]+,payment=[0-9]+,telegram=[0-9]+,other_channels=[0-9]+,jobs=[0-9]+,successful=[0-9]+' restored-counts.log
