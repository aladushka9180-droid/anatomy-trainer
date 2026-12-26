#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
container="${1:?}"
private_log="${2:?}"
result="${3:?}"
script_dir="$(cd "$(dirname "$0")" && pwd)"
test "$container" = "minuta-restore-${GITHUB_RUN_ID:?}"
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$container")" = none
for step in apply rollback apply; do
  node "$script_dir/same-location-v189-bundle.mjs" "$step" |
    docker exec -i "$container" psql -U postgres -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate >>"$private_log" 2>&1
done
jq '. + {candidateMigrationApplied:true,candidateRollbackVerified:true,candidateReapplied:true,visitLegacyCountsAndFunctionsVerified:true,visitRoleChecksVerified:true}' "$result" > "$result.candidate"
mv "$result.candidate" "$result"
