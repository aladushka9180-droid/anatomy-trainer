"""Hosted Linux, public generated temporary fixtures only. No DB, project data or credentials."""
import hashlib,os,re,sys,time,json,tempfile,subprocess,stat,signal
from pathlib import Path
from types import SimpleNamespace
HERE=Path(__file__).resolve().parent
PINS={'owner.py': '59c24d1ec4945ceb5bcb686563a8fe61adb2d9a2e6a92c6e2f4e5405d976cd41', 'retire.py': 'd41cc056f941c27c95762e84cd399d712fe4482ee07107afcb219d40feef06c9', 'lease.py': '24370b62f44445c53a191713b0e6f56e252a696a7b315840722449e3866b7b11', 'handover.py': '7b07c651e241dfca45cd5d8e27c466969bef52341e573fe218c87bc2e80e99ee'}
stage='bootstrap'
def need(ok):
    if not ok:raise RuntimeError('invalid')
def H(b):return hashlib.sha256(b).hexdigest()
def pairs(values):
    res=dict(values)
    need(len(res)==len(values))
    return res
def put(folder,name,data):
    with (folder/name).open('xb') as f:
        need(f.write(data)==len(data))
        f.flush();os.fsync(f.fileno())
def run(case):
    global stage
    stage=case
    fixture=bytes(range(256))*1300
    run_id='100';head='a'*40
    record={'format':'w4-source-complete-v1','run_id':run_id,'head':head,'attempt':1,'cleanup':True,
            'database':H(fixture),'source':H(b'side'),'access':H(b'access'),'frame':H(b'frame')}
    raw=json.dumps(record,sort_keys=True,separators=(',',':')).encode('ascii')+b'\n'
    phase=SimpleNamespace(unique=pairs)
    fds=[]
    with tempfile.TemporaryDirectory(prefix='w4-fd-',dir='/tmp') as tmp:
        base=Path(tmp)
        src,dst,private=[base/s for s in ('input','sealed','private')]
        try:
            for folder in (src,dst,private):
                folder.mkdir(mode=0o700)
                fds.append(os.open(folder,os.O_DIRECTORY|os.O_NOFOLLOW|os.O_RDONLY))
            admitted=tuple(owner.folder(x) for x in fds)
            put(src,retire.DB,fixture)
            put(dst,'access.json.gpg',b'access')
            put(private,owner.FRAME,record['frame'].encode())
            put(private,owner.COMPLETE,raw)
            put(private,owner.SIDE,b'side')
            if case=='exists':put(dst,retire.DB,b'existing')
            if case=='link':os.symlink(src/retire.DB,dst/retire.DB)
            if case=='wrong_folder':admitted=tuple(reversed(admitted))
            if case=='mode':os.chmod(src/retire.DB,0o644)
            if case=='deadline':duration=.20
            else:duration=5.
            a,b,c=fds
            handle=owner.Custody()
            transfer=retire.Transfer()
            retirement=retire.Retirement()
            failures=[]
            step='lease'
            try:
                bound=lease.Lease(owner,a,b,c,deadline=time.monotonic()+duration,expires=int(time.time())+9,admitted=admitted)
                with bound.limit():
                    step='timer'
                    if case=='deadline':time.sleep(2);raise AssertionError()
                    step='spawn'
                    message=handover.seal_notice(raw)
                    childcode='import os;os.write(1,'+repr(message)+')'
                    if case=='bad_exit':childcode+=';os._exit(78)'
                    with subprocess.Popen([sys.executable,'-I','-S','-B','-c',childcode],stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=0,close_fds=True,env={'PATH':'/usr/bin:/bin'}) as child:
                        step='collect'
                        handle.collect(child,handover,mono=bound.deadline,utc=bound.expires)
                    step='transfer'
                    transfer.once(owner,admitted[0],a,b,record['database'],bound.check)
                    step='bind'
                    handle.bind(c,b,run_id,head,phase)
                    if case=='changed':put(private,'other',b'side');os.replace(private/'other',private/owner.SIDE)
                    if case=='survivor':os.chmod(src/retire.DB,0o644)
                    old=os.fsync
                    def sync(fd):
                        if fd==c and case=='partial':raise OSError('fixture')
                        if fd==c and case=='replace' and len(retirement.unlinked)==2:put(private,owner.SIDE,b'late')
                        old(fd)
                    os.fsync=sync
                    step='finish'
                    try:bound.finish(transfer,retirement,handle,run_id,head,phase,lambda:True)
                    finally:os.fsync=old
            except lease.Deadline:
                need(case=='deadline' and step=='timer' and bound.expired)
                failures.append('timer')
            except (RuntimeError,OSError) as exc:
                stops={
                    'wrong_folder':('lease',RuntimeError,'W4_LEASE_HOLD'),
                    'bad_exit':('collect',RuntimeError,'W4_HANDOVER_STOP'),
                    'mode':('transfer',RuntimeError,'W4_CUSTODY_STOP'),
                    'exists':('transfer',RuntimeError,'W4_OWNER_HOLD'),
                    'link':('transfer',RuntimeError,'W4_OWNER_HOLD'),
                    'changed':('finish',RuntimeError,'W4_CUSTODY_STOP'),
                    'survivor':('finish',RuntimeError,'W4_CUSTODY_STOP'),
                    'partial':('finish',OSError,'fixture'),
                    'replace':('finish',RuntimeError,'W4_OWNER_HOLD')}
                need(stops.get(case)==(step,type(exc),str(exc)))
                if step=='lease':need(not handle.used and transfer.state=='unstarted')
                if step=='collect':need(handle.used and handle.attested is None and child.returncode==78)
                if step in ('transfer','finish'):need(handle.attested==H(raw) and child.returncode==0)
                if step=='transfer':need(transfer.state=='checking' and transfer.created is None)
                if step=='finish':
                    need(handle.retiring and transfer.state=='verified_both')
                    if case in ('changed','survivor'):
                        need(retirement.state=='both_present')
                        calls=[]
                        tb=exc.__traceback__
                        while tb:
                            calls.append(tb.tb_frame.f_code.co_name)
                            tb=tb.tb_next
                        need(('recheck' if case=='changed' else 'survivor') in calls)
                failures.append('stopped')
                if case=='partial':need(str(exc)=='fixture')
            need(len(failures)==int(case!='positive'))
            need((src/retire.DB).read_bytes()==fixture)
            need((private/owner.COMPLETE).read_bytes()==raw)
            if case=='positive':
                need(transfer.state=='verified_both' and retirement.state=='verified_absent')
                need(not os.path.lexists(private/owner.SIDE) and not os.path.lexists(private/owner.FRAME))
                need((dst/retire.DB).read_bytes()==fixture and stat.S_IMODE((dst/retire.DB).stat().st_mode)==0o600)
            elif case in ('partial','replace'):
                expected=owner.FRAME if case=='partial' else owner.SIDE
                need(retirement.state=='partial' and retirement.remaining==(expected,))
                if case=='replace':need((private/owner.SIDE).read_bytes()==b'late')
                try:retirement.once(owner,handle,c,b,run_id,head,phase,post_closed=lambda:True)
                except RuntimeError as err:need(str(err)=='W4_OWNER_HOLD')
                else:raise AssertionError()
                need((private/expected).is_file())
            else:
                need(not retirement.unlinked and (private/owner.SIDE).read_bytes()==b'side')
                if case=='exists':need((dst/retire.DB).read_bytes()==b'existing')
                if case=='link':need((dst/retire.DB).is_symlink())
                if case in ('wrong_folder','mode','bad_exit','deadline'):need(not os.path.lexists(dst/retire.DB))
                if case in ('changed','survivor'):need(transfer.state=='verified_both' and handle.bound is not None)
        finally:
            for fd in reversed(fds):os.close(fd)
    need(not os.path.lexists(tmp) and signal.getitimer(signal.ITIMER_REAL)==(0.,0.))
    need(not Path('/proc/thread-self/children').read_bytes().strip())
def main():
    global owner,retire,lease,handover,stage
    need(sys.argv[1:]==['--empty-only'] and sys.platform=='linux' and os.geteuid()==65534)
    need(sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode and not sys.flags.optimize)
    need(dict(os.environ)=={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','HOME':'/nonexistent'})
    need(set(os.listdir(HERE))==set(PINS)|{'qualify.py'} and HERE==Path('/fixture'))
    for n,h in PINS.items():
        p=HERE/n
        need(p.is_file() and not p.is_symlink() and H(p.read_bytes())==h)
    os.umask(0o077)
    sys.path.append(str(HERE))
    import owner,retire,lease,handover
    for m in (owner,retire,lease,handover):need(Path(m.__file__)==HERE/(m.__name__+'.py'))
    os.chdir('/tmp')
    for case in ('positive','exists','link','mode','wrong_folder','bad_exit','changed','survivor','partial','replace','deadline'):run(case)
    print('W4_EMPTY POSIX_11_OK')
if __name__=='__main__':
    try:main()
    except BaseException:
        print('W4_EMPTY REFUSED '+stage)
        sys.exit(78)
