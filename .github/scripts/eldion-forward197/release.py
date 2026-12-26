"""One authorized owner197 forward only. No retries. No rollback or visit calls."""
import ast,base64,hashlib,json,os,re,subprocess,sys
from pathlib import Path
from urllib.parse import urlsplit,unquote
PARENT='1b7c655c26b71c12e93258aa4e72bedbda21d4eb'
BASE='dbe58193b723fce1211390fd41ac98f1af747252'
WF='.github/workflows/eldion-series197-release.yml'
REF='cawexmmrqjvothcbgjxr'
ROOT=Path('.github/scripts/eldion-forward197')
GUARD='minuta-online-booking/scripts/production-db-target-guard.mjs'
SOURCE='.github/workflows/eldion-full-recovery-check.yml'
SETTINGS='.github/scripts/eldion-series197-rehearsal.sh'
INPUTS='.github/scripts/eldion-owner197-inputs.py'
FORWARD='886486f645d87e0ae36ac1d86750c7a7fa1b776e8d60d8542205483734c1242e'
EVIDENCE='6a52ac2af6573996ac085d9f996664b4951acb07bb0aee873b547bf402e8375d'
CLEAN={'PATH':'/usr/bin:/bin','HOME':'/nonexistent','LANG':'C.UTF-8','LC_ALL':'C.UTF-8'}
STAGE='start'
OUTCOME='not_sent'
def need(x):
    if not x:raise ValueError()
def sha(b):return hashlib.sha256(b).hexdigest()
def command(args,*,data=b'',env=None,limit=30,quiet=True):
    p=subprocess.run(args,input=data,capture_output=True,env=env or CLEAN,timeout=limit,close_fds=True)
    need(p.returncode==0 and (not quiet or not p.stderr))
    return p.stdout
def git(*a):return command(['git',*a],limit=10)
def unique(pairs):
    out=dict(pairs);need(len(out)==len(pairs));return out
def unpack(b):return json.loads(b.decode('utf8'),object_pairs_hook=unique)
def extract(b,a,z):
    need(b.count(a)==1)
    rest=b.split(a)[1];need(z in rest)
    return rest.split(z)[0]+b'\n'
def queries(w,q,evidence):
    def proj(begin,end):
        rows=extract(w,begin,end).splitlines(keepends=True)
        need(all(row.startswith(b' '*10) for row in rows))
        return b''.join(row[10:] for row in rows)
    result={'access':proj(b"""cat > "$RUNNER_TEMP/roles.sql" <<'ROLES'\n""",b'\n          ROLES\n'),
            'rights':proj(b"""cat > v204-rights.sql <<'SQL'\n""",b'\n          SQL\n'),
            'settings':extract(q,b"cat <<'SETTINGS197'\n",b'\nSETTINGS197\n')}
    for name,v in result.items():
        pin=evidence['projections'][name]
        need(sha(v)==pin['sha256'] and pin['bytes']==len(v))
    return result
def inputs(b,evidence):
    data=[ast.literal_eval(x.value) for x in ast.parse(b).body if isinstance(x,ast.Assign) and isinstance(x.targets[0],ast.Name) and x.targets[0].id=='DATA']
    need(len(data)==1 and len(data[0])==10)
    files=evidence['files'];need(set(files)=={'preflight.sql','forward.sql','readback.sql'} and files['forward.sql']==FORWARD)
    result={}
    for n,pin in files.items():
        raw,actual=data[0][n];wire=base64.b64decode(raw,validate=True)
        need(sha(wire)==pin==actual and b'\x00' not in wire and b'\r' not in wire)
        result[n]=wire
    return result
def connector(url):
    need(url and not any(c in url for c in '\n\r\0'))
    parsed=command(['/usr/local/bin/node',GUARD,'--session-url'],env={**CLEAN,'SUPABASE_DB_URL':url,'MINUTA_PRODUCTION_PROJECT_REF':REF},limit=8)
    u=urlsplit(parsed.decode('utf8'))
    need(u.scheme in ('postgresql','postgres') and unquote(u.path)=='/postgres' and u.port==5432 and not u.fragment and u.query in ('','sslmode=require'))
    user=unquote(u.username,errors='strict');pwd=unquote(u.password,errors='strict')
    need(pwd and not any(c in pwd for c in '\n\r\0'))
    need((u.hostname=='db.'+REF+'.supabase.co' and user=='postgres') or
         (re.fullmatch(r'[a-z0-9-]+\.pooler\.supabase\.com',u.hostname) and user=='postgres.'+REF))
    return {**CLEAN,'PGHOST':u.hostname,'PGPORT':'5432','PGDATABASE':'postgres','PGUSER':user,
            'PGPASSWORD':pwd,'PGCLIENTENCODING':'UTF8','PGSSLMODE':'require','PGCONNECT_TIMEOUT':'8',
            'PGAPPNAME':'eldion-owner197-release','PGPASSFILE':'/dev/null'}
def sql(session,b,write=False):
    if write:need(sha(b)==FORWARD)
    opts='-c default_transaction_read_only='+('off' if write else 'on')+' -c lock_timeout=2s -c statement_timeout=45s -c idle_in_transaction_session_timeout=60s'
    return command(['/usr/bin/psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-f','-'],
                   data=b,env={**session,'PGOPTIONS':opts},limit=65 if write else 50)
def group(a):
    need(type(a) is list)
    return sorted(json.dumps(x,sort_keys=True,ensure_ascii=True,separators=(',',':')) for x in a)
def parity(src,live,post=False):
    need(set(src)==set(live)=={'access','rights','settings'})
    for bag in (src,live):
        need(all(type(b) is bytes and 0<len(b)<=8388608 and b.endswith(b'\n') and b.count(b'\n')==1 for b in bag.values()))
        need(re.fullmatch(rb'[tf](\|[tf]){6}\n',bag['rights']))
        x=unpack(bag['settings']);need(set(x)=={'settings','public'} and type(x['public']) is dict and type(x['settings']) is list)
    need(src['rights']==live['rights'] and src['settings']==live['settings'])
    a=unpack(src['access']);b=unpack(live['access'])
    need(set(a)==set(b)=={'roles','memberships','db','defaults','relations','routines'})
    need(a['db']==b['db'] and a['db'][0]=='postgres')
    for name in ('roles','memberships','defaults','relations','routines'):
        v=a[name];w=b[name]
        need(type(v) is list and type(w) is list and v)
        if post and name=='routines':
            added={'minuta_series_slot_valid','minuta_provider_series_context','get_provider_series_slots','create_provider_series_plan'}
            def ident(row):return row[0].split('(')[0].removeprefix('public.')
            need(not any(ident(row) in added for row in v))
            extra=[row for row in w if ident(row) in added]
            need(len(extra)==4 and {ident(row) for row in extra}==added and all(row[1]=='postgres' for row in extra))
            w=[row for row in w if ident(row) not in added]
        need(group(v)==group(w))
# Journal is observed only. This reviewed forward itself has no migration-table write.
# The run ID, immutable SHA and explicit readback form the separate release record.
PROFILE=b"""begin read only;
set local role postgres;
set local row_security=off;
set local search_path=pg_catalog;
set local timezone='UTC';
set local datestyle='ISO, MDY';
set local intervalstyle='postgres';
set local extra_float_digits=3;
set local bytea_output='hex';
select current_database()='postgres' and session_user='postgres' and current_user='postgres'
 and not pg_is_in_recovery() and current_setting('server_version_num')='170006'
 and current_setting('transaction_read_only')='on'
 and not exists(select 1 from supabase_migrations.schema_migrations m
 where coalesce(m.name,'') ~* 'provider_series_plan|provider_series_slots'
 or array_to_string(m.statements,' ') ~* 'create_provider_series_plan|get_provider_series_slots'),
 encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by m.version)::text,'UTF8')),'hex')
 from supabase_migrations.schema_migrations m;
"""
def evidence_query(b):
    need(b.strip().endswith(b';') and not re.search(rb'(?im)^\s*\\',b))
    return PROFILE+b+b'\nrollback;\n'
def readback(raw):
    m=re.fullmatch(rb't\|([a-f0-9]{64})\nt\|t\|([a-f0-9]{64})\n',raw)
    need(m);return m.groups()
def fresh(ev,now):
    from datetime import datetime,timedelta
    created=datetime.fromisoformat(ev['created'].replace('Z','+00:00'))
    end=datetime.fromisoformat(ev['evidenceDeadline'])
    need(end==created+timedelta(seconds=7200) and created<=now and now+timedelta(seconds=70)<end)
def apply_once(run,src,projections,items,authorize,claim):
    global OUTCOME,STAGE
    need(OUTCOME=='not_sent')
    STAGE='compare_initial_access'
    parity(src,{k:run(v) for k,v in projections.items()})
    STAGE='metadata_recheck'
    authorize()
    STAGE='preflight'
    old=readback(run(evidence_query(items['preflight.sql'])))
    need(sha(items['forward.sql'])==FORWARD)
    STAGE='claim'
    claim()
    STAGE='single_forward'
    OUTCOME='unknown_do_not_replay'
    out=run(items['forward.sql'],True)
    need(out==b'')
    OUTCOME='returned_check_state'
    STAGE='external_postflight'
    need(readback(run(evidence_query(items['readback.sql'])))==old)
    STAGE='compare_final_access'
    parity(src,{k:run(v) for k,v in projections.items()},post=True)
    STAGE='complete'
    OUTCOME='verified_once'
def main():
    global STAGE
    import resource
    os.umask(0o077);resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    need(len(sys.argv)==1 and sys.flags.isolated and sys.flags.no_site and __debug__)
    token=os.environ.pop('OWNER_METADATA_TOKEN')
    password=os.environ.pop('OWNER_ENCRYPTION_PASSWORD').encode()
    url=os.environ.pop('SUPABASE_DB_URL')
    need(token and password and url)
    e=(ROOT/'evidence.json').read_bytes();need(sha(e)==EVIDENCE);ev=unpack(e)
    def api_raw(path):
        need(path and not path.startswith(('/','-')) and ':' not in path and ('..' not in path or path=='compare/'+PARENT+'...'+head))
        return command(['gh','api','--hostname','github.com','repos/aladushka9180-droid/anatomy-trainer/'+path],
                       env={**CLEAN,'GH_TOKEN':token,'GH_PROMPT_DISABLED':'1'},limit=45)
    def api(path):return unpack(api_raw(path))
    head=os.environ['GITHUB_SHA'];need(re.fullmatch('[a-f0-9]{40}',head))
    changed=sorted([WF]+[str(ROOT/n) for n in ['release.py','gate.py','vault.py','evidence.json']])
    need(git('rev-list','--parents','-n','1','HEAD').decode().strip()==head+' '+PARENT)
    need(git('diff','--no-renames','--name-status',PARENT,head).decode().splitlines()==['A\t'+s for s in changed])
    for p in changed:
        need(not Path(p).is_symlink() and Path(p).read_bytes()==git('show',head+':'+p))
    need(ev['originalHead']==BASE and ev['parentForReview']==PARENT)
    STAGE='checked_metadata'
    sys.path.insert(0,str(ROOT.resolve()))
    import gate,vault
    def authorize():
        res=gate.verify(api,head,ev,changed,PARENT,WF)
        need(res is True)
    authorize()
    STAGE='reviewed_files'
    raw={}
    for p,oid in ev['sourceBlobs'].items():
        # The current checkout has a different recovery workflow. Only fetch the frozen blob.
        if p==SOURCE:
            obj=api('git/blobs/'+oid);need(obj['encoding']=='base64' and obj['sha']==oid)
            val=base64.b64decode(obj['content'])
        else:
            need(git('rev-parse','HEAD:'+p).decode().strip()==oid)
            val=Path(p).read_bytes()
        need(hashlib.sha1(b'blob '+str(len(val)).encode()+b'\0'+val).hexdigest()==oid)
        raw[p]=val
    need(sha(raw[GUARD])=='3a3da68b67cc6db3245b36b08c5b2367b127611f27300accd3722d2d7744296d')
    projections=queries(raw[SOURCE],raw[SETTINGS],ev)
    items=inputs(raw[INPUTS],ev)
    STAGE='encrypted_reference'
    data=api_raw('actions/artifacts/17930564231/zip')
    need(len(data)==ev['artifact']['size_in_bytes'] and 'sha256:'+sha(data)==ev['artifact']['digest'])
    src=vault.reference(data,password,ev)
    del data,password
    STAGE='target'
    env=connector(url)
    def reserve():
        from datetime import datetime,timezone
        fresh(ev,datetime.now(timezone.utc))
        name=Path(os.environ['RUNNER_TEMP'])/'owner197-claimed'
        with name.open('xb') as f:
            f.write((head+'\n').encode());f.flush();os.fsync(f.fileno())
        fresh(ev,datetime.now(timezone.utc))
        print('OWNER197_SINGLE_ATTEMPT_RESERVED',flush=True)
    apply_once(lambda b,write=False:sql(env,b,write),src,projections,items,authorize,reserve)
if __name__=='__main__':
    try:
        main()
        print('OWNER197_FORWARD_AND_READBACK_VERIFIED')
    except BaseException:
        print('OWNER197_STOP phase='+STAGE+' outcome='+OUTCOME,flush=True)
        raise SystemExit(1) from None

