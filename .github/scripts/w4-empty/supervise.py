"""Hosted synthetic test only. No secret, dump, API or project connection."""
from pathlib import Path
import hashlib, json, os, re, secrets, signal, subprocess, sys, time
here=Path(__file__).resolve().parent
sys.path.append(str(here))
from transport import transport,LiveIOExpiry
DB='supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8'
GPG='python@sha256:b22e52bebdec5808415a214c52d9d46018095cdd48f998fb547ff481e5c8bbba'
tag='eldion.w4.empty='+secrets.token_hex(24)
owned={}
creating=False
stage='bootstrap'
def need(ok):
    if not ok:raise RuntimeError()
def fail(*args):raise TimeoutError()
def docker(*args,timeout=12,allowerr=False):
    p=subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock',*args],
        stdin=subprocess.DEVNULL,capture_output=True,timeout=timeout,env={'PATH':'/usr/bin:/bin'})
    need(p.returncode==0 and (allowerr or not p.stderr) and len(p.stdout)<1048576)
    return p.stdout.decode('utf8').strip()
def engine():
    value=docker('info','--format','{{.ID}}')
    need(re.fullmatch('[a-zA-Z0-9:-]{16,128}',value))
    return value
def inventory():
    return set(docker('ps','-aq','--no-trunc','--filter','label='+tag).splitlines())
def verify(cid):
    need(engine()==daemon and cid in owned)
    item,=json.loads(docker('inspect','--type','container',cid))
    name,image=owned[cid]
    cfg=item['Config'];host=item['HostConfig']
    need(item['Id']==cid and item['Name']=='/'+name and cfg['Labels'].get('eldion.w4.empty')==tag.split('=')[1])
    need(cfg['Image']==image and item['Image']==images[image])
    need(host['NetworkMode']=='none' and not host['PortBindings'] and not host['Privileged'])
    need(host['LogConfig']['Type']=='none' and not item['NetworkSettings']['Ports'])
    return item
def create(role,image,*args):
    global creating
    need(not creating)
    name='w4-empty-'+tag.split('=')[1]+'-'+role
    need(engine()==daemon and inventory()==set(owned))
    creating=True
    cid=docker('create','--pull=never','--label',tag,'--name',name,'--log-driver=none',
        '--network','none','--no-healthcheck','--pids-limit','128',*args)
    need(re.fullmatch('[a-f0-9]{64}',cid) and cid not in owned)
    owned[cid]=(name,image)
    creating=False
    verify(cid)
    return cid
def check_gpg():
    global stage
    stage='gpg_create'
    cid=create('gpg',GPG,'--init','--read-only','--cap-drop=ALL','--security-opt','no-new-privileges',
        '--user','65534:65534','--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=33554432,mode=1777',
        '--mount','type=bind,src='+str(here/'gpg')+',dst=/fixture,readonly',
        '--entrypoint','/usr/bin/env',GPG,'-i','PATH=/usr/bin:/bin','LANG=C.UTF-8','HOME=/nonexistent',
        '/usr/local/bin/python3','-I','-S','-B','/fixture/qualify.py','--empty-only')
    item=verify(cid)
    need(item['HostConfig']['ReadonlyRootfs'] and item['Config']['User']=='65534:65534')
    need(all(m['Type']=='tmpfs' or (m['Type']=='bind' and m['Source']==str(here/'gpg') and not m['RW']) for m in item['Mounts']))
    stage='gpg_start'
    process=subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock','start','-a',cid],
        env={'PATH':'/usr/bin:/bin'},stdin=subprocess.DEVNULL,capture_output=True,timeout=105)
    need(not process.stderr and len(process.stdout)<256)
    lines=process.stdout.decode('ascii').splitlines()
    state=verify(cid)['State']
    need(not state['Running'])
    allowed={'start','ctl','runtime_prefix','layout','seal','decrypt_driver','decrypt_frame','agent_absence','cleanup','gpg'}
    if lines and lines[-1].startswith('W4_EMPTY REFUSED ') and lines[-1].split()[-1] in allowed:
        stage='gpg_'+lines[-1].split()[-1]
    need(process.returncode==state['ExitCode']==0 and lines==['W4_EMPTY TREE_ABSENT','W4_EMPTY GPG_SEAL_DRIVER_FRAME_OK','W4_EMPTY PASS'])
    print('W4_EMPTY GPG_TREE_AND_BOTH_PATHS_OK',flush=True)
def check_db():
    global stage
    stage='db_create'
    cid=create('db',DB,'--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=1073741824',
        '-e','POSTGRES_PASSWORD=empty-synthetic-only',DB,'postgres',
        '-c','shared_preload_libraries=pg_cron,pg_net','-c','max_worker_processes=0',
        '-c','cron.database_name=eldion_rehearsal','-c','cron.launch_active_jobs=off',
        '-c','log_statement=none','-c','log_min_error_statement=panic')
    def identity():
        i=verify(cid)
        need(inventory()==set(owned) and i['State']['Running'] and not i['State']['Restarting'])
        need(set(i['HostConfig']['Tmpfs'])=={'/var/lib/postgresql/data'} and not i['HostConfig']['Binds'])
        return True
    stage='db_start'
    need(docker('start',cid)==cid)
    for _ in range(60):
        try:
            docker('exec',cid,'pg_isready','-h','127.0.0.1','-U','postgres')
            break
        except RuntimeError:time.sleep(1)
    else:raise RuntimeError()
    identity()
    stage='db_socket'
    docker('exec',cid,'createdb','-w','-h','/var/run/postgresql','-U','postgres','-T','template0','eldion_rehearsal')
    bound=time.monotonic()+80
    call=transport(cid,identity,bound)
    q=b"""SELECT current_database()='eldion_rehearsal' AND current_user='supabase_admin'
      AND inet_server_addr() IS NULL AND current_setting('max_worker_processes')='0'
      AND current_setting('cron.launch_active_jobs')='off'
      AND current_setting('transaction_read_only')='on'
      AND current_setting('data_directory')='/var/lib/postgresql/data';"""
    need(call(q,'observe')==b't\n')
    stage='data'
    witness=(here/'W4-data.sql').read_bytes()
    need(hashlib.sha256(witness).hexdigest()=='986c030d246dd1f4b36d51aef0cbad729dd3da8a7dbe866c45207bd0eb4f33f0')
    call(b"CREATE TABLE public.w4_empty(k int, doc jsonb); INSERT INTO public.w4_empty SELECT i,NULL FROM generate_series(1,5000) i;",'write')
    a=call(witness,'data')
    need(a[1]>65536)
    call(b"UPDATE public.w4_empty SET doc='null'::jsonb WHERE k=1;",'write')
    need(call(witness,'data')!=a)
    call(b'UPDATE public.w4_empty SET doc=NULL WHERE k=1;','write')
    need(call(witness,'data')==a)
    print('W4_EMPTY TRANSPORT_AND_RETURN_OK',flush=True)
    stage='expiry'
    # The CLI may end before the backend. Require an independent observation
    # of this exact synthetic session before timeout and of absence afterwards.
    start=time.monotonic()
    child=os.fork()
    if child==0:
        try:
            near=transport(cid,identity,start+6)
            near(b"SET application_name='w4_empty_timeout'; SELECT pg_sleep(16);",'observe')
        except LiveIOExpiry:os._exit(78)
        except BaseException:os._exit(79)
        os._exit(1)
    seen=False
    try:
        until=time.monotonic()+4
        while time.monotonic()<until:
            if call(b"SELECT count(*) FROM pg_stat_activity WHERE application_name='w4_empty_timeout' AND state='active';",'observe')==b'1\n':
                seen=True;break
            time.sleep(.2)
    finally:
        _,status=os.waitpid(child,0)
    need(seen and os.waitstatus_to_exitcode(status)==78 and 6<=time.monotonic()-start<10)
    until=time.monotonic()+24
    while time.monotonic()<until:
        if call(b"SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid();",'observe')==b'0\n':
            print('W4_EMPTY TIMEOUT_BACKEND_ABSENT',flush=True);return
        time.sleep(.4)
    raise RuntimeError()
def main():
    global daemon,images,stage
    need(sys.argv[1:]==['--empty-only'] and sys.flags.isolated and sys.flags.no_site and not sys.flags.optimize)
    need(dict(os.environ)=={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','HOME':'/nonexistent'})
    signal.signal(signal.SIGALRM,fail)
    for sig in (signal.SIGTERM,signal.SIGINT,signal.SIGHUP):signal.signal(sig,fail)
    signal.alarm(380)
    daemon=engine()
    need(not inventory())
    stage='pull'
    images={}
    for image in (DB,GPG):
        docker('pull','-q',image,timeout=110,allowerr=True)
        images[image]=docker('image','inspect','--format','{{.Id}}',image)
        need(re.fullmatch('sha256:[a-f0-9]{64}',images[image]))
    initial_volumes=set(docker('volume','ls','--format','{{.Name}}').splitlines())
    failed=[]
    try:
        for probe in (check_gpg,check_db):
            try:probe()
            except Exception as exc:
                if isinstance(exc,TimeoutError):raise
                if creating:raise
                failed.append(stage)
                print('W4_EMPTY REFUSED '+stage,flush=True)
    finally:
        stage='cleanup'
        signal.alarm(60)
        try:matched=inventory()==set(owned) and not creating
        except Exception:matched=False
        for cid in reversed(owned):
            try:
                verify(cid)
                need(docker('rm','-fv',cid)==cid)
            except Exception:
                matched=False
        all_ids=set(docker('ps','-aq','--no-trunc').splitlines())
        need(matched and not inventory() and engine()==daemon and not set(owned).intersection(all_ids))
        need(set(docker('volume','ls','--format','{{.Name}}').splitlines())==initial_volumes)
        print('W4_EMPTY CLEANUP_VERIFIED',flush=True)
    stage='result'
    need(not failed and len(owned)==2)
    signal.alarm(0)
    print('W4_EMPTY COMPLETE',flush=True)
if __name__=='__main__':
    try:main()
    except BaseException:
        print('W4_EMPTY STOP '+stage,flush=True)
        sys.exit(78)
