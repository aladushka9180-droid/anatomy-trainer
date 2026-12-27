import os, selectors, signal, subprocess as sp, time
from pathlib import Path
ENV={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'}

def need(x):
    if not x:raise ValueError()

def left(end,cap=300):
    rem=min(cap,end-time.monotonic())
    need(rem>0)
    return rem

def io_read(p,limit,end,one=False):
    data=bytearray()
    with selectors.DefaultSelector() as sel:
        sel.register(p.stdout,selectors.EVENT_READ)
        while True:
            need(sel.select(left(end)))
            part=os.read(p.stdout.fileno(),min(65536,limit+1-len(data)))
            if not part:need(not one);break
            data.extend(part);need(len(data)<=limit)
            if one and b'\n' in part:
                need(data.endswith(b'\n') and data.count(b'\n')==1)
                break
    return bytes(data)

def write(p,b,end):
    fd=p.stdin.fileno()
    os.set_blocking(fd,False)
    with selectors.DefaultSelector() as sel:
        sel.register(fd,selectors.EVENT_WRITE)
        while b:
            need(sel.select(left(end)))
            n=os.write(fd,b[:4096]);need(n>0);b=b[n:]

def close_ok(p,end):
    need(p.wait(timeout=left(end))==0)
    need(p.stderr.read(1)==b'')
    p.stderr.close()
    if p.stdout is not None:p.stdout.close()

def spawn(args,**kw):
    return sp.Popen(args,stderr=sp.PIPE,bufsize=0,**kw)

def seal(passline,d,b,end):
    # b is a bounded private buffer or the streaming dump pipe.
    rd,wr=os.pipe()
    try:
        need(os.write(wr,passline)==len(passline))
        os.close(wr);wr=None
        raw=type(b) is bytes
        g=spawn(['/usr/bin/gpg','--no-options','--no-autostart','--quiet','--no-tty','--batch','--no-symkey-cache',
            '--pinentry-mode','loopback','--passphrase-fd',str(rd),'--symmetric','--s2k-count','65011712','--cipher-algo','AES256','--output','-'],
            env=dict(ENV,HOME=str(Path.cwd()/'people-private'),
                     GNUPGHOME=str(Path.cwd()/'people-private'/'gpg')),
            stdin=sp.PIPE if raw else b,stdout=d,pass_fds=(rd,))
        try:
            if raw:write(g,b,end);g.stdin.close()
            close_ok(g,end)
        finally:
            if g.poll() is None:g.kill();g.wait(timeout=2)
        d.flush();os.fsync(d.fileno());need(d.tell()>0)
    finally:
        os.close(rd)
        if wr is not None:os.close(wr)

def empty():
    return not Path('/proc/self/task/'+str(os.getpid())+'/children').read_text('ascii').strip()

def drain(end):
    # This single-threaded supervisor adopts only its own descendants.
    while True:
        left(end)
        try:
            if os.waitpid(-1,os.WNOHANG)[0]:continue
        except ChildProcessError:
            need(empty());return
        for pid in Path('/proc/self/task/'+str(os.getpid())+'/children').read_text('ascii').split():
            try:
                fd=os.pidfd_open(int(pid))
                try:
                    if pid in Path('/proc/self/task/'+str(os.getpid())+'/children').read_text('ascii').split():
                        signal.pidfd_send_signal(fd,signal.SIGKILL)
                finally:os.close(fd)
            except ProcessLookupError:pass
        time.sleep(left(end,0.02))
