"""Receive the fixed-length digest from the producing child only.
No launcher, ambient path or reopen by PID. No SQL or filesystem operations.
"""
import json, math, os, re, selectors, stat, time
from hashlib import sha256

def need(ok):
    if not ok: raise RuntimeError('W4_HANDOVER_STOP')

def left(mono,utc):
    need(type(mono) is float and math.isfinite(mono) and type(utc) is int)
    remaining=min(mono-time.monotonic(),utc-time.time())
    need(remaining>0)
    return remaining

def handover(child,*,mono,utc):
    # Requires an exclusive pair of anonymous stdout/stderr pipes supplied at spawn.
    # An exception is terminal. External owner still holds the process group for cleanup.
    need(type(child.pid) is int and child.pid>1 and child.returncode is None)
    a,b=child.stdout,child.stderr
    need(a is not b and a.fileno()!=b.fileno())
    record=bytearray()
    with selectors.DefaultSelector() as sel:
        for fd in (a,b):
            need(stat.S_ISFIFO(os.fstat(fd.fileno()).st_mode))
            os.set_blocking(fd.fileno(),False)
            sel.register(fd,selectors.EVENT_READ)
        while sel.get_map():
            ready=sel.select(left(mono,utc))
            need(ready)
            for key,_ in ready:
                data=os.read(key.fd,66)
                if not data:
                    sel.unregister(key.fd)
                else:
                    need(key.fileobj is a and len(record)+len(data)<=65)
                    record.extend(data)
    need(child.wait(timeout=left(mono,utc))==0 and child.returncode==0)
    left(mono,utc)
    need(re.fullmatch(rb'[a-f0-9]{64}\n',record))
    return record[:-1].decode('ascii')

def seal_notice(data):
    need(type(data) is bytes and 0<len(data)<=2048)
    return sha256(data).hexdigest().encode('ascii')+b'\n'
