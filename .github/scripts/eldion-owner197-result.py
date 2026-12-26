"""Fixed numeric timing projection for the exact owner197-v2 completed inner."""
import json,math,os,re,stat,sys
from pathlib import Path
KEYS=('initial_snapshot','readback-preflight-0','forced-abort','baseline_history','readback-preflight-1',
      'forward','apply_history','readback-readback-0','undo','undo_history','readback-undo-readback-0','final-sessions')
OBSERVED=('readback:preflight','forced_abort_Z1979','baseline_history','readback:preflight','forward',
          'apply_history','readback:readback','undo','undo_history','readback:undo-readback')
def need(ok):
    if not ok:raise ValueError()
def private(path):
    info=path.lstat();need(path.is_absolute() and path.resolve()==path and stat.S_ISDIR(info.st_mode)
       and info.st_uid==os.geteuid() and stat.S_IMODE(info.st_mode)==0o700)
def pairs(rows):
    result={}
    for key,value in rows:need(key not in result);result[key]=value
    return result
def read_json(path,maximum):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as stream:
        info=os.fstat(stream.fileno());need(stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid()
          and stat.S_IMODE(info.st_mode)==0o600 and info.st_nlink==1 and 0<info.st_size<=maximum)
        raw=stream.read(maximum+1);need(len(raw)<=maximum)
    return json.loads(raw,object_pairs_hook=pairs)
def phase_seconds(value):
    need(type(value) is dict and set(value)==set(KEYS))
    need(all(type(value[k]) in (int,float) and math.isfinite(value[k]) and 0<=value[k]<=840 for k in KEYS))
    return {k:value[k] for k in KEYS}
def project(value):
    need(type(value) is dict and set(value)=={'phase','observed','masterClosed','elapsedSeconds','phaseSeconds','parentCleanupRequired'})
    need(value['phase']=='complete' and value['masterClosed'] is True and value['parentCleanupRequired'] is True)
    need(type(value['observed']) is list and value['observed']==list(OBSERVED))
    elapsed=value['elapsedSeconds'];need(type(elapsed) in (int,float) and math.isfinite(elapsed) and 0<=elapsed<=840)
    result=phase_seconds(value['phaseSeconds']);need(sum(result.values())<=elapsed+.001)
    return {'phaseSeconds':result}
def receipt(value):
    need(type(value) is dict and set(value)=={'phaseSeconds'})
    return {'phaseSeconds':phase_seconds(value['phaseSeconds'])}
def read_receipt(path):return receipt(read_json(path,4096))
def public_line(value):
    value=receipt(value)
    return 'OWNER197_PHASE_SECONDS '+json.dumps(value['phaseSeconds'],separators=(',',':'),allow_nan=False)
def capture(root,destination):
    root=Path(root);private(root)
    dirs=[p for p in root.iterdir() if re.fullmatch(r'owner197-v2\.[A-Za-z0-9]{8}',p.name)]
    need(len(dirs)==1);private(dirs[0]);value=project(read_json(dirs[0]/'protocol.json',8192))
    destination=Path(destination);private(destination.parent)
    raw=(json.dumps(value,separators=(',',':'),allow_nan=False)+'\n').encode();need(len(raw)<=4096)
    fd=os.open(destination,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as stream:stream.write(raw);stream.flush();os.fsync(stream.fileno())
if __name__=='__main__':
    try:
        need(len(sys.argv)==4 and sys.argv[1]=='--capture');capture(*sys.argv[2:])
        print('OWNER197_TIMING_INPUT_VERIFIED')
    except BaseException:
        print('OWNER197_TIMING_REFUSED',file=sys.stderr);raise SystemExit(1) from None
