"""Supplement for the Linux private owner. No retries, no source path chosen by caller."""
import hashlib,os,re,stat

DB='database.dump.gpg'
def need(ok):
    if not ok:raise RuntimeError('W4_OWNER_HOLD')

def missing(fd,name):
    try:os.stat(name,dir_fd=fd,follow_symlinks=False)
    except FileNotFoundError:return True
    return False

class Transfer:
    """Instead of moving the original. The owner pins the source directory in advance."""
    def __init__(self):
        self.state='unstarted'
        self.created=None
        self.source=None
    def once(self,owner,origin_id,origin,sealed,expected,check):
        need(self.state=='unstarted')
        self.state='checking'
        need(check() is True and owner.folder(origin)==origin_id and origin_id!=owner.folder(sealed))
        destination=owner.folder(sealed)
        need(re.fullmatch('[a-f0-9]{64}',expected) and missing(sealed,DB))
        with owner.opened(origin,DB,2**33) as earlier:
            need(earlier[1]==expected)
            self.source=earlier[0]
        inp=os.open(DB,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,dir_fd=origin)
        try:
            need(owner.ident(os.fstat(inp))==self.source and check() is True)
            self.state='creation_unconfirmed'
            out=os.open(DB,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600,dir_fd=sealed)
            try:
                current=os.fstat(out)
                self.created=(current.st_dev,current.st_ino)
                self.state='created_pending'
                need(stat.S_ISREG(current.st_mode) and stat.S_IMODE(current.st_mode)==0o600)
                need(current.st_uid==os.geteuid() and current.st_nlink==1 and current.st_size==0)
                amount=0
                digest=hashlib.sha256()
                while True:
                    need(check() is True)
                    data=os.read(inp,262144)
                    if not data:break
                    amount+=len(data)
                    need(amount<=self.source[5])
                    digest.update(data)
                    view=memoryview(data)
                    while view:
                        count=os.write(out,view)
                        need(count>0)
                        view=view[count:]
                need(amount==self.source[5] and digest.hexdigest()==expected)
                os.fsync(out)
            finally:os.close(out)
            os.fsync(sealed)
            need(owner.ident(os.fstat(inp))==self.source)
        finally:os.close(inp)
        need(check() is True and owner.folder(sealed)==destination and owner.folder(origin)==origin_id)
        with owner.opened(origin,DB,2**33) as present,owner.opened(sealed,DB,2**33) as copied:
            need(present==earlier and copied[0][:2]==self.created and copied[1]==present[1] and copied[0][5]==present[0][5])
        need(check() is True)
        self.state='verified_both'
    def survivor(self,owner,origin_id,origin,expected):
        need(self.state=='verified_both' and owner.folder(origin)==origin_id)
        with owner.opened(origin,DB,2**33) as item:
            need(item[0]==self.source and item[1]==expected)
        return True

class Retirement:
    def __init__(self):
        self.state='unstarted'
        self.unlinked=[]
        self.remaining='unknown'
    def once(self,owner,custody,private,sealed,run,head,phase,*,post_closed):
        need(self.state=='unstarted' and not custody.retiring and custody.bound is not None)
        self.state='checking'
        custody.retiring=True
        names=(owner.SIDE,owner.FRAME)
        wanted=custody.bound[0][0]
        def inventory():
            need(owner.folder(private)==wanted)
            return tuple(k for k in names if not missing(private,k))
        try:
            need(post_closed() is True)
            custody.recheck(private,sealed,run,head,phase)
            for name,limit in zip(names,(1048576,64)):
                with owner.opened(private,name,limit) as item:
                    need(item==custody.bound[1][name] and owner.folder(private)==wanted)
                    need(owner.ident(os.stat(name,dir_fd=private,follow_symlinks=False))==item[0])
                    self.state='unlink_pending'
                    os.unlink(name,dir_fd=private)
                    self.unlinked.append(name)
                    self.state='sync_pending'
                    os.fsync(private)
                need(missing(private,name))
            need(post_closed() is True)
            self.remaining=inventory()
            need(self.remaining==())
            self.state='verified_absent'
        except BaseException:
            self.state='uncertain'
            try:
                self.remaining=inventory()
                if len(self.remaining)==1:self.state='partial'
                elif not self.remaining:self.state='absent_unverified'
                elif self.remaining==names and not self.unlinked:self.state='both_present'
                else:self.state='changed_after_unlink'
            except BaseException:self.remaining='unknown'
            raise
