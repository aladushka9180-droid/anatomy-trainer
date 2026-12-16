const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto'),{execFileSync}=require('node:child_process');
const bin=process.env.GROUP_POSTGRES_BIN,pgModule=process.env.GROUP_PG_MODULE,out=process.env.GROUP_NATIVE_OUTPUT;
assert.ok(process.argv.length===2||process.argv.length===3&&process.argv[2]==='--reminder-only');
const suites=process.argv[2]==='--reminder-only'?['group-reminder-candidate-pglite-test.mjs']:['group-finance-candidate-pglite-test.mjs','group-reminder-candidate-pglite-test.mjs'];
assert.ok(bin&&pgModule&&out);fs.mkdirSync(out,{recursive:true});const root=fs.realpathSync(out);
const tmp=fs.mkdtempSync(path.join(root,'qa-groups-')),folder=path.join(tmp,'cluster'),password=randomBytes(30).toString('hex'),host='127.0.0.1';
const env={...process.env};for(const key of Object.keys(env))if(/^PG/i.test(key))delete env[key];
const pg=(name,args)=>execFileSync(path.join(bin,name+'.exe'),args,{env,windowsHide:true,cwd:tmp,encoding:'utf8',stdio:name==='pg_ctl'?'ignore':['ignore','pipe','pipe'],timeout:45000});
let started=false,admin,stage='init';const evidence=[];
(async()=>{try{
 const server=net.createServer();await new Promise(resolve=>server.listen(0,host,resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));
 const version=pg('postgres',['--version']).trim();assert.ok(version.includes('17.6'));
 const pass=path.join(tmp,'init.txt');fs.writeFileSync(pass,password+'\n',{flag:'wx',mode:0o600});
 pg('initdb',['-D',folder,'--no-locale','--encoding=UTF8','-U','postgres','--auth=scram-sha-256','--pwfile='+pass,'--no-sync']);fs.unlinkSync(pass);
 pg('pg_ctl',['-D',folder,'-l',path.join(tmp,'synthetic.log'),'-o','-h 127.0.0.1 -p '+port+' -c shared_buffers=16MB -c max_connections=12 -c max_wal_senders=0','-w','-t','25','start']);started=true;
 const {Client}=require(pgModule);admin=new Client({host,port,user:'postgres',password,database:'postgres',ssl:false});await admin.connect();
 const a=(await admin.query("select current_database() db,current_setting('data_directory') folder,host(inet_server_addr()) addr")).rows[0];
 assert.equal(a.db,'postgres');assert.equal(a.addr,host);assert.equal(fs.realpathSync(a.folder).toLowerCase(),fs.realpathSync(folder).toLowerCase());
 const config=path.join(tmp,'synthetic-config.json');fs.writeFileSync(config,JSON.stringify({host,port,password,database:'qa_groups_synthetic',folder}),{flag:'wx',mode:0o600});
 for(const file of suites){
  stage=file;await admin.query('create database qa_groups_synthetic template template0');
  const result=execFileSync(process.execPath,[path.join(__dirname,file)],{env:{...env,GROUP_NATIVE_CONFIG:config},windowsHide:true,encoding:'utf8',timeout:90000});
  evidence.push({file,result:result.trim()});await admin.query('drop database qa_groups_synthetic');
  await admin.query('drop role anon,authenticated,service_role');
 }
 fs.writeFileSync(path.join(root,'report.json'),JSON.stringify({version,sha:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),proof:'New empty local cluster, loopback and exact data_directory verified. Synthetic roles/records only. No delivery, production or restored database.',evidence},null,2));
 console.log('PASS native PostgreSQL '+version+', '+evidence.length+' suites');
}catch(e){console.error(stage,String(e.message).replaceAll(password,'[hidden]').slice(0,500));process.exitCode=1;}
finally{
 await admin?.end().catch(()=>{});
 if(started||fs.existsSync(path.join(folder,'postmaster.pid')))pg('pg_ctl',['-D',folder,'-m','fast','-w','-t','25','stop']);
 assert.ok(!fs.existsSync(path.join(folder,'postmaster.pid')));
 const real=fs.realpathSync(tmp);assert.equal(path.dirname(real),root);assert.ok(/^qa-groups-[a-zA-Z0-9]{6}$/.test(path.basename(real)));
 fs.rmSync(real,{recursive:true});
}})();
