// Trusted configuration is bound only to the extraction step. Never log the connection or use command-line credentials.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),assert=require('node:assert/strict');
let failure='SOURCE_CONFIG';
const run=()=>{
 const {MINUTA_PRODUCTION_PROJECT_REF:prod,MINUTA_TEST_PROJECT_REF:test,MINUTA_TEST_DATABASE_URL:raw,
        MINUTA_TEST_MIGRATION_CONFIRM:limit,HOT_IMAGE:image,HOT_DIR:dir}=process.env;
 assert.equal(prod,'cawexmmrqjvothcbgjxr');assert(/^[a-z0-9]{20}$/.test(test)&&prod!==test);
 assert.equal(limit,'MIGRATE_ONLY_ISOLATED_TEST_DATABASE');
 assert.equal(require('node:crypto').createHash('sha256').update(test).digest('hex'),'f02d7843e9c06f9779696ec26e5f16b1d663bacc3e0d7a9676c231c797ba29c2');
 assert(/^[0-9]+$/.test(process.env.GITHUB_RUN_ID)&&process.env.GITHUB_RUN_ATTEMPT==='1'&&process.env.GITHUB_ENVIRONMENT_SCOPE==='minuta-test');const u=new URL(raw);assert(['postgres:','postgresql:'].includes(u.protocol)&&u.password&&u.pathname==='/postgres'&&!u.hash);
 assert(!u.hostname.includes(prod)&&!u.username.includes(prod)&&['','5432','6543'].includes(u.port));
 const host=u.hostname,username=decodeURIComponent(u.username);
 assert(host==='db.'+test+'.supabase.co'&&username==='postgres'&&u.port!=='6543'||
  /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host)&&username==='postgres.'+test);
 for(const [k,v]of u.searchParams)assert(k==='sslmode'&&v==='require');
 assert(/^sha256:[a-f0-9]{64}$/.test(image)&&/^\/dev\/shm\/hw34-[a-zA-Z0-9]+$/.test(dir));
 const dbEnv={PATH:process.env.PATH,HOME:process.env.HOME,PGAPPNAME:'hot34-structure-only',PGCONNECT_TIMEOUT:'12',PGDATABASE:'postgres',
   PGHOST:host,PGUSER:username,PGPASSWORD:decodeURIComponent(u.password),PGPORT:'5432',PGSSLMODE:'require',
   PGOPTIONS:'-c default_transaction_read_only=on -c statement_timeout=25000 -c lock_timeout=1500 -c idle_in_transaction_session_timeout=30000'};
 const docker=(entry,options)=>{
  const args=['run','--rm','--pull=never','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user','postgres',
   '--log-driver=none','--name','hw-read-'+process.env.GITHUB_RUN_ID];
  for(const k of Object.keys(dbEnv))if(k.startsWith('PG'))args.push('--env',k);
  // Only the two entrypoints below, no target/credentials on the command line.
  if(entry==='psql')args.push('--interactive');
  const cli=entry==='psql'
    ?['--no-password','-X','-qAt','--set=ON_ERROR_STOP=1','--file=-']
    :['--no-password','--schema-only','--strict-names','--schema=public','--no-owner','--no-comments','--no-security-labels','--no-publications','--no-subscriptions','--no-tablespaces','--lock-wait-timeout=1500'];
  return spawnSync('docker',[...args,'--entrypoint',entry,image,...cli],{env:dbEnv,...options});
 };
 const markerSQL=[
   'begin read only;',
   "set local search_path=pg_catalog;",
   "select case when current_database()='postgres' and current_setting('transaction_read_only')='on' then 'READ_ONLY' else 'DENY' end;",
   "select case when count(*)=1 and bool_and(project_ref='"+test+"' and allow_migrations is true) is true then 'MATCH' else 'DENY' end from minuta_migration_guard.target;",
   'rollback;',''
 ].join('\n');
 failure='CONNECT';
 const probe=docker('psql',{input:markerSQL,stdio:['pipe','pipe','ignore'],timeout:27000,maxBuffer:2048});
 const answer=String(probe.stdout||'').trim();
 const timed=r=>r.error?.code==='ETIMEDOUT';
 const reached=answer==='READ_ONLY'||answer.startsWith('READ_ONLY\n');
 if(reached)console.log('PASS READ_ONLY');
 if(probe.status!==0||probe.error){
   failure=(reached?'MARKER':'CONNECT')+(timed(probe)?'_TIMEOUT':'_FAILED');throw Error()
 }
 failure=reached?'MARKER_MISMATCH':'READ_ONLY_MISMATCH';
 assert.equal(answer,'READ_ONLY\nMATCH');
 console.log('PASS MARKER');
 failure='TEMP_CREATE';
 const fd=fs.openSync(dir+'/public.sql','wx',0o600);
 try{
  failure='EXTRACT_FAILED';
  const result=docker('pg_dump',{stdio:['ignore',fd,'ignore'],timeout:240000});
  if(timed(result)){failure='EXTRACT_TIMEOUT';throw Error()}
  assert(!result.error&&result.status===0);
  failure='EXTRACT_SIZE';const bytes=fs.fstatSync(fd).size;assert(bytes>=1024&&bytes<48*1024*1024);
 }finally{fs.closeSync(fd)}
};
try{run();console.log('PASS EXTRACTED')}
catch{console.error('STOP '+failure);process.exitCode=1}