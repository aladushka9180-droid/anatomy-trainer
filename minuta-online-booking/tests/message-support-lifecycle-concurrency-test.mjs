// Real concurrent PostgreSQL connections; synthetic localhost fixture only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const endpoint=new URL(process.env.MINUTA_TEST_DATABASE_URL);
assert.equal(endpoint.hostname,'127.0.0.1');
assert.equal(endpoint.pathname,'/eldion-message-fixture');
assert.equal(process.env.MINUTA_TEST_MIGRATION_CONFIRM,'MIGRATE_ONLY_ISOLATED_TEST_DATABASE');
const {default:pg}=await import(pathToFileURL(process.env.MINUTA_PG_MODULE));
const connections=[];
async function connect(actor=null){
 const db=new pg.Client({connectionString:endpoint.href});await db.connect();connections.push(db);
 await db.query("set statement_timeout='10s';set lock_timeout='8s'");
 if(actor){await db.query('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false)",[actor]);}
 return db;
}
const value=async(db,sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
try{
 const admin=await connect();
 assert.ok(await value(admin,"select to_regprocedure('public.resolve_minuta_support_request_v1(uuid,uuid)') is not null"),'Run isolated lifecycle setup first');
 const owner=randomUUID(),agents=[randomUUID(),randomUUID()],org=randomUUID();
 await admin.query('begin');
 await admin.query('insert into auth.users(id) values($1),($2),($3)',[owner,...agents]);
 await admin.query('insert into organizations(id) values($1)',[org]);
 await admin.query("insert into organization_memberships values($1,$2,'owner',true)",[org,owner]);
 await admin.query("insert into message_center_settings_v162(organization_id,support_enabled) values($1,true)",[org]);
 await admin.query("insert into message_support_agents_v162(user_id,support_role,active) values($1,'agent',true),($2,'agent',true)",agents);
 await admin.query('commit');
 const requester=await connect(owner);
 const opened=await value(requester,'select public.open_minuta_provider_support_v162($1,$2,$3)',[org,randomUUID(),'Изолированная проверка гонки']);
 const workers=await Promise.all(agents.map(connect));
 const claims=await Promise.allSettled(workers.map(db=>value(db,'select public.claim_minuta_support_request_v1($1,$2)',[opened.support_request_id,randomUUID()])));
 assert.equal(claims.filter(result=>result.status==='fulfilled').length,1,'Only one operator may acquire an unassigned request');
 const denied=claims.find(result=>result.status==='rejected');
 assert.equal(denied.reason.message,'support_request_unavailable');
 const winnerIndex=claims.findIndex(result=>result.status==='fulfilled');
 const winner=workers[winnerIndex],loser=workers[1-winnerIndex],winnerId=agents[winnerIndex];
 assert.equal(await value(admin,'select assigned_support_user_id from message_support_requests_v162 where id=$1',[opened.support_request_id]),winnerId);
 assert.equal(await value(admin,"select count(*)::int from message_participants_v162 where conversation_id=$1 and participant_kind='support_user'",[opened.conversation_id]),1);
 await assert.rejects(value(loser,'select public.get_minuta_support_message_timeline_v162($1)',[opened.conversation_id]),error=>error.code==='42501');
 await value(winner,'select public.send_minuta_support_message_v162($1,$2,$3)',[opened.conversation_id,randomUUID(),'Ответ единственного оператора']);
 const duplicate=await connect(winnerId),nonce=randomUUID();
 const resolutions=await Promise.all([winner,duplicate].map(db=>value(db,'select public.resolve_minuta_support_request_v1($1,$2)',[opened.support_request_id,nonce])));
 assert.ok(resolutions.every(result=>result.state==='resolved'&&result.conversation_id===opened.conversation_id));
 assert.equal(await value(admin,"select count(*)::int from message_audit_events_v162 where conversation_id=$1 and event_type='support_request_resolved'",[opened.conversation_id]),1);
 assert.equal(await value(admin,"select count(*)::int from message_idempotency_receipts_v162 where actor_key=$1 and operation='resolve_support_v1' and request_id=$2",['support:'+winnerId,nonce]),1);
 assert.equal(await value(admin,'select state from message_conversations_v162 where id=$1',[opened.conversation_id]),'closed');
 await assert.rejects(value(winner,'select public.claim_minuta_support_request_v1($1,$2)',[opened.support_request_id,randomUUID()]),error=>error.message==='support_request_unavailable');
 console.log('PASS: native simultaneous operator claim has one winner; losing operator denied; duplicate concurrent resolution has one receipt and audit event; closed request cannot be acquired');
}finally{await Promise.allSettled(connections.map(db=>db.end()));}
