import hashlib, json, os, stat, time
_LIMIT = 16 * 1024**2

def need(ok):
    if not ok: raise ValueError('PEOPLE_STOP')

def sha(raw): return hashlib.sha256(raw).hexdigest()

def enc(obj):
    return json.dumps(obj,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')

def pairs(items):
    obj={}
    for k,v in items:
        need(k not in obj)
        obj[k]=v
    return obj

def parse(raw):
    need(type(raw) is bytes and 0<len(raw)<=_LIMIT and raw.endswith(b'\n') and raw.count(b'\n')==1 and b'\r' not in raw)
    return json.loads(raw.decode('utf-8'),object_pairs_hook=pairs,parse_constant=lambda _:need(False),
                      parse_float=lambda _:need(False))

def seal_packet(packet):
    import fcntl as f
    raw=enc(packet)+b'\n'
    need(len(raw)<=_LIMIT)
    fd=os.memfd_create('people-'+sha(raw),os.MFD_CLOEXEC|os.MFD_ALLOW_SEALING)
    try:
        need(os.write(fd,raw)==len(raw))
        f.fcntl(fd,f.F_ADD_SEALS,f.F_SEAL_WRITE|f.F_SEAL_GROW|f.F_SEAL_SHRINK|f.F_SEAL_SEAL)
        rd=os.open('/proc/self/fd/'+str(fd),os.O_RDONLY|os.O_CLOEXEC)
        try:
            return f.fcntl(rd,f.F_DUPFD_CLOEXEC,5)
        finally: os.close(rd)
    finally: os.close(fd)

def receive(fd):
    import fcntl as f
    need(type(fd) is int and fd>=5)
    info=os.fstat(fd)
    need(stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid() and info.st_nlink==0 and 0<info.st_size<=_LIMIT)
    need(f.fcntl(fd,f.F_GETFL)&(os.O_ACCMODE|os.O_PATH)==os.O_RDONLY)
    mask=f.F_SEAL_WRITE|f.F_SEAL_GROW|f.F_SEAL_SHRINK|f.F_SEAL_SEAL
    need(f.fcntl(fd,f.F_GET_SEALS)&mask==mask)
    parent=os.getppid()
    need(parent>1 and os.path.samestat(info,os.stat('/proc/%s/fd/%s'%(parent,fd))))
    need(os.lseek(fd,0,os.SEEK_CUR)==0)
    raw=os.read(fd,info.st_size)
    need(len(raw)==info.st_size and not os.read(fd,1))
    need(os.readlink('/proc/self/fd/'+str(fd))=='/memfd:people-'+sha(raw)+' (deleted)')
    grant=parse(raw)
    need(enc(grant)+b'\n'==raw and parent==os.getppid()==grant['admission']['issuer'])
    return grant

class Origin:
    def __init__(self,g,state,restored,collector,graph):
        self.scope=object(); self.port=None; self.dead=False
        self.c,self.r5=collector,graph
        self.live_end=g['end']; self.mono_end=time.monotonic()+self.live_end-time.time()
        self.cid=g['cid']; self.owner=g['owner']; self.generation_id=g['admission']['generation']
        self.issuer=g['admission']['issuer']; self.context=enc(g['admission']); self.local_pin=g['local_pin']
        self.state=state; self.expected=g['expected']; self.restored=restored
        self.previous=tuple(g['session'])
        self.bound=None; self.module_refs=None
        self.prepared=None; self.view=None; self.audits=[]
        self.scope_key=self.scope_facts()

    def scope_facts(self):
        return (self.scope,self.cid,self.owner,self.generation_id,self.issuer,self.context,self.local_pin,
                self.live_end,self.mono_end,self.previous,enc(self.expected),enc(self.restored))

    def active(self):
        need(not self.dead and self.c._ROOT is self and os.getppid()==self.issuer)
        need(self.scope_key==self.scope_facts() and type(self.generation_id) is int and type(self.live_end) is int)
        need(time.time()<self.live_end and time.monotonic()<self.mono_end)

    def release(self,scope):
        valid=not self.dead and scope is self.scope and self.c._ROOT is self
        if not self.dead:
            if self.c._ROOT is self:self.c._ROOT=None
            if self.port is not None:
                for key in ('meta','view','bound','epoch'):
                    if hasattr(self.port,key): delattr(self.port,key)
            vars(self).clear()
            self.dead=True
        return valid
