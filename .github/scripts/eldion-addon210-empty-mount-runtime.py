"""One public empty-image mounts experiment. No restore, SQL, source DB or secrets.

Only ROOT may choose its one separately reviewed hosted execution. No raw Docker
metadata, names, IDs, Env, Mounts, exceptions or errors are public output.
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import uuid

IMAGE = 'supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8'
SOURCE_PINS = {
    'eldion-addon210-mounts.py': 'cae1ce31bec5dabf8eaca06a496dbf700df288eef5efd1c7e7d3348f4daedf8f',
    'eldion-addon210-driver.sh': '1b628142a6f8ec96dce02c248824652e0930c0f49023d95d537e211b157bdc63',
    'eldion-addon210-supervise.py': 'f34114ba872bd6be2a03319fea9682529539c2fd52b9b5a3ff4b6f412412dfed',
}
# Each code identifies one original need() predicate, not a replacement policy.
PREDICATES = {
    ('kernel_probe', 99): 'probe_id',
    ('main', 156): 'cli_contract',
    ('main', 160): 'cli_inspect_status',
    ('main', 161): 'cli_single_record',
    ('main', 162): 'container_running',
    ('pgdata', 34): 'config_env_rows',
    ('pgdata', 36): 'config_env_pairs',
    ('pgdata', 38): 'config_env_keys',
    ('pgdata', 39): 'config_pgdata',
    ('qualify_identity', 49): 'owner_identity',
    ('qualify_identity', 50): 'container_identity',
    ('qualify_identity', 52): 'container_config_identity',
    ('qualify_identity', 53): 'command_identity',
    ('qualify_identity', 54): 'network_log_policy',
    ('qualify_identity', 55): 'host_isolation',
    ('qualify_identity', 56): 'pids_policy',
    ('qualify_image', 43): 'image_identity',
    ('qualify_image', 44): 'image_digest',
    ('qualify_image', 45): 'image_config',
    ('qualify_kernel', 79): 'kernel_canonical',
    ('qualify_kernel', 80): 'kernel_format',
    ('qualify_kernel', 84): 'kernel_record',
    ('qualify_kernel', 86): 'kernel_nested',
    ('qualify_kernel', 89): 'kernel_fs',
    ('qualify_kernel', 90): 'kernel_device',
    ('qualify_kernel', 93): 'kernel_required_options',
    ('qualify_kernel', 94): 'kernel_unsafe_options',
    ('qualify_kernel', 95): 'kernel_size',
    ('qualify_kernel', 96): 'kernel_count',
    ('qualify_mounts', 62): 'mount_config_matches_image',
    ('qualify_mounts', 63): 'tmpfs_destinations',
    ('qualify_mounts', 65): 'tmpfs_options',
    ('qualify_mounts', 67): 'mount_count',
    ('qualify_mounts', 70): 'tmpfs_record',
    ('qualify_mounts', 71): 'tmpfs_name_driver_empty',
    ('qualify_volume_absence', 138): 'owned_volume_absence',
    ('qualify_volume_claims', 117): 'prior_volume_inventory',
    ('qualify_volume_claims', 118): 'prior_volume_names',
    ('qualify_volume_claims', 119): 'mount_inventory',
    ('qualify_volume_claims', 122): 'mount_type',
    ('qualify_volume_claims', 125): 'volume_new_anonymous',
    ('qualify_volume_claims', 127): 'volume_metadata_identity',
    ('qualify_volume_claims', 128): 'volume_local_options',
    ('qualify_volume_claims', 129): 'volume_private_mountpoint',
    ('qualify_volume_claims', 130): 'volume_timestamp_zone',
    ('qualify_volume_claims', 132): 'volume_capture_time',
    ('qualify_volume_claims', 133): 'volume_exclusive_consumer',
    ('qualify_volume_residue', 143): 'global_volume_residue',
    ('read', 105): 'probe_exec',
    ('read_proof', 149): 'proof_file_identity',
    ('read_proof', 151): 'proof_identity',
    ('read_proof', 152): 'proof_volume_policy',
    ('volume_declarations', 27): 'image_volume_shape',
    ('volume_declarations', 30): 'image_volume_policy',
}
CONDITIONS = set(PREDICATES.values()) | {'not_observed', 'passed_all', 'unmapped_guard_predicate', 'unexpected_runtime', 'interrupted'}
STAGES = {'boot', 'contract', 'source_pins', 'private_root', 'pull', 'image_inspect', 'image_guard', 'volume_inventory', 'name_preflight', 'create', 'register_full_id', 'proof_write', 'guard_cli', 'finished'}
CLEANUPS = {'not_started', 'not_created', 'id_inventory', 'label_inventory', 'identity', 'volume_claims', 'remove', 'absence', 'residue', 'private_tree', 'finished', 'refused'}

class Refused(RuntimeError):
    pass

class PredicateRefused(Refused):
    def __init__(self, code):
        self.code = code if code in CONDITIONS else 'unmapped_guard_predicate'

def require(ok):
    if not ok:
        raise Refused()

PROJECTION = {}

def project(table):
    dest=b'/var/lib/postgresql/data'
    rows=[row.split(b' ') for row in table.splitlines()]
    found=[f for f in rows if len(f)>=10 and f[4]==dest]
    if len(found)!=1: return {'singleTarget':False}
    f=found[0]
    opts=f[5].split(b',')
    sup=f[-1].split(b',')
    return dict(singleTarget=True,rootExact=f[3]==b'/',fsTmpfs=f[-3]==b'tmpfs',
        sourceForm={b'tmpfs':'tmpfs',b'none':'none',b'shm':'shm',b'device':'device'}.get(f[-2],'other'),
        sizeExact=b'size=1048576k' in sup,rw=b'rw' in opts and b'rw' in sup,
        nosuid=b'nosuid' in opts,nodev=b'nodev' in opts,
        nested=any(len(row)>4 and row[4].startswith(dest+b'/') for row in rows))

def command_status(result):
    detail=(result.stderr+b' '+result.stdout).lower()
    if result.returncode==0 and not result.stderr: return 'ok'
    if b'permission denied' in detail: return 'denied'
    if b'no such file or directory' in detail: return 'absent'
    if b'invalid option' in detail or b'unrecognized option' in detail or b'unknown option' in detail: return 'unsupported_option'
    if b'not found' in detail or b'executable file' in detail: return 'missing_exe'
    if b'is not running' in detail: return 'stopped'
    if b'oci runtime exec' in detail: return 'exec_refused'
    if b'not a directory' in detail: return 'not_directory'
    if not detail.strip(): return 'empty_failure'
    return 'other_failure'

def canonical_check(module,command,full_id):
    # The immutable guard has validated identity, PGDATA, image, network, and
    # HostConfig. We observe tools only in this empty, verified namespace.
    require(re.fullmatch('[a-f0-9]{64}',full_id))
    dest='/var/lib/postgresql/data'
    clean=['env','-i','PATH=/usr/local/bin:/usr/bin:/bin']
    def probe(key,args):
        result=command(['exec',full_id,*args])
        PROJECTION[key]=command_status(result)
        return result.stdout if PROJECTION[key]=='ok' else b''
    # Single, separate controlled comparison of supported flags and path type.
    root=probe('rootOption',clean+['readlink','-e','/'])
    PROJECTION['rootExactSlash']=root==b'/\n'
    link=probe('canonicalF',clean+['readlink','-f',dest])
    PROJECTION['fMatches']=link==dest.encode()+b'\n'
    status=probe('dirAccess',clean+['sh','-c','test -d /var/lib/postgresql/data && test -x /var/lib/postgresql/data && printf yes'])
    PROJECTION['directorySearchable']=status==b'yes'
    canonical=probe('physicalPwd',clean+['sh','-ec','cd -P /var/lib/postgresql/data; pwd -P'])
    table=probe('mountTable',clean+['cat','/proc/self/mountinfo'])
    if table:PROJECTION.update(project(table))
    PROJECTION['pwdMatches']=canonical==dest.encode()+b'\n'
    try:
        module.qualify_kernel(canonical,table)
        PROJECTION['physicalCandidate']='passed'
    except PredicateRefused as e:
        PROJECTION['physicalCandidate']=e.code if e.code in CONDITIONS else 'unknown'
    return canonical,table



def traced_need(ok):
    frame = sys._getframe(1)
    if frame.f_code.co_name=='read' and frame.f_lineno==105:
        cmd=frame.f_locals['args'][0]
        field={'readlink':'canonicalExec','cat':'mountinfoExec'}.get(cmd)
        if field:
            rc=frame.f_locals['result'].returncode
            PROJECTION[field+'Reason']=command_status(frame.f_locals['result'])
            PROJECTION[field]='passed' if ok else {0:'stderr',1:'one',126:'cannot_exec',127:'missing'}.get(rc,'other')
    if frame.f_code.co_name=='qualify_kernel' and frame.f_lineno==79:
        PROJECTION.update(project(frame.f_locals['table']))
    if not ok:
        raise PredicateRefused(PREDICATES.get((frame.f_code.co_name, frame.f_lineno), 'unmapped_guard_predicate'))

def run_command(name, owner):
    return ['run', '-d', '--name', name, '--label', 'eldion.addon210.owner=' + owner,
            '--log-driver=none', '--network', 'none', '--no-healthcheck', '--pids-limit', '256',
            '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=1073741824', '-e', 'POSTGRES_PASSWORD',
            IMAGE, 'postgres', '-c', 'shared_preload_libraries=pg_cron,pg_net', '-c', 'max_worker_processes=0',
            '-c', 'cron.database_name=eldion_rehearsal', '-c', 'cron.launch_active_jobs=off']

def finite_receipt(stage, condition, guard, cleanup, cleanup_condition, created, attempted, invoked, verified):
    def fixed(value, allowed, fallback):
        return value if type(value) is str and value in allowed else fallback
    attempted = attempted is True
    verified = verified is True
    return {'protocol': 'addon210-path-proof-v3',
            'stage': fixed(stage, STAGES, 'boot'),
            'guard': fixed(guard, {'not_observed', 'passed', 'refused', 'unknown'}, 'unknown'),
            'condition': fixed(condition, CONDITIONS, 'unmapped_guard_predicate'),
            'cleanup': fixed(cleanup, CLEANUPS, 'refused'),
            'cleanupCondition': fixed(cleanup_condition, CONDITIONS, 'unmapped_guard_predicate'),
            'created': created is True, 'cleanupVerified': verified is True,
            'createAttempted': attempted is True,
            'mountGuardInvoked': invoked is True,
            'cleanupProof': ('not_created' if not attempted else 'owned_absence_and_tree') if verified else 'not_verified',
            'image': IMAGE, 'guardSHA256': SOURCE_PINS['eldion-addon210-mounts.py'],
            'sourceDBRead': False, 'restorePerformed': False, 'sqlExecuted': False,
            'realSecretUsed': False, 'productionPolicyChanged': False, 'copyAdmitted': False}

def diagnostic_completed(guard, condition, verified, invoked):
    if type(guard) is not str or type(condition) is not str or verified is not True:
        return False
    return ((guard == 'passed' and condition == 'passed_all' and invoked is True)
            or (guard == 'refused' and condition in set(PREDICATES.values())))

def observable_shape(item):
    # Only exact public categories. This never grants admission to a DB copy.
    mounts = item.get('Mounts')
    shape = 'empty' if mounts == [] else 'single_tmpfs' if (
        isinstance(mounts, list) and len(mounts) == 1 and isinstance(mounts[0], dict)
        and mounts[0].get('Type') == 'tmpfs' and mounts[0].get('Destination') == '/var/lib/postgresql/data'
    ) else 'other'
    options = (item.get('HostConfig', {}).get('Tmpfs') or {}).get('/var/lib/postgresql/data', '')
    words = options.split(',') if isinstance(options, str) else []
    fmt = 'other'
    for size, key in (('1073741824', 'bytes'), ('1g', 'g'), ('1024m', 'm'), ('1048576k', 'k')):
        if len(words) == 4 and set(words) == {'rw','nosuid','nodev','size=' + size}:
            fmt = key
    return shape, fmt


def final_proof(removed, cleanup, attempted, terminal):
    return removed is True and cleanup == 'finished' and (not attempted or terminal is True)


def main():
    stage, condition, guard_result = 'contract', 'not_observed', 'not_observed'
    cleanup, cleanup_condition, verified = 'not_started', 'not_observed', False
    root = None; root_fd = None; root_identity = None; module = None
    created = False; creation_attempted = False; initial_absence = False; guard_invoked = False
    terminal = False
    shape, fmt = 'not_observed', 'not_observed'
    proof = None; full_ids = []; owner = str(uuid.uuid4()); name = 'eldion-addon210-' + owner
    try:
        require(sys.platform == 'linux' and len(sys.argv) == 1 and sys.version_info[:3] == (3, 12, 16))
        require(set(os.environ) <= {'PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'LD_LIBRARY_PATH'})
        os.umask(0o077)
        stage = 'source_pins'
        sources = Path(__file__).resolve().parent
        for filename, pin in SOURCE_PINS.items():
            path = sources / filename
            require(path.is_file() and not path.is_symlink() and hashlib.sha256(path.read_bytes()).hexdigest() == pin)
        spec = importlib.util.spec_from_file_location('owned_empty_mount_guard', sources / 'eldion-addon210-mounts.py')
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        # Same predicate decisions as the immutable guard, with finite failure IDs.
        module.need = traced_need
        temp = Path(os.environ['TMPDIR']).resolve()
        require(temp.is_dir() and temp.stat().st_uid == os.getuid() and not (temp.stat().st_mode & 0o022))
        stage = 'private_root'
        root = Path(tempfile.mkdtemp(prefix='addon210-empty-public-', dir=temp))
        initial = os.lstat(root)
        root_identity = (initial.st_dev, initial.st_ino, initial.st_uid, stat.S_IMODE(initial.st_mode))
        require(root_identity[2:] == (os.getuid(), 0o700))
        root_fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        opened = os.fstat(root_fd)
        require((opened.st_dev, opened.st_ino, opened.st_uid, stat.S_IMODE(opened.st_mode)) == root_identity)
        env = {'PATH': os.environ['PATH'], 'HOME': str(root)}
        docker = ['docker', '--host', 'unix:///var/run/docker.sock']
        def command(args, limit=10, extra=None):
            child_env = dict(env)
            if extra: child_env.update(extra)
            return subprocess.run(docker + args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=child_env, close_fds=True, timeout=limit)
        def inspect(target):
            result = command(['inspect', '--type', 'container', target])
            if result.returncode == 0:
                require(not result.stderr); rows = json.loads(result.stdout); require(len(rows) == 1); return rows[0]
            require(result.returncode == 1 and result.stdout.strip() in (b'', b'[]'))
            require(re.fullmatch(rb'Error(?: response from daemon)?: No such (?:object|container): ' + re.escape(target.encode()) + rb'\s*', result.stderr))
            return None
        def volume_names():
            result = command(['volume', 'ls', '--format', '{{.Name}}'])
            require(result.returncode == 0 and not result.stderr)
            rows = result.stdout.decode().splitlines()
            require(len(rows) == len(set(rows)) and all(re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]*', v) for v in rows))
            return sorted(rows)
        def inspect_volume(target):
            require(re.fullmatch('[0-9a-f]{64}', target))
            result = command(['volume', 'inspect', target])
            if result.returncode == 0:
                rows = json.loads(result.stdout); require(len(rows) == 1 and not result.stderr); return rows[0]
            require(result.returncode == 1 and result.stdout.strip() in (b'', b'[]'))
            require(re.fullmatch(rb'(?:Error(?: response from daemon)?: No such volume: ' + re.escape(target.encode()) + rb'|Error response from daemon: get ' + re.escape(target.encode()) + rb': no such volume)\s*', result.stderr))
            return None
        def consumers(target):
            result = command(['ps', '-aq', '--no-trunc', '--filter', 'volume=' + target])
            require(result.returncode == 0 and not result.stderr)
            rows = result.stdout.decode().splitlines(); require(all(re.fullmatch('[0-9a-f]{64}', v) for v in rows)); return rows
        try:
            stage = 'pull'
            result = command(['pull', IMAGE], limit=90); require(result.returncode == 0)
            stage = 'image_inspect'
            result = command(['image', 'inspect', IMAGE]); require(result.returncode == 0 and not result.stderr)
            rows = json.loads(result.stdout); require(len(rows) == 1)
            stage = 'image_guard'
            proof = module.qualify_image(rows[0])
            stage = 'volume_inventory'
            proof.update(priorVolumes=volume_names(), capturedAt=time.time())
            stage = 'proof_write'
            proof_path = root / 'image-proof.json'
            fd = os.open(proof_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, 'w', encoding='utf-8') as stream:
                json.dump(proof, stream); stream.flush(); os.fsync(stream.fileno())
            stage = 'name_preflight'
            require(inspect(name) is None); initial_absence = True
            stage = 'create'
            creation_attempted = True
            result = command(run_command(name, owner), limit=30, extra={'POSTGRES_PASSWORD': 'addon210-empty-public-synthetic-only'})
            require(result.returncode == 0)
            # The daemon can create a container before the CLI returns; fallback
            # ownership inspection is therefore also required on failed create.
            stage = 'register_full_id'
            returned = result.stdout.decode().strip(); require(re.fullmatch('[0-9a-f]{64}', returned))
            item = inspect(name); require(item is not None and item['Id'] == returned)
            full_ids.append(returned); created = True
            terminal = True
            fd = os.open(root / 'owned-id', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, 'w', encoding='ascii') as stream:
                stream.write(returned + '\n'); stream.flush(); os.fsync(stream.fileno())
            module.qualify_identity(item, proof, returned, owner, name)
            shape, fmt = observable_shape(item)
            stage = 'guard_cli'
            original_argv = sys.argv
            output = io.StringIO()
            try:
                sys.argv = ['eldion-addon210-mounts.py', '--container', returned, str(proof_path), owner, name]
                guard_invoked = True
                # Only after the pinned guard reaches its own probe, compare
                # physical pwd against the SAME kernel predicates. The original
                # guard result is never overwritten, even if the alternative passes.
                original_probe=module.kernel_probe
                def observe_path(full):
                    require(full==returned)
                    try:
                        return original_probe(full)
                    finally:
                        canonical_check(module,command,full)
                module.kernel_probe=observe_path
                with contextlib.redirect_stdout(output): module.main()
                require(output.getvalue() == 'ADDON210_PRE_RESTORE_MOUNTS_OK\n')
                guard_result, condition = 'passed', 'passed_all'
            except PredicateRefused as error:
                guard_result, condition = 'refused', error.code
            finally:
                sys.argv = original_argv
        except PredicateRefused as error:
            guard_result, condition = 'refused', error.code
        except (KeyboardInterrupt, SystemExit):
            guard_result, condition = 'unknown', 'interrupted'
        except BaseException:
            guard_result, condition = 'unknown', 'unexpected_runtime'
        finally:
            if not creation_attempted:
                cleanup = 'not_created'; verified = True
            else:
                try:
                    cleanup = 'id_inventory'
                    require(initial_absence and proof is not None)
                    cleanup = 'label_inventory'
                    result = command(['ps', '-aq', '--no-trunc', '--filter', 'label=eldion.addon210.owner=' + owner])
                    require(result.returncode == 0 and not result.stderr)
                    labels = result.stdout.decode().splitlines(); require(all(re.fullmatch('[0-9a-f]{64}', v) for v in labels))
                    full_ids.extend(labels)
                    current = inspect(name)
                    if current is not None:
                        module.qualify_identity(current, proof, current['Id'], owner, name)
                        full_ids.append(current['Id']); created = True
                    owned_volumes = []
                    for full_id in dict.fromkeys(full_ids):
                        cleanup = 'identity'
                        item = inspect(full_id)
                        if item is None: continue
                        module.qualify_identity(item, proof, full_id, owner, name)
                        cleanup = 'volume_claims'
                        claims = module.qualify_volume_claims(item, proof, full_id, owner, name, inspect_volume, consumers)
                        owned_volumes.extend(claims)
                        cleanup = 'remove'
                        result = command(['rm', '--force', '--volumes', full_id]); require(result.returncode == 0)
                        cleanup = 'absence'
                        require(inspect(full_id) is None)
                        module.qualify_volume_absence(claims, inspect_volume)
                    require(inspect(name) is None and all(inspect(v) is None for v in full_ids))
                    result = command(['ps', '-aq', '--no-trunc', '--filter', 'label=eldion.addon210.owner=' + owner])
                    require(result.returncode == 0 and not result.stdout.strip() and not result.stderr)
                    cleanup = 'residue'
                    module.qualify_volume_residue(proof, owned_volumes, inspect_volume, volume_names)
                    verified = True
                except PredicateRefused as error:
                    cleanup_condition = error.code
                except BaseException:
                    cleanup_condition = 'unexpected_runtime'
            if verified:
                cleanup = 'private_tree'
                current_root = os.lstat(root)
                current_identity = (current_root.st_dev, current_root.st_ino, current_root.st_uid, stat.S_IMODE(current_root.st_mode))
                fd_identity = os.fstat(root_fd)
                require(current_identity == root_identity and (fd_identity.st_dev, fd_identity.st_ino, fd_identity.st_uid, stat.S_IMODE(fd_identity.st_mode)) == root_identity)
                shutil.rmtree(root); require(not os.path.lexists(root))
                cleanup = 'finished'; cleanup_condition = 'passed_all'
    except PredicateRefused as error:
        condition, guard_result = error.code, 'refused'
    except (KeyboardInterrupt, SystemExit):
        condition, guard_result = 'interrupted', 'unknown'
    except BaseException:
        if cleanup == 'private_tree':
            verified = False; cleanup_condition = 'unexpected_runtime'
        else: condition, guard_result = 'unexpected_runtime', 'unknown'
    finally:
        if root_fd is not None:
            try: os.close(root_fd)
            except OSError: verified = False; cleanup_condition = 'unexpected_runtime'
    verified = final_proof(verified, cleanup, creation_attempted, terminal)
    if creation_attempted and not terminal:
        cleanup, cleanup_condition = 'refused', 'unexpected_runtime'
    if guard_result == 'passed' and verified: stage = 'finished'
    receipt = finite_receipt(stage, condition, guard_result, cleanup, cleanup_condition, created, creation_attempted, guard_invoked, verified)
    receipt.update(PROJECTION)
    receipt.update(mountShape=shape, tmpfsSizeFormat=fmt, createConfirmed=terminal)
    print(json.dumps(receipt, sort_keys=True))
    return 0 if diagnostic_completed(guard_result, condition, verified, guard_invoked) else 1

if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    signal.signal(signal.SIGINT, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    raise SystemExit(main())
