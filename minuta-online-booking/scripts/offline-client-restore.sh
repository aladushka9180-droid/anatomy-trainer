#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
container="${1:?}"; private_log="${2:?}"; result="${3:?}"
[[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ ]]
test "$container" = "minuta-restore-$GITHUB_RUN_ID"
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$container")" = none
test "$private_log" = "${RUNNER_TEMP:?}/minuta-restore-private.log"
test "$result" = "$RUNNER_TEMP/minuta-ephemeral-restore.json"
jq -e '.status=="success" and .networkMode=="none" and .productionWritten==false and .testDatabaseWritten==false' "$result" >/dev/null
dir="$(cd "$(dirname "$0")" && pwd)"
apply=66db8305f28416b0e352099b98fce6d56ccb820c96d7e10ecef701794f09830a
rollback=3ce3980fbf81c761c52ed4afe16742c4fb30e985275224a8bc0e907a2c37fec5
test "$(sha256sum "${MINUTA_RESTORE_MIGRATION_SQL:?}" | cut -d' ' -f1)" = "$apply"
test "$(sha256sum "${MINUTA_RESTORE_ROLLBACK_SQL:?}" | cut -d' ' -f1)" = "$rollback"
# No host connection strings. The container is created for this job and has no network.
run_sql() {
  docker exec -i "$container" psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate < "$1" >>"$private_log" 2>&1
}
run_sql "$dir/offline-client-absent.sql"
run_sql "$MINUTA_RESTORE_MIGRATION_SQL"
run_sql "$dir/offline-client-verify.sql"
run_sql "$MINUTA_RESTORE_ROLLBACK_SQL"
run_sql "$dir/offline-client-absent.sql"
run_sql "$MINUTA_RESTORE_MIGRATION_SQL"
run_sql "$dir/offline-client-verify.sql"
jq --arg apply "$apply" --arg rollback "$rollback" '. + {candidateMigrationApplied:true,candidateRollbackVerified:true,candidateReapplied:true,candidateRoleGuardVerified:true,candidateSqlSha256:$apply,rollbackSqlSha256:$rollback}' "$result" > "$result.candidate"
mv "$result.candidate" "$result"
