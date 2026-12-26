"""Public fixed Linux qualification only. No protected input, DB or credentials."""
import hashlib
import json
import os
import platform
import shutil
import ssl
import stat
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

WHEEL = 'pglast-7.25-cp312-cp312-manylinux2014_x86_64.manylinux_2_17_x86_64.manylinux_2_28_x86_64.whl'
URL = 'https://files.pythonhosted.org/packages/56/bc/4e8f29af1cfeb3d2eca10c5791714f5c1b3b6f8ba1127dc0f2581395066a/' + WHEEL
WHEEL_SHA = '5f238eb3e9808d1b919ad3673ad66ef25299a84f908e19a8b33d0d861163e83d'
WHEEL_SIZE = 6236955
PROBE_SHA = '8d5d3aa34750758b72d625ce3dde80fa20dc5b43a1093bdf8a0c60f88307787a'
PINS_SHA = '1fc0d7cccbbbc8dc3089e54a731bdf71e52dc895d3cd5dd6cddcddc86f5bd79f'
CHECKS = [
    'outer_function_sql', 'native_json_and_wrapper_agree',
    'conditional_two_insert_paths_and_return', 'all_four_embedded_sql_or_expression_fragments',
    'sequential_two_insert_effects', 'dynamic_sql_remains_distinguishable_not_approved',
    'malformed_embedded_sql_refused', 'malformed_plpgsql_refused',
    'unknown_fragment_mode_or_missing_query_refused',
]

def require(condition):
    if not condition:
        raise RuntimeError('public_runtime_refused')

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError('redirect_refused')

def verify_wheel(data):
    require(len(data) == WHEEL_SIZE and hashlib.sha256(data).hexdigest() == WHEEL_SHA)

def validate_receipt(value):
    expected = {
        'protocol': 'hnp-fixed-parser-qualification-v1',
        'status': 'SYNTHETIC_LINUX_RUNTIME_PASS_SEALED_STAGE_NOT_ADMITTED',
        'syntheticOnly': True, 'platform': 'linux', 'pythonVersion': '3.12.16',
        'parserVersion': 'v7.25', 'postgresGrammarVersion': [17, 7],
        'wheelSHA256': WHEEL_SHA, 'passedCount': 9, 'checks': CHECKS,
        'actualHandlerRead': False, 'actualGraphUnderstood': False,
        'captureAdmitted': False, 'authSyntheticMayBePrepared': False,
    }
    require(value == expected)
    require(json.dumps(value, sort_keys=True, separators=(',', ':')) == json.dumps(expected, sort_keys=True, separators=(',', ':')))

def main():
    require(len(sys.argv) == 1)
    require(sys.platform == 'linux' and sys.implementation.name == 'cpython')
    require(sys.version_info[:3] == (3, 12, 16) and platform.machine() == 'x86_64')
    distro = platform.freedesktop_os_release()
    require(distro.get('ID') == 'ubuntu' and distro.get('VERSION_ID') == '24.04')
    source = Path(__file__).resolve().parent
    probe = source / 'hnp-parser-qualification.py'
    pins = source / 'hnp-parser-runtime-pins.json'
    require(hashlib.sha256(probe.read_bytes()).hexdigest() == PROBE_SHA)
    require(hashlib.sha256(pins.read_bytes()).hexdigest() == PINS_SHA)
    # GITHUB_*, tokens, proxies and other ambient credentials are never inherited.
    require(set(os.environ) <= {'PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'LD_LIBRARY_PATH'})
    temp = Path(os.environ['TMPDIR']).resolve()
    require(temp.is_dir() and temp.stat().st_uid == os.getuid())
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix='hnp-public-runtime-', dir=temp) as name:
        work = Path(name)
        require(stat.S_IMODE(work.stat().st_mode) == 0o700)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))
        request = urllib.request.Request(URL, headers={'User-Agent': 'hnp-public-runtime-qualification-v1'})
        with opener.open(request, timeout=20) as response:
            require(response.status == 200 and response.geturl() == URL)
            data = response.read(WHEEL_SIZE + 1)
        verify_wheel(data)
        archive = work / WHEEL
        archive.write_bytes(data)
        destination = work / 'linux-7.25'
        destination.mkdir(mode=0o700)
        with zipfile.ZipFile(archive) as wheel:
            for entry in wheel.infolist():
                require((destination / entry.filename).resolve().is_relative_to(destination))
                require(not stat.S_ISLNK(entry.external_attr >> 16))
            wheel.extractall(destination)
        shutil.copyfile(probe, work / 'qualification.py')
        shutil.copyfile(pins, work / 'runtime-pins.json')
        child_env = {key: os.environ[key] for key in ('PATH', 'HOME', 'TMPDIR', 'LANG', 'LD_LIBRARY_PATH') if key in os.environ}
        outcome = subprocess.run([sys.executable, '-I', str(work / 'qualification.py')], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=child_env, timeout=20, check=False)
        require(outcome.returncode == 0 and outcome.stderr == b'' and len(outcome.stdout) <= 4096)
        value = json.loads(outcome.stdout)
        validate_receipt(value)
        receipt = {'protocol': 'hnp-public-linux-runtime-v1', 'result': value,
                   'interpreterSHA256': hashlib.sha256(Path(sys.executable).read_bytes()).hexdigest(),
                   'os': 'ubuntu-24.04', 'machine': 'x86_64',
                   'libc': list(platform.libc_ver()), 'redirectsAllowed': False,
                   'protectedInputRead': False, 'receiverQualified': False, 'bodyAdmission': False}
    print(json.dumps(receipt, sort_keys=True))

if __name__ == '__main__':
    try:
        main()
    except BaseException:
        print('HNP_PUBLIC_RUNTIME_REFUSED', file=sys.stderr)
        raise SystemExit(1) from None
