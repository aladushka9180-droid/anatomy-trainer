"""Two local writer scopes only. Linux, no elevation, one observer per phase."""
import ctypes,fcntl,hashlib,json,os,re,signal,stat,subprocess as sp,sys,time
from pathlib import Path
from contextlib import contextmanager

T=Path(os.environ['RUNNER_TEMP'])
R=T/'s57-owned'
HOME=R/'home'
PHASES=('capture','restore')
RESERVE=240
MONO=time.monotonic
def need(test):
    if not test:raise RuntimeError('SCOPE_REFUSED')
def frame(value):
    return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')
def stamp(p):
    need(p.is_absolute() and p.resolve(strict=True)==p)
    st=p.stat()
    need(stat.S_ISDIR(st.st_mode) and st.st_uid==os.geteuid() and not st.st_mode&0o022)
    return [st.st_dev,st.st_ino,st.st_uid,stat.S_IMODE(st.st_mode)]
def read(p):
    need(p.resolve(strict=True)==p and p.parent==R)
    with os.fdopen(os.open(p,os.O_NOFOLLOW|os.O_RDONLY|os.O_NONBLOCK|os.O_CLOEXEC),'rb') as f:
        st=os.fstat(f.fileno())
        need(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_uid==os.geteuid())
        need(st.st_mode&0o077==0 and 0<st.st_size<=4096)
        b=f.read(4097);need(len(b)==st.st_size);return b
def commit(name,b):
    d=os.open(R,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        fd=os.open(name,os.O_WRONLY|os.O_NOFOLLOW|os.O_EXCL|os.O_CREAT,0o600,dir_fd=d)
        try:
            need(os.write(fd,b)==len(b));os.fsync(fd)
        finally:os.close(fd)
        os.fsync(d)
    finally:os.close(d)
def check():
    need(sys.platform=='linux' and os.geteuid()!=0 and os.getpid()>1)
    need(Path.cwd()==T and stamp(T) and stamp(R)[-1]==stamp(HOME)[-1]==0o700)
    need(re.fullmatch('[1-9][0-9]{0,19}',os.environ['GITHUB_RUN_ID']))
    need(re.fullmatch('[0-9a-f]{40}',os.environ['GITHUB_SHA']))
    need(re.fullmatch('[1-9][0-9]{9}',os.environ['S57_READ_UNTIL']))
    need(not ('GNUPGHOME' in os.environ or 'GPG_AGENT_INFO' in os.environ))
    need(len(list(Path('/proc/self/task').iterdir()))==1)
def hard():
    until=int(os.environ['S57_READ_UNTIL'])
    need(0<until-time.time()<=1200)
    return until
def signature(kind):
    need(kind in PHASES)
    return [kind,os.environ['GITHUB_RUN_ID'],os.environ['GITHUB_SHA'],hard(),stamp(T),stamp(R),stamp(HOME),
            hashlib.sha256(read(R/'armed')).hexdigest()]
def sockets_absent():
    directory=HOME/'.gnupg'
    if os.path.lexists(directory):
        need(stamp(directory)[-1]==0o700)
        for f in directory.iterdir():
            need(not f.name.startswith('S.gpg-agent') and not stat.S_ISSOCK(f.lstat().st_mode))
def preflight():
    sockets_absent()
    # Do not contact a shared socket. Use exactly the isolated HOME of the GPG clients.
    expected=HOME/'.gnupg'/'S.gpg-agent'
    env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','HOME':str(HOME)}
    p=sp.run(['/usr/bin/gpgconf','--list-dirs','agent-socket'],env=env,stdin=sp.DEVNULL,
             stdout=sp.PIPE,stderr=sp.PIPE,timeout=4,close_fds=True)
    need(p.returncode==0 and not p.stderr and p.stdout==os.fsencode(expected)+b'\n')
    sockets_absent()
def children():
    ids=[int(p) for p in Path('/proc/thread-self/children').read_bytes().split()]
    need(all(p>1 and p!=os.getpid() for p in ids))
    return ids
def empty():
    try:os.waitpid(-1,os.WNOHANG)
    except ChildProcessError:
        need(not children());return True
    return False
def activate():
    need(signal.getsignal(signal.SIGCHLD)==signal.SIG_DFL and empty())
    prctl=ctypes.CDLL(None,use_errno=True).prctl
    n=ctypes.c_int()
    need(prctl(36,1,0,0,0)==0 and prctl(37,ctypes.byref(n),0,0,0)==0 and n.value==1)
def signal_own(pid,sig):
    # This process is single-threaded, the sole waiter. Pin before checking current parentage.
    try:fd=os.pidfd_open(pid)
    except ProcessLookupError:return
    try:
        try:
            if pid not in children():return
            parent=Path('/proc/%d/stat'%pid).read_bytes().rsplit(b') ',1)[1].split()
            need(int(parent[1])==os.getpid())
            signal.pidfd_send_signal(fd,sig)
        except (ProcessLookupError,FileNotFoundError):pass
    finally:os.close(fd)
def drain(deadline):
    # Nested children, separate sessions, and a detached GPG agent reparent here.
    start=MONO()
    sent=set();unexpected=False
    while MONO()<deadline:
        while True:
            try:pid,status=os.waitpid(-1,os.WNOHANG)
            except ChildProcessError:
                need(not children() and empty());sockets_absent()
                need(empty());return not unexpected
            if pid==0:break
            sent.discard(pid)
        for pid in children():
            if MONO()-start>=4:signal_own(pid,signal.SIGKILL)
            elif pid not in sent:
                try:name=Path('/proc/%d/comm'%pid).read_bytes()
                except FileNotFoundError:continue
                if name!=b'gpg-agent\n':unexpected=True
                signal_own(pid,signal.SIGTERM);sent.add(pid)
        time.sleep(0.04)
    need(False)
def finished(kind):
    start=read(R/(kind+'.armed'))
    v=json.loads(start)
    need(type(v) is list and len(v)==3 and type(v[1]) is int and v[1]>1 and v[0]==signature(kind))
    need(re.fullmatch('[a-f0-9]{32}',v[2]) and frame(v)==start)
    end=read(R/(kind+'.empty'))
    proof=json.loads(end)
    need(type(proof) is list and len(proof)==3 and type(proof[2]) is bool)
    need(end==frame([hashlib.sha256(start).hexdigest(),'ECHILD_NO_SOCKET',proof[2]]))
    return proof[2]
@contextmanager
def lock():
    check()
    fd=os.open(R,os.O_DIRECTORY|os.O_RDONLY|os.O_CLOEXEC|os.O_NOFOLLOW)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(os.path.samestat(os.fstat(fd),R.stat()) and not os.path.lexists(R/'closing'))
        yield fd
    finally:os.close(fd)
def observe(kind,worker,cap=None):
    with lock() as lease:
        assert_kind=signature(kind)
        if kind=='restore':need(finished('capture'))
        need(not os.path.lexists(R/(kind+'.empty')))
        activate()
        # The cap may only shorten the hard stop (used by the empty timeout case).
        remaining=hard()-RESERVE-time.time()
        need(remaining>0)
        if kind=='capture':need(remaining>=400)
        if cap is not None:remaining=min(remaining,cap)
        if kind=='capture':remaining=min(remaining,165)
        deadline=MONO()+remaining
        interrupts=[]
        def stop(*_):
            if not interrupts:interrupts.append(True)
        previous={s:signal.signal(s,stop) for s in (signal.SIGTERM,signal.SIGINT,signal.SIGHUP)}
        ok=False
        try:
            armed=frame([assert_kind,os.getpid(),os.urandom(16).hex()])
            commit(kind+'.armed',armed)
            try:
                need(not interrupts and MONO()<deadline)
                pid=os.fork()
                if pid==0:
                    try:
                        os.close(lease)
                        for s in previous:signal.signal(s,signal.SIG_DFL)
                        preflight()
                        if kind=='capture':need(hard()-RESERVE-time.time()>=400)
                        worker()
                    except BaseException:os._exit(78)
                    os._exit(0)
                while not interrupts and MONO()<deadline and time.time()<assert_kind[3]-RESERVE:
                    actual,status=os.waitpid(pid,os.WNOHANG)
                    if actual:
                        ok=(actual==pid and status==0)
                        break
                    time.sleep(.035)
            finally:
                expected=drain(MONO()+min(14,hard()-time.time()-180))
                ok=ok and expected
                need(signature(kind)==assert_kind and empty())
                commit(kind+'.empty',frame([hashlib.sha256(armed).hexdigest(),'ECHILD_NO_SOCKET',ok and not interrupts]))
        finally:
            for s,handler in previous.items():signal.signal(s,handler)
        need(ok and not interrupts and finished(kind))
def cleanup_gate():
    # Keep a close barrier even after the lease drops. An interrupted observer cannot be inferred empty.
    with lock():
        commit('closing',frame([os.environ['GITHUB_SHA'],os.environ['GITHUB_RUN_ID']]))
        for kind in PHASES:
            present=any(os.path.lexists(R/(kind+'.'+x)) for x in ('armed','empty'))
            requires=(os.path.lexists(T/'s57-private') if kind=='capture' else any(
                os.path.lexists(R/x) for x in ('restore-claim','helper-group','helper-exit','container','finish-claim')))
            if present or requires:finished(kind)
        sockets_absent()
