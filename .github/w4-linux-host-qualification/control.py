"""External workflow controller: exact artificial ZIP only, no W4/product calls."""
import argparse
import ast
import hashlib
import io
import json
import math
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import stat
import subprocess
import sys
import time
import zipfile

PACKAGE_SHA = '828df3c37fd36a3e643935c652c8d8bd7c8385fda2374290a9e5129b614330e1'
MANIFEST_SHA = 'ec7904a9cff5b8610891c815b786b11c3bf1ad9a9b70ce438441c2edf28ffd72'
EXPECTED_FILES = {
    'README.md', 'host_primitives.py', 'qualify.py', 'verify_bundle.py',
    'process_evidence.py', 'probe_process_evidence.py', 'run-linux-once.sh',
    'network-diagnostic.py', 'source-pins.json', 'bundle-manifest.json',
    'netlink_reader.py', 'diagnostic-parent.py', 'diagnostic-child.py',
    *('accepted-r2/' + name for name in (
        'check-claim.py', 'check-config.py', 'claim.py', 'config.py',
        'dry.py', 'fixture.py', 'route.py')),
}
TEST_NAMES = {'source-pins', 'isolated-network', 'owner-ledger',
              'immutable-snapshot', 'blocking-deadline-and-cleanup'}
ROUTE_SHA = '762d21a319ae7fda5ab78f4b007abbd4bb4e11d7d271fbb75cc9f07b93d67380'
CONTEXT_ENV = {
    'runner_environment': 'HOST_RUNNER_ENVIRONMENT', 'head_sha': 'HOST_EXPECTED_HEAD',
    'checked_out_head': 'HOST_CHECKED_OUT_HEAD', 'repository': 'HOST_REPOSITORY',
    'run_id': 'HOST_RUN_ID', 'attempt': 'HOST_RUN_ATTEMPT', 'event_sha': 'HOST_EVENT_SHA',
    'event_name': 'HOST_EVENT_NAME', 'head_ref': 'HOST_HEAD_REF',
    'runner_name': 'HOST_RUNNER_NAME', 'runner_os': 'HOST_RUNNER_OS',
    'runner_arch': 'HOST_RUNNER_ARCH', 'workflow_ref': 'HOST_WORKFLOW_REF',
    'job': 'HOST_JOB', 'image_os': 'ImageOS', 'image_version': 'ImageVersion',
}


class Hold(RuntimeError):
    pass


def need(value, reason):
    if not value:
        raise Hold(reason)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def shape(value, keys, code):
    need(type(value) is dict and set(value) == set(keys), code)


def exact(value, expected, code):
    shape(value, expected, code)
    need(all(type(value[key]) is type(wanted) and value[key] == wanted
             for key, wanted in expected.items()), code)


def finite(value, code):
    need(type(value) is float and math.isfinite(value) and value > 0, code)
    return value


def integer(value, minimum, code):
    need(type(value) is int and value >= minimum, code)
    return value


def clock_now():
    return time.monotonic()


def elf_image_profile(expected_path, actual_path, expected_raw, actual_raw, expected_identity, actual_identity):
    # Finite Ubuntu24.04/X64 Python image binding, not a general ELF loader.
    for raw in (expected_raw, actual_raw):
        need(type(raw) is bytes and 64 <= len(raw) <= 33554432, 'PYTHON_ELF_SIZE')
        need(raw[:7] == b'\x7fELF\x02\x01\x01'
             and int.from_bytes(raw[16:18], 'little') in (2, 3)
             and int.from_bytes(raw[18:20], 'little') == 62
             and int.from_bytes(raw[20:24], 'little') == 1
             and int.from_bytes(raw[52:54], 'little') == 64, 'PYTHON_ELF_HEADER')
    need(type(expected_path) is str and expected_path.startswith('/')
         and actual_path == expected_path and not actual_path.endswith(' (deleted)'), 'PYTHON_ACTUAL_IMAGE_PATH')
    for identity in (expected_identity, actual_identity):
        need(set(identity) == {'dev','ino','mode','uid','nlink','size','mtime_ns','ctime_ns'}
             and all(type(v) is int for v in identity.values())
             and stat.S_ISREG(identity['mode']) and identity['uid'] == 0
             and not identity['mode'] & 0o022 and identity['ino'] > 0
             and identity['nlink'] > 0 and identity['size'] == len(expected_raw), 'PYTHON_ELF_FILE_PROFILE')
    need(expected_identity == actual_identity and sha(expected_raw) == sha(actual_raw), 'PYTHON_ACTUAL_IMAGE_IDENTITY')
    return {'path':'/usr/bin/python3','resolved':expected_path,'sha256':sha(expected_raw),
            'actual_exe':actual_path,'identity':expected_identity}


def interpreter_image():
    expected = Path('/usr/bin/python3').resolve()
    actual_path = os.readlink('/proc/self/exe')
    def identity(info):
        return dict(zip(('dev','ino','mode','uid','nlink','size','mtime_ns','ctime_ns'),
            (info.st_dev,info.st_ino,info.st_mode,info.st_uid,info.st_nlink,info.st_size,info.st_mtime_ns,info.st_ctime_ns)))
    fds = []
    try:
        fds.append(os.open(expected, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC))
        # This one fixed proc magic link must be followed to bind the executing image.
        fds.append(os.open('/proc/self/exe', os.O_RDONLY | os.O_CLOEXEC))
        before = [identity(os.fstat(fd)) for fd in fds]
        need(all(stat.S_ISREG(row['mode']) and 64 <= row['size'] <= 33554432 for row in before), 'PYTHON_ELF_FILE_PROFILE')
        content = []
        for fd, row in zip(fds, before):
            parts, remaining = [], row['size']
            while remaining:
                piece = os.read(fd, min(1048576, remaining))
                need(0 < len(piece) <= remaining, 'PYTHON_ELF_READ')
                parts.append(piece)
                remaining -= len(piece)
            need(os.read(fd, 1) == b'', 'PYTHON_ELF_GREW')
            content.append(b''.join(parts))
        after = [identity(os.fstat(fd)) for fd in fds]
        need(before == after and identity(expected.lstat()) == before[0]
             and os.readlink('/proc/self/exe') == actual_path, 'PYTHON_ELF_CHANGED')
        return elf_image_profile(str(expected), actual_path, *content, *before)
    finally:
        for fd in fds:
            os.close(fd)


def runtime_info():
    return {'python': sys.version, 'python_version': list(sys.version_info[:3]),
            'kernel': platform.release(), 'platform': platform.platform(),
            'system': platform.system(), 'machine': platform.machine(),
            'network_namespace': os.readlink('/proc/self/ns/net')}


def trusted_context():
    # Values come anew from GitHub contexts on BOTH steps, never from artifact JSON.
    ctx = {key: os.environ.get(variable) for key, variable in CONTEXT_ENV.items()}
    need(all(type(value) is str and 0 < len(value) < 512 and '\n' not in value
             for value in ctx.values()), 'CURRENT_CONTEXT_MISSING')
    need(ctx['runner_environment'] == 'github-hosted'
         and ctx['runner_os'] == 'Linux' and ctx['runner_arch'] == 'X64', 'CURRENT_RUNNER')
    need(ctx['event_name'] == 'pull_request' and ctx['job'] == 'qualify-host-only'
         and ctx['head_ref'].startswith('codex/w4-linux-host-qual-'), 'CURRENT_EVENT')
    need(re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', ctx['repository']), 'CURRENT_REPOSITORY')
    need(ctx['workflow_ref'].startswith(ctx['repository'] +
         '/.github/workflows/w4-linux-host-qualification.yml@refs/'), 'CURRENT_WORKFLOW')
    need(all(re.fullmatch('[0-9a-f]{40}', ctx[key])
             for key in ('head_sha', 'event_sha', 'checked_out_head'))
         and ctx['checked_out_head'] == ctx['head_sha'], 'CURRENT_HEAD')
    need(all(re.fullmatch('[1-9][0-9]{0,19}', ctx[key]) for key in ('run_id', 'attempt')),
         'CURRENT_RUN_ATTEMPT')
    need(ctx['image_os'] == 'ubuntu24'
         and re.fullmatch(r'[0-9]+(?:\.[0-9]+)+', ctx['image_version']), 'CURRENT_IMAGE')
    return ctx


def read_small(path, maximum):
    path = Path(path)
    info = path.lstat()
    need(stat.S_ISREG(info.st_mode) and not path.is_symlink()
         and 0 <= info.st_size <= maximum, 'EVIDENCE_FILE')
    raw = path.read_bytes()
    need(len(raw) <= maximum, 'EVIDENCE_SIZE')
    return raw


def read_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            need(key not in result, 'JSON_DUPLICATE_KEY')
            result[key] = value
        return result
    def invalid_constant(value):
        raise Hold('JSON_NONFINITE')
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=invalid_constant)


def inspect_entries(infos):
    names = [item.filename for item in infos]
    need(len(names) == len(set(names)) == 20 and set(names) == EXPECTED_FILES,
         'ZIP_MEMBER_SET')
    need(sum(item.file_size for item in infos) < 2 * 1024 * 1024, 'ZIP_TOTAL_SIZE')
    for item in infos:
        path = PurePosixPath(item.filename)
        need(not path.is_absolute() and path.parts and '..' not in path.parts
             and '\\' not in item.filename and ':' not in item.filename,
             'ZIP_UNSAFE_PATH')
        need(not item.is_dir() and stat.S_ISREG(item.external_attr >> 16), 'ZIP_FILE_TYPE')
        need(item.compress_type == zipfile.ZIP_DEFLATED and not item.flag_bits & 1,
             'ZIP_FORMAT')
        need(0 < item.file_size < 512 * 1024, 'ZIP_ENTRY_SIZE')


def validate_zip(raw):
    need(len(raw) == 49013 and sha(raw) == PACKAGE_SHA, 'PACKAGE_PIN')
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        inspect_entries(archive.infolist())
        files = {name: archive.read(name) for name in EXPECTED_FILES}
    need(sha(files['bundle-manifest.json']) == MANIFEST_SHA, 'MANIFEST_PIN')
    manifest = json.loads(files['bundle-manifest.json'])
    need(set(manifest) == EXPECTED_FILES - {'bundle-manifest.json'}, 'MANIFEST_MEMBERS')
    need(all(sha(files[name]) == pin for name, pin in manifest.items()), 'FILE_PIN')
    for name, content in files.items():
        if name.endswith('.py'):
            ast.parse(content, filename=name, feature_version=(3, 12))
            compile(content, name, 'exec')
    return files


def evidence_dir(path):
    target = Path(path)
    need(target.is_dir() and not target.is_symlink(), 'EVIDENCE_DIRECTORY')
    return target


def stage(package, root, evidence):
    evidence = evidence_dir(evidence)
    meta = {
        'status': 'HOLD', 'scope': 'HOST_PRIMITIVES_ONLY',
        'package_sha256': PACKAGE_SHA, 'manifest_sha256': MANIFEST_SHA,
        'controller_sha256': sha(Path(__file__).read_bytes()),
        'staged_monotonic': clock_now(),
        'protected_authorization': False, 'production_execution': False,
    }
    try:
        meta['context'] = trusted_context()
        meta['runtime'] = runtime_info()
        need(sys.platform == 'linux' and platform.machine() == 'x86_64', 'UBUNTU_X64_REQUIRED')
        need(sys.version_info[:2] == (3, 12), 'SYSTEM_PYTHON_312_REQUIRED')
        for binary in ('sudo', 'unshare', 'timeout', 'sh'):
            need(shutil.which(binary, path='/usr/bin:/bin') is not None, 'MISSING_' + binary)
        import signal
        need(hasattr(os,'pidfd_open') and hasattr(signal,'pidfd_send_signal'), 'PIDFD_REQUIRED')
        import fcntl
        need(all(hasattr(fcntl, name) for name in (
            'F_ADD_SEALS', 'F_GET_SEALS', 'F_SEAL_WRITE', 'F_SEAL_GROW',
            'F_SEAL_SHRINK', 'F_SEAL_SEAL')), 'MEMFD_CONSTANTS')
        need(all(hasattr(os, name) for name in ('memfd_create', 'pread', 'pwrite',
            'MFD_CLOEXEC', 'MFD_ALLOW_SEALING', 'O_DIRECTORY', 'O_NOFOLLOW', 'O_NONBLOCK')),
            'LINUX_PYTHON_APIS')
        files = validate_zip(Path(package).read_bytes())
        root = Path(root)
        need(not root.exists() and not root.is_symlink(), 'SANDBOX_ALREADY_EXISTS')
        root.mkdir(mode=0o700)
        root = root.resolve()
        for name in sorted(files):
            target = root.joinpath(*PurePosixPath(name).parts)
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            need(target.parent.resolve().is_relative_to(root), 'EXTRACTION_OUTSIDE_SANDBOX')
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            try:
                with os.fdopen(fd, 'wb') as stream:
                    stream.write(files[name])
            except BaseException:
                raise
        # Same standard-library Python and empty environment as the kernel host test.
        probe = subprocess.run(['/usr/bin/python3', '-I', '-S', '-B',
            str(root / 'probe_process_evidence.py')], stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10,
            env={'PATH': '/usr/bin:/bin', 'HOME': '/nonexistent', 'LANG': 'C.UTF-8'})
        (evidence / 'portable.stdout.log').write_bytes(probe.stdout)
        (evidence / 'portable.stderr.log').write_bytes(probe.stderr)
        need(probe.returncode == 0, 'PORTABLE_PROBE_REFUSED')
        (evidence / 'bundle-manifest.json').write_bytes(files['bundle-manifest.json'])
        actual_image = interpreter_image()
        meta['status'] = 'STAGED_EXACT_ARTIFICIAL_PACKAGE'
    except BaseException as exc:
        meta['failure'] = str(exc)[:160]
        raise
    finally:
        raw_contract = (json.dumps(meta, indent=2, sort_keys=True, allow_nan=False) + '\n').encode()
        (evidence / 'host-contract.json').write_bytes(raw_contract)
    # The platform step output pins the actual staged contract, outside the evidence JSON.
    diagnostic = {'schema':1,'diagnostic_only':True,'root':str(root),
        'host_contract_sha256':sha(raw_contract),'context':meta['context'],
        'parent_netns':meta['runtime']['network_namespace'],
        'parent_pidns':os.readlink('/proc/self/ns/pid'),
        'interpreter':actual_image,
        'tools':{binary:sha(read_small(Path(binary).resolve(),33554432)) for binary in
            ('/usr/bin/unshare','/usr/bin/timeout','/usr/bin/sudo','/usr/bin/env')},
        'sources':{name:sha(files[name]) for name in ('netlink_reader.py','process_evidence.py',
            'diagnostic-parent.py','diagnostic-child.py','host_primitives.py','qualify.py',
            'source-pins.json','accepted-r2/claim.py')},
        'r11_seconds':[45,5,60],'entry':'single-init-host-v1',
        'launcher_argv':['/usr/bin/unshare','--net','--pid','--fork','--mount-proc','--kill-child=KILL',
            '/usr/bin/python3','-I','-S','-B',str(root/'diagnostic-child.py'),'CONTRACT_SHA256']}
    raw_diagnostic=(json.dumps(diagnostic,indent=2,sort_keys=True,allow_nan=False)+'\n').encode()
    (root/'diagnostic-contract.json').write_bytes(raw_diagnostic)
    (evidence/'diagnostic-contract.json').write_bytes(raw_diagnostic)
    output = os.environ.get('GITHUB_OUTPUT')
    need(output, 'PLATFORM_OUTPUT_MISSING')
    fd = os.open(output, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW)
    with os.fdopen(fd, 'a', encoding='utf-8') as stream:
        stream.write('contract_sha256=' + sha(raw_contract) + '\n')
        stream.write('diagnostic_contract_sha256=' + sha(raw_diagnostic) + '\n')


def validate_contract(evidence):
    current = trusted_context()
    expected_pin = os.environ.get('HOST_EXPECTED_CONTRACT_SHA', '')
    need(re.fullmatch('[a-f0-9]{64}', expected_pin), 'CURRENT_CONTRACT_PIN_MISSING')
    raw = read_small(evidence / 'host-contract.json', 16384)
    need(sha(raw) == expected_pin, 'CONTRACT_PIN')
    contract = read_json(raw)
    shape(contract, {'status', 'scope', 'package_sha256', 'manifest_sha256',
        'controller_sha256', 'staged_monotonic', 'protected_authorization',
        'production_execution', 'context', 'runtime'}, 'CONTRACT_SHAPE')
    need(contract['status'] == 'STAGED_EXACT_ARTIFICIAL_PACKAGE'
         and contract['scope'] == 'HOST_PRIMITIVES_ONLY', 'CONTRACT_STATUS')
    need(contract['package_sha256'] == PACKAGE_SHA and contract['manifest_sha256'] == MANIFEST_SHA
         and contract['controller_sha256'] == sha(Path(__file__).read_bytes()), 'CONTRACT_PINS')
    need(contract['protected_authorization'] is False
         and contract['production_execution'] is False, 'CONTRACT_SCOPE')
    need(contract['context'] == current, 'CONTRACT_CURRENT_CONTEXT')
    runtime = runtime_info()
    need(contract['runtime'] == runtime and runtime['system'] == 'Linux'
         and runtime['machine'] == 'x86_64' and runtime['python_version'][:2] == [3, 12],
         'CONTRACT_CURRENT_RUNTIME')
    finite(contract['staged_monotonic'], 'CONTRACT_TIME')
    need(0 <= clock_now() - contract['staged_monotonic'] <= 300, 'CONTRACT_TIME')
    need(sha(read_small(evidence / 'bundle-manifest.json', 16384)) == MANIFEST_SHA,
         'EVIDENCE_MANIFEST_PIN')
    return contract, expected_pin


def validate_process_case(case, staged, now):
    shape(case, {'name', 'requested_seconds', 'started_monotonic', 'deadline_monotonic',
        'cleanup_verified_monotonic', 'elapsed_seconds', 'group_empty', 'escaped_setsid_stopped',
        'active_process_evidence', 'remaining_processes', 'heartbeat_bytes'}, 'DEADLINE_CASE_SHAPE')
    need(type(case['requested_seconds']) is float and case['requested_seconds'] == 0.35,
         'DEADLINE_REQUEST')
    start = finite(case['started_monotonic'], 'DEADLINE_TIME')
    deadline = finite(case['deadline_monotonic'], 'DEADLINE_TIME')
    cleanup = finite(case['cleanup_verified_monotonic'], 'DEADLINE_TIME')
    elapsed = finite(case['elapsed_seconds'], 'DEADLINE_TIME')
    need(staged <= start < deadline <= cleanup <= now
         and abs(deadline - start - 0.35) < 0.000001
         and 0.35 - 0.000001 <= elapsed < 1.35
         and start + elapsed - 0.000001 <= cleanup < start + elapsed + 3.0,
         'DEADLINE_TIME')
    need(case['group_empty'] is True and case['escaped_setsid_stopped'] is True,
         'DEADLINE_CLEANUP')
    exact(case['remaining_processes'], {'parent': None, 'descendant': None}, 'DEADLINE_LIVE_PID')
    active = case['active_process_evidence']
    shape(active, {'identities', 'observed', 'acks', 'heartbeats', 'first_heartbeats',
                   'confirmed_before_deadline'}, 'ACTIVE_SHAPE')
    confirmation = finite(active['confirmed_before_deadline'], 'ACTIVE_CONFIRMATION')
    need(start <= confirmation < deadline, 'ACTIVE_CONFIRMATION')
    for key in ('identities', 'observed', 'acks', 'heartbeats', 'first_heartbeats'):
        shape(active[key], {'parent', 'descendant'}, 'ACTIVE_ROLE_SET')
    shape(case['heartbeat_bytes'], {'parent', 'descendant'}, 'FINAL_HEARTBEATS')
    for role in ('parent', 'descendant'):
        proc = active['observed'][role]
        shape(proc, {'pid', 'ppid', 'pgid', 'sid', 'starttime', 'cgroup', 'state'}, 'PROCESS_SHAPE')
        integer(proc['pid'], 2, 'PROCESS_PID')
        integer(proc['ppid'], 1, 'PROCESS_PPID')
        integer(proc['sid'], 0, 'PROCESS_SID')
        integer(proc['pgid'], 0, 'PROCESS_PGID')
        integer(proc['starttime'], 1, 'PROCESS_STARTTIME')
        need(type(proc['state']) is str and len(proc['state']) == 1
             and proc['state'] in 'RSDTtKWIP', 'PROCESS_NOT_LIVE')
        need(type(proc['cgroup']) is str
             and re.fullmatch('/w4-synthetic-[a-f0-9]{32}', proc['cgroup']), 'PROCESS_CGROUP')
        expected_ack = {'role': role, **{key: proc[key] for key in ('pid', 'ppid', 'sid', 'pgid')}}
        exact(active['acks'][role], expected_ack, 'PROCESS_ACK')
        expected_identity = [proc[key] for key in ('pid', 'ppid', 'sid', 'pgid', 'starttime', 'cgroup')]
        actual_identity = active['identities'][role]
        need(type(actual_identity) is list and len(actual_identity) == 6
             and all(type(value) is type(expected) and value == expected
                     for value, expected in zip(actual_identity, expected_identity)), 'PROCESS_IDENTITY')
        first = integer(active['first_heartbeats'][role], 1, 'FIRST_HEARTBEAT')
        live = integer(active['heartbeats'][role], 1, 'LIVE_HEARTBEAT')
        final = integer(case['heartbeat_bytes'][role], 1, 'FINAL_HEARTBEAT')
        need(first < live <= final, 'HEARTBEAT_NOT_GROWING')
    parent, child = active['observed']['parent'], active['observed']['descendant']
    need(parent['ppid'] == 1 and child['ppid'] == parent['pid']
         and child['pid'] != parent['pid'] and child['sid'] == child['pgid'] == child['pid']
         and child['sid'] != parent['sid'] and child['pgid'] != parent['pgid']
         and parent['cgroup'] == child['cgroup'], 'PROCESS_SETSID_RELATION')
    return parent['cgroup']


def validate_details(rows, contract):
    groups = {row['name']: row['details'] for row in rows}
    exact(groups['source-pins'], {'pinned': 7, 'route_sha256': ROUTE_SHA,
         'route_executed': False}, 'SOURCE_DETAILS')
    network = groups['isolated-network']
    shape(network, {'interfaces', 'ipv4_routes', 'outgoing_calls', 'network_namespace'}, 'NETWORK_DETAILS')
    need(network['interfaces'] == ['lo'] and type(network['interfaces']) is list
         and type(network['ipv4_routes']) is int and network['ipv4_routes'] == 0
         and type(network['outgoing_calls']) is int and network['outgoing_calls'] == 0,
         'NETWORK_EGRESS')
    need(type(network['network_namespace']) is str
         and re.fullmatch(r'net:\[[1-9][0-9]*\]', network['network_namespace'])
         and network['network_namespace'] != contract['runtime']['network_namespace'],
         'NETWORK_NAMESPACE')
    ledger = groups['owner-ledger']
    shape(ledger, {'sequential', 'race', 'external_runner_issuer_qualified'}, 'CLAIM_DETAILS')
    need(ledger['external_runner_issuer_qualified'] is False, 'CLAIM_EXTERNAL_ISSUER')
    exact(ledger['race'], {'winners': 1, 'refused': 7}, 'CLAIM_RACE')
    need(type(ledger['sequential']) is list and len(ledger['sequential']) == 2, 'CLAIM_SEQUENTIAL')
    for item, first in zip(ledger['sequential'], ('ok', 'lost')):
        exact(item, {'first': first, 'retry_refused': True, 'new_cwd_refused': True,
             'changed_head_run_refused': True, 'worker_cannot_delete': True}, 'CLAIM_SEQUENTIAL')
    exact(groups['immutable-snapshot'], {'kernel_seal_refusals': 3,
          'source_mutation_refused': True, 'same_bytes_path_replacement_refused': True,
          'hardlink_symlink_refused': True, 'closed_descriptor': True}, 'SNAPSHOT_DETAILS')
    deadlines = groups['blocking-deadline-and-cleanup']
    shape(deadlines, {'cases', 'latency_limit_seconds', 'hard_realtime_guarantee',
          'requires_independent_owner_watchdog_for_real_host'}, 'DEADLINE_DETAILS')
    need(type(deadlines['latency_limit_seconds']) is float and deadlines['latency_limit_seconds'] == 1.0
         and deadlines['hard_realtime_guarantee'] is False
         and deadlines['requires_independent_owner_watchdog_for_real_host'] is True, 'DEADLINE_BOUNDARY')
    cases = deadlines['cases']
    need(type(cases) is list and len(cases) == 3 and [case.get('name') for case in cases] ==
         ['options-minimum', 'lease-minimum', 'owner-minimum'], 'DEADLINE_CASES')
    now = clock_now()
    cgroups, previous_cleanup = [], contract['staged_monotonic']
    for case in cases:
        cgroups.append(validate_process_case(case, contract['staged_monotonic'], now))
        need(case['started_monotonic'] >= previous_cleanup, 'DEADLINE_CASE_ORDER')
        previous_cleanup = case['cleanup_verified_monotonic']
    need(len(set(cgroups)) == 3, 'DEADLINE_CGROUP_REUSE')


def decide(evidence):
    evidence = evidence_dir(evidence)
    decision = {'status': 'HOLD', 'scope': 'HOST_PRIMITIVES_ONLY',
                'issuer_qualified': False, 'full_route_qualified': False,
                'production_allowed': False, 'w4_admission': 'HOLD'}
    try:
        contract, contract_pin = validate_contract(evidence)
        decision['context'] = contract['context']
        decision['contract_sha256'] = contract_pin
        diagnostic_pin=os.environ.get('HOST_EXPECTED_DIAGNOSTIC_SHA','')
        need(re.fullmatch('[a-f0-9]{64}',diagnostic_pin), 'CURRENT_DIAGNOSTIC_PIN_REQUIRED')
        raw_diagnostic=read_small(evidence/'diagnostic-contract.json',32768)
        need(sha(raw_diagnostic)==diagnostic_pin, 'CURRENT_DIAGNOSTIC_CONTRACT_PIN')
        diagnostic=read_json(raw_diagnostic)
        need(diagnostic['schema']==1 and diagnostic['diagnostic_only'] is True
             and diagnostic['host_contract_sha256']==contract_pin
             and diagnostic['context']==contract['context']
             and diagnostic['parent_netns']==contract['runtime']['network_namespace'], 'DIAGNOSTIC_CONTRACT_BINDING')
        decision['diagnostic_contract_sha256']=diagnostic_pin
        # Inspect the synthetic proof but never issue admission.
        report=read_json(read_small(evidence/'linux-result.json',128*1024))
        need(report['status']=='HOLD' and report['contract_sha256']==diagnostic_pin and
             report['reason']=='R11_SYNTHETIC_OBSERVATIONS_ONLY' and
             report['cleanup']['owned_namespace_empty'] is True and
             report['cleanup']['tracked_originals_absent'] is True and
             report['watchdog_exit']==2 and len(report['removed'])==4 and
             report['runtime_qualified'] is False and report['production_execution'] is False
             and report['protected_authorization'] is False, 'R11_OBSERVATIONS_INCOMPLETE')
        reader=report['reader_result']
        need(reader['pin']==diagnostic_pin and reader['finished'] is True
             and reader['reader']['namespace']==report['ownership']['net_namespace']
             and reader['host']['owner_fd_count_unchanged'] is True
             and reader['host']['namespace_children_remaining']==0
             and reader['host']['protected_authorization'] is False
             and reader['host']['production_execution'] is False
             and read_small(evidence/'run-exit.txt',32).strip()==b'2','R11_OBSERVATION_BINDING')
        rows=reader['host']['tests']
        need(len(rows)==5 and {t['name'] for t in rows}==TEST_NAMES and all(
             t['pass'] is True for t in rows),'R11_PHASES')
        groups={row['name']:row['details'] for row in rows}
        need(groups['isolated-network']['network_namespace']==reader['reader']['namespace']
             and reader['host']['platform']==contract['runtime']['platform']
             and reader['host']['r2_integrated_host_qualified'] is False
             and read_small(evidence/'host.stderr.log',65536)==b''
             and read_small(evidence/'reader.stderr.log',65536)==b'','R11_ENVIRONMENT')
        validate_details(rows,contract)
        for i,row in enumerate(groups['blocking-deadline-and-cleanup']['cases']):
            need(row['active_process_evidence']['observed']['parent']['cgroup']=='/'+Path(report['plan']['paths'][i+1]).name
                 and report['plan']['start']<=row['started_monotonic']<row['cleanup_verified_monotonic']<report['plan']['end'],'R11_RESOURCE_BINDING')
        need(False, 'R11_SYNTHETIC_ONLY_REVIEW_REQUIRED')
    except BaseException as exc:
        decision['reason'] = str(exc)[:160]
        rc = 2
    (evidence / 'decision.json').write_text(json.dumps(decision, indent=2) + '\n')
    print(decision['status'] + '; production W4 remains HOLD')
    return rc


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=('stage', 'decide'))
    parser.add_argument('--package')
    parser.add_argument('--root')
    parser.add_argument('--evidence', required=True)
    args = parser.parse_args()
    if args.mode == 'stage':
        need(args.package and args.root, 'STAGE_PATHS_REQUIRED')
        stage(args.package, args.root, args.evidence)
        print('STAGED exact artificial package; no host result yet')
        return 0
    return decide(args.evidence)


if __name__ == '__main__':
    sys.exit(main())
