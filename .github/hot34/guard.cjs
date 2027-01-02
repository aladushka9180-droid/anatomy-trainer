// Trusted configuration is bound only to the extraction step. Never log the connection or use command-line credentials.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),assert=require('node:assert/strict');
const run=()=>{
 const {MINUTA_PRODUCTION_PROJECT_REF:prod,MINUTA_TEST_PROJECT_REF:test,MINUTA_TEST_DATABASE_URL:raw,
        MINUTA_TEST_MIGRATION_CONFIRM:limit,HOT_IMAGE:image,HOT_DIR:dir}=process.env;
 assert.equal(prod,'cawexmmrqjvothcbgjxr');assert(/^[a-z0-9]{20}$/.test(test)&&prod!==test);
 assert.equal(limit,'MIGRATE_ONLY_ISOLATED_TEST_DATABASE');
 assert.equal(require('node:crypto').createHash('sha256').update(test).digest('hex'),'f02d7843e9c06f9779696ec26e5f16b1d663bacc3e0d7a9676c231c797ba29c2');
 assert(/^[0-9]+$/.test(process.env.GITHUB_RUN_ID));const u=new URL(raw);assert(['postgres:','postgresql:'].includes(u.protocol)&&u.password&&u.pathname==='/postgres'&&!u.hash);
 assert(!u.hostname.includes(prod)&&!u.username.includes(prod)&&['','5432','6543'].includes(u.port));
 const host=u.hostname,username=decodeURIComponent(u.username);
 assert(host==='db.'+test+'.supabase.co'&&username==='postgres'&&u.port!=='6543'||
  /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host)&&username==='postgres.'+test);
 for(const [k,v]of u.searchParams)assert(k==='sslmode'&&v==='require');
 assert(/^sha256:[a-f0-9]{64}$/.test(image)&&/^\/dev\/shm\/hw34-[a-zA-Z0-9]+$/.test(dir));
 const dbEnv={PATH:process.env.PATH,HOME:process.env.HOME,PGCONNECT_TIMEOUT:'12',PGDATABASE:'postgres',
   PGHOST:host,PGUSER:username,PGPASSWORD:decodeURIComponent(u.password),PGPORT:'5432',PGSSLMODE:'require',
   PGOPTIONS:'-c default_transaction_read_only=on -c statement_timeout=25000 -c lock_timeout=1500 -c idle_in_transaction_session_timeout=30000'};
 const args=['run','--rm','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user','postgres',
   '--log-driver=none','--name','hw-read-'+process.env.GITHUB_RUN_ID];
 for(const k of Object.keys(dbEnv))if(k.startsWith('PG'))args.push('--env',k);
 const fd=fs.openSync(dir+'/public.sql','wx',0o600);
 try{
  const result=spawnSync('docker',[...args,'--entrypoint','pg_dump',image,'--no-password','--schema-only','--strict-names',
     '--schema=public','--no-owner','--no-comments','--no-security-labels','--no-publications','--no-subscriptions',
     '--no-tablespaces','--lock-wait-timeout=1500'],{env:dbEnv,stdio:['ignore',fd,'ignore'],timeout:70000});
  if(result.status!==0)throw Error('refused');
  const bytes=fs.fstatSync(fd).size;assert(bytes>=1024&&bytes<48*1024*1024);
 }finally{fs.closeSync(fd)}
};
try{run();console.log('PASS isolated test source only · schema-only copy in runner memory')}
catch{console.error('STOP isolated test source or schema-only extraction unavailable. Details withheld.');process.exitCode=1}