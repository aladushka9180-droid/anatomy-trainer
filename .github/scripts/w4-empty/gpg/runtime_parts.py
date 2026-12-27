import os, selectors, signal, stat, subprocess, time
from pathlib import Path
LIMIT=16*1024*1024
AUX=None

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

def io(fd,until,write=None):
    """One bounded private LF response, not an arbitrary SQL interface."""
    os.set_blocking(fd,False)
    with selectors.DefaultSelector() as sel:
        sel.register(fd,selectors.EVENT_READ if write is None else selectors.EVENT_WRITE)
        out=bytearray()
        while True:
            left=until-time.monotonic()
            need(left>0 and sel.select(left))
            if write is not None:
                n=os.write(fd,write[:4096])
                need(n>0)
                write=write[n:]
                if not write:return
            else:
                chunk=os.read(fd,min(65536,LIMIT+1-len(out)))
                need(chunk and len(out)+len(chunk)<=LIMIT)
                out.extend(chunk)
                if b'\n' in chunk:
                    need(out.endswith(b'\n') and out.count(b'\n')==1 and b'\0' not in out)
                    return bytes(out)

def finish_aux(p):
    global AUX
    # Successful observation requires a reaped leader, empty group, EOF and no stderr.
    try:
        need(p.poll()==0)
        for f in (p.stdout,p.stderr):
            if not f.closed:
                os.set_blocking(f.fileno(),False)
                need(os.read(f.fileno(),1)==b'')
    finally:
        for f in (p.stdin,p.stdout,p.stderr):
            if f is not None:f.close()
        extra=stop_group(p)
        AUX=None
        need(not extra)

def no_descendants():
    # The dedicated single-threaded supervisor adopts orphan descendants.
    # An uncollected zombie is not absence. Never signal unrelated processes.
    import ctypes
    flag=ctypes.c_int()
    need(ctypes.CDLL(None).prctl(37,ctypes.byref(flag),0,0,0)==0 and flag.value==1)
    need(signal.getsignal(signal.SIGCHLD)==signal.SIG_DFL)
    need(len(list(Path('/proc/self/task').iterdir()))==1)
    try:os.waitid(os.P_ALL,0,os.WEXITED|os.WNOHANG|os.WNOWAIT)
    except ChildProcessError:
        need(not Path('/proc/thread-self/children').read_bytes().strip())
        return
    raise RuntimeError()

def arm_reaper():
    import ctypes
    need(os.getpid()!=1 and ctypes.CDLL(None).prctl(36,1,0,0,0)==0)
    no_descendants()

def agent_identity(home):
    def private(path):
        st=os.lstat(path)
        need(stat.S_ISDIR(st.st_mode) and ident(st)[2:]==(os.geteuid(),0o700))
        return ident(st)
    need(home.resolve(strict=True)==home)
    return private(home),private(home/'.gnupg')

def absent_agent(home,expected,base_env):
    # Pure path resolution. Do not query, connect to or kill an agent.
    gnupg=home/'.gnupg'
    need(expected is not None and agent_identity(home)==expected and str(home)==base_env['HOME'])
    no_descendants()
    result=subprocess.run(['/usr/bin/gpgconf','--homedir',str(gnupg),'--list-dirs','agent-socket'],
        env=dict(base_env,GNUPGHOME=str(gnupg)),stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=4)
    need(result.returncode==0 and not result.stderr)
    need(result.stdout==os.fsencode(gnupg/'S.gpg-agent')+b'\n')
    need(agent_identity(home)==expected)
    with os.scandir(gnupg) as entries:
        for i,item in enumerate(entries):
            need(i<64 and not item.name.startswith('S.'))
            st=item.stat(follow_symlinks=False)
            need(st.st_uid==os.geteuid() and st.st_dev==expected[1][0])
            if stat.S_ISDIR(st.st_mode):
                with os.scandir(item.path) as sub:need(next(sub,None) is None)
            else:need(stat.S_ISREG(st.st_mode) and st.st_nlink==1)
    need(agent_identity(home)==expected)
    no_descendants()

def source_frame(source_temp,base_env,backup):
    global AUX
    path=source_temp/'people-private/people-source.gpg'
    gnupg=str(Path(base_env['HOME'])/'.gnupg')
    p=AUX=subprocess.Popen(['/usr/bin/gpg','--no-options','--no-autostart','--homedir',gnupg,'--batch','--quiet','--no-tty','--no-symkey-cache','--pinentry-mode','loopback',
        '--passphrase-fd','0','--max-output',str(LIMIT),'--decrypt',str(path)],stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=dict(base_env,GNUPGHOME=gnupg),bufsize=0,close_fds=True,start_new_session=True)
    try:
        until=time.monotonic()+15
        io(p.stdin.fileno(),until,backup.encode()+b'\n')
        p.stdin.close()
        data=io(p.stdout.fileno(),until)
        need(p.wait(timeout=max(0,until-time.monotonic()))==0)
        return data
    finally:
        finish_aux(p)
