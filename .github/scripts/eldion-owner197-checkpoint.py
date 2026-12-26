"""Exact 1ac63a3b public/settings checkpoint primitives; no schema export."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys

QUALIFIER_SHA='1ac63a3b2e82f3c0c2a4b2b5b5dbd4b8b59e87fdfafe0bb70dab6b5aefd371a0'

def main():
    if len(sys.argv)!=7 or sys.platform!='linux':raise RuntimeError()
    container,source_path,roles_path,qualifier_path,owner,name=sys.argv[1:]
    if not re.fullmatch('[0-9a-f]{64}',container) or not re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',owner) or name!='eldion-owner197-'+owner:raise RuntimeError()
    env={'PATH':os.environ['PATH'],'HOME':os.environ['HOME']}
    inspected=subprocess.run(['docker','--host','unix:///var/run/docker.sock','inspect','--type','container',container],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,timeout=30)
    if inspected.returncode or inspected.stderr:raise RuntimeError()
    rows=json.loads(inspected.stdout)
    if len(rows)!=1:raise RuntimeError()
    item=rows[0];host=item['HostConfig'];config=item['Config']
    if item['Id']!=container or item['Name']!='/'+name or not item['State']['Running'] or config.get('Labels',{}).get('eldion.owner197.owner')!=owner or config['Image']!='supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8':raise RuntimeError()
    if host.get('LogConfig',{}).get('Type')!='none' or host['NetworkMode']!='none' or host['Privileged'] or any(host.get(key) for key in ['CapAdd','Devices','DeviceRequests','Binds','PortBindings','PidMode']):raise RuntimeError()
    if set(host.get('Tmpfs',{}).get('/var/lib/postgresql/data','').split(','))!={'rw','nosuid','nodev','size=1073741824'} or any(m.get('Type')!='tmpfs' for m in item.get('Mounts',[])):raise RuntimeError()
    if config['Cmd']!=['postgres','-c','shared_preload_libraries=pg_cron,pg_net','-c','max_worker_processes=0','-c','cron.database_name=eldion_rehearsal','-c','cron.launch_active_jobs=off']:raise RuntimeError()
    forbidden={'PGHOST','PGPORT','PGSERVICE','PGPASSWORD','PGOPTIONS','SUPABASE_DB_URL','SUPABASE_SERVICE_ROLE_KEY','BACKUP_ENCRYPTION_PASSWORD','KO197','MO197','OWNER197_SQL_GZIP_B64','GH_TOKEN','GITHUB_TOKEN'}
    if {v.split('=',1)[0] for v in config.get('Env',[])}&forbidden:raise RuntimeError()
    q=Path(qualifier_path)
    if hashlib.sha256(q.read_bytes()).hexdigest()!=QUALIFIER_SHA:raise RuntimeError()
    spec=importlib.util.spec_from_file_location('owner197_exact_checkpoint',q)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    source=json.loads(Path(source_path).read_text())
    roles=json.loads(Path(roles_path).read_text())
    if not isinstance(source,dict) or set(source)!={'settings','public'}:raise RuntimeError()
    role_names=[row[0] for row in roles['roles']]
    def sql(query):
        proc=subprocess.run(['docker','--host','unix:///var/run/docker.sock','exec','-i',container,'env','-i','PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin','HOME=/tmp','psql','-X','-qAt','-w','-h','/var/run/postgresql','-U','supabase_admin','-d','eldion_rehearsal','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate'],input=('SET search_path TO "$user", public;\n'+query).encode(),stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,timeout=60)
        if proc.returncode or proc.stderr:raise RuntimeError()
        return proc.stdout.strip()
    # Same accepted source replay functions; no current-clone/default fallback.
    module.replay_source_public(source['public'],role_names,sql)
    sql(module.settings_sql(source['settings'],'eldion_rehearsal',role_names,True))
    query="select coalesce(jsonb_agg(jsonb_build_array(setdatabase=0,coalesce(pg_get_userbyid(nullif(setrole,0)),''),setconfig) order by setdatabase=0,coalesce(pg_get_userbyid(nullif(setrole,0)),'')),'[]'::jsonb) from pg_db_role_setting where setdatabase=0 or setdatabase=(select oid from pg_database where datname=current_database());"
    if json.loads(sql(query))!=source['settings'] or json.loads(sql(module.PUBLIC197))!=source['public']:raise RuntimeError()
    # Source helper already compared roles/membership/defaults/routines/relations.
    # Positive execution-role proof is additionally required at the checkpoint.
    proof="select current_database()='eldion_rehearsal' and inet_client_addr() is null and current_setting('cron.launch_active_jobs')='off' and current_setting('max_worker_processes')='0' and current_user='supabase_admin' and (select rolsuper from pg_roles where rolname=current_user) and pg_has_role(current_user,'postgres','USAGE') and has_schema_privilege('postgres','public','CREATE') and not (select rolsuper from pg_roles where rolname='postgres') and (select rolbypassrls from pg_roles where rolname='postgres') and not exists(select from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and backend_type='client backend');"
    if sql(proof)!=b't':raise RuntimeError()
    if sql("select not exists(select from pg_foreign_server) and not exists(select from pg_subscription);")!=b't':raise RuntimeError()
    if sql("BEGIN READ ONLY; SET LOCAL ROLE postgres; SELECT current_user='postgres' and not (select rolsuper from pg_roles where rolname=current_user) and (select rolbypassrls from pg_roles where rolname=current_user); ROLLBACK;")!=b't':raise RuntimeError()
    if sql("BEGIN READ ONLY; SET LOCAL ROLE anon; SELECT current_user='anon' and not (select rolsuper or rolbypassrls from pg_roles where rolname=current_user); ROLLBACK;")!=b't':raise RuntimeError()
    print('OWNER197_SOURCE_CHECKPOINT_OK')

if __name__=='__main__':
    try:main()
    except BaseException:
        print('OWNER197_SOURCE_CHECKPOINT_REFUSED',file=sys.stderr)
        raise SystemExit(1) from None
