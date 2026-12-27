import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const endpoint=new URL(process.env.MINUTA_TEST_DATABASE_URL);
assert.equal(endpoint.hostname,'127.0.0.1');
assert.equal(endpoint.pathname,'/eldion-message-fixture');
assert.equal(process.env.MINUTA_TEST_MIGRATION_CONFIRM,'MIGRATE_ONLY_ISOLATED_TEST_DATABASE');
const {default:pg}=await import(pathToFileURL(process.env.MINUTA_PG_MODULE));
const db=new pg.Client({connectionString:endpoint.href});
await db.connect();
const sql=readFileSync(new URL('../supabase-migration-v155.sql',import.meta.url),'utf8');
const start=sql.indexOf('create or replace function public.resolve_client_identity_session_v155(');
const token=randomBytes(32).toString('hex'),account=randomUUID(),other=randomUUID(),org=randomUUID();
try{
 await db.query('begin');
 await db.query('alter table public.client_identity_sessions_v155 add token_hash text,add last_seen_at timestamptz,add revoked_at timestamptz,add expires_at timestamptz');
 await db.query('alter function public.resolve_client_identity_session_v155(text) rename to synthetic_resolver');
 await db.query(sql.slice(start,sql.indexOf('$$;',start)+3));
 await db.query('insert into organizations(id) values($1)',[org]);
 await db.query('insert into client_accounts(id) values($1),($2)',[account,other]);
 await db.query("insert into client_identity_sessions_v155(id,client_account_id,session_scope,token_hash,expires_at) values(gen_random_uuid(),$1,'account',encode(extensions.digest($2::text,'sha256'),'hex'),now()+interval '1 hour')",[account,token]);
 await db.query('insert into message_center_settings_v162(organization_id,client_chat_enabled,support_enabled) values($1,true,false)',[org]);
 for(const [name,id] of [['own',account],['foreign',other],['unlinked',null]]){
  await db.query("insert into bookings(id,organization_id,booking_code,client_account_id) values(gen_random_uuid(),$1,$2,$3)",[org,name,id]);
 }
 await db.query('set local role anon');
 const check=name=>db.query('select public.get_minuta_client_message_capability_v162($1,$2) cap',[token,name]);
 const own=(await check('own')).rows[0].cap;
 assert.equal(own.client_chat_enabled,true);assert.equal(own.support_enabled,false);
 for(const name of ['foreign','unlinked','missing']){
  await db.query('savepoint invalid');
  await assert.rejects(check(name),e=>e.code==='42501',name);
  await db.query('rollback to invalid');
 }
 console.log('PASS v155 original resolver and v162 capability: own ON / support OFF, foreign, unlinked and missing denied. No sends.');
}finally{await db.query('rollback');await db.end()}
