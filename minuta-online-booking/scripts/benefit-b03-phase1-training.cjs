'use strict';
// Phase 1 (day D) of the B03 working acceptance on isolated synthetic training data in the production contour.
// Attempt 3: fixed UTC window, one dispatch, two untouched earlier cohorts.
// Runs only inside the 20:00-24:00 UTC window (organization date = UTC date + 1); otherwise aborts read-only.
// Logs and sealed evidence carry no secrets: no JWT, password, database URL, public_code, client name or phone.

const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const EXPECTED_TAG = 'b03-phase1-a3-20261226';
const EXPECTED_DATE = '2026-12-26';
function cohortHex(commit) {
  return crypto.createHash('sha256').update('B03/attempt3/' + commit).digest('hex').slice(0, 16);
}
function identityReceipt(commit, runId, ids) {
  const fields = ['B03/attempt3', commit, runId, ids.slug, ids.org, ids.owner, ids.loc,
    ids.client, ids.product, ids.instrument, ids.b1, ids.b2, ids.b3];
  if (!fields.every(v => typeof v === 'string' && v.length)) throw new Error('incomplete_identity');
  return crypto.createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

const EXPECTED_REF = 'cawexmmrqjvothcbgjxr';
const SEAL_INFO = 'B03T';
const SEAL_PAD_BYTES = 20480;
const SEAL_CHUNK_CHARS = 1200;
const SEAL_PUBLIC_KEY = 'MCowBQYDK2VuAyEAZmOBXDNpamk8pL5qPaPvU2nftUahRoJQYUB4TchJylo=';
const SYNTHETIC_PHONE = '70000000001'; // first cohort (2026-12-17) training phone; kept only for the read-only prior-cohort guard
const SYNTHETIC_PHONE_PREFIX = '70';
const syntheticPhoneFor = runHex => {
  if (!/^[0-9a-f]{16}$/.test(String(runHex))) throw new Error('bad run hex');
  const n = BigInt('0x' + runHex.slice(0, 8)) % 1000000000n;
  return SYNTHETIC_PHONE_PREFIX + (n === 1n ? 2n : n).toString().padStart(9, '0'); // never equals the first cohort phone
};
const SYNTHETIC_TIMEZONE = 'Europe/Samara';
const SYNTHETIC_SLUG_PREFIX = 'b03-training-';
const PRODUCT_VALIDITY_DAYS = 30;
const BOOKING_PRICE_RUB = 1000;
const FACE_VALUE_RUB = 5000;
const SALE_PRICE_RUB = 4500;
const RPC_LIMIT = 12;
const SNAPSHOT_LIMIT = 5;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class StageError extends Error {
  constructor(stage, code, extra) {
    super(stage + ':' + code);
    this.stage = stage;
    this.code = code;
    Object.assign(this, extra || {});
  }
}

const isUuid = v => typeof v === 'string' && UUID_RE.test(v);
const sqlLit = s => {
  if (typeof s !== 'string' || !/^[0-9A-Za-z_-]+$/.test(s)) throw new Error('unsafe literal');
  return "'" + s + "'";
};
const dateLit = d => {
  if (typeof d !== 'string' || !DATE_RE.test(d)) throw new Error('bad date literal');
  return "date '" + d + "'";
};
const addDays = (dateStr, days) => {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const uuidLit = v => {
  if (v === null || v === undefined) return 'null::uuid';
  if (!isUuid(v)) throw new Error('bad uuid');
  return "'" + v + "'::uuid";
};
const uuidList = arr => {
  if (!Array.isArray(arr) || !arr.length) return 'null::uuid';
  return arr.map(uuidLit).join(',');
};

function sealFor(value, context, receiverB64) {
  const receiver = crypto.createPublicKey({ type: 'spki', format: 'der', key: Buffer.from(receiverB64, 'base64') });
  const pair = crypto.generateKeyPairSync('x25519');
  const shared = crypto.diffieHellman({ privateKey: pair.privateKey, publicKey: receiver });
  const key = crypto.hkdfSync('sha256', shared, Buffer.from(context), Buffer.from(SEAL_INFO), 32);
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const bytes = Buffer.from(JSON.stringify(value), 'utf8');
  if (bytes.length > SEAL_PAD_BYTES) throw new Error('seal payload exceeds pad');
  const pad = Buffer.alloc(SEAL_PAD_BYTES, 32);
  bytes.copy(pad);
  const payload = Buffer.concat([cipher.update(pad), cipher.final()]);
  return Buffer.concat([pair.publicKey.export({ type: 'spki', format: 'der' }), nonce, cipher.getAuthTag(), payload]).toString('base64');
}
function splitSealed(b64, size) {
  const parts = [];
  for (let i = 0; i < b64.length; i += size) parts.push(b64.slice(i, i + size));
  return parts;
}
function openSealed(b64, context, privateKey) {
  const data = Buffer.from(b64, 'base64');
  if (data.length !== 44 + 12 + 16 + SEAL_PAD_BYTES) throw new Error('sealed length');
  const sender = crypto.createPublicKey({ type: 'spki', format: 'der', key: data.subarray(0, 44) });
  const key = crypto.hkdfSync('sha256', crypto.diffieHellman({ privateKey, publicKey: sender }), Buffer.from(context), Buffer.from(SEAL_INFO), 32);
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(44, 56));
  cipher.setAuthTag(data.subarray(56, 72));
  const plain = Buffer.concat([cipher.update(data.subarray(72)), cipher.final()]);
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 32) end--;
  return JSON.parse(plain.subarray(0, end).toString('utf8'));
}

function preflightSql(runHex) {
  const phone = syntheticPhoneFor(runHex);
  return [
    'begin;',
    'set local row_security=off;',
    "set local statement_timeout='15s';",
    "set local lock_timeout='3s';",
    'set local search_path=pg_catalog,public;',
    'select jsonb_build_object(',
    " 'server_major',(current_setting('server_version_num')::integer/10000),",
    " 'db_utc',to_char(now() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),",
    " 'utc_date',to_char(now() at time zone 'UTC','YYYY-MM-DD'),",
    " 'utc_hour',to_char(now() at time zone 'UTC','HH24')::int,",
    " 'samara_date',to_char(pg_catalog.timezone('" + SYNTHETIC_TIMEZONE + "',clock_timestamp()),'YYYY-MM-DD'),",
    " 'fn_v149',to_regprocedure('public.apply_minuta_benefit_v149(uuid,uuid,uuid,text,integer,uuid)') is not null,",
    " 'fn_private_apply',to_regprocedure('public.apply_minuta_benefit(uuid,uuid,uuid,text,integer)') is not null,",
    " 'fn_issue',to_regprocedure('public.issue_minuta_benefit(uuid,uuid,uuid,date,uuid)') is not null,",
    " 'fn_upsert_product',to_regprocedure('public.upsert_minuta_benefit_product(uuid,uuid,text,text,integer,integer,integer,integer,jsonb)') is not null,",
    " 'fn_enable',to_regprocedure('public.set_minuta_benefits_enabled(uuid,boolean)') is not null,",
    " 'fn_helper',to_regprocedure('public.minuta_benefit_business_date_v192(uuid,timestamptz)') is not null,",
    " 'fn_timezone',to_regprocedure('public.get_minuta_benefit_timezone_v150(uuid)') is not null,",
    " 'fn_workspace',to_regprocedure('public.get_minuta_benefit_workspace(uuid)') is not null,",
    " 'fn_lifecycle',to_regprocedure('public.get_minuta_benefit_lifecycle_v150(uuid,uuid)') is not null,",
    " 'fn_sync',to_regprocedure('public.sync_minuta_benefit_expiry_v150(uuid,uuid)') is not null,",
    " 'fn_stub',to_regprocedure('public.book_minuta_appointment_with_benefit_v115(uuid,text,uuid,uuid,date,time without time zone,text,text,text)') is not null,",
    " 'acl_authenticated_v149',(select has_function_privilege('authenticated',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit_v149(uuid,uuid,uuid,text,integer,uuid)')),",
    " 'acl_anon_v149',(select has_function_privilege('anon',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit_v149(uuid,uuid,uuid,text,integer,uuid)')),",
    " 'acl_authenticated_private_apply',(select has_function_privilege('authenticated',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit(uuid,uuid,uuid,text,integer)')),",
    " 'acl_authenticated_issue',(select has_function_privilege('authenticated',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.issue_minuta_benefit(uuid,uuid,uuid,date,uuid)')),",
    " 'acl_authenticated_workspace',(select has_function_privilege('authenticated',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.get_minuta_benefit_workspace(uuid)')),",
    " 'acl_authenticated_lifecycle',(select has_function_privilege('authenticated',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.get_minuta_benefit_lifecycle_v150(uuid,uuid)')),",
    " 'acl_anon_stub',(select has_function_privilege('anon',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.book_minuta_appointment_with_benefit_v115(uuid,text,uuid,uuid,date,time without time zone,text,text,text)')),",
    " 'r3_uses_business_date',(select position('minuta_benefit_business_date_v192' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit(uuid,uuid,uuid,text,integer)')),",
    " 'r3_cert_cap',(select position('certificate_amount_exceeds_booking_price' in p.prosrc)>0 and position('insufficient_certificate_balance' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit(uuid,uuid,uuid,text,integer)')),",
    " 'issue_uses_business_date',(select position('minuta_benefit_business_date_v192' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.issue_minuta_benefit(uuid,uuid,uuid,date,uuid)')),",
    " 'wrapper_uses_requests',(select position('benefit_application_requests' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit_v149(uuid,uuid,uuid,text,integer,uuid)')),",
    " 'workspace_uses_tz',(select position('get_minuta_benefit_timezone_v150' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.get_minuta_benefit_workspace(uuid)')),",
    " 'sync_uses_org_clock',(select position('get_minuta_benefit_timezone_v150' in p.prosrc)>0 and position('clock_timestamp' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.sync_minuta_benefit_expiry_v150(uuid,uuid)')),",
    " 'lifecycle_calls_sync',(select position('sync_minuta_benefit_expiry_v150' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.get_minuta_benefit_lifecycle_v150(uuid,uuid)')),",
    " 'stub_failclosed',(select position('benefit_not_available' in p.prosrc)>0 and p.prosrc not like '%book_minuta_appointment%' and p.prosrc not like '%insert into%' and p.prosrc not like '%update %' and p.prosrc not like '%benefit_redemptions%' and p.prosrc not like '%benefit_ledger%' and p.prosrc not like '%reserve_minuta%' from pg_proc p where p.oid=to_regprocedure('public.book_minuta_appointment_with_benefit_v115(uuid,text,uuid,uuid,date,time without time zone,text,text,text)')),",
    " 'tables_present',(select count(*) from (values ('organizations'),('organization_memberships'),('performer_profiles'),('locations'),('services'),('client_accounts'),('bookings'),('booking_outcomes'),('booking_events'),('benefit_products'),('benefit_product_services'),('organization_benefit_settings'),('client_benefit_instruments'),('benefit_instrument_service_balances'),('benefit_redemptions'),('benefit_ledger'),('benefit_audit_log'),('benefit_application_requests')) as expected(name) where to_regclass('public.'||expected.name) is not null),",
    " 'prior_days',(select count(distinct (created_at at time zone 'UTC')::date) from public.organizations where public_slug like 'b03-training-%' and name='УЧЕБНАЯ ПРИЁМКА B03 (не клиент)' and (created_at at time zone 'UTC')::date in (date '2026-12-17',date '2026-12-21')),",
    " 'unused',not exists(select 1 from public.client_accounts where normalized_phone='"+phone+"') and not exists(select 1 from auth.users where email='b03-training-"+runHex+"@example.invalid'),",
    " 'prior_cohort_phone',(select count(*) from public.client_accounts where normalized_phone='" + SYNTHETIC_PHONE + "'),",
    " 'prior_cohort_orgs',(select count(*) from public.organizations where public_slug like '" + SYNTHETIC_SLUG_PREFIX + "%')",
    ')::text;',
    'rollback;'
  ].join('\n');
}

function seedSql(ids, dates) {
  for (const v of [ids.owner, ids.svc, ids.client, ids.b1, ids.b2, ids.b3]) if (!isUuid(v)) throw new Error('bad uuid');
  if (!/^[0-9a-f]{16}$/.test(ids.runHex)) throw new Error('bad run hex');
  if (!/^7[0-9]{10}$/.test(String(ids.phone || ''))) throw new Error('bad phone');
  for (const k of ['bookingCodeB1', 'bookingCodeB2', 'bookingCodeB3']) if (!/^B03T-[0-9A-F]{10}$/.test(ids[k])) throw new Error('bad booking code');
  if (!dates || !DATE_RE.test(dates.D) || !DATE_RE.test(dates.utcDate)) throw new Error('bad dates');
  const slug = SYNTHETIC_SLUG_PREFIX + ids.runHex;
  return `begin;
set local statement_timeout='30s';
set local lock_timeout='5s';
set local search_path=public,extensions,pg_catalog;
do $b03t$
declare
  v_owner uuid:=${sqlLit(ids.owner)};
  v_svc uuid:=${sqlLit(ids.svc)};
  v_client uuid:=${sqlLit(ids.client)};
  v_b1 uuid:=${sqlLit(ids.b1)};
  v_b2 uuid:=${sqlLit(ids.b2)};
  v_b3 uuid:=${sqlLit(ids.b3)};
  v_org uuid;
  v_loc uuid;
  v_today date;
  v_n integer;
  v_name text:='УЧЕБНАЯ ПРИЁМКА B03 (не клиент)';
begin
  if not exists(select 1 from auth.users where id=v_owner) then raise exception using errcode='55000',message='b03t_owner_missing'; end if;
  if exists(select 1 from public.client_accounts where normalized_phone=${sqlLit(ids.phone)}) then raise exception using errcode='55000',message='b03t_phone_taken'; end if;
  if exists(select 1 from public.organizations where public_slug=${sqlLit(slug)}) then raise exception using errcode='55000',message='b03t_slug_taken'; end if;
  v_today:=pg_catalog.timezone('${SYNTHETIC_TIMEZONE}',clock_timestamp())::date;
  if v_today<>${dateLit(dates.D)} or (now() at time zone 'UTC')::date<>${dateLit(dates.utcDate)} then raise exception using errcode='55000',message='b03t_window_mismatch'; end if;
  if (select count(*) from public.performer_profiles where id=v_owner)<>1 then raise exception using errcode='55000',message='b03t_profile_missing'; end if;
  update public.performer_profiles set display_name=v_name where id=v_owner;
  select count(*) into v_n from public.organizations where legacy_performer_id=v_owner;
  if v_n<>1 then raise exception using errcode='55000',message='b03t_foundation_org'; end if;
  select id into v_org from public.organizations where legacy_performer_id=v_owner;
  if (select count(*) from public.organization_memberships where organization_id=v_org and user_id=v_owner and role='owner' and active and is_bookable)<>1 then raise exception using errcode='55000',message='b03t_foundation_membership'; end if;
  update public.organizations set name=v_name, public_slug=${sqlLit(slug)}, public_booking_enabled=false, status='active' where id=v_org;
  select count(*) into v_n from public.locations where organization_id=v_org;
  select id into v_loc from public.locations where organization_id=v_org and is_primary;
  if v_n<>1 or v_loc is null then raise exception using errcode='55000',message='b03t_foundation_location'; end if;
  update public.locations set name='Учебная точка B03', address='Учебный адрес B03', timezone='${SYNTHETIC_TIMEZONE}', active=true where id=v_loc;
  insert into public.services(id,performer_id,name,duration_minutes,price_rub,active) values(v_svc,v_owner,'Учебная услуга B03',60,${BOOKING_PRICE_RUB},true);
  insert into public.client_accounts(id,normalized_phone,access_code_hash) values(v_client,${sqlLit(ids.phone)},repeat('0',64));
  perform set_config('minuta.booking_organization',v_org::text,true);
  perform set_config('minuta.booking_location',v_loc::text,true);
  insert into public.bookings(id,booking_code,manage_token,performer_id,service_id,client_name,client_phone,booking_date,booking_time,duration_minutes,original_price_rub,total_price_rub,status,deposit_amount_rub,payment_status,payment_url,provider_note,booking_policy_snapshot) values
    (v_b1,${sqlLit(ids.bookingCodeB1)},gen_random_uuid(),v_owner,v_svc,'УЧЕБНЫЙ КЛИЕНТ B03','0000000000',v_today,time '09:00',60,${BOOKING_PRICE_RUB},${BOOKING_PRICE_RUB},'confirmed',0,'not_required','','УЧЕБНАЯ ПРИЁМКА B03','{}'),
    (v_b2,${sqlLit(ids.bookingCodeB2)},gen_random_uuid(),v_owner,v_svc,'УЧЕБНЫЙ КЛИЕНТ B03','0000000000',v_today,time '10:00',60,${BOOKING_PRICE_RUB},${BOOKING_PRICE_RUB},'confirmed',0,'not_required','','УЧЕБНАЯ ПРИЁМКА B03','{}'),
    (v_b3,${sqlLit(ids.bookingCodeB3)},gen_random_uuid(),v_owner,v_svc,'УЧЕБНЫЙ КЛИЕНТ B03','0000000000',v_today,time '11:00',60,${BOOKING_PRICE_RUB},${BOOKING_PRICE_RUB},'confirmed',0,'not_required','','УЧЕБНАЯ ПРИЁМКА B03','{}');
  perform set_config('minuta.booking_organization','',true);
  perform set_config('minuta.booking_location','',true);
  update public.bookings set client_account_id=v_client where id in (v_b1,v_b2,v_b3) and organization_id=v_org;
  select count(*) into v_n from public.bookings where organization_id=v_org and client_account_id=v_client;
  if v_n<>3 then raise exception using errcode='55000',message='b03t_seed_bookings'; end if;
  if (select count(*) from public.organization_memberships where organization_id=v_org and user_id=v_owner and role='owner' and active)<>1 then raise exception using errcode='55000',message='b03t_seed_owner'; end if;
  if (select timezone from public.locations where id=v_loc)<>'${SYNTHETIC_TIMEZONE}' then raise exception using errcode='55000',message='b03t_seed_timezone'; end if;
end $b03t$;
select jsonb_build_object('seeded',true,'organization',org.id::text,'location',loc.id::text,'bookings',(select count(*) from public.bookings where organization_id=org.id),'timezone',loc.timezone,'owner_role',(select role from public.organization_memberships where organization_id=org.id and user_id=${sqlLit(ids.owner)}::uuid),'business_date',pg_catalog.timezone('${SYNTHETIC_TIMEZONE}',clock_timestamp())::date::text,'utc_date',to_char(now() at time zone 'UTC','YYYY-MM-DD'))::text
from public.organizations org join public.locations loc on loc.organization_id=org.id and loc.is_primary
where org.legacy_performer_id=${sqlLit(ids.owner)}::uuid and org.public_slug=${sqlLit(slug)};
commit;`;
}

function snapshotSql(ids) {
  if (!ids || !isUuid(ids.owner) || !isUuid(ids.org) || !isUuid(ids.b1) || !isUuid(ids.b2) || !isUuid(ids.b3)) throw new Error('bad uuid');
  const OWNER = uuidLit(ids.owner), ORG = uuidLit(ids.org), INSTR_ID = uuidLit(ids.instrument), B1 = uuidLit(ids.b1), B2 = uuidLit(ids.b2), B3 = uuidLit(ids.b3);
  const NEG = uuidList(ids.negatives || []);
  const INSTR = `x.instrument_id=${INSTR_ID} and x.organization_id=${ORG}`;
  const REDEMPTIONS = `select r.id from public.benefit_redemptions r where r.instrument_id=${INSTR_ID} and r.organization_id=${ORG}`;
  const red = (bid, expr) => `(select ${expr} from public.benefit_redemptions r where r.instrument_id=${INSTR_ID} and r.organization_id=${ORG} and r.booking_id=${bid})`;
  return `begin;
set local row_security=off;
set local statement_timeout='15s';
set local lock_timeout='3000ms';
set local search_path=pg_catalog,public;
select jsonb_build_object(
 'observed_utc',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
 'snapshot',jsonb_build_object(
  'utc_date',to_char(now() at time zone 'UTC','YYYY-MM-DD'),
  'business_date',public.minuta_benefit_business_date_v192(${ORG})::text,
  'instrument',(select jsonb_build_object('kind',product_snapshot->>'kind','visits_count',coalesce((product_snapshot->>'visits_count')::integer,0),'status',status,'remaining_amount_rub',remaining_amount_rub,'remaining_visits',remaining_visits,'expires_on',expires_on::text,'issued_by_owner',issued_by=${OWNER}) from public.client_benefit_instruments where id=${INSTR_ID} and organization_id=${ORG}),
  'by_booking',jsonb_build_object(
   'b1_rows',${red(B1, 'count(*)')},
   'b1_status',${red(B1, "coalesce(max(r.status),'none')")},
   'b1_amount_rub',${red(B1, 'coalesce(sum(r.amount_rub),0)::integer')},
   'b2_rows',${red(B2, 'count(*)')},
   'b2_status',${red(B2, "coalesce(max(r.status),'none')")},
   'b2_amount_rub',${red(B2, 'coalesce(sum(r.amount_rub),0)::integer')},
   'b3_rows',${red(B3, 'count(*)')},
   'b3_status',${red(B3, "coalesce(max(r.status),'none')")},
   'b3_amount_rub',${red(B3, 'coalesce(sum(r.amount_rub),0)::integer')}
  ),
  'ledger',(select jsonb_build_object('total',count(*),'issued',count(*) filter (where event_type='issued'),'reserved',count(*) filter (where event_type='reserved'),'released',count(*) filter (where event_type='released'),'expired',count(*) filter (where event_type='expired'),'reserved_delta_rub',coalesce(sum(amount_delta_rub) filter (where event_type='reserved'),0)::integer,'released_delta_rub',coalesce(sum(amount_delta_rub) filter (where event_type='released'),0)::integer,'last_event',(select x.event_type from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_amount_balance_rub',(select x.amount_balance_rub from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_visits_balance',(select x.visits_balance from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_actor_owner',(select x.actor_id=${OWNER} from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_actor_null',(select x.actor_id is null from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1)) from public.benefit_ledger where instrument_id=${INSTR_ID} and organization_id=${ORG}),
  'requests',(select jsonb_build_object('total',count(*),'reserve_rows',count(*) filter (where action='reserve'),'release_rows',count(*) filter (where action='release'),'reserve_done',count(*) filter (where action='reserve' and result_status='reserved' and created_by=${OWNER}),'release_done',count(*) filter (where action='release' and result_status='released' and created_by=${OWNER}),'negative_rows',count(*) filter (where request_id in (${NEG}))) from public.benefit_application_requests where organization_id=${ORG}),
  'audit_issued',(select count(*) from public.benefit_audit_log where organization_id=${ORG} and action='benefit_issued' and subject_id=${INSTR_ID}),
  'audit_reserve',(select count(*) from public.benefit_audit_log where organization_id=${ORG} and action='benefit_reserve' and subject_id in (${REDEMPTIONS})),
  'audit_release',(select count(*) from public.benefit_audit_log where organization_id=${ORG} and action='benefit_release' and subject_id in (${REDEMPTIONS})),
  'audit_expired',(select count(*) from public.benefit_audit_log where organization_id=${ORG} and action='benefit_expired' and subject_id=${INSTR_ID}),
  'bookings',jsonb_build_object('b1_date',(select b.booking_date::text from public.bookings b where b.id=${B1} and b.organization_id=${ORG}),'b2_date',(select b.booking_date::text from public.bookings b where b.id=${B2} and b.organization_id=${ORG}),'b3_date',(select b.booking_date::text from public.bookings b where b.id=${B3} and b.organization_id=${ORG}),'b1_active_bindings',(select count(*) from public.benefit_redemptions r where r.organization_id=${ORG} and r.booking_id=${B1} and r.status in ('reserved','redeemed')),'b2_active_bindings',(select count(*) from public.benefit_redemptions r where r.organization_id=${ORG} and r.booking_id=${B2} and r.status in ('reserved','redeemed')),'b3_bindings',(select count(*) from public.benefit_redemptions r where r.organization_id=${ORG} and r.booking_id=${B3}),'org_bookings',(select count(*) from public.bookings b where b.organization_id=${ORG})),
  'instrument_count',(select count(*) from public.client_benefit_instruments where organization_id=${ORG}),
  'product_count',(select count(*) from public.benefit_products where organization_id=${ORG})
 )
)::text;
rollback;`;
}

function evidenceIds(ids) {
  if (!ids) return null;
  return {
    organization: ids.org || null,
    location: ids.loc || null,
    service: ids.svc || null,
    clientAccount: ids.client || null,
    bookings: { b1: ids.b1 || null, b2: ids.b2 || null, b3: ids.b3 || null },
    product: ids.product || null,
    instrument: ids.instrument || null,
    redemptions: { b1: ids.redemptionB1 || null, b2: ids.redemptionB2 || null },
    ownerUser: ids.owner || null,
    requests: {
      issueYesterday: ids.requestIssueYesterday || null,
      issueToday: ids.requestIssueToday || null,
      reserveB1: ids.requestReserveB1 || null,
      releaseB1: ids.requestReleaseB1 || null,
      reserveB2: ids.requestReserveB2 || null,
      publicProbe: ids.requestPublicProbe || null
    }
  };
}

function extractWorkspace(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('workspace_shape');
  const instruments = Array.isArray(raw.instruments) ? raw.instruments : [];
  const redemptions = Array.isArray(raw.redemptions) ? raw.redemptions : [];
  return {
    organization_id: raw.organization_id,
    current_role: raw.current_role,
    timezone: raw.timezone,
    business_date: raw.business_date,
    enabled: raw.enabled,
    instrument_count: instruments.length,
    instruments: instruments.map(i => ({ id: i.id, status: i.status, expires_on: i.expires_on, remaining_amount_rub: i.remaining_amount_rub, remaining_visits: i.remaining_visits })),
    bookings_count: Array.isArray(raw.bookings) ? raw.bookings.length : null,
    clients_count: Array.isArray(raw.clients) ? raw.clients.length : null,
    products_count: Array.isArray(raw.products) ? raw.products.length : null,
    redemptions: { total: redemptions.length, reserved: redemptions.filter(r => r.status === 'reserved').length, released: redemptions.filter(r => r.status === 'released').length },
    audit_count: Array.isArray(raw.audit) ? raw.audit.length : null
  };
}

function extractLifecycle(raw, ownerId, instrumentId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('lifecycle_shape');
  const instruments = Array.isArray(raw.instruments) ? raw.instruments : [];
  const ins = instruments.find(i => i.id === instrumentId) || null;
  const history = ins && Array.isArray(ins.history) ? ins.history.map(h => ({
    event_type: h.event_type,
    amount_delta_rub: h.amount_delta_rub === undefined ? null : h.amount_delta_rub,
    visits_delta: h.visits_delta === undefined ? null : h.visits_delta,
    amount_balance_rub: h.amount_balance_rub === undefined ? null : h.amount_balance_rub,
    visits_balance: h.visits_balance === undefined ? null : h.visits_balance,
    actor_is_owner: h.actor_id === ownerId,
    actor_null: h.actor_id === null || h.actor_id === undefined
  })) : [];
  return {
    organization_id: raw.organization_id,
    client_account_id: raw.client_account_id === undefined ? null : raw.client_account_id,
    current_role: raw.current_role,
    instrument_count: instruments.length,
    instrument: ins ? {
      id: ins.id,
      status: ins.status,
      expires_on: ins.expires_on,
      remaining_amount_rub: ins.remaining_amount_rub,
      remaining_visits: ins.remaining_visits,
      allowed_actions: Array.isArray(ins.allowed_actions) ? ins.allowed_actions : [],
      freeze_count: ins.freeze_count,
      total_frozen_days: ins.total_frozen_days
    } : null,
    history: history,
    expired_events: history.filter(h => h.event_type === 'expired').length
  };
}

async function main(deps) {
  const env = (deps && deps.env) || {};
  const fetchFn = deps.fetch;
  const execFileSync = deps.execFileSync;
  const readFileSync = deps.readFileSync;
  const randomUUID = deps.randomUUID;
  const randomBytes = deps.randomBytes;
  const now = deps.now;
  const log = deps.log || (() => {});
  const logError = deps.logError || (() => {});
  const execPath = deps.execPath || (typeof process !== 'undefined' ? process.execPath : '');
  const cwd = deps.cwd || (typeof process !== 'undefined' ? process.cwd() : '');
  const sealPublicKey = deps.sealPublicKey || SEAL_PUBLIC_KEY;

  const state = { stage: 'env', seedCommitted: false, userId: null, ids: null, dbEnv: null, adminHeaders: null, snapshotsTaken: 0, D: null, utcDate: null };
  const checks = [];
  const ev = {
    kind: 'ELDION_BENEFIT_B03_TRAINING_ACCEPTANCE_V1',
    phase: 1,
    ok: false,
    executedAtUtc: null,
    commit: null,
    repository: null,
    runId: null,
    runUrl: null,
    authorization: 'Owner approved attempt 3 on 2026-12-26 under PACKAGE-B03, isolated training data only.',
    attempt: 3,
    contour: 'Production '+EXPECTED_REF+' / minuta-production: attempt 3 only, no changes to earlier cohorts.',
    trigger: 'Single workflow_dispatch b03-phase1-a3-20261226 20:00-24:00 UTC',
    actorRole: 'owner',
    productKind: 'certificate',
    entrypoint: 'public.apply_minuta_benefit_v149, public.issue_minuta_benefit, public.get_minuta_benefit_workspace, public.get_minuta_benefit_lifecycle_v150, public.set_minuta_benefits_enabled, public.upsert_minuta_benefit_product (staff cabinet path over PostgREST with the owner password-grant JWT); public.book_minuta_appointment_with_benefit_v115 with the publishable anon key; private public.apply_minuta_benefit is never called directly',
    routesObserved: ['issue', 'workspace', 'staff reserve', 'release', 'lifecycle view', 'public stub refusal'],
    unobservedRoutes: ['public booking'],
    unobservedVariants: ['visit_pass', 'package'],
    privacy: 'Only opaque ids and counters/booleans of the synthetic training organization; no public_code, client name/phone, JWT, password, DB URL or raw dump.'
  };

  let sha = '';
  let email = '';
  let password = '';
  let token = '';
  let publicCode = '';
  let startedMs = now().getTime();

  function requireCheck(cond, code) {
    if (!cond) throw new StageError(state.stage, code);
    checks.push(state.stage + ':' + code);
  }
  function requireEqual(actual, expected, code) {
    try { assert.deepStrictEqual(actual, expected); } catch { throw new StageError(state.stage, code); }
    checks.push(state.stage + ':' + code);
  }
  function lastJson(text) {
    const lines = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].startsWith('{')) {
        try { return JSON.parse(lines[i]); } catch { /* keep scanning */ }
      }
    }
    throw new StageError(state.stage, 'psql_output_unparsable');
  }
  function psql(stage, input, envObj) {
    try {
      return execFileSync('psql', ['-X', '-qAt', '-w', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate', '-f', '-'], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 90000, maxBuffer: 4 * 1024 * 1024, env: envObj, input });
    } catch (e) {
      const m = String((e && e.stderr) || '').match(/ERROR:\s+([A-Z0-9]{5})\b/);
      throw new StageError(stage, 'psql_failed', { sqlState: m ? m[1] : 'unknown' });
    }
  }
  async function http(stage, urlStr, options) {
    let res;
    try { res = await fetchFn(urlStr, options); } catch { throw new StageError(stage, 'network_error'); }
    let text = '';
    try { text = await res.text(); } catch { throw new StageError(stage, 'response_unreadable'); }
    let body = null;
    if (text) { try { body = JSON.parse(text); } catch { body = null; } }
    return { status: res.status, ok: !!res.ok, body };
  }
  let dispatches = 0;
  async function rpc(stage, fn, payload, accessToken) {
    dispatches += 1;
    if (dispatches > RPC_LIMIT) throw new StageError(stage, 'dispatch_limit_exceeded');
    return http(stage, state.cfg.url + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: state.cfg.key, Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload)
    });
  }
  function rpcBody(stage, res, label) {
    if (!(res.ok && res.body && typeof res.body === 'object' && !Array.isArray(res.body))) {
      const pgCode = res.body && typeof res.body.code === 'string' ? res.body.code.replace(/[^A-Za-z0-9_]/g, '').slice(0, 24) : '';
      const pgMessage = res.body && typeof res.body.message === 'string' ? res.body.message.replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) : '';
      throw new StageError(stage, label + '_failed', { httpStatus: res.status, pgCode, pgMessage });
    }
    return res.body;
  }
  function pgError(res) {
    return {
      code: res.body && typeof res.body.code === 'string' ? res.body.code : null,
      message: res.body && typeof res.body.message === 'string' ? res.body.message : null
    };
  }
  function sealAndPrint() {
    const sealed = sealFor(ev, sha, sealPublicKey);
    const parts = splitSealed(sealed, SEAL_CHUNK_CHARS);
    for (let i = 0; i < parts.length; i++) log('B03T_SEALED_PART ' + String(i + 1).padStart(2, '0') + '/' + String(parts.length).padStart(2, '0') + ' ' + parts[i]);
    log('B03T_SEALED_TOTAL ' + parts.length + ' ' + sealed.length + ' ' + crypto.createHash('sha256').update(sealed).digest('hex'));
  }
  function adminCall(stage, method, pathSuffix, bodyObj) {
    const opts = { method, headers: state.adminHeaders };
    if (bodyObj) opts.body = JSON.stringify(bodyObj);
    return http(stage, state.cfg.url + '/auth/v1/admin' + pathSuffix, opts);
  }
  function takeSnapshot(stage) {
    const raw = lastJson(psql(stage, snapshotSql(state.ids), state.dbEnv.read));
    state.snapshotsTaken += 1;
    if (state.snapshotsTaken > SNAPSHOT_LIMIT) throw new StageError(stage, 'snapshot_limit_exceeded');
    return raw;
  }
  function pickActionResponse(r) {
    return {
      id: r.id, organization_id: r.organization_id, status: r.status, request_id: r.request_id, replayed: r.replayed,
      commercial_sale_id: r.commercial_sale_id === undefined ? null : r.commercial_sale_id,
      sale_transaction_id: r.sale_transaction_id === undefined ? null : r.sale_transaction_id
    };
  }

  try {
    state.stage = 'env';
    startedMs = now().getTime();
    sha = String(env.B03T_COMMIT || '');
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new StageError('env', 'bad_commit_sha');
    const eventName = String(env.GITHUB_EVENT_NAME || '');
    if (eventName !== 'workflow_dispatch') throw new StageError('env', 'bad_event_name');
    if (env.GITHUB_RUN_ATTEMPT !== '1' || env.B03T_TAG !== EXPECTED_TAG ||
        env.GITHUB_REPOSITORY !== 'aladushka9180-droid/anatomy-trainer' ||
        !/^[1-9]\d{0,14}$/.test(env.GITHUB_RUN_ID || '')) throw new StageError('env', 'dispatch_binding');
    const ref = String(env.MINUTA_PRODUCTION_PROJECT_REF || '').trim().toLowerCase();
    if (ref !== EXPECTED_REF) throw new StageError('env', 'bad_project_ref');
    const srk = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!/^(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|sb_secret_[A-Za-z0-9_-]{10,})$/.test(srk)) throw new StageError('env', 'bad_service_role_key');
    let cfgText = '';
    try { cfgText = String(readFileSync(cwd + '/minuta-online-booking/config.js', 'utf8')); } catch { throw new StageError('env', 'config_unreadable'); }
    const cfgUrl = (cfgText.match(/supabaseUrl:\s*'([^']+)'/) || [])[1] || '';
    const cfgKey = (cfgText.match(/supabaseKey:\s*'([^']+)'/) || [])[1] || '';
    if (cfgUrl !== 'https://' + ref + '.supabase.co') throw new StageError('env', 'config_url_mismatch');
    if (!/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(cfgKey)) throw new StageError('env', 'config_key_shape');
    state.cfg = { url: cfgUrl, key: cfgKey };
    state.adminHeaders = { apikey: srk, Authorization: 'Bearer ' + srk, 'Content-Type': 'application/json', Accept: 'application/json' };
    let sessionUrlText = '';
    try {
      sessionUrlText = String(execFileSync(execPath, ['minuta-online-booking/scripts/production-db-target-guard.mjs', '--session-url'], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000 })).trim();
    } catch { throw new StageError('env', 'target_guard_refused'); }
    let url;
    try { url = new URL(sessionUrlText); } catch { throw new StageError('env', 'session_url_invalid'); }
    if ((url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') || url.pathname !== '/postgres' || url.port !== '5432' || !url.password) throw new StageError('env', 'session_url_shape');
    const hostOk = url.hostname === 'db.' + ref + '.supabase.co' || /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname);
    if (!hostOk) throw new StageError('env', 'session_url_host');
    const pgUser = decodeURIComponent(url.username);
    if (pgUser !== 'postgres' && pgUser !== 'postgres.' + ref) throw new StageError('env', 'session_url_user');
    const baseEnv = {
      PATH: env.PATH || '', LC_ALL: 'C.UTF-8', PGDATABASE: 'postgres', PGUSER: pgUser,
      PGPASSWORD: decodeURIComponent(url.password), PGHOST: url.hostname, PGPORT: '5432',
      PGCONNECT_TIMEOUT: '8', PGSSLMODE: 'require', PGCLIENTENCODING: 'UTF8'
    };
    state.dbEnv = {
      read: Object.assign({}, baseEnv, { PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=3000' }),
      write: Object.assign({}, baseEnv, { PGOPTIONS: '-c statement_timeout=45000 -c lock_timeout=5000' })
    };
    ev.commit = sha;
    ev.repository = env.GITHUB_REPOSITORY || null;
    ev.runId = /^\d+$/.test(String(env.GITHUB_RUN_ID || '')) ? Number(env.GITHUB_RUN_ID) : null;
    ev.runUrl = env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID ? env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY + '/actions/runs/' + env.GITHUB_RUN_ID : null;
    ev.eventName = eventName;

    state.stage = 'preflight';
    const runHex = cohortHex(sha);
    const phone = syntheticPhoneFor(runHex);
    const pf = lastJson(psql('preflight', preflightSql(runHex), state.dbEnv.read));
    requireCheck(Number.isInteger(pf.server_major) && pf.server_major >= 15, 'server_major');
    for (const k of ['fn_v149', 'fn_private_apply', 'fn_issue', 'fn_upsert_product', 'fn_enable', 'fn_helper', 'fn_timezone', 'fn_workspace', 'fn_lifecycle', 'fn_sync', 'fn_stub']) requireCheck(pf[k] === true, k);
    for (const k of ['acl_authenticated_v149', 'acl_authenticated_issue', 'acl_authenticated_workspace', 'acl_authenticated_lifecycle', 'acl_anon_stub', 'r3_uses_business_date', 'r3_cert_cap', 'issue_uses_business_date', 'wrapper_uses_requests', 'workspace_uses_tz', 'sync_uses_org_clock', 'lifecycle_calls_sync', 'stub_failclosed']) requireCheck(pf[k] === true, k);
    for (const k of ['acl_anon_v149', 'acl_authenticated_private_apply']) requireCheck(pf[k] === false, k);
    requireCheck(pf.tables_present === 18, 'tables_present');
    requireCheck(pf.prior_cohort_orgs === 2 && pf.prior_days === 2, 'two_prior_cohorts');
    requireCheck(pf.unused === true, 'unused_identity');
    requireCheck(pf.prior_cohort_phone === 1, 'prior_cohort_phone_single');
    requireCheck(DATE_RE.test(String(pf.utc_date)) && DATE_RE.test(String(pf.samara_date)) && Number.isInteger(pf.utc_hour), 'window_values');
    requireCheck(pf.utc_date === EXPECTED_DATE, 'window_date');
    requireCheck(pf.utc_hour >= 20 && pf.utc_hour <= 23, 'window_hour');
    requireCheck(pf.samara_date === addDays(pf.utc_date, 1), 'window_samara_ahead');
    const D = String(pf.samara_date);
    const utcDate = String(pf.utc_date);
    state.D = D;
    state.utcDate = utcDate;
    ev.preflight = { serverMajor: pf.server_major, dbUtc: pf.db_utc || null };
    ev.window = { utcDate, utcHour: pf.utc_hour, samaraDate: D, businessDate: D, utcHourRange: '20-23', samaraAheadOfUtc: true };
    log('B03T_STAGE preflight ok server_major=' + pf.server_major + ' tables=18 utc_date=' + utcDate + ' samara_date=' + D + ' utc_hour=' + pf.utc_hour);

    state.stage = 'auth';
    email = 'b03-training-' + runHex + '@example.invalid';
    password = randomBytes(24).toString('base64url');
    const created = await adminCall('auth', 'POST', '/users', { email, password, email_confirm: true, user_metadata: { synthetic_training: 'B03' }, app_metadata: { synthetic_training: true } });
    if (!(created.ok && created.body && typeof created.body === 'object')) throw new StageError('auth', 'user_create_failed', { httpStatus: created.status });
    const createdUser = created.body.user || created.body;
    const userId = createdUser && createdUser.id;
    if (!isUuid(userId)) throw new StageError('auth', 'user_create_shape');
    state.userId = userId;
    const signIn = await http('auth', state.cfg.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: state.cfg.key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ email, password }) });
    if (!(signIn.ok && signIn.body && typeof signIn.body.access_token === 'string')) throw new StageError('auth', 'owner_sign_in_failed', { httpStatus: signIn.status });
    token = signIn.body.access_token;
    if (!(signIn.body.user && signIn.body.user.id === userId)) throw new StageError('auth', 'owner_sign_in_user_mismatch');
    let jwtPayload = null;
    try { jwtPayload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch { throw new StageError('auth', 'access_token_shape'); }
    if (jwtPayload.sub !== userId || jwtPayload.role !== 'authenticated' || jwtPayload.aud !== 'authenticated' || !(jwtPayload.exp > Math.floor(now().getTime() / 1000) + 60)) throw new StageError('auth', 'access_token_claims');
    checks.push('auth:owner_password_grant');
    checks.push('auth:access_token_claims');
    log('B03T_STAGE auth ok owner_created=true signed_in=true');

    state.stage = 'seed';
    const ids = {
      owner: userId, svc: randomUUID(), client: randomUUID(),
      b1: randomUUID(), b2: randomUUID(), b3: randomUUID(), runHex, phone,
      instrument: null, product: null, org: null, loc: null, slug: SYNTHETIC_SLUG_PREFIX + runHex,
      redemptionB1: null, redemptionB2: null,
      requestIssueYesterday: null, requestIssueToday: null, requestReserveB1: null, requestReleaseB1: null, requestReserveB2: null,
      negatives: []
    };
    ids.bookingCodeB1 = 'B03T-' + ids.b1.replace(/-/g, '').slice(0, 10).toUpperCase();
    ids.bookingCodeB2 = 'B03T-' + ids.b2.replace(/-/g, '').slice(0, 10).toUpperCase();
    ids.bookingCodeB3 = 'B03T-' + ids.b3.replace(/-/g, '').slice(0, 10).toUpperCase();
    state.ids = ids;
    const seedOut = lastJson(psql('seed', seedSql(ids, { D, utcDate }), state.dbEnv.write));
    requireCheck(seedOut && seedOut.seeded === true && isUuid(seedOut.organization) && isUuid(seedOut.location) && seedOut.bookings === 3 && seedOut.timezone === SYNTHETIC_TIMEZONE && seedOut.owner_role === 'owner' && seedOut.business_date === D && seedOut.utc_date === utcDate, 'seed_verification');
    ids.org = seedOut.organization;
    ids.loc = seedOut.location;
    state.seedCommitted = true;
    ev.seed = { method: 'one SQL transaction as postgres: adopts the foundation provisioned by the production auth trigger for the new owner account (performer profile, personal organization renamed to the training organization with slug b03-training-<hex>, primary location Europe/Samara, owner membership), then adds training service (price 1000 RUB), client account with a per-run synthetic phone (70 + 9 digits derived from the run hash, distinct from the 2026-12-17 cohort phone) and three synthetic bookings on the organization business date D (09:00, 10:00, 11:00)', businessDate: D, utcDate, note: 'synthetic prehistory is fixture setup built in the same isolated training organization; it is not evidence of real client operations' };
    log('B03T_STAGE seed ok bookings=3 timezone=' + SYNTHETIC_TIMEZONE + ' business_date=' + D + ' utc_date=' + utcDate);

    state.stage = 'enable';
    const en = rpcBody('enable', await rpc('enable', 'set_minuta_benefits_enabled', { p_organization: ids.org, p_enabled: true }, token), 'enable');
    requireCheck(en.enabled === true && en.organization_id === ids.org, 'enabled');

    state.stage = 'product';
    const prod = rpcBody('product', await rpc('product', 'upsert_minuta_benefit_product', { p_organization: ids.org, p_product: null, p_name: 'Учебный сертификат B03 (не клиент)', p_kind: 'certificate', p_sale_price_rub: SALE_PRICE_RUB, p_face_value_rub: FACE_VALUE_RUB, p_visits_count: 0, p_validity_days: PRODUCT_VALIDITY_DAYS, p_services: [] }, token), 'product');
    requireCheck(isUuid(prod.id) && prod.organization_id === ids.org, 'product_created');
    ids.product = prod.id;

    state.stage = 's0';
    const s0Raw = takeSnapshot('s0');
    const s0 = s0Raw && s0Raw.snapshot;
    requireCheck(s0 && typeof s0 === 'object', 'snapshot_present');
    ids.negatives = [];
    requireEqual({ utc_date: s0.utc_date, business_date: s0.business_date }, { utc_date: utcDate, business_date: D }, 'organization_date_differs_from_utc');
    requireEqual(s0.instrument, null, 'instrument_absent');
    requireEqual(s0.by_booking, { b1_rows: 0, b1_status: 'none', b1_amount_rub: 0, b2_rows: 0, b2_status: 'none', b2_amount_rub: 0, b3_rows: 0, b3_status: 'none', b3_amount_rub: 0 }, 'by_booking_empty');
    requireEqual(s0.ledger, { total: 0, issued: 0, reserved: 0, released: 0, expired: 0, reserved_delta_rub: 0, released_delta_rub: 0, last_event: null, last_amount_balance_rub: null, last_visits_balance: null, last_actor_owner: null, last_actor_null: null }, 'ledger_empty');
    requireEqual(s0.requests, { total: 0, reserve_rows: 0, release_rows: 0, reserve_done: 0, release_done: 0, negative_rows: 0 }, 'requests_empty');
    requireEqual({ audit_issued: s0.audit_issued, audit_reserve: s0.audit_reserve, audit_release: s0.audit_release, audit_expired: s0.audit_expired }, { audit_issued: 0, audit_reserve: 0, audit_release: 0, audit_expired: 0 }, 'audit_empty');
    requireEqual(s0.bookings, { b1_date: D, b2_date: D, b3_date: D, b1_active_bindings: 0, b2_active_bindings: 0, b3_bindings: 0, org_bookings: 3 }, 'bookings_baseline');
    requireEqual({ instrument_count: s0.instrument_count, product_count: s0.product_count }, { instrument_count: 0, product_count: 1 }, 'counts_baseline');
    ev.snapshots = { s0: s0 };
    ev.timeline = { s0ObservedUtc: s0Raw.observed_utc };
    log('B03T_STAGE s0 ok utc_date=' + utcDate + ' business_date=' + D + ' instruments=0 ledger=0 requests=0');

    // Issue with p_expires_on = UTC date (= D-1): yesterday in the organization calendar; old UTC-date code would accept.
    state.stage = 'issue_yesterday';
    ids.requestIssueYesterday = randomUUID();
    ids.negatives = [ids.requestIssueYesterday];
    const iyRes = await rpc('issue_yesterday', 'issue_minuta_benefit', { p_organization: ids.org, p_product: ids.product, p_client_account: ids.client, p_expires_on: utcDate, p_request_id: ids.requestIssueYesterday }, token);
    const iyErr = pgError(iyRes);
    requireCheck(iyRes.ok === false && iyErr.code === '22023' && iyErr.message === 'invalid_benefit_expiry', 'yesterday_expiry_refused');
    ev.refusedIssueYesterday = { entrypoint: 'public.issue_minuta_benefit', action: 'issue', expiresOn: utcDate, requestId: ids.requestIssueYesterday, httpStatus: iyRes.status, code: iyErr.code, message: iyErr.message, outcome: 'refused_as_expected', note: 'expires_on D-1 equals the UTC date but is yesterday in the organization calendar' };
    log('B03T_STAGE issue_yesterday ok code=22023 message=invalid_benefit_expiry http=' + iyRes.status);

    state.stage = 's1';
    const s1Raw = takeSnapshot('s1');
    const s1 = s1Raw && s1Raw.snapshot;
    requireCheck(s1 && typeof s1 === 'object', 'snapshot_present');
    try { assert.deepStrictEqual(s1, s0); } catch { throw new StageError('s1', 'state_changed_after_refused_issue'); }
    checks.push('s1:deep_equal_to_s0');
    ev.snapshots.s1 = s1;
    ev.timeline.s1ObservedUtc = s1Raw.observed_utc;
    log('B03T_STAGE s1 ok unchanged=true');

    // Issue with p_expires_on = D (organization today, last valid day inclusive).
    state.stage = 'issue_today';
    ids.requestIssueToday = randomUUID();
    const itRes = await rpc('issue_today', 'issue_minuta_benefit', { p_organization: ids.org, p_product: ids.product, p_client_account: ids.client, p_expires_on: D, p_request_id: ids.requestIssueToday }, token);
    const issue = rpcBody('issue_today', itRes, 'issue');
    requireCheck(isUuid(issue.id) && issue.organization_id === ids.org && String(issue.expires_on) === D && typeof issue.public_code === 'string' && issue.public_code.length > 0, 'issued_last_valid_day');
    ids.instrument = issue.id;
    publicCode = issue.public_code;
    ev.issuedToday = { entrypoint: 'public.issue_minuta_benefit', action: 'issue', expiresOn: D, requestId: ids.requestIssueToday, response: { id: issue.id, organization_id: issue.organization_id, expires_on: String(issue.expires_on) }, publicCodeRecorded: false };
    log('B03T_STAGE issue_today ok expires_on=' + D + ' remaining=5000 public_code_recorded=false');

    state.stage = 's2';
    const s2Raw = takeSnapshot('s2');
    const s2 = s2Raw && s2Raw.snapshot;
    requireCheck(s2 && typeof s2 === 'object', 'snapshot_present');
    requireEqual({ utc_date: s2.utc_date, business_date: s2.business_date }, { utc_date: utcDate, business_date: D }, 'organization_date_differs_from_utc');
    requireEqual(s2.instrument, { kind: 'certificate', visits_count: 0, status: 'active', remaining_amount_rub: FACE_VALUE_RUB, remaining_visits: 0, expires_on: D, issued_by_owner: true }, 'instrument_after_issue');
    requireEqual(s2.ledger, { total: 1, issued: 1, reserved: 0, released: 0, expired: 0, reserved_delta_rub: 0, released_delta_rub: 0, last_event: 'issued', last_amount_balance_rub: FACE_VALUE_RUB, last_visits_balance: 0, last_actor_owner: true, last_actor_null: false }, 'ledger_after_issue');
    requireEqual(s2.requests, { total: 0, reserve_rows: 0, release_rows: 0, reserve_done: 0, release_done: 0, negative_rows: 0 }, 'requests_after_issue');
    requireEqual({ audit_issued: s2.audit_issued, audit_reserve: s2.audit_reserve, audit_release: s2.audit_release, audit_expired: s2.audit_expired }, { audit_issued: 1, audit_reserve: 0, audit_release: 0, audit_expired: 0 }, 'audit_after_issue');
    requireEqual(s2.by_booking, { b1_rows: 0, b1_status: 'none', b1_amount_rub: 0, b2_rows: 0, b2_status: 'none', b2_amount_rub: 0, b3_rows: 0, b3_status: 'none', b3_amount_rub: 0 }, 'by_booking_after_issue');
    requireEqual(s2.bookings, { b1_date: D, b2_date: D, b3_date: D, b1_active_bindings: 0, b2_active_bindings: 0, b3_bindings: 0, org_bookings: 3 }, 'bookings_after_issue');
    requireEqual({ instrument_count: s2.instrument_count, product_count: s2.product_count }, { instrument_count: 1, product_count: 1 }, 'counts_after_issue');
    ev.snapshots.s2 = s2;
    ev.timeline.s2ObservedUtc = s2Raw.observed_utc;
    log('B03T_STAGE s2 ok instrument=active remaining=5000 expires_on=' + D + ' ledger=1');

    // Staff reserve B1 with default amount (min(remaining 5000, price 1000) = 1000).
    state.stage = 'reserve_b1';
    ids.requestReserveB1 = randomUUID();
    const rb1Res = await rpc('reserve_b1', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.b1, p_action: 'reserve', p_amount_rub: null, p_request_id: ids.requestReserveB1 }, token);
    const rb1 = rpcBody('reserve_b1', rb1Res, 'reserve_b1');
    requireCheck(isUuid(rb1.id) && rb1.organization_id === ids.org && rb1.status === 'reserved' && rb1.replayed === false && rb1.request_id === ids.requestReserveB1, 'reserve_b1_reserved');
    ids.redemptionB1 = rb1.id;
    ev.reserveB1 = { entrypoint: 'public.apply_minuta_benefit_v149', action: 'reserve', booking: ids.b1, amountRub: null, amountNote: 'default amount = min(remaining 5000, booking price 1000) = 1000', requestId: ids.requestReserveB1, response: pickActionResponse(rb1) };
    log('B03T_STAGE reserve_b1 ok status=reserved default_amount=true');

    // Staff release B1 on the last valid day: remaining back to 5000, instrument stays active.
    state.stage = 'release_b1';
    ids.requestReleaseB1 = randomUUID();
    const rel1Res = await rpc('release_b1', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.b1, p_action: 'release', p_amount_rub: null, p_request_id: ids.requestReleaseB1 }, token);
    const rel1 = rpcBody('release_b1', rel1Res, 'release_b1');
    requireCheck(isUuid(rel1.id) && rel1.id === ids.redemptionB1 && rel1.organization_id === ids.org && rel1.status === 'released' && rel1.replayed === false && rel1.request_id === ids.requestReleaseB1, 'release_b1_released');
    ev.releaseB1 = { entrypoint: 'public.apply_minuta_benefit_v149', action: 'release', booking: ids.b1, requestId: ids.requestReleaseB1, response: pickActionResponse(rel1) };
    log('B03T_STAGE release_b1 ok status=released');

    state.stage = 's3';
    const s3Raw = takeSnapshot('s3');
    const s3 = s3Raw && s3Raw.snapshot;
    requireCheck(s3 && typeof s3 === 'object', 'snapshot_present');
    requireEqual({ utc_date: s3.utc_date, business_date: s3.business_date }, { utc_date: utcDate, business_date: D }, 'organization_date_differs_from_utc');
    requireEqual(s3.instrument, { kind: 'certificate', visits_count: 0, status: 'active', remaining_amount_rub: FACE_VALUE_RUB, remaining_visits: 0, expires_on: D, issued_by_owner: true }, 'instrument_after_b1_cycle');
    requireEqual({ b1_rows: s3.by_booking.b1_rows, b1_status: s3.by_booking.b1_status, b1_amount_rub: s3.by_booking.b1_amount_rub }, { b1_rows: 1, b1_status: 'released', b1_amount_rub: BOOKING_PRICE_RUB }, 'b1_released_amount_1000');
    requireEqual(s3.ledger, { total: 3, issued: 1, reserved: 1, released: 1, expired: 0, reserved_delta_rub: -BOOKING_PRICE_RUB, released_delta_rub: BOOKING_PRICE_RUB, last_event: 'released', last_amount_balance_rub: FACE_VALUE_RUB, last_visits_balance: 0, last_actor_owner: true, last_actor_null: false }, 'ledger_after_b1_cycle');
    requireEqual(s3.requests, { total: 2, reserve_rows: 1, release_rows: 1, reserve_done: 1, release_done: 1, negative_rows: 0 }, 'requests_after_b1_cycle');
    requireEqual({ audit_issued: s3.audit_issued, audit_reserve: s3.audit_reserve, audit_release: s3.audit_release, audit_expired: s3.audit_expired }, { audit_issued: 1, audit_reserve: 1, audit_release: 1, audit_expired: 0 }, 'audit_after_b1_cycle');
    requireEqual(s3.bookings, { b1_date: D, b2_date: D, b3_date: D, b1_active_bindings: 0, b2_active_bindings: 0, b3_bindings: 0, org_bookings: 3 }, 'bookings_after_b1_cycle');
    requireEqual({ instrument_count: s3.instrument_count, product_count: s3.product_count }, { instrument_count: 1, product_count: 1 }, 'counts_after_b1_cycle');
    ev.snapshots.s3 = s3;
    ev.timeline.s3ObservedUtc = s3Raw.observed_utc;
    log('B03T_STAGE s3 ok instrument=active remaining=5000 ledger=3 requests=2 audit_release=1');

    // Staff reserve B2: this reservation stays until phase 2.
    state.stage = 'reserve_b2';
    ids.requestReserveB2 = randomUUID();
    const rb2Res = await rpc('reserve_b2', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.b2, p_action: 'reserve', p_amount_rub: null, p_request_id: ids.requestReserveB2 }, token);
    const rb2 = rpcBody('reserve_b2', rb2Res, 'reserve_b2');
    requireCheck(isUuid(rb2.id) && rb2.organization_id === ids.org && rb2.status === 'reserved' && rb2.replayed === false && rb2.request_id === ids.requestReserveB2, 'reserve_b2_reserved');
    ids.redemptionB2 = rb2.id;
    ev.reserveB2 = { entrypoint: 'public.apply_minuta_benefit_v149', action: 'reserve', booking: ids.b2, amountRub: null, requestId: ids.requestReserveB2, response: pickActionResponse(rb2) };
    log('B03T_STAGE reserve_b2 ok status=reserved');

    // Public anon call exactly as the website makes it: the deployed fail-closed stub must refuse.
    state.stage = 'public_stub';
    ids.requestPublicProbe = randomUUID();
    const pubRes = await rpc('public_stub', 'book_minuta_appointment_with_benefit_v115', { p_request_id: ids.requestPublicProbe, p_slug: ids.slug, p_location: ids.loc, p_service: ids.svc, p_date: D, p_time: '11:30:00', p_client_name: 'УЧЕБНЫЙ КЛИЕНТ B03', p_client_phone: ids.phone, p_benefit_code: publicCode }, state.cfg.key);
    const pubErr = pgError(pubRes);
    requireCheck(pubRes.ok === false && pubErr.code === 'P0001' && pubErr.message === 'benefit_not_available', 'stub_refused_fail_closed');
    ev.publicBooking = { entrypoint: 'public.book_minuta_appointment_with_benefit_v115', auth: 'anon publishable key (same RPC the public website calls when a benefit code is entered)', date: D, time: '11:30', requestId: ids.requestPublicProbe, httpStatus: pubRes.status, code: pubErr.code, message: pubErr.message, outcome: 'refused_by_deployed_fail_closed_stub', bookingCreated: false, note: 'positive public benefit booking is not observable in the deployed product; public booking route is unobserved' };
    log('B03T_STAGE public_stub ok code=P0001 message=benefit_not_available http=' + pubRes.status);

    state.stage = 'workspace';
    const wsRaw = rpcBody('workspace', await rpc('workspace', 'get_minuta_benefit_workspace', { p_organization: ids.org }, token), 'workspace');
    let ws; try { ws = extractWorkspace(wsRaw); } catch { throw new StageError('workspace', 'workspace_shape'); }
    requireEqual({ organization_id: ws.organization_id, current_role: ws.current_role, timezone: ws.timezone, business_date: ws.business_date, enabled: ws.enabled }, { organization_id: ids.org, current_role: 'owner', timezone: SYNTHETIC_TIMEZONE, business_date: D, enabled: true }, 'workspace_business_date');
    requireEqual({ instrument_count: ws.instrument_count, instruments: ws.instruments }, { instrument_count: 1, instruments: [{ id: ids.instrument, status: 'active', expires_on: D, remaining_amount_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, remaining_visits: 0 }] }, 'workspace_instrument');
    requireEqual({ bookings_count: ws.bookings_count, clients_count: ws.clients_count, products_count: ws.products_count, redemptions: ws.redemptions, audit_count: ws.audit_count }, { bookings_count: 3, clients_count: 1, products_count: 1, redemptions: { total: 2, reserved: 1, released: 1 }, audit_count: 6 }, 'workspace_counts');
    ev.workspace = { entrypoint: 'public.get_minuta_benefit_workspace', extracted: ws };
    log('B03T_STAGE workspace ok business_date=' + D + ' timezone=' + SYNTHETIC_TIMEZONE + ' instrument=active remaining=4000');

    state.stage = 'lifecycle';
    const lcRaw = rpcBody('lifecycle', await rpc('lifecycle', 'get_minuta_benefit_lifecycle_v150', { p_organization: ids.org, p_client_account: ids.client }, token), 'lifecycle');
    let lc; try { lc = extractLifecycle(lcRaw, ids.owner, ids.instrument); } catch { throw new StageError('lifecycle', 'lifecycle_shape'); }
    requireEqual({ organization_id: lc.organization_id, client_account_id: lc.client_account_id, current_role: lc.current_role, instrument_count: lc.instrument_count }, { organization_id: ids.org, client_account_id: ids.client, current_role: 'owner', instrument_count: 1 }, 'lifecycle_scope');
    requireEqual(lc.instrument, { id: ids.instrument, status: 'active', expires_on: D, remaining_amount_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, remaining_visits: 0, allowed_actions: ['freeze'], freeze_count: 0, total_frozen_days: 0 }, 'lifecycle_instrument_active');
    requireEqual(lc.history.map(h => h.event_type), ['reserved', 'released', 'reserved', 'issued'], 'lifecycle_history_events');
    requireEqual(lc.history.map(h => [h.amount_delta_rub, h.visits_delta, h.amount_balance_rub, h.visits_balance]), [[-BOOKING_PRICE_RUB, 0, 4000, 0], [BOOKING_PRICE_RUB, 0, 5000, 0], [-BOOKING_PRICE_RUB, 0, 4000, 0], [FACE_VALUE_RUB, 0, 5000, 0]], 'lifecycle_history_amounts');
    requireCheck(lc.history.every(h => h.actor_is_owner === true && h.actor_null === false), 'lifecycle_history_actor_owner');
    requireCheck(lc.expired_events === 0, 'lifecycle_no_expired_on_last_day');
    ev.lifecycle = { entrypoint: 'public.get_minuta_benefit_lifecycle_v150', extracted: lc };
    log('B03T_STAGE lifecycle ok status=active expired_events=0 history=4');

    state.stage = 's4';
    const s4Raw = takeSnapshot('s4');
    const s4 = s4Raw && s4Raw.snapshot;
    requireCheck(s4 && typeof s4 === 'object', 'snapshot_present');
    requireEqual({ utc_date: s4.utc_date, business_date: s4.business_date }, { utc_date: utcDate, business_date: D }, 'organization_date_differs_from_utc');
    requireEqual(s4.instrument, { kind: 'certificate', visits_count: 0, status: 'active', remaining_amount_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, remaining_visits: 0, expires_on: D, issued_by_owner: true }, 'instrument_final');
    requireEqual(s4.by_booking, { b1_rows: 1, b1_status: 'released', b1_amount_rub: BOOKING_PRICE_RUB, b2_rows: 1, b2_status: 'reserved', b2_amount_rub: BOOKING_PRICE_RUB, b3_rows: 0, b3_status: 'none', b3_amount_rub: 0 }, 'redemptions_final');
    requireEqual(s4.ledger, { total: 4, issued: 1, reserved: 2, released: 1, expired: 0, reserved_delta_rub: -2 * BOOKING_PRICE_RUB, released_delta_rub: BOOKING_PRICE_RUB, last_event: 'reserved', last_amount_balance_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, last_visits_balance: 0, last_actor_owner: true, last_actor_null: false }, 'ledger_final');
    requireEqual(s4.requests, { total: 3, reserve_rows: 2, release_rows: 1, reserve_done: 2, release_done: 1, negative_rows: 0 }, 'requests_final');
    requireEqual({ audit_issued: s4.audit_issued, audit_reserve: s4.audit_reserve, audit_release: s4.audit_release, audit_expired: s4.audit_expired }, { audit_issued: 1, audit_reserve: 2, audit_release: 1, audit_expired: 0 }, 'audit_final');
    requireEqual(s4.bookings, { b1_date: D, b2_date: D, b3_date: D, b1_active_bindings: 0, b2_active_bindings: 1, b3_bindings: 0, org_bookings: 3 }, 'bookings_final');
    requireEqual({ instrument_count: s4.instrument_count, product_count: s4.product_count }, { instrument_count: 1, product_count: 1 }, 'counts_final');
    ev.snapshots.s4Final = s4;
    ev.timeline.s4ObservedUtc = s4Raw.observed_utc;

    ev.ok = true;
    ev.executedAtUtc = s4Raw.observed_utc || null;
    ev.ids = evidenceIds(ids);
    ev.settlement = { finalState: 'last valid day D inclusive: certificate active, expires_on=D, remaining 4000; B1 released 1000, B2 reserved 1000 (released in phase 2), B3 untouched; owner not banned (needed for phase 2)', ownerBanned: false };
    ev.limits = { cohorts: 1, rpcDispatches: dispatches, rpcLimit: RPC_LIMIT, snapshots: state.snapshotsTaken, snapshotsLimit: SNAPSHOT_LIMIT, windowSeconds: Math.round((now().getTime() - startedMs) / 1000) };
    ev.checkCount = checks.length;
    ev.checks = checks;
    const receipt = identityReceipt(sha, env.GITHUB_RUN_ID, ids);
    sealAndPrint();
    log('B03T_RECEIPT ' + receipt);
    log('B03T_OK phase=1 stage=done checks=' + checks.length + ' dispatches=' + dispatches + ' snapshots=' + state.snapshotsTaken + ' owner_not_banned=true');
    return { ok: true, evidence: ev };
  } catch (error) {
    const stage = (error && error.stage) || state.stage;
    const failure = { stage, code: (error && error.code) || 'error' };
    if (error && error.sqlState) failure.sqlstate = error.sqlState;
    if (error && error.httpStatus) failure.httpStatus = error.httpStatus;
    if (error && error.pgCode) failure.pgCode = error.pgCode;
    if (error && error.pgMessage) failure.pgMessage = error.pgMessage;
    ev.ok = false;
    ev.failure = failure;
    ev.ids = evidenceIds(state.ids);
    ev.limits = { cohorts: 1, rpcDispatches: dispatches, rpcLimit: RPC_LIMIT, snapshots: state.snapshotsTaken, snapshotsLimit: SNAPSHOT_LIMIT };
    ev.checkCount = checks.length;
    ev.checks = checks;
    if (state.seedCommitted && state.ids && state.dbEnv) {
      try {
        const snap = lastJson(psql('failure', snapshotSql(state.ids), state.dbEnv.read));
        state.snapshotsTaken += 1;
        ev.failureObservedUtc = snap.observed_utc;
        ev.failureSnapshot = snap.snapshot;
      } catch { failure.snapshotUnavailable = true; }
    }
    if (state.userId && state.cfg && state.adminHeaders) {
      try {
        if (state.seedCommitted) {
          const res = await adminCall('cleanup', 'PUT', '/users/' + encodeURIComponent(state.userId), { ban_duration: '876000h' });
          failure.userCleanup = res.ok ? 'banned' : 'ban_failed';
        } else {
          const del = await adminCall('cleanup', 'DELETE', '/users/' + encodeURIComponent(state.userId));
          if (del.ok) failure.userCleanup = 'deleted';
          else {
            const res = await adminCall('cleanup', 'PUT', '/users/' + encodeURIComponent(state.userId), { ban_duration: '876000h' });
            failure.userCleanup = res.ok ? 'banned_after_delete_failed' : 'cleanup_failed';
          }
        }
      } catch { failure.userCleanup = 'cleanup_failed'; }
    }
    try { sealAndPrint(); } catch { failure.seal = 'failed'; }
    logError('B03T_FAIL phase=1 stage=' + stage + ' code=' + failure.code + (failure.sqlstate ? ' sqlstate=' + failure.sqlstate : ''));
    return { ok: false, failure, evidence: ev };
  }
}

async function realMain() {
  const fs = require('node:fs');
  const { execFileSync } = require('node:child_process');
  const result = await main({
    env: process.env,
    fetch: globalThis.fetch,
    execFileSync,
    readFileSync: fs.readFileSync,
    randomUUID: crypto.randomUUID,
    randomBytes: crypto.randomBytes,
    now: () => new Date(),
    execPath: process.execPath,
    cwd: process.cwd(),
    log: line => process.stdout.write(line + '\n'),
    logError: line => process.stderr.write(line + '\n')
  });
  return result.ok;
}

if (require.main === module) {
  realMain().then(ok => { if (!ok) process.exitCode = 1; }).catch(() => { process.stderr.write('B03T_FAIL phase=1 stage=runner code=unhandled\n'); process.exitCode = 1; });
}

module.exports = {
  main, realMain, sealFor, splitSealed, openSealed, preflightSql, seedSql, snapshotSql, extractWorkspace, extractLifecycle,
  SEAL_PUBLIC_KEY, SEAL_PAD_BYTES, SEAL_CHUNK_CHARS, SEAL_INFO, EXPECTED_REF, SYNTHETIC_PHONE, SYNTHETIC_PHONE_PREFIX, syntheticPhoneFor, RPC_LIMIT, SNAPSHOT_LIMIT
};
