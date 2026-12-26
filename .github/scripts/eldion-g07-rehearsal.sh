set -euo pipefail
umask 077
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p' | head -n 1)" = "74ca4a1a61e412053efaac0bedfbf3b2212d6d65"
source_path=.github/workflows/eldion-verify-archive-access.yml
test "$(git hash-object --no-filters "$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
python3 - "$source_path" <<'PY'
from pathlib import Path
import os, sys, textwrap
parts=Path(sys.argv[1]).read_text().split('      - name: Verify access on isolated PostgreSQL with no network\n')
if len(parts)!=2: raise SystemExit('archive tool boundary changed')
script=textwrap.dedent(parts[1].split('        run: |\n',1)[1])
if script.count('$RUNNER_TEMP/encrypted/')!=1: raise SystemExit('archive path drift')
script=script.replace('$RUNNER_TEMP/encrypted/','$RUNNER_TEMP/sealed/')
(Path(os.environ['RUNNER_TEMP'])/'g07-check.sh').write_text(script, encoding='utf-8')
PY
cat >> "$RUNNER_TEMP/g07-check.sh" <<'CHECKG07'

stage=g07-isolation
tg07() {
  local name="$1" op="$2" got="$3" want="$4"
  case "$op" in
    eq) [ "$got" = "$want" ] || { printf 'CHECKG07 failed: %s got=%s want=%s\n' "$name" "$got" "$want" >&2; return 1; } ;;
    *) echo 'CHECKG07 internal error' >&2; return 1 ;;
  esac
}
checkg07() {
  tg07 db-name eq "$db" "eldion-verify-access-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  tg07 network eq "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$db")" none
  tg07 ports eq "$(docker inspect -f '{{len .HostConfig.PortBindings}}' "$db")" 0
  [ -z "${BACKUP_ENCRYPTION_PASSWORD+x}${password+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}" ] || { echo 'CHECKG07 failed: env-secret-flags' >&2; return 1; }
  tg07 sql-guard eq "$(sql -c "select current_database()='eldion_rehearsal' and current_setting('cron.launch_active_jobs')='off'
    and current_setting('max_worker_processes')='0' and inet_client_addr() is null" </dev/null)" t
}
runf07() {
  checkg07
  docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -U "$1" -d eldion_rehearsal -f - <"$2" >"$3" 2>diagnosticsg07 || {
    printf 'Offline G07 phase %s stopped.\n' "$stage" >&2
    grep -Eo '^psql:(<stdin>|-):[0-9]+:' diagnosticsg07 | tail -1 || true
    sed -n 's/^psql:[^ ]* //p' diagnosticsg07 | cut -c1-200 | tail -2 >&2 || true
    exit 1
  }
}
rollbackf07() {
  local rc=0
  checkg07
  docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U postgres -d eldion_rehearsal -f - <"$1" >"$2" 2>"$3" || rc=$?
  return "$rc"
}
probef07() {
  local rc=0
  checkg07
  {
    printf 'begin;\n'
    cat "$1"
    cat "$2"
    printf 'rollback;\n'
  } | docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U postgres -d eldion_rehearsal -f - >"$3" 2>"$4" || rc=$?
  return "$rc"
}
holderr07() {
  if [ "$(grep -c '^psql:<stdin>:[0-9][0-9]*: ERROR:  ' "$1")" != 1 ] || ! grep -qx "psql:<stdin>:[0-9][0-9]*: ERROR:  $2: $3" "$1"; then
    printf 'CHECKG07 failed: %s expected exact closed error %s %s\n' "$stage" "$2" "$3" >&2
    exit 1
  fi
}
statef07() {
  checkg07
  docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -v tag="$2" -U "$1" -d eldion_rehearsal -f - <stateg07.sql >"$3" 2>diagnosticsg07 || {
    printf 'Offline G07 phase %s stopped.\n' "$stage" >&2
    grep -Eo '^psql:(<stdin>|-):[0-9]+:' diagnosticsg07 | tail -1 || true
    sed -n 's/^psql:[^ ]* //p' diagnosticsg07 | cut -c1-200 | tail -2 >&2 || true
    exit 1
  }
}
snapf07() { cut -d'|' -f2- "$1" >"$2"; }
otherf07() { grep -E '\|(fnother|relall|trgall)\|' "$1" | cut -d'|' -f2- >"$2"; }
rowf07() { grep -F '|rows|' "$1" | cut -d'|' -f2- >"$2"; }
cntsec() { awk -F'|' -v t="$2" -v sec="$3" '$1==t && $2==sec { n++ } END { print n+0 }' "$1"; }
cntone() { awk -F'|' -v t="$2" -v sec="$3" -v sig="$4" '$1==t && $2==sec && $3==sig { n++ } END { print n+0 }' "$1"; }
fieldval() { awk -F'|' -v t="$2" -v sec="$3" '$1==t && $2==sec { print $3 }' "$1"; }
checkg07
test "$(sql -c "select count(*)=0 from pg_stat_activity where datname='eldion_rehearsal'
  and pid<>pg_backend_pid() and backend_type='client backend'" </dev/null)" = t
echo 'PASS G07 rehearsal uses the one-time networkless clone with no other client sessions'

stage=g07-setup
checkg07
mkdir -m 700 g07-check
cd g07-check
git -C "$GITHUB_WORKSPACE" show "HEAD:minuta-online-booking/sql-candidates/org-plan-license/apply.sql" > org-apply.sql
git -C "$GITHUB_WORKSPACE" show "HEAD:minuta-online-booking/sql-candidates/org-plan-license/rollback.sql" > org-rollback.sql
git -C "$GITHUB_WORKSPACE" show "HEAD:minuta-online-booking/sql-candidates/journal-app-developer/apply.sql" > journal-apply.sql
git -C "$GITHUB_WORKSPACE" show "HEAD:minuta-online-booking/sql-candidates/journal-app-developer/rollback.sql" > journal-rollback.sql
test "$(sha256sum org-apply.sql | cut -d' ' -f1)" = e3bc15b1966118d98e926b1952a3bbc2a173c766ee4b5f50757e97a1f5599004
test "$(sha256sum org-rollback.sql | cut -d' ' -f1)" = 7b3f3b8d6b71666316cc9d23e7dc1d78d51e824674d9bb12411e6f26ad17d776
test "$(sha256sum journal-apply.sql | cut -d' ' -f1)" = 8aec2750eacda0fd6d385c7496a83c0198bdcea84be79bf6afc4225a2043ee2a
test "$(sha256sum journal-rollback.sql | cut -d' ' -f1)" = 33dfd77dd1532e9a927253f2c4c291ba823ae14c91dd373b6f63c32cc31aa171
test "$(grep -cx 'begin;' org-rollback.sql)" = 1
test "$(grep -cx 'commit;' org-rollback.sql)" = 1
grep -vx 'begin;' org-rollback.sql | grep -vx 'commit;' > org-rollback-body.sql
tg07 org-rollback-body-tx eq "$(grep -Ec '^[[:space:]]*(begin|commit|rollback|start[[:space:]]+transaction|savepoint)[[:space:]]*;' org-rollback-body.sql || true)" 0
test "$(grep -cx 'begin;' journal-rollback.sql)" = 1
test "$(grep -cx 'commit;' journal-rollback.sql)" = 1
grep -vx 'begin;' journal-rollback.sql | grep -vx 'commit;' > journal-rollback-body.sql
tg07 journal-rollback-body-tx eq "$(grep -Ec '^[[:space:]]*(begin|commit|rollback|start[[:space:]]+transaction|savepoint)[[:space:]]*;' journal-rollback-body.sql || true)" 0
echo 'PASS pinned G07 org plan license and journal app developer candidates extracted from main by exact SHA256'

cat > stateg07.sql <<'G07_STATE_SQL'
begin read only;
set local search_path=pg_catalog;
set local timezone='UTC';
set local row_security=off;
select :'tag','guard',current_database(),current_setting('cron.launch_active_jobs'),current_setting('max_worker_processes'),inet_client_addr() is null;
select :'tag','obj',c.relkind::text,c.relname,pg_get_userbyid(c.relowner),coalesce(c.relacl::text,''),c.relrowsecurity,c.relforcerowsecurity
 from pg_class c where c.relnamespace='public'::regnamespace and c.relname ~ '_v23[34]$' order by c.relname;
select :'tag','fn',p.oid::regprocedure::text,p.prosecdef::text,p.provolatile::text,pg_get_userbyid(p.proowner),coalesce((select string_agg(a::text,',' order by a::text) from unnest(p.proacl) a),''),coalesce(array_to_string(p.proconfig,','),''),md5(regexp_replace(p.prosrc,'[[:space:]]','','g'))
 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname ~ '_v23[34]$' order by 3;
select :'tag','trg',c.relname,t.tgname,pg_get_triggerdef(t.oid),t.tgenabled::text
 from pg_trigger t join pg_class c on c.oid=t.tgrelid
 where not t.tgisinternal and c.relnamespace='public'::regnamespace and t.tgname ~ '_v23[34]$' order by 3,4;
select :'tag','tpriv',c.relname,
 has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
 has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
 has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname ~ '_v23[34]$' order by c.relname;
select :'tag','fpriv',p.oid::regprocedure::text,
 has_function_privilege('anon',p.oid,'EXECUTE'),has_function_privilege('authenticated',p.oid,'EXECUTE'),has_function_privilege('service_role',p.oid,'EXECUTE')
 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname ~ '_v23[34]$' order by 3;
select :'tag','fnother',count(*),encode(sha256(convert_to(coalesce(string_agg(x,chr(10) order by x),''),'UTF8')),'hex') from (
 select p.oid::regprocedure::text||'|'||p.prosecdef::text||'|'||p.provolatile::text||'|'||pg_get_userbyid(p.proowner)||'|'||coalesce((select string_agg(a::text,',' order by a::text) from unnest(p.proacl) a),'')||'|'||coalesce(array_to_string(p.proconfig,','),'')||'|'||md5(regexp_replace(p.prosrc,'[[:space:]]','','g')) as x
 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname !~ '_v23[34]$') s;
select :'tag','fncount',count(*) from pg_proc p where p.pronamespace='public'::regnamespace;
select :'tag','relall',count(*),encode(sha256(convert_to(coalesce(string_agg(x,chr(10) order by x),''),'UTF8')),'hex') from (
 select c.oid::regclass::text||'|'||c.relkind::text||'|'||pg_get_userbyid(c.relowner)||'|'||coalesce(c.relacl::text,'')||'|'||c.relrowsecurity::text||'|'||c.relforcerowsecurity::text as x
 from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v','m','S') and c.relname !~ '_v23[34]$') s;
select :'tag','trgall',count(*),encode(sha256(convert_to(coalesce(string_agg(x,chr(10) order by x),''),'UTF8')),'hex') from (
 select c.oid::regclass::text||'|'||t.tgname||'|'||pg_get_triggerdef(t.oid)||'|'||t.tgenabled::text as x
 from pg_trigger t join pg_class c on c.oid=t.tgrelid
 where not t.tgisinternal and c.relnamespace='public'::regnamespace and t.tgname !~ '_v23[34]$') s;
select :'tag','rows','organizations',count(*),encode(sha256(convert_to(coalesce(string_agg(to_jsonb(r)::text,chr(10) order by to_jsonb(r)::text),''),'UTF8')),'hex') from public.organizations r;
select :'tag','rows','organization_memberships',count(*),encode(sha256(convert_to(coalesce(string_agg(to_jsonb(r)::text,chr(10) order by to_jsonb(r)::text),''),'UTF8')),'hex') from public.organization_memberships r;
select :'tag','rows','locations',count(*),encode(sha256(convert_to(coalesce(string_agg(to_jsonb(r)::text,chr(10) order by to_jsonb(r)::text),''),'UTF8')),'hex') from public.locations r;
select :'tag','rows','journal_apps_v209',count(*),encode(sha256(convert_to(coalesce(string_agg(to_jsonb(r)::text,chr(10) order by to_jsonb(r)::text),''),'UTF8')),'hex') from public.journal_apps_v209 r;
rollback;
G07_STATE_SQL

cat > org-behavior.sql <<'G07_ORG_BEHAVIOR_SQL'
begin;
create schema g07;
grant usage on schema g07 to anon, authenticated, service_role;
create function g07.u(n integer) returns uuid language sql immutable as $fn$ select ('f0700000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $fn$;
create function g07.o(n integer) returns uuid language sql immutable as $fn$ select ('f0700001-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $fn$;
create function g07.r(n integer) returns uuid language sql immutable as $fn$ select ('f0700004-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $fn$;
create function g07.eq(p_name text, p_got text, p_want text) returns text language plpgsql as $fn$
begin
  if p_got is distinct from p_want then raise exception 'G07 check % failed: got=% want=%', p_name, p_got, p_want; end if;
  return 'ok';
end $fn$;
create function g07.expect_error(p_sql text, p_expected text) returns text language plpgsql as $fn$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_expected in sqlerrm) = 0 then raise exception 'G07 wrong error: expected=% got=% state=%', p_expected, sqlerrm, sqlstate; end if;
    return 'ok';
  end;
  raise exception 'G07 expected error % was not raised', p_expected;
end $fn$;
create function g07.st(p_org integer) returns jsonb language sql security invoker as $fn$ select public.get_minuta_org_plan_state_v233(g07.o(p_org)) $fn$;
create function g07.ch(p_org integer, p_req integer, p_command text, p_plan text, p_rev integer) returns jsonb language sql security invoker as $fn$ select public.change_minuta_org_plan_v233(g07.o(p_org), g07.r(p_req), p_command, p_plan, p_rev) $fn$;
grant execute on function g07.u(integer), g07.o(integer), g07.r(integer), g07.eq(text,text,text), g07.expect_error(text,text), g07.st(integer), g07.ch(integer,integer,text,text,integer) to anon, authenticated, service_role;

insert into auth.users(id) select g07.u(g) from generate_series(1,100) g on conflict (id) do nothing;
insert into public.organizations(id,name,public_slug) values (g07.o(1),'Г07 Синтетическая 1','g07-synth-1'),(g07.o(2),'Г07 Синтетическая 2','g07-synth-2');
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values
 (g07.o(1),g07.u(1),'owner',false,true),(g07.o(1),g07.u(2),'specialist',true,true),(g07.o(2),g07.u(3),'owner',false,true);

set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.eq('free-contour', g07.st(1)->>'contour', 'false');
select g07.eq('free-mode', g07.st(1)->>'mode', 'free');
select g07.eq('free-allowed', g07.st(1)->>'allowed', 'true');
select g07.eq('free-staff', g07.st(1)->>'staff_used', '1');
select g07.eq('free-locations', g07.st(1)->>'locations_used', '0');
select g07.eq('free-revision', g07.st(1)->>'revision', '0');
select g07.eq('plan-count', jsonb_array_length(g07.st(1)->'plans')::text, '4');
select g07.eq('plan-master', concat_ws('/', g07.st(1)->'plans'->0->>'plan', g07.st(1)->'plans'->0->>'title', g07.st(1)->'plans'->0->>'staff_limit', coalesce(g07.st(1)->'plans'->0->>'location_limit','null'), g07.st(1)->'plans'->0->>'monthly_price_rub', g07.st(1)->'plans'->0->>'annual_price_rub'), 'master/Мастер/1/null/490/4900');
select g07.eq('plan-team', concat_ws('/', g07.st(1)->'plans'->1->>'plan', g07.st(1)->'plans'->1->>'staff_limit', g07.st(1)->'plans'->1->>'location_limit', g07.st(1)->'plans'->1->>'monthly_price_rub', g07.st(1)->'plans'->1->>'annual_price_rub'), 'team/5/1/990/9900');
select g07.eq('plan-business', concat_ws('/', g07.st(1)->'plans'->2->>'plan', g07.st(1)->'plans'->2->>'staff_limit', g07.st(1)->'plans'->2->>'location_limit', g07.st(1)->'plans'->2->>'monthly_price_rub', g07.st(1)->'plans'->2->>'annual_price_rub'), 'business/15/3/1490/14900');
select g07.eq('plan-network', concat_ws('/', g07.st(1)->'plans'->3->>'plan', g07.st(1)->'plans'->3->>'staff_limit', g07.st(1)->'plans'->3->>'location_limit', g07.st(1)->'plans'->3->>'monthly_price_rub', g07.st(1)->'plans'->3->>'annual_price_rub'), 'network/50/10/2490/24900');

reset role;
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active)
 select g07.o(1),g07.u(g),'specialist',true,true from generate_series(10,60) g;
insert into public.locations(organization_id,name,active) values (g07.o(1),'Г07 Филиал A',true),(g07.o(1),'Г07 Филиал B',true);
set local role authenticated;
select g07.eq('free-big-allowed', g07.st(1)->>'allowed', 'true');
select g07.eq('free-big-staff', g07.st(1)->>'staff_used', '52');
select g07.eq('free-big-locations', g07.st(1)->>'locations_used', '2');
reset role;
delete from public.organization_memberships where organization_id=g07.o(1) and user_id not in (g07.u(1),g07.u(2));
delete from public.locations where organization_id=g07.o(1);

insert into public.minuta_org_licenses_v233(organization_id,plan,started_on,until_at,revision,updated_by)
 values (g07.o(1),'team',current_date-10,current_date-1,7,g07.u(1));
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(15),'specialist',true,true);
insert into public.locations(organization_id,name,active) values (g07.o(1),'Г07 Вне контура 1',true),(g07.o(1),'Г07 Вне контура 2',true);
set local role authenticated;
select g07.eq('stray-contour', g07.st(1)->>'contour', 'false');
select g07.eq('stray-mode', g07.st(1)->>'mode', 'expired');
select g07.eq('stray-allowed', g07.st(1)->>'allowed', 'true');
select g07.eq('stray-staff', g07.st(1)->>'staff_used', '2');
select g07.eq('stray-locations', g07.st(1)->>'locations_used', '2');
reset role;
delete from public.organization_memberships where organization_id=g07.o(1) and user_id=g07.u(15);
delete from public.locations where organization_id=g07.o(1);
delete from public.minuta_org_licenses_v233 where organization_id=g07.o(1);
insert into public.minuta_org_plan_contour_v233(organization_id) values (g07.o(1));
set local role authenticated;
select g07.eq('contour-free', g07.st(1)->>'contour', 'true');
select g07.eq('contour-free-allowed', g07.st(1)->>'allowed', 'true');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.expect_error($q$select g07.st(1)$q$, 'integration_access_denied');
select g07.expect_error($q$select g07.ch(1,1,'start','team',0)$q$, 'integration_access_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000003"}';
select g07.expect_error($q$select g07.st(1)$q$, 'integration_access_denied');
select g07.expect_error($q$select g07.ch(1,1,'start','team',0)$q$, 'integration_access_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';

reset role;
insert into public.locations(id,organization_id,name,is_primary,active) values ('f0700005-0000-4000-8000-000000000001',g07.o(1),'Г07 Главный филиал',true,true);
set local role authenticated;
select g07.ch(1,1,'start','team',0) as r \gset
select g07.eq('start-ok', :'r'::jsonb->>'ok', 'true');
select g07.eq('start-command', :'r'::jsonb->>'command', 'start');
select g07.eq('start-plan', :'r'::jsonb->>'plan', 'team');
select g07.eq('start-rev', :'r'::jsonb->>'revision', '1');
select g07.eq('start-started', :'r'::jsonb->>'started_on', current_date::text);
select g07.eq('start-until', :'r'::jsonb->>'until_at', ((current_date+interval '1 month')::date)::text);
select :'r'::jsonb->>'until_at' as until0 \gset
select g07.eq('lic-mode', g07.st(1)->>'mode', 'licensed');
select g07.eq('lic-plan', g07.st(1)->>'plan', 'team');
select g07.eq('lic-staff-limit', g07.st(1)->>'staff_limit', '5');
select g07.eq('lic-loc-limit', g07.st(1)->>'location_limit', '1');
select g07.eq('lic-staff', g07.st(1)->>'staff_used', '1');
select g07.eq('lic-locs', g07.st(1)->>'locations_used', '1');
select g07.eq('lic-allowed', g07.st(1)->>'allowed', 'true');

reset role;
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values
 (g07.o(1),g07.u(11),'specialist',true,true),(g07.o(1),g07.u(12),'specialist',true,true),(g07.o(1),g07.u(13),'specialist',true,true),(g07.o(1),g07.u(14),'specialist',true,true);
select g07.expect_error($q$insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(15),'specialist',true,true)$q$, 'plan_limit_exceeded');
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(16),'admin',false,true),(g07.o(1),g07.u(17),'specialist',true,false);
select g07.expect_error($q$update public.organization_memberships set active=true where organization_id=g07.o(1) and user_id=g07.u(17)$q$, 'plan_limit_exceeded');
update public.organization_memberships set active=false where organization_id=g07.o(1) and user_id=g07.u(14);
update public.organization_memberships set active=true where organization_id=g07.o(1) and user_id=g07.u(17);
update public.organization_memberships set active=false where organization_id=g07.o(1) and user_id=g07.u(17);
update public.organization_memberships set active=true where organization_id=g07.o(1) and user_id=g07.u(14);
select g07.expect_error($q$insert into public.locations(organization_id,name,active) values (g07.o(1),'Г07 Второй активный',true)$q$, 'plan_limit_exceeded');
insert into public.locations(id,organization_id,name,active) values ('f0700005-0000-4000-8000-000000000002',g07.o(1),'Г07 Второй выключенный',false);
select g07.expect_error($q$update public.locations set active=true where id='f0700005-0000-4000-8000-000000000002'$q$, 'plan_limit_exceeded');
update public.locations set active=false where organization_id=g07.o(1) and is_primary;
update public.locations set active=true where id='f0700005-0000-4000-8000-000000000002';
update public.locations set active=false where id='f0700005-0000-4000-8000-000000000002';
update public.locations set active=true where organization_id=g07.o(1) and is_primary;

set local role authenticated;
select g07.ch(1,2,'change','business',1) as r \gset
select g07.eq('change-ok', :'r'::jsonb->>'ok', 'true');
select g07.eq('change-market', :'r'::jsonb->>'command', 'change');
select g07.eq('change-plan', :'r'::jsonb->>'plan', 'business');
select g07.eq('change-rev', :'r'::jsonb->>'revision', '2');
select g07.eq('change-started', :'r'::jsonb->>'started_on', current_date::text);
select g07.eq('change-until', :'r'::jsonb->>'until_at', :'until0');
reset role;
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(15),'specialist',true,true),(g07.o(1),g07.u(18),'specialist',true,true);
insert into public.locations(organization_id,name,active) values (g07.o(1),'Г07 Третий филиал',true),(g07.o(1),'Г07 Четвёртый филиал',true);
select g07.expect_error($q$insert into public.locations(organization_id,name,active) values (g07.o(1),'Г07 Пятый филиал',true)$q$, 'plan_limit_exceeded');
set local role authenticated;
select g07.expect_error($q$select g07.ch(1,3,'change','team',2)$q$, 'plan_capacity_exceeded');
select g07.expect_error($q$select g07.ch(1,3,'change','network',1)$q$, 'plan_revision_conflict');
select g07.expect_error($q$select g07.ch(1,3,'change','business',2)$q$, 'invalid_plan_transition');
select g07.expect_error($q$select g07.ch(1,3,'renew','team',2)$q$, 'invalid_plan_transition');
select g07.expect_error($q$select g07.ch(1,3,'start','team',2)$q$, 'invalid_plan_transition');
select g07.ch(1,2,'change','business',1) as replay \gset
select g07.eq('replay-ok', :'replay'::jsonb->>'ok', 'true');
select g07.eq('replay-command', :'replay'::jsonb->>'command', 'change');
select g07.eq('replay-plan', :'replay'::jsonb->>'plan', 'business');
select g07.eq('replay-rev', :'replay'::jsonb->>'revision', '2');
select g07.eq('replay-until', :'replay'::jsonb->>'until_at', :'until0');
select g07.expect_error($q$select g07.ch(1,2,'change','network',1)$q$, 'plan_request_conflict');
select g07.eq('rev-after-replay', g07.st(1)->>'revision', '2');
select g07.ch(1,4,'renew','business',2) as r \gset
select g07.eq('renew-ok', :'r'::jsonb->>'ok', 'true');
select g07.eq('renew-plan', :'r'::jsonb->>'plan', 'business');
select g07.eq('renew-rev', :'r'::jsonb->>'revision', '3');
select g07.eq('renew-until', :'r'::jsonb->>'until_at', ((:'until0'::date+interval '1 month')::date)::text);
reset role;
update public.minuta_org_licenses_v233 set started_on=current_date-1, until_at=current_date where organization_id=g07.o(1);
set local role authenticated;
select g07.eq('exp-mode', g07.st(1)->>'mode', 'expired');
select g07.eq('exp-allowed', g07.st(1)->>'allowed', 'false');
select g07.eq('exp-rev', g07.st(1)->>'revision', '3');
reset role;
select g07.expect_error($q$insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(19),'specialist',true,true)$q$, 'plan_limit_exceeded');
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(11),'admin',true,true)
 on conflict(organization_id,user_id) do update set role=excluded.role, is_bookable=excluded.is_bookable, active=excluded.active;
select g07.eq('exp-upsert-member', (select role from public.organization_memberships where organization_id=g07.o(1) and user_id=g07.u(11)), 'admin');
insert into public.locations(id,organization_id,name,is_primary,active) values ('f0700005-0000-4000-8000-000000000001',g07.o(1),'Г07 Главный филиал',true,true)
 on conflict(id) do update set name=excluded.name, is_primary=excluded.is_primary, active=excluded.active;
select g07.expect_error($q$insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(16),'admin',true,true) on conflict(organization_id,user_id) do update set is_bookable=excluded.is_bookable$q$, 'plan_limit_exceeded');
select g07.expect_error($q$insert into public.locations(id,organization_id,name,is_primary,active) values ('f0700005-0000-4000-8000-000000000002',g07.o(1),'Г07 Второй выключенный',false,true) on conflict(id) do update set active=excluded.active$q$, 'plan_limit_exceeded');
set local role authenticated;
select g07.expect_error($q$select g07.ch(1,5,'change','network',3)$q$, 'invalid_plan_transition');
select g07.expect_error($q$select g07.ch(1,5,'renew','business',2)$q$, 'plan_revision_conflict');
select g07.ch(1,5,'renew','business',3) as r \gset
select g07.eq('exp-renew-plan', :'r'::jsonb->>'plan', 'business');
select g07.eq('exp-renew-rev', :'r'::jsonb->>'revision', '4');
select g07.eq('exp-renew-until', :'r'::jsonb->>'until_at', :'until0');
select g07.eq('exp-renew-mode', g07.st(1)->>'mode', 'licensed');
select g07.eq('exp-renew-allowed', g07.st(1)->>'allowed', 'true');
reset role;
delete from public.organization_memberships where organization_id=g07.o(1) and user_id in (g07.u(15),g07.u(18));
set local role authenticated;
select g07.expect_error($q$select g07.ch(1,6,'change','team',4)$q$, 'plan_capacity_exceeded');
select g07.eq('failed-change-plan', g07.st(1)->>'plan', 'business');
select g07.eq('failed-change-rev', g07.st(1)->>'revision', '4');
reset role;
update public.locations set active=(name='Г07 Главный филиал') where organization_id=g07.o(1);
delete from public.organization_memberships where organization_id=g07.o(1) and user_id in (g07.u(11),g07.u(12));
set local role authenticated;
select g07.ch(1,6,'change','team',4) as r \gset
select g07.eq('team-plan', :'r'::jsonb->>'plan', 'team');
select g07.eq('team-rev', :'r'::jsonb->>'revision', '5');
reset role;
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(11),'specialist',true,true),(g07.o(1),g07.u(12),'specialist',true,true);
select g07.expect_error($q$insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(19),'specialist',true,true)$q$, 'plan_limit_exceeded');
set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000003"}';
select g07.eq('org2-contour', g07.st(2)->>'contour', 'false');
select g07.eq('org2-mode', g07.st(2)->>'mode', 'free');
select g07.eq('org2-revision', g07.st(2)->>'revision', '0');
select g07.expect_error($q$select g07.ch(2,7,'start','master',0)$q$, 'test_contour_required');
reset role;
insert into public.minuta_org_plan_contour_v233(organization_id) values (g07.o(2));
set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.expect_error($q$select g07.ch(2,7,'start','master',0)$q$, 'integration_access_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000003"}';
select g07.ch(2,7,'start','master',0) as r \gset
select g07.eq('org2-plan', :'r'::jsonb->>'plan', 'master');
select g07.eq('org2-rev', :'r'::jsonb->>'revision', '1');
select g07.eq('org2-master-staff', g07.st(2)->>'staff_limit', '1');
select g07.eq('org2-master-loc', coalesce(g07.st(2)->>'location_limit','null'), 'null');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.eq('org1-isolated', g07.st(1)->>'revision', '5');
select g07.eq('tpriv-lic', has_table_privilege('authenticated','public.minuta_org_licenses_v233','select')::text, 'false');
select g07.eq('tpriv-rec', has_table_privilege('authenticated','public.minuta_org_license_receipts_v233','select')::text, 'false');
select g07.eq('tpriv-plans', has_table_privilege('authenticated','public.minuta_org_plans_v233','select')::text, 'false');
select g07.eq('tpriv-contour', has_table_privilege('authenticated','public.minuta_org_plan_contour_v233','select')::text, 'false');
select g07.expect_error($q$select * from public.minuta_org_licenses_v233$q$, 'permission denied');
select g07.expect_error($q$select public.change_minuta_org_plan_v233(g07.o(2), g07.r(99), 'start', 'team', 0)$q$, 'integration_access_denied');
rollback;
select 'G07_BEHAVIOR_233_OK';
G07_ORG_BEHAVIOR_SQL

cat > journal-behavior.sql <<'G07_JOURNAL_BEHAVIOR_SQL'
begin;
create schema g07;
grant usage on schema g07 to anon, authenticated, service_role;
create function g07.u(n integer) returns uuid language sql immutable as $fn$ select ('f0700000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $fn$;
create function g07.o(n integer) returns uuid language sql immutable as $fn$ select ('f0700001-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $fn$;
create function g07.a(n integer) returns uuid language sql immutable as $fn$ select ('f0700002-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $fn$;
create function g07.e(n integer) returns uuid language sql immutable as $fn$ select ('f0700003-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $fn$;
create function g07.eq(p_name text, p_got text, p_want text) returns text language plpgsql as $fn$
begin
  if p_got is distinct from p_want then raise exception 'G07 check % failed: got=% want=%', p_name, p_got, p_want; end if;
  return 'ok';
end $fn$;
create function g07.expect_error(p_sql text, p_expected text) returns text language plpgsql as $fn$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_expected in sqlerrm) = 0 then raise exception 'G07 wrong error: expected=% got=% state=%', p_expected, sqlerrm, sqlstate; end if;
    return 'ok';
  end;
  raise exception 'G07 expected error % was not raised', p_expected;
end $fn$;
create function g07.sv(p_org integer, p_app integer, p_title text, p_url text, p_slots text[], p_enabled boolean, p_rev integer) returns jsonb language sql security invoker as $fn$ select public.save_minuta_journal_app_v209(g07.o(p_org), g07.a(p_app), p_title, p_url, p_slots, p_enabled, p_rev) $fn$;
create function g07.asg(p_org integer, p_app integer, p_dev uuid) returns jsonb language sql security invoker as $fn$ select public.assign_minuta_journal_app_developer_v234(g07.o(p_org), g07.a(p_app), p_dev) $fn$;
create function g07.rvk(p_org integer, p_app integer, p_dev uuid) returns jsonb language sql security invoker as $fn$ select public.revoke_minuta_journal_app_developer_v234(g07.o(p_org), g07.a(p_app), p_dev) $fn$;
create function g07.stat(p_app integer, p_first date, p_last date) returns jsonb language sql security invoker as $fn$ select public.get_minuta_journal_app_stats_v234(g07.a(p_app), p_first, p_last) $fn$;
create function g07.ld(p_org integer, p_app integer) returns jsonb language sql security invoker as $fn$ select public.list_minuta_journal_app_developers_v234(g07.o(p_org), g07.a(p_app)) $fn$;
create function g07.rep() returns jsonb language sql security invoker as $fn$ select public.get_minuta_journal_app_developer_reports_v234() $fn$;
create function g07.ev(p_app integer, p_ev integer, p_kind text, p_day date) returns jsonb language sql security invoker as $fn$ select public.record_minuta_journal_app_event_v234(g07.a(p_app), g07.e(p_ev), p_kind, p_day) $fn$;
create function g07.ev3(p_app integer, p_ev integer, p_kind text) returns jsonb language sql security invoker as $fn$ select public.record_minuta_journal_app_event_v234(g07.a(p_app), g07.e(p_ev), p_kind) $fn$;
create function g07.pv(p_actor uuid, p_app integer, p_ev integer, p_kind text) returns jsonb language sql security invoker as $fn$ select public.record_minuta_journal_app_provider_event_v234(p_actor, g07.a(p_app), g07.e(p_ev), p_kind) $fn$;
grant execute on function g07.u(integer), g07.o(integer), g07.a(integer), g07.e(integer), g07.eq(text,text,text), g07.expect_error(text,text),
 g07.sv(integer,integer,text,text,text[],boolean,integer), g07.asg(integer,integer,uuid), g07.rvk(integer,integer,uuid),
 g07.stat(integer,date,date), g07.ld(integer,integer), g07.rep(), g07.ev(integer,integer,text,date), g07.ev3(integer,integer,text), g07.pv(uuid,integer,integer,text)
 to anon, authenticated, service_role;

insert into auth.users(id) select g07.u(g) from generate_series(1,20) g on conflict (id) do nothing;
insert into public.organizations(id,name,public_slug) values (g07.o(1),'Г07 Синтетическая 1','g07-synth-1'),(g07.o(2),'Г07 Синтетическая 2','g07-synth-2');
insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active) values (g07.o(1),g07.u(1),'owner',false,true),(g07.o(2),g07.u(3),'owner',false,true);

set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.sv(1,1,'Г07 Приложение','https://app.example.test/view',array['journal','booking']::text[],true,0) as r \gset
select g07.eq('sv1-id', :'r'::jsonb->>'id', g07.a(1)::text);
select g07.eq('sv1-rev', :'r'::jsonb->>'revision', '1');
select g07.eq('sv1-recovered', :'r'::jsonb->>'recovered', 'false');
reset role;
select g07.eq('upd-by', (select updated_by::text from public.journal_apps_v209 where id=g07.a(1)), g07.u(1)::text);
select g07.eq('install-count', (select count(*)::text from public.minuta_journal_app_events_v234 where app_id=g07.a(1)), '1');
select g07.eq('install-row', (select kind||'/'||source||'/'||day::text from public.minuta_journal_app_events_v234 where app_id=g07.a(1)), 'install/lifecycle/'||current_date::text);
set local role authenticated;
select g07.expect_error($q$select g07.stat(1, current_date-1, current_date)$q$, 'app_access_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.expect_error($q$select g07.stat(1, current_date-1, current_date)$q$, 'app_access_denied');
select g07.eq('events-tpriv', has_table_privilege('authenticated','public.minuta_journal_app_events_v234','select,insert,update,delete')::text, 'false');
select g07.eq('developers-tpriv', has_table_privilege('authenticated','public.minuta_journal_app_developers_v234','select,insert,update,delete')::text, 'false');
select g07.expect_error($q$select * from public.minuta_journal_app_events_v234$q$, 'permission denied');
select g07.expect_error($q$insert into public.minuta_journal_app_events_v234(app_id,event_id,kind,day,source) values (g07.a(1),g07.e(9),'use',current_date,'trusted_report')$q$, 'permission denied');
select g07.expect_error($q$select g07.ev(1,9,'use',current_date)$q$, 'permission denied');
select g07.expect_error($q$select g07.asg(1,1,g07.u(2))$q$, 'integration_access_denied');
select g07.expect_error($q$select g07.ld(1,1)$q$, 'integration_access_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000003"}';
select g07.expect_error($q$select g07.asg(1,1,g07.u(2))$q$, 'integration_access_denied');
select g07.expect_error($q$select g07.ld(1,1)$q$, 'integration_access_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.expect_error($q$select g07.asg(1,1,g07.u(99))$q$, 'invalid_journal_developer');
select g07.asg(1,1,g07.u(2)) as r \gset
select g07.eq('asg-ok', :'r'::jsonb->>'ok', 'true');
select g07.eq('asg-origin', :'r'::jsonb->>'origin', 'https://app.example.test');
select g07.eq('asg-org', :'r'::jsonb->>'organization_id', g07.o(1)::text);
select g07.ld(1,1) as l \gset
select g07.eq('ld-app', :'l'::jsonb->>'app_id', g07.a(1)::text);
select g07.eq('ld-org', :'l'::jsonb->>'organization_id', g07.o(1)::text);
select g07.eq('ld-origin', :'l'::jsonb->>'origin', 'https://app.example.test');
select g07.eq('ld-count', jsonb_array_length(:'l'::jsonb->'developers')::text, '1');
select g07.eq('ld-dev', (:'l'::jsonb->'developers'->0->>'developer')||'/'||(:'l'::jsonb->'developers'->0->>'origin')||'/'||(:'l'::jsonb->'developers'->0->>'origin_matches'), g07.u(2)::text||'/https://app.example.test/true');
select g07.eq('ld-assigned-at', ((:'l'::jsonb->'developers'->0->>'assigned_at') is not null)::text, 'true');
select g07.expect_error($q$select g07.ld(1,2)$q$, 'journal_app_scope_denied');
select g07.expect_error($q$select public.list_minuta_journal_app_developers_v234(g07.o(1),null)$q$, 'invalid_journal_developer');
set local request.jwt.claim.sub='';
set local request.jwt.claims='{}';
select g07.expect_error($q$select g07.ld(1,1)$q$, 'authentication_required');
select g07.expect_error($q$select g07.rep()$q$, 'authentication_required');
reset role;
select g07.eq('anon-ld', has_function_privilege('anon','public.list_minuta_journal_app_developers_v234(uuid,uuid)','execute')::text, 'false');
select g07.eq('anon-rep', has_function_privilege('anon','public.get_minuta_journal_app_developer_reports_v234()','execute')::text, 'false');
select g07.eq('svc-ld', has_function_privilege('service_role','public.list_minuta_journal_app_developers_v234(uuid,uuid)','execute')::text, 'false');
select g07.eq('svc-rep', has_function_privilege('service_role','public.get_minuta_journal_app_developer_reports_v234()','execute')::text, 'false');
select g07.eq('auth-ld', has_function_privilege('authenticated','public.list_minuta_journal_app_developers_v234(uuid,uuid)','execute')::text, 'true');
select g07.eq('auth-rep', has_function_privilege('authenticated','public.get_minuta_journal_app_developer_reports_v234()','execute')::text, 'true');
select g07.eq('svc-ev', has_function_privilege('service_role','public.record_minuta_journal_app_event_v234(uuid,uuid,text,date)','execute')::text, 'true');
select g07.eq('svc-pv', has_function_privilege('service_role','public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)','execute')::text, 'true');
select g07.eq('auth-pv', has_function_privilege('authenticated','public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)','execute')::text, 'false');
select g07.eq('anon-pv', has_function_privilege('anon','public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)','execute')::text, 'false');

set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.rep() as l \gset
select g07.eq('rep-owner-empty', jsonb_array_length(:'l'::jsonb->'apps')::text, '0');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.rep() as l \gset
select g07.eq('rep-dev-count', jsonb_array_length(:'l'::jsonb->'apps')::text, '1');
select g07.eq('rep-dev-app', :'l'::jsonb->'apps'->0->>'app_id', g07.a(1)::text);
select g07.eq('rep-dev-fields', (:'l'::jsonb->'apps'->0->>'title')||'/'||(:'l'::jsonb->'apps'->0->>'origin')||'/'||(:'l'::jsonb->'apps'->0->>'link_origin')||'/'||(:'l'::jsonb->'apps'->0->>'origin_matches'), 'Г07 Приложение/https://app.example.test/https://app.example.test/true');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000004';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000004"}';
select g07.rep() as l \gset
select g07.eq('rep-other-empty', jsonb_array_length(:'l'::jsonb->'apps')::text, '0');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.stat(1, current_date-1, current_date) as s \gset
select g07.eq('stats-init', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '1/0/0');
select g07.eq('stats-days', (:'s'::jsonb->>'first_day')||'/'||(:'s'::jsonb->>'last_day'), (current_date-1)::text||'/'||current_date::text);
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select public.get_minuta_journal_apps_v209(g07.o(1)) as l \gset
select g07.eq('listed-count', jsonb_array_length(:'l'::jsonb->'apps')::text, '1');
select g07.eq('listed-enabled', :'l'::jsonb->'apps'->0->>'enabled', 'true');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.stat(1, current_date-1, current_date) as s \gset
select g07.eq('stats-after-list', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '1/0/0');
select g07.expect_error($q$select g07.stat(1, current_date, current_date-1)$q$, 'invalid_period');
select g07.expect_error($q$select g07.stat(1, null, current_date)$q$, 'invalid_period');
set local role service_role;
set local request.jwt.claim.sub='';
set local request.jwt.claims='{}';
select g07.ev(1,1,'use',current_date-1) as r \gset
select g07.eq('ev1-recorded', :'r'::jsonb->>'recorded', 'true');
select g07.eq('ev1-kind', :'r'::jsonb->>'kind', 'use');
select g07.eq('ev1-day', :'r'::jsonb->>'day', (current_date-1)::text);
select g07.ev(1,1,'use',current_date) as r \gset
select g07.eq('ev1-dup-recorded', :'r'::jsonb->>'recorded', 'false');
select g07.eq('ev1-dup-day', :'r'::jsonb->>'day', (current_date-1)::text);
select g07.expect_error($q$select g07.ev(1,1,'error',current_date-1)$q$, 'journal_event_conflict');
select g07.expect_error($q$select g07.ev(1,2,'install',current_date-1)$q$, 'invalid_journal_event');
select g07.expect_error($q$select g07.ev(99,2,'use',current_date)$q$, 'invalid_journal_app');
select g07.eq('ev2', g07.ev(1,2,'use',current_date)->>'recorded', 'true');
select g07.eq('ev3', g07.ev(1,3,'error',current_date)->>'recorded', 'true');
select g07.eq('ev4', g07.ev(1,4,'error',current_date+1)->>'recorded', 'true');
set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.stat(1, current_date-1, current_date) as s \gset
select g07.eq('stats-two-days', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '1/2/1');
select g07.stat(1, current_date, current_date) as s \gset
select g07.eq('stats-today', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '1/1/1');
select g07.stat(1, current_date-1, current_date-1) as s \gset
select g07.eq('stats-d0', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '0/1/0');
select g07.stat(1, current_date+1, current_date+1) as s \gset
select g07.eq('stats-dplus', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '0/0/1');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000003"}';
select g07.sv(2,2,'Г07 Второе приложение','https://second.example.test/app',array['journal']::text[],true,0) as r \gset
select g07.eq('sv2-rev', :'r'::jsonb->>'revision', '1');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.expect_error($q$select g07.asg(1,2,g07.u(4))$q$, 'journal_app_scope_denied');
select g07.expect_error($q$select g07.rvk(1,2,g07.u(4))$q$, 'journal_app_scope_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000003"}';
select g07.asg(2,2,g07.u(4)) as r \gset
select g07.eq('asg2-origin', :'r'::jsonb->>'origin', 'https://second.example.test');
set local role service_role;
set local request.jwt.claim.sub='';
set local request.jwt.claims='{}';
select g07.ev3(2,21,'error') as r \gset
select g07.eq('ev21-day', :'r'::jsonb->>'day', current_date::text);
select g07.eq('ev21-recorded', :'r'::jsonb->>'recorded', 'true');
set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000004';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000004"}';
select g07.stat(2, current_date-1, current_date) as s \gset
select g07.eq('stats-app2', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '1/0/1');
select g07.expect_error($q$select g07.stat(1, current_date-1, current_date)$q$, 'app_access_denied');
select g07.rep() as l \gset
select g07.eq('rep4', jsonb_array_length(:'l'::jsonb->'apps')::text||'/'||(:'l'::jsonb->'apps'->0->>'app_id'), '1/'||g07.a(2)::text);
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.expect_error($q$select g07.stat(2, current_date-1, current_date)$q$, 'app_access_denied');
select g07.rep() as l \gset
select g07.eq('rep2', jsonb_array_length(:'l'::jsonb->'apps')::text||'/'||(:'l'::jsonb->'apps'->0->>'app_id'), '1/'||g07.a(1)::text);
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000003"}';
select g07.ld(2,2) as l \gset
select g07.eq('ld2', jsonb_array_length(:'l'::jsonb->'developers')::text||'/'||(:'l'::jsonb->'developers'->0->>'developer')||'/'||(:'l'::jsonb->'developers'->0->>'origin_matches'), '1/'||g07.u(4)::text||'/true');
select g07.expect_error($q$select g07.ld(2,1)$q$, 'journal_app_scope_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.sv(1,1,'Г07 Приложение','https://moved.example.test/view',array['journal','booking']::text[],true,1) as r \gset
select g07.eq('moved-rev', :'r'::jsonb->>'revision', '2');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.expect_error($q$select g07.stat(1, current_date-1, current_date)$q$, 'app_access_denied');
select g07.rep() as l \gset
select g07.eq('moved-rep', (:'l'::jsonb->'apps'->0->>'origin')||'/'||(:'l'::jsonb->'apps'->0->>'link_origin')||'/'||(:'l'::jsonb->'apps'->0->>'origin_matches'), 'https://moved.example.test/https://app.example.test/false');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.ld(1,1) as l \gset
select g07.eq('moved-ld', (:'l'::jsonb->>'origin')||'/'||(:'l'::jsonb->'developers'->0->>'origin')||'/'||(:'l'::jsonb->'developers'->0->>'origin_matches'), 'https://moved.example.test/https://app.example.test/false');
select g07.asg(1,1,g07.u(2)) as r \gset
select g07.eq('reassign-origin', :'r'::jsonb->>'origin', 'https://moved.example.test');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.stat(1, current_date-1, current_date) as s \gset
select g07.eq('stats-after-reassign', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '1/2/1');
select g07.rep() as l \gset
select g07.eq('reassign-matches', :'l'::jsonb->'apps'->0->>'origin_matches', 'true');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.ld(1,1) as l \gset
select g07.eq('reassign-ld-matches', :'l'::jsonb->'developers'->0->>'origin_matches', 'true');
set local role service_role;
set local request.jwt.claim.sub='';
set local request.jwt.claims='{}';
select g07.pv(g07.u(1),1,31,'use') as r \gset
select g07.eq('pv1', (:'r'::jsonb->>'ok')||'/'||(:'r'::jsonb->>'recorded')||'/'||(:'r'::jsonb->>'kind')||'/'||(:'r'::jsonb->>'day'), 'true/true/use/'||current_date::text);
select g07.eq('pv1-retry', g07.pv(g07.u(1),1,31,'use')->>'recorded', 'false');
select g07.eq('pv2-kind', g07.pv(g07.u(1),1,32,'error')->>'kind', 'error');
select g07.expect_error($q$select g07.pv(g07.u(1),1,33,'install')$q$, 'invalid_journal_event');
select g07.expect_error($q$select g07.pv(null,1,33,'use')$q$, 'invalid_journal_event');
select g07.expect_error($q$select g07.pv(g07.u(2),1,33,'use')$q$, 'app_event_denied');
select g07.expect_error($q$select g07.pv(g07.u(3),1,33,'use')$q$, 'app_event_denied');
select g07.expect_error($q$select g07.pv(g07.u(1),99,33,'use')$q$, 'app_event_denied');
set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.expect_error($q$select public.record_minuta_journal_app_provider_event_v234(g07.u(1),g07.a(1),g07.e(34),'use')$q$, 'permission denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.stat(1, current_date-1, current_date) as s \gset
select g07.eq('stats-after-provider', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '1/3/2');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.sv(1,1,'Г07 Приложение','https://moved.example.test/view',array['journal']::text[],false,2) as r \gset
select g07.eq('disabled-rev', :'r'::jsonb->>'revision', '3');
set local role service_role;
set local request.jwt.claim.sub='';
set local request.jwt.claims='{}';
select g07.expect_error($q$select g07.pv(g07.u(1),1,35,'use')$q$, 'app_event_denied');
set local role authenticated;
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.stat(1, current_date-1, current_date) as s \gset
select g07.eq('stats-disabled', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '1/3/2');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.sv(1,1,'Г07 Приложение','https://moved.example.test/view',array['journal']::text[],true,3) as r \gset
select g07.eq('enabled-rev', :'r'::jsonb->>'revision', '4');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.stat(1, current_date-1, current_date) as s \gset
select g07.eq('stats-reenabled', (:'s'::jsonb->>'installs')||'/'||(:'s'::jsonb->>'uses')||'/'||(:'s'::jsonb->>'errors'), '2/3/2');
select g07.expect_error($q$select g07.rvk(1,1,g07.u(2))$q$, 'integration_access_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000003';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000003"}';
select g07.expect_error($q$select g07.rvk(1,1,g07.u(2))$q$, 'integration_access_denied');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.rvk(1,1,g07.u(2)) as r \gset
select g07.eq('revoked', (:'r'::jsonb->>'ok')||'/'||(:'r'::jsonb->>'removed'), 'true/true');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000002';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000002"}';
select g07.expect_error($q$select g07.stat(1, current_date-1, current_date)$q$, 'app_access_denied');
select g07.rep() as l \gset
select g07.eq('revoked-reports', jsonb_array_length(:'l'::jsonb->'apps')::text, '0');
set local request.jwt.claim.sub='f0700000-0000-4000-8000-000000000001';
set local request.jwt.claims='{"sub":"f0700000-0000-4000-8000-000000000001"}';
select g07.ld(1,1) as l \gset
select g07.eq('revoked-ld', jsonb_array_length(:'l'::jsonb->'developers')::text, '0');
select g07.eq('revoke-again', g07.rvk(1,1,g07.u(2))->>'removed', 'false');
rollback;
select 'G07_BEHAVIOR_234_OK';
G07_JOURNAL_BEHAVIOR_SQL

stage=g07-before
statef07 supabase_admin pre pre.g07
checkg07
tg07 guard-count eq "$(cntsec pre.g07 pre guard)" 1
tg07 candidate-empty eq "$(cntsec pre.g07 pre obj)$(cntsec pre.g07 pre fn)$(cntsec pre.g07 pre trg)$(cntsec pre.g07 pre tpriv)$(cntsec pre.g07 pre fpriv)" 00000
tg07 catalog-lines eq "$(cntsec pre.g07 pre fnother)/$(cntsec pre.g07 pre fncount)/$(cntsec pre.g07 pre relall)/$(cntsec pre.g07 pre trgall)/$(cntsec pre.g07 pre rows)" 1/1/1/1/4
tg07 deps-present eq "$(sql -c "select to_regprocedure('public.require_minuta_integration_owner_v142(uuid)') is not null
  and to_regprocedure('public.save_minuta_journal_app_v209(uuid,uuid,text,text,text[],boolean,integer)') is not null
  and to_regprocedure('public.get_minuta_journal_apps_v209(uuid)') is not null
  and to_regclass('public.journal_apps_v209') is not null and to_regclass('public.organizations') is not null
  and to_regclass('public.organization_memberships') is not null and to_regclass('public.locations') is not null
  and to_regclass('auth.users') is not null" </dev/null)" t
echo 'PASS G07 pre-state: no candidate objects, catalog hashes fixed, v142 and v209 dependencies present'

# The portable fallback restore replays ACLs only for public/storage; this one-time
# networkless rehearsal clone therefore mirrors the auth rights that production grants to
# postgres so the candidates install under the production role. These grants are rehearsal-only
# and never touch production, where the executor's rights are proven read-only in deps.sql.
stage=g07-auth-grants
checkg07
sql >/dev/null <<'G07_AUTH_GRANTS'
grant usage on schema auth to postgres;
grant select, references on auth.users to postgres;
G07_AUTH_GRANTS
tg07 apply-auth-rights eq "$(sql -c "select has_schema_privilege('postgres','auth','USAGE')
  and has_table_privilege('postgres','auth.users','SELECT')
  and has_table_privilege('postgres','auth.users','REFERENCES')" </dev/null)" t

stage=g07-install-org
runf07 postgres org-apply.sql install233.log
test ! -s install233.log

stage=g07-installed-org
statef07 supabase_admin inst233 inst233.g07
checkg07
tg07 org-tables eq "$(cntsec inst233.g07 inst233 obj)/$(awk -F'|' '$1=="inst233" && $2=="obj" && $3=="r" && $7=="t" && $8=="f"{n++} END{print n+0}' inst233.g07)" 4/4
tg07 org-fn eq "$(cntsec inst233.g07 inst233 fn)" 6
tg07 org-trg eq "$(awk -F'|' '$1=="inst233" && $2=="trg"{print $3"."$4}' inst233.g07 | sort | paste -sd, -)" "locations.minuta_org_plan_location_guard_v233,organization_memberships.minuta_org_plan_membership_guard_v233"
tg07 org-tpriv eq "$(awk -F'|' '$1=="inst233" && $2=="tpriv" && $4=="f" && $5=="f" && $6=="f"{n++} END{print n+0}' inst233.g07)/$(cntsec inst233.g07 inst233 tpriv)" 4/4
tg07 org-fpriv eq "$(awk -F'|' '$1=="inst233" && $2=="fpriv" && $4=="t"{a++} $1=="inst233" && $2=="fpriv" && $5=="t"{b++} $1=="inst233" && $2=="fpriv" && $6=="t"{c++} END{print a+0"/"b+0"/"c+0}' inst233.g07)/$(cntsec inst233.g07 inst233 fpriv)" 0/2/0/6
tg07 org-auth-set eq "$(awk -F'|' '$1=="inst233" && $2=="fpriv" && $5=="t"{print $3}' inst233.g07 | sort | paste -sd, -)" "public.change_minuta_org_plan_v233(uuid,uuid,text,text,integer),public.get_minuta_org_plan_state_v233(uuid)"
tg07 org-owner eq "$(awk -F'|' '$1=="inst233" && $2=="obj"{n++; if($5=="postgres" && $6!="")o++} $1=="inst233" && $2=="fn"{m++; if($6=="postgres" && $4=="true" && $7!="" && $8=="search_path=\"\"")k++} END{print n+0"/"o+0"/"m+0"/"k+0}' inst233.g07)" 4/4/6/6
tg07 org-acl eq "$(sql -c "select
  (select count(*)=0 from pg_class c, aclexplode(c.relacl) a where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname ~ '_v233$' and a.grantee<>c.relowner)
  and (select count(*)=0 from pg_proc p, aclexplode(p.proacl) a where p.pronamespace='public'::regnamespace and p.proname ~ '_v233$' and a.grantee<>p.proowner and not (a.grantee='authenticated'::regrole and a.privilege_type='EXECUTE' and p.proname in ('change_minuta_org_plan_v233','get_minuta_org_plan_state_v233')))
  and (select count(*)=2 from pg_proc p, aclexplode(p.proacl) a where p.pronamespace='public'::regnamespace and p.proname ~ '_v233$' and a.grantee='authenticated'::regrole and a.privilege_type='EXECUTE')
  and (select count(*)=0 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a where p.pronamespace='public'::regnamespace and p.proname ~ '_v233$' and a.grantee=0)
  and (select count(*)=0 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r',c.relowner))) a where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname ~ '_v233$' and a.grantee=0)" </dev/null)" t
for s in 'public.minuta_org_actual_usage_v233(uuid)' 'public.minuta_org_plan_allows_v233(uuid,integer,integer)' 'public.guard_minuta_org_plan_membership_v233()' 'public.guard_minuta_org_plan_location_v233()' 'public.get_minuta_org_plan_state_v233(uuid)' 'public.change_minuta_org_plan_v233(uuid,uuid,text,text,integer)'; do
  tg07 "org-sig $s" eq "$(cntone inst233.g07 inst233 fn "$s")" 1
done
otherf07 pre.g07 pre.other
otherf07 inst233.g07 inst233.other
cmp -s pre.other inst233.other
rowf07 pre.g07 pre.rows
rowf07 inst233.g07 inst233.rows
cmp -s pre.rows inst233.rows
tg07 org-fncount-delta eq "$(( $(fieldval inst233.g07 inst233 fncount) - $(fieldval pre.g07 pre fncount) ))" 6
echo 'PASS G07 org plan license installed: 4 private tables, 6 functions, 2 guards, authenticated only for state and change'

stage=g07-behavior-org
runf07 supabase_admin org-behavior.sql behavior233.log
grep -qx 'G07_BEHAVIOR_233_OK' behavior233.log
stage=g07-postbehavior-org
statef07 supabase_admin inst233b inst233b.g07
checkg07
snapf07 inst233.g07 inst233.snap
snapf07 inst233b.g07 inst233b.snap
cmp -s inst233.snap inst233b.snap
echo 'PASS G07 org plan license behavior: free access, contour, limits, receipts, expiry, roles, isolation'

stage=g07-hold233
checkg07
cat > probe-org-contour.sql <<'P233A'
insert into public.organizations(id,name,public_slug) values ('f0700001-0000-4000-8000-0000000000a1','Г07 Удержание','g07-hold-org');
insert into public.minuta_org_plan_contour_v233(organization_id) values ('f0700001-0000-4000-8000-0000000000a1');
P233A
rc=0
probef07 probe-org-contour.sql org-rollback-body.sql hold233.log hold233.err || rc=$?
checkg07
tg07 hold233-rc eq "$([ "$rc" -ne 0 ] && echo refused || echo applied)" refused
holderr07 hold233.err 55000 org_plan_license_data_retention_hold
tg07 hold233-out eq "$(wc -c < hold233.log | tr -d ' ')" 0
statef07 supabase_admin probe233a probe233a.g07
checkg07
snapf07 inst233.g07 inst233.snap
snapf07 probe233a.g07 probe233a.snap
cmp -s inst233.snap probe233a.snap
tg07 hold233-clean eq "$(sql -c "select to_regclass('public.minuta_org_licenses_v233') is not null
  and to_regprocedure('public.change_minuta_org_plan_v233(uuid,uuid,text,text,integer)') is not null
  and (select count(*)=0 from public.minuta_org_plan_contour_v233)
  and (select count(*)=0 from public.minuta_org_licenses_v233)
  and (select count(*)=0 from public.minuta_org_license_receipts_v233)
  and (select count(*)=4 from public.minuta_org_plans_v233)
  and (select title='Мастер' from public.minuta_org_plans_v233 where plan='master')
  and (select count(*)=0 from public.organizations where id='f0700001-0000-4000-8000-0000000000a1')
  and (select count(*)=0 from public.organization_group_booking_settings where organization_id='f0700001-0000-4000-8000-0000000000a1')
  and (select count(*)=0 from public.organization_notification_channels where organization_id='f0700001-0000-4000-8000-0000000000a1')" </dev/null)" t
echo 'PASS G07 org rollback refuses inside a rolled-back transaction while a contour row exists'
stage=g07-hold233seed
checkg07
cat > probe-org-seed.sql <<'P233B'
update public.minuta_org_plans_v233 set title='Мастер+' where plan='master';
P233B
rc=0
probef07 probe-org-seed.sql org-rollback-body.sql hold233b.log hold233b.err || rc=$?
checkg07
tg07 hold233-seed-rc eq "$([ "$rc" -ne 0 ] && echo refused || echo applied)" refused
holderr07 hold233b.err 55000 org_plan_license_data_retention_hold
tg07 hold233-seed-out eq "$(wc -c < hold233b.log | tr -d ' ')" 0
statef07 supabase_admin probe233b probe233b.g07
checkg07
snapf07 probe233b.g07 probe233b.snap
cmp -s inst233.snap probe233b.snap
tg07 hold233-seed-kept eq "$(sql -c "select to_regclass('public.minuta_org_plans_v233') is not null
  and (select count(*)=4 from public.minuta_org_plans_v233)
  and (select title='Мастер' from public.minuta_org_plans_v233 where plan='master')
  and (select count(*)=0 from public.minuta_org_plan_contour_v233)
  and (select count(*)=0 from public.organizations where id='f0700001-0000-4000-8000-0000000000a1')" </dev/null)" t
echo 'PASS G07 org rollback refuses inside a rolled-back transaction when the standard plan seed was changed'

stage=g07-rollback-org
runf07 postgres org-rollback.sql rollback233.log
test ! -s rollback233.log
stage=g07-rolled-org
statef07 supabase_admin rb233 rb233.g07
checkg07
snapf07 pre.g07 pre.snap
snapf07 rb233.g07 rb233.snap
cmp -s pre.snap rb233.snap
stage=g07-reapply-org
runf07 postgres org-apply.sql reapply233.log
test ! -s reapply233.log
statef07 supabase_admin rea233 rea233.g07
checkg07
snapf07 inst233.g07 inst233.snap
snapf07 rea233.g07 rea233.snap
cmp -s inst233.snap rea233.snap
echo 'PASS G07 org plan license: rollback restores exact pre-state and re-apply restores exact installed state'

stage=g07-install-journal
runf07 postgres journal-apply.sql install234.log
test ! -s install234.log
stage=g07-installed-journal
statef07 supabase_admin inst234 inst234.g07
checkg07
tg07 all-tables eq "$(cntsec inst234.g07 inst234 obj)/$(awk -F'|' '$1=="inst234" && $2=="obj" && $3=="r" && $7=="t" && $8=="f"{n++} END{print n+0}' inst234.g07)" 6/6
tg07 all-fn eq "$(cntsec inst234.g07 inst234 fn)" 14
tg07 all-trg eq "$(awk -F'|' '$1=="inst234" && $2=="trg"{print $3"."$4}' inst234.g07 | sort | paste -sd, -)" "journal_apps_v209.minuta_journal_app_install_lifecycle_v234,locations.minuta_org_plan_location_guard_v233,organization_memberships.minuta_org_plan_membership_guard_v233"
tg07 all-tpriv eq "$(awk -F'|' '$1=="inst234" && $2=="tpriv" && $4=="f" && $5=="f" && $6=="f"{n++} END{print n+0}' inst234.g07)/$(cntsec inst234.g07 inst234 tpriv)" 6/6
tg07 all-fpriv eq "$(awk -F'|' '$1=="inst234" && $2=="fpriv" && $4=="t"{a++} $1=="inst234" && $2=="fpriv" && $5=="t"{b++} $1=="inst234" && $2=="fpriv" && $6=="t"{c++} END{print a+0"/"b+0"/"c+0}' inst234.g07)/$(cntsec inst234.g07 inst234 fpriv)" 0/7/2/14
tg07 auth-set eq "$(awk -F'|' '$1=="inst234" && $2=="fpriv" && $5=="t"{print $3}' inst234.g07 | sort | paste -sd, -)" "public.assign_minuta_journal_app_developer_v234(uuid,uuid,uuid),public.change_minuta_org_plan_v233(uuid,uuid,text,text,integer),public.get_minuta_journal_app_developer_reports_v234(),public.get_minuta_journal_app_stats_v234(uuid,date,date),public.get_minuta_org_plan_state_v233(uuid),public.list_minuta_journal_app_developers_v234(uuid,uuid),public.revoke_minuta_journal_app_developer_v234(uuid,uuid,uuid)"
tg07 svc-set eq "$(awk -F'|' '$1=="inst234" && $2=="fpriv" && $6=="t"{print $3}' inst234.g07 | sort | paste -sd, -)" "public.record_minuta_journal_app_event_v234(uuid,uuid,text,date),public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)"
tg07 all-owner eq "$(awk -F'|' '$1=="inst234" && $2=="obj"{n++; if($5=="postgres" && $6!="")o++} $1=="inst234" && $2=="fn"{m++; if($6=="postgres" && $7!="" && $8=="search_path=\"\""){k++; if($4=="true")d++; if($3=="public.journal_app_install_lifecycle_v234()" && $4=="false")i++}} END{print n+0"/"o+0"/"m+0"/"k+0"/"d+0"/"i+0}' inst234.g07)" 6/6/14/14/13/1
tg07 all-acl eq "$(sql -c "select
  (select count(*)=0 from pg_class c, aclexplode(c.relacl) a where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname ~ '_v23[34]$' and a.grantee<>c.relowner)
  and (select count(*)=0 from pg_proc p, aclexplode(p.proacl) a where p.pronamespace='public'::regnamespace and p.proname ~ '_v23[34]$' and a.grantee<>p.proowner and not (a.privilege_type='EXECUTE' and ((a.grantee='authenticated'::regrole and p.proname in ('assign_minuta_journal_app_developer_v234','change_minuta_org_plan_v233','get_minuta_journal_app_developer_reports_v234','get_minuta_journal_app_stats_v234','get_minuta_org_plan_state_v233','list_minuta_journal_app_developers_v234','revoke_minuta_journal_app_developer_v234')) or (a.grantee='service_role'::regrole and p.proname in ('record_minuta_journal_app_event_v234','record_minuta_journal_app_provider_event_v234')))))
  and (select count(*)=7 from pg_proc p, aclexplode(p.proacl) a where p.pronamespace='public'::regnamespace and p.proname ~ '_v23[34]$' and a.grantee='authenticated'::regrole and a.privilege_type='EXECUTE')
  and (select count(*)=2 from pg_proc p, aclexplode(p.proacl) a where p.pronamespace='public'::regnamespace and p.proname ~ '_v23[34]$' and a.grantee='service_role'::regrole and a.privilege_type='EXECUTE')
  and (select count(*)=0 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a where p.pronamespace='public'::regnamespace and p.proname ~ '_v23[34]$' and a.grantee=0)
  and (select count(*)=0 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r',c.relowner))) a where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname ~ '_v23[34]$' and a.grantee=0)" </dev/null)" t
for s in 'public.journal_app_install_lifecycle_v234()' 'public.record_minuta_journal_app_event_v234(uuid,uuid,text,date)' 'public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text)' 'public.assign_minuta_journal_app_developer_v234(uuid,uuid,uuid)' 'public.revoke_minuta_journal_app_developer_v234(uuid,uuid,uuid)' 'public.get_minuta_journal_app_stats_v234(uuid,date,date)' 'public.list_minuta_journal_app_developers_v234(uuid,uuid)' 'public.get_minuta_journal_app_developer_reports_v234()'; do
  tg07 "journal-sig $s" eq "$(cntone inst234.g07 inst234 fn "$s")" 1
done
otherf07 rea233.g07 rea233.other
otherf07 inst234.g07 inst234.other
cmp -s rea233.other inst234.other
rowf07 rea233.g07 rea233.rows
rowf07 inst234.g07 inst234.rows
cmp -s rea233.rows inst234.rows
tg07 journal-fncount-delta eq "$(( $(fieldval inst234.g07 inst234 fncount) - $(fieldval rea233.g07 rea233 fncount) ))" 8
echo 'PASS G07 journal app developer installed: 2 private tables, 8 functions, lifecycle trigger, service-only recorder'

stage=g07-behavior-journal
runf07 supabase_admin journal-behavior.sql behavior234.log
grep -qx 'G07_BEHAVIOR_234_OK' behavior234.log
stage=g07-postbehavior-journal
statef07 supabase_admin inst234b inst234b.g07
checkg07
snapf07 inst234.g07 inst234.snap
snapf07 inst234b.g07 inst234b.snap
cmp -s inst234.snap inst234b.snap
echo 'PASS G07 journal app developer behavior: link pin, reports, events, duplicates, origin move, revoke, isolation'

stage=g07-hold234
checkg07
cat > probe-journal-event.sql <<'P234A'
insert into public.organizations(id,name,public_slug) values ('f0700001-0000-4000-8000-0000000000f1','Г07 Удержание','g07-hold-234');
insert into public.journal_apps_v209(id,organization_id,title,app_url,origin,slots,enabled,updated_by)
 values ('f0700002-0000-4000-8000-0000000000f1','f0700001-0000-4000-8000-0000000000f1','Г07 Удержание','https://hold.example.test/app','https://hold.example.test',array['journal'],true,
  (select id from auth.users order by id limit 1));
do $$
begin
  if not exists(select 1 from public.minuta_journal_app_events_v234 e where e.app_id='f0700002-0000-4000-8000-0000000000f1' and e.kind='install' and e.source='lifecycle') then
    raise exception using errcode='P0001',message='g07_probe_lifecycle_event_missing';
  end if;
end $$;
P234A
rc=0
probef07 probe-journal-event.sql journal-rollback-body.sql hold234.log hold234.err || rc=$?
checkg07
tg07 hold234-rc eq "$([ "$rc" -ne 0 ] && echo refused || echo applied)" refused
holderr07 hold234.err 55000 journal_app_developer_data_retention_hold
tg07 hold234-out eq "$(wc -c < hold234.log | tr -d ' ')" 0
statef07 supabase_admin probe234a probe234a.g07
checkg07
snapf07 inst234.g07 inst234.snap
snapf07 probe234a.g07 probe234a.snap
cmp -s inst234.snap probe234a.snap
tg07 hold234-clean eq "$(sql -c "select to_regclass('public.minuta_journal_app_events_v234') is not null
  and to_regclass('public.minuta_journal_app_developers_v234') is not null
  and to_regprocedure('public.assign_minuta_journal_app_developer_v234(uuid,uuid,uuid)') is not null
  and (select count(*)=0 from public.minuta_journal_app_events_v234)
  and (select count(*)=0 from public.minuta_journal_app_developers_v234)
  and (select count(*)=0 from public.journal_apps_v209 where id='f0700002-0000-4000-8000-0000000000f1')
  and (select count(*)=0 from public.organizations where id='f0700001-0000-4000-8000-0000000000f1')
  and (select count(*)=0 from public.organization_payment_provider_settings where organization_id='f0700001-0000-4000-8000-0000000000f1')
  and (select count(*)=0 from public.organization_notification_channels where organization_id='f0700001-0000-4000-8000-0000000000f1')" </dev/null)" t
echo 'PASS G07 journal rollback refuses inside a rolled-back transaction while a lifecycle install event exists'
stage=g07-hold234link
checkg07
cat > probe-journal-link.sql <<'P234B'
insert into public.organizations(id,name,public_slug) values ('f0700001-0000-4000-8000-0000000000f1','Г07 Удержание','g07-hold-234');
insert into public.journal_apps_v209(id,organization_id,title,app_url,origin,slots,enabled,updated_by)
 values ('f0700002-0000-4000-8000-0000000000f1','f0700001-0000-4000-8000-0000000000f1','Г07 Удержание','https://hold.example.test/app','https://hold.example.test',array['journal'],false,
  (select id from auth.users order by id limit 1));
insert into public.minuta_journal_app_developers_v234(app_id,organization_id,developer,origin,assigned_by)
 values ('f0700002-0000-4000-8000-0000000000f1','f0700001-0000-4000-8000-0000000000f1',(select id from auth.users order by id limit 1),'https://hold.example.test',(select id from auth.users order by id limit 1));
do $$
begin
  if not exists(select 1 from public.minuta_journal_app_developers_v234 d where d.app_id='f0700002-0000-4000-8000-0000000000f1')
    or exists(select 1 from public.minuta_journal_app_events_v234 e where e.app_id='f0700002-0000-4000-8000-0000000000f1') then
    raise exception using errcode='P0001',message='g07_probe_link_setup_failed';
  end if;
end $$;
P234B
rc=0
probef07 probe-journal-link.sql journal-rollback-body.sql hold234b.log hold234b.err || rc=$?
checkg07
tg07 hold234-link-rc eq "$([ "$rc" -ne 0 ] && echo refused || echo applied)" refused
holderr07 hold234b.err 55000 journal_app_developer_data_retention_hold
tg07 hold234-link-out eq "$(wc -c < hold234b.log | tr -d ' ')" 0
statef07 supabase_admin probe234b probe234b.g07
checkg07
snapf07 probe234b.g07 probe234b.snap
cmp -s inst234.snap probe234b.snap
tg07 hold234-link-kept eq "$(sql -c "select to_regclass('public.minuta_journal_app_events_v234') is not null
  and to_regclass('public.minuta_journal_app_developers_v234') is not null
  and (select count(*)=0 from public.minuta_journal_app_events_v234)
  and (select count(*)=0 from public.minuta_journal_app_developers_v234)
  and (select count(*)=0 from public.journal_apps_v209 where id='f0700002-0000-4000-8000-0000000000f1')
  and (select count(*)=0 from public.organizations where id='f0700001-0000-4000-8000-0000000000f1')" </dev/null)" t
echo 'PASS G07 journal rollback refuses inside a rolled-back transaction while a developer link exists'

stage=g07-rollback-journal
runf07 postgres journal-rollback.sql rollback234.log
test ! -s rollback234.log
stage=g07-rolled-journal
statef07 supabase_admin rb234 rb234.g07
checkg07
snapf07 rb234.g07 rb234.snap
cmp -s rea233.snap rb234.snap
stage=g07-rollback-org-second
runf07 postgres org-rollback.sql rollback233b.log
test ! -s rollback233b.log
stage=g07-rolled-all
statef07 supabase_admin rball rball.g07
checkg07
snapf07 rball.g07 rball.snap
cmp -s pre.snap rball.snap
echo 'PASS G07 both rollbacks drop only their own objects and restore the exact pre-state'

stage=g07-reapply-all
checkg07
runf07 postgres org-apply.sql reapply234a.log
test ! -s reapply234a.log
runf07 postgres journal-apply.sql reapply234b.log
test ! -s reapply234b.log
statef07 supabase_admin rea234 rea234.g07
checkg07
snapf07 rea234.g07 rea234.snap
cmp -s inst234.snap rea234.snap
echo 'G07_REHEARSAL_OK'
CHECKG07
test -f "$RUNNER_TEMP/sealed/SHA256SUMS"
test "$(wc -l < "$RUNNER_TEMP/sealed/SHA256SUMS")" = 4
(cd "$RUNNER_TEMP/sealed" && sha256sum --strict -c SHA256SUMS >/dev/null)
bash -n "$RUNNER_TEMP/g07-check.sh"
bash "$RUNNER_TEMP/g07-check.sh"
name="eldion-verify-access-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
test -z "$(docker ps -aq --filter "name=^/${name}\$")"
echo 'PASS one-time G07 rehearsal container removed'
