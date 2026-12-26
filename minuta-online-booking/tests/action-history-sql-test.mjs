// Run from minuta-online-booking with PGlite installed outside the project.
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {PGlite}=createRequire(import.meta.url)('@electric-sql/pglite');
const pg=new PGlite('memory://');
const sql=file=>readFileSync(file,'utf8').replaceAll('\r','');
const v93=sql('supabase-migration-v93.sql'),v97=sql('supabase-migration-v97.sql');
const patch=sql('scripts/action-history-candidate.sql'),undo=sql('scripts/action-history-rollback.sql');
const rows=async q=>(await pg.query(q)).rows;
const definitions=()=>rows("select oid,prosrc,proacl::text,proowner from pg_proc where proname like 'capture_minuta_%_event_v93' order by oid");
const PROD={booking:'DQpkZWNsYXJlIHZfZXZlbnQgdGV4dDsgdl9hY3RvciB1dWlkOj1hdXRoLnVpZCgpOyB2X3JvbGUgdGV4dDsgdl9vbGRfdmFsdWUgaW50ZWdlcjo9MDsgdl9uZXdfdmFsdWUgaW50ZWdlcjo9MDsNCmJlZ2luDQogaWYgdl9hY3RvciBpcyBub3QgbnVsbCB0aGVuIHNlbGVjdCBtZW1iZXJzaGlwLnJvbGUgaW50byB2X3JvbGUgZnJvbSBwdWJsaWMub3JnYW5pemF0aW9uX21lbWJlcnNoaXBzIG1lbWJlcnNoaXAgd2hlcmUgbWVtYmVyc2hpcC5vcmdhbml6YXRpb25faWQ9bmV3Lm9yZ2FuaXphdGlvbl9pZCBhbmQgbWVtYmVyc2hpcC51c2VyX2lkPXZfYWN0b3IgYW5kIG1lbWJlcnNoaXAuYWN0aXZlIGxpbWl0IDE7IGVuZCBpZjsNCiB2X3JvbGU6PWNvYWxlc2NlKHZfcm9sZSxjYXNlIHdoZW4gbmV3LmJvb2tpbmdfc291cmNlPSdjbGllbnRfb25saW5lJyB0aGVuICdjbGllbnQnIGVsc2UgJ3N5c3RlbScgZW5kKTsNCiBpZiB0Z19vcD0nSU5TRVJUJyB0aGVuDQogIHZfZXZlbnQ6PWNhc2UgbmV3LmJvb2tpbmdfc291cmNlIHdoZW4gJ3Byb3ZpZGVyX21hbnVhbCcgdGhlbiAnYm9va2luZ19jcmVhdGVkX21hbnVhbCcgd2hlbiAnYWRtaW5fbWFudWFsJyB0aGVuICdib29raW5nX2NyZWF0ZWRfYWRtaW4nIGVsc2UgJ2Jvb2tpbmdfY3JlYXRlZF9vbmxpbmUnIGVuZDsNCiAgdl9uZXdfdmFsdWU6PWNhc2Ugd2hlbiBuZXcuc3RhdHVzPSdjYW5jZWxsZWQnIHRoZW4gMCBlbHNlIHB1YmxpYy5taW51dGFfYm9va2luZ192YWx1ZV92OTModG9fanNvbmIobmV3KSxuZXcuaWQpIGVuZDsNCiBlbHNlDQogIHZfb2xkX3ZhbHVlOj1jYXNlIHdoZW4gb2xkLnN0YXR1cz0nY2FuY2VsbGVkJyB0aGVuIDAgZWxzZSBwdWJsaWMubWludXRhX2Jvb2tpbmdfdmFsdWVfdjkzKHRvX2pzb25iKG9sZCksb2xkLmlkKSBlbmQ7DQogIHZfbmV3X3ZhbHVlOj1jYXNlIHdoZW4gbmV3LnN0YXR1cz0nY2FuY2VsbGVkJyB0aGVuIDAgZWxzZSBwdWJsaWMubWludXRhX2Jvb2tpbmdfdmFsdWVfdjkzKHRvX2pzb25iKG5ldyksbmV3LmlkKSBlbmQ7DQogIHZfZXZlbnQ6PWNhc2Ugd2hlbiBvbGQuc3RhdHVzIGlzIGRpc3RpbmN0IGZyb20gbmV3LnN0YXR1cyBhbmQgbmV3LnN0YXR1cz0nY2FuY2VsbGVkJyB0aGVuICdib29raW5nX2NhbmNlbGxlZCcgd2hlbiBvbGQuc3RhdHVzPSdjYW5jZWxsZWQnIGFuZCBuZXcuc3RhdHVzIGlzIGRpc3RpbmN0IGZyb20gb2xkLnN0YXR1cyB0aGVuICdib29raW5nX3Jlc3RvcmVkJyB3aGVuIG9sZC5ib29raW5nX2RhdGUgaXMgZGlzdGluY3QgZnJvbSBuZXcuYm9va2luZ19kYXRlIG9yIG9sZC5ib29raW5nX3RpbWUgaXMgZGlzdGluY3QgZnJvbSBuZXcuYm9va2luZ190aW1lIHRoZW4gJ2Jvb2tpbmdfcmVzY2hlZHVsZWQnIHdoZW4gb2xkLnBlcmZvcm1lcl9pZCBpcyBkaXN0aW5jdCBmcm9tIG5ldy5wZXJmb3JtZXJfaWQgdGhlbiAncGVyZm9ybWVyX2NoYW5nZWQnIHdoZW4gb2xkLnNlcnZpY2VfaWQgaXMgZGlzdGluY3QgZnJvbSBuZXcuc2VydmljZV9pZCB0aGVuICdzZXJ2aWNlX2NoYW5nZWQnIHdoZW4gb2xkLmR1cmF0aW9uX21pbnV0ZXMgaXMgZGlzdGluY3QgZnJvbSBuZXcuZHVyYXRpb25fbWludXRlcyB0aGVuICdkdXJhdGlvbl9jaGFuZ2VkJyBlbHNlICdib29raW5nX3VwZGF0ZWQnIGVuZDsNCiAgaWYgdl9ldmVudD0nYm9va2luZ191cGRhdGVkJyBhbmQgdl9vbGRfdmFsdWU9dl9uZXdfdmFsdWUgdGhlbiByZXR1cm4gbmV3OyBlbmQgaWY7DQogZW5kIGlmOw0KIGluc2VydCBpbnRvIHB1YmxpYy5ib29raW5nX2V2ZW50cyhvcmdhbml6YXRpb25faWQsYm9va2luZ19pZCxwZXJmb3JtZXJfaWQsZXZlbnRfdHlwZSxhY3Rvcl91c2VyX2lkLGFjdG9yX3JvbGUscHJldmlvdXNfYm9va2luZ19kYXRlLGJvb2tpbmdfZGF0ZSxkZWx0YV9wbGFubmVkX3J1YixkZWx0YV9kdXJhdGlvbl9taW51dGVzLGRldGFpbHMpDQogdmFsdWVzKG5ldy5vcmdhbml6YXRpb25faWQsbmV3LmlkLG5ldy5wZXJmb3JtZXJfaWQsdl9ldmVudCx2X2FjdG9yLHZfcm9sZSxjYXNlIHdoZW4gdGdfb3A9J1VQREFURScgdGhlbiBvbGQuYm9va2luZ19kYXRlIGVuZCxuZXcuYm9va2luZ19kYXRlLHZfbmV3X3ZhbHVlLXZfb2xkX3ZhbHVlLGNhc2Ugd2hlbiB0Z19vcD0nVVBEQVRFJyB0aGVuIGNvYWxlc2NlKG5ldy5kdXJhdGlvbl9taW51dGVzLDApLWNvYWxlc2NlKG9sZC5kdXJhdGlvbl9taW51dGVzLDApIGVsc2UgY29hbGVzY2UobmV3LmR1cmF0aW9uX21pbnV0ZXMsMCkgZW5kLGpzb25iX2J1aWxkX29iamVjdCgnb2xkX3RpbWUnLGNhc2Ugd2hlbiB0Z19vcD0nVVBEQVRFJyB0aGVuIG9sZC5ib29raW5nX3RpbWUgZW5kLCduZXdfdGltZScsbmV3LmJvb2tpbmdfdGltZSwnb2xkX3N0YXR1cycsY2FzZSB3aGVuIHRnX29wPSdVUERBVEUnIHRoZW4gb2xkLnN0YXR1cyBlbmQsJ25ld19zdGF0dXMnLG5ldy5zdGF0dXMsJ29sZF9zZXJ2aWNlX2lkJyxjYXNlIHdoZW4gdGdfb3A9J1VQREFURScgdGhlbiBvbGQuc2VydmljZV9pZCBlbmQsJ25ld19zZXJ2aWNlX2lkJyxuZXcuc2VydmljZV9pZCwnc291cmNlJyxuZXcuYm9va2luZ19zb3VyY2UpKTsNCiByZXR1cm4gbmV3Ow0KZW5kIA==',outcome:'DQpkZWNsYXJlIHZfYm9va2luZyBwdWJsaWMuYm9va2luZ3Mlcm93dHlwZTsgdl9ldmVudCB0ZXh0OyB2X29sZF9yZWNlaXZlZCBpbnRlZ2VyOj0wOyB2X25ld19yZWNlaXZlZCBpbnRlZ2VyOj0wOyB2X29sZF9jb21wbGV0ZWQgaW50ZWdlcjo9MDsgdl9uZXdfY29tcGxldGVkIGludGVnZXI6PTA7IHZfb2xkX21pbnV0ZXMgaW50ZWdlcjo9MDsgdl9uZXdfbWludXRlcyBpbnRlZ2VyOj0wOyB2X2FjdG9yIHV1aWQ6PWF1dGgudWlkKCk7IHZfcm9sZSB0ZXh0Ow0KYmVnaW4NCiBzZWxlY3QgKiBpbnRvIHZfYm9va2luZyBmcm9tIHB1YmxpYy5ib29raW5ncyB3aGVyZSBpZD1uZXcuYm9va2luZ19pZDsgaWYgdl9ib29raW5nLmlkIGlzIG51bGwgdGhlbiByZXR1cm4gbmV3OyBlbmQgaWY7DQogaWYgdl9hY3RvciBpcyBub3QgbnVsbCB0aGVuIHNlbGVjdCBtZW1iZXJzaGlwLnJvbGUgaW50byB2X3JvbGUgZnJvbSBwdWJsaWMub3JnYW5pemF0aW9uX21lbWJlcnNoaXBzIG1lbWJlcnNoaXAgd2hlcmUgbWVtYmVyc2hpcC5vcmdhbml6YXRpb25faWQ9dl9ib29raW5nLm9yZ2FuaXphdGlvbl9pZCBhbmQgbWVtYmVyc2hpcC51c2VyX2lkPXZfYWN0b3IgYW5kIG1lbWJlcnNoaXAuYWN0aXZlIGxpbWl0IDE7IGVuZCBpZjsNCiB2X3JvbGU6PWNvYWxlc2NlKHZfcm9sZSwnc3lzdGVtJyk7DQogaWYgdGdfb3A9J1VQREFURScgYW5kIG9sZC52aXNpdF9zdGF0dXM9J2NvbXBsZXRlZCcgdGhlbiB2X29sZF9yZWNlaXZlZDo9Z3JlYXRlc3QoY29hbGVzY2Uob2xkLmFtb3VudF9ydWIsMCksMCk7IHZfb2xkX2NvbXBsZXRlZDo9Z3JlYXRlc3QoY29hbGVzY2Uob2xkLmNhbGN1bGF0ZWRfYW1vdW50X3J1YixwdWJsaWMubWludXRhX2Jvb2tpbmdfdmFsdWVfdjkzKHRvX2pzb25iKHZfYm9va2luZyksdl9ib29raW5nLmlkKSksMCk7IHZfb2xkX21pbnV0ZXM6PWdyZWF0ZXN0KGNvYWxlc2NlKG9sZC5hY3R1YWxfZHVyYXRpb25fbWludXRlcyx2X2Jvb2tpbmcuZHVyYXRpb25fbWludXRlcywwKSwwKTsgZW5kIGlmOw0KIGlmIG5ldy52aXNpdF9zdGF0dXM9J2NvbXBsZXRlZCcgdGhlbiB2X25ld19yZWNlaXZlZDo9Z3JlYXRlc3QoY29hbGVzY2UobmV3LmFtb3VudF9ydWIsMCksMCk7IHZfbmV3X2NvbXBsZXRlZDo9Z3JlYXRlc3QoY29hbGVzY2UobmV3LmNhbGN1bGF0ZWRfYW1vdW50X3J1YixwdWJsaWMubWludXRhX2Jvb2tpbmdfdmFsdWVfdjkzKHRvX2pzb25iKHZfYm9va2luZyksdl9ib29raW5nLmlkKSksMCk7IHZfbmV3X21pbnV0ZXM6PWdyZWF0ZXN0KGNvYWxlc2NlKG5ldy5hY3R1YWxfZHVyYXRpb25fbWludXRlcyx2X2Jvb2tpbmcuZHVyYXRpb25fbWludXRlcywwKSwwKTsgZW5kIGlmOw0KIHZfZXZlbnQ6PWNhc2Ugd2hlbiAodGdfb3A9J0lOU0VSVCcgb3Igb2xkLnZpc2l0X3N0YXR1cyBpcyBkaXN0aW5jdCBmcm9tIG5ldy52aXNpdF9zdGF0dXMpIGFuZCBuZXcudmlzaXRfc3RhdHVzPSdjb21wbGV0ZWQnIHRoZW4gJ3Zpc2l0X2NvbXBsZXRlZCcgd2hlbiAodGdfb3A9J0lOU0VSVCcgb3Igb2xkLnZpc2l0X3N0YXR1cyBpcyBkaXN0aW5jdCBmcm9tIG5ldy52aXNpdF9zdGF0dXMpIGFuZCBuZXcudmlzaXRfc3RhdHVzPSdub19zaG93JyB0aGVuICd2aXNpdF9ub19zaG93JyB3aGVuIHRnX29wPSdVUERBVEUnIGFuZCBvbGQudmlzaXRfc3RhdHVzIGluICgnY29tcGxldGVkJywnbm9fc2hvdycpIGFuZCBuZXcudmlzaXRfc3RhdHVzPSdzY2hlZHVsZWQnIHRoZW4gJ3Zpc2l0X3Jlb3BlbmVkJyB3aGVuIHZfbmV3X3JlY2VpdmVkIGlzIGRpc3RpbmN0IGZyb20gdl9vbGRfcmVjZWl2ZWQgYW5kIHZfb2xkX3JlY2VpdmVkPTAgYW5kIHZfbmV3X3JlY2VpdmVkPjAgdGhlbiAncGF5bWVudF9yZWNlaXZlZCcgd2hlbiB2X25ld19yZWNlaXZlZCBpcyBkaXN0aW5jdCBmcm9tIHZfb2xkX3JlY2VpdmVkIHRoZW4gJ3BheW1lbnRfYWRqdXN0ZWQnIHdoZW4gdGdfb3A9J1VQREFURScgYW5kIG9sZC5hY3R1YWxfZHVyYXRpb25fbWludXRlcyBpcyBkaXN0aW5jdCBmcm9tIG5ldy5hY3R1YWxfZHVyYXRpb25fbWludXRlcyB0aGVuICdkdXJhdGlvbl9jaGFuZ2VkJyB3aGVuIHRnX29wPSdVUERBVEUnIGFuZCBvbGQucGF5bWVudF9tZXRob2QgaXMgZGlzdGluY3QgZnJvbSBuZXcucGF5bWVudF9tZXRob2QgdGhlbiAncGF5bWVudF9tZXRob2RfY2hhbmdlZCcgZWxzZSBudWxsIGVuZDsNCiBpZiB2X2V2ZW50IGlzIG51bGwgdGhlbiByZXR1cm4gbmV3OyBlbmQgaWY7DQogaW5zZXJ0IGludG8gcHVibGljLmJvb2tpbmdfZXZlbnRzKG9yZ2FuaXphdGlvbl9pZCxib29raW5nX2lkLHBlcmZvcm1lcl9pZCxldmVudF90eXBlLGFjdG9yX3VzZXJfaWQsYWN0b3Jfcm9sZSxib29raW5nX2RhdGUsZGVsdGFfY29tcGxldGVkX3J1YixkZWx0YV9yZWNlaXZlZF9ydWIsZGVsdGFfZHVyYXRpb25fbWludXRlcyxkZXRhaWxzKQ0KIHZhbHVlcyh2X2Jvb2tpbmcub3JnYW5pemF0aW9uX2lkLHZfYm9va2luZy5pZCx2X2Jvb2tpbmcucGVyZm9ybWVyX2lkLHZfZXZlbnQsdl9hY3Rvcix2X3JvbGUsdl9ib29raW5nLmJvb2tpbmdfZGF0ZSx2X25ld19jb21wbGV0ZWQtdl9vbGRfY29tcGxldGVkLHZfbmV3X3JlY2VpdmVkLXZfb2xkX3JlY2VpdmVkLHZfbmV3X21pbnV0ZXMtdl9vbGRfbWludXRlcyxqc29uYl9idWlsZF9vYmplY3QoJ29sZF92aXNpdF9zdGF0dXMnLGNhc2Ugd2hlbiB0Z19vcD0nVVBEQVRFJyB0aGVuIG9sZC52aXNpdF9zdGF0dXMgZW5kLCduZXdfdmlzaXRfc3RhdHVzJyxuZXcudmlzaXRfc3RhdHVzLCdvbGRfcGF5bWVudF9tZXRob2QnLGNhc2Ugd2hlbiB0Z19vcD0nVVBEQVRFJyB0aGVuIG9sZC5wYXltZW50X21ldGhvZCBlbmQsJ25ld19wYXltZW50X21ldGhvZCcsbmV3LnBheW1lbnRfbWV0aG9kLCdvbGRfYW1vdW50X3J1YicsY2FzZSB3aGVuIHRnX29wPSdVUERBVEUnIHRoZW4gb2xkLmFtb3VudF9ydWIgZW5kLCduZXdfYW1vdW50X3J1YicsbmV3LmFtb3VudF9ydWIpKTsNCiByZXR1cm4gbmV3Ow0KZW5kIA=='};
const restoreProd=async(oid,b64)=>{
  const body=Buffer.from(b64,'base64').toString('utf8');
  const cur=(await rows("select pg_get_functiondef("+oid+") d"))[0].d;
  const a=cur.indexOf('$function$')+10,b=cur.lastIndexOf('$function$');
  assert.ok(a>10&&b>a);
  await pg.exec(cur.slice(0,a)+body+cur.slice(b));
};
try{
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
    create table organization_memberships(organization_id uuid,user_id uuid,role text,active boolean);
    create table services(id uuid,name text,price_rub int,duration_minutes int);
    create table performer_profiles(id uuid,display_name text);
    create table bookings(id uuid,organization_id uuid,performer_id uuid,booking_date date,booking_time time,status text,
      duration_minutes int,booking_source text,original_price_rub int,service_id uuid,client_name text);
    create table booking_outcomes(booking_id uuid,visit_status text,amount_rub int,actual_duration_minutes int,calculated_amount_rub int,payment_method text);
    create table booking_events(id serial,organization_id uuid,booking_id uuid,performer_id uuid,event_type text,actor_user_id uuid,actor_role text,
      previous_booking_date date,booking_date date,delta_planned_rub int,delta_received_rub int,delta_completed_rub int,delta_duration_minutes int,
      details jsonb,performer_name_snapshot text,service_name_snapshot text,client_name_snapshot text);
    ${v93.slice(v93.indexOf('create or replace function public.minuta_booking_value_v93'),v93.indexOf('create or replace function public.get_minuta_booking_events('))}
    ${v97.slice(v97.indexOf('create or replace function public.snapshot_minuta_booking_event_v97'),v97.indexOf('for each row execute function public.snapshot_minuta_booking_event_v97();')+'for each row execute function public.snapshot_minuta_booking_event_v97();'.length)}
    insert into performer_profiles values(auth.uid(),'Первый'),('00000000-0000-0000-0000-000000000002','Второй');
    insert into organization_memberships values(auth.uid(),auth.uid(),'owner',true);
    insert into bookings values(auth.uid(),auth.uid(),auth.uid(),'2026-12-01','10:00','pending',40,'provider_manual',1000,null,'Тест');
  `);
  const baseline=await definitions();
  assert.equal(baseline.length,2);
  await pg.exec(patch);
  await pg.exec(`
    update bookings set booking_date='2026-12-03',booking_time='11:00',performer_id='00000000-0000-0000-0000-000000000002',duration_minutes=50,original_price_rub=1200;
    update bookings set status='confirmed';
    insert into booking_outcomes values(auth.uid(),'completed',0,50,1200,'cash');
    update booking_outcomes set amount_rub=900,actual_duration_minutes=55;
    update booking_outcomes set calculated_amount_rub=1400;
  `);
  const events=()=>rows('select * from booking_events order by id');
  const e=await events();
  assert.equal(e.length,6);
  assert.equal(e[0].details.new_duration_minutes,undefined);
  assert.equal(e[1].details.old_performer_name,'Первый');
  assert.equal(e[1].performer_name_snapshot,'Второй');
  assert.equal(e[1].details.old_duration_minutes,40);
  assert.equal(e[1].details.new_planned_rub,1200);
  assert.equal(e[2].details.new_status,'confirmed');
  assert.equal(e[4].details.old_amount_rub,0);
  assert.equal(e[4].details.new_actual_minutes,55);
  assert.equal(e[5].details.new_calculated_rub,1400);
  assert.ok(e.every(x=>x.actor_role==='owner'));
  await pg.exec(undo);
  assert.deepEqual(await definitions(),baseline);
  assert.deepEqual(await events(),e);
  await pg.exec(patch);
  await assert.rejects(pg.exec(patch),/Unexpected/);
  await pg.exec('rollback');
  await pg.exec(undo);
  assert.deepEqual(await definitions(),baseline);
  const ids=Object.fromEntries((await rows("select oid,proname from pg_proc where proname like 'capture_minuta_%_event_v93'")).map(x=>[x.proname,x.oid]));
  await restoreProd(ids.capture_minuta_booking_event_v93,PROD.booking);
  await restoreProd(ids.capture_minuta_outcome_event_v93,PROD.outcome);
  const prodBase=await definitions();
  assert.deepEqual(await rows("select proname,md5(prosrc) m,md5(replace(prosrc,chr(13),'')) n from pg_proc where proname like 'capture_minuta_%_event_v93' order by proname"),[
    {proname:'capture_minuta_booking_event_v93',m:'0ed42e2c6d8a33f847b9c8f8d1d8b7dd',n:'bd12cd7f9b824336c5800774e946abbf'},
    {proname:'capture_minuta_outcome_event_v93',m:'9f8f5efa4d80aa8794b136826a3ee70b',n:'a47cb0d44c316e789082da119f2d679d'}]);
  await pg.exec(`
    truncate booking_events restart identity;
    update bookings set booking_date='2026-12-01',booking_time='10:00',performer_id=auth.uid(),duration_minutes=40,original_price_rub=1000,status='pending';
    delete from booking_outcomes;
  `);
  await pg.exec(patch);
  assert.deepEqual(await rows("select proname,md5(prosrc) m from pg_proc where proname like 'capture_minuta_%_event_v93' order by proname"),[
    {proname:'capture_minuta_booking_event_v93',m:'d2638fcadd6abdeb7f561238b3e268d5'},
    {proname:'capture_minuta_outcome_event_v93',m:'c57a2efb5c7f5a483f517db20ddfd1d2'}]);
  await pg.exec(`
    update bookings set booking_date='2026-12-03',booking_time='11:00',performer_id='00000000-0000-0000-0000-000000000002',duration_minutes=50,original_price_rub=1200;
    update bookings set status='confirmed';
    insert into booking_outcomes values(auth.uid(),'completed',0,50,1200,'cash');
    update booking_outcomes set amount_rub=900,actual_duration_minutes=55;
    update booking_outcomes set calculated_amount_rub=1400;
  `);
  const e2=await events();
  assert.equal(e2.length,6);
  assert.equal(e2[1].details.old_performer_name,'Первый');
  assert.equal(e2[1].performer_name_snapshot,'Второй');
  assert.equal(e2[2].details.new_status,'confirmed');
  assert.equal(e2[4].details.new_actual_minutes,55);
  assert.equal(e2[5].details.new_calculated_rub,1400);
  await pg.exec(undo);
  assert.deepEqual(await definitions(),prodBase);
  assert.deepEqual(await events(),e2);
  console.log('PASS isolated v93/v97 snapshots, history, rollback, reapply, drift, prod CRLF restore');
}finally{await pg.close()}
