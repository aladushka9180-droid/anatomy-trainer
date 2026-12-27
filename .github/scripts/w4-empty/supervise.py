"""Hosted synthetic test only. No secret, dump, API or project connection."""
from pathlib import Path
import hashlib, json, os, re, secrets, signal, subprocess, sys, time
here=Path(__file__).resolve().parent
sys.path.append(str(here))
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
    allowed={'handover','stream','archive','start','ctl','runtime_prefix','layout','seal','decrypt_driver','driver_exit','driver_payload','driver_stderr','driver_reap','driver_guard','decrypt_frame','agent_absence','cleanup','gpg'}
    if lines and lines[-1].startswith('W4_EMPTY REFUSED ') and lines[-1].split()[-1] in allowed:
        stage='gpg_'+lines[-1].split()[-1]
    need(process.returncode==state['ExitCode']==0 and lines==['W4_EMPTY TREE_ABSENT','W4_EMPTY STREAM_DRIVER_PIPE_OK','W4_EMPTY PASS'])
    print('W4_EMPTY STREAM_ARCHIVE_AND_PIPE_OK',flush=True)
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
    for image in (GPG,):
        docker('pull','-q',image,timeout=110,allowerr=True)
        images[image]=docker('image','inspect','--format','{{.Id}}',image)
        need(re.fullmatch('sha256:[a-f0-9]{64}',images[image]))
    initial_volumes=set(docker('volume','ls','--format','{{.Name}}').splitlines())
    failed=[]
    try:
        for probe in (check_gpg,):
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
    need(not failed and len(owned)==1)
    signal.alarm(0)
    print('W4_EMPTY COMPLETE',flush=True)
if __name__=='__main__':
    try:main()
    except BaseException:
        print('W4_EMPTY STOP '+stage,flush=True)
        sys.exit(78)
