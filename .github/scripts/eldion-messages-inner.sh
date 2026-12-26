#!/usr/bin/env bash
# Inner step for the existing reviewed offline restore only. The parent owns
# source/clone parity, creation receipt and verified teardown on all exits.
set -euo pipefail
umask 077
test "$#" = 5
id=$1
receipt=$2
source_dir=$3
private=$4
owner=$5
[[ "$owner" =~ ^[a-zA-Z0-9_.:-]{12,160}$ ]]
[[ "$id" =~ ^[0-9a-f]{64}$ ]]
test -f "$receipt" && test ! -L "$receipt" || exit 1
grep -Fxq "$id" "$receipt"
test -d "$private" && test ! -L "$private" || exit 1
test -z "${BACKUP_ENCRYPTION_PASSWORD+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}${PGPASSWORD+x}"
stage=$(mktemp -d "$private/messages.XXXXXXXX")
cd "$source_dir"
sha256sum --strict --check - <<'PINS'
a5a2dac97f65fefac16f67bcf23f57ecaa69313d1ca827580dd7953e66743dc3  message-support-lifecycle-candidate.sql
5194354ea1c0baaefbae5add3e5c7920188af4655f459466bb2fff339f099ddb  message-support-lifecycle-rollback.sql
046fd0dfedfb585c67098d77f844f036207456ed165e0d9fcb2009e98414d744  message-support-lifecycle-inspect.sql
5faad8fddb2a921ad787ea04dd8649c2d541063924b78474e5aa510e95be5d08  message-support-lifecycle-rehearse.psql
PINS
for f in message-support-lifecycle-{candidate.sql,rollback.sql,inspect.sql,rehearse.psql}; do
 test -f "$f" && test ! -L "$f" || exit 1
done
docker_local(){ env -i PATH="$PATH" HOME="$stage" docker --host unix:///var/run/docker.sock "$@"; }
docker_local inspect --type container "$id" | python3 -I -B -S -c '
import sys,json
x,=json.load(sys.stdin)
h=x["HostConfig"]
if not (x["Id"]==sys.argv[1] and x["State"]["Running"]
 and (x["Config"].get("Labels") or {}).get("eldion.messages.owner")==sys.argv[2]
 and x["Config"]["Image"]=="supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8"
 and h["NetworkMode"]=="none" and not h["PortBindings"] and not h["Privileged"]
 and not h.get("PidMode") and not h.get("Devices") and not h.get("CapAdd")
 and "/var/lib/postgresql/data" in h.get("Tmpfs",{})
 and not any(m["Type"]=="bind" for m in x["Mounts"])): sys.exit(1)
' "$id" "$owner"
offline_sql(){ docker_local exec -i "$id" sh -ec 'exec env -i PATH="$PATH" psql "$@"' sh -X -qAt -w -h /var/run/postgresql -U supabase_admin -d eldion_rehearsal -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@"; }
offline_sql > "$stage/guard" 2>"$stage/guard.err" <<'SQL'
select current_database()='eldion_rehearsal' and current_user='supabase_admin'
 and inet_client_addr() is null and current_setting('cron.launch_active_jobs')='off'
 and current_setting('max_worker_processes')='0'
 and pg_has_role(current_user,'postgres','SET')
 and (select rolsuper from pg_roles where rolname=current_user)
 and not (select rolsuper from pg_roles where rolname='postgres')
 and not exists(select from pg_foreign_server) and not exists(select from pg_subscription)
 and not exists(select from pg_stat_activity where datname=current_database()
   and pid<>pg_backend_pid() and backend_type='client backend');
SQL
test ! -s "$stage/guard.err"
printf 't\n' | cmp -s - "$stage/guard"
tar -cf - message-support-lifecycle-{candidate.sql,rollback.sql,inspect.sql,rehearse.psql} |
 docker_local exec -i "$id" sh -ec 'umask 077; mkdir /tmp/messages-offline; tar -xf - -C /tmp/messages-offline'
offline_sql -v isolated_messages_restore=true -f /tmp/messages-offline/message-support-lifecycle-rehearse.psql > "$stage/out" 2> "$stage/err"
test ! -s "$stage/err"
sed '/^$/d' "$stage/out" | cmp -s - <(printf '%s\n' 'PASS messages offline restore, rows, ACL, RLS, apply, rollback and reapply')
echo MESSAGES_ISOLATED_SQL_PASS_PENDING_PARENT_CLEANUP
