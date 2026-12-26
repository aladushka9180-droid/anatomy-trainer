"""Finite metadata-only production197 gate. Injected transport; no I/O/secrets."""
import datetime
import hashlib
import json
import os
import re
import sys

SLUG='aladushka9180-droid/anatomy-trainer'
OWNER='aladushka9180-droid'
PARENT='1b7c655c26b71c12e93258aa4e72bedbda21d4eb'
WORKFLOW='.github/workflows/eldion-series197-release.yml'
FULL='.github/workflows/eldion-full-recovery-check.yml'
OLD_HEAD='21c01eadd6bec0822570c9330659d95d853703cb'
FROZEN_SHA='6a52ac2af6573996ac085d9f996664b4951acb07bb0aee873b547bf402e8375d'
# Frozen public evidence literal is appended by local preparation only.
FROZEN_JSON = '{\n  "eligibility": "metadata_only_no_admission",\n  "parentForReview": "1b7c655c26b71c12e93258aa4e72bedbda21d4eb",\n  "originalHead": "dbe58193b723fce1211390fd41ac98f1af747252",\n  "source": "0c11054c3dfad4b0ece92b011cc7d31b82ebc66e",\n  "sourceTree": "15a919c6ac52866b208a74bfb470088464422eaa",\n  "pr": 197,\n  "checks": [\n    [\n      160573042168,\n      "smoke"\n    ],\n    [\n      160573042202,\n      "loyalty-soft-ui"\n    ],\n    [\n      160573059493,\n      "browser"\n    ],\n    [\n      160573059613,\n      "loyalty-soft-ui"\n    ],\n    [\n      160573059654,\n      "session-editor-ui"\n    ],\n    [\n      160573059682,\n      "regression"\n    ],\n    [\n      160573059722,\n      "native"\n    ],\n    [\n      160573059766,\n      "native-postgres"\n    ],\n    [\n      160573059786,\n      "recovery"\n    ],\n    [\n      160573059831,\n      "smoke"\n    ],\n    [\n      160573059857,\n      "focused"\n    ],\n    [\n      160573060019,\n      "browser"\n    ],\n    [\n      160573060102,\n      "controllers"\n    ],\n    [\n      160573060454,\n      "widget_browser"\n    ],\n    [\n      160573060690,\n      "browser"\n    ],\n    [\n      160573172922,\n      "acquisition_integration"\n    ],\n    [\n      160573203982,\n      "header-states (tools)"\n    ],\n    [\n      160573204309,\n      "layout-regressions"\n    ],\n    [\n      160573204330,\n      "header-states (geometry)"\n    ],\n    [\n      160573204347,\n      "card-regressions"\n    ],\n    [\n      160573204358,\n      "header-states (appearance)"\n    ],\n    [\n      160578555205,\n      "card-states"\n    ]\n  ],\n  "actor": "aladushka9180-droid",\n  "run": 51998002409,\n  "job": 160771276675,\n  "created": "2026-12-26T19:35:33Z",\n  "evidenceDeadline": "2026-12-26T21:35:33+00:00",\n  "steps": [\n    [\n      1,\n      "Set up job",\n      "success"\n    ],\n    [\n      2,\n      "Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09",\n      "success"\n    ],\n    [\n      3,\n      "Verify PR119 metadata access before creating the checkpoint",\n      "skipped"\n    ],\n    [\n      4,\n      "Verify PR194 metadata access before creating the checkpoint",\n      "skipped"\n    ],\n    [\n      5,\n      "Verify PR196 metadata access before creating the checkpoint",\n      "skipped"\n    ],\n    [\n      6,\n      "Owner197-v2 source gate before checkpoint",\n      "success"\n    ],\n    [\n      7,\n      "Prepare pinned verification and isolated restore tools",\n      "success"\n    ],\n    [\n      8,\n      "Read and encrypt source database, settings, grants and six files",\n      "success"\n    ],\n    [\n      9,\n      "Restore isolated database, Auth, REST and Storage from encrypted files",\n      "success"\n    ],\n    [\n      10,\n      "Store only encrypted recovery files and checksums",\n      "success"\n    ],\n    [\n      11,\n      "Rehearse v202 with restored permissions and v203 on the encrypted checkpoint",\n      "skipped"\n    ],\n    [\n      12,\n      "Stage the offline v204 migration",\n      "skipped"\n    ],\n    [\n      13,\n      "Stage the v204 rollback and synthetic tests",\n      "skipped"\n    ],\n    [\n      14,\n      "Rehearse v204 once on an offline clone with verified permissions",\n      "skipped"\n    ],\n    [\n      15,\n      "Reuse the exact verified encrypted snapshot for synthetic diagnostics",\n      "skipped"\n    ],\n    [\n      16,\n      "Verify the exact offline SQL bundle for PR 165",\n      "skipped"\n    ],\n    [\n      17,\n      "Rehearse pinned v207 to v209 on the isolated ACL clone",\n      "skipped"\n    ],\n    [\n      18,\n      "Test report receipts on the same fresh isolated ACL clone",\n      "skipped"\n    ],\n    [\n      19,\n      "Rehearse pinned payment audit fixes on the fresh isolated ACL clone",\n      "skipped"\n    ],\n    [\n      20,\n      "Run supabase/setup-cli@3c2f5e2ae34c34e428e8e206e2c4d21fa2d20fbf",\n      "skipped"\n    ],\n    [\n      21,\n      "Apply pinned payment audit migration to production and deploy only yookassa-refund",\n      "skipped"\n    ],\n    [\n      22,\n      "Prepare pinned offline visit changes from the reviewed candidate",\n      "skipped"\n    ],\n    [\n      23,\n      "Prepare pinned offline acl.sql",\n      "skipped"\n    ],\n    [\n      24,\n      "Prepare pinned offline catalog.sql",\n      "skipped"\n    ],\n    [\n      25,\n      "Prepare pinned offline legacy.sql",\n      "skipped"\n    ],\n    [\n      26,\n      "Prepare pinned offline cases.sql",\n      "skipped"\n    ],\n    [\n      27,\n      "Rehearse pinned visit changes on a fresh isolated ACL clone",\n      "skipped"\n    ],\n    [\n      28,\n      "Rehearse pinned loyalty audit hardening on a fresh isolated ACL clone",\n      "skipped"\n    ],\n    [\n      29,\n      "Rehearse pinned reminder single catch-up on a fresh isolated ACL clone",\n      "skipped"\n    ],\n    [\n      30,\n      "Rehearse pinned team schedule end boundary on a fresh isolated ACL clone",\n      "skipped"\n    ],\n    [\n      31,\n      "Rehearse org plan license and journal app developer candidates on a fresh isolated ACL clone",\n      "skipped"\n    ],\n    [\n      32,\n      "Rehearse PR70 sales catalog on the verified isolated ACL clone",\n      "skipped"\n    ],\n    [\n      33,\n      "Rehearse PR193 week copy on the verified isolated ACL clone",\n      "skipped"\n    ],\n    [\n      34,\n      "Rehearse corrected PR70 sales catalog on the verified isolated ACL clone",\n      "skipped"\n    ],\n    [\n      35,\n      "Rehearse PR119 historical notification and stock guards on the verified isolated ACL clone",\n      "skipped"\n    ],\n    [\n      36,\n      "Rehearse PR119 behavior and rollback guards on the verified isolated ACL clone",\n      "skipped"\n    ],\n    [\n      37,\n      "Rehearse PR194 apply rollback and reapply on the verified isolated ACL clone",\n      "skipped"\n    ],\n    [\n      38,\n      "Rehearse PR196 quantity precision and both rollbacks on the verified isolated ACL clone",\n      "skipped"\n    ],\n    [\n      39,\n      "Owner197-v2 exact isolated full copy",\n      "success"\n    ],\n    [\n      78,\n      "Post Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09",\n      "success"\n    ],\n    [\n      79,\n      "Complete job",\n      "success"\n    ]\n  ],\n  "artifact": {\n    "id": 17930564231,\n    "name": "eldion-full-51998002409-1",\n    "size_in_bytes": 9236259,\n    "digest": "sha256:6fcf3d29cd096ee31232bdd4e07d0dbfe2fa34dda07c7fdeb3c41aa121bb62fe",\n    "expires_at": "2027-01-02T19:40:36Z"\n  },\n  "artifactsRead": false,\n  "sourceBlobs": {\n    ".github/workflows/eldion-full-recovery-check.yml": "c8accd5fd614a377f332d0aa1d7e3eb0a44954d4",\n    ".github/scripts/eldion-series197-rehearsal.sh": "2b2cb484e9b47a980d8b4845748798cd95972567",\n    ".github/scripts/eldion-owner197-inputs.py": "b4da4ea156eb20c2d11b8737acaf5ba1908b91a5",\n    "minuta-online-booking/scripts/production-db-target-guard.mjs": "61d2a6122447fb40c61301a92554d376a16a3d00"\n  },\n  "projections": {\n    "access": {\n      "bytes": 1146,\n      "sha256": "8faf30d95daef2b6b2ce81654fb4544321f2488aa9ef429c4550e86ed1f4c1de",\n      "name": "access"\n    },\n    "rights": {\n      "bytes": 467,\n      "sha256": "6b9ce13da78c73f4bfd2fd0685257fe88a5163c892dd1d0411a688023de68eaf",\n      "name": "rights"\n    },\n    "settings": {\n      "bytes": 890,\n      "sha256": "238657931cef1614a5145491e29225bc835f4a911fa62a35db9517fd03cfaac8",\n      "name": "settings"\n    }\n  },\n  "files": {\n    "forward.sql": "886486f645d87e0ae36ac1d86750c7a7fa1b776e8d60d8542205483734c1242e",\n    "preflight.sql": "741c8c2581c39206b09e97bafbc65ed5be7755040bf5d0fe493be9cc3f25e7af",\n    "readback.sql": "c6f50c06c4e7e716ebacc16f337c7901a0b408e265e80401fffcc48a1fc4ade2"\n  }\n}\n'

class GateError(RuntimeError):
    pass

def need(value, reason):
    if value is not True: raise GateError(reason)

def _now(): return datetime.datetime.now(datetime.timezone.utc)
def _date(value):
    need(type(value) is str, 'time')
    value=datetime.datetime.fromisoformat(value.replace('Z','+00:00'))
    need(value.tzinfo is not None, 'time')
    return value

def verify(api, sha, evidence, changed, parent, workflow):
    """Return True or raise fixed GateError. Call before inputs and before reserve."""
    try:
        return _verify(api,sha,evidence,changed,parent,workflow)
    except GateError: raise
    except BaseException:
        raise GateError('metadata_unavailable') from None

def _verify(api, sha, evidence, changed, parent, workflow):
    need(sys.flags.isolated == 1 and sys.flags.no_site == 1 and sys.dont_write_bytecode is True, 'runtime')
    need(parent==PARENT and workflow==WORKFLOW, 'binding')
    need(type(sha) is str and re.fullmatch('[0-9a-f]{40}',sha) is not None and sha!=parent,'sha')
    need(type(evidence) is dict and evidence==json.loads(FROZEN_JSON) and json.dumps(evidence,sort_keys=True,separators=(',',':'))==json.dumps(json.loads(FROZEN_JSON),sort_keys=True,separators=(',',':')) and hashlib.sha256(FROZEN_JSON.encode()).hexdigest()==FROZEN_SHA,'evidence')
    need(type(changed) is list and len(changed)>0 and len(changed)<=100 and all(type(p) is str and re.fullmatch(r'[A-Za-z0-9_.\-/]+',p) is not None and not p.startswith('/') and all(x not in ('','..','.') for x in p.split('/')) for p in changed),'changed')
    need(changed==sorted(set(changed)) and workflow in changed,'changed')
    need(not any(p.startswith('.github/workflows/') and p!=workflow or p.startswith('.github/actions/') for p in changed),'ci_changed')
    calls={}
    def get(path, repeat=False):
        need(type(path) is str and not path.startswith('/') and '\\' not in path and '://' not in path,'api_path')
        if not repeat and path in calls:return calls[path]
        value=api(path);need(type(value) is dict,'api_shape');calls[path]=value;return value
    def actor(run):
        need(run['actor']['login']==run['triggering_actor']['login']==OWNER,'actor')
    def env():
        e=os.environ
        need(not {'GH_TOKEN','GITHUB_TOKEN','SUPABASE_DB_URL','SUPABASE_SERVICE_ROLE_KEY','BACKUP_ENCRYPTION_PASSWORD'}.intersection(e),'secret_environment')
        need(e.get('PATH')=='/usr/bin:/bin','path')
        need(e.get('GITHUB_JOB')=='deploy' and e.get('GITHUB_SERVER_URL')=='https://github.com' and e.get('GITHUB_API_URL')=='https://api.github.com','workflow_origin')
        need(e.get('GITHUB_REPOSITORY')==SLUG and e.get('GITHUB_EVENT_NAME')=='push' and e.get('GITHUB_REF')=='refs/heads/main' and e.get('GITHUB_SHA')==sha and e.get('GITHUB_RUN_ATTEMPT')=='1','environment')
        need(e.get('GITHUB_ACTOR')==e.get('GITHUB_TRIGGERING_ACTOR')==OWNER,'actor')
        need(e.get('GITHUB_WORKFLOW_REF')==SLUG+'/'+workflow+'@refs/heads/main','workflow_origin')
        rid=e.get('GITHUB_RUN_ID','');need(re.fullmatch('[1-9][0-9]*',rid) is not None,'run_id')
        return rid
    def fresh():
        now=_now();created=_date(evidence['created'])
        need(0<=(now-created).total_seconds()<7200 and now<_date(evidence['evidenceDeadline']),'stale_backup')
    def fence():
        rid=env();fresh()
        ref=get('git/ref/heads/main',True)
        need(ref['object']['sha']==sha and ref['object']['type']=='commit','latest_main')
        commit=get('git/commits/'+sha,True)
        need(commit['sha']==sha and [x['sha'] for x in commit['parents']]==[parent],'parent')
        compare=get('compare/'+parent+'...'+sha,True)
        need(compare['status']=='ahead' and compare['ahead_by']==1 and compare['behind_by']==0 and compare['total_commits']==1 and compare['base_commit']['sha']==compare['merge_base_commit']['sha']==parent,'compare')
        need([x['sha'] for x in compare['commits']]==[sha] and sorted(x['filename'] for x in compare['files'])==changed and len(compare['files'])==len(changed) and all(x['status'] in ('added','modified') and not x.get('previous_filename') for x in compare['files']),'changed')
        run=get('actions/runs/'+rid,True);actor(run)
        need(run['id']==int(rid) and run['head_sha']==sha and run['head_branch']=='main' and run['event']=='push' and run['run_attempt']==1 and run['path']==workflow and run['status']=='in_progress' and run['conclusion'] is None,'self_run')
        jobs=get('actions/runs/'+rid+'/jobs?per_page=100',True)
        need(jobs['total_count']==len(jobs['jobs'])==1 and jobs['jobs'][0]['name']=='deploy' and jobs['jobs'][0]['head_sha']==sha and jobs['jobs'][0]['status']=='in_progress' and jobs['jobs'][0]['conclusion'] is None,'self_job')
        return rid
    run_id=fence()
    origin=get('git/commits/'+parent)
    need(origin['sha']==parent and [x['sha'] for x in origin['parents']]==[evidence['originalHead']],'reference_parent')
    reference=get('actions/runs/'+str(evidence['run']));actor(reference)
    need(reference['id']==evidence['run'] and reference['head_sha']==evidence['originalHead'] and reference['path']==FULL and reference['head_branch']=='main' and reference['event']=='push' and reference['run_attempt']==1 and reference['status']=='completed' and reference['conclusion']=='success' and reference['created_at']==evidence['created'],'reference_run')
    jobs=get('actions/runs/'+str(evidence['run'])+'/jobs?per_page=100')
    need(jobs['total_count']==len(jobs['jobs'])==1,'reference_jobs')
    job=jobs['jobs'][0]
    need(job['id']==evidence['job'] and job['head_sha']==evidence['originalHead'] and job['status']=='completed' and job['conclusion']=='success','reference_job')
    need([[x['number'],x['name'],x['conclusion']] for x in job['steps']]==evidence['steps'] and all(x['status']=='completed' for x in job['steps']),'reference_steps')
    art=get('actions/artifacts/'+str(evidence['artifact']['id']))
    need(all(art[k]==v for k,v in evidence['artifact'].items()) and art['expired'] is False and art['workflow_run']['id']==evidence['run'] and art['workflow_run']['head_sha']==evidence['originalHead'] and _now()<_date(art['expires_at']),'artifact')
    pr=get('pulls/197')
    need(pr['state']=='open' and pr['merged'] is False and pr['head']['sha']==evidence['source'] and pr['base']['ref']=='main' and all(pr[k]['repo']['full_name']==SLUG for k in ('base','head')),'pr')
    need(get('git/commits/'+evidence['source'])['tree']['sha']==evidence['sourceTree'],'pr_tree')
    ci=get('commits/'+evidence['source']+'/check-runs?per_page=100')
    need(ci['total_count']==len(ci['check_runs'])==22 and sorted([[x['id'],x['name']] for x in ci['check_runs']])==evidence['checks'],'checks')
    need(all(x['app']['slug']=='github-actions' and x['head_sha']==evidence['source'] and x['status']=='completed' and x['conclusion']=='success' for x in ci['check_runs']),'checks')
    old=get('actions/runs/51987114703');actor(old)
    need(old['id']==51987114703 and old['head_sha']==OLD_HEAD and old['path']==FULL and old['head_branch']=='main' and old['event']=='push' and old['run_attempt']==1 and old['status']=='completed' and old['conclusion']=='success','old_run')
    oldjob=get('actions/jobs/160736609851')
    need(oldjob['run_id']==51987114703 and oldjob['head_sha']==OLD_HEAD and oldjob['status']=='completed' and oldjob['conclusion']=='success','old_job')
    need(fence()==run_id,'run_drift')
    return True
