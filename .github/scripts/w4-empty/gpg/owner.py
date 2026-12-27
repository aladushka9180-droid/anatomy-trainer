"""Local POSIX custody adapter. No command, network, token or DB entry point."""
import hashlib,os,re,stat,subprocess,sys,time,json
from contextlib import contextmanager

FRAME='w4-frame.sha256'
SIDE='people-source.gpg'
COMPLETE='complete.json'
def need(ok):
    if not ok: raise RuntimeError('W4_CUSTODY_STOP')

def ident(st):
    return st.st_dev,st.st_ino,st.st_mode,st.st_uid,st.st_nlink,st.st_size,st.st_mtime_ns,st.st_ctime_ns

def folder(fd):
    st=os.fstat(fd)
    need(stat.S_ISDIR(st.st_mode) and st.st_uid==os.geteuid() and stat.S_IMODE(st.st_mode)==0o700)
    return st.st_dev,st.st_ino

@contextmanager
def opened(fd,name,limit):
    need(name in (FRAME,SIDE,COMPLETE,'database.dump.gpg','access.json.gpg'))
    parent=folder(fd)
    f=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK,dir_fd=fd)
    try:
        st=os.fstat(f)
        need(stat.S_ISREG(st.st_mode) and stat.S_IMODE(st.st_mode)==0o600 and st.st_nlink==1)
        need(st.st_dev==parent[0] and st.st_uid==os.geteuid() and 0<st.st_size<=limit)
        data=bytearray()
        digest=hashlib.sha256()
        while True:
            part=os.read(f,131072)
            if not part:break
            digest.update(part)
            if name in (FRAME,COMPLETE):data.extend(part)
            need(os.lseek(f,0,os.SEEK_CUR)<=st.st_size)
        need(os.lseek(f,0,os.SEEK_CUR)==st.st_size)
        need(ident(st)==ident(os.fstat(f))==ident(os.stat(name,dir_fd=fd,follow_symlinks=False)))
        need(folder(fd)==parent)
        yield ident(st),digest.hexdigest(),bytes(data)
    finally:
        os.close(f)

def bind_files(private,sealed,owner_sha,run,head,phase):
    need(type(owner_sha) is str and re.fullmatch('[a-f0-9]{64}',owner_sha))
    directories=folder(private),folder(sealed)
    need(directories[0]!=directories[1])
    with opened(private,COMPLETE,2048) as completed:
        need(completed[1]==owner_sha)
        doc=json.loads(completed[2].decode('ascii'),object_pairs_hook=phase.unique)
        need(json.dumps(doc,ensure_ascii=True,sort_keys=True,separators=(',',':')).encode('ascii')+b'\n'==completed[2])
    need(set(doc)==set('format run_id head attempt cleanup database access source frame'.split()))
    need(doc['format']=='w4-source-complete-v1' and type(doc['attempt']) is int and doc['attempt']==1 and doc['cleanup'] is True)
    need(re.fullmatch('[1-9][0-9]{0,19}',run) and run==doc['run_id'] and re.fullmatch('[0-9a-f]{40}',head) and head==doc['head'])
    with opened(private,FRAME,64) as marker:
        need(re.fullmatch(rb'[a-f0-9]{64}',marker[2]) and marker[2].decode()==doc['frame'])
    evidence={FRAME:marker,COMPLETE:completed}
    hashes={}
    for k,fd,name,limit in [('source',private,SIDE,1048576),('database',sealed,'database.dump.gpg',2**33),('access',sealed,'access.json.gpg',32*1024**2)]:
        with opened(fd,name,limit) as item:
            need(item[1]==doc[k])
            evidence[name]=item
            hashes[k]=item[1]
    need(len(set(hashes.values()))==3)
    return directories,evidence,hashes

class Custody:
    """One child, owned stdout/stderr PIPEs, one receipt. No arbitrary spawn."""
    def __init__(self):
        self.used=False
        self.attested=None
        self.bound=None
        self.retiring=False
    def collect(self,child,transfer,*,mono,utc):
        need(not self.used and sys.platform=='linux')
        self.used=True
        need(type(child) is subprocess.Popen and child.returncode is None)
        need(child.stdout is not None and child.stderr is not None)
        try:
            a,b=(os.fstat(x.fileno()) for x in (child.stdout,child.stderr))
            need(not os.path.samestat(a,b))
            token=transfer.handover(child,mono=mono,utc=utc)
        finally:
            child.stdout.close()
            child.stderr.close()
        transfer.left(mono,utc)
        self.attested=token
    def bind(self,private,sealed,run,head,phase):
        need(self.used and self.bound is None and not self.retiring)
        self.bound=bind_files(private,sealed,self.attested,run,head,phase)
    def recheck(self,private,sealed,run,head,phase):
        need(self.bound is not None and self.bound==bind_files(private,sealed,self.attested,run,head,phase))
    def row(self,private,sealed,run,head,phase,bridge,binding,validator,verify,frame):
        need(not self.retiring)
        self.recheck(private,sealed,run,head,phase)
        return bridge.checked_row(binding,phase,validator,verify,complete=self.bound[1][COMPLETE][2],
            owner_sha=self.attested,run=run,head=head,hashes=self.bound[2],frame=frame)
