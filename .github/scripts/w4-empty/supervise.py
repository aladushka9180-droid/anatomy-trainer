"""Hosted empty qualification. Only a loopback fixture and two readers start."""
from pathlib import Path
import hashlib,json,os,re,secrets,stat,subprocess,sys,time,signal
here=Path(__file__).parent.resolve()
sys.path.insert(0,str(here))
from isolate import spec,SEQUENCE,LOCAL,MOUNTS,IMAGES,plans,need
PINS={'probe.py': 'c6c338f67bbf3b0ef22cdf346a51ac3f45f0b68d565023a23c416913bf2b7856', 'health.py': '754ef45637dd9511cecc31ea1b93ae3066d815e1ee3d4bc02b462945203244fc', 'loopback.py': '320a20f720ab544dc6cda33697412c3d1fb18dfaf1bf23d118548b9096046dc5', 'probes.json': '3e9a4031689d380c27aa643f1f08731ff7c5fc3ec41dac486c9630542786f3c8'}
H=lambda b:hashlib.sha256(b).hexdigest()
owner=secrets.token_hex(16)
tag='eldion.w4.owner='+owner
root=Path('/dev/shm/w4-'+owner)
owned={}
created={}
images={}
stage='bootstrap'
creating=False
user=str(os.geteuid())+':'+str(os.getegid())
limit=0
def guard(*a):raise TimeoutError()
def dock(*argv,local=None,timeout=12,pull=False):
    remaining=limit-time.monotonic()
    need(remaining>0)
    p=subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock',*argv],
        stdin=subprocess.DEVNULL,capture_output=True,env={'PATH':'/usr/bin:/bin',**(local or {})},
        timeout=min(remaining,timeout),close_fds=True)
    need(p.returncode==0 and (pull or not p.stderr) and len(p.stdout)<1048576)
    return p.stdout.decode().strip()
def engine():
    x=dock('info','--format','{{.ID}}')
    need(re.fullmatch('[a-zA-Z0-9:-]{16,128}',x))
    return x
def inventory():
    return set(dock('ps','-aq','--no-trunc','--filter','label='+tag).splitlines())
def volumes():
    return set(dock('volume','ls','--format','{{.Name}}').splitlines())
def identity(p):
    st=p.lstat()
    need(st.st_uid==os.geteuid() and stat.S_IMODE(st.st_mode)==(0o700 if stat.S_ISDIR(st.st_mode) else 0o600))
    need(stat.S_ISDIR(st.st_mode) or (stat.S_ISREG(st.st_mode) and st.st_nlink==1))
    return st.st_dev,st.st_ino,st.st_mode
def paths_ok():
    need(identity(root)==root_id and not list((root/'files').iterdir()))
    need(set(root.iterdir())==set(created))
    for p,(ident,pin) in created.items():
        need(identity(p)==ident)
        if pin:need(H(p.read_bytes())==pin)
    for line in Path('/proc/self/mountinfo').read_text().splitlines():
        p=line.split()[4]
        need(p!=str(root) and not p.startswith(str(root)+'/'))
def mounted(role):
    return (('loopback.py','/loopback.py'),) if role=='origin' else MOUNTS[role]
def verify(cid,full=True):
    need(engine()==daemon and cid in owned)
    role,image,env=owned[cid]
    info,=json.loads(dock('inspect','--type','container',cid))
    h=info['HostConfig'];c=info['Config']
    need(info['Id']==cid and info['Name']=='/w4-'+owner+'-'+role and c['Image']==image)
    need(info['Image']==images[image] and c['Labels']['eldion.w4.owner']==owner and c['Labels']['eldion.w4.role']==role)
    if not full:return
    need(h['NetworkMode']==('none' if role=='origin' else 'container:'+origin))
    need(not h['Privileged'] and not h['PortBindings'] and not h['PublishAllPorts'] and not h['CapAdd'])
    need(not h['Binds'] and not h.get('Devices') and not h.get('VolumesFrom') and not h.get('Tmpfs'))
    need(h['LogConfig']['Type']=='none' and not info['NetworkSettings']['Ports'])
    need(h['RestartPolicy']['Name']=='no' and not h['AutoRemove'])
    need('no-new-privileges' in h['SecurityOpt'])
    if role in ('probe','health','origin'):need(h['ReadonlyRootfs'] and h['CapDrop']==['ALL'] and c['User']==user)
    else:need(info['State']['Status']=='created')
    marks=info['Mounts']
    need(len(marks)==len(mounted(role)))
    need(all(x['Type']=='bind' and x['RW'] is False and x['Propagation']=='rprivate' for x in marks))
    need({(x['Source'],x['Destination']) for x in marks}=={(str(root/a),b) for a,b in mounted(role)})
    exported=c.get('Env') or []
    for k,v in env.items():need([x for x in exported if x.startswith(k+'=')]==[k+'='+v])
    state=info['State']
    need(not any(state[k] for k in ('Paused','Restarting','Dead','OOMKilled')) and not state['Error'])
    return state
def continuity():
    need(not creating and inventory()==set(owned) and volumes()==initial)
    paths_ok()
    if owned:
        need(verify(origin)['Running'] is True)
        for cid in owned:
            if cid!=origin:verify(cid)
def create(role):
    global creating,origin
    continuity()
    if role=='origin':
        image=IMAGES['python']
        args=('create','--pull=never','--network','none','--name','w4-'+owner+'-origin','--label',tag,
              '--label','eldion.w4.role=origin','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
              '--restart=no','--log-driver=none','--mount','type=bind,src='+str(root/'loopback.py')+',dst=/loopback.py,readonly',
              image,'python','-I','-S','-B','/loopback.py')
        env={}
    else:
        image=IMAGES.get(role,IMAGES['python'])
        args=spec(role,cid=origin,owner=owner,paths={a:str(root/a) for a,b in mounted(role)})
        # Public fixed placeholders. Never start storage, auth or rest.
        env={k:'synthetic-'+role for k in LOCAL[role]}
    if role in ('origin','probe','health'):
        args=(args[0],'--user',user,*args[1:])
    creating=True
    cid=dock(*args,local=env,timeout=18)
    need(re.fullmatch('[a-f0-9]{64}',cid) and cid not in owned)
    owned[cid]=(role,image,env)
    creating=False
    if role=='origin':origin=cid
    need(verify(cid)['Status']=='created')
    need(inventory()==set(owned))
    return cid
def exercise():
    global stage
    for role in ('origin',*SEQUENCE):
        stage='create_'+role
        cid=create(role)
        if role=='origin':
            stage='start_origin'
            need(dock('start',cid)==cid and verify(cid)['Running'] is True)
            need(dock('exec',cid,'python','-I','-S','-B','-c','import os;print(os.listdir("/sys/class/net"))')=="['lo']")
        elif role in ('probe','health'):
            stage='read_'+role
            continuity()
            need(dock('start','-a',cid,timeout=40)=='')
            state=verify(cid)
            need(state['Status']=='exited' and not state['Running'] and state['ExitCode']==0)
        continuity()
        print('W4_EMPTY OK '+role,flush=True)
def main():
    global stage,limit,daemon,initial,root_id
    need(sys.argv[1:]==['--empty-only'] and sys.platform=='linux' and not sys.flags.optimize)
    need(sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode and os.geteuid()!=0)
    signal.signal(signal.SIGALRM,guard)
    signal.alarm(450)
    limit=time.monotonic()+440
    daemon=engine()
    initial=volumes()
    need(not inventory())
    for key,image in IMAGES.items():
        stage='pull_'+key
        dock('pull','-q',image,timeout=95,pull=True)
        stage='image_'+key
        meta,=json.loads(dock('image','inspect',image))
        need(meta['Os']=='linux' and meta['Architecture']=='amd64' and not meta['Config'].get('Volumes'))
        need(any(x.endswith('@'+image.split('@')[1]) for x in meta['RepoDigests']))
        need(re.fullmatch('sha256:[a-f0-9]{64}',meta['Id']))
        images[image]=meta['Id']
    stage='stage'
    os.umask(0o077)
    root.mkdir(mode=0o700)
    root_id=identity(root)
    failure=None
    try:
        p=root/'files'
        p.mkdir(mode=0o700)
        created[p]=(identity(p),None)
        for name,pin in PINS.items():
            b=(here/name).read_bytes()
            need(H(b)==pin)
            p=root/name
            with p.open('xb') as f:f.write(b)
            created[p]=(identity(p),pin)
        exercise()
    except BaseException:failure=stage
    finally:
        stage='cleanup'
        limit=time.monotonic()+90
        signal.alarm(95)
        good=not creating
        try:need(engine()==daemon and inventory()==set(owned))
        except Exception:good=False
        for cid in reversed(owned):
            try:
                verify(cid,False)
                need(dock('rm','-fv',cid)==cid)
            except Exception:good=False
        try:
            need(engine()==daemon and not inventory() and volumes()==initial)
            need(not set(owned).intersection(dock('ps','-aq','--no-trunc').splitlines()))
            need(good)
            paths_ok()
            for p,(ident,pin) in reversed(created.items()):
                need(identity(p)==ident)
                if pin:p.unlink()
                else:p.rmdir()
            need(identity(root)==root_id and not list(root.iterdir()))
            root.rmdir()
            need(not os.path.lexists(root))
        finally:
            if failure:print('W4_EMPTY REFUSED '+failure,flush=True)
        print('W4_EMPTY CLEANUP_VERIFIED',flush=True)
    stage='result'
    need(failure is None and len(owned)==6)
    signal.alarm(0)
    print('W4_EMPTY COMPLETE',flush=True)
if __name__=='__main__':
    try:main()
    except BaseException:
        print('W4_EMPTY STOP '+stage,flush=True)
        sys.exit(78)
