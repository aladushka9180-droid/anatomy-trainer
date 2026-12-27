"""One messages run: six public pinned inputs, private FD4 backup key; finite owned cleanup.

Candidate source only. No restores/Docker/SQL/credential reads occurred during
authoring. Runtime invokes only the exact generated helper driver and public input stager.
"""
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import time
import uuid

SCRIPT_PINS={'eldion-messages-metadata.py': 'd8c4b9726367e97ecfd14bc56f2bbe84ff811dfadef73da6419d875c3c26e5b5', 'eldion-messages-checkpoint.py': '83d0edf8c9896ba439a07cd1d7ad69973e5ba1fe543714a3daa541f677b96563', 'eldion-messages-checkpoint-source.py': '1ac63a3b2e82f3c0c2a4b2b5b5dbd4b8b59e87fdfafe0bb70dab6b5aefd371a0', 'eldion-messages-mounts.py': '925dbd08f023454e572d1b868e83914b07081153e3fa38b0ee1b97e239051f3b', 'eldion-messages-inner.sh': '01759241e7cf00de6421324578d83ad71932ebc484a8b49cb4c37ae38fc26c8d', 'eldion-messages-post.py': '0c2120ff5d3c63075c83294cf55d71dbfb1e314197f204b932fc54d57fcde4ed', 'eldion-messages-inputs.py': 'a598ab0ff82dd4912e0e130ddc6014987aa6e9fc66307d62f02aede87fd0a014', 'eldion-messages-driver.sh': '114c9f4f37470349bf043b4f9adb041d7d4e672abc863426e9151d5ad97bceb3'}
IMAGE='supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8'
DRIVER_TIMEOUT=900
PUBLIC_SQLSTATE="UNKNOWN"
SAFE_STATES={"42501","55000","57014","42883","42704","55P03","40P01","P0001","XX000"}
CLEANUP_RESERVE=240

# Diagnostic-only fixed projection. No exception text, path, SQL or raw log escapes.
DIAG_STAGE = 'boot'
DIAG_DRIVER = 'not_started'
DIAG_HELPER = 'not_observed'
DIAG_MOUNTS = 'not_observed'
DIAG_CLEANUP = 'not_started'
DIAG_PROOF = 'not_verified'
STAGES = frozenset(['boot', 'runtime', 'environment', 'paths', 'script_pins', 'budget_open', 'budget_proof', 'budget_time', 'fd_contract', 'key_read', 'owned_paths', 'image_module', 'image_inspect', 'image_guard', 'volume_inventory', 'owned_name_absence', 'private_root', 'private_identity', 'private_directories', 'image_proof_write', 'input_stage', 'input_proof', 'driver_launch', 'driver_wait', 'driver_group', 'driver_status', 'driver_stdout', 'complete', 'messages-failure-receipt'])
DRIVERS = frozenset(['not_started', 'launching', 'running', 'exit_zero', 'exit_nonzero', 'timeout_or_interrupt', 'descendants_refused'])
HELPERS = frozenset(['decrypt', 'bootstrap', 'roles', 'restore', 'compare', 'preserve-explicit-defaults', 'final-compare', 'load-portable-dump', 'apply-saved-grants', 'verify-replayed-grants', 'messages-checkpoint', 'messages-access', 'messages-inner', 'messages-inner-protocol', 'messages-post-parity', 'messages-five-rpc-catalog', 'messages-five-rpc-post', 'messages-flags-query', 'messages-flags-stderr', 'messages-flags-result', 'messages-flags-chat', 'messages-flags-support', 'messages-flags-agents', 'messages-nine-query', 'messages-nine-stderr', 'messages-flags-parity', 'messages-inner-receipt'])
CLEANUPS = frozenset(['not_started', 'group', 'agent', 'id_inventory', 'label_inventory', 'name_identity', 'volume_evidence', 'object_identity', 'volume_claims', 'object_remove', 'object_absence', 'name_label_absence', 'volume_residue', 'process_proof', 'private_tree', 'finished'])
PROOFS = frozenset(['not_verified', 'daemon_absence', 'verified'])

def project_helper_hint(raw):
    # Hint only, never proof of a reached phase or successful operation.
    if type(raw) is not bytes or len(raw) > 65536: return 'unrecognized'
    rows = re.findall(rb'^Stopped at ([a-z0-9-]+)\. Sensitive output suppressed\.$', raw, re.M)
    if not rows: return 'not_observed'
    if len(rows) != 1: return 'unrecognized'
    value = rows[0].decode('ascii')
    return value if value in HELPERS else 'unrecognized'

def read_helper_hint(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as stream:
            info = os.fstat(stream.fileno())
            if not (stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                    and stat.S_IMODE(info.st_mode) == 0o600 and info.st_size <= 65536):
                return 'unrecognized'
            return project_helper_hint(stream.read(65537))
    except FileNotFoundError: return 'not_observed'
    except Exception: return 'unrecognized'

def diagnostic_line():
    def fixed(value, allowed):
        return value if type(value) is str and value in allowed else 'unknown'
    return ('MESSAGES_DIAG stage=' + fixed(DIAG_STAGE, STAGES)
            + ' driver=' + fixed(DIAG_DRIVER, DRIVERS)
            + ' helper_hint=' + fixed(DIAG_HELPER, HELPERS | {'not_observed','unrecognized'})
            + ' mounts_hint=' + fixed(DIAG_MOUNTS, {'not_observed','ok_marker','refused_marker','unrecognized'})
            + ' cleanup=' + fixed(DIAG_CLEANUP, CLEANUPS)
            + ' proof=' + fixed(DIAG_PROOF, PROOFS))

def project_mounts_hint(out, err):
    if out is None and err is None: return 'not_observed'
    if type(out) is not bytes or type(err) is not bytes: return 'unrecognized'
    if out == b'MESSAGES_PRE_RESTORE_MOUNTS_OK\n' and not err: return 'ok_marker'
    if err == b'MESSAGES_PRE_RESTORE_MOUNTS_REFUSED\n' and not out: return 'refused_marker'
    return 'unrecognized'

def read_mounts_hint(work):
    rows = []
    try:
        for filename in ('pre-restore-mounts.out','pre-restore-mounts.err'):
            try: fd = os.open(work/filename, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            except FileNotFoundError:
                rows.append(None)
                continue
            with os.fdopen(fd, 'rb') as stream:
                info = os.fstat(stream.fileno())
                if not (stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                        and stat.S_IMODE(info.st_mode) == 0o600 and info.st_size <= 128):
                    return 'unrecognized'
                rows.append(stream.read(129))
        return project_mounts_hint(*rows)
    except Exception: return 'unrecognized'

def need(ok):
    if not ok:raise RuntimeError()

def ident(info):return info.st_dev,info.st_ino,info.st_uid,stat.S_IMODE(info.st_mode)

def stop_group(proc):
    def alive():
        try:os.killpg(proc.pid,0);return True
        except ProcessLookupError:return False
    had_group=alive()
    if had_group:
        os.killpg(proc.pid,signal.SIGTERM)
        deadline=time.monotonic()+5
        while alive() and time.monotonic()<deadline:
            proc.poll();time.sleep(.1)
        if alive():os.killpg(proc.pid,signal.SIGKILL)
    proc.wait(timeout=10)
    deadline=time.monotonic()+5
    while alive() and time.monotonic()<deadline:time.sleep(.1)
    need(not alive())
    return had_group

def main():
    global DIAG_STAGE, DIAG_DRIVER, DIAG_HELPER, DIAG_MOUNTS, DIAG_CLEANUP, DIAG_PROOF
    global PUBLIC_SQLSTATE
    DIAG_STAGE = 'runtime'
    need(sys.platform=='linux' and len(sys.argv)==1)
    os.umask(0o077)
    DIAG_STAGE = 'environment'
    forbidden={'KMSG','MMSG','messages_payload','messages_backup','messages_metadata','MESSAGES_SQL_GZIP_B64','BACKUP_ENCRYPTION_PASSWORD','MESSAGES_METADATA_TOKEN','SUPABASE_DB_URL','SUPABASE_SERVICE_ROLE_KEY','PGHOST','PGPORT','PGSERVICE','PGPASSWORD','PGOPTIONS','GH_TOKEN','GITHUB_TOKEN','DOCKER_HOST','DOCKER_CONTEXT'}
    need(not forbidden.intersection(os.environ))
    env=os.environ
    need(env.get('GITHUB_REPOSITORY')=='aladushka9180-droid/anatomy-trainer' and env.get('GITHUB_REF')=='refs/heads/main' and env.get('GITHUB_EVENT_NAME')=='push' and env.get('GITHUB_RUN_ATTEMPT')=='1')
    need(re.fullmatch('[1-9][0-9]*',env.get('GITHUB_RUN_ID','')) and re.fullmatch('[0-9a-f]{40}',env.get('GITHUB_SHA','')))
    DIAG_STAGE = 'paths'
    repository=Path(env['GITHUB_WORKSPACE']);source_temp=Path(env['RUNNER_TEMP'])
    need(repository.is_absolute() and repository.resolve()==repository and source_temp.is_absolute() and source_temp.resolve()==source_temp)
    need(source_temp.stat().st_uid==os.geteuid() and not (source_temp.stat().st_mode&0o022))
    DIAG_STAGE = 'script_pins'
    for name,pin in SCRIPT_PINS.items():
        path=repository/'.github/scripts'/name
        need(path.is_file() and not path.is_symlink() and hashlib.sha256(path.read_bytes()).hexdigest()==pin)
    budget=source_temp/('messages-budget-'+env['GITHUB_RUN_ID']+'-1.json')
    DIAG_STAGE = 'budget_open'
    budget_fd=os.open(budget,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(budget_fd,'rb') as stream:
        info=os.fstat(stream.fileno());need(stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid() and stat.S_IMODE(info.st_mode)==0o600)
        limits=json.load(stream)
    DIAG_STAGE = 'budget_proof'
    need(limits.get('head')==env['GITHUB_SHA'] and limits.get('run')==env['GITHUB_RUN_ID'] and limits.get('attempt')==1)
    DIAG_STAGE = 'budget_time'
    deadline=limits.get('deadline');need(type(deadline) in (int,float) and math.isfinite(deadline))
    remaining=int(deadline-time.time()-CLEANUP_RESERVE)
    need(remaining>=60)
    driver_timeout=min(DRIVER_TIMEOUT,remaining)
    DIAG_STAGE = 'fd_contract'
    need(stat.S_ISFIFO(os.fstat(4).st_mode))
    try:os.fstat(3)
    except OSError:pass
    else:raise RuntimeError()
    # A finite distinct key channel, replacing no credential scope. Never exported
    # except to the one pinned driver, which captures/unsets it immediately.
    DIAG_STAGE = 'key_read'
    with os.fdopen(4,'rb',closefd=True) as key_input:key_bytes=key_input.read(49153)
    need(0<len(key_bytes)<=49152 and b'\0' not in key_bytes)
    backup=key_bytes.decode('utf-8');del key_bytes
    DIAG_STAGE = 'owned_paths'
    owner=str(uuid.uuid4())
    name='eldion-messages-'+owner
    root=source_temp/('messages-owned-'+owner)
    need(not root.exists() and not root.is_symlink())
    base_env={'PATH':env['PATH'],'HOME':str(root/'driver-home')}
    docker=['docker','--host','unix:///var/run/docker.sock']
    def inspect(target):
        result=subprocess.run(docker+['inspect','--type','container',target],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=10)
        if result.returncode==0:
            value=json.loads(result.stdout);need(len(value)==1);return value[0]
        need(result.returncode==1 and result.stdout.strip() in (b'',b'[]'))
        need(re.fullmatch(rb'Error(?: response from daemon)?: No such (?:object|container): '+re.escape(target.encode())+rb'\s*',result.stderr))
        return None
    # Pinned public image and volume-name snapshot, before any Docker create.
    # No image metadata, volume names or configuration values are printed.
    DIAG_STAGE = 'image_module'
    module_path=repository/'.github/scripts/eldion-messages-mounts.py'
    spec=importlib.util.spec_from_file_location('messages_mounts',module_path)
    mount_guard=importlib.util.module_from_spec(spec);spec.loader.exec_module(mount_guard)
    def volume_names():
        p=subprocess.run(docker+['volume','ls','--format','{{.Name}}'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=10)
        need(p.returncode==0 and not p.stderr)
        names=p.stdout.decode().splitlines()
        need(len(names)==len(set(names)) and all(re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]*',v) for v in names))
        return sorted(names)
    DIAG_STAGE = 'image_inspect'
    image_result=subprocess.run(docker+['image','inspect',IMAGE],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=10)
    need(image_result.returncode==0 and not image_result.stderr)
    image_rows=json.loads(image_result.stdout);need(len(image_rows)==1)
    DIAG_STAGE = 'image_guard'
    image_proof=mount_guard.qualify_image(image_rows[0])
    DIAG_STAGE = 'volume_inventory'
    image_proof.update(priorVolumes=volume_names(),capturedAt=time.time())
    def volume_inspect(target):
        need(re.fullmatch('[0-9a-f]{64}',target))
        p=subprocess.run(docker+['volume','inspect',target],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=10)
        if p.returncode==0:
            value=json.loads(p.stdout);need(len(value)==1 and not p.stderr);return value[0]
        need(p.returncode==1 and p.stdout.strip() in (b'',b'[]'))
        need(re.fullmatch(rb'(?:Error(?: response from daemon)?: No such volume: '+re.escape(target.encode())+rb'|Error response from daemon: get '+re.escape(target.encode())+rb': no such volume)\s*',p.stderr))
        return None
    def volume_consumers(target):
        p=subprocess.run(docker+['ps','-aq','--no-trunc','--filter','volume='+target],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=10)
        need(p.returncode==0 and not p.stderr)
        values=p.stdout.decode().splitlines();need(all(re.fullmatch('[0-9a-f]{64}',v) for v in values))
        return values
    # No deletion ownership is granted for a preexisting or uncertain object.
    DIAG_STAGE = 'owned_name_absence'
    need(inspect(name) is None)
    claim_absence=True
    DIAG_STAGE = 'private_root'
    os.mkdir(root,0o700)
    DIAG_STAGE = 'private_identity'
    root_identity=ident(os.lstat(root))
    need(root_identity[2:]==(os.geteuid(),0o700))
    root_fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    need(ident(os.fstat(root_fd))==root_identity)
    input_dir=root/'input';work=root/'driver-work';home=root/'driver-home'
    proc=None;rc=None;driver_started=False;cleanup_verified=False;created_ids=[];damaged_ids=False
    try:
        DIAG_STAGE = 'private_directories'
        for path in (input_dir,work,home):os.mkdir(path,0o700)
        image_path=work/'image-proof.json'
        DIAG_STAGE = 'image_proof_write'
        image_fd=os.open(image_path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(image_fd,'w',encoding='utf-8') as stream:
            json.dump(image_proof,stream);stream.flush();os.fsync(stream.fileno())
        os.chdir(work) # Neither input nor an untrusted repository is driver cwd.
        staging=repository/'.github/scripts/eldion-messages-inputs.py'
        DIAG_STAGE = 'input_stage'
        with open(work/'input-check','xb') as out,open(work/'input-error','xb') as err:
            staged=subprocess.run([sys.executable,'-I','-S','-B',str(staging),str(input_dir)],stdin=subprocess.DEVNULL,stdout=out,stderr=err,env={'PATH':env['PATH'],'HOME':str(home)},close_fds=True,timeout=30)
        DIAG_STAGE = 'input_proof'
        need(staged.returncode==0 and not (work/'input-error').read_bytes() and (work/'input-check').read_bytes()==b'MESSAGES_PUBLIC_INPUTS_VERIFIED\n')
        driver_env=dict(base_env,RUNNER_TEMP=str(work),MESSAGES_SOURCE_TEMP=str(source_temp),MESSAGES_INPUT_DIR=str(input_dir),MESSAGES_CONTAINER_OWNER=owner,MESSAGES_CONTAINER_NAME=name,MESSAGES_ID_LOG=str(work/'ids'),MESSAGES_IMAGE_PROOF=str(image_path),GITHUB_WORKSPACE=str(repository),GITHUB_RUN_ID=env['GITHUB_RUN_ID'],GITHUB_RUN_ATTEMPT='1',BACKUP_ENCRYPTION_PASSWORD=backup)
        driver=repository/'.github/scripts/eldion-messages-driver.sh'
        DIAG_STAGE = 'driver_launch'
        with open(work/'driver.stdout','xb') as out,open(work/'driver.stderr','xb') as err:
            DIAG_STAGE = 'budget_time'
            launch_clock=time.monotonic()
            remaining=int(deadline-time.time()-CLEANUP_RESERVE)
            need(remaining>=60)
            driver_end=launch_clock+min(driver_timeout,remaining)
            DIAG_STAGE = 'driver_launch'
            driver_started=True
            DIAG_DRIVER = 'launching'
            proc=subprocess.Popen(['/bin/bash',str(driver)],stdin=subprocess.DEVNULL,stdout=out,stderr=err,env=driver_env,cwd=work,close_fds=True,start_new_session=True)
            driver_env.pop('BACKUP_ENCRYPTION_PASSWORD',None);backup=''
            DIAG_DRIVER = 'running'
            DIAG_STAGE = 'driver_wait'
            try:
                rc=proc.wait(timeout=max(0,driver_end-time.monotonic()))
                DIAG_DRIVER = 'exit_zero' if rc == 0 else 'exit_nonzero'
            except (subprocess.TimeoutExpired,KeyboardInterrupt):
                rc=124
                DIAG_DRIVER = 'timeout_or_interrupt'
            finally:
                DIAG_STAGE = 'driver_group'
                if stop_group(proc) and rc==0:
                    rc=125
                    DIAG_DRIVER = 'descendants_refused'
        DIAG_HELPER = read_helper_hint(work/'helper.err')
        DIAG_MOUNTS = read_mounts_hint(work)
        DIAG_STAGE = 'messages-failure-receipt'
        failure=work/'messages-failure.json'
        if failure.exists() or failure.is_symlink():
            fd=os.open(failure,os.O_RDONLY|os.O_NOFOLLOW)
            with os.fdopen(fd,'rb') as stream:
                info=os.fstat(stream.fileno());need(stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid() and stat.S_IMODE(info.st_mode)==0o600 and info.st_size<=128)
                payload=json.load(stream)
            need(isinstance(payload,dict) and set(payload)=={'sqlstate'} and payload['sqlstate'] in SAFE_STATES|{'UNKNOWN'})
            PUBLIC_SQLSTATE=payload['sqlstate']
        DIAG_STAGE = 'driver_status'
        need(rc==0 and not (work/'driver.stderr').read_bytes())
        DIAG_STAGE = 'driver_stdout'
        need((work/'driver.stdout').read_bytes().strip()==b'MESSAGES_EXACT_COPY_PASS')
    finally:
        backup=''
        # This parent is outside the bash group: child EXIT traps are not trusted
        # for cancellation/timeout cleanup. It inspects daemon state independently.
        try:
            DIAG_CLEANUP = 'group'
            group_failed=False
            if proc is not None:
                try:stop_group(proc) # Also check descendants after leader exit.
                except BaseException:group_failed=True
            DIAG_CLEANUP = 'agent'
            agent_failed=False
            if (home/'.gnupg').exists():
                # GPG may detach its per-HOME agent from the bash process group.
                # This HOME was exclusively created here, never the input/global HOME.
                try:
                    need(not (home/'.gnupg').is_symlink())
                    agent=subprocess.run(['gpgconf','--homedir',str(home/'.gnupg'),'--kill','gpg-agent'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=15)
                    need(agent.returncode==0 and not agent.stdout)
                except BaseException:agent_failed=True
            DIAG_CLEANUP = 'id_inventory'
            id_log=work/'ids'
            if id_log.exists():
                try:
                    need(id_log.is_file() and not id_log.is_symlink())
                    rows=id_log.read_text().splitlines()
                    damaged_ids=len(rows)>1 or any(not re.fullmatch('[0-9a-f]{64}',x) for x in rows)
                    created_ids=[x for x in rows if re.fullmatch('[0-9a-f]{64}',x)][:2]
                except BaseException:damaged_ids=True
            DIAG_CLEANUP = 'label_inventory'
            listed=subprocess.run(docker+['ps','-aq','--no-trunc','--filter','label=eldion.messages.owner='+owner],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=10)
            need(listed.returncode==0 and not listed.stderr)
            label_ids=listed.stdout.decode().splitlines()
            need(all(re.fullmatch('[0-9a-f]{64}',x) for x in label_ids))
            created_ids.extend(label_ids)
            DIAG_CLEANUP = 'name_identity'
            current=inspect(name)
            if current is not None:
                need(claim_absence and driver_started)
                full_id=current['Id']
                need(re.fullmatch('[0-9a-f]{64}',full_id) and current['Name']=='/'+name)
                need(current['Config'].get('Labels',{}).get('eldion.messages.owner')==owner and current['Config']['Image']==IMAGE and current['HostConfig']['NetworkMode']=='none' and current['HostConfig'].get('LogConfig',{}).get('Type')=='none')
                if full_id not in created_ids:created_ids.append(full_id)
            DIAG_CLEANUP = 'volume_evidence'
            recorded_volumes=[]
            evidence=work/'volume-evidence.json'
            evidence_fd=os.open(evidence,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
            with os.fdopen(evidence_fd,'w',encoding='utf-8') as stream:
                json.dump({'ownedVolumes':[]},stream);stream.flush();os.fsync(stream.fileno())
            for full_id in dict.fromkeys(created_ids):
                DIAG_CLEANUP = 'object_identity'
                item=inspect(full_id)
                if item is None:continue
                need(item['Id']==full_id and item['Name']=='/'+name and item['Config'].get('Labels',{}).get('eldion.messages.owner')==owner and item['Config']['Image']==IMAGE and item['HostConfig']['NetworkMode']=='none' and item['HostConfig'].get('LogConfig',{}).get('Type')=='none')
                DIAG_CLEANUP = 'volume_claims'
                own_volumes=mount_guard.qualify_volume_claims(item,image_proof,full_id,owner,name,volume_inspect,volume_consumers)
                recorded_volumes.extend(own_volumes)
                evidence_fd=os.open(evidence,os.O_WRONLY|os.O_TRUNC|os.O_NOFOLLOW)
                with os.fdopen(evidence_fd,'w',encoding='utf-8') as stream:
                    json.dump({'ownedVolumes':recorded_volumes},stream);stream.flush();os.fsync(stream.fileno())
                DIAG_CLEANUP = 'object_remove'
                deleted=subprocess.run(docker+['rm','--force','--volumes',full_id],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=10)
                DIAG_CLEANUP = 'object_absence'
                need(deleted.returncode==0 and inspect(full_id) is None)
                mount_guard.qualify_volume_absence(own_volumes,volume_inspect)
            DIAG_CLEANUP = 'name_label_absence'
            need(inspect(name) is None and all(inspect(x) is None for x in created_ids))
            labels_after=subprocess.run(docker+['ps','-aq','--no-trunc','--filter','label=eldion.messages.owner='+owner],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=base_env,timeout=10)
            need(labels_after.returncode==0 and not labels_after.stdout.strip() and not labels_after.stderr)
            # Full volume residual proof is required before any PASS.
            # Also refuse unowned residuals; never delete by global diff/list.
            DIAG_CLEANUP = 'volume_residue'
            mount_guard.qualify_volume_residue(image_proof,recorded_volumes,volume_inspect,volume_names)
            cleanup_verified=True
            DIAG_PROOF = 'daemon_absence'
            DIAG_CLEANUP = 'process_proof'
            need(not group_failed and not agent_failed and not damaged_ids)
        finally:
            os.chdir(source_temp)
            try:
                # Remove only this newly created private tree after group/daemon
                # verification. A replaced/unknown tree is never recursively erased.
                if cleanup_verified and not group_failed and not agent_failed:
                    DIAG_CLEANUP = 'private_tree'
                need(cleanup_verified and not group_failed and not agent_failed and ident(os.lstat(root))==root_identity and ident(os.fstat(root_fd))==root_identity)
                shutil.rmtree(root)
                need(not os.path.lexists(root))
                if not group_failed and not agent_failed and not damaged_ids:
                    DIAG_CLEANUP = 'finished'
                    DIAG_PROOF = 'verified'
            finally:os.close(root_fd)
    DIAG_STAGE = 'complete'
    need(cleanup_verified and rc==0)
    print('MESSAGES_FULL_COPY_PASS cleanup=verified')

if __name__=='__main__':
    signal.signal(signal.SIGTERM,lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    signal.signal(signal.SIGINT,lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    try:main()
    except BaseException:
        print(diagnostic_line(),file=sys.stderr)
        print('MESSAGES_FULL_COPY_REFUSED sqlstate='+PUBLIC_SQLSTATE,file=sys.stderr)
        raise SystemExit(1) from None
