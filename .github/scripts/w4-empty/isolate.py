"""Static five-service handoff. No process creation, credentials or Docker access."""
from pathlib import Path
import re,hashlib,shlex,json,textwrap
here=Path(__file__).parent
H=lambda b:hashlib.sha256(b).hexdigest()
IMAGES={
'storage':'supabase/storage-api@sha256:5b349e7b329a7e54ff6640fba8847d4d9041698fc37d0d91ff2cb0a439971f0d',
'auth':'supabase/gotrue@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b',
'rest':'postgrest/postgrest@sha256:c847127074bd26e1b8d3f7c0e6e01e5346f4b85dd34f5d699fd230af960827c0',
'python':'library/python@sha256:493c6c74ffc9a9c235ac232846b1fef2820e08dcdf3ac3218b31a9ca074ff66d'}
SEQUENCE=('storage','probe','auth','rest','health')
LOCAL={'storage':('DATABASE_URL','AUTH_JWT_SECRET','ANON_KEY','SERVICE_KEY'),
       'probe':('LOCAL_STORAGE_JWT',),'auth':('GOTRUE_DB_DATABASE_URL','GOTRUE_JWT_SECRET'),
       'rest':('PGRST_DB_URI','PGRST_JWT_SECRET'),'health':()}
MOUNTS={'storage':(('files','/var/lib/storage'),),
        'probe':(('probes.json','/restore/probes.json'),('probe.py','/probe.py')),
        'health':(('health.py','/health.py'),),'rest':(),'auth':()}
def need(ok):
    if not ok:raise ValueError('W4_SERVICE_STOP')
def plans():return {'storage': {'SERVER_HOST': '127.0.0.1', 'SERVER_PORT': '5000', 'STORAGE_BACKEND': 'file', 'FILE_STORAGE_BACKEND_PATH': '/var/lib/storage', 'GLOBAL_S3_BUCKET': 'eldion-rehearsal', 'TENANT_ID': 'eldion-test', 'REGION': 'local', 'TUS_USE_FILE_VERSION_SEPARATOR': 'false', 'STORAGE_FILE_ETAG_ALGORITHM': 'md5', 'DB_ALLOW_MIGRATION_REFRESH': 'false', 'DB_INSTALL_ROLES': 'false', 'PG_QUEUE_ENABLE': 'false', 'PG_QUEUE_WORKERS_ENABLE': 'false', 'ENABLE_IMAGE_TRANSFORMATION': 'false'}, 'probe': {}, 'auth': {'GOTRUE_API_HOST': '127.0.0.1', 'GOTRUE_API_PORT': '9999', 'API_EXTERNAL_URL': 'http://127.0.0.1:8080/auth/v1', 'GOTRUE_SITE_URL': 'http://127.0.0.1:8080', 'GOTRUE_DB_DRIVER': 'postgres', 'GOTRUE_DB_MAX_POOL_SIZE': '4', 'GOTRUE_DB_CLEANUP_ENABLED': 'false', 'GOTRUE_JWT_ADMIN_ROLES': 'service_role', 'GOTRUE_JWT_AUD': 'authenticated', 'GOTRUE_JWT_DEFAULT_GROUP_NAME': 'authenticated', 'GOTRUE_DISABLE_SIGNUP': 'true', 'GOTRUE_EXTERNAL_EMAIL_ENABLED': 'true', 'GOTRUE_SMTP_HOST': '127.0.0.1', 'GOTRUE_SMTP_PORT': '9', 'GOTRUE_SMTP_ADMIN_EMAIL': 'restore-probe@eldion.invalid', 'LOG_LEVEL': 'error'}, 'rest': {'PGRST_DB_SCHEMAS': 'public', 'PGRST_DB_ANON_ROLE': 'anon', 'PGRST_DB_CONFIG': 'false', 'PGRST_DB_CHANNEL_ENABLED': 'false', 'PGRST_SERVER_HOST': '127.0.0.1', 'PGRST_SERVER_PORT': '3000', 'PGRST_ADMIN_SERVER_HOST': '127.0.0.1', 'PGRST_ADMIN_SERVER_PORT': '3001'}, 'health': {}}

def spec(role,*,cid,owner,paths):
    need(role in SEQUENCE and re.fullmatch('[a-f0-9]{64}',cid) and re.fullmatch('[a-f0-9]{32}',owner))
    need(type(paths) is dict and set(paths)=={x for x,_ in MOUNTS[role]})
    name='w4-'+owner+'-'+role
    args=['create','--pull=never','--network','container:'+cid,'--name',name,
          '--label','eldion.w4.owner='+owner,'--label','eldion.w4.role='+role,
          '--no-healthcheck','--restart=no','--log-driver=none','--security-opt=no-new-privileges']
    for src,dest in MOUNTS[role]:
        need(paths[src]=='/dev/shm/w4-'+owner+'/'+src)
        args.extend(('--mount','type=bind,src='+paths[src]+',dst='+dest+',readonly'))
    for key,value in plans()[role].items():args.extend(('-e',key+'='+value))
    # Caller supplies a *fresh, stripped* process environment, local-only keys.
    for key in LOCAL[role]:args.extend(('-e',key))
    if role in ('probe','health'):
        args.extend(('--read-only','--cap-drop=ALL',IMAGES['python'],'python','-I','-S','-B','/'+role+'.py'))
    else:args.append(IMAGES[role])
    return tuple(args)
