#!/usr/bin/env bash
# Run only inside the disposable PostgreSQL 17 image, read-only filesystem, no network.
set -euo pipefail
test -e /.dockerenv && test "$(id -un)" = postgres
test "$(ls /sys/class/net)" = lo
test ! -e /tmp/isolated
mkdir -m 700 /tmp/isolated
cd /tmp/isolated
export PATH=/usr/lib/postgresql/17/bin:/usr/bin:/bin
initdb --no-sync -D db --auth-local=trust --auth-host=reject --encoding=UTF8 --locale=C >/dev/null
pg_ctl -D db -o "-k /tmp/isolated -c listen_addresses='' -c statement_timeout=20000" -l server.log -w start >/dev/null
trap 'pg_ctl -D db -w -m immediate stop >/dev/null' EXIT
sql() { psql -h /tmp/isolated -p 5432 -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
sql -f /input/setup.sql >setup.log
read -r offer revision < <(sql -F' ' -c 'select id,revision from minuta_hot.offers')
test -n "$offer" && test -n "$revision"
race() {
local prefix="$1" winner second third blocked
local args=(-v "offer=$offer" -v "revision=$revision" -v "source=${source:-}" -v "token=${token:-}")
mkfifo "${prefix}gate"
exec 3<>"${prefix}gate"
sql "${args[@]}" <"${prefix}gate" >"${prefix}won" 3>&- &
winner=$!
printf '%s\n' 'begin;' "\\i /input/${prefix}winner.sql" '\echo held' >&3
for i in {1..100}; do if grep -qx held "${prefix}won"; then break; fi; sleep .05; done
grep -qx ok "${prefix}won" && grep -qx held "${prefix}won" || exit 1
PGAPPNAME=hot_other sql "${args[@]}" -f "/input/${prefix}other.sql" >other &
second=$!
PGAPPNAME=hot_same sql "${args[@]}" -f "/input/${prefix}same.sql" >same &
third=$!
for i in {1..60}; do
 blocked=$(sql -c "select count(*) from pg_stat_activity where application_name in ('hot_other','hot_same') and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0")
 if test "$blocked" = 2; then break; fi
 sleep .05
done
test "$blocked" = 2
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$winner";wait "$second";wait "$third"
grep -qx slot_unavailable other
grep -qx ok same
sql -f "/input/${prefix}assert.sql"
}
race ''
echo 'PASS PostgreSQL 17: two independent waiters blocked at once, one winner, one replay, one conflict, one visit.'
sql -f /input/next.sql >next.log
read -r offer revision token source < <(sql -F' ' -c "select o.id,o.revision,b.manage_token,
 public.quote_minuta_hot_move_v1(b.manage_token,current_date+5,'14:00')->>'sourceRevision'
 from minuta_hot.offers o cross join public.bookings b where o.state='active'")
test -n "$token" && test -n "$source"
race 'move-'
echo 'PASS PostgreSQL 17: one protected move, one replay, one rejected competing booking, correct amount.'
