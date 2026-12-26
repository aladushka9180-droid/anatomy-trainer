"""Finite projection of one failed pinned addon210 psql command. No SQL executes."""
import json,os,re,stat,sys
from pathlib import Path

PROTOCOL='addon210-sql-diagnostic-v1'
FILES={'restore_psql':('restore.psql',117),'measure_sql':('measure.sql',45),
       'preflight_sql':('preflight.sql',34),'apply_sql':('apply.sql',45),
       'readback_sql':('readback.sql',34),'undo_sql':('undo.sql',37)}
PHASES=('baseline','fixed','replay','undone','reapplied')
STATES=frozenset({'22012','22023','42501','42703','42704','42804','42846','42883','42P01','42601','25P02','55000','57014','55P03','40P01','P0001','XX000'})
PRIVATE_FLAGS=('privateSchemaOwnerEqual','privateSchemaUsageEqual','privateSchemaCreateEqual','privateSchemaACLEqual','privateFunctionOwnerEqual','privateFunctionACLEqual')

def need(ok):
    if not ok:raise ValueError()

def unknown(branch='unknown',last='UNKNOWN'):
    need(branch in {'native','portable','unknown'} and last in set(PHASES)|{'START','final_undo','UNKNOWN'})
    return {'protocol':PROTOCOL,'kind':'unknown','stage':'addon210-sql','restoreBranch':branch,
      'lastConfirmedPhase':last,'file':'unknown','line':0,'sqlstate':'UNKNOWN',
      'privateSchemaCoveredBySourceInventory':False,'privateFunctionCoveredBySourceInventory':False,
      **{k:'UNKNOWN' for k in PRIVATE_FLAGS}}

def stdout_prefix(raw):
    need(type(raw) is bytes and len(raw)<=65536 and (not raw or raw.endswith(b'\n')) and b'\r' not in raw and b'\0' not in raw)
    complete=[];handled=[];pending=None;reference=False;count=None;final=False
    for line in raw.splitlines():
        need(not final)
        # Only fixed SELECT assertions and psql timing syntax; values never emitted.
        if line==b'1' or line in (b'Timing is on.',b'Timing is off.'):continue
        if re.fullmatch(rb'Time: [0-9]{1,8}(?:\.[0-9]{1,3})? ms(?: \([0-9]{2,3}:[0-9]{2}(?:\.[0-9]{1,3})?\))?',line):continue
        m=re.fullmatch(rb'ADDON210 (baseline|undone) error 57014 budget_ms=3000',line)
        if m:
            phase=m[1].decode();need(len(complete)<5 and phase==PHASES[len(complete)] and pending is None)
            pending=phase;handled.append(phase);reference=False;continue
        if line==b'ADDON210 legacy_reference_only budget_ms=30000':
            need(pending is not None and not reference);reference=True;continue
        m=re.fullmatch(rb'ADDON210 (baseline|fixed|replay|undone|reapplied) slots ([1-9][0-9]{0,9}) anon_checked admin_restored rows_and_queues_unchanged',line)
        if m:
            phase=m[1].decode();n=int(m[2]);need(len(complete)<5 and phase==PHASES[len(complete)] and (pending is None or reference))
            need(count is None or count==n);count=n;complete.append(phase);pending=None;reference=False;continue
        if line==b'ADDON210_FINAL_UNDO_OK':
            need(complete==list(PHASES) and pending is None);final=True;continue
        raise ValueError()
    return ('final_undo' if final else complete[-1] if complete else 'START'),handled

def stderr_records(raw):
    need(type(raw) is bytes and 0<len(raw)<=65536 and raw.endswith(b'\n') and b'\0' not in raw)
    by_name={name:(key,maxline) for key,(name,maxline) in FILES.items()};errors=[];notices=0
    for row in raw.splitlines():
        m=re.fullmatch(rb'psql:/tmp/addon210-public3/([a-z.]+):([1-9][0-9]{0,2}): (ERROR|FATAL|PANIC|NOTICE):[ ]+([^\r\n]*)',row)
        need(m is not None)
        filename=m[1].decode('ascii');need(filename in by_name);file_id,limit=by_name[filename]
        line=int(m[2]);need(1<=line<=limit)
        if m[3]==b'NOTICE':
            notices+=1;need(notices<=11)
            label={'preflight_sql':b'preflight','apply_sql':b'apply','readback_sql':b'readback','undo_sql':b'undo'}.get(file_id)
            # Accept only SQLSTATE-only NOTICE or the exact fixed source notice shape.
            need(label is not None and (m[4]==b'00000' or re.fullmatch(rb'offer slots '+label+rb' OK definition=[0-9a-f]{64} metadata=[0-9a-f]{64} acl=[0-9a-f]{64}',m[4])))
            continue
        need(re.fullmatch(rb'[0-9A-Z]{5}',m[4]) is not None)
        code=m[4].decode();need(code in STATES);errors.append((file_id,line,code));need(len(errors)<=3)
    return errors

def diagnose(rc,out,err,branch):
    result=unknown(branch)
    try:last,handled=stdout_prefix(out)
    except Exception:return result
    result=unknown(branch,last)
    if rc!='3':return result
    try:
        records=stderr_records(err)
        # Match only the two expressly tolerated first-query timeouts, never guess
        # which arbitrary error was terminal. Their line18 pin is source-derived.
        for _ in handled:
            need(records and records[0]==('measure_sql',18,'57014'));records.pop(0)
        need(len(records)==1)
        file_id,line,code=records[0]
        result.update(kind='bounded_psql_error',file=file_id,line=line,sqlstate=code)
        return validate(result)
    except Exception:return unknown(branch,last)

def validate(value):
    template=unknown();need(type(value) is dict and set(value)==set(template))
    need(value['protocol']==PROTOCOL and value['stage']=='addon210-sql')
    need(value['restoreBranch'] in {'native','portable','unknown'})
    need(value['lastConfirmedPhase'] in set(PHASES)|{'START','final_undo','UNKNOWN'})
    need(value['privateSchemaCoveredBySourceInventory'] is False and value['privateFunctionCoveredBySourceInventory'] is False)
    need(all(value[k]=='UNKNOWN' for k in PRIVATE_FLAGS))
    need(type(value['line']) is int)
    if value['kind']=='bounded_psql_error':
        need(value['file'] in FILES and 1<=value['line']<=FILES[value['file']][1] and value['sqlstate'] in STATES)
    else:need(value['kind']=='unknown' and value['file']=='unknown' and value['line']==0 and value['sqlstate']=='UNKNOWN')
    return value

def public_line(value):
    value=validate(value)
    return ('ADDON210_SQL_DIAG stage=addon210-sql kind='+value['kind']+' restore='+value['restoreBranch']+
      ' last='+value['lastConfirmedPhase']+' file='+value['file']+' line='+str(value['line'])+' sqlstate='+value['sqlstate']+
      ' private_schema_owner=UNKNOWN private_schema_usage=UNKNOWN private_schema_create=UNKNOWN private_schema_acl=UNKNOWN private_function_owner=UNKNOWN private_function_acl=UNKNOWN')

def read_private(path,maximum):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as stream:
        info=os.fstat(stream.fileno())
        need(stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid() and stat.S_IMODE(info.st_mode)==0o600 and info.st_size<=maximum)
        raw=stream.read(maximum+1);need(len(raw)<=maximum);return raw

def branch_file(path):
    try:raw=read_private(path,16)
    except Exception:return 'unknown'
    return {b'native\n':'native',b'portable\n':'portable'}.get(raw,'unknown')

def read_receipt(path):
    def pairs(rows):
        result={}
        for key,value in rows:need(key not in result);result[key]=value
        return result
    return validate(json.loads(read_private(path,2048),object_pairs_hook=pairs))

def capture(rc,outpath,errpath,branchpath,destination):
    branch=branch_file(branchpath)
    try:result=diagnose(rc,read_private(outpath,65536),read_private(errpath,65536),branch)
    except Exception:result=unknown(branch)
    encoded=(json.dumps(result,separators=(',',':'))+'\n').encode();need(len(encoded)<=2048)
    root=Path(destination).parent;info=root.lstat()
    need(root.is_absolute() and root.resolve()==root and stat.S_ISDIR(info.st_mode) and info.st_uid==os.geteuid() and stat.S_IMODE(info.st_mode)==0o700)
    fd=os.open(destination,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as stream:stream.write(encoded);stream.flush();os.fsync(stream.fileno())

if __name__=='__main__':
    try:
        need(len(sys.argv)==7 and sys.argv[1]=='--capture')
        capture(*sys.argv[2:])
    except BaseException:
        print('ADDON210_SQL_DIAGNOSTIC_REFUSED',file=sys.stderr);raise SystemExit(1) from None
