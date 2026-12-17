'use strict';
// One-pass B01 working acceptance on isolated synthetic training data in the production contour.
// Logs and sealed evidence carry no secrets: no JWT, password, database URL, public_code, client name or phone.

const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const EXPECTED_REF = 'cawexmmrqjvothcbgjxr';
const SEAL_INFO = 'B01T';
const SEAL_PAD_BYTES = 20480;
const SEAL_CHUNK_CHARS = 1200;
const SEAL_PUBLIC_KEY = 'MCowBQYDK2VuAyEAbFQ/oY1rmBA7LuBEW0haOb0A9clOhrKwE/2mgMdLWBM=';
const SYNTHETIC_PHONE = '70000000002';
const SYNTHETIC_TIMEZONE = 'Europe/Samara';
const SYNTHETIC_SLUG_PREFIX = 'b01-training-';
const PRODUCT_VALIDITY_DAYS = 90;
const BOOKING_PRICE_RUB = 1000;
const FACE_VALUE_RUB = 5000;
const OVER_PRICE_AMOUNT_RUB = 1500;
const ABOVE_BALANCE_AMOUNT_RUB = 5001;
const VALID_AMOUNT_RUB = 1000;
const MUTATING_LIMIT = 10;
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
const addDays = (dateStr, days) => {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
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
    " 'fn_v149',to_regprocedure('public.apply_minuta_benefit_v149(uuid,uuid,uuid,text,integer,uuid)') is not null,",
    " 'fn_private_apply',to_regprocedure('public.apply_minuta_benefit(uuid,uuid,uuid,text,integer)') is not null,",
    " 'fn_issue',to_regprocedure('public.issue_minuta_benefit(uuid,uuid,uuid,date,uuid)') is not null,",
    " 'fn_upsert_product',to_regprocedure('public.upsert_minuta_benefit_product(uuid,uuid,text,text,integer,integer,integer,integer,jsonb)') is not null,",
    " 'fn_enable',to_regprocedure('public.set_minuta_benefits_enabled(uuid,boolean)') is not null,",
    " 'fn_helper',to_regprocedure('public.minuta_benefit_business_date_v192(uuid,timestamptz)') is not null,",
    " 'fn_timezone',to_regprocedure('public.get_minuta_benefit_timezone_v150(uuid)') is not null,",
    " 'acl_authenticated_v149',(select has_function_privilege('authenticated',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit_v149(uuid,uuid,uuid,text,integer,uuid)')),",
    " 'acl_anon_v149',(select has_function_privilege('anon',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit_v149(uuid,uuid,uuid,text,integer,uuid)')),",
    " 'acl_authenticated_private_apply',(select has_function_privilege('authenticated',p.oid,'execute') from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit(uuid,uuid,uuid,text,integer)')),",
    " 'r3_uses_business_date',(select position('minuta_benefit_business_date_v192' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit(uuid,uuid,uuid,text,integer)')),",
    " 'r3_cert_cap',(select position('certificate_amount_exceeds_booking_price' in p.prosrc)>0 and position('insufficient_certificate_balance' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit(uuid,uuid,uuid,text,integer)')),",
    " 'issue_uses_business_date',(select position('minuta_benefit_business_date_v192' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.issue_minuta_benefit(uuid,uuid,uuid,date,uuid)')),",
    " 'wrapper_uses_requests',(select position('benefit_application_requests' in p.prosrc)>0 from pg_proc p where p.oid=to_regprocedure('public.apply_minuta_benefit_v149(uuid,uuid,uuid,text,integer,uuid)')),",
    " 'tables_present',(select count(*) from (values ('organizations'),('organization_memberships'),('performer_profiles'),('locations'),('services'),('client_accounts'),('bookings'),('booking_outcomes'),('booking_events'),('benefit_products'),('benefit_product_services'),('organization_benefit_settings'),('client_benefit_instruments'),('benefit_instrument_service_balances'),('benefit_redemptions'),('benefit_ledger'),('benefit_audit_log'),('benefit_application_requests')) as expected(name) where to_regclass('public.'||expected.name) is not null),",
    " 'phone_taken',(select count(*) from public.client_accounts where normalized_phone='" + SYNTHETIC_PHONE + "'),",
    " 'slug_taken',(select count(*) from public.organizations where public_slug like '" + SYNTHETIC_SLUG_PREFIX + "%')",
    ')::text;',
    'rollback;'
  ].join('\n');
}

function seedSql(ids) {
  for (const v of [ids.owner, ids.svc, ids.client, ids.bookingA, ids.bookingB]) if (!isUuid(v)) throw new Error('bad uuid');
  if (!/^[0-9a-f]{16}$/.test(ids.runHex)) throw new Error('bad run hex');
  if (!/^B01T-[0-9A-F]{10}$/.test(ids.bookingCodeA) || !/^B01T-[0-9A-F]{10}$/.test(ids.bookingCodeB)) throw new Error('bad booking code');
  const slug = SYNTHETIC_SLUG_PREFIX + ids.runHex;
  return `begin;
set local statement_timeout='30s';
set local lock_timeout='5s';
set local search_path=public,extensions,pg_catalog;
do $b01t$
declare
  v_owner uuid:=${sqlLit(ids.owner)};
  v_svc uuid:=${sqlLit(ids.svc)};
  v_client uuid:=${sqlLit(ids.client)};
  v_b_a uuid:=${sqlLit(ids.bookingA)};
  v_b_b uuid:=${sqlLit(ids.bookingB)};
  v_org uuid;
  v_loc uuid;
  v_today date;
  v_n integer;
  v_name text:='УЧЕБНАЯ ПРИЁМКА B01 (не клиент)';
begin
  if not exists(select 1 from auth.users where id=v_owner) then raise exception using errcode='55000',message='b01t_owner_missing'; end if;
  if exists(select 1 from public.client_accounts where normalized_phone='${SYNTHETIC_PHONE}') then raise exception using errcode='55000',message='b01t_phone_taken'; end if;
  if exists(select 1 from public.organizations where public_slug=${sqlLit(slug)}) then raise exception using errcode='55000',message='b01t_slug_taken'; end if;
  if (select count(*) from public.performer_profiles where id=v_owner)<>1 then raise exception using errcode='55000',message='b01t_profile_missing'; end if;
  update public.performer_profiles set display_name=v_name where id=v_owner;
  select count(*) into v_n from public.organizations where legacy_performer_id=v_owner;
  if v_n<>1 then raise exception using errcode='55000',message='b01t_foundation_org'; end if;
  select id into v_org from public.organizations where legacy_performer_id=v_owner;
  if (select count(*) from public.organization_memberships where organization_id=v_org and user_id=v_owner and role='owner' and active and is_bookable)<>1 then raise exception using errcode='55000',message='b01t_foundation_membership'; end if;
  update public.organizations set name=v_name, public_slug=${sqlLit(slug)}, public_booking_enabled=false, status='active' where id=v_org;
  select count(*) into v_n from public.locations where organization_id=v_org;
  select id into v_loc from public.locations where organization_id=v_org and is_primary;
  if v_n<>1 or v_loc is null then raise exception using errcode='55000',message='b01t_foundation_location'; end if;
  update public.locations set name='Учебная точка B01', address='Учебный адрес B01', timezone='${SYNTHETIC_TIMEZONE}', active=true where id=v_loc;
  insert into public.services(id,performer_id,name,duration_minutes,price_rub,active) values(v_svc,v_owner,'Учебная услуга B01',60,${BOOKING_PRICE_RUB},true);
  insert into public.client_accounts(id,normalized_phone,access_code_hash) values(v_client,'${SYNTHETIC_PHONE}',repeat('0',64));
  v_today:=pg_catalog.timezone('${SYNTHETIC_TIMEZONE}',clock_timestamp())::date;
  perform set_config('minuta.booking_organization',v_org::text,true);
  perform set_config('minuta.booking_location',v_loc::text,true);
  insert into public.bookings(id,booking_code,manage_token,performer_id,service_id,client_name,client_phone,booking_date,booking_time,duration_minutes,original_price_rub,total_price_rub,status,deposit_amount_rub,payment_status,payment_url,provider_note,booking_policy_snapshot) values
    (v_b_a,${sqlLit(ids.bookingCodeA)},gen_random_uuid(),v_owner,v_svc,'УЧЕБНЫЙ КЛИЕНТ B01','0000000000',v_today,time '09:00',60,${BOOKING_PRICE_RUB},${BOOKING_PRICE_RUB},'confirmed',0,'not_required','','УЧЕБНАЯ ПРИЁМКА B01','{}'),
    (v_b_b,${sqlLit(ids.bookingCodeB)},gen_random_uuid(),v_owner,v_svc,'УЧЕБНЫЙ КЛИЕНТ B01','0000000000',v_today,time '10:00',60,${BOOKING_PRICE_RUB},${BOOKING_PRICE_RUB},'confirmed',0,'not_required','','УЧЕБНАЯ ПРИЁМКА B01','{}');
  perform set_config('minuta.booking_organization','',true);
  perform set_config('minuta.booking_location','',true);
  update public.bookings set client_account_id=v_client where id in (v_b_a,v_b_b) and organization_id=v_org;
  select count(*) into v_n from public.bookings where organization_id=v_org and client_account_id=v_client;
  if v_n<>2 then raise exception using errcode='55000',message='b01t_seed_bookings'; end if;
  if (select count(*) from public.organization_memberships where organization_id=v_org and user_id=v_owner and role='owner' and active)<>1 then raise exception using errcode='55000',message='b01t_seed_owner'; end if;
  if (select timezone from public.locations where id=v_loc)<>'${SYNTHETIC_TIMEZONE}' then raise exception using errcode='55000',message='b01t_seed_timezone'; end if;
end $b01t$;
select jsonb_build_object('seeded',true,'organization',org.id::text,'location',loc.id::text,'bookings',(select count(*) from public.bookings where organization_id=org.id),'timezone',loc.timezone,'owner_role',(select role from public.organization_memberships where organization_id=org.id and user_id=${sqlLit(ids.owner)}::uuid),'business_date',pg_catalog.timezone('${SYNTHETIC_TIMEZONE}',clock_timestamp())::date::text)::text
from public.organizations org join public.locations loc on loc.organization_id=org.id and loc.is_primary
where org.legacy_performer_id=${sqlLit(ids.owner)}::uuid and org.public_slug=${sqlLit(slug)};
commit;`;
}

function snapshotSql(ids) {
  for (const v of [ids.owner, ids.org, ids.bookingA, ids.bookingB, ids.instrument, ids.requestOverPrice, ids.requestAboveBalance, ids.requestValid]) if (!isUuid(v)) throw new Error('bad uuid');
  const L = s => sqlLit(s) + '::uuid';
  const INSTR = `x.instrument_id=${L(ids.instrument)} and x.organization_id=${L(ids.org)}`;
  const REDEMPTION_OF_INSTRUMENT = `select r.id from public.benefit_redemptions r where r.instrument_id=${L(ids.instrument)} and r.organization_id=${L(ids.org)} order by r.reserved_at,r.id limit 1`;
  return `begin;
set local row_security=off;
set local statement_timeout='15s';
set local lock_timeout='3000ms';
set local search_path=pg_catalog,public;
select jsonb_build_object(
 'observed_utc',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
 'snapshot',jsonb_build_object(
  'business_date',public.minuta_benefit_business_date_v192(${L(ids.org)})::text,
  'instrument',(select jsonb_build_object('kind',product_snapshot->>'kind','visits_count',coalesce((product_snapshot->>'visits_count')::integer,0),'status',status,'remaining_amount_rub',remaining_amount_rub,'remaining_visits',remaining_visits,'expires_on',expires_on::text,'issued_by_owner',issued_by=${L(ids.owner)}) from public.client_benefit_instruments where id=${L(ids.instrument)} and organization_id=${L(ids.org)}),
  'redemption',(select jsonb_build_object('rows',count(*),'status',coalesce(max(status),'none'),'units',coalesce(sum(units),0)::integer,'amount_rub',coalesce(sum(amount_rub),0)::integer,'redeemed_set',coalesce(bool_or(redeemed_at is not null),false),'released_set',coalesce(bool_or(released_at is not null),false),'acted_by_owner',coalesce(bool_and(acted_by=${L(ids.owner)}),false)) from public.benefit_redemptions where instrument_id=${L(ids.instrument)} and organization_id=${L(ids.org)}),
  'ledger',(select jsonb_build_object('total',count(*),'issued',count(*) filter (where event_type='issued'),'reserved',count(*) filter (where event_type='reserved'),'released',count(*) filter (where event_type='released'),'reserved_delta_rub',coalesce(sum(amount_delta_rub) filter (where event_type='reserved'),0)::integer,'released_delta_rub',coalesce(sum(amount_delta_rub) filter (where event_type='released'),0)::integer,'last_event',(select x.event_type from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_amount_balance_rub',(select x.amount_balance_rub from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_visits_balance',(select x.visits_balance from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1),'last_actor_owner',(select x.actor_id=${L(ids.owner)} from public.benefit_ledger x where ${INSTR} order by x.id desc limit 1)) from public.benefit_ledger where instrument_id=${L(ids.instrument)} and organization_id=${L(ids.org)}),
  'requests',(select jsonb_build_object('total',count(*),'reserve_rows',count(*) filter (where action='reserve'),'reserve_done',count(*) filter (where action='reserve' and result_status='reserved' and created_by=${L(ids.owner)}),'negative_rows',count(*) filter (where request_id in (${L(ids.requestOverPrice)},${L(ids.requestAboveBalance)})),'valid_rows',count(*) filter (where request_id=${L(ids.requestValid)})) from public.benefit_application_requests where organization_id=${L(ids.org)}),
  'audit_issued',(select count(*) from public.benefit_audit_log where organization_id=${L(ids.org)} and action='benefit_issued' and subject_id=${L(ids.instrument)}),
  'audit_reserve',(select count(*) from public.benefit_audit_log where organization_id=${L(ids.org)} and action='benefit_reserve' and subject_id in (${REDEMPTION_OF_INSTRUMENT})),
  'audit_release',(select count(*) from public.benefit_audit_log where organization_id=${L(ids.org)} and action='benefit_release' and subject_id in (${REDEMPTION_OF_INSTRUMENT})),
  'bookings',jsonb_build_object('a_date',(select b.booking_date::text from public.bookings b where b.id=${L(ids.bookingA)} and b.organization_id=${L(ids.org)}),'b_date',(select b.booking_date::text from public.bookings b where b.id=${L(ids.bookingB)} and b.organization_id=${L(ids.org)}),'a_active_bindings',(select count(*) from public.benefit_redemptions r where r.organization_id=${L(ids.org)} and r.booking_id=${L(ids.bookingA)} and r.status in ('reserved','redeemed')),'b_bindings',(select count(*) from public.benefit_redemptions r where r.organization_id=${L(ids.org)} and r.booking_id=${L(ids.bookingB)}),'org_bookings',(select count(*) from public.bookings b where b.organization_id=${L(ids.org)})),
  'instrument_count',(select count(*) from public.client_benefit_instruments where organization_id=${L(ids.org)}),
  'product_count',(select count(*) from public.benefit_products where organization_id=${L(ids.org)})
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
    bookings: { a: ids.bookingA || null, b: ids.bookingB || null },
    product: ids.product || null,
    instrument: ids.instrument || null,
    redemption: ids.redemption || null,
    ownerUser: ids.owner || null,
    requests: { issue: ids.requestIssue || null, overPrice: ids.requestOverPrice || null, aboveBalance: ids.requestAboveBalance || null, valid: ids.requestValid || null }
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

  const state = { stage: 'env', seedCommitted: false, userId: null, banned: false, ids: null, dbEnv: null, adminHeaders: null };
  const checks = [];
  const ev = {
    kind: 'ELDION_BENEFIT_B01_TRAINING_ACCEPTANCE_V1',
    ok: false,
    executedAtUtc: null,
    commit: null,
    repository: null,
    runId: null,
    runUrl: null,
    authorization: 'Owner message 2026-12-17 ("да") approving the prepared package PACKAGE-B01: one separately agreed controlled working acceptance on isolated synthetic training data in the working DB with exact contour, actor, objects, limits and settlement (ACCEPTANCE-PLAN.md line 33 route).',
    contour: 'Production project ' + EXPECTED_REF + ' (minuta-production environment): one isolated synthetic training organization, executed once from main by a one-time workflow; nothing existing is modified.',
    actorRole: 'owner',
    productKind: 'certificate',
    entrypoint: 'public.apply_minuta_benefit_v149 (staff cabinet path over PostgREST with the owner password-grant JWT); private public.apply_minuta_benefit is never called directly',
    unobservedVariants: ['visit_pass', 'package'],
    privacy: 'Only opaque ids and counters/booleans of the synthetic training organization; no public_code, client name/phone, JWT, password, DB URL or raw dump.'
  };

  let sha = '';
  let email = '';
  let password = '';
  let token = '';
  let startedMs = now().getTime();

  function requireCheck(cond, code) {
    if (!cond) throw new StageError(state.stage, code);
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
    if (dispatches > MUTATING_LIMIT) throw new StageError(stage, 'dispatch_limit_exceeded');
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
  function sealAndPrint() {
    const sealed = sealFor(ev, sha, sealPublicKey);
    const parts = splitSealed(sealed, SEAL_CHUNK_CHARS);
    for (let i = 0; i < parts.length; i++) log('B01T_SEALED_PART ' + String(i + 1).padStart(2, '0') + '/' + String(parts.length).padStart(2, '0') + ' ' + parts[i]);
    log('B01T_SEALED_TOTAL ' + parts.length + ' ' + sealed.length + ' ' + crypto.createHash('sha256').update(sealed).digest('hex'));
  }
  function adminCall(stage, method, pathSuffix, bodyObj) {
    const opts = { method, headers: state.adminHeaders };
    if (bodyObj) opts.body = JSON.stringify(bodyObj);
    return http(stage, state.cfg.url + '/auth/v1/admin' + pathSuffix, opts);
  }
  async function banOwner(stage) {
    const res = await adminCall(stage, 'PUT', '/users/' + encodeURIComponent(state.userId), { ban_duration: '876000h' });
    return res.ok;
  }

  try {
    state.stage = 'env';
    sha = String(env.B01T_COMMIT || env.GITHUB_SHA || '');
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new StageError('env', 'bad_commit_sha');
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

    state.stage = 'preflight';
    const pf = lastJson(psql('preflight', preflightSql(), state.dbEnv.read));
    requireCheck(Number.isInteger(pf.server_major) && pf.server_major >= 15, 'server_major');
    for (const k of ['fn_v149', 'fn_private_apply', 'fn_issue', 'fn_upsert_product', 'fn_enable', 'fn_helper', 'fn_timezone']) requireCheck(pf[k] === true, k);
    requireCheck(pf.acl_authenticated_v149 === true, 'acl_authenticated_v149');
    requireCheck(pf.acl_anon_v149 === false, 'acl_anon_v149');
    requireCheck(pf.acl_authenticated_private_apply === false, 'acl_authenticated_private_apply');
    requireCheck(pf.r3_uses_business_date === true, 'r3_uses_business_date');
    requireCheck(pf.r3_cert_cap === true, 'r3_cert_cap');
    requireCheck(pf.issue_uses_business_date === true, 'issue_uses_business_date');
    requireCheck(pf.wrapper_uses_requests === true, 'wrapper_uses_requests');
    requireCheck(pf.tables_present === 18, 'tables_present');
    requireCheck(pf.phone_taken === 0, 'phone_free');
    requireCheck(pf.slug_taken === 0, 'slug_free');
    ev.preflight = { serverMajor: pf.server_major, dbUtc: pf.db_utc || null };
    log('B01T_STAGE preflight ok server_major=' + pf.server_major + ' tables=18');

    state.stage = 'auth';
    startedMs = now().getTime();
    const runHex = randomBytes(8).toString('hex');
    email = 'b01-training-' + runHex + '@example.invalid';
    password = randomBytes(24).toString('base64url');
    const adminHeaders = state.adminHeaders;
    const created = await adminCall('auth', 'POST', '/users', { email, password, email_confirm: true, user_metadata: { synthetic_training: 'B01' }, app_metadata: { synthetic_training: true } });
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
    log('B01T_STAGE auth ok owner_created=true signed_in=true');

    state.stage = 'seed';
    const ids = {
      owner: userId, svc: randomUUID(), client: randomUUID(),
      bookingA: randomUUID(), bookingB: randomUUID(), runHex
    };
    ids.bookingCodeA = 'B01T-' + ids.bookingA.replace(/-/g, '').slice(0, 10).toUpperCase();
    ids.bookingCodeB = 'B01T-' + ids.bookingB.replace(/-/g, '').slice(0, 10).toUpperCase();
    state.ids = ids;
    const seedOut = lastJson(psql('seed', seedSql(ids), state.dbEnv.write));
    requireCheck(seedOut && seedOut.seeded === true && isUuid(seedOut.organization) && isUuid(seedOut.location) && seedOut.bookings === 2 && seedOut.timezone === SYNTHETIC_TIMEZONE && seedOut.owner_role === 'owner' && DATE_RE.test(String(seedOut.business_date)), 'seed_verification');
    ids.org = seedOut.organization;
    ids.loc = seedOut.location;
    state.seedCommitted = true;
    ev.seed = { method: 'one SQL transaction as postgres: adopts the foundation provisioned by the production auth trigger for the new owner account (performer profile, personal organization renamed to the training organization with slug ' + SYNTHETIC_SLUG_PREFIX + '<hex>, primary location ' + SYNTHETIC_TIMEZONE + ', owner membership), then adds training service (price ' + BOOKING_PRICE_RUB + ' RUB), client account with synthetic phone and two synthetic bookings on the organization business date', businessDate: seedOut.business_date, note: 'synthetic prehistory is fixture setup built in the same isolated training organization; it is not evidence of real client operations' };
    log('B01T_STAGE seed ok bookings=2 timezone=' + SYNTHETIC_TIMEZONE + ' business_date=' + seedOut.business_date);

    state.stage = 'enable';
    const en = rpcBody('enable', await rpc('enable', 'set_minuta_benefits_enabled', { p_organization: ids.org, p_enabled: true }, token), 'enable');
    requireCheck(en.enabled === true && en.organization_id === ids.org, 'enabled');

    state.stage = 'product';
    const prod = rpcBody('product', await rpc('product', 'upsert_minuta_benefit_product', { p_organization: ids.org, p_product: null, p_name: 'Учебный сертификат B01 (не клиент)', p_kind: 'certificate', p_sale_price_rub: 4500, p_face_value_rub: FACE_VALUE_RUB, p_visits_count: 0, p_validity_days: PRODUCT_VALIDITY_DAYS, p_services: [] }, token), 'product');
    requireCheck(isUuid(prod.id) && prod.organization_id === ids.org, 'product_created');
    ids.product = prod.id;

    state.stage = 'issue';
    ids.requestIssue = randomUUID(); ids.requestOverPrice = randomUUID(); ids.requestAboveBalance = randomUUID(); ids.requestValid = randomUUID();
    const issue = rpcBody('issue', await rpc('issue', 'issue_minuta_benefit', { p_organization: ids.org, p_product: ids.product, p_client_account: ids.client, p_expires_on: null, p_request_id: ids.requestIssue }, token), 'issue');
    requireCheck(isUuid(issue.id) && issue.organization_id === ids.org && DATE_RE.test(String(issue.expires_on)), 'issued');
    ids.instrument = issue.id;
    const expiresOn = String(issue.expires_on);
    const expectedExpiry = addDays(String(seedOut.business_date), PRODUCT_VALIDITY_DAYS);
    requireCheck(expiresOn === expectedExpiry, 'issued_expiry_default');

    state.stage = 'before';
    const beforeRaw = lastJson(psql('before', snapshotSql(ids), state.dbEnv.read));
    const before = beforeRaw && beforeRaw.snapshot;
    requireCheck(before && typeof before === 'object', 'snapshot_present');
    requireCheck(before.business_date === seedOut.business_date, 'business_date');
    requireCheck(before.instrument && before.instrument.kind === 'certificate' && before.instrument.visits_count === 0 && before.instrument.status === 'active' && before.instrument.remaining_amount_rub === FACE_VALUE_RUB && before.instrument.remaining_visits === 0 && before.instrument.issued_by_owner === true, 'instrument');
    requireCheck(before.instrument.expires_on === expectedExpiry, 'expiry');
    requireCheck(before.redemption.rows === 0 && before.redemption.status === 'none' && before.redemption.redeemed_set === false && before.redemption.released_set === false, 'redemption_empty');
    requireCheck(before.ledger.total === 1 && before.ledger.issued === 1 && before.ledger.reserved === 0 && before.ledger.released === 0 && before.ledger.reserved_delta_rub === 0 && before.ledger.released_delta_rub === 0 && before.ledger.last_event === 'issued' && before.ledger.last_amount_balance_rub === FACE_VALUE_RUB && before.ledger.last_visits_balance === 0 && before.ledger.last_actor_owner === true, 'ledger_issued');
    requireCheck(before.requests.total === 0 && before.requests.reserve_rows === 0 && before.requests.reserve_done === 0 && before.requests.negative_rows === 0 && before.requests.valid_rows === 0, 'requests_empty');
    requireCheck(before.audit_issued === 1 && before.audit_reserve === 0 && before.audit_release === 0, 'audit');
    requireCheck(before.bookings.a_date === before.business_date && before.bookings.b_date === before.business_date && before.bookings.a_active_bindings === 0 && before.bookings.b_bindings === 0 && before.bookings.org_bookings === 2, 'bookings');
    requireCheck(before.instrument_count === 1 && before.product_count === 1, 'counts');
    ev.before = before;
    ev.timeline = { beforeObservedUtc: beforeRaw.observed_utc };
    log('B01T_STAGE before ok instrument=active remaining=5000 redemption=0 requests=0');

    state.stage = 'negative_over_price';
    const neg1Res = await rpc('negative_over_price', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.bookingA, p_action: 'reserve', p_amount_rub: OVER_PRICE_AMOUNT_RUB, p_request_id: ids.requestOverPrice }, token);
    const neg1Code = neg1Res.body && typeof neg1Res.body.code === 'string' ? neg1Res.body.code : null;
    const neg1Msg = neg1Res.body && typeof neg1Res.body.message === 'string' ? neg1Res.body.message : null;
    requireCheck(neg1Res.ok === false && neg1Code === '22023' && neg1Msg === 'certificate_amount_exceeds_booking_price', 'over_price_refused');
    ev.negativeOverPrice = { entrypoint: 'public.apply_minuta_benefit_v149', action: 'reserve', booking: ids.bookingA, bookingPriceRub: BOOKING_PRICE_RUB, requestedAmountRub: OVER_PRICE_AMOUNT_RUB, requestId: ids.requestOverPrice, httpStatus: neg1Res.status, code: neg1Code, message: neg1Msg, outcome: 'refused_as_expected' };
    log('B01T_STAGE negative_over_price ok code=22023 message=certificate_amount_exceeds_booking_price http=' + neg1Res.status);

    state.stage = 'negative_above_balance';
    const neg2Res = await rpc('negative_above_balance', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.bookingA, p_action: 'reserve', p_amount_rub: ABOVE_BALANCE_AMOUNT_RUB, p_request_id: ids.requestAboveBalance }, token);
    const neg2Code = neg2Res.body && typeof neg2Res.body.code === 'string' ? neg2Res.body.code : null;
    const neg2Msg = neg2Res.body && typeof neg2Res.body.message === 'string' ? neg2Res.body.message : null;
    requireCheck(neg2Res.ok === false && neg2Code === '55000' && neg2Msg === 'insufficient_certificate_balance', 'above_balance_refused');
    ev.negativeAboveBalance = { entrypoint: 'public.apply_minuta_benefit_v149', action: 'reserve', booking: ids.bookingA, requestedAmountRub: ABOVE_BALANCE_AMOUNT_RUB, requestId: ids.requestAboveBalance, httpStatus: neg2Res.status, code: neg2Code, message: neg2Msg, outcome: 'refused_as_expected' };
    log('B01T_STAGE negative_above_balance ok code=55000 message=insufficient_certificate_balance http=' + neg2Res.status);

    state.stage = 'after_refusals';
    const refusalsRaw = lastJson(psql('after_refusals', snapshotSql(ids), state.dbEnv.read));
    const afterRefusals = refusalsRaw && refusalsRaw.snapshot;
    requireCheck(afterRefusals && typeof afterRefusals === 'object', 'snapshot_present');
    try { assert.deepStrictEqual(afterRefusals, before); } catch { throw new StageError('after_refusals', 'state_changed_after_refusals'); }
    checks.push('after_refusals:deep_equal_to_before');
    ev.afterRefusals = afterRefusals;
    ev.timeline.afterRefusalsObservedUtc = refusalsRaw.observed_utc;
    log('B01T_STAGE after_refusals ok unchanged=true');

    state.stage = 'valid';
    const validRes = await rpc('valid', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.bookingA, p_action: 'reserve', p_amount_rub: VALID_AMOUNT_RUB, p_request_id: ids.requestValid }, token);
    const valid = rpcBody('valid', validRes, 'valid');
    requireCheck(isUuid(valid.id) && valid.organization_id === ids.org && valid.status === 'reserved' && valid.replayed === false && valid.request_id === ids.requestValid, 'valid_reserved_once');
    ids.redemption = valid.id;
    ev.executedAction = {
      entrypoint: 'public.apply_minuta_benefit_v149',
      action: 'reserve',
      instrument: ids.instrument,
      booking: ids.bookingA,
      amountRub: VALID_AMOUNT_RUB,
      requestId: ids.requestValid,
      actorRole: 'owner',
      authentication: 'owner password grant; Authorization Bearer <access token, not recorded>',
      response: { id: valid.id, organization_id: valid.organization_id, status: valid.status, request_id: valid.request_id, replayed: valid.replayed, commercial_sale_id: valid.commercial_sale_id === undefined ? null : valid.commercial_sale_id, sale_transaction_id: valid.sale_transaction_id === undefined ? null : valid.sale_transaction_id }
    };
    log('B01T_STAGE valid ok status=reserved replayed=false');

    state.stage = 'after';
    const afterRaw = lastJson(psql('after', snapshotSql(ids), state.dbEnv.read));
    const after = afterRaw && afterRaw.snapshot;
    requireCheck(after && typeof after === 'object', 'snapshot_present');
    ev.after = after;
    ev.timeline.afterObservedUtc = afterRaw.observed_utc;
    requireCheck(after.business_date === before.business_date, 'business_date');
    requireCheck(after.instrument && after.instrument.kind === 'certificate' && after.instrument.visits_count === 0 && after.instrument.status === 'active' && after.instrument.remaining_amount_rub === FACE_VALUE_RUB - VALID_AMOUNT_RUB && after.instrument.remaining_visits === 0 && after.instrument.issued_by_owner === true && after.instrument.expires_on === before.instrument.expires_on, 'instrument_after_valid');
    requireCheck(after.redemption.rows === 1 && after.redemption.status === 'reserved' && after.redemption.units === 0 && after.redemption.amount_rub === VALID_AMOUNT_RUB && after.redemption.redeemed_set === false && after.redemption.released_set === false && after.redemption.acted_by_owner === true, 'redemption_reserved_valid');
    requireCheck(after.ledger.total === 2 && after.ledger.issued === 1 && after.ledger.reserved === 1 && after.ledger.released === 0 && after.ledger.reserved_delta_rub === -VALID_AMOUNT_RUB && after.ledger.released_delta_rub === 0 && after.ledger.last_event === 'reserved' && after.ledger.last_amount_balance_rub === FACE_VALUE_RUB - VALID_AMOUNT_RUB && after.ledger.last_visits_balance === 0 && after.ledger.last_actor_owner === true, 'ledger_after_valid');
    requireCheck(after.requests.total === 1 && after.requests.reserve_rows === 1 && after.requests.reserve_done === 1 && after.requests.negative_rows === 0 && after.requests.valid_rows === 1, 'requests_after_valid');
    requireCheck(after.audit_issued === 1 && after.audit_reserve === 1 && after.audit_release === 0, 'audit_after_valid');
    requireCheck(after.bookings.a_active_bindings === 1 && after.bookings.b_bindings === 0 && after.bookings.org_bookings === 2, 'bookings_after_valid');
    requireCheck(after.instrument_count === 1 && after.product_count === 1, 'counts_after_valid');
    log('B01T_STAGE after ok remaining=4000 reserved=1 requests=1');

    state.stage = 'replay';
    const replayRes = await rpc('replay', 'apply_minuta_benefit_v149', { p_organization: ids.org, p_instrument: ids.instrument, p_booking: ids.bookingA, p_action: 'reserve', p_amount_rub: VALID_AMOUNT_RUB, p_request_id: ids.requestValid }, token);
    const replay = rpcBody('replay', replayRes, 'replay');
    requireCheck(replay.id === valid.id && replay.organization_id === ids.org && replay.status === 'reserved' && replay.request_id === ids.requestValid && replay.replayed === true, 'replay_idempotent');
    ev.replayAction = { requestId: ids.requestValid, response: { id: replay.id, organization_id: replay.organization_id, status: replay.status, request_id: replay.request_id, replayed: replay.replayed, commercial_sale_id: replay.commercial_sale_id === undefined ? null : replay.commercial_sale_id, sale_transaction_id: replay.sale_transaction_id === undefined ? null : replay.sale_transaction_id } };
    log('B01T_STAGE replay ok replayed=true');

    state.stage = 'settlement';
    const settlementRaw = lastJson(psql('settlement', snapshotSql(ids), state.dbEnv.read));
    const settlement = settlementRaw && settlementRaw.snapshot;
    try { assert.deepStrictEqual(settlement, after); } catch { throw new StageError('settlement', 'settlement_changed_after_replay'); }
    checks.push('settlement:deep_equal_to_after');
    ev.settlement = settlement;
    ev.timeline.settlementObservedUtc = settlementRaw.observed_utc;
    log('B01T_STAGE settlement ok unchanged=true');

    state.stage = 'ban';
    if (!(await banOwner('ban'))) throw new StageError('ban', 'ban_failed');
    state.banned = true;
    const again = await http('ban', state.cfg.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: state.cfg.key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ email, password }) });
    requireCheck(again.ok === false && [400, 401, 403].includes(again.status), 'signin_after_ban_refused');
    ev.ban = { method: 'Auth admin update ban_duration 876000h', banned: true, signInAfterBanRefused: true, signInAfterBanStatus: again.status };
    log('B01T_STAGE ban ok signin_refused=true');

    ev.ok = true;
    ev.executedAtUtc = settlementRaw.observed_utc || null;
    ev.ids = evidenceIds(ids);
    ev.limits = { cohorts: 1, mutatingRpcDispatches: dispatches, mutatingRpcLimit: MUTATING_LIMIT, snapshots: 4, windowSeconds: Math.round((now().getTime() - startedMs) / 1000) };
    ev.checkCount = checks.length;
    ev.checks = checks;
    sealAndPrint();
    log('B01T_OK stage=done checks=' + checks.length + ' product=certificate dispatches=' + dispatches);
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
    ev.limits = { cohorts: 1, mutatingRpcDispatches: dispatches, mutatingRpcLimit: MUTATING_LIMIT, snapshots: 4 };
    ev.checkCount = checks.length;
    ev.checks = checks;
    if (state.seedCommitted && state.ids && isUuid(state.ids.instrument) && state.dbEnv) {
      try {
        const snap = lastJson(psql('failure', snapshotSql(state.ids), state.dbEnv.read));
        ev.failureObservedUtc = snap.observed_utc;
        ev.failureSnapshot = snap.snapshot;
      } catch { failure.snapshotUnavailable = true; }
    }
    if (state.userId && state.cfg && state.adminHeaders) {
      try {
        if (state.seedCommitted || state.banned) {
          failure.userCleanup = (await banOwner('cleanup')) ? 'banned' : 'ban_failed';
        } else {
          const del = await adminCall('cleanup', 'DELETE', '/users/' + encodeURIComponent(state.userId));
          if (del.ok) failure.userCleanup = 'deleted';
          else failure.userCleanup = (await banOwner('cleanup')) ? 'banned_after_delete_failed' : 'cleanup_failed';
        }
      } catch { failure.userCleanup = 'cleanup_failed'; }
    }
    try { sealAndPrint(); } catch { failure.seal = 'failed'; }
    logError('B01T_FAIL stage=' + stage + ' code=' + failure.code + (failure.sqlstate ? ' sqlstate=' + failure.sqlstate : ''));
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
  realMain().then(ok => { if (!ok) process.exitCode = 1; }).catch(() => { process.stderr.write('B01T_FAIL stage=runner code=unhandled\n'); process.exitCode = 1; });
}

module.exports = {
  main, realMain, sealFor, splitSealed, openSealed, preflightSql, seedSql, snapshotSql,
  SEAL_PUBLIC_KEY, SEAL_PAD_BYTES, SEAL_CHUNK_CHARS, SEAL_INFO, EXPECTED_REF, SYNTHETIC_PHONE, MUTATING_LIMIT
};
