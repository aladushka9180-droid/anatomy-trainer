"""Fixed read-only metadata gate. No SQL/payload or credential lookup."""
import json
import os
import re
import stat
import sys
from datetime import datetime
from pathlib import Path
import urllib.error
import urllib.request

PARENT='7ef46cdd9288a91749aa45d88782647ae367a558'
SOURCE='c188090c835e7378616023686e1470155942ec49'
TREE='49798c1463b78da355f0048a605df09bf3e1d21f'
FILES={'minuta-online-booking/recovery/message-support-lifecycle-candidate.sql': '6a034ce3de02599fcc5124df5e7ae647f7253060', 'minuta-online-booking/recovery/message-support-lifecycle-rollback.sql': 'ae2ea35373c8dbcb4af0cfe56f6de47b56224729', 'minuta-online-booking/recovery/message-support-lifecycle-inspect.sql': 'a9b6afe3135385d21b84f38c47c1798c6f66068d', 'minuta-online-booking/recovery/message-support-lifecycle-rehearse.psql': '49b66d022855579b84e841f95796d39d6a8dd06f'}

def record_budget(head,run,started):
    # Conservative run-start deadline: no extension of the existing 25-minute job.
    deadline=datetime.fromisoformat(started.replace('Z','+00:00')).timestamp()+1500
    record={'head':head,'run':run,'attempt':1,'deadline':deadline}
    path=Path(os.environ['RUNNER_TEMP'])/('messages-budget-'+run+'-1.json')
    if path.exists() or path.is_symlink():
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
        with os.fdopen(fd,'rb') as stream:
            info=os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.geteuid() or stat.S_IMODE(info.st_mode)!=0o600 or json.load(stream)!=record:raise RuntimeError()
    else:
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'w',encoding='utf-8') as stream:
            json.dump(record,stream);stream.flush();os.fsync(stream.fileno())

def main():
    token=os.environ.pop('MESSAGES_METADATA_TOKEN','')
    if not token or len(sys.argv)!=1 or os.environ.get('GITHUB_REPOSITORY')!='aladushka9180-droid/anatomy-trainer' or os.environ.get('GITHUB_REF')!='refs/heads/main' or os.environ.get('GITHUB_EVENT_NAME')!='push' or os.environ.get('GITHUB_RUN_ATTEMPT')!='1':
        raise RuntimeError()
    head=os.environ.get('GITHUB_SHA','')
    run=os.environ.get('GITHUB_RUN_ID','')
    if not re.fullmatch('[0-9a-f]{40}',head) or not re.fullmatch('[1-9][0-9]*',run):raise RuntimeError()
    allowed={'git/ref/heads/main','git/commits/'+head,'git/commits/'+SOURCE,'git/trees/'+TREE+'?recursive=1','pulls/214','actions/runs/'+run}
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*_):return None
    opener=urllib.request.build_opener(NoRedirect)
    def get(path):
        if path not in allowed:raise RuntimeError()
        request=urllib.request.Request('https://api.github.com/repos/aladushka9180-droid/anatomy-trainer/'+path,headers={'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','User-Agent':'Eldion-messages-fixed-metadata','X-GitHub-Api-Version':'2022-11-28'})
        with opener.open(request,timeout=30) as response:
            if response.status!=200:raise RuntimeError()
            return json.load(response)
    if get('git/ref/heads/main')['object']['sha']!=head:raise RuntimeError()
    if [p['sha'] for p in get('git/commits/'+head)['parents']]!=[PARENT]:raise RuntimeError()
    # PR closed/changed, 403 or missing immutable source refuses BEFORE backup.
    pr=get('pulls/214')
    if pr['state']!='open' or pr.get('merged') or pr['head']['sha']!=SOURCE or pr['base']['ref']!='main' or any(pr[side]['repo']['full_name']!='aladushka9180-droid/anatomy-trainer' for side in ('base','head')):raise RuntimeError()
    if get('git/commits/'+SOURCE)['tree']['sha']!=TREE:raise RuntimeError()
    tree=get('git/trees/'+TREE+'?recursive=1')
    if tree.get('truncated') is not False:raise RuntimeError()
    indexed={row['path']:row for row in tree['tree']}
    if any(indexed.get(path,{}).get('sha')!=pin or indexed[path].get('type')!='blob' or indexed[path].get('mode')!='100644' for path,pin in FILES.items()):raise RuntimeError()
    observed=get('actions/runs/'+run)
    if observed['head_sha']!=head or observed['head_branch']!='main' or observed['event']!='push' or observed['run_attempt']!=1 or observed['status']!='in_progress' or observed['path']!='.github/workflows/eldion-full-recovery-check.yml':raise RuntimeError()
    record_budget(head,run,observed['run_started_at'])
    print('MESSAGES_METADATA_OK')

if __name__=='__main__':
    try:main()
    except BaseException:
        print('MESSAGES_METADATA_REFUSED',file=sys.stderr)
        raise SystemExit(1) from None
