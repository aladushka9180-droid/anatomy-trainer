set +x
set -euo pipefail
umask 077
# Synthetic frame only. No source credentials, queries, or restore.
request=$S57_QUAL_REF
image=$S57_QUAL_IMAGE
  set -euo pipefail
  shopt -s inherit_errexit
  export LC_ALL=C
  start=$SECONDS
  s57_die(){ exit 77; }
  s57_guard(){ (( SECONDS-start < 135 )) || s57_die; }
  s57_hash(){ sha256sum 8<&- 9>&- | cut -d' ' -f1 8<&- 9>&-; }
  s57_file(){ [[ -f "$1" && ! -L "$1" && -s "$1" ]] || return 1; s57_hash < "$1"; }

if [[ $S57_MODE == frame ]]; then
  [[ -e /dev/fd/5 ]]
  exec 5<&-
  IFS= read -r -t 5 -u 8 synthetic
  [[ "$synthetic" == EMPTY_QUALIFICATION ]]
  # Only this private directory and request. No startup after an ambiguous record.
  printf '%s:%s\n' "$request" "$image" 8<&- 9>&- |
    env -i PATH=/usr/bin:/bin /usr/bin/python3 -I -S -B -c '
import os,sys,re,stat
raw=sys.stdin.buffer.read(99)
if not re.fullmatch(rb"[0-9a-f]{32}:[0-9a-f]{64}\n",raw):raise SystemExit(78)
d=os.open("s57-private",os.O_DIRECTORY|os.O_NOFOLLOW|os.O_RDONLY)
try:
    st=os.fstat(d)
    if st.st_uid!=os.geteuid() or stat.S_IMODE(st.st_mode)!=0o700:raise SystemExit(78)
    if not set(os.listdir(d))=={"intersection57x49.v1.claim"}:raise SystemExit(78)
    f=os.open("source-owner",os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=d)
    try:
        if os.write(f,raw)!=len(raw):raise SystemExit(78)
        os.fsync(f)
    finally:os.close(f)
    os.fsync(d)
finally:os.close(d)
' 8<&- 9>&- || s57_die
  # One newline-delimited frame on the existing private pipe, never sent to psql.
  # Require an explicit end and parent confirmation before opening the source.
  [[ "$(cat s57-owned/client-image 8<&- 9>&-)" == "$image" ]] || s57_die
  s57_guard
  IFS= read -r -n 49152 -t 8 -u 8 finish || s57_die
  [[ "$finish" == "FINISH:$request:"* && ${#finish} -lt 49152 ]] || s57_die
  finish=${finish#FINISH:$request:}
  [[ -n "$finish" && ! -e s57-private/finish.gpg && ! -L s57-private/finish.gpg ]] || s57_die
  builtin printf '%s' "$finish" 8<&- 9>&- | seal s57-private/finish.gpg 8<&- 9>&-
  sha=$(builtin printf '%s' "$finish" 8<&- 9>&- | s57_hash)
  unset finish
  back=$(open_archive s57-private/finish.gpg 8<&- 9>&- | s57_hash)
  [[ "$back" == "$sha" ]] || s57_die
  printf 'FINISH_SEALED:%s:%s\n' "$request" "$sha" >&9
  s57_guard
  IFS= read -r -n 129 -t 8 -u 8 permit || s57_die
  [[ "$permit" == "FINISH_END:$request:$sha" ]] || s57_die
  unset permit back sha

  exec 8<&- 9>&-
  return 0
fi
[[ "$S57_MODE" == container ]]
qclient(){
    local kind=$1
    shift
    case "$kind" in export|access|parity|dump|intersection) ;; *) s57_die;; esac
    local id_file="$PWD/s57-private/cid-$kind"
    [[ ! -e "$id_file" && ! -L "$id_file" ]] || s57_die

    local -a prefix
    case "$kind" in
      export) prefix=(timeout -k 3 145);;
      access) prefix=(timeout -k 3 12);;
      parity) prefix=(exec);;
      *) s57_die;;
    esac
    "${prefix[@]}" docker run --rm --cidfile "$id_file" -i --init --pull=never --log-driver=none \
      --label "eldion.s57=$request" --label "eldion.s57.phase=$kind" \
      --read-only --cap-drop ALL --security-opt no-new-privileges \
      --network none \
      --entrypoint bash "sha256:$image" -eu -c '
        for x in psql pg_dump; do
          v=$("$x" --version)
          [[ $v == "$x (PostgreSQL) 17.6" || $v == "$x (PostgreSQL) 17.6 (Debian 17.6-2.pgdg13+1)" ]]
        done
        printf "READY\n"
        if [[ "$1" == export ]]; then
          IFS= read -r -t 30 answer
          [[ "$answer" == DONE ]]
        else
          exec sleep 90
        fi
      ' -- "$kind" 8<&- 9>&- 2>/dev/null || exit "$?"
    env -i PATH=/usr/bin:/bin /usr/bin/python3 -I -S -B -c '
import os,sys,re,stat
d=os.open("s57-private",os.O_DIRECTORY|os.O_RDONLY|os.O_NOFOLLOW)
try:
    f=os.open("cid-"+sys.argv[1],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=d)
    try:
        st=os.fstat(f)
        if not (stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_uid==os.geteuid() and
                re.fullmatch(rb"[0-9a-f]{64}\n?",os.read(f,66))):raise SystemExit(78)
        os.fsync(f)
    finally:os.close(f)
    os.fsync(d)
finally:os.close(d)
' "$kind" </dev/null 8<&- 9>&- || s57_die
  }
qclient "$S57_KIND"
