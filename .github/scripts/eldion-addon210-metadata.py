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

PARENT='d719ae9457a40c9cc810518941de8eeb24f45564'
SOURCE='24b6114550c08b0e699aaa764e7b5c57da5a69b2'
TREE='c4fa6d4dff93ad2800209acf41c30a659f4bea1e'
FILES={'minuta-online-booking/addon-slot-fix/preflight.sql': '5c3bfbc4afd1333d1464856571c209db3b551409', 'minuta-online-booking/addon-slot-fix/apply.sql': 'ace771b46c0c01c2e75fcf4aa95540674be3ee48', 'minuta-online-booking/addon-slot-fix/readback.sql': 'd703757727aa662528d54af6ca8b3ed6a56249a9', 'minuta-online-booking/addon-slot-fix/undo.sql': 'a67774212c0e97c5aa00f04e06638c580518972e'}

def record_budget(head,run,started):
    # Fixed 30-minute Addon210 budget from run start; both gates share this deadline.
    deadline=datetime.fromisoformat(started.replace('Z','+00:00')).timestamp()+1800
    record={'head':head,'run':run,'attempt':1,'deadline':deadline}
    path=Path(os.environ['RUNNER_TEMP'])/('addon210-budget-'+run+'-1.json')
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
    token=os.environ.pop('ADDON210_METADATA_TOKEN','')
    if not token or len(sys.argv)!=1 or os.environ.get('GITHUB_REPOSITORY')!='aladushka9180-droid/anatomy-trainer' or os.environ.get('GITHUB_REF')!='refs/heads/main' or os.environ.get('GITHUB_EVENT_NAME')!='push' or os.environ.get('GITHUB_RUN_ATTEMPT')!='1':
        raise RuntimeError()
    head=os.environ.get('GITHUB_SHA','')
    run=os.environ.get('GITHUB_RUN_ID','')
    if not re.fullmatch('[0-9a-f]{40}',head) or not re.fullmatch('[1-9][0-9]*',run):raise RuntimeError()
    allowed={'git/ref/heads/main','git/commits/'+head,'git/commits/'+SOURCE,'git/trees/'+TREE+'?recursive=1','pulls/210','actions/runs/'+run}
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*_):return None
    opener=urllib.request.build_opener(NoRedirect)
    def get(path):
        if path not in allowed:raise RuntimeError()
        request=urllib.request.Request('https://api.github.com/repos/aladushka9180-droid/anatomy-trainer/'+path,headers={'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','User-Agent':'Eldion-addon210-fixed-metadata','X-GitHub-Api-Version':'2022-11-28'})
        with opener.open(request,timeout=30) as response:
            if response.status!=200:raise RuntimeError()
            return json.load(response)
    if get('git/ref/heads/main')['object']['sha']!=head:raise RuntimeError()
    if [p['sha'] for p in get('git/commits/'+head)['parents']]!=[PARENT]:raise RuntimeError()
    # PR closed/changed, 403 or missing immutable source refuses BEFORE backup.
    pr=get('pulls/210')
    if pr['state']!='open' or pr.get('merged') or pr['head']['sha']!=SOURCE or pr['base']['ref']!='main' or any(pr[side]['repo']['full_name']!='aladushka9180-droid/anatomy-trainer' for side in ('base','head')):raise RuntimeError()
    if get('git/commits/'+SOURCE)['tree']['sha']!=TREE:raise RuntimeError()
    tree=get('git/trees/'+TREE+'?recursive=1')
    if tree.get('truncated') is not False:raise RuntimeError()
    indexed={row['path']:row for row in tree['tree']}
    if any(indexed.get(path,{}).get('sha')!=pin or indexed[path].get('type')!='blob' or indexed[path].get('mode')!='100644' for path,pin in FILES.items()):raise RuntimeError()
    observed=get('actions/runs/'+run)
    if observed['head_sha']!=head or observed['head_branch']!='main' or observed['event']!='push' or observed['run_attempt']!=1 or observed['status']!='in_progress' or observed['path']!='.github/workflows/eldion-full-recovery-check.yml':raise RuntimeError()
    record_budget(head,run,observed['run_started_at'])
    print('ADDON210_METADATA_OK')

if __name__=='__main__':
    try:main()
    except BaseException:
        print('ADDON210_METADATA_REFUSED',file=sys.stderr)
        raise SystemExit(1) from None
