// Restricted offline-client rehearsal. Never execute archive-supplied DDL here.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { splitRestoreSql } from './crm-snapshot-target-sql.mjs';

const schema = 'minuta_offer_private';
const approved = [
  {
    name:'sync_resources',
    migration:'20261007095040_service_booking_offers.sql',
    source:'595aea1cec377ceda15addc9d494d79a9112c08d08ac458dc303e36ad88b466f',
    body:'93c588176655e70b8a0ac1931a01ab8cc47aef54f5f5cde5bd6d90910dc5f43b',
    trigger:'CREATE TRIGGER zz_bookings_service_offer_resources AFTER UPDATE OF organization_id, location_id, service_id, booking_date, booking_time, duration_minutes, status ON public.bookings FOR EACH ROW EXECUTE FUNCTION minuta_offer_private.sync_resources();'
  },
  {
    name:'refresh_requirement_visits',
    migration:'20261007104000_service_offer_resource_lifecycle.sql',
    source:'575093fbdb132d84f43c8684a66d496e2f2470ad3c7c03841ab3e0b3b75cc3f3',
    body:'9cd62aeda92a170cb035c988c7326a2b4d94037f17fa12bc7fef8253ba1cf24e',
    trigger:'CREATE CONSTRAINT TRIGGER service_offer_requirements_recheck AFTER INSERT OR DELETE OR UPDATE ON public.service_resource_requirements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION minuta_offer_private.refresh_requirement_visits();'
  }
];
function check(ok, code) {
  if (!ok) throw new Error(code);
}
const digest = value => createHash('sha256').update(value).digest('hex');
export function onlyOfferFunctions(toc) {
  const found = new Set(), selected=[];
  for (const line of toc.split(/\r?\n/)) {
    const m=/^(\d+); \d+ \d+ FUNCTION minuta_offer_private (sync_resources|refresh_requirement_visits)\(\) [a-z_][a-z0-9_]*$/.exec(line);
    if (!m) continue;
    check(!found.has(m[2]),'DUPLICATE_FUNCTION');
    found.add(m[2]);
    selected.push(line);
  }
  check(found.size===approved.length,'FUNCTION_SET');
  return selected.join('\n')+'\n';
}
function reviewedSource(spec) {
  const uri=new URL('../../supabase/migrations/'+spec.migration,import.meta.url);
  const raw=readFileSync(uri,'utf8').replaceAll('\r\n','\n');
  check(digest(raw)===spec.source,'SOURCE_PIN');
  const start='create or replace function '+schema+'.'+spec.name+'()\nreturns trigger language plpgsql security definer set search_path=\'\' as $$';
  const parts=raw.split(start);
  check(parts.length===2,'SOURCE_DECLARATION');
  const body=parts[1].split('$$;')[0];
  check(digest(body)===spec.body,'SOURCE_BODY');
  return start+body+'$$;\n';
}
export function verifyOfferDefinitions(ddl) {
  const seen=new Set();
  for (const part of splitRestoreSql(ddl)) {
    if (part.kind==='meta') continue;
    check(part.kind==='sql','UNEXPECTED_ITEM');
    const text=part.text.slice(part.commandOffset).trim();
    // The preamble is pg_restore output only. It is never executed.
    if (/^(SET |SELECT pg_catalog\.set_config\()/.test(text)) continue;
    const match=/^CREATE FUNCTION minuta_offer_private\.(sync_resources|refresh_requirement_visits)\(\)\s+RETURNS trigger\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path TO ''\s+AS (\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$)([\s\S]*)\2;$/.exec(text);
    check(match,'FUNCTION_DECLARATION');
    const spec=approved.find(x=>x.name===match[1]);
    check(spec&&!seen.has(spec.name),'FUNCTION_REPEAT');
    check(digest(match[3])===spec.body,'FUNCTION_BODY');
    seen.add(spec.name);
  }
  check(seen.size===approved.length,'FUNCTION_COUNT');
  const names=approved.map(spec=>schema+'.'+spec.name+'()').join(', ');
  return 'BEGIN;\nCREATE SCHEMA '+schema+';\nREVOKE ALL ON SCHEMA '+schema+' FROM PUBLIC, anon, authenticated, service_role;\n'+
    approved.map(reviewedSource).join('')+'REVOKE ALL ON FUNCTION '+names+' FROM PUBLIC, anon, authenticated, service_role;\nCOMMIT;\n';
}
export function verifyOfferTriggers(parts) {
  const required=new Set(approved.map(x=>x.trigger)), matches=new Set();
  for (const part of parts) {
    if (part.kind!=='sql'||!/^CREATE (?:CONSTRAINT )?TRIGGER\b/i.test(part.mask)) continue;
    const raw=part.text.slice(part.commandOffset).trim();
    if (required.delete(raw)) {
      matches.add(part);
    } else if (raw.includes(schema+'.')||/^CREATE CONSTRAINT TRIGGER\b/i.test(part.mask)) {
      check(/\bEXECUTE FUNCTION public\.[a-z_][a-z0-9_]*\(\s*\);$/i.test(part.mask)&&!raw.includes(schema+'.'),'UNREVIEWED_TRIGGER');
    }
  }
  check(required.size===0&&matches.size===2,'TRIGGER_SET');
  return matches;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    check(process.env.MINUTA_RESTORE_CANDIDATE_VERSION==='offline-client'&&process.argv.length===4,'SCOPE');
    writeFileSync(process.argv[3],onlyOfferFunctions(readFileSync(process.argv[2],'utf8')),{mode:0o600,flag:'wx'});
  }catch{ console.error('Offline-client dependency selection refused');process.exitCode=1; }
}
