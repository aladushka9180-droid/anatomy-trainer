"""A bounded POSIX section of the single-threaded supervisor. No launch or DB access."""
from contextlib import contextmanager
import math,os,signal,sys,threading,time
def need(test):
    if not test:raise RuntimeError('W4_LEASE_HOLD')
class Deadline(BaseException):
    pass
class Lease:
    def __init__(self,owner,origin,sealed,private,*,deadline,expires,admitted):
        need(type(deadline) is float and math.isfinite(deadline) and type(expires) is int)
        self.owner=owner
        self.fds=origin,sealed,private
        self.deadline,self.expires=deadline,expires
        self.admitted=admitted
        self.used=False
        self.expired=False
        need(type(admitted) is tuple and len(admitted)==3 and len(set(admitted))==3)
        self.check()
    def left(self):
        delay=min(self.deadline-time.monotonic(),self.expires-time.time())
        if self.expired or delay<=0:
            self.expired=True
            raise Deadline
        return delay
    def check(self):
        self.left()
        need(tuple(self.owner.folder(fd) for fd in self.fds)==self.admitted)
        self.left()
        return True
    @contextmanager
    def limit(self):
        need(not self.used and sys.platform=='linux' and threading.current_thread() is threading.main_thread())
        self.used=True
        need(len(os.listdir('/proc/self/task'))==1)
        need(signal.getitimer(signal.ITIMER_REAL)==(0.0,0.0))
        need(signal.SIGALRM not in signal.pthread_sigmask(signal.SIG_BLOCK,set()))
        def expire(*unused):
            self.expired=True
            raise Deadline
        old=signal.signal(signal.SIGALRM,expire)
        try:
            signal.setitimer(signal.ITIMER_REAL,self.left())
            self.check()
            yield
            self.check()
        finally:
            signal.setitimer(signal.ITIMER_REAL,0)
            signal.signal(signal.SIGALRM,old)
    def finish(self,transfer,retirement,custody,run,head,phase,closed):
        need(self.used and signal.getitimer(signal.ITIMER_REAL)[0]>0)
        origin,sealed,private=self.fds
        def intact():
            need(self.check() and closed() is True)
            need(transfer.survivor(self.owner,self.admitted[0],origin,custody.bound[2]['database']) is True)
            return self.check()
        retirement.once(self.owner,custody,private,sealed,run,head,phase,post_closed=intact)
        need(retirement.state=='verified_absent' and retirement.remaining==() and intact())
