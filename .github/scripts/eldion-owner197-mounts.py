"""Finite owner197 v2 image/mount and own anonymous-volume qualification.

Pure checks are separately modelled. Runtime CLI only inspects one owned clone;
it neither restores SQL nor deletes containers/volumes. No public raw metadata.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from datetime import datetime

IMAGE='supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8'
DATA='/var/lib/postgresql/data'
COMMAND=['postgres','-c','shared_preload_libraries=pg_cron,pg_net','-c','max_worker_processes=0','-c','cron.database_name=eldion_rehearsal','-c','cron.launch_active_jobs=off']
OWNER=re.compile('[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}')
FORBIDDEN={'PGHOST','PGPORT','PGSERVICE','PGSERVICEFILE','PGSYSCONFDIR','PGPASSWORD','PGPASSFILE','PGOPTIONS','SUPABASE_DB_URL','SUPABASE_SERVICE_ROLE_KEY','BACKUP_ENCRYPTION_PASSWORD','KO197','MO197','OWNER197_METADATA_TOKEN','GH_TOKEN','GITHUB_TOKEN'}

def need(ok):
    if not ok:raise RuntimeError()

def volume_declarations(config):
    value=config.get('Volumes')
    need(value is None or isinstance(value,dict))
    value={} if value is None else value
    # Both finite safe image forms are explicit; no dynamic allowlist growth.
    need(value in ({},{DATA:{}}))
    return value

def pgdata(config):
    rows=config.get('Env');need(isinstance(rows,list))
    pairs=[row.split('=',1) for row in rows if isinstance(row,str)]
    need(len(pairs)==len(rows) and all(len(row)==2 for row in pairs))
    keys=[row[0] for row in pairs]
    need(len(keys)==len(set(keys)) and not FORBIDDEN.intersection(keys))
    need(dict(pairs).get('PGDATA')==DATA)
    return DATA

def qualify_image(item):
    need(isinstance(item,dict) and re.fullmatch('sha256:[0-9a-f]{64}',item.get('Id','')))
    need(IMAGE in item.get('RepoDigests',[]))
    config=item.get('Config');need(isinstance(config,dict))
    return {'imageId':item['Id'],'image':IMAGE,'volumes':volume_declarations(config),'pgdata':pgdata(config)}

def qualify_identity(item,proof,full_id,owner,name):
    need(re.fullmatch('[0-9a-f]{64}',full_id) and OWNER.fullmatch(owner) and name=='eldion-owner197-'+owner)
    need(item['Id']==full_id and item['Name']=='/'+name and item['Image']==proof['imageId'])
    c=item['Config'];h=item['HostConfig']
    need(c['Image']==IMAGE and c.get('Labels',{}).get('eldion.owner197.owner')==owner)
    need(c.get('Cmd')==COMMAND)
    need(h['NetworkMode']=='none' and h.get('LogConfig',{}).get('Type')=='none')
    need(not h['Privileged'] and not any(h.get(k) for k in ('CapAdd','Devices','DeviceRequests','Binds','PortBindings','PidMode','VolumesFrom','Mounts')))
    need(h.get('PidsLimit')==256)
    return item

def qualify_mounts(item,proof,full_id,owner,name,probe):
    qualify_identity(item,proof,full_id,owner,name)
    c=item['Config'];h=item['HostConfig']
    need(volume_declarations(c)==proof['volumes'] and pgdata(c)==proof['pgdata']==DATA)
    tmpfs=h.get('Tmpfs');need(isinstance(tmpfs,dict) and set(tmpfs)=={DATA})
    options=tmpfs[DATA].split(',')
    need(len(options)==4 and set(options)=={'rw','nosuid','nodev','size=1073741824'})
    mounts=item.get('Mounts')
    need(isinstance(mounts,list) and len(mounts) in (0,1))
    if mounts:
        m=mounts[0]
        need(m.get('Type')=='tmpfs' and m.get('Destination')==DATA and m.get('RW') is True and m.get('Source','')=='')
        need(not m.get('Name') and not m.get('Driver'))
    # Engine --tmpfs can omit the entry in Mounts. Both finite forms require
    # the same positive kernel evidence in the already identified container.
    canonical,table=probe(full_id)
    qualify_kernel(canonical,table)

def qualify_kernel(canonical,table):
    path=DATA.encode('ascii')
    need(canonical==path+b'\n')
    need(isinstance(table,bytes) and 0<len(table)<=1048576 and table.endswith(b'\n') and b'\x00' not in table)
    found=0
    for line in table[:-1].split(b'\n'):
        fields=line.split(b' ')
        need(len(fields)>=10 and all(fields) and fields[-4]==b'-')
        target=fields[4]
        need(target.startswith(b'/') and not target.startswith(path+b'/'))
        if target!=path:continue
        found+=1
        need(fields[3]==b'/' and fields[-3:-1]==[b'tmpfs',b'tmpfs'])
        need(re.fullmatch(rb'0:[0-9]+',fields[2]))
        opts=fields[5].split(b',')
        sup=fields[-1].split(b',')
        need(set(opts)>={b'rw',b'nosuid',b'nodev'} and b'rw' in sup)
        need(not {b'ro',b'suid',b'dev',b'bind',b'rbind'}.intersection(opts+sup))
        need([v for v in opts+sup if v.startswith(b'size=')]==[b'size=1048576k'])
    need(found==1)

def kernel_probe(full_id):
    need(re.fullmatch('[0-9a-f]{64}',full_id))
    def read(*args):
        result=subprocess.run(['docker','--host','unix:///var/run/docker.sock','exec',full_id,
            'env','-i','PATH=/usr/local/bin:/usr/bin:/bin',*args],
            stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
            env={'PATH':os.environ['PATH'],'HOME':os.environ['HOME']},timeout=10)
        need(result.returncode==0 and not result.stderr)
        return result.stdout
    return read('sh','-ec','cd -P /var/lib/postgresql/data; pwd -P'),read('cat','/proc/self/mountinfo')

def qualify_volume_claims(item,proof,full_id,owner,name,inspect_volume,consumers):
    """Before rm --volumes: prove each attached anonymous volume is new/own.

    Never run volume rm. Unknown/preexisting/shared objects cause HOLD.
    Pre-create global names are private evidence, not a deletion target list.
    """
    qualify_identity(item,proof,full_id,owner,name)
    prior=proof.get('priorVolumes')
    need(isinstance(prior,list) and len(prior)==len(set(prior)))
    need(all(isinstance(v,str) and re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]*',v) for v in prior))
    mounts=item.get('Mounts');need(isinstance(mounts,list))
    claims=[]
    for mount in mounts:
        need(mount.get('Type') in ('volume','tmpfs'))
        if mount.get('Type')!='volume':continue
        v=mount.get('Name','')
        need(re.fullmatch('[0-9a-f]{64}',v) and v not in prior and v not in claims)
        record=inspect_volume(v)
        need(isinstance(record,dict) and record.get('Name')==v and record.get('Driver')=='local' and record.get('Scope')=='local')
        need(record.get('Options') in (None,{}) and record.get('Labels') in (None,{}, {'com.docker.volume.anonymous':''}))
        path=record.get('Mountpoint','');need(isinstance(path,str) and path.startswith('/') and path.endswith('/'+v+'/_data'))
        stamp=datetime.fromisoformat(record['CreatedAt'].replace('Z','+00:00'));need(stamp.tzinfo is not None)
        created=stamp.timestamp()
        need(created>=proof['capturedAt']-1)
        need(consumers(v)==[full_id])
        claims.append(v)
    return claims

def qualify_volume_absence(names,inspect_volume):
    need(all(inspect_volume(v) is None for v in names))

def qualify_volume_residue(proof,names,inspect_volume,current_names):
    qualify_volume_absence(names,inspect_volume)
    # Detection only. Never delete an object merely because it is a new name.
    need(current_names()==proof['priorVolumes'])

def read_proof(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as stream:
        info=os.fstat(stream.fileno())
        need(stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid() and stat.S_IMODE(info.st_mode)==0o600)
        proof=json.load(stream)
    need(proof.get('image')==IMAGE and proof.get('pgdata')==DATA)
    need(proof.get('volumes') in ({},{DATA:{}}))
    return proof

def main():
    need(sys.platform=='linux' and len(sys.argv)==6 and sys.argv[1]=='--container')
    _,_,full_id,path,owner,name=sys.argv
    proof=read_proof(path)
    proc=subprocess.run(['docker','--host','unix:///var/run/docker.sock','inspect','--type','container',full_id],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env={'PATH':os.environ['PATH'],'HOME':os.environ['HOME']},timeout=10)
    need(proc.returncode==0 and not proc.stderr)
    rows=json.loads(proc.stdout);need(len(rows)==1)
    need(rows[0]['State']['Running'])
    qualify_mounts(rows[0],proof,full_id,owner,name,kernel_probe)
    print('OWNER197_PRE_RESTORE_MOUNTS_OK')

if __name__=='__main__':
    try:main()
    except BaseException:
        print('OWNER197_PRE_RESTORE_MOUNTS_REFUSED',file=sys.stderr)
        raise SystemExit(1) from None
