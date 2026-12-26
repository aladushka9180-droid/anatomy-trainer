'use strict';
// Phase 2 (day D+1, next evening) of the B03 working acceptance on the isolated synthetic training organization created by phase 1.
// Attempt 3: fixed UTC window, one dispatch, two untouched earlier cohorts.
// Runs only inside the 20:00-24:00 UTC window; otherwise aborts read-only. Read-only preflight failures never touch the owner account.

const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const EXPECTED_TAG = 'b03-phase2-a3-20261227';
const EXPECTED_DATE = '2026-12-27';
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
const PHASE1_COMMIT = '0ea0916a4ba07cd535a9bc4157cf3175d89da78d';
const EXPECTED_ORG_NAME = 'УЧЕБНАЯ ПРИЁМКА B03 (не клиент)';
const SYNTHETIC_TIMEZONE = 'Europe/Samara';
const SYNTHETIC_SLUG_PREFIX = 'b03-training-';
const BOOKING_PRICE_RUB = 1000;
const FACE_VALUE_RUB = 5000;
const RPC_LIMIT = 8;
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

function preflightSql() {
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
    " 'tables_present',(select count(*) from (values ('organizations'),('organization_memberships'),('performer_profiles'),('locations'),('services'),('client_accounts'),('bookings'),('booking_outcomes'),('booking_events'),('benefit_products'),('benefit_product_services'),('organization_benefit_settings'),('client_benefit_instruments'),('benefit_instrument_service_balances'),('benefit_redemptions'),('benefit_ledger'),('benefit_audit_log'),('benefit_application_requests')) as expected(name) where to_regclass('public.'||expected.name) is not null)",
    ')::text;',
    'rollback;'
  ].join('\n');
}

function locateSql() {
  const N = "'" + EXPECTED_ORG_NAME + "'";
  const S = "'" + SYNTHETIC_SLUG_PREFIX + "%'";
  return `begin;
set local row_security=off;
set local statement_timeout='15s';
set local lock_timeout='3000ms';
set local search_path=pg_catalog,public;
select jsonb_build_object(
 'utc_date',to_char(now() at time zone 'UTC','YYYY-MM-DD'),
 'utc_hour',to_char(now() at time zone 'UTC','HH24')::int,
 'samara_date',to_char(pg_catalog.timezone('${SYNTHETIC_TIMEZONE}',clock_timestamp()),'YYYY-MM-DD'),
 'prior_days',(select count(distinct (created_at at time zone 'UTC')::date) from public.organizations where public_slug like 'b03-training-%' and name='УЧЕБНАЯ ПРИЁМКА B03 (не клиент)' and (created_at at time zone 'UTC')::date in (date '2026-12-17',date '2026-12-21')),
 'org_count',(select count(*) from public.organizations o where o.public_slug like ${S}),
 'org',(select jsonb_build_object(
   'id',o.id,
   'slug',o.public_slug,
   'name',o.name,
   'created_utc_date',to_char(o.created_at at time zone 'UTC','YYYY-MM-DD'),
   'status',o.status,
   'public_booking_enabled',o.public_booking_enabled,
   'owner',o.legacy_performer_id,
   'owner_email',(select u.email from auth.users u where u.id=o.legacy_performer_id),
   'owner_membership',(select count(*) from public.organization_memberships m where m.organization_id=o.id and m.user_id=o.legacy_performer_id and m.role='owner' and m.active),
   'location_count',(select count(*) from public.locations l where l.organization_id=o.id),
   'location_id',(select l.id from public.locations l where l.organization_id=o.id and l.is_primary limit 1),
   'timezone',(select l.timezone from public.locations l where l.organization_id=o.id and l.is_primary limit 1),
   'enabled',coalesce((select s.enabled from public.organization_benefit_settings s where s.organization_id=o.id),false),
   'business_date',public.minuta_benefit_business_date_v192(o.id)::text,
   'product_count',(select count(*) from public.benefit_products p where p.organization_id=o.id),
   'instrument_count',(select count(*) from public.client_benefit_instruments i where i.organization_id=o.id),
   'instrument',(select jsonb_build_object('id',i.id,'product_id',i.product_id,'client_account_id',i.client_account_id,'kind',i.product_snapshot->>'kind','visits_count',coalesce((i.product_snapshot->>'visits_count')::integer,0),'status',i.status,'expires_on',i.expires_on::text,'remaining_amount_rub',i.remaining_amount_rub,'remaining_visits',i.remaining_visits,'issued_by_owner',i.issued_by=o.legacy_performer_id) from public.client_benefit_instruments i where i.organization_id=o.id order by i.issued_at,i.id limit 1),
   'bookings',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'date',b.booking_date::text,'time',to_char(b.booking_time,'HH24:MI'),'status',b.status,'price',b.total_price_rub,'client_account_id',b.client_account_id) order by b.booking_time,b.id) from public.bookings b where b.organization_id=o.id and b.client_account_id is not null and b.booking_date>=public.minuta_benefit_business_date_v192(o.id)-90 and b.status<>'cancelled'),'[]'::jsonb)
 ) from public.organizations o where o.name=${N} and o.public_slug='b03-training-${cohortHex(PHASE1_COMMIT)}')
)::text;
rollback;`;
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
  'ledger',(select jsonb_build_object('total',count(*),'issued',count(*) filter (where event_type='issued'),'reserved',count(*) filter (where event_type='reserved'),'released',count(*) filter (where event_type='released'),'expired',count(*) filter (where event_type='expired'),'reserved_delta_rub',coalesce(sum(amount_delta_rub) filter (where event_type='reserved'),0)::integer,'released_delta_rub',coalesce(sum(amount_delta_rub) filter (where event_type='released'),0)::integer,'last_event',(select x.event_type from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_amount_balance_rub',(select x.amount_balance_rub from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_visits_balance',(select x.visits_balance from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_actor_owner',(select coalesce(x.actor_id=${OWNER},false) from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_actor_null',(select x.actor_id is null from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1)) from public.benefit_ledger where instrument_id=${INSTR_ID} and organization_id=${ORG}),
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
    clientAccount: ids.client || null,
    bookings: { b1: ids.b1 || null, b2: ids.b2 || null, b3: ids.b3 || null },
    product: ids.product || null,
    instrument: ids.instrument || null,
    redemption: ids.redemptionB2 || null,
    ownerUser: ids.owner || null,
    requests: {
      issueExpired: ids.requestIssueExpired || null,
      reserveB3: ids.requestReserveB3 || null,
      releaseB2: ids.requestReleaseB2 || null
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

  const state = { stage: 'env', authTouched: false, userId: null, ids: null, dbEnv: null, adminHeaders: null, snapshotsTaken: 0, D: null, next: null };
  const checks = [];
  const ev = {
    kind: 'ELDION_BENEFIT_B03_TRAINING_ACCEPTANCE_V1',
    phase: 2,
    attempt: 3,
    ok: false,
    executedAtUtc: null,
    commit: null,
    repository: null,
    runId: null,
    runUrl: null,
    phase1Ref: PHASE1_COMMIT,
    authorization: 'Owner approved attempt 3 on 2026-12-26 under PACKAGE-B03, isolated training data only.',
    contour: 'Production '+EXPECTED_REF+' / minuta-production: attempt 3 only, no changes to earlier cohorts.',
    trigger: 'Single workflow_dispatch b03-phase2-a3-20261227 20:00-24:00 UTC',
    actorRole: 'owner',
    productKind: 'certificate',
    entrypoint: 'public.get_minuta_benefit_workspace, public.issue_minuta_benefit, public.apply_minuta_benefit_v149, public.get_minuta_benefit_lifecycle_v150 (staff cabinet path over PostgREST with the owner password-grant JWT after an admin password reset); private public.apply_minuta_benefit is never called directly',
    routesObserved: ['workspace view', 'issue refusal on an expired product', 'staff reserve refusal', 'lifecycle expiry sync and view', 'staff release of a reservation on an expired certificate'],
    unobservedRoutes: ['public booking'],
    unobservedVariants: ['visit_pass', 'package'],
    privacy: 'Only opaque ids and counters/booleans of the synthetic training organization; no public_code, client name/phone, email, JWT, password, DB URL or raw dump.'
  };

  let sha = '';
  let email = '';
  let newPassword = '';
  let token = '';
  let dispatches = 0;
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
    if (!/^[0-9a-f]{40}$/.test(PHASE1_COMMIT)) throw new StageError('env', 'phase1_ref_not_baked');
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
    const pf = lastJson(psql('preflight', preflightSql(), state.dbEnv.read));
    requireCheck(Number.isInteger(pf.server_major) && pf.server_major >= 15, 'server_major');
    for (const k of ['fn_v149', 'fn_private_apply', 'fn_issue', 'fn_upsert_product', 'fn_enable', 'fn_helper', 'fn_timezone', 'fn_workspace', 'fn_lifecycle', 'fn_sync', 'fn_stub']) requireCheck(pf[k] === true, k);
    for (const k of ['acl_authenticated_v149', 'acl_authenticated_issue', 'acl_authenticated_workspace', 'acl_authenticated_lifecycle', 'acl_anon_stub', 'r3_uses_business_date', 'r3_cert_cap', 'issue_uses_business_date', 'wrapper_uses_requests', 'workspace_uses_tz', 'sync_uses_org_clock', 'lifecycle_calls_sync', 'stub_failclosed']) requireCheck(pf[k] === true, k);
    for (const k of ['acl_anon_v149', 'acl_authenticated_private_apply']) requireCheck(pf[k] === false, k);
    requireCheck(pf.tables_present === 18, 'tables_present');
    requireCheck(DATE_RE.test(String(pf.utc_date)) && DATE_RE.test(String(pf.samara_date)) && Number.isInteger(pf.utc_hour), 'window_values');
    requireCheck(pf.utc_date === EXPECTED_DATE, 'window_date');
    requireCheck(pf.utc_hour >= 20 && pf.utc_hour <= 23, 'window_hour');
    requireCheck(pf.samara_date === addDays(pf.utc_date, 1), 'window_samara_ahead');

    const loc = lastJson(psql('preflight', locateSql(), state.dbEnv.read));
    requireCheck(loc && loc.utc_date === pf.utc_date && loc.samara_date === pf.samara_date && loc.utc_hour === pf.utc_hour, 'window_consistent');
    requireCheck(loc.org_count === 3 && loc.prior_days === 2, 'three_cohorts');
    const org = loc.org;
    requireCheck(org && typeof org === 'object', 'training_org_found');
    requireCheck(typeof org.slug === 'string' && /^b03-training-[0-9a-f]{16}$/.test(org.slug), 'slug_shape');
    requireCheck(org.name === EXPECTED_ORG_NAME, 'org_name');
    requireCheck(org.created_utc_date === addDays(loc.utc_date, -1), 'training_org_created_yesterday_utc');
    requireCheck(org.status === 'active' && org.public_booking_enabled === false, 'org_flags');
    requireCheck(isUuid(org.owner) && isUuid(org.id), 'owner_uuid');
    requireCheck(typeof org.owner_email === 'string' && /^b03-training-[0-9a-f]{16}@example\.invalid$/.test(org.owner_email), 'owner_email_shape');
    requireCheck(org.owner_membership === 1, 'owner_membership');
    requireCheck(org.location_count === 1 && isUuid(org.location_id), 'location');
    requireCheck(org.timezone === SYNTHETIC_TIMEZONE, 'org_timezone');
    requireCheck(org.enabled === true, 'benefits_enabled');
    requireCheck(org.business_date === loc.samara_date, 'org_business_date');
    requireCheck(org.product_count === 1 && org.instrument_count === 1, 'org_counts');
    const D = String(loc.utc_date);
    const next = addDays(D, 1);
    requireCheck(next === loc.samara_date, 'phase_continuity');
    const ins = org.instrument;
    requireCheck(ins && typeof ins === 'object', 'instrument_found');
    requireCheck(isUuid(ins.id) && isUuid(ins.product_id) && isUuid(ins.client_account_id), 'instrument_ids');
    requireCheck(ins.kind === 'certificate' && ins.visits_count === 0, 'instrument_kind');
    requireCheck(ins.status === 'active', 'instrument_active_before_sync');
    requireCheck(ins.expires_on === D, 'instrument_expired_yesterday');
    requireCheck(ins.remaining_amount_rub === FACE_VALUE_RUB - BOOKING_PRICE_RUB && ins.remaining_visits === 0, 'instrument_balance');
    requireCheck(ins.issued_by_owner === true, 'instrument_issued_by_owner');
    requireCheck(Array.isArray(org.bookings) && org.bookings.length === 3, 'bookings_count');
    const sorted = org.bookings.slice().sort((a, b) => String(a.time).localeCompare(String(b.time)));
    requireCheck(sorted.map(b => b.time).join(',') === '09:00,10:00,11:00', 'bookings_times');
    requireCheck(sorted.every(b => b.date === D && b.status === 'confirmed' && b.price === BOOKING_PRICE_RUB && b.client_account_id === ins.client_account_id && isUuid(b.id)), 'bookings_shape');
    requireCheck(new Set(sorted.map(b => b.id)).size === 3, 'bookings_distinct');
    state.D = D;
    state.next = next;
    const ids = {
      owner: org.owner, org: org.id, loc: org.location_id, slug: org.slug, client: ins.client_account_id,
      b1: sorted[0].id, b2: sorted[1].id, b3: sorted[2].id,
      product: ins.product_id, instrument: ins.id, redemptionB2: null,
      requestIssueExpired: randomUUID(), requestReserveB3: randomUUID(), requestReleaseB2: randomUUID(),
      negatives: []
    };
    ids.negatives = [ids.requestIssueExpired, ids.requestReserveB3];
    const firstRun = env.B03T_PHASE1_RUN_ID;
    requireCheck(/^[1-9]\d{0,14}$/.test(firstRun || '') && firstRun !== env.GITHUB_RUN_ID, 'first_run');
    requireCheck(org.slug === SYNTHETIC_SLUG_PREFIX + cohortHex(PHASE1_COMMIT) &&
      org.owner_email === org.slug + '@example.invalid' &&
      identityReceipt(PHASE1_COMMIT, firstRun, ids) === env.B03T_RECEIPT, 'phase1_identity');
    ev.phase1RunId = firstRun;
    state.ids = ids;
    ev.preflight = { serverMajor: pf.server_major, dbUtc: pf.db_utc || null };
    ev.window = { utcDate: loc.utc_date, utcHour: loc.utc_hour, samaraDate: loc.samara_date, businessDate: loc.samara_date, utcHourRange: '20-23', samaraAheadOfUtc: true };
    ev.seed = { method: 'none: phase 2 reuses the exact receipt-bound organization created by phase 1 on the previous UTC day; no new seed data is created', priorPhaseCommit: PHASE1_COMMIT, priorBusinessDate: D, businessDate: next };
    log('B03T_STAGE preflight ok server_major=' + pf.server_major + ' tables=18 utc_date=' + loc.utc_date + ' samara_date=' + loc.samara_date + ' utc_hour=' + loc.utc_hour + ' training_orgs=' + loc.org_count);
    log('B03T_STAGE locate ok instrument=active remaining=4000 expires_on=' + D + ' bookings=3 audit_count_expected=6');

    state.stage = 'auth';
    newPassword = randomBytes(24).toString('base64url');
    email = org.owner_email;
    state.userId = ids.owner;
    state.authTouched = true;
    const reset = await adminCall('auth', 'PUT', '/users/' + encodeURIComponent(state.userId), { password: newPassword });
    if (!(reset.ok && reset.body && typeof reset.body === 'object')) throw new StageError('auth', 'owner_password_reset_failed', { httpStatus: reset.status });
    checks.push('auth:owner_password_reset');
    const signIn = await http('auth', state.cfg.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: state.cfg.key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ email, password: newPassword }) });
    if (!(signIn.ok && signIn.body && typeof signIn.body.access_token === 'string')) throw new StageError('auth', 'owner_sign_in_failed', { httpStatus: signIn.status });
    token = signIn.body.access_token;
    if (!(signIn.body.user && signIn.body.user.id === ids.owner)) throw new StageError('auth', 'owner_sign_in_user_mismatch');
    let jwtPayload = null;
    try { jwtPayload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch { throw new StageError('auth', 'access_token_shape'); }
    if (jwtPayload.sub !== ids.owner || jwtPayload.role !== 'authenticated' || jwtPayload.aud !== 'authenticated' || !(jwtPayload.exp > Math.floor(now().getTime() / 1000) + 60)) throw new StageError('auth', 'access_token_claims');
    checks.push('auth:owner_password_grant');
    checks.push('auth:access_token_claims');
    log('B03T_STAGE auth ok owner_password_reset=true signed_in=true');

    state.stage = 's0';
    const s0Raw = takeSnapshot('s0');
    const s0 = s0Raw && s0Raw.snapshot;
    requireCheck(s0 && typeof s0 === 'object', 'snapshot_present');
    requireEqual({ utc_date: s0.utc_date, business_date: s0.business_date }, { utc_date: D, business_date: next }, 'organization_next_day_vs_utc');
    requireEqual(s0.instrument, { kind: 'certificate', visits_count: 0, status: 'active', remaining_amount_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, remaining_visits: 0, expires_on: D, issued_by_owner: true }, 'instrument_active_before_sync');
    requireEqual(s0.by_booking, { b1_rows: 1, b1_status: 'released', b1_amount_rub: BOOKING_PRICE_RUB, b2_rows: 1, b2_status: 'reserved', b2_amount_rub: BOOKING_PRICE_RUB, b3_rows: 0, b3_status: 'none', b3_amount_rub: 0 }, 'redemptions_before');
    requireEqual(s0.ledger, { total: 4, issued: 1, reserved: 2, released: 1, expired: 0, reserved_delta_rub: -2 * BOOKING_PRICE_RUB, released_delta_rub: BOOKING_PRICE_RUB, last_event: 'reserved', last_amount_balance_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, last_visits_balance: 0, last_actor_owner: true, last_actor_null: false }, 'ledger_before');
    requireEqual(s0.requests, { total: 3, reserve_rows: 2, release_rows: 1, reserve_done: 2, release_done: 1, negative_rows: 0 }, 'requests_before');
    requireEqual({ audit_issued: s0.audit_issued, audit_reserve: s0.audit_reserve, audit_release: s0.audit_release, audit_expired: s0.audit_expired }, { audit_issued: 1, audit_reserve: 2, audit_release: 1, audit_expired: 0 }, 'audit_before');
    requireEqual(s0.bookings, { b1_date: D, b2_date: D, b3_date: D, b1_active_bindings: 0, b2_active_bindings: 1, b3_bindings: 0, org_bookings: 3 }, 'bookings_before');
    requireEqual({ instrument_count: s0.instrument_count, product_count: s0.product_count }, { instrument_count: 1, product_count: 1 }, 'counts_before');
    ev.snapshots = { s0: s0 };
    ev.timeline = { s0ObservedUtc: s0Raw.observed_utc };
    log('B03T_STAGE s0 ok business_date=' + next + ' utc_date=' + D + ' instrument=active remaining=4000 ledger=4 requests=3');

    // Workspace (cabinet view): organization already lives in D+1 while the instrument still says active with expires_on = D.
    state.stage = 'workspace_before';
    const wbRaw = rpcBody('workspace_before', await rpc('workspace_before', 'get_minuta_benefit_workspace', { p_organization: ids.org }, token), 'workspace_before');
    let wb; try { wb = extractWorkspace(wbRaw); } catch { throw new StageError('workspace_before', 'workspace_shape'); }
    requireEqual({ organization_id: wb.organization_id, current_role: wb.current_role, timezone: wb.timezone, business_date: wb.business_date, enabled: wb.enabled }, { organization_id: ids.org, current_role: 'owner', timezone: SYNTHETIC_TIMEZONE, business_date: next, enabled: true }, 'workspace_before_business_date');
    requireEqual({ instrument_count: wb.instrument_count, instruments: wb.instruments }, { instrument_count: 1, instruments: [{ id: ids.instrument, status: 'active', expires_on: D, remaining_amount_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, remaining_visits: 0 }] }, 'workspace_before_instrument_active');
    requireCheck(wb.instrument_count === 1 && wb.instruments[0].expires_on < wb.business_date, 'workspace_before_cabinet_expired_by_date');
    requireEqual({ bookings_count: wb.bookings_count, clients_count: wb.clients_count, products_count: wb.products_count, redemptions: wb.redemptions, audit_count: wb.audit_count }, { bookings_count: 3, clients_count: 1, products_count: 1, redemptions: { total: 2, reserved: 1, released: 1 }, audit_count: 6 }, 'workspace_before_counts');
    ev.workspaceBefore = { entrypoint: 'public.get_minuta_benefit_workspace', extracted: wb, cabinetDerivedExpired: wb.instruments[0].expires_on < wb.business_date };
    log('B03T_STAGE workspace_before ok business_date=' + next + ' timezone=' + SYNTHETIC_TIMEZONE + ' instrument=active expires_on=' + D + ' cabinet_expired=true');

    // Issue with p_expires_on = D (the instrument's last day, yesterday in the organization calendar): old UTC-date code would accept.
    state.stage = 'issue_expired';
    const ixRes = await rpc('issue_expired', 'issue_minuta_benefit', { p_organization: ids.org, p_product: ids.product, p_client_account: ids.client, p_expires_on: D, p_request_id: ids.requestIssueExpired }, token);
    const ixErr = pgError(ixRes);
    requireCheck(ixRes.ok === false && ixErr.code === '22023' && ixErr.message === 'invalid_benefit_expiry', 'expired_product_refused');
    ev.refusedIssueExpired = { entrypoint: 'public.issue_minuta_benefit', action: 'issue', expiresOn: D, requestId: ids.requestIssueExpired, httpStatus: ixRes.status, code: ixErr.code, message: ixErr.message, outcome: 'refused_as_expected', note: 'expires_on D is yesterday in the organization calendar (business date D+1)' };
    log('B03T_STAGE issue_expired ok code=22023 message=invalid_benefit_expiry http=' + ixRes.status);

    state.stage = 'reserve_b3_refused';
    const rb3Res = await rpc('reserve_b3_refused', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.b3, p_action: 'reserve', p_amount_rub: null, p_request_id: ids.requestReserveB3 }, token);
    const rb3Err = pgError(rb3Res);
    requireCheck(rb3Res.ok === false && rb3Err.code === '55000' && rb3Err.message === 'benefit_not_available', 'expired_certificate_reserve_refused');
    ev.refusedReserveB3 = { entrypoint: 'public.apply_minuta_benefit_v149', action: 'reserve', booking: ids.b3, instrument: ids.instrument, amountRub: null, requestId: ids.requestReserveB3, httpStatus: rb3Res.status, code: rb3Err.code, message: rb3Err.message, outcome: 'refused_as_expected', note: 'instrument is past expires_on in the organization calendar even before the expiry sync runs' };
    log('B03T_STAGE reserve_b3_refused ok code=55000 message=benefit_not_available http=' + rb3Res.status);

    state.stage = 's1';
    const s1Raw = takeSnapshot('s1');
    const s1 = s1Raw && s1Raw.snapshot;
    requireCheck(s1 && typeof s1 === 'object', 'snapshot_present');
    try { assert.deepStrictEqual(s1, s0); } catch { throw new StageError('s1', 'state_changed_after_refusals'); }
    checks.push('s1:deep_equal_to_s0');
    ev.snapshots.s1 = s1;
    ev.timeline.s1ObservedUtc = s1Raw.observed_utc;
    log('B03T_STAGE s1 ok unchanged=true after_refused_issue_and_reserve');

    // Lifecycle view runs the expiry sync in the organization timezone: active -> expired, zero-delta ledger row (benefit_ledger deltas are NOT NULL DEFAULT 0), clock actor.
    state.stage = 'lifecycle';
    const lcRaw = rpcBody('lifecycle', await rpc('lifecycle', 'get_minuta_benefit_lifecycle_v150', { p_organization: ids.org, p_client_account: ids.client }, token), 'lifecycle');
    let lc; try { lc = extractLifecycle(lcRaw, ids.owner, ids.instrument); } catch { throw new StageError('lifecycle', 'lifecycle_shape'); }
    requireEqual({ organization_id: lc.organization_id, client_account_id: lc.client_account_id, current_role: lc.current_role, instrument_count: lc.instrument_count }, { organization_id: ids.org, client_account_id: ids.client, current_role: 'owner', instrument_count: 1 }, 'lifecycle_scope');
    requireEqual(lc.instrument, { id: ids.instrument, status: 'expired', expires_on: D, remaining_amount_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, remaining_visits: 0, allowed_actions: [], freeze_count: 0, total_frozen_days: 0 }, 'lifecycle_instrument_expired_after_sync');
    requireEqual(lc.history.map(h => h.event_type), ['expired', 'reserved', 'released', 'reserved', 'issued'], 'lifecycle_history_events');
    requireEqual(lc.history.map(h => [h.amount_delta_rub, h.visits_delta, h.amount_balance_rub, h.visits_balance]), [[0, 0, 4000, 0], [-BOOKING_PRICE_RUB, 0, 4000, 0], [BOOKING_PRICE_RUB, 0, 5000, 0], [-BOOKING_PRICE_RUB, 0, 4000, 0], [FACE_VALUE_RUB, 0, 5000, 0]], 'lifecycle_history_amounts');
    requireEqual(lc.history[0], { event_type: 'expired', amount_delta_rub: 0, visits_delta: 0, amount_balance_rub: 4000, visits_balance: 0, actor_is_owner: false, actor_null: true }, 'lifecycle_expired_event_clock_actor_null');
    requireCheck(lc.history.slice(1).every(h => h.actor_is_owner === true && h.actor_null === false), 'lifecycle_history_actor_owner');
    requireCheck(lc.expired_events === 1, 'lifecycle_expired_once');
    ev.lifecycle = { entrypoint: 'public.get_minuta_benefit_lifecycle_v150', extracted: lc };
    log('B03T_STAGE lifecycle ok status=expired expired_events=1 history=5');

    state.stage = 's2';
    const s2Raw = takeSnapshot('s2');
    const s2 = s2Raw && s2Raw.snapshot;
    requireCheck(s2 && typeof s2 === 'object', 'snapshot_present');
    requireEqual({ utc_date: s2.utc_date, business_date: s2.business_date }, { utc_date: D, business_date: next }, 'organization_next_day_vs_utc');
    requireEqual(s2.instrument, { kind: 'certificate', visits_count: 0, status: 'expired', remaining_amount_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, remaining_visits: 0, expires_on: D, issued_by_owner: true }, 'instrument_expired_after_sync');
    requireEqual(s2.by_booking, { b1_rows: 1, b1_status: 'released', b1_amount_rub: BOOKING_PRICE_RUB, b2_rows: 1, b2_status: 'reserved', b2_amount_rub: BOOKING_PRICE_RUB, b3_rows: 0, b3_status: 'none', b3_amount_rub: 0 }, 'redemptions_after_sync');
    requireEqual(s2.ledger, { total: 5, issued: 1, reserved: 2, released: 1, expired: 1, reserved_delta_rub: -2 * BOOKING_PRICE_RUB, released_delta_rub: BOOKING_PRICE_RUB, last_event: 'expired', last_amount_balance_rub: FACE_VALUE_RUB - BOOKING_PRICE_RUB, last_visits_balance: 0, last_actor_owner: false, last_actor_null: true }, 'ledger_after_sync');
    requireEqual(s2.requests, { total: 3, reserve_rows: 2, release_rows: 1, reserve_done: 2, release_done: 1, negative_rows: 0 }, 'requests_after_sync');
    requireEqual({ audit_issued: s2.audit_issued, audit_reserve: s2.audit_reserve, audit_release: s2.audit_release, audit_expired: s2.audit_expired }, { audit_issued: 1, audit_reserve: 2, audit_release: 1, audit_expired: 1 }, 'audit_after_sync');
    requireEqual(s2.bookings, { b1_date: D, b2_date: D, b3_date: D, b1_active_bindings: 0, b2_active_bindings: 1, b3_bindings: 0, org_bookings: 3 }, 'bookings_after_sync');
    requireEqual({ instrument_count: s2.instrument_count, product_count: s2.product_count }, { instrument_count: 1, product_count: 1 }, 'counts_after_sync');
    ev.snapshots.s2 = s2;
    ev.timeline.s2ObservedUtc = s2Raw.observed_utc;
    log('B03T_STAGE s2 ok instrument=expired remaining=4000 ledger=5 expired=1 audit_expired=1');

    // Staff release of the B2 reservation that stayed active through midnight: returns 1000; instrument stays expired.
    state.stage = 'release_b2';
    const relRes = await rpc('release_b2', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.b2, p_action: 'release', p_amount_rub: null, p_request_id: ids.requestReleaseB2 }, token);
    const rel = rpcBody('release_b2', relRes, 'release_b2');
    requireCheck(isUuid(rel.id) && rel.organization_id === ids.org && rel.status === 'released' && rel.replayed === false && rel.request_id === ids.requestReleaseB2, 'release_b2_released');
    ids.redemptionB2 = rel.id;
    ev.releaseB2 = { entrypoint: 'public.apply_minuta_benefit_v149', action: 'release', booking: ids.b2, requestId: ids.requestReleaseB2, response: pickActionResponse(rel) };
    log('B03T_STAGE release_b2 ok status=released');

    state.stage = 's3';
    const s3Raw = takeSnapshot('s3');
    const s3 = s3Raw && s3Raw.snapshot;
    requireCheck(s3 && typeof s3 === 'object', 'snapshot_present');
    requireEqual({ utc_date: s3.utc_date, business_date: s3.business_date }, { utc_date: D, business_date: next }, 'organization_next_day_vs_utc');
    requireEqual(s3.instrument, { kind: 'certificate', visits_count: 0, status: 'expired', remaining_amount_rub: FACE_VALUE_RUB, remaining_visits: 0, expires_on: D, issued_by_owner: true }, 'instrument_after_release_stays_expired');
    requireEqual(s3.by_booking, { b1_rows: 1, b1_status: 'released', b1_amount_rub: BOOKING_PRICE_RUB, b2_rows: 1, b2_status: 'released', b2_amount_rub: BOOKING_PRICE_RUB, b3_rows: 0, b3_status: 'none', b3_amount_rub: 0 }, 'redemptions_after_release');
    requireEqual(s3.ledger, { total: 6, issued: 1, reserved: 2, released: 2, expired: 1, reserved_delta_rub: -2 * BOOKING_PRICE_RUB, released_delta_rub: 2 * BOOKING_PRICE_RUB, last_event: 'released', last_amount_balance_rub: FACE_VALUE_RUB, last_visits_balance: 0, last_actor_owner: true, last_actor_null: false }, 'ledger_after_release');
    requireEqual(s3.requests, { total: 4, reserve_rows: 2, release_rows: 2, reserve_done: 2, release_done: 2, negative_rows: 0 }, 'requests_after_release');
    requireEqual({ audit_issued: s3.audit_issued, audit_reserve: s3.audit_reserve, audit_release: s3.audit_release, audit_expired: s3.audit_expired }, { audit_issued: 1, audit_reserve: 2, audit_release: 2, audit_expired: 1 }, 'audit_after_release');
    requireEqual(s3.bookings, { b1_date: D, b2_date: D, b3_date: D, b1_active_bindings: 0, b2_active_bindings: 0, b3_bindings: 0, org_bookings: 3 }, 'bookings_after_release');
    requireEqual({ instrument_count: s3.instrument_count, product_count: s3.product_count }, { instrument_count: 1, product_count: 1 }, 'counts_after_release');
    ev.snapshots.s3 = s3;
    ev.timeline.s3ObservedUtc = s3Raw.observed_utc;
    log('B03T_STAGE s3 ok instrument=expired remaining=5000 ledger=6 released=2 requests=4 audit_release=2');

    state.stage = 'workspace_after';
    const waRaw = rpcBody('workspace_after', await rpc('workspace_after', 'get_minuta_benefit_workspace', { p_organization: ids.org }, token), 'workspace_after');
    let wa; try { wa = extractWorkspace(waRaw); } catch { throw new StageError('workspace_after', 'workspace_shape'); }
    requireEqual({ organization_id: wa.organization_id, current_role: wa.current_role, timezone: wa.timezone, business_date: wa.business_date, enabled: wa.enabled }, { organization_id: ids.org, current_role: 'owner', timezone: SYNTHETIC_TIMEZONE, business_date: next, enabled: true }, 'workspace_after_business_date');
    requireEqual({ instrument_count: wa.instrument_count, instruments: wa.instruments }, { instrument_count: 1, instruments: [{ id: ids.instrument, status: 'expired', expires_on: D, remaining_amount_rub: FACE_VALUE_RUB, remaining_visits: 0 }] }, 'workspace_after_instrument_expired');
    requireEqual({ bookings_count: wa.bookings_count, clients_count: wa.clients_count, products_count: wa.products_count, redemptions: wa.redemptions, audit_count: wa.audit_count }, { bookings_count: 3, clients_count: 1, products_count: 1, redemptions: { total: 2, reserved: 0, released: 2 }, audit_count: 8 }, 'workspace_after_counts');
    ev.workspaceAfter = { entrypoint: 'public.get_minuta_benefit_workspace', extracted: wa };
    log('B03T_STAGE workspace_after ok business_date=' + next + ' instrument=expired remaining=5000 redemptions_released=2');

    state.stage = 's4';
    const s4Raw = takeSnapshot('s4');
    const s4 = s4Raw && s4Raw.snapshot;
    requireCheck(s4 && typeof s4 === 'object', 'snapshot_present');
    try { assert.deepStrictEqual(s4, s3); } catch { throw new StageError('s4', 'state_changed_after_workspace_view'); }
    checks.push('s4:deep_equal_to_s3');
    ev.snapshots.s4Final = s4;
    ev.timeline.s4ObservedUtc = s4Raw.observed_utc;

    // Final cleanup of the night: ban the training owner account (kept isolated for readback afterwards).
    state.stage = 'ban';
    const ban = await adminCall('ban', 'PUT', '/users/' + encodeURIComponent(state.userId), { ban_duration: '876000h' });
    if (!ban.ok) throw new StageError('ban', 'ban_failed', { httpStatus: ban.status });
    const afterBan = await http('ban', state.cfg.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: state.cfg.key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ email, password: newPassword }) });
    requireCheck(afterBan.ok === false && [400, 401, 403].includes(afterBan.status), 'signin_after_ban_refused');
    ev.ban = { method: 'Auth admin update ban_duration 876000h', banned: true, signInAfterBanRefused: true, signInAfterBanStatus: afterBan.status };
    log('B03T_STAGE ban ok signin_refused=true http=' + afterBan.status);

    ev.ok = true;
    ev.executedAtUtc = s4Raw.observed_utc || null;
    ev.ids = evidenceIds(ids);
    ev.settlement = { finalState: 'day D+1 after the owner-local midnight: certificate expired (expires_on=D), expiry sync event with zero deltas (schema NOT NULL DEFAULT 0) and clock actor; B1 released on D, B2 reservation released on D+1 returning 1000 (balance 5000), B3 untouched; organization kept isolated for readback; owner banned after the pass', ownerBanned: true, balanceAndRowsUnchangedOnExpiryRefusal: true };
    ev.limits = { cohorts: 1, rpcDispatches: dispatches, rpcLimit: RPC_LIMIT, snapshots: state.snapshotsTaken, snapshotsLimit: SNAPSHOT_LIMIT, windowSeconds: Math.round((now().getTime() - startedMs) / 1000) };
    ev.checkCount = checks.length;
    ev.checks = checks;
    sealAndPrint();
    log('B03T_OK phase=2 stage=done checks=' + checks.length + ' dispatches=' + dispatches + ' snapshots=' + state.snapshotsTaken + ' owner_banned=true');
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
    if (state.ids && state.dbEnv) {
      try {
        const snap = lastJson(psql('failure', snapshotSql(state.ids), state.dbEnv.read));
        state.snapshotsTaken += 1;
        ev.failureObservedUtc = snap.observed_utc;
        ev.failureSnapshot = snap.snapshot;
      } catch { failure.snapshotUnavailable = true; }
    }
    if (!state.authTouched) {
      failure.userCleanup = 'not_touched_preflight';
    } else if (state.userId && state.cfg && state.adminHeaders) {
      try {
        const res = await adminCall('cleanup', 'PUT', '/users/' + encodeURIComponent(state.userId), { ban_duration: '876000h' });
        failure.userCleanup = res.ok ? 'banned' : 'ban_failed';
      } catch { failure.userCleanup = 'cleanup_failed'; }
    }
    try { sealAndPrint(); } catch { failure.seal = 'failed'; }
    logError('B03T_FAIL phase=2 stage=' + stage + ' code=' + failure.code + (failure.sqlstate ? ' sqlstate=' + failure.sqlstate : ''));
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
  realMain().then(ok => { if (!ok) process.exitCode = 1; }).catch(() => { process.stderr.write('B03T_FAIL phase=2 stage=runner code=unhandled\n'); process.exitCode = 1; });
}

module.exports = {
  main, realMain, sealFor, splitSealed, openSealed, preflightSql, locateSql, snapshotSql, extractWorkspace, extractLifecycle,
  SEAL_PUBLIC_KEY, SEAL_PAD_BYTES, SEAL_CHUNK_CHARS, SEAL_INFO, EXPECTED_REF, EXPECTED_ORG_NAME, PHASE1_COMMIT, RPC_LIMIT, SNAPSHOT_LIMIT
};
