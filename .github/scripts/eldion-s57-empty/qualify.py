#!/usr/bin/python3
"""Empty synthetic transport qualification, no database or live data."""
import os,sys,re,stat,signal,uuid,json,hashlib,subprocess as sp,time,shutil,fcntl,base64
from pathlib import Path
from contextlib import contextmanager,ExitStack
import errno,select
from types import SimpleNamespace
E=os.environ
T=Path(E['RUNNER_TEMP'])
D=Path(__file__).resolve().parent
R=T/'s57-owned'
WORK=R/'work'
HOME=R/'home'
P=T/'s57-private'
RUN=E['GITHUB_RUN_ID']
MOD=T.parent/('s57-modules-'+RUN)
PATH='/usr/bin:/bin'
ENV={'PATH':PATH,'HOME':str(HOME),'LANG':'C.UTF-8'}
DOCKER=['/usr/bin/docker','--host','unix:///var/run/docker.sock']
H=lambda b:hashlib.sha256(b).hexdigest()
HEX=lambda s:type(s) is str and re.fullmatch('[0-9a-f]{64}',s)
frame=lambda o:json.dumps(o,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')

CLIENT_DIGEST='b86568d3e0fe1dfaeff52714f9da36f206a30e4c49131b82bf96982d78627409'
CLIENT_ID='50903ccdcab597707a1f61c7ae016a06b0b548da53a6f7ad716d56b072bedba0'
KINDS=('export','access','parity','dump','intersection')
SOURCE=SimpleNamespace(PINS={'capture.sh':'a9003ad22b25feb923aee6985b5b5b43fead443eab643a3e7f927239ce2ae941'})

def need(x):
    if not x:raise RuntimeError('S57_ENTRY_REFUSED')
def read(p,limit=2**26):
    need(p.resolve(strict=True)==p)
    with os.fdopen(os.open(p,os.O_NOFOLLOW|os.O_RDONLY|os.O_NONBLOCK|os.O_CLOEXEC),'rb') as f:
        st=os.fstat(f.fileno())
        need(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_size<=limit)
        raw=f.read(limit+1)
        need(len(raw)==st.st_size)
        return raw
def checked(p,h):
    need(HEX(h))
    raw=read(p);need(H(raw)==h)
    return raw
def ident(p):
    need(p.is_absolute() and p.resolve(strict=True)==p)
    st=p.stat()
    need(stat.S_ISDIR(st.st_mode) and st.st_uid==os.geteuid() and not st.st_mode&0o022)
    return [st.st_dev,st.st_ino,st.st_uid,stat.S_IMODE(st.st_mode)]
def put(p,data):
    parent=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        with os.fdopen(os.open(p.name,os.O_WRONLY|os.O_EXCL|os.O_CREAT|os.O_NOFOLLOW,0o600,dir_fd=parent),'wb') as f:
            need(f.write(data)==len(data));f.flush();os.fsync(f.fileno())
        os.fsync(parent)
    finally:os.close(parent)
def guard_private():
    need(ident(P)[-1]==0o700)
    marker=P/'source-owner'
    if os.path.lexists(marker):
        need(stat.S_IMODE(marker.lstat().st_mode)==0o600 and marker.lstat().st_uid==os.geteuid())
def left(deadline,cap):
    rem=min(cap,deadline-time.monotonic());need(rem>0);return rem
def run(argv,end,cap=12,data=b'',env=ENV,cwd=T,quiet=False):
    p=sp.run(argv,input=data,stdout=sp.PIPE,stderr=sp.DEVNULL if quiet else sp.PIPE,
             timeout=left(end,cap),env=env,cwd=cwd,close_fds=True)
    need(p.returncode==0 and not p.stderr)
    return p.stdout
def docker(end,*args,**kw):
    return run(DOCKER+list(args),end,**kw)
def inspect(end,kind,target):
    obj=json.loads(docker(end,kind,'inspect',target))
    need(type(obj) is list and len(obj)==1)
    return obj[0]
def ids(end,*filters):
    args=[i for s in filters for i in ['--filter',s]]
    out=docker(end,'ps','-aq','--no-trunc',*args).decode('ascii').splitlines()
    need(len(set(out))==len(out) and all(HEX(i) for i in out))
    return sorted(out)
def volumes(end):
    out=docker(end,'volume','ls','--format','{{.Name}}').decode('ascii').splitlines()
    need(len(out)==len(set(out)) and all(re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]*',v) for v in out))
    return sorted(out)
def local_engine(end):
    need(stat.S_ISSOCK(os.stat('/var/run/docker.sock').st_mode))
    need(docker(end,'info','--format','{{.OSType}}').strip()==b'linux')
def mount_row():
    # No spaces/escapes, aliases or subordinate mounts under the only permitted target.
    here=str(MOD)
    need(re.fullmatch('/[A-Za-z0-9._/-]+/s57-modules-[1-9][0-9]*',here))
    rows=[]
    for s in Path('/proc/self/mountinfo').read_text().splitlines():
        fields=s.split()
        need(not fields[4].startswith(here+'/'))
        if fields[4]==here:rows.append(fields)
    need(len(rows)<=1)
    if not rows:return None
    row=rows[0];k=row.index('-')
    need(row[3]=='/' and row[k+1:k+3]==['tmpfs','s57-'+RUN])
    need({'nodev','nosuid','noexec'}<=set(row[5].split(',')))
    need(os.path.ismount(MOD))
    return [row[0],row[2],*ident(MOD)]
def prepare_modules(owner,end):
    # Only the public seven pinned files ever enter this small read-only mount.
    need(ident(T.parent)[2]==os.geteuid() and not os.path.lexists(MOD) and T.parent!=Path("/"))
    MOD.mkdir(mode=0o700)
    underlying=ident(MOD)
    need(mount_row() is None)
    put(R/'mount-base',frame(underlying))
    need(ident(MOD)==underlying and mount_row() is None)
    opts='rw,nosuid,nodev,noexec,size=8m,mode=0700,uid=%d,gid=%d'%(os.geteuid(),os.getegid())
    sudo=['/usr/bin/sudo','-n','/usr/bin/mount']
    need(not run(sudo+['-t','tmpfs','-o',opts,'s57-'+RUN,str(MOD)],end))
    mounted=mount_row()
    need(mounted is not None and mounted[2]!=underlying[0])
    put(R/'mount-owned',frame(mounted))
    for name,h in owner.PINS.items():put(MOD/name,checked(D/'inputs'/name,h))
    need(mount_row()==mounted)
    need(not run(sudo+['-o','remount,ro,nosuid,nodev,noexec',str(MOD)],end))
    verify_modules(owner)
def verify_modules(owner):
    need(frame(mount_row())==read(R/'mount-owned') and os.statvfs(MOD).f_flag&os.ST_RDONLY)
    fields=next(s.split() for s in Path('/proc/self/mountinfo').read_text().splitlines() if s.split()[4]==str(MOD))
    need('ro' in fields[5].split(','))
    need(sorted(os.listdir(MOD))==sorted(owner.PINS))
    for name,h in owner.PINS.items():checked(MOD/name,h)
def release_modules(end):
    if not (R/'mount-base').exists():
        need(not os.path.lexists(MOD));return
    row=mount_row()
    if row is not None:
        need(frame(row)==read(R/'mount-owned') and row==mount_row())
        need(not run(['/usr/bin/sudo','-n','/usr/bin/umount',str(MOD)],end))
    need(mount_row() is None and frame(ident(MOD))==read(R/'mount-base'))
    MOD.rmdir()
    need(not os.path.lexists(MOD))
def group_alive(pid):
    try:os.killpg(pid,0);return True
    except ProcessLookupError:return False
def reap(proc):
    # Independent of output and restricted to this exact session leader.
    if proc.poll() is None:
        need(proc.pid==os.getpgid(proc.pid)==os.getsid(proc.pid))
        fd=os.pidfd_open(proc.pid)
        try:
            try:signal.pidfd_send_signal(fd,signal.SIGTERM)
            except ProcessLookupError:pass
            proc.wait(timeout=4)
        finally:os.close(fd)
        # Any survivors are the outer observer's responsibility. No kill by numeric group.
    need(not group_alive(proc.pid))
def cleanup_source(end):
    if os.path.lexists(P):guard_private()
    live=set(ids(end))
    marker=P/'source-owner'
    if not os.path.lexists(marker):
        need(not any(os.path.lexists(P/('cid-'+k)) for k in KINDS))
        return
    m=re.fullmatch(rb'([0-9a-f]{32}):([0-9a-f]{64})\n',read(marker,98))
    need(m and m[2].decode()==CLIENT_ID)
    ref=m[1].decode()
    claimed=set()
    for k in KINDS:
        p=P/('cid-'+k)
        if not os.path.lexists(p):continue
        record=read(p,65)
        need(re.fullmatch(rb'[a-f0-9]{64}\n?',record))
        cid=record[:64].decode()
        need(cid not in claimed)
        claimed.add(cid)
        if cid not in live:continue
        item=inspect(end,'container',cid)
        hc=item['HostConfig'];labels=item['Config']['Labels']
        need(item['Id']==cid and item['Image']=='sha256:'+CLIENT_ID)
        need(labels['eldion.s57']==ref and labels['eldion.s57.phase']==k and hc['AutoRemove'])
        need(not hc['Privileged'] and hc['ReadonlyRootfs'] and hc['LogConfig']['Type']=='none')
        need(not (hc.get('Binds') or hc.get('PortBindings') or hc.get('Devices')))
        # --rm owns volume disposal. No volume deletion by inference.
        need(docker(end,'stop','--time','3',cid).strip()==cid.encode())
        need(cid not in ids(end))
    need(not ids(end,'label=eldion.s57='+ref))
def remove_owned(p,identity):
    # Never follow symlinks, nested filesystems or computed paths outside T.
    need(p in (R,P,T/'sealed',T/'eldion-test-copy-input') and p.parent==T and ident(p)==identity)
    need(shutil.rmtree.avoids_symlink_attacks and p.resolve(strict=True)==p and p.is_relative_to(T))
    for row in Path('/proc/self/mountinfo').read_text().splitlines():
        target=row.split()[4]
        need(target!=str(p) and not target.startswith(str(p)+'/'))
    need(ident(p)==identity)
    shutil.rmtree(p)
    need(not os.path.lexists(p))

ARCHIVE=r'''seal(){ gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 --output "$1" 3< <(printf '%s\n' "$pass"); }
open_archive(){ gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 --decrypt "$1" 3< <(printf '%s\n' "$pass") 2>/dev/null; }'''
class Deadline:
    def __init__(self,absolute):
        self.absolute=absolute
        self.end=time.monotonic()+absolute-time.time()
    def left(self):
        s=min(self.absolute-time.time(),self.end-time.monotonic())
        need(s>0)
        return s
def write(fd,data,limit):
    need(type(data) is bytes and len(data)<65536 and data.endswith(b'\n') and data.count(b'\n')==1)
    # GO gates the child, FINISH_END releases the exporter, ONCE releases the query.
    # After each wait, preserve the unspent capture time and all 235 seconds
    # outside the 165-second observer cap (14 + 60 + 60 + 60 + 41).
    gated=data==b'GO\n' or data.startswith((b'FINISH_END:',b'ONCE:'))
    while data:
        need(select.select([],[fd],[],limit.left())[1])
        if gated:
            remaining=limit.left()
            need(int(os.environ['S57_READ_UNTIL'])-240-time.time()>=remaining+235)
        n=os.write(fd,data[:4096]);need(n>0);data=data[n:]
def read_reply(fd,limit):
    b=b''
    while b'\n' not in b:
        need(select.select([fd],[],[],limit.left())[0])
        x=os.read(fd,1024);need(x)
        b+=x;need(len(b)<1024)
    need(b.endswith(b'\n') and b.count(b'\n')==1)
    return b
def high(fd,stack):
    import fcntl
    k=fcntl.fcntl(fd,fcntl.F_DUPFD_CLOEXEC,16)
    stack.callback(os.close,k)
    return k
def channel(header,stack,child_fds):
    import fcntl
    def pair(s1,s2):
        a,b=os.pipe()
        try:return high(a,s1),high(b,s2)
        finally:os.close(a);os.close(b)
    inbound,send=pair(child_fds,stack)
    recv,outbound=pair(stack,child_fds)
    raw=os.memfd_create('s57',os.MFD_ALLOW_SEALING|os.MFD_CLOEXEC)
    try:identity=high(raw,child_fds)
    finally:os.close(raw)
    tag=('%d:%d:'%(os.fstat(inbound).st_ino,os.fstat(outbound).st_ino)).encode()+header
    need(os.write(identity,tag)==len(tag))
    flags=fcntl.F_SEAL_SEAL|fcntl.F_SEAL_WRITE|fcntl.F_SEAL_SHRINK|fcntl.F_SEAL_GROW
    fcntl.fcntl(identity,fcntl.F_ADD_SEALS,flags)
    need(fcntl.fcntl(identity,fcntl.F_GET_SEALS)&flags==flags)
    os.set_blocking(send,False);os.set_blocking(recv,False)
    return (identity,inbound,outbound),send,recv
def child(fds):
    need(len(set(fds))==3 and all(type(n) is int and n>=16 for n in fds))
    # These redirects execute in the Bash instance which sources capture.sh.
    a,b,c=fds
    return '''set +x
set -euo pipefail
umask 077
IFS= read -r -d '' pass
exec 0</dev/null
''' + ARCHIVE + r'''
s57_open_once(){
  [[ ! -e /dev/fd/5 && ! -e /dev/fd/8 && ! -e /dev/fd/9 ]]
  unset -f s57_open_once
  exec @MOVE@
  printf 'READY\n' >&9
  IFS= read -r -t 5 -u 8 cmd
  [[ "$cmd" == GO ]]
}
s57_open_once
source "$S57_DIR/capture.sh"
[[ ! -e /dev/fd/5 && ! -e /dev/fd/8 && ! -e /dev/fd/9 ]]
unset pass
'''.replace('@MOVE@',f'5<&{a} 8<&{b} 9>&{c} {a}<&- {b}<&- {c}>&-')

def stage(name):
    global where
    where=name
    print("S57_EMPTY_STEP "+name,flush=True)

def common():
    os.umask(0o077)
    need(sys.platform=='linux' and os.geteuid()!=0 and os.uname().machine=='x86_64')
    need(re.fullmatch('[1-9][0-9]{0,19}',RUN) and re.fullmatch('[a-f0-9]{40}',E['GITHUB_SHA']))
    need(set(E)<=set('PATH HOME LANG GITHUB_SHA GITHUB_RUN_ID RUNNER_TEMP LC_CTYPE S57_READ_UNTIL'.split()))
    need(re.fullmatch('[1-9][0-9]{9}',E['S57_READ_UNTIL']))
    need(0<int(E['S57_READ_UNTIL'])-time.time()<=1200)
    need(E['PATH']==PATH and E['HOME']=='/nonexistent')
    need(T.name=='_temp' and ident(T) and ident(T.parent) and T.parent!=Path('/'))
    need(D.is_relative_to(T.parent) and not D.is_relative_to(T))
    checked(D/'inputs/capture.sh',SOURCE.PINS['capture.sh'])
    os.chdir(T)

def image(end):
    local_engine(end)
    need(not ids(end))
    client='postgres@sha256:'+CLIENT_DIGEST
    docker(end,'pull',client,cap=180)
    client_info=inspect(end,'image',client)
    need(client_info['Id']=='sha256:'+CLIENT_ID and
         any(x in (client,'docker.io/library/'+client) for x in client_info['RepoDigests']))
    need(client_info['Os']=='linux' and client_info['Architecture']=='amd64')
    metadata=client_info['Config']['Env']
    need(sorted(x for x in metadata if x.startswith(('PG_MAJOR=','PG_VERSION=')))==
        ['PG_MAJOR=17','PG_VERSION=17.6-2.pgdg13+1'])
    put(R/'client-image',(CLIENT_ID+'\n').encode())

def options(ref,mode):
    return dict(ENV,S57_DIR=str(MOD),S57_QUAL_REF=ref,S57_QUAL_IMAGE=CLIENT_ID,S57_MODE=mode)

def journal(p,kind):
    need(p.pid==os.getsid(p.pid)==os.getpgid(p.pid))
    put(R/('session-'+kind),frame(p.pid))

def channel_check(ref,end):
    limit=Deadline(time.time()+left(end,40))
    header=b'EMPTY_QUALIFICATION\n'
    secret=os.urandom(32).hex().encode()
    plain=frame({'padding':'x'*47733,'request_ref':ref})
    need(47796==len(plain)<49152-64)
    with ExitStack() as stack, ExitStack() as child_fds:
        fds,send,recv=channel(header,stack,child_fds)
        tag=('%d:%d:'%(os.fstat(fds[1]).st_ino,os.fstat(fds[2]).st_ino)).encode()+header
        need(os.pread(fds[0],4096,0)==tag)
        try:os.pwrite(fds[0],b'x',0)
        except OSError as e:need(e.errno==errno.EPERM)
        else:need(False)
        p=sp.Popen(['/bin/bash','--noprofile','--norc','-c',child(fds)],
             pass_fds=fds,env=options(ref,'frame'),stdin=sp.PIPE,
             close_fds=True,stdout=sp.DEVNULL,stderr=sp.DEVNULL,start_new_session=True)
        try:
            pidfd=os.pidfd_open(p.pid);stack.callback(os.close,pidfd)
            journal(p,'frame')
            p.stdin.write(secret+b'\0');p.stdin.close()
            need(read_reply(recv,limit)==b'READY\n')
            need(p.poll() is None and os.path.samefile('/proc/%d/exe'%p.pid,'/bin/bash'))
            for target,src in zip((5,8,9),fds):
                need(os.path.samestat(os.fstat(src),os.stat('/proc/%d/fd/%d'%(p.pid,target))))
            need(all(not os.path.lexists('/proc/%d/fd/%d'%(p.pid,k)) for k in fds))
            child_fds.close()
            poll=select.poll()
            poll.register(pidfd,select.POLLIN)
            need(not poll.poll(0))
            need(p.poll() is None)
            write(send,b'GO\n',limit)
            write(send,header,limit)
            write(send,b'FINISH:'+ref.encode()+b':'+plain+b'\n',limit)
            expected=('%s:%s\n'%(ref,H(plain))).encode()
            need(read_reply(recv,limit)==b'FINISH_SEALED:'+expected)
            write(send,b'FINISH_END:'+expected,limit)
            need(p.wait(timeout=limit.left())==0 and os.read(recv,1)==b'')
        finally:reap(p)
    guard_private()
    need(read(P/'source-owner')==(ref+':'+CLIENT_ID+'\n').encode())
    path=P/'finish.gpg'
    need(0<len(read(path,65535)) and path.stat().st_mode&0o077==0)
    need(ident(HOME/'.gnupg')[-1]==0o700)
    actual=run(['/usr/bin/gpg','--no-options','--batch','--no-symkey-cache','--pinentry-mode','loopback',
                '--passphrase-fd','0','--max-output','49152','--decrypt',str(path)],
                end,data=secret+b'\n',quiet=True)
    need(actual==plain)

def live(end,ref,kind):
    record=read(P/('cid-'+kind),65)
    need(re.fullmatch(rb'[a-f0-9]{64}\n?',record))
    cid=record[:64].decode()
    need(ids(end)==[cid])
    item=inspect(end,'container',cid)
    hc=item['HostConfig'];conf=item['Config'];labels=conf['Labels']
    need(item['Id']==cid and item['Image']=='sha256:'+CLIENT_ID and item['State']['Running'])
    need(labels['eldion.s57']==ref and labels['eldion.s57.phase']==kind and hc['AutoRemove'])
    need(not hc['Privileged'] and hc['ReadonlyRootfs'] and hc['LogConfig']['Type']=='none')
    need(not (hc.get('Binds') or hc.get('PortBindings') or hc.get('Devices')))
    need(hc['NetworkMode']=='none' and hc['Init'] is True and hc['CapDrop']==['ALL'])
    need(hc['SecurityOpt'] in (['no-new-privileges'],['no-new-privileges=true']))
    need(conf['Entrypoint']==['bash'] and conf['Image']=='sha256:'+CLIENT_ID)
    need(all(m['Type']=='volume' and m['Destination']=='/var/lib/postgresql/data'
             for m in item['Mounts']))
    return cid

def client_case(ref,kind,end):
    verify_modules(SOURCE)
    need(not ids(end))
    env=options(ref,'container');env['S57_KIND']=kind
    p=sp.Popen(['/bin/bash','--noprofile','--norc',str(MOD/'capture.sh')],
             env=env,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.DEVNULL,
             start_new_session=True,close_fds=True)
    try:
        journal(p,kind)
        need(read_reply(p.stdout.fileno(),Deadline(time.time()+left(end,10)))==b'READY\n')
        cid=live(end,ref,kind)
        if kind=='parity':
            # Disconnect only this exec'd local docker client. Leave the live ID for the next step.
            fd=os.pidfd_open(p.pid)
            try:
                need(p.poll() is None and p.pid==os.getpgid(p.pid)==os.getsid(p.pid))
                need(os.path.samefile('/proc/%d/exe'%p.pid,DOCKER[0]))
                signal.pidfd_send_signal(fd,signal.SIGKILL)
                need(p.wait(timeout=left(end,5))==-signal.SIGKILL)
            finally:os.close(fd)
            need(live(end,ref,kind)==cid)
        elif kind=='access':
            need(p.wait(timeout=left(end,21))==124)
        else:
            p.stdin.write(b'DONE\n');p.stdin.close()
            need(p.wait(timeout=left(end,15))==0)
        need(read(P/('cid-'+kind),65).strip()==cid.encode())
    finally:
        reap(p)
        p.stdin.close();p.stdout.close()
    if kind!='parity':
        cleanup_source(end)
        need(not ids(end))
    return cid

def writer_module():
    import types
    m=types.ModuleType('writers')
    f=D/'writers.py'
    exec(compile(checked(f,'cfcb61e484a7983500d2b43df660c29302cf17acbb26bd7fab37da57db6a9949'),str(f),'exec'),m.__dict__)
    return m

def agent_identity():
    import socket,struct
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
        s.settimeout(2)
        s.connect(str(HOME/'.gnupg'/'S.gpg-agent'))
        pid,uid,gid=struct.unpack('3i',s.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
        need(pid>1 and uid==os.geteuid() and Path('/proc/%d/comm'%pid).read_bytes()==b'gpg-agent\n')
        put(R/'agent-pid',frame(pid))

def orphan(m,mode):
    # A true detached writer holds a file lock and ignores TERM. No Docker or DB here.
    if mode=='capture':print('S57_EMPTY_DIAG ORPHAN_WORKER',flush=True)
    if mode=='restore':m.commit('restore-claim',b'EMPTY_TEST_ONLY')
    r,w=os.pipe2(os.O_CLOEXEC)
    script="""import os,fcntl,sys,signal,time,stat
signal.signal(signal.SIGTERM,signal.SIG_IGN)
with open('s57-owned/test-writer','xb') as f:
    fcntl.flock(f,fcntl.LOCK_EX)
    f.write(str(os.getpid()).encode());f.flush();os.fsync(f.fileno())
    os.write(int(sys.argv[1]),b'Y')
    time.sleep(45)
"""
    p=sp.Popen(['/usr/bin/python3','-I','-S','-B','-c',script,str(w)],
            start_new_session=True,pass_fds=(w,),close_fds=True,stdin=sp.DEVNULL,
            stdout=sp.DEVNULL,stderr=sp.DEVNULL,env={'PATH':PATH})
    os.close(w)
    need(select.select([r],[],[],2)[0] and os.read(r,1)==b'Y')
    os.close(r)
    need(os.getsid(p.pid)==p.pid)
    if mode=='capture':print('S57_EMPTY_DIAG ORPHAN_DETACHED',flush=True)
    if mode=='capture':os._exit(79)
    # No helper-group written. The real supervisor must time out this worker.
    time.sleep(40)
    os._exit(80)

def negative(m,mode):
    started=time.monotonic()
    try:m.observe(mode,lambda:orphan(m,mode),cap=4)
    except RuntimeError as err:need(str(err)=='SCOPE_REFUSED')
    else:need(False)
    need(m.finished(mode) is False)
    elapsed=time.monotonic()-started
    if mode=='capture':
        print('S57_EMPTY_DIAG ORPHAN_SHORT_DRAIN' if elapsed<3.9 else 'S57_EMPTY_DIAG ORPHAN_DRAINED',flush=True)
    need(elapsed>=(7 if mode=='restore' else 3.9))
    need(not os.path.lexists(m.R/'helper-group'))
    pid=json.loads(m.read(m.R/'test-writer'))
    need(type(pid) is int and pid>1 and not Path('/proc/%d'%pid).exists())
    with (m.R/'test-writer').open('rb') as f:
        fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
    need(m.empty())

def early():
    # A separate scratch identity keeps this intentionally failed capture disjoint.
    scratch=R/'early'
    scratch.mkdir(mode=0o700)
    try:
        os.chdir(scratch);E['RUNNER_TEMP']=str(scratch)
        m=writer_module()
        m.R.mkdir(mode=0o700);m.HOME.mkdir(mode=0o700)
        m.commit('armed',b'EMPTY_ONLY')
        # This instance belongs only to the negative scratch scope. Keep the real
        # preflight call, subprocess, result and all rejection conditions intact.
        def report_run(*args,**kwargs):
            try:result=sp.run(*args,**kwargs)
            except BaseException:
                print('S57_EMPTY_DIAG GPGCONF_RUN_ERROR',flush=True)
                raise
            if result.returncode!=0:print('S57_EMPTY_DIAG GPGCONF_RETURN_CODE',flush=True)
            elif result.stderr:print('S57_EMPTY_DIAG GPGCONF_STDERR',flush=True)
            elif result.stdout!=os.fsencode(m.HOME/'.gnupg'/'S.gpg-agent')+b'\n':
                print('S57_EMPTY_DIAG GPGCONF_SOCKET_MISMATCH',flush=True)
            else:print('S57_EMPTY_DIAG GPGCONF_EXACT',flush=True)
            return result
        m.sp=SimpleNamespace(run=report_run,DEVNULL=sp.DEVNULL,PIPE=sp.PIPE)
        print('S57_EMPTY_DIAG ORPHAN_ARMED',flush=True)
        negative(m,'capture')
        need(not os.path.lexists(m.T/'s57-private'))
        m.cleanup_gate()
    finally:os.chdir(T);E['RUNNER_TEMP']=str(T)

def writer_cases(ref,end):
    stage('ORPHAN_BEFORE_CID')
    early()
    m=writer_module()
    stage('SEALED_GPG')
    def exercise():
        P.mkdir(mode=0o700)
        put(R/'private-bound',frame(ident(P)))
        put(P/'intersection57x49.v1.claim',b'LOCAL_EMPTY_ONLY\n')
        channel_check(ref,end)
        agent_identity()
    m.observe('capture',exercise)
    need(m.finished('capture') and m.empty())
    pid=json.loads(read(R/'agent-pid',32))
    need(type(pid) is int and pid>1 and not Path('/proc/%d'%pid).exists())
    m.sockets_absent()
    stage('TIMEOUT_BEFORE_HELPER_ID')
    negative(m,'restore')

def arm():
    stage('FRESH')
    # Frozen before checkout. Keep the existing shorter operation cap inside W.
    remain=int(E['S57_READ_UNTIL'])-240-time.time()
    need(remain>=400)
    end=time.monotonic()+min(335,remain)
    need(not any(os.path.lexists(x) for x in (R,P,MOD)))
    local_engine(end);need(not ids(end))
    prior=volumes(end)
    R.mkdir(mode=0o700);HOME.mkdir(mode=0o700)
    ref=uuid.uuid4().hex
    record=[RUN,E['GITHUB_SHA'],ident(T),ident(R),None,ident(HOME),ref,prior]
    put(R/'empty-owner',frame(record))
    put(R/'until',E['S57_READ_UNTIL'].encode())
    put(R/'armed',b'EMPTY_ONLY')
    stage('CLIENT_PULL')
    image(end)
    stage('READONLY_TMPFS')
    prepare_modules(SOURCE,end)
    try:
        with (MOD/'must-refuse').open('xb'):pass
    except OSError as e:need(e.errno==errno.EROFS)
    else:need(False)
    verify_modules(SOURCE)
    writer_cases(ref,end)
    cids=[]
    for kind,label in [('export','NORMAL'),('access','TIMEOUT'),('parity','CLIENT_CANCEL')]:
        stage(label)
        cids.append(client_case(ref,kind,end))
        if kind!='parity':need(volumes(end)==prior)
    need(len(set(cids))==3 and ids(end)==[cids[-1]])
    put(R/'pending-cleanup',frame(cids))
    print('S57_EMPTY_PENDING_CLEANUP',flush=True)

def no_writers():
    for name in ('frame','export','access','parity'):
        f=R/('session-'+name)
        if not os.path.lexists(f):continue
        sid=json.loads(read(f,24))
        need(type(sid) is int and sid>1 and not group_alive(sid))
        for d in Path('/proc').iterdir():
            if d.name.isdecimal():
                try:other=os.getsid(int(d.name))
                except ProcessLookupError:continue
                need(other!=sid)

def cleanup():
    remaining=int(E['S57_READ_UNTIL'])-time.time()
    end=time.monotonic()+min(150,remaining)
    stage('OWNERSHIP')
    raw=read(R/'empty-owner',65536)
    rec=json.loads(raw)
    need(frame(rec)==raw and len(rec)==8 and rec[:6]==[RUN,E['GITHUB_SHA'],ident(T),ident(R),None,ident(HOME)])
    ref,prior=rec[-2:]
    need(re.fullmatch('[0-9a-f]{32}',ref) and type(prior) is list)
    if os.path.lexists(P):
        guard_private()
        need(read(R/'private-bound',160)==frame(ident(P)))
    if os.path.lexists(P/'source-owner'):
        need(read(P/'source-owner')==(ref+':'+CLIENT_ID+'\n').encode())
    need(read(R/'until',12)==E['S57_READ_UNTIL'].encode())
    m=writer_module()
    # Do not delete the outer tree if a nested observer lost its proof.
    if os.path.lexists(R/'early'):
        try:
            os.chdir(R/'early');E['RUNNER_TEMP']=str(R/'early')
            early_scope=writer_module()
            need(early_scope.finished('capture') is False)
            early_scope.sockets_absent()
        finally:os.chdir(T);E['RUNNER_TEMP']=str(T)
    m.cleanup_gate()
    no_writers()
    # Success requires a live orphan at handover, not an empty daemon.
    success=False
    def expected_live():
        if not os.path.lexists(R/'pending-cleanup'):return False
        recorded=json.loads(read(R/'pending-cleanup',256))
        need(recorded==[read(P/('cid-'+k),65).strip().decode() for k in KINDS[:3]])
        return len(set(recorded))==3 and live(end,ref,'parity')==recorded[-1]
    errors=[]
    def attempt(label,fn):
        stage(label)
        try:fn()
        except Exception:errors.append(label)
    def check_live():
        nonlocal success
        success=expected_live()
    def containers():
        local_engine(end)
        cleanup_source(end)
        need(not ids(end) and volumes(end)==prior)
    attempt('HANDOVER',check_live)
    attempt('OWNED_CLIENT_STOP',containers)
    attempt('GPG_GONE',m.sockets_absent)
    attempt('UNMOUNT',lambda:release_modules(end))
    # Keep evidence on an uncertain cleanup. A failed handover alone must not suppress cleanup.
    if any(x!='HANDOVER' for x in errors):
        stage(next(x for x in errors if x!='HANDOVER'));need(False)
    stage('FINAL_ABSENCE')
    no_writers()
    need(not ids(end) and volumes(end)==prior and mount_row() is None and not os.path.lexists(MOD))
    need(read(R/'empty-owner')==raw)
    if os.path.lexists(P):remove_owned(P,json.loads(read(R/'private-bound',160)))
    remove_owned(R,rec[3])
    need(not any(os.path.lexists(x) for x in (R,P,MOD)))
    need(remaining>=150 and time.monotonic()<end and time.time()<int(E['S57_READ_UNTIL']))
    if not success or errors:stage('NO_COMPLETE_HANDOVER');need(False)
    print('S57_EMPTY_VERIFIED mount=ro sealed=1 frame=1 subreaper=2 gpg_absent=1 client=17.6 normal=1 timeout=1 cancel=1 cleanup=absent',flush=True)

where='GUARD'
if __name__=='__main__':
    try:
        common()
        need(sys.argv[1:] in (['run'],['cleanup']))
        (arm if sys.argv[1]=='run' else cleanup)()
    except BaseException:
        print('S57_EMPTY_REFUSED stage='+where,flush=True)
        sys.exit(1)
