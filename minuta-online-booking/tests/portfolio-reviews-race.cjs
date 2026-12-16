// Only for the disposable native harness. Never use app credentials or an existing database.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fixture,id,org,user,candidate,rollback}=require('./portfolio-reviews-db.cjs');
const config=fs.realpathSync(process.env.GROUP_NATIVE_CONFIG);
const tmp=path.dirname(config),root=fs.realpathSync(process.env.GROUP_NATIVE_OUTPUT);
assert.equal(path.dirname(tmp),root);assert.match(path.basename(tmp),/^qa-groups-[a-zA-Z0-9]{6}$/);
assert.equal(path.basename(config),'synthetic-config.json');
const c=JSON.parse(fs.readFileSync(config,'utf8'));
assert.equal(c.host,'127.0.0.1');assert.equal(c.database,'qa_groups_synthetic');
assert.equal(fs.realpathSync(c.folder),path.join(tmp,'cluster'));
const clients=[];
async function open(){
  const {Client}=require(process.env.GROUP_PG_MODULE);
  const db=new Client({host:c.host,port:c.port,user:'postgres',password:c.password,database:c.database,
    ssl:false,statement_timeout:9000,connectionTimeoutMillis:4000});
  await db.connect();clients.push(db);
  const v=(await db.query("select current_database() db,current_setting('data_directory') folder,host(inet_server_addr()) addr")).rows[0];
  assert.equal(v.db,c.database);assert.equal(v.addr,c.host);
  assert.equal(fs.realpathSync(v.folder).toLowerCase(),fs.realpathSync(c.folder).toLowerCase());
  db.exec=q=>db.query(q);return db;
}
const outcome=p=>p.then(()=>({code:'ok'}),e=>({code:e.code,message:e.message}));
(async()=>{
  const a=await open(),b=await open();
  assert.equal((await a.query("select count(*)::int n from pg_class where relnamespace='public'::regnamespace")).rows[0].n,0);
  const {sql,rows}=await fixture(a);
  if(process.env.REVIEW_REPRO!=='1'){
    await rows('update bookings set client_account_id=null where id=$1',[id(10)]);
    await assert.rejects(sql(candidate),/review_binding_preflight_failed/);await sql('rollback');
    assert.equal((await rows('select client_account_id from bookings where id=$1',[id(10)]))[0].client_account_id,null);
    assert.equal((await rows("select to_regclass('public.minuta_review_actions') x"))[0].x,null);
    await rows('update bookings set client_account_id=$1 where id=$2',[id(40),id(10)]);
  }
  await sql(candidate);
  if(process.env.REVIEW_REPRO!=='1'){
    await rows('update bookings set organization_id=$1 where id=$2',[id(50),id(11)]);
    await assert.rejects(sql(rollback),/review_binding_rollback_failed/);await sql('rollback');
    assert.equal((await rows('select organization_id from bookings where id=$1',[id(11)]))[0].organization_id,id(50));
    assert.equal((await rows('select count(*)::int n from minuta_review_bindings'))[0].n,3);
    await rows('update bookings set organization_id=$1 where id=$2',[org,id(11)]);
  }
  await sql(rollback);await sql(candidate);
  const submit=()=>a.query("select submit_booking_review('synthetic',$1,4,'Новая редакция')",[id(70)]);
  const legacy=()=>b.query('select set_booking_review_published($1,false)',[id(1)]);
  await b.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  await b.query('set role authenticated');
  await sql('begin');
  await rows('select id from bookings where id=$1 for update',[id(10)]);
  const pending=outcome(legacy());let waiting=false,finished=false;
  pending.then(()=>{finished=true});
  for(let i=0;i<100&&!finished;i++){
    if((await rows('select pg_backend_pid()=any(pg_blocking_pids($1)) blocked',[b.processID]))[0].blocked){waiting=true;break}
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  await sql('set local role anon');
  const writer=await outcome(submit());
  await sql(writer.code==='ok'?'commit':'rollback');
  const moderator=await pending;
  if(process.env.REVIEW_REPRO==='1'){
    assert.equal(waiting,true);
    assert.deepEqual([writer.code,moderator.code].sort(),['40P01','ok']);
    console.log(JSON.stringify({waiting,writer:writer.code,moderator:moderator.code}));return;
  }
  assert.equal(waiting,false);assert.equal(writer.code,'ok');
  assert.equal(moderator.code,'55P03');assert.equal(moderator.message,'review_busy');
  const state=async()=> (await rows('select review_text,published,moderation_revision::int rev from booking_reviews where id=$1',[id(1)]))[0];
  assert.deepEqual(await state(),{review_text:'Новая редакция',published:true,rev:1});
  await legacy();assert.deepEqual(await state(),{review_text:'Новая редакция',published:false,rev:2});
  const moderate=()=>b.query("select moderate_minuta_portfolio_review($1,$2,2,'show',null,false)",[org,id(1)]);
  await sql('begin');await rows('select id from bookings where id=$1 for update',[id(10)]);
  const blocked=await outcome(moderate());await sql('rollback');
  assert.equal(blocked.code,'55P03');assert.equal(blocked.message,'review_busy');
  assert.equal((await state()).rev,2);await moderate();assert.equal((await state()).rev,3);
  assert.equal((await rows('select count(*)::int n from minuta_review_actions'))[0].n,1);
  console.log('PASS install + rollback mismatch guards, v155 submit, v61 and new moderation busy, deliberate retry, one audit action');
})().catch(e=>{console.error(e.code,e.message?.slice(0,200),e.stack?.split('\n').filter(l=>l.includes(__filename)).slice(0,2));process.exitCode=1})
  .finally(async()=>{for(const db of clients)await db.end()});
