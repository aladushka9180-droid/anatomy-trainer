#!/usr/bin/env bash
# Executed only in a read-only container with --network=none. Every file it creates is under /tmp.
set -euo pipefail
export LC_ALL=C PGHOST=/tmp PGUSER=postgres PGDATABASE=postgres
unset PGPORT PGDATABASE_URL PGPASSFILE PGPASSWORD
umask 077
cd /tmp
step=bootstrap
trap 'rc=$?; if test "$rc" -ne 0; then echo "STOP isolated phase=$step"; fi' EXIT
test "$(id -u)" -ne 0
test "$(find /sys/class/net -mindepth 1 -maxdepth 1 -printf '%f ')" = "lo "
initdb -D /tmp/pgdata -A trust --encoding=UTF8 --locale=C --no-sync >/tmp/init.log 2>&1
pg_ctl -D /tmp/pgdata -o "-c listen_addresses='' -c unix_socket_directories='/tmp' -c log_statement=none -c log_min_error_statement=panic -c statement_timeout=45000 -c lock_timeout=3000 -c max_connections=12" -l /tmp/pg.log -w start >/tmp/start.log 2>&1
q(){ psql -X -Aqt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@" 2>/tmp/errors; }
test "$(q -c "select current_setting('server_version_num')::int/10000=17 and inet_server_addr() is null and current_database()='postgres' and current_setting('listen_addresses')=''")" = t
apply_file(){
  step="$1"
  if ! q -f "/input/$1.sql" >/tmp/out; then
    # Return only an SQLSTATE and line number from a fixed psql diagnostic.
    sed -nE 's#^psql:/input/[a-z-]+\.sql:([0-9]{1,7}): (ERROR|FATAL):  ([0-9A-Z]{5})$#line=\1 sqlstate=\3#p' /tmp/errors |head -n 1
    exit 1
  fi
}
apply_file bootstrap
apply_file fixture
apply_file schema
step=empty
test "$(q -c "select to_regclass('public.bookings') is not null and to_regnamespace('minuta_hot') is null and not exists(select 1 from public.bookings) and not exists(select 1 from auth.users)")" = t
echo 'PASS isolated empty public schema imported into PostgreSQL 17 with no network'
snapshot(){
  q -c 'begin read only; set local search_path=pg_catalog;' -f /input/catalog.sql -c 'rollback;' >"/tmp/$1"
  test "$(wc -l <"/tmp/$1")" = 40
}
snapshot before
test "$(grep -c '^reserved|[^|]*|f|' before)" = 10
test "$(grep -c '^role|[^|]*|t|' before)" = 3
tables=$(grep -c '^table|[^|]*|t|' before || true)
functions=$(grep -c '^function|[^|]*|t|' before || true)
echo "Prerequisites tables=$tables/15 functions=$functions/12"
test "$tables" = 15 && test "$functions" = 12 || exit 1
apply_file forward
step=installed
snapshot after
test "$(grep -c '^reserved|[^|]*|t|' after)" = 10
test "$(q -c "select count(*)=5 and bool_and(relrowsecurity) from pg_class where relnamespace='minuta_hot'::regnamespace and relkind='r'")" = t
test "$(q -c "select not has_schema_privilege('anon','minuta_hot','usage') and not has_schema_privilege('authenticated','minuta_hot','usage') and not has_function_privilege('anon','public.write_minuta_hot_window_v1(uuid,uuid,jsonb)','execute') and has_function_privilege('authenticated','public.write_minuta_hot_window_v1(uuid,uuid,jsonb)','execute') and not has_function_privilege('authenticated','public.lookup_minuta_hot_move_v1(uuid,uuid)','execute')")" = t
echo 'PASS candidate installed; 10 names, five RLS tables and write boundaries verified'
apply_file rollback
step=restored
snapshot restored
cmp -s before restored
test "$(q -c "select to_regnamespace('minuta_hot') is null and not exists(select 1 from public.bookings)")" = t
echo 'PASS rollback 40/40 compared inside disposable instance'
step=shutdown
pg_ctl -D /tmp/pgdata -m fast -w stop >/tmp/stop.log 2>&1
echo 'PASS disposable cluster stopped'