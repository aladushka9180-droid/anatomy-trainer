"""Empty Linux qualification. Only a fixed public line and an in-process fixture."""
import errno,fcntl,hashlib,os,resource,signal,stat,subprocess,sys,tempfile,time
from pathlib import Path
from types import SimpleNamespace

HERE=Path(__file__).resolve().parent
PARTS={'binding_parts.py':'48bce00b9c45477e66697aee8971d881c8b7ebec2439c63fae2be9b6865be2df',
       'capture_parts.py':'1f321e47717d6208d8f8cccc6d700d0c8f61d8a95d51e2344b8a2d1e6c07b82a',
       'runtime_parts.py':'0ba285d77d07e17154affb4a43959c662247ef11353629d02b67451e73caabf8'}
PUBLIC=b'People empty qualification, public sample v1\n'
LABEL='empty-public-fixture-v1'
DRIVER=r'''set +x
set -euo pipefail
umask 077
IFS= read -r password
decrypt(){ GNUPGHOME="$HOME/.gnupg" /usr/bin/gpg --no-options --no-autostart --homedir "$HOME/.gnupg" --quiet --no-tty --batch --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 --decrypt "$PEOPLE_SOURCE_TEMP/sealed/$1.gpg" 3< <(printf '%s\n' "$password"); }
decrypt sample
'''
ENV={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','HOME':'/nonexistent'}
stage='start'

def check(condition):
    if not condition:raise RuntimeError()

def load():
    global cap,rt,bind
    check(sys.platform=='linux' and os.geteuid()==os.getuid()>0 and sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode)
    check(Path(__file__).is_absolute() and Path(__file__).resolve(strict=True)==Path(__file__))
    check(dict(os.environ)==ENV and set(os.listdir(HERE))==set(PARTS)|{'qualify.py'})
    for name,pin in PARTS.items():
        p=HERE/name
        check(not p.is_symlink() and p.is_file() and hashlib.sha256(p.read_bytes()).hexdigest()==pin)
    sys.path.append(str(HERE))
    import capture_parts as cap, runtime_parts as rt, binding_parts as bind
    for m in (cap,rt,bind):check(Path(m.__file__)==HERE/(m.__name__+'.py'))
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))

def abort(*args):
    raise TimeoutError()

def fail_if_accepted(call,kind):
    try:call()
    except kind:return
    raise RuntimeError()

def closed(fd):
    try:os.fstat(fd)
    except OSError as e:check(e.errno==errno.EBADF);return
    raise RuntimeError()

def receiver(fd):
    parent=os.getppid()
    packet=bind.receive(fd)
    check(set(packet)=={'admission','cid','owner','session','end','expected','local_pin'})
    check(packet['admission']=={'issuer':parent,'generation':1} and packet['owner']==packet['cid']==LABEL)
    check(packet['session']==[] and packet['expected']=={} and packet['local_pin']==LABEL)
    check(os.lseek(fd,0,os.SEEK_CUR)==os.fstat(fd).st_size)
    os.close(fd)
    closed(fd)
    sentinel=SimpleNamespace(_ROOT=None)
    origin=bind.Origin(packet,{}, {},sentinel,None)
    sentinel._ROOT=origin
    key=origin.scope
    origin.active()
    check(origin.port is None and origin.release(key) is True)
    check(sentinel._ROOT is None and vars(origin)=={'dead':True})
    fail_if_accepted(origin.active,ValueError)
    check(origin.release(key) is False)

def transfer():
    packet=dict(admission=dict(issuer=os.getpid(),generation=1),cid=LABEL,owner=LABEL,
                end=int(time.time())+15,session=[],expected={},local_pin=LABEL)
    fd=bind.seal_packet(packet)
    try:
        seals=fcntl.F_SEAL_WRITE|fcntl.F_SEAL_SHRINK|fcntl.F_SEAL_GROW|fcntl.F_SEAL_SEAL
        check(not os.get_inheritable(fd) and fcntl.fcntl(fd,fcntl.F_GET_SEALS)&seals==seals)
        check(fcntl.fcntl(fd,fcntl.F_GETFL)&os.O_ACCMODE==os.O_RDONLY)
        try:os.write(fd,b'x')
        except OSError as e:check(e.errno==errno.EBADF)
        else:raise RuntimeError()
        result=subprocess.run(['/usr/bin/python3','-I','-S','-B',__file__,'--receiver',str(fd)],
            pass_fds=(fd,),stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
            env=ENV,close_fds=True,timeout=8)
        check(result.returncode==0 and not result.stdout and not result.stderr)
        check(os.lseek(fd,0,os.SEEK_CUR)==len(bind.enc(packet))+1)
    finally:os.close(fd)
    closed(fd)
    rt.no_descendants()

def pipes():
    for runtime in (False,True):
        rd,wr=os.pipe2(os.O_CLOEXEC)
        try:
            with os.fdopen(rd,'rb',buffering=0) as pipe, os.fdopen(wr,'wb',buffering=0,closefd=False) as out:
                def read(until):
                    if runtime:return rt.io(rd,until)
                    return cap.io_read(SimpleNamespace(stdout=pipe),len(PUBLIC),until,True)
                def write(b):
                    end=time.monotonic()+1
                    if runtime:rt.io(wr,end,b)
                    else:cap.write(SimpleNamespace(stdin=out),b,end)
                kind=RuntimeError if runtime else ValueError
                wait_until=time.monotonic()+0.20
                fail_if_accepted(lambda:read(wait_until),kind)
                check(wait_until<=time.monotonic()<wait_until+2)
                write(PUBLIC)
                check(read(time.monotonic()+1)==PUBLIC)
                write(b'A\nB\n')
                fail_if_accepted(lambda:read(time.monotonic()+1),kind)
                if not runtime:
                    write(b'x'*len(PUBLIC)+b'\n')
                    fail_if_accepted(lambda:read(time.monotonic()+1),kind)
        finally:os.close(wr)

def identity(p):
    t=p.lstat()
    check(p.resolve(strict=True)==p and stat.S_ISDIR(t.st_mode) and t.st_uid==os.geteuid() and stat.S_IMODE(t.st_mode)==0o700)
    return rt.ident(t)

def clean_shape(base,known):
    check(base.parent==Path('/tmp') and base.name.startswith('people-q-') and base in known)
    for path,id0 in known.items():
        check(identity(path)==id0 and id0[0]==known[base][0])
        check(path==base or path.parent in known)
    # Strictly bounded shallow tree. Never follow links or adopt runtime directories.
    files=[];extras=[]
    for parent in known:
        with os.scandir(parent) as entries:
            for i,entry in enumerate(entries):
                check(i<64 and not entry.name.startswith('S.'))
                p=Path(entry.path)
                if p in known:continue
                s=entry.stat(follow_symlinks=False)
                check(s.st_uid==os.geteuid() and s.st_dev==known[base][0])
                if stat.S_ISDIR(s.st_mode):
                    check(parent.name in ('gpg','.gnupg') and not os.path.ismount(p))
                    with os.scandir(p) as sub:check(next(sub,None) is None)
                    extras.append(p)
                else:
                    check(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_size<1024*1024)
                    files.append(p)
    return files,extras

def capture_layout(home):
    g=home/'gpg'
    env=dict(cap.ENV,HOME=str(home),GNUPGHOME=str(g))
    result=subprocess.run(['/usr/bin/gpgconf','--list-dirs','agent-socket'],env=env,stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=4)
    check(result.returncode==0 and not result.stderr and result.stdout==os.fsencode(g/'S.gpg-agent')+b'\n')
    rt.no_descendants()

def preconditions():
    global stage
    for p in ('/usr/bin','/usr/lib/gnupg','/usr/lib/gnupg2','/usr/libexec','/usr/share/gnupg','/etc/gnupg','/usr/local/etc/gnupg'):
        missing(Path(p)/'gpgconf.ctl')
    for exe in ('/usr/bin/gpg','/usr/bin/gpgconf','/bin/bash'):
        st=os.stat(exe)
        check(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022)
    # Nondefault GNUPGHOME could create a socket subdirectory outside the owned tree.
    stage='runtime_prefix'
    for prefix in ('/run/user','/var/run/user','/run/gnupg/user','/var/run/gnupg/user'):
        missing(Path(prefix)/str(os.geteuid()))

def missing(p):
    try:p.lstat()
    except FileNotFoundError:return
    raise RuntimeError()

def prove(base,known):
    global stage
    src=base/'people-private'
    home=base/'driver-home'
    for p in (src,src/'gpg',home,home/'.gnupg',base/'sealed'):
        p.mkdir(mode=0o700)
        known[p]=identity(p)
    env={'PATH':'/usr/bin:/bin','HOME':str(home)}
    expected=rt.agent_identity(home)
    def guard():
        rt.no_descendants()
        clean_shape(base,known)
        rt.absent_agent(home,expected,env)
        capture_layout(src)
        clean_shape(base,known)
    stage='ctl'
    preconditions()
    stage='layout'
    guard()
    stage='seal'
    ct=src/'people-source.gpg'
    with ct.open('xb',buffering=0) as out:
        cap.seal(LABEL.encode()+b'\n',out,PUBLIC,time.monotonic()+12)
    check(ct.stat().st_size>0)
    guard()
    stage='decrypt_driver'
    sealed=base/'sealed'/'sample.gpg'
    with sealed.open('xb') as f:check(f.write(ct.read_bytes())==ct.stat().st_size)
    result=subprocess.run(['/bin/bash','--noprofile','--norc','-c',DRIVER],
        input=LABEL.encode()+b'\n',stdout=subprocess.PIPE,stderr=subprocess.PIPE,
        env=dict(env,PEOPLE_SOURCE_TEMP=str(base)),timeout=12,close_fds=True)
    check(result.returncode==0 and result.stdout==PUBLIC and not result.stderr)
    guard()
    stage='decrypt_frame'
    check(rt.source_frame(base,env,LABEL)==PUBLIC)
    stage='agent_absence'
    guard()

def qualify():
    global stage
    rt.arm_reaper()
    os.chdir('/tmp')
    tmp=os.lstat('/tmp')
    check(Path.cwd()==Path('/tmp') and stat.S_ISDIR(tmp.st_mode) and tmp.st_uid==0 and tmp.st_mode&stat.S_ISVTX)
    base=Path(tempfile.mkdtemp(prefix='people-q-',dir='/tmp'))
    known={base:identity(base)}
    ok=False
    try:
        os.chdir(base)
        stage='memfd'
        transfer()
        print('PEOPLE_EMPTY MEMFD_RELEASE_OK',flush=True)
        stage='pipe'
        pipes()
        print('PEOPLE_EMPTY PIPE_TIMEOUT_OK',flush=True)
        stage='gpg'
        prove(base,known)
        ok=True
    finally:
        signal.alarm(12)
        # Reap only children of this private subreaper. Never promote a dirty run to success.
        prior=stage
        stage='cleanup'
        os.chdir('/tmp')
        cap.drain(time.monotonic()+5)
        rt.no_descendants()
        files,extras=clean_shape(base,known)
        for p in files:p.unlink()
        for p in extras:p.rmdir()
        for p in reversed(known):
            check(identity(p)==known[p])
            p.rmdir()
        missing(base)
        rt.no_descendants()
        print('PEOPLE_EMPTY TREE_ABSENT',flush=True)
        stage=prior
    check(ok)
    print('PEOPLE_EMPTY GPG_SEAL_DRIVER_FRAME_OK',flush=True)

if __name__=='__main__':
    child=len(sys.argv)==3 and sys.argv[1]=='--receiver'
    try:
        load()
        if child:
            check(sys.argv[2].isdecimal())
            receiver(int(sys.argv[2]))
        else:
            check(sys.argv[1:]==['--empty-only'])
            for sig in (signal.SIGALRM,signal.SIGTERM,signal.SIGINT,signal.SIGHUP):
                signal.signal(sig,abort)
            signal.alarm(80)
            qualify()
            signal.alarm(0)
            print('PEOPLE_EMPTY PASS',flush=True)
    except BaseException:
        if not child:print('PEOPLE_EMPTY REFUSED '+stage,flush=True)
        sys.exit(78)
