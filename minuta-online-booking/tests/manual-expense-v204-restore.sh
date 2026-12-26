#!/usr/bin/env bash
# Source only in the full isolated restore after verification of the deployed schema.
set -euo pipefail
stage=expense-isolation
[[ "$db" == "eldion-db-$GITHUB_RUN_ID" && "$GITHUB_RUN_ID" =~ ^[0-9]+$ ]]
test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$db")" = none
test "$(docker inspect -f '{{len .HostConfig.PortBindings}}' "$db")" = 0
app="$GITHUB_WORKSPACE/minuta-online-booking"
pg204() {
  docker exec -i "$db" psql -X -Atq -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -U "$1" -d eldion_rehearsal 2>"$root/expense.err" || {
    grep -Eo 'ERROR:  [A-Z0-9]{5}' "$root/expense.err" || true
    exit 1
  }
}
test "$(pg204 postgres <<<"select current_database()='eldion_rehearsal' and current_setting('cron.launch_active_jobs')='off'
  and to_regclass('public.certificate_design_issues') is not null
  and to_regprocedure('public.minuta_payroll_received_v202(uuid,uuid,integer)') is not null;")" = t
stage=expense-migration
pg204 postgres < "$app/supabase-migration-v204-manual-expense-edit.sql" > /dev/null
stage=expense-rollback
pg204 postgres < "$app/recovery/rollback-manual-expense-edit-v204.sql" > /dev/null
stage=expense-reapply
pg204 postgres < "$app/supabase-migration-v204-manual-expense-edit.sql" > /dev/null
stage=expense-scenarios
pg204 supabase_admin < "$app/tests/manual-expense-v204-integration.sql" | grep -Fx 'PASS v204 expense correction'
