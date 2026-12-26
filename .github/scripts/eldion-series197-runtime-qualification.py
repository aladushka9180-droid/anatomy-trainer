"""Empty-cluster runtime qualification only; no source database or credentials."""
import json,os,pathlib,re,subprocess,sys,tempfile,uuid

assert sys.platform == 'linux'
IMAGE='supabase/postgres@sha256:49c938c7918f1543618b60568f5a995e52d98f19883075a14f89643e8b1571fe'
owner=str(uuid.uuid4());name='eldion-series-qualify-'+owner
cid=None;stage='start';result={'image':IMAGE,'sourceDataUsed':False,'productionWritten':False,'passed':False}
env={'PATH':os.environ['PATH'],'HOME':os.environ['HOME']}
with tempfile.TemporaryDirectory(prefix='series197-qualify-') as tmp:
 def docker(args,data=None,timeout=120):
  r=subprocess.run(['docker','--config',tmp,'--host','unix:///var/run/docker.sock',*args],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,timeout=timeout)
  if r.returncode:
   error=RuntimeError('command_failed');error.sqlstate=re.search(rb'ERROR:\s+([0-9A-Z]{5})',r.stderr);raise error
  return r.stdout.decode('utf-8').strip()
 def execute(args,data=None):return docker(['exec','-i',cid,*args],data)
 def sql(text,database='eldion-series-fixture'):
  return execute(['/usr/bin/psql','-X','-qAt','-w','-h','/series','-U','supabase_admin','-d',database,'-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate'],text.encode())
 try:
  stage='pull';docker(['pull',IMAGE],timeout=300)
  assert docker(['ps','-aq','--no-trunc','--filter','name=^/'+name+'$'])==''
  stage='create'
  cid=docker(['run','--detach','--name',name,'--label','eldion.series.qualification='+owner,'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--user','postgres','--pids-limit','128','--memory','1536m','--cpus','2','--tmpfs','/series:rw,exec,size=768m,mode=1777','--entrypoint','/bin/sh',IMAGE,'-c','sleep infinity'])
  assert re.fullmatch('[0-9a-f]{64}',cid)
  info=json.loads(docker(['inspect',cid]))[0];h=info['HostConfig']
  assert info['Id']==cid and info['Name']=='/'+name and info['Config']['Labels']['eldion.series.qualification']==owner
  assert h['NetworkMode']=='none' and h['ReadonlyRootfs'] and not h['PortBindings'] and not h['Privileged'] and not h.get('Devices') and not h.get('CapAdd')
  assert 'ALL' in h['CapDrop'] and not h.get('PidMode') and info['Config']['User']=='postgres'
  assert all(m['Type']=='tmpfs' and m['Destination']=='/series' for m in info['Mounts'])
  assert not any(v.split('=',1)[0] in ('PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGDATABASE','PGUSER','PGPASSWORD','PGPASSFILE','PGOPTIONS','PGPORT') for v in info['Config'].get('Env',[]))
  stage='initdb';execute(['/usr/bin/initdb','-D','/series/data','--username=supabase_admin','--auth=trust','--no-instructions','--no-locale','--encoding=UTF8'])
  stage='start-cluster';execute(['/usr/bin/pg_ctl','-D','/series/data','-l','/series/server.log','-w','-t','25','start','-o','-c listen_addresses=127.0.0.1 -c unix_socket_directories=/series -c shared_preload_libraries=pg_cron,pg_net -c max_worker_processes=0 -c cron.database_name=eldion-series-fixture -c cron.launch_active_jobs=off -c pg_net.database_name=eldion-series-fixture -c log_statement=none -c port=5432'])
  assert sql('show server_version_num','postgres')=='170006'
  stage='roles';sql('create role postgres nosuperuser inherit createrole createdb login replication bypassrls; create role authenticated inherit nologin; create role authenticator noinherit login; grant authenticated to authenticator;','postgres')
  sql('create database "eldion-series-fixture" owner postgres;','postgres')
  stage='extensions';sql('create schema extensions authorization postgres; create schema vault authorization postgres; create extension btree_gist with schema public; create extension pg_cron with schema pg_catalog; create extension pg_net with schema extensions; create extension pg_stat_statements with schema extensions; create extension pgcrypto with schema extensions; create extension supabase_vault with schema vault; create extension "uuid-ossp" with schema extensions;')
  assert sql("select count(*) from pg_extension where extname in ('btree_gist','pg_cron','pg_net','pg_stat_statements','pgcrypto','plpgsql','supabase_vault','uuid-ossp')")=='8'
  stage='roles-and-workers'
  assert sql("select current_user='supabase_admin' and (select rolsuper from pg_roles where rolname=current_user) and not (select rolsuper from pg_roles where rolname='postgres') and (select rolbypassrls from pg_roles where rolname='postgres') and current_setting('max_worker_processes')='0' and current_setting('cron.launch_active_jobs')='off' and current_setting('cron.database_name')=current_database() and pg_has_role('authenticator','authenticated','SET')")=='t'
  stage='qualified-role-ddl';sql('begin; set local role postgres; create table public.series197_qualification(id int primary key); insert into public.series197_qualification values(1); grant usage on schema public to authenticated; grant select on public.series197_qualification to authenticated; commit;')
  actor=execute(['/usr/bin/psql','-X','-qAt','-w','-h','/series','-U','authenticator','-d','eldion-series-fixture','-v','ON_ERROR_STOP=1'],b"begin; set local role authenticated; select current_user='authenticated' and count(*)=1 from public.series197_qualification; rollback;")
  assert actor=='t'
  result.update(passed=True,serverVersion='170006',extensions=8,postgresSuperuser=False,admin='supabase_admin',authenticatedSession='authenticator',workers=0,cronOff=True)
 except Exception as error:
  result.update(failureStage=stage,error=type(error).__name__)
  if getattr(error,'sqlstate',None):result['sqlstate']=error.sqlstate.group(1).decode()
 finally:
  try:
   if cid is None:
    candidates=docker(['ps','-aq','--no-trunc','--filter','name=^/'+name+'$']).splitlines()
    assert len(candidates)<=1
    if candidates:cid=candidates[0]
   if cid:
    info=json.loads(docker(['inspect',cid]))[0]
    assert info['Id']==cid and info['Config']['Labels']['eldion.series.qualification']==owner
    docker(['rm','--force',cid])
    assert docker(['ps','-aq','--no-trunc','--filter','id='+cid])==''
   assert docker(['ps','-aq','--no-trunc','--filter','name=^/'+name+'$'])==''
   result['cleanupVerified']=True
  except Exception:
   result.update(passed=False,cleanupVerified=False)
print(json.dumps(result,sort_keys=True))
sys.exit(0 if result['passed'] and result.get('cleanupVerified') else 1)
