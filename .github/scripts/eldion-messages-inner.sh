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
python3 -I -B -S - "$id" "$stage" <<'DIRECT_WINDOW'
"""Embedded by build.py into the already guarded inner.sh. No standalone entry point."""
import hashlib, os, re, subprocess, sys
from pathlib import Path

def require(value):
    if value is not True:
        raise RuntimeError()

def pinned(name,sha):
    path=Path(name)
    require(path.is_file() and not path.is_symlink())
    blob=path.read_bytes()
    require(hashlib.sha256(blob).hexdigest()==sha)
    return blob

# All reads and DDL in this section are local to the disposable clone.
def window(cid,stage):
    require(re.fullmatch('[0-9a-f]{64}',cid) is not None)
    docker=['docker','--host','unix:///var/run/docker.sock','exec','-i',cid,'env','-i',
            'PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin','HOME=/tmp']
    admin='supabase_admin'
    old='eldion_rehearsal'
    parked='messages_parked'
    original=('postgres',old)
    halfway=(parked,old)
    active=(parked,'postgres')
    def sql(db,user,body,ddl=False,diagnostic=False):
        require(db in ('template1',old,'postgres') and user in (admin,'postgres'))
        require(not ddl or user=='postgres')
        args=docker+['psql','-X','-qAt','-w','-h','/var/run/postgresql','-U',user,'-d',db,
                     '-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate']
        if isinstance(body,str):
            body=body.encode()
        # psql -c uses one simple query for the complete submitted transaction.
        if ddl:
            require(len(body)<120000 and b'\0' not in body)
            args+=['-c',body.decode('utf8')]
            body=b''
        run=subprocess.run(args,input=body,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                           timeout=75,close_fds=True,env={'PATH':os.environ['PATH'],'HOME':stage})
        if run.returncode!=0 or run.stderr:
            if not diagnostic: Path(stage,'err').write_bytes(b''.join(re.findall(rb'(?m)^(?:ERROR|FATAL|PANIC):\s*[A-Z0-9]{5}$',run.stderr)))
            raise RuntimeError()
        return run.stdout
    control="""begin read only;
set local search_path=pg_catalog;
set local statement_timeout='8s';
select current_user='supabase_admin' and session_user=current_user and current_database()='template1'
 and current_setting('server_version_num')='170006' and inet_client_addr() is null
 and current_setting('cron.database_name')='eldion_rehearsal'
 and current_setting('cron.launch_active_jobs')='off' and current_setting('max_worker_processes')='0'
 and current_setting('data_directory')='/var/lib/postgresql/data'
 and not pg_is_in_recovery() and not exists(select from pg_prepared_xacts)
 and not exists(select from pg_stat_activity where pid<>pg_backend_pid() and
 (backend_type='client backend' or datid in (select oid from pg_database where datname in ('postgres','messages_parked','eldion_rehearsal'))
 or backend_type ilike '%cron%' or backend_type ilike '%pg_net%'))
 and not exists(select from pg_subscription)
 and (select rolcanlogin and rolbypassrls and not rolsuper from pg_roles where rolname='postgres');
select datname,oid,encode(sha256(convert_to(jsonb_build_array(datdba,datacl,datallowconn,datconnlimit,dattablespace,datistemplate,
 (select jsonb_agg(to_jsonb(s) order by setdatabase,setrole) from pg_db_role_setting s),
 (select jsonb_agg(to_jsonb(r)-'rolpassword' order by oid) from pg_roles r),
 (select jsonb_agg(to_jsonb(m) order by oid) from pg_auth_members m))::text,'UTF8')),'hex')
 from pg_database where datname in ('postgres','messages_parked','eldion_rehearsal') and datallowconn and not datistemplate order by oid;
select count(*)=2 from pg_database where datname in ('postgres','messages_parked','eldion_rehearsal');
rollback;"""
    def inventory(names):
        return parse(sql('template1',admin,control),names)
    def parse(raw,names):
        out=raw.decode('ascii').splitlines()
        require(len(out)==4 and out[0]=='t' and out[3]=='t')
        state={}
        for row in out[1:3]:
            name,oid,digest=row.split('|')
            require(name in names and name not in state and re.fullmatch('[1-9][0-9]{0,9}',oid) is not None and re.fullmatch('[a-f0-9]{64}',digest) is not None)
            state[name]=(oid,digest)
        require(set(state)==set(names) and state[names[0]][0]!=state[names[1]][0])
        return tuple(state[n] for n in names)
    base=inventory(original)
    pending='preflight'
    def receipt(status):
        import json
        value=dict(baseline=[(name,*pair) for name,pair in zip(original,base)],
                   pending=pending,state=status)
        data=json.dumps(value,sort_keys=True,separators=(',',':')).encode()
        path=Path(stage,'window-state.json')
        temp=Path(stage,'window-state.next')
        fd=os.open(temp,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'wb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp,path)
        directory=os.open(stage,os.O_DIRECTORY|os.O_RDONLY|os.O_NOFOLLOW)
        try:os.fsync(directory)
        finally:os.close(directory)
    def prepare(op):
        nonlocal pending
        pending=op
        receipt('pending')
    def classify():
        try:
            raw=sql('template1',admin,control,diagnostic=True)
        except BaseException:
            return 'unavailable'
        if len(raw)>=2048:return 'unknown'
        for label,names in [('original',original),('halfway',halfway),('active',active)]:
            try:
                if parse(raw,names)==base:return label
            except (ValueError,RuntimeError,UnicodeError):pass
        return 'unknown'
    def guard(names):
        require(inventory(names)==base)
    def rename(before,after,i):
        guard(before)
        prepare(before[i]+'->'+after[i])
        require(sql('template1',admin,'alter database '+before[i]+' rename to '+after[i]+';')==b'')
        guard(after)
    def direct(names):
        guard(names)
        db=names[1]
        q="""begin read only;set local search_path=pg_catalog;
select current_user='postgres' and session_user='postgres' and current_setting('role')='none'
 and current_database()='%s' and (select oid from pg_database where datname=current_database())=%s
 and inet_client_addr() is null and current_setting('max_worker_processes')='0'
 and current_setting('cron.launch_active_jobs')='off' and not exists(select from pg_foreign_server)
 and not exists(select from pg_subscription) and not exists(select from pg_stat_activity
 where pid<>pg_backend_pid() and datname=current_database() and backend_type='client backend');
rollback;"""%(db,base[1][0])
        require(sql(db,'postgres',q)==b't\n')
        guard(names)
    source=pinned('forward.sql','52955cfb939063d558575104a46891a6b797d3814717947d2d2b62dce18cf1f9')
    # Exact source without transaction lines 3 and 727, under the reviewed one-DO envelope.
    rows=source.splitlines(keepends=True)
    require(len(rows)==727 and rows[2]==b'begin;\n' and rows[-1]==b'commit;\n')
    inner=b''.join(rows[:2]+rows[3:-1])
    require(len(inner)==78989 and hashlib.sha256(inner).hexdigest()=='3abdaac5fb637a3faa68b3a7fd6fd89b71b591a9602af30082495f0d7e77b90a')
    prefix=b"set local eldion.messages_atomic_attempt = 'f24d1f97-3a78-4c71-88fd-75e2d22123dc';\nset local search_path = pg_catalog;\nset local lock_timeout = '2s';\nset local statement_timeout = '10s';\nset local transaction_timeout = '60s';\ndo language plpgsql $messages_atomic_v1$\nbegin\n  if (\n    pg_catalog.current_setting('eldion.messages_atomic_attempt',true) = 'f24d1f97-3a78-4c71-88fd-75e2d22123dc'\n    and pg_catalog.current_setting('server_version_num') = '170006'\n    and pg_catalog.current_setting('server_encoding') = 'UTF8'\n    and pg_catalog.current_setting('client_encoding') = 'UTF8'\n    and pg_catalog.current_setting('search_path') = 'pg_catalog'\n    and current_user = 'postgres' and session_user = 'postgres'\n    and pg_catalog.current_setting('role') = 'none'\n    and pg_catalog.current_database() = 'postgres'\n    and pg_catalog.current_setting('transaction_isolation') = 'read committed'\n    and pg_catalog.current_setting('transaction_read_only') = 'off'\n    and pg_catalog.current_setting('check_function_bodies') = 'on'\n    and pg_catalog.current_setting('standard_conforming_strings') = 'on'\n    and not pg_catalog.pg_is_in_recovery()\n    and (select pg_catalog.count(*) = 3 from pg_catalog.pg_settings\n         where unit = 'ms' and (name, setting) in\n          (('lock_timeout','2000'), ('statement_timeout','10000'), ('transaction_timeout','60000')))\n    and pg_catalog.clock_timestamp() < pg_catalog.transaction_timestamp() + interval '60 seconds'\n    and pg_catalog.clock_timestamp() < pg_catalog.statement_timestamp() + interval '10 seconds'\n  ) is not true then\n    raise exception using errcode='55000', message='messages_atomic_context_refused';\n  end if;\n  execute $messages_source_v1$"
    suffix=b"$messages_source_v1$;\n  if pg_catalog.clock_timestamp() >= pg_catalog.statement_timestamp() + interval '10 seconds'\n     or pg_catalog.clock_timestamp() >= pg_catalog.transaction_timestamp() + interval '60 seconds' then\n    raise exception using errcode='55000', message='messages_atomic_elapsed_refused';\n  end if;\nend;\n$messages_atomic_v1$;\n"
    atomic=prefix+inner+suffix
    require(len(atomic)==81039 and hashlib.sha256(atomic).hexdigest()=='5842c47864f43d77d8a218f930972c888fa65556c95945b52f1c6f116cf7a2c3')
    fw=b'begin;\n'+atomic+b'commit;\n'
    require(len(fw)==81054 and hashlib.sha256(fw).hexdigest()=='f3f88f7622523ff6c9a84435cc73a1ea81219200bbeb24be5382377b040248ca')
    rb=pinned('readback.sql','47d0323ce8e34924506336dd766da545cc13a82a0aea07a0e538f39b908c7b46')
    undo=pinned('message-support-lifecycle-rollback.sql','5194354ea1c0baaefbae5add3e5c7920188af4655f459466bb2fff339f099ddb')
    body=pinned('message-support-lifecycle-candidate.sql','a5a2dac97f65fefac16f67bcf23f57ecaa69313d1ca827580dd7953e66743dc3')
    def attest(expected):
        direct(active)
        require(sql('postgres','postgres',rb)==b't|t|t|13|t|t|2|0|0|'+expected+b'\n')
        guard(active)
    def submit(names,payload):
        direct(names)
        prepare('forward' if payload==fw else 'rollback' if payload==undo else 'reapply')
        require(sql(names[1],'postgres',payload,True)==b'')
        guard(names)
    def snapshot(names):
        guard(names)
        result=sql(names[1],admin,SNAPSHOT)
        require(re.fullmatch(rb'[a-f0-9]{64}\n',result) is not None)
        return result
    def nine(names):
        guard(names)
        result=sql(names[1],admin,NINE)
        require(re.fullmatch(rb'[a-f0-9]{64}\n',result) is not None)
        return result
    try:
        direct(original)
        initial=snapshot(original)
        rename(original,halfway,0)
        rename(halfway,active,1)
        attest(b'9|9|0|t|t|t|f|f')
        require(snapshot(active)==initial)
        submit(active,fw)
        attest(b'14|9|5|t|t|f|t|f')
        require(snapshot(active)==initial)
        hardened=nine(active)
        submit(active,undo)
        attest(b'9|9|0|t|t|f|f|t')
        require(snapshot(active)==initial)
        require(nine(active)==hardened)
        rename(active,halfway,1)
        rename(halfway,original,0)
        direct(original)
        require(snapshot(original)==initial)
        submit(original,body)
        require(nine(original)==hardened)
        require(snapshot(original)==initial)
        guard(original)
        pending='none'
        receipt('complete')
    except BaseException:
        # Never retry DDL. A failed diagnostic or receipt cannot replace the original failure.
        try:receipt(classify())
        except BaseException:pass
        raise

NINE="begin read only;\nset local search_path=pg_catalog;\nselect encode(sha256(convert_to(jsonb_agg(to_jsonb(p) order by p.oid)::text,'UTF8')),'hex') as messages_nine\nfrom pg_proc p where p.pronamespace='public'::regnamespace and p.proname in (\n 'get_minuta_client_message_capability_v162','open_minuta_client_conversation_v162',\n 'open_minuta_client_support_v162','claim_minuta_support_request_v162',\n 'send_minuta_support_message_v162','minuta_message_client_can_access_v162',\n 'list_minuta_client_conversations_v162','minuta_message_provider_can_access_v162','set_minuta_support_agent_v162')\nhaving count(*)=9 and count(distinct p.proname)=9;\nrollback;\n"
SNAPSHOT='begin read only;\nset local search_path=pg_catalog;\nset local timezone=\'UTC\';\nset local datestyle=\'ISO, YMD\';\nset local bytea_output=\'hex\';\nset local statement_timeout=\'30s\';\ndo $proof$\ndeclare rel record; acc text:=\'\'; h text; n integer:=0;\nbegin\n if current_user<>\'supabase_admin\' or session_user<>current_user or inet_client_addr() is not null\n    or current_setting(\'cron.launch_active_jobs\')<>\'off\' or current_setting(\'max_worker_processes\')<>\'0\'\n    or current_database() not in (\'postgres\',\'eldion_rehearsal\') then raise exception \'refused\'; end if;\n for rel in select c.oid,c.relname,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,\n (select jsonb_agg(jsonb_build_array(a.attnum,a.attacl) order by a.attnum) from pg_attribute a where a.attrelid=c.oid) cols\n from pg_class c where c.relnamespace=\'public\'::regnamespace and c.relkind=\'r\' and c.relname ~ \'^(message_|conversation_).*_v162$\' order by c.oid loop\n n:=n+1;\n if row_security_active(rel.oid) then raise exception \'refused\'; end if;\n execute format(\'select encode(sha256(convert_to(coalesce(string_agg(v, \'\'\'\' order by v collate "C"),\'\'\'\'),\'\'UTF8\'\')),\'\'hex\'\') from (select encode(sha256(convert_to(to_jsonb(x)::text,\'\'UTF8\'\')),\'\'hex\'\') v from only public.%I x) q\',rel.relname) into h;\n acc:=acc||to_jsonb(rel)::text||h;\n end loop;\n if n<>13 then raise exception \'refused\'; end if;\n perform set_config(\'eldion.messages_rows\',encode(sha256(convert_to(acc,\'UTF8\')),\'hex\'),true);\nend $proof$;\nselect current_setting(\'eldion.messages_rows\');\nrollback;\n'
try: window(sys.argv[1],sys.argv[2])
except BaseException: raise SystemExit(1) from None
DIRECT_WINDOW
echo MESSAGES_ISOLATED_SQL_PASS_PENDING_PARENT_CLEANUP
