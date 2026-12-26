#!/usr/bin/env bash
# Owner197-v2 only. Parent owns source parity, physical mount guard and teardown.
set -euo pipefail
umask 077
fail(){ printf '%s\n' OWNER197_V2_INNER_REFUSED; exit 1; }
test "$#" = 5 || fail
id=$1 receipt=$2 source_dir=$3 private=$4 owner=$5
[[ "$id" =~ ^[0-9a-f]{64}$ ]] || fail
[[ "$owner" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$ ]] || fail
test -f "$receipt" && test ! -L "$receipt" || fail
test "$(cat "$receipt" 2>/dev/null)" = "$id" || fail
test -d "$private" && test ! -L "$private" || fail
test -d "$source_dir" && test ! -L "$source_dir" || fail
test -z "${BACKUP_ENCRYPTION_PASSWORD+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}${PGPASSWORD+x}${PGHOST+x}${PGOPTIONS+x}${GH_TOKEN+x}${GITHUB_TOKEN+x}" || fail
if ( : <&3 ) 2>/dev/null; then fail; fi
if ( : <&4 ) 2>/dev/null; then fail; fi
python3 -I -S -B -c '
import os,stat,sys
from pathlib import Path
for raw in sys.argv[1:3]:
 p=Path(raw);s=p.lstat()
 if not(p.is_absolute() and p.resolve()==p and stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o700):sys.exit(1)
p=Path(sys.argv[3]);s=p.lstat()
if not(stat.S_ISREG(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o600 and s.st_size==65 and p.read_bytes()==(sys.argv[4]+"\n").encode()):sys.exit(1)
' "$private" "$source_dir" "$receipt" "$id" 2>/dev/null || fail
stage=$(mktemp -d "$private/owner197-v2.XXXXXXXX" 2>/dev/null) || fail
exec 3>&1
exec >"$stage/inner.stdout" 2>"$stage/inner.stderr"
finish(){ rc=$?; trap - EXIT; if test "$rc" != 0; then printf '%s\n' OWNER197_V2_INNER_REFUSED >&3; fi; exit "$rc"; }
trap finish EXIT
cd "$source_dir"
sha256sum --strict --check - <<'PINS'
7b02b3b8ba299fef9c5a3c2f1ab9d27f5b57df3e295590e32c5b7f71f2587648  entry-guard.sql
192532b1559e791b067af498f006e56b754a470d244dd13f2614ff5ed16470bb  forced-forward.sql
886486f645d87e0ae36ac1d86750c7a7fa1b776e8d60d8542205483734c1242e  forward.sql
741c8c2581c39206b09e97bafbc65ed5be7755040bf5d0fe493be9cc3f25e7af  preflight.sql
c6f50c06c4e7e716ebacc16f337c7901a0b408e265e80401fffcc48a1fc4ade2  readback.sql
9cac8f448c40c60a37e50259b266ca4c23e423401ac3002a38cfeab496b828f0  runtime.py
c84fff360cc13ad341bc9224e17e11c3531c7c88fa9ed07ae7976d9905ce7ba8  snapshot.psql
3cec1ca152e91c21fb6619acf6301148a90d36ecf31bf243f3a7be5444523a8b  undo-readback.sql
b7c5a6b26ca2d80cf4852ceba15be3d741f82912f9abf5b0c077fa77fb4b0108  undo.sql
1f413c958f5055d7c39ba6b40b90e2a493a679bf427b6fd932351ba32ba2f59d  window-check.sql
PINS
for f in forward.sql undo.sql forced-forward.sql preflight.sql readback.sql undo-readback.sql snapshot.psql window-check.sql entry-guard.sql runtime.py; do
 test -f "$f" && test ! -L "$f"
done
docker_local(){ env -i PATH="$PATH" HOME="$stage" docker --host unix:///var/run/docker.sock "$@"; }
docker_local inspect --type container "$id" | python3 -I -S -B -c '
import sys,json
x,=json.load(sys.stdin);h=x["HostConfig"];c=x["Config"]
if not(x["Id"]==sys.argv[1] and x["State"]["Running"] and
 (c.get("Labels") or {}).get("eldion.owner197.owner")==sys.argv[2] and
 c["Image"]=="supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8" and
 h["NetworkMode"]=="none" and not h["PortBindings"] and not h["Privileged"] and
 not any(h.get(k) for k in ("PidMode","Devices","DeviceRequests","CapAdd","Binds","VolumesFrom","Mounts")) and
 h.get("LogConfig",{}).get("Type")=="none" and set(h.get("Tmpfs",{}))=={"/var/lib/postgresql/data"} and
 not any(m["Type"]!="tmpfs" for m in x["Mounts"])):sys.exit(1)
' "$id" "$owner"
offline_sql(){ docker_local exec -i "$id" env -i PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin HOME=/tmp psql -X -qAt -w -h /var/run/postgresql -U supabase_admin -d eldion_rehearsal -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@"; }
# Original zero-other-client boundary runs before the persistent master exists.
offline_sql < entry-guard.sql > "$stage/entry.out" 2> "$stage/entry.err"
test ! -s "$stage/entry.out" && test ! -s "$stage/entry.err"
container_root="/tmp/owner197-v2-$owner"
docker_local exec "$id" env -i PATH=/usr/local/bin:/usr/bin:/bin mkdir -m 700 "$container_root"
tar -cf - forward.sql undo.sql forced-forward.sql snapshot.psql window-check.sql |
 docker_local exec -i "$id" env -i PATH=/usr/local/bin:/usr/bin:/bin tar -xf - -C "$container_root"
for f in forward.sql undo.sql forced-forward.sql snapshot.psql window-check.sql; do
 expected=$(sha256sum "$f" | cut -d' ' -f1)
 actual=$(docker_local exec "$id" sha256sum "$container_root/$f" | cut -d' ' -f1)
 test "$actual" = "$expected"
done
env -i PATH="$PATH" HOME="$stage" python3 -I -S -B runtime.py "$id" "$container_root" "$stage" > "$stage/protocol.out" 2> "$stage/protocol.err"
test ! -s "$stage/protocol.err"
printf '%s\n' OWNER197_V2_ISOLATED_PASS_PENDING_PARENT_CLEANUP | cmp -s - "$stage/protocol.out"
printf '%s\n' OWNER197_V2_ISOLATED_PASS_PENDING_PARENT_CLEANUP >&3
