#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ ]]
test -f "${MINUTA_RESTORE_SOURCE_DUMP:?}"
test -d "${RUNNER_TEMP:?}"

script_dir="$(cd "$(dirname "$0")" && pwd)"
container="minuta-restore-$GITHUB_RUN_ID"
container_active=true
private_log="$RUNNER_TEMP/minuta-restore-private.log"
result="$RUNNER_TEMP/minuta-ephemeral-restore.json"
stage=container-start

cleanup() {
  if [[ "$container_active" == true ]]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
  rm -f -- "$private_log" "$RUNNER_TEMP/source.toc" "$RUNNER_TEMP/public.toc" \
    "$RUNNER_TEMP/public-post-data.sql" "$RUNNER_TEMP/filtered-post-data.sql" \
    "$RUNNER_TEMP/auth-placeholders.sql" \
    "$RUNNER_TEMP/offline-offer.toc" "$RUNNER_TEMP/offline-offer.ddl" "$RUNNER_TEMP/offline-offer.sql"
}
trap cleanup EXIT
trap 'code=$?; printf "Ephemeral restore failed at stage %s (exit %s); private database output withheld\n" "$stage" "$code" >&2' ERR

docker pull postgres:17 >/dev/null
docker run --detach --rm --network none --name "$container" --memory=3g --pids-limit=256 \
  -e POSTGRES_PASSWORD=isolated-ephemeral-only postgres:17 >/dev/null
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$container")" = none

for attempt in $(seq 1 30); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null

stage=bootstrap
docker cp "$MINUTA_RESTORE_SOURCE_DUMP" "$container:/tmp/source.dump" >/dev/null
docker cp "$script_dir/crm-snapshot-offline-bootstrap.sql" "$container:/tmp/bootstrap.sql" >/dev/null
docker exec "$container" psql -U postgres -X -q -v ON_ERROR_STOP=1 \
  -v VERBOSITY=sqlstate -f /tmp/bootstrap.sql >"$private_log" 2>&1

stage=archive-list
docker exec "$container" pg_restore --list /tmp/source.dump > "$RUNNER_TEMP/source.toc" 2>>"$private_log"
node "$script_dir/crm-snapshot-toc.mjs" toc "$RUNNER_TEMP/source.toc" "$RUNNER_TEMP/public.toc"
docker cp "$RUNNER_TEMP/public.toc" "$container:/tmp/public.toc" >/dev/null

for section in pre-data data post-data; do
  stage="archive-$section"
  docker exec "$container" pg_restore --use-list=/tmp/public.toc --no-owner --no-privileges \
    --section="$section" --file="/tmp/$section.sql" /tmp/source.dump >>"$private_log" 2>&1
done

docker cp "$container:/tmp/post-data.sql" "$RUNNER_TEMP/public-post-data.sql" >/dev/null
offer_args=()
if [[ "${MINUTA_RESTORE_CANDIDATE_VERSION:-}" == offline-client ]]; then
  stage=select-offer-definitions
  node "$script_dir/offline-client-offers.mjs" "$RUNNER_TEMP/source.toc" "$RUNNER_TEMP/offline-offer.toc"
  docker cp "$RUNNER_TEMP/offline-offer.toc" "$container:/tmp/offline-offer.toc" >/dev/null
  stage=extract-offer-definitions
  docker exec "$container" pg_restore --use-list=/tmp/offline-offer.toc --no-owner --no-privileges \
    --section=pre-data --file=/tmp/offline-offer.ddl /tmp/source.dump >>"$private_log" 2>&1
  docker cp "$container:/tmp/offline-offer.ddl" "$RUNNER_TEMP/offline-offer.ddl" >/dev/null
  offer_args=("$RUNNER_TEMP/offline-offer.ddl" "$RUNNER_TEMP/offline-offer.sql")
fi
stage=strip-outbound-webhooks
node "$script_dir/crm-snapshot-postdata.mjs" \
  "$RUNNER_TEMP/public-post-data.sql" "$RUNNER_TEMP/filtered-post-data.sql" "${offer_args[@]}"
docker cp "$RUNNER_TEMP/filtered-post-data.sql" "$container:/tmp/post-data.sql" >/dev/null

stage=auth-placeholders
node "$script_dir/crm-snapshot-toc.mjs" auth \
  "$RUNNER_TEMP/public-post-data.sql" "$RUNNER_TEMP/auth-placeholders.sql"
docker cp "$RUNNER_TEMP/auth-placeholders.sql" "$container:/tmp/auth-placeholders.sql" >/dev/null

for phase in pre-data data auth-placeholders post-data; do
  if [[ "$phase" == post-data && "${#offer_args[@]}" == 2 ]]; then
    # The helper constructed this file from the exact reviewed Git bodies.
    # No private table, data, ACL or archive-supplied DDL is loaded.
    stage=load-verified-offer-dependencies
    docker cp "$RUNNER_TEMP/offline-offer.sql" "$container:/tmp/offline-offer.sql" >/dev/null
    docker exec "$container" psql -U postgres -X -q -v ON_ERROR_STOP=1 \
      -v VERBOSITY=sqlstate -f /tmp/offline-offer.sql >>"$private_log" 2>&1
  fi
  stage="load-$phase"
  if ! docker exec "$container" psql -U postgres -X -q -v ON_ERROR_STOP=1 \
    -v VERBOSITY=sqlstate -f "/tmp/$phase.sql" >>"$private_log" 2>&1; then
    echo "Ephemeral restore load failed at $phase; private SQL output withheld" >&2
    sed -nE 's/^(psql:\/tmp\/[a-z-]+\.sql:[0-9]+: ERROR:  [0-9A-Z]{5}):.*$/\1/p' \
      "$private_log" >&2
    exit 1
  fi
done

if [[ "${#offer_args[@]}" == 2 ]]; then
  stage=confirm-verified-offer-dependencies
  checked="$(docker exec -i "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
    -v VERBOSITY=sqlstate 2>>"$private_log" <<'SQL'
select count(*)=2 and count(distinct t.tgfoid)=2
  and count(*) filter (where t.tgconstraint<>0)=1
  and bool_and(t.tgenabled='O' and t.tgnargs=0 and not t.tgisinternal
    and not has_function_privilege('anon',t.tgfoid,'execute')
    and not has_function_privilege('authenticated',t.tgfoid,'execute')
    and not has_function_privilege('service_role',t.tgfoid,'execute'))
from pg_trigger t join pg_proc p on t.tgfoid=p.oid
where p.pronamespace='minuta_offer_private'::regnamespace;
SQL
)"
  test "$checked" = t
fi
stage=validate-query
relations="$(docker exec "$container" psql -U postgres -X -q -At -v ON_ERROR_STOP=1 \
  -c "select (to_regclass('public.services') is not null)::int||'|'||(to_regclass('public.bookings') is not null)::int;" \
  2>>"$private_log")"
if [[ "$relations" != "1|1" ]]; then
  echo "Required restored tables present (services|bookings): $relations" >&2
  exit 1
fi
if ! docker exec -i "$container" psql -U postgres -X -q -At -v ON_ERROR_STOP=1 \
  -v VERBOSITY=sqlstate <<'SQL' > "$result" 2>>"$private_log"
select jsonb_build_object(
  'schemaVersion', 1,
  'status', 'success',
  'operation', 'ephemeral-production-backup-restore',
  'databaseEngine', current_setting('server_version'),
  'networkMode', 'none',
  'sourceScope', 'public-schema-and-data-with-inert-auth-uuid-placeholders',
  'restoredSchemas', jsonb_build_array('public'),
  'publicTables', (select count(*) from pg_tables where schemaname='public'),
  'publicFunctions', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'),
  'publicIndexes', (select count(*) from pg_indexes where schemaname='public'),
  'publicForeignKeys', (
    select count(*) from pg_constraint c
    join pg_namespace n on n.oid=c.connamespace
    where n.nspname='public' and c.contype='f'
  ),
  'services', (select count(*) from public.services),
  'bookings', (select count(*) from public.bookings),
  'authUuidPlaceholders', (select count(*) from auth.users),
  'authUsersRestored', false,
  'managedSchemasRestored', false,
  'storageMetadataRestored', false,
  'storageObjectsRestored', false,
  'outboundWebhooksRestored', false,
  'productionWritten', false,
  'testDatabaseWritten', false,
  'ephemeralContainerDestroyed', false
)
where to_regclass('public.services') is not null
  and to_regclass('public.bookings') is not null;
SQL
then
  echo 'Ephemeral restore validation query failed; private database output withheld' >&2
  sed -nE 's/^(ERROR:  [0-9A-Z]{5}):.*$/\1/p' "$private_log" >&2
  exit 1
fi

stage=validate-contract
test -s "$result"
jq '{status,publicTables,publicFunctions,publicIndexes,publicForeignKeys,services,bookings,networkMode,productionWritten,testDatabaseWritten}' \
  "$result"
if ! jq -e '
  .status == "success" and
  .publicTables > 0 and
  .publicFunctions > 0 and
  .publicIndexes > 0 and
  .services > 0 and
  .bookings >= 0 and
  .networkMode == "none" and
  .restoredSchemas == ["public"] and
  .authUsersRestored == false and
  .managedSchemasRestored == false and
  .storageMetadataRestored == false and
  .storageObjectsRestored == false and
  .outboundWebhooksRestored == false and
  .productionWritten == false and
  .testDatabaseWritten == false
' "$result" >/dev/null; then
  jq '{status,publicTables,publicFunctions,publicIndexes,publicForeignKeys,services,bookings,networkMode,productionWritten,testDatabaseWritten}' \
    "$result" >&2
  exit 1
fi

if [[ -n "${MINUTA_RESTORE_MIGRATION_SQL:-}" || -n "${MINUTA_RESTORE_ROLLBACK_SQL:-}" ]]; then
  test -f "${MINUTA_RESTORE_MIGRATION_SQL:?}"
  test -f "${MINUTA_RESTORE_ROLLBACK_SQL:?}"
  candidate_version="${MINUTA_RESTORE_CANDIDATE_VERSION:-v177}"
  case "$candidate_version" in v177|v180|v181|v184|v192|v193|remaining-eight|offline-client) ;; *) exit 1 ;; esac
  if [[ "$candidate_version" == offline-client ]]; then
    stage=candidate-offline-client
    bash "$script_dir/offline-client-restore.sh" "$container" "$private_log" "$result"
  elif [[ "$candidate_version" == remaining-eight ]]; then
    stage=candidate-remaining-eight-restored-public
    bash "$script_dir/remaining-eight-restore.sh" "$container" "$private_log" "$result"
  elif [[ "$candidate_version" == v193 ]]; then
    stage=candidate-v193-guarded-rehearsal
    bash "$script_dir/inventory-metadata-v193-restore.sh" "$container" "$private_log" "$result"
  elif [[ "$candidate_version" == v192 ]]; then
    stage=candidate-v192-guarded-rehearsal
    bash "$script_dir/day-actions-v192-restore.sh" "$container" "$private_log" "$result"
  elif [[ "$candidate_version" == v184 ]]; then
    stage=candidate-v184-guarded-rehearsal
    bash "$script_dir/booking-delete-v184-restore.sh" "$container" "$private_log" "$result"
  else
  bookings_before="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
    -c 'select count(*) from public.bookings' 2>>"$private_log")"
  if [[ "$candidate_version" == v181 ]]; then
    baseline="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select md5(pg_get_functiondef('public.process_minuta_auto_completed_visits_v106(integer)'::regprocedure))||'|'||(select count(*) from public.booking_outcomes)||'|'||(select count(*) from public.inventory_movements)||'|'||(select count(*) from public.inventory_stock_balances);" 2>>"$private_log")"
    test -n "$baseline"
  fi
  docker cp "$MINUTA_RESTORE_MIGRATION_SQL" "$container:/tmp/candidate-migration.sql" >/dev/null
  docker cp "$MINUTA_RESTORE_ROLLBACK_SQL" "$container:/tmp/candidate-rollback.sql" >/dev/null
  stage=candidate-apply
  docker exec "$container" psql -U postgres -X -q -v ON_ERROR_STOP=1 \
    -v VERBOSITY=sqlstate -f /tmp/candidate-migration.sql >>"$private_log" 2>&1
  if [[ "$candidate_version" == v181 ]]; then
    applied="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select coalesce(obj_description('public.process_minuta_auto_completed_visits_v106(integer)'::regprocedure,'pg_proc'),'')||'|'||(select count(*) from public.bookings)::text;" 2>>"$private_log")"
    test "$applied" = "minuta:v181:auto-complete-inventory-shortfall|$bookings_before"
  elif [[ "$candidate_version" == v180 ]]; then
    candidate_function="public.book_flexible_appointment_v180(uuid,uuid,date,time without time zone,time without time zone,text,text,text,uuid,integer,integer,text)"
    applied="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select (to_regprocedure('$candidate_function') is not null)::int||'|'||(to_regclass('public.flexible_booking_requests_v180') is not null)::int||'|'||(select count(*) from public.bookings)::text;" 2>>"$private_log")"
    test "$applied" = "1|1|$bookings_before"
  else
    applied="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select (to_regprocedure('public.set_minuta_client_page_settings_v177(uuid,text,text,text,text)') is not null)::int||'|'||(to_regprocedure('public.get_minuta_client_page_settings_v177(uuid)') is not null)::int||'|'||(exists(select 1 from information_schema.columns where table_schema='public' and table_name='organization_client_page_settings' and column_name='porcelain_shade'))::int;" 2>>"$private_log")"
    test "$applied" = '1|1|1'
  fi
  stage=candidate-rollback
  docker exec "$container" psql -U postgres -X -q -v ON_ERROR_STOP=1 \
    -v VERBOSITY=sqlstate -f /tmp/candidate-rollback.sql >>"$private_log" 2>&1
  if [[ "$candidate_version" == v181 ]]; then
    rolled_back="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select md5(pg_get_functiondef('public.process_minuta_auto_completed_visits_v106(integer)'::regprocedure))||'|'||(select count(*) from public.booking_outcomes)||'|'||(select count(*) from public.inventory_movements)||'|'||(select count(*) from public.inventory_stock_balances);" 2>>"$private_log")"
    test "$rolled_back" = "$baseline"
    test "$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select coalesce(obj_description('public.process_minuta_auto_completed_visits_v106(integer)'::regprocedure,'pg_proc'),'');" 2>>"$private_log")" = ''
  elif [[ "$candidate_version" == v180 ]]; then
    rolled_back="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select (to_regprocedure('$candidate_function') is null)::int||'|'||(to_regclass('public.flexible_booking_requests_v180') is not null)::int||'|'||(select count(*) from public.bookings)::text;" 2>>"$private_log")"
    test "$rolled_back" = "1|1|$bookings_before"
  else
    rolled_back="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select (to_regprocedure('public.set_minuta_client_page_settings_v177(uuid,text,text,text,text)') is null)::int||'|'||(to_regprocedure('public.get_minuta_client_page_settings_v177(uuid)') is null)::int;" 2>>"$private_log")"
    test "$rolled_back" = '1|1'
  fi
  stage=candidate-reapply
  docker exec "$container" psql -U postgres -X -q -v ON_ERROR_STOP=1 \
    -v VERBOSITY=sqlstate -f /tmp/candidate-migration.sql >>"$private_log" 2>&1
  if [[ "$candidate_version" == v181 ]]; then
    reapplied="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select coalesce(obj_description('public.process_minuta_auto_completed_visits_v106(integer)'::regprocedure,'pg_proc'),'')||'|'||(select count(*) from public.bookings)||'|'||(select count(*) from public.booking_outcomes)||'|'||(select count(*) from public.inventory_movements)||'|'||(select count(*) from public.inventory_stock_balances);" 2>>"$private_log")"
    test "$reapplied" = "minuta:v181:auto-complete-inventory-shortfall|$bookings_before|${baseline#*|}"
  elif [[ "$candidate_version" == v180 ]]; then
    reapplied="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select (to_regprocedure('$candidate_function') is not null)::int||'|'||(to_regclass('public.flexible_booking_requests_v180') is not null)::int||'|'||(select count(*) from public.bookings)::text;" 2>>"$private_log")"
    test "$reapplied" = "1|1|$bookings_before"
  else
    reapplied="$(docker exec "$container" psql -U postgres -X -qAt -v ON_ERROR_STOP=1 \
      -c "select (to_regprocedure('public.set_minuta_client_page_settings_v177(uuid,text,text,text,text)') is not null)::int||'|'||(to_regprocedure('public.get_minuta_client_page_settings_v177(uuid)') is not null)::int;" 2>>"$private_log")"
    test "$reapplied" = '1|1'
  fi
  jq '. + {candidateMigrationApplied:true,candidateRollbackVerified:true,candidateReapplied:true}' \
    "$result" > "$result.candidate"
  mv "$result.candidate" "$result"
  fi
fi

stage=destroy-container
docker rm -f "$container" >/dev/null
if docker inspect "$container" >/dev/null 2>&1; then
  echo 'Ephemeral restore container still exists after removal' >&2
  exit 1
fi
container_active=false
jq '.ephemeralContainerDestroyed = true' "$result" > "$result.final"
chmod 600 "$result.final"
mv "$result.final" "$result"
jq -e '.ephemeralContainerDestroyed == true' "$result" >/dev/null

echo "Ephemeral production backup restore validated; isolated container destroyed"
