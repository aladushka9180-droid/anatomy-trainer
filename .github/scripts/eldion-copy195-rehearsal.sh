set -euo pipefail
umask 077
test -n "${BACKUP_ENCRYPTION_PASSWORD-}"
copy195_backup="$BACKUP_ENCRYPTION_PASSWORD"
export -n copy195_backup
unset BACKUP_ENCRYPTION_PASSWORD
expected_parent=e6180e150872c6efc5ec018608d272d2f2b83350
copy195_head=afa9ce1afbf13829656175ba4f7b6e268422cd88
test "$GITHUB_REPOSITORY" = aladushka9180-droid/anatomy-trainer
test "$GITHUB_REF" = refs/heads/main
test "$GITHUB_RUN_ATTEMPT" = 1
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
parents="$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')"
test "$parents" = "$expected_parent"
test -z "${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${PGHOST+x}${PGSERVICE+x}${PGPASSWORD+x}"
db="eldion-verify-access-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
initial_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\$")" || exit 1
test -z "$initial_ids"

# Read only public GitHub metadata. No database credentials are used here.
python3 -I -S -B - "$GITHUB_SHA" "$copy195_head" <<'COPY195_REFS'
import json, sys, urllib.request
base='https://api.github.com/repos/aladushka9180-droid/anatomy-trainer/'
def read(path):
    req=urllib.request.Request(base+path,headers={'Accept':'application/vnd.github+json','User-Agent':'Eldion-copy195-rehearsal'})
    with urllib.request.urlopen(req,timeout=30) as response:
        return json.load(response)
assert read('git/ref/heads/main')['object']['sha']==sys.argv[1], 'main changed'
pr=read('pulls/193')
assert pr['state']=='open' and pr['head']['sha']==sys.argv[2] and not pr['merged'], 'PR193 changed'
assert pr['base']['ref']=='main', 'PR193 target branch changed'
assert pr['base']['repo']['full_name']=='aladushka9180-droid/anatomy-trainer', 'PR193 base repository changed'
assert pr['head']['repo']['full_name']=='aladushka9180-droid/anatomy-trainer', 'PR193 head repository changed'
COPY195_REFS
git fetch --no-tags --depth=1 origin "$expected_parent" "$copy195_head" >/dev/null 2>&1
test "$(git diff --name-only "$expected_parent" HEAD)" = "$(printf '%s\n' .github/scripts/eldion-copy195-rehearsal.sh .github/workflows/eldion-full-recovery-check.yml)"
test "$(git rev-parse "$expected_parent:.github/workflows/eldion-full-recovery-check.yml")" = 9517abeb5d2b6b88d8ae45e79f57783484e67674


python3 -I -S -B - <<'COPY195_PINS'
import hashlib,subprocess
head='afa9ce1afbf13829656175ba4f7b6e268422cd88'
pins={'minuta-online-booking/supabase-migration-v195.sql': '4eb2565362851b08608216cb7f72a8049a7468db', 'minuta-online-booking/supabase-migration-v195-rollback.sql': 'e84f8310766efffd8ac473efc380818afbe898cb', 'minuta-online-booking/tests/shift-week-copy-installed.sql': '806c9427aa343140bf7373416a6f9d2c988e952e', 'minuta-online-booking/tests/shift-week-copy-rehearsal.sql': 'a6999af07cf2c6a942b95aadf1ccaf572cf6604c'}
for path,want in pins.items():
 raw=subprocess.check_output(['git','--no-replace-objects','cat-file','blob',head+':'+path])
 assert hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()==want, 'copy195 source drift'
COPY195_PINS
check="$RUNNER_TEMP/copy195-check-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.sh"
id_file="$RUNNER_TEMP/copy195-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"
test ! -e "$check"; test ! -e "$id_file"
cleanup_source(){ unset copy195_backup; rm -f -- "$check" "$id_file"; }
trap cleanup_source EXIT
source_path=.github/workflows/eldion-verify-archive-access.yml
test "$(git rev-parse "HEAD:$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
test "$(git hash-object --no-filters "$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
python3 -I -S -B - "$source_path" "$check" <<'COPY195_EXTRACT'
from pathlib import Path
import sys,textwrap
parts=Path(sys.argv[1]).read_text().split('      - name: Verify access on isolated PostgreSQL with no network\n')
assert len(parts)==2, 'archive helper boundary changed'
script=textwrap.dedent(parts[1].split('        run: |\n',1)[1])
assert script.count('$RUNNER_TEMP/encrypted/')==1, 'archive input changed'
script=script.replace('$RUNNER_TEMP/encrypted/','$RUNNER_TEMP/sealed/')
assert script.count('unset password\n')==1
script=script.replace('unset password\n','decrypt configuration.tgz | tar -xzOf - source-config/v204-rights > \"$RUNNER_TEMP/source-config/v204-rights\"\nunset password\n')
assert script.count('-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n')==1
script=script.replace('-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n','-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n  created_id="$(docker --host unix:///var/run/docker.sock inspect --type container -f \'{{.Id}}\' "$db")" || exit 1\n  [[ "$created_id" =~ ^[0-9a-f]{64}$ ]]\n  printf \'%s\\n\' "$created_id" >> "$RUNNER_TEMP/copy195-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"\n')
assert script.count('test -z "$(docker ps -aq --filter name=^/${db}$)"')==2
script=script.replace('test -z "$(docker ps -aq --filter name=^/${db}$)"','helper_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\\$")" || exit 1\ntest -z "$helper_ids"')
Path(sys.argv[2]).write_text(script,encoding='utf-8')
COPY195_EXTRACT
cat >> "$check" <<'COPY195_CHECK'

stage=copy195-isolation
test -z "${BACKUP_ENCRYPTION_PASSWORD+x}${password+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}"
test -z "${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${PGHOST+x}${PGSERVICE+x}${PGPASSWORD+x}"
docker --host unix:///var/run/docker.sock inspect --type container "$db" > "$private/copy195-container.json"
copy195_id="$(python3 -I -S -B - "$private/copy195-container.json" "$db" <<'COPY195_CONTAINER'
import json,re,sys
info=json.load(open(sys.argv[1],encoding='utf-8'))
assert len(info)==1
x=info[0]; h=x['HostConfig']
assert re.fullmatch('[0-9a-f]{64}',x['Id']) and x['Name']=='/'+sys.argv[2] and x['State']['Running']
assert x['Config']['Image']=='supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8'
assert h['NetworkMode']=='none' and not h['PortBindings'] and not h['Privileged']
assert not h.get('PidMode') and not h.get('Devices') and not h.get('CapAdd')
assert '/var/lib/postgresql/data' in h.get('Tmpfs',{})
assert not any(m['Type']=='bind' for m in x['Mounts'])
for value in x['Config'].get('Env') or []:
    assert value.split('=',1)[0] not in ('PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGDATABASE','PGUSER','PGPASSWORD','PGPASSFILE','PGOPTIONS','PGPORT')
print(x['Id'])
COPY195_CONTAINER
)"
grep -Fxq "$copy195_id" "$RUNNER_TEMP/copy195-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"
test "$(sql -c "select current_database()='eldion_rehearsal' and current_user='supabase_admin'
  and inet_client_addr() is null and current_setting('cron.launch_active_jobs')='off'
  and current_setting('max_worker_processes')='0'
  and not exists(select from pg_stat_activity where datname=current_database()
    and pid<>pg_backend_pid() and backend_type='client backend')" </dev/null)" = t
cat > "$private/v204-rights.sql" <<'SQL'
begin read only;
select has_schema_privilege('postgres','public','USAGE'),
       has_schema_privilege('postgres','public','CREATE'),
       has_schema_privilege('postgres','auth','USAGE'),
       has_column_privilege('postgres','auth.users','id','REFERENCES'),
       has_schema_privilege('authenticated','public','USAGE'),
       has_schema_privilege('authenticated','auth','USAGE'),
       has_function_privilege('authenticated','auth.uid()','EXECUTE');
rollback;
SQL
stage=copy195-access
rights="$RUNNER_TEMP/source-config/v204-rights"
if ! grep -Fxq 't|t|t|t|t|t|t' "$rights"; then
  echo 'Required source capability missing. No grant inferred.'
  exit 1
fi
# Each local grant is allowed only after the above read-only source proof.
check_rights(){ sql -f - < "$private/v204-rights.sql" > "$private/observed-rights" 2>"$private/rights.err"; }
check_rights
IFS='|' read -r pu pc au ref cu ca uid < "$private/observed-rights"
mirror(){
  if [[ "$1" == f ]]; then
    echo "Restoring missing local capability: $2"
    sql -c "$3" </dev/null >"$private/grant.log" 2>"$private/grant.err" || { echo "ACL replay failed" >&2; exit 1; }
  fi
}
mirror "$pu" postgres-public-usage 'GRANT USAGE ON SCHEMA public TO postgres'
mirror "$pc" postgres-public-create 'GRANT CREATE ON SCHEMA public TO postgres'
mirror "$au" postgres-auth-usage 'GRANT USAGE ON SCHEMA auth TO postgres'
mirror "$ref" postgres-auth-user-id-references 'GRANT REFERENCES (id) ON auth.users TO postgres'
mirror "$cu" authenticated-public-usage 'GRANT USAGE ON SCHEMA public TO authenticated'
mirror "$ca" authenticated-auth-usage 'GRANT USAGE ON SCHEMA auth TO authenticated'
mirror "$uid" authenticated-uid 'GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated'
check_rights
cmp -s "$rights" "$private/observed-rights"
stage=copy195-replay
cat > "$private/copy195.sql" <<'COPY195_SQL'
\set ON_ERROR_STOP on
do $$ begin
 if current_database()<>'eldion_rehearsal' or current_user<>'supabase_admin' or inet_client_addr() is not null
 or current_setting('cron.launch_active_jobs')<>'off' or current_setting('max_worker_processes')<>'0'
 or to_regclass('public.staff_shift_week_copy_receipts') is not null
 then raise exception 'copy195_wrong_baseline'; end if;
end $$;
set statement_timeout='120s'; set lock_timeout='10s'; set row_security=off;
-- The whole snapshot stays in the isolated clone. No table values are printed.
create function pg_temp.copy195_snapshot() returns jsonb language plpgsql security definer set search_path=pg_catalog as $snapshot$
declare r record; digest text; result jsonb:='{}';
begin
 for r in select c.oid,c.relname,n.nspname,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,
  (select jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attacl,
    pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d
    on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) cols,
  (select jsonb_agg(to_jsonb(p) order by p.oid) from pg_policy p where p.polrelid=c.oid) policies,
  (select jsonb_agg(jsonb_build_array(t.oid,t.tgenabled,pg_get_triggerdef(t.oid)) order by t.oid)
    from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal) triggers,
  (select jsonb_agg(jsonb_build_array(k.oid,pg_get_constraintdef(k.oid)) order by k.oid)
    from pg_constraint k where k.conrelid=c.oid) constraints,
  (select jsonb_agg(jsonb_build_array(i.indexrelid,pg_get_indexdef(i.indexrelid)) order by i.indexrelid)
    from pg_index i where i.indrelid=c.oid) indexes
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where c.relkind in ('r','p') and n.nspname in ('auth','public','storage')
 and not(n.nspname='public' and c.relname='staff_shift_week_copy_receipts')
 loop
  execute format('select md5(string_agg(h, '''' order by h)) from (select md5(to_jsonb(x)::text) h from only %I.%I x) q',r.nspname,r.relname) into digest;
  result:=result||jsonb_build_object('table:'||r.oid,jsonb_build_array(to_jsonb(r),digest));
 end loop;
 return result
 ||coalesce((select jsonb_object_agg('function:'||p.oid,jsonb_build_array(p.proowner,p.proacl,p.prosecdef,p.proconfig,
    md5(pg_get_functiondef(p.oid)),obj_description(p.oid,'pg_proc')))
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prokind in ('f','p')
    and n.nspname in ('public','auth','storage')
    and not(n.nspname='public' and p.proname in ('minuta_shift_week_copy_plan_v195','preview_minuta_staff_shift_week_copy','copy_minuta_staff_shift_week'))),'{}'::jsonb)
 ||coalesce((select jsonb_object_agg('view:'||c.oid,jsonb_build_array(c.relowner,c.relacl,pg_get_viewdef(c.oid)))
   from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('v','m') and n.nspname in ('public','auth','storage')),'{}'::jsonb)
 ||coalesce((select jsonb_object_agg('namespace:'||n.oid,jsonb_build_array(n.nspowner,n.nspacl))
   from pg_namespace n where n.nspname in ('public','auth','storage')),'{}'::jsonb);
end $snapshot$;
create temp table copy195_before as select pg_temp.copy195_snapshot() state;
create function pg_temp.copy195_preserved() returns void language plpgsql security definer set search_path=pg_catalog as $check$
begin
 if (select state from pg_temp.copy195_before) is distinct from pg_temp.copy195_snapshot()
 then raise exception using errcode='P0001',message='copy195_preservation_mismatch'; end if;
end $check$;

set role postgres;
-- Execute via psql -X -v ON_ERROR_STOP=1 -f on a disposable restored database only.
\set ON_ERROR_STOP on
do $guard$
begin
  if current_database()<>'eldion_rehearsal' or current_user<>'postgres'
    or current_setting('cron.launch_active_jobs')<>'off'
    or current_setting('max_worker_processes')<>'0' or inet_client_addr() is not null
    or to_regclass('public.staff_shift_week_copy_receipts') is not null
    or exists (select from pg_proc where pronamespace='public'::regnamespace
      and proname in ('copy_minuta_staff_shift_week','preview_minuta_staff_shift_week_copy','minuta_shift_week_copy_plan_v195'))
  then raise exception 'copy_week_wrong_baseline'; end if;
end $guard$;
create temp view schedule_counts as
select (select count(*) from public.staff_location_shifts) shifts,
       (select count(*) from public.staff_absences) absences,
       (select count(*) from public.staff_schedule_audit_log) audit,
       (select count(*) from public.bookings) bookings;
create temp table before_copy as table schedule_counts;
begin;
set local search_path = public, extensions, pg_catalog;

-- Additive only: no existing schedules, absences, bookings or settings change.
do $$ begin
  if to_regprocedure('public.get_minuta_schedule_role(uuid)') is null
     or to_regprocedure('public.upsert_minuta_staff_shift(uuid,uuid,uuid,uuid,date,time without time zone,time without time zone,time without time zone,time without time zone,text)') is null then
    raise exception using errcode='P0001', message='v195_requires_v71';
  end if;
end $$;

create table if not exists public.staff_shift_week_copy_receipts (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  request_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  request_fingerprint text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, request_id)
);
alter table public.staff_shift_week_copy_receipts enable row level security;
revoke all on public.staff_shift_week_copy_receipts from public, anon, authenticated;
grant all on public.staff_shift_week_copy_receipts to service_role;

create or replace function public.minuta_shift_week_copy_plan_v195(
  p_organization uuid, p_source_start date, p_target_start date,
  p_performer uuid default null, p_location uuid default null
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text;
  v_rows jsonb;
  v_count integer;
  v_ready integer;
  v_blocked integer;
  v_existing integer;
  v_plan jsonb;
begin
  v_role := public.get_minuta_schedule_role(p_organization);
  if v_role not in ('owner','admin','specialist') then
    raise exception using errcode='42501', message='schedule_copy_denied';
  end if;
  if p_source_start is null or p_target_start is null
     or p_target_start <= p_source_start
     or (p_target_start - p_source_start) % 7 <> 0
     or p_target_start - p_source_start > 366 then
    raise exception using errcode='22023', message='invalid_copy_week_dates';
  end if;
  if v_role='specialist' and p_performer is not null and p_performer<>auth.uid() then
    raise exception using errcode='42501', message='foreign_performer_denied';
  end if;
  if p_performer is not null and not exists (
    select 1 from public.organization_memberships where organization_id=p_organization
      and user_id=p_performer and active and is_bookable
  ) then raise exception using errcode='42501', message='foreign_schedule_scope'; end if;
  if p_location is not null and not exists (
    select 1 from public.locations where id=p_location and organization_id=p_organization and active
  ) then raise exception using errcode='42501', message='foreign_schedule_scope'; end if;

  -- Same serialization key used by v71 shifts, absences and booking writes.
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text,7100));
  with source_rows as (
    select s.*, s.shift_date+(p_target_start-p_source_start) target_date,
      l.name location_name, l.active location_active, l.timezone,
      profile.display_name performer_name,
      coalesce(m.active and m.is_bookable,false) performer_active
    from public.staff_location_shifts s
    join public.locations l on l.id=s.location_id and l.organization_id=s.organization_id
    left join public.organization_memberships m on m.organization_id=s.organization_id and m.user_id=s.performer_id
    left join public.performer_profiles profile on profile.id=s.performer_id
    where s.organization_id=p_organization and s.active
      and s.shift_date between p_source_start and p_source_start+6
      and (p_performer is null or s.performer_id=p_performer)
      and (p_location is null or s.location_id=p_location)
      and (v_role in ('owner','admin') or s.performer_id=auth.uid())
  ), classified as (
    select s.*, case
      when not s.location_active or not s.performer_active then 'inactive_scope'
      when s.target_date < (now() at time zone coalesce(nullif(s.timezone,''),'Europe/Samara'))::date then 'past_date'
      when exists (select 1 from public.staff_absences a where a.organization_id=p_organization
        and a.performer_id=s.performer_id and a.active and s.target_date between a.starts_on and a.ends_on) then 'absence'
      when exists (select 1 from public.staff_location_shifts t where t.active and t.performer_id=s.performer_id
        and t.shift_date=s.target_date and t.organization_id=p_organization and t.location_id=s.location_id
        and t.start_time=s.start_time and t.end_time=s.end_time
        and t.break_start is not distinct from s.break_start and t.break_end is not distinct from s.break_end) then 'existing'
      when exists (select 1 from public.staff_location_shifts t where t.active and t.performer_id=s.performer_id
        and t.shift_date=s.target_date and t.start_time<s.end_time and t.end_time>s.start_time) then 'overlap'
      else 'ready' end status
    from source_rows s
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'source_id',id,'source_updated_at',updated_at,'performer_id',performer_id,
    'performer_name',coalesce(performer_name,'Специалист'),'location_id',location_id,'location_name',location_name,
    'source_date',shift_date,'target_date',target_date,'start_time',start_time,'end_time',end_time,
    'break_start',break_start,'break_end',break_end,'status',status
  ) order by target_date,performer_id,start_time,id),'[]'::jsonb),count(*),
    count(*) filter(where status='ready'),count(*) filter(where status not in('ready','existing')),
    count(*) filter(where status='existing')
  into v_rows,v_count,v_ready,v_blocked,v_existing from classified;
  if v_count>500 then raise exception using errcode='54000',message='copy_week_limit'; end if;
  v_plan := jsonb_build_object('organization_id',p_organization,'actor_id',auth.uid(),
    'source_start',p_source_start,'target_start',p_target_start,'performer_id',p_performer,'location_id',p_location,
    'rows',v_rows,'source_count',v_count,'ready_count',v_ready,'blocked_count',v_blocked,
    'existing_count',v_existing,'can_copy',v_count>0 and v_ready>0 and v_blocked=0);
  -- This stamp detects changed previews; it never grants permission. Every
  -- commit recomputes roles, scope and conflicts under the shared v71 lock.
  return v_plan || jsonb_build_object('preview_token',md5(v_plan::text));
end $$;
revoke all on function public.minuta_shift_week_copy_plan_v195(uuid,date,date,uuid,uuid)
  from public,anon,authenticated,service_role;

create or replace function public.preview_minuta_staff_shift_week_copy(
  p_organization uuid,p_source_start date,p_target_start date,p_performer uuid default null,p_location uuid default null
) returns jsonb language sql security definer set search_path to '' as $$
  select public.minuta_shift_week_copy_plan_v195(p_organization,p_source_start,p_target_start,p_performer,p_location);
$$;
revoke all on function public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid) to authenticated;

create or replace function public.copy_minuta_staff_shift_week(
  p_organization uuid,p_source_start date,p_target_start date,p_performer uuid,p_location uuid,
  p_preview_token text,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text;
  v_fingerprint text;
  v_receipt public.staff_shift_week_copy_receipts%rowtype;
  v_plan jsonb;
  v_row jsonb;
  v_created uuid[] := '{}';
  v_id uuid;
  v_result jsonb;
begin
  v_role:=public.get_minuta_schedule_role(p_organization);
  if v_role not in ('owner','admin','specialist') then raise exception using errcode='42501',message='schedule_copy_denied'; end if;
  if p_request_id is null or p_preview_token is null then raise exception using errcode='22023',message='copy_preview_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text,7100));
  v_fingerprint:=md5(jsonb_build_array(p_organization,p_source_start,p_target_start,p_performer,p_location,p_preview_token)::text);
  select * into v_receipt from public.staff_shift_week_copy_receipts
    where organization_id=p_organization and request_id=p_request_id;
  if found then
    if v_receipt.actor_id is distinct from auth.uid() or v_receipt.request_fingerprint<>v_fingerprint then
      raise exception using errcode='22023',message='copy_request_mismatch';
    end if;
    return v_receipt.result || jsonb_build_object('replayed',true);
  end if;
  v_plan:=public.minuta_shift_week_copy_plan_v195(p_organization,p_source_start,p_target_start,p_performer,p_location);
  if v_plan->>'preview_token'<>p_preview_token then raise exception using errcode='40001',message='copy_preview_stale'; end if;
  if not (v_plan->>'can_copy')::boolean then raise exception using errcode='23P01',message='copy_week_not_ready'; end if;
  for v_row in select value from jsonb_array_elements(v_plan->'rows') where value->>'status'='ready'
  loop
    -- Delegate to the established writer: same authorization, absence,
    -- exclusion constraint, booking checks and audit semantics as one shift.
    v_id:=public.upsert_minuta_staff_shift(p_organization,null,(v_row->>'location_id')::uuid,
      (v_row->>'performer_id')::uuid,(v_row->>'target_date')::date,
      (v_row->>'start_time')::time,(v_row->>'end_time')::time,
      (v_row->>'break_start')::time,(v_row->>'break_end')::time,'');
    v_created:=array_append(v_created,v_id);
  end loop;
  v_result:=jsonb_build_object('organization_id',p_organization,'request_id',p_request_id,
    'source_start',p_source_start,'target_start',p_target_start,'created_count',cardinality(v_created),
    'existing_count',(v_plan->>'existing_count')::integer,'created_ids',to_jsonb(v_created),'replayed',false);
  insert into public.staff_shift_week_copy_receipts(organization_id,request_id,actor_id,request_fingerprint,result)
    values(p_organization,p_request_id,auth.uid(),v_fingerprint,v_result);
  perform public.write_minuta_schedule_audit(p_organization,'shift_week_copied',p_request_id,
    jsonb_build_object('source_start',p_source_start,'target_start',p_target_start,
      'created_count',cardinality(v_created),'existing_count',(v_plan->>'existing_count')::integer));
  return v_result;
end $$;
revoke all on function public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
reset role; do $$ begin perform pg_temp.copy195_preserved(); end $$; set role postgres;


-- Run after each installation, as the installing role on the isolated clone.
do $check$
declare
  helper oid := 'public.minuta_shift_week_copy_plan_v195(uuid,date,date,uuid,uuid)'::regprocedure;
  preview oid := 'public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid)'::regprocedure;
  writer oid := 'public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid)'::regprocedure;
  receipts oid := 'public.staff_shift_week_copy_receipts'::regclass;
begin
  if not exists (select from pg_class where oid=receipts and relrowsecurity and relowner=current_user::regrole)
    or exists (select from pg_policy where polrelid=receipts)
    or has_table_privilege('authenticated', receipts, 'select,insert,update,delete,truncate,references,trigger')
    or has_table_privilege('anon', receipts, 'select,insert,update,delete,truncate,references,trigger')
    or not has_table_privilege('service_role', receipts, 'select')
    or exists (select from pg_proc where oid in (helper,preview,writer)
      and (not prosecdef or proowner<>current_user::regrole
        or not coalesce('search_path=""'=any(proconfig),false)
        or has_function_privilege('anon',oid,'execute')
        or has_function_privilege('authenticated',oid,'execute')<>(oid<>helper)))
  then raise exception 'copy_week_acl_mismatch'; end if;
end $check$;

create temp table receipt_identity as select 'public.staff_shift_week_copy_receipts'::regclass::oid as id;
begin;
-- Operational rollback removes the additive RPCs only. Preserve receipts,
-- created shifts and audit history; never delete somebody's live schedule.
drop function if exists public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid);
drop function if exists public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid);
drop function if exists public.minuta_shift_week_copy_plan_v195(uuid,date,date,uuid,uuid);
notify pgrst,'reload schema';
commit;
reset role; do $$ begin perform pg_temp.copy195_preserved(); end $$; set role postgres;


do $rolled$
begin
  if exists (select from pg_proc where pronamespace='public'::regnamespace
    and proname in ('copy_minuta_staff_shift_week','preview_minuta_staff_shift_week_copy','minuta_shift_week_copy_plan_v195'))
    or exists (select from public.staff_shift_week_copy_receipts)
    or exists (table schedule_counts except table before_copy)
  then raise exception 'copy_week_rollback_failed'; end if;
end $rolled$;
begin;
set local search_path = public, extensions, pg_catalog;

-- Additive only: no existing schedules, absences, bookings or settings change.
do $$ begin
  if to_regprocedure('public.get_minuta_schedule_role(uuid)') is null
     or to_regprocedure('public.upsert_minuta_staff_shift(uuid,uuid,uuid,uuid,date,time without time zone,time without time zone,time without time zone,time without time zone,text)') is null then
    raise exception using errcode='P0001', message='v195_requires_v71';
  end if;
end $$;

create table if not exists public.staff_shift_week_copy_receipts (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  request_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  request_fingerprint text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, request_id)
);
alter table public.staff_shift_week_copy_receipts enable row level security;
revoke all on public.staff_shift_week_copy_receipts from public, anon, authenticated;
grant all on public.staff_shift_week_copy_receipts to service_role;

create or replace function public.minuta_shift_week_copy_plan_v195(
  p_organization uuid, p_source_start date, p_target_start date,
  p_performer uuid default null, p_location uuid default null
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text;
  v_rows jsonb;
  v_count integer;
  v_ready integer;
  v_blocked integer;
  v_existing integer;
  v_plan jsonb;
begin
  v_role := public.get_minuta_schedule_role(p_organization);
  if v_role not in ('owner','admin','specialist') then
    raise exception using errcode='42501', message='schedule_copy_denied';
  end if;
  if p_source_start is null or p_target_start is null
     or p_target_start <= p_source_start
     or (p_target_start - p_source_start) % 7 <> 0
     or p_target_start - p_source_start > 366 then
    raise exception using errcode='22023', message='invalid_copy_week_dates';
  end if;
  if v_role='specialist' and p_performer is not null and p_performer<>auth.uid() then
    raise exception using errcode='42501', message='foreign_performer_denied';
  end if;
  if p_performer is not null and not exists (
    select 1 from public.organization_memberships where organization_id=p_organization
      and user_id=p_performer and active and is_bookable
  ) then raise exception using errcode='42501', message='foreign_schedule_scope'; end if;
  if p_location is not null and not exists (
    select 1 from public.locations where id=p_location and organization_id=p_organization and active
  ) then raise exception using errcode='42501', message='foreign_schedule_scope'; end if;

  -- Same serialization key used by v71 shifts, absences and booking writes.
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text,7100));
  with source_rows as (
    select s.*, s.shift_date+(p_target_start-p_source_start) target_date,
      l.name location_name, l.active location_active, l.timezone,
      profile.display_name performer_name,
      coalesce(m.active and m.is_bookable,false) performer_active
    from public.staff_location_shifts s
    join public.locations l on l.id=s.location_id and l.organization_id=s.organization_id
    left join public.organization_memberships m on m.organization_id=s.organization_id and m.user_id=s.performer_id
    left join public.performer_profiles profile on profile.id=s.performer_id
    where s.organization_id=p_organization and s.active
      and s.shift_date between p_source_start and p_source_start+6
      and (p_performer is null or s.performer_id=p_performer)
      and (p_location is null or s.location_id=p_location)
      and (v_role in ('owner','admin') or s.performer_id=auth.uid())
  ), classified as (
    select s.*, case
      when not s.location_active or not s.performer_active then 'inactive_scope'
      when s.target_date < (now() at time zone coalesce(nullif(s.timezone,''),'Europe/Samara'))::date then 'past_date'
      when exists (select 1 from public.staff_absences a where a.organization_id=p_organization
        and a.performer_id=s.performer_id and a.active and s.target_date between a.starts_on and a.ends_on) then 'absence'
      when exists (select 1 from public.staff_location_shifts t where t.active and t.performer_id=s.performer_id
        and t.shift_date=s.target_date and t.organization_id=p_organization and t.location_id=s.location_id
        and t.start_time=s.start_time and t.end_time=s.end_time
        and t.break_start is not distinct from s.break_start and t.break_end is not distinct from s.break_end) then 'existing'
      when exists (select 1 from public.staff_location_shifts t where t.active and t.performer_id=s.performer_id
        and t.shift_date=s.target_date and t.start_time<s.end_time and t.end_time>s.start_time) then 'overlap'
      else 'ready' end status
    from source_rows s
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'source_id',id,'source_updated_at',updated_at,'performer_id',performer_id,
    'performer_name',coalesce(performer_name,'Специалист'),'location_id',location_id,'location_name',location_name,
    'source_date',shift_date,'target_date',target_date,'start_time',start_time,'end_time',end_time,
    'break_start',break_start,'break_end',break_end,'status',status
  ) order by target_date,performer_id,start_time,id),'[]'::jsonb),count(*),
    count(*) filter(where status='ready'),count(*) filter(where status not in('ready','existing')),
    count(*) filter(where status='existing')
  into v_rows,v_count,v_ready,v_blocked,v_existing from classified;
  if v_count>500 then raise exception using errcode='54000',message='copy_week_limit'; end if;
  v_plan := jsonb_build_object('organization_id',p_organization,'actor_id',auth.uid(),
    'source_start',p_source_start,'target_start',p_target_start,'performer_id',p_performer,'location_id',p_location,
    'rows',v_rows,'source_count',v_count,'ready_count',v_ready,'blocked_count',v_blocked,
    'existing_count',v_existing,'can_copy',v_count>0 and v_ready>0 and v_blocked=0);
  -- This stamp detects changed previews; it never grants permission. Every
  -- commit recomputes roles, scope and conflicts under the shared v71 lock.
  return v_plan || jsonb_build_object('preview_token',md5(v_plan::text));
end $$;
revoke all on function public.minuta_shift_week_copy_plan_v195(uuid,date,date,uuid,uuid)
  from public,anon,authenticated,service_role;

create or replace function public.preview_minuta_staff_shift_week_copy(
  p_organization uuid,p_source_start date,p_target_start date,p_performer uuid default null,p_location uuid default null
) returns jsonb language sql security definer set search_path to '' as $$
  select public.minuta_shift_week_copy_plan_v195(p_organization,p_source_start,p_target_start,p_performer,p_location);
$$;
revoke all on function public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid) to authenticated;

create or replace function public.copy_minuta_staff_shift_week(
  p_organization uuid,p_source_start date,p_target_start date,p_performer uuid,p_location uuid,
  p_preview_token text,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text;
  v_fingerprint text;
  v_receipt public.staff_shift_week_copy_receipts%rowtype;
  v_plan jsonb;
  v_row jsonb;
  v_created uuid[] := '{}';
  v_id uuid;
  v_result jsonb;
begin
  v_role:=public.get_minuta_schedule_role(p_organization);
  if v_role not in ('owner','admin','specialist') then raise exception using errcode='42501',message='schedule_copy_denied'; end if;
  if p_request_id is null or p_preview_token is null then raise exception using errcode='22023',message='copy_preview_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text,7100));
  v_fingerprint:=md5(jsonb_build_array(p_organization,p_source_start,p_target_start,p_performer,p_location,p_preview_token)::text);
  select * into v_receipt from public.staff_shift_week_copy_receipts
    where organization_id=p_organization and request_id=p_request_id;
  if found then
    if v_receipt.actor_id is distinct from auth.uid() or v_receipt.request_fingerprint<>v_fingerprint then
      raise exception using errcode='22023',message='copy_request_mismatch';
    end if;
    return v_receipt.result || jsonb_build_object('replayed',true);
  end if;
  v_plan:=public.minuta_shift_week_copy_plan_v195(p_organization,p_source_start,p_target_start,p_performer,p_location);
  if v_plan->>'preview_token'<>p_preview_token then raise exception using errcode='40001',message='copy_preview_stale'; end if;
  if not (v_plan->>'can_copy')::boolean then raise exception using errcode='23P01',message='copy_week_not_ready'; end if;
  for v_row in select value from jsonb_array_elements(v_plan->'rows') where value->>'status'='ready'
  loop
    -- Delegate to the established writer: same authorization, absence,
    -- exclusion constraint, booking checks and audit semantics as one shift.
    v_id:=public.upsert_minuta_staff_shift(p_organization,null,(v_row->>'location_id')::uuid,
      (v_row->>'performer_id')::uuid,(v_row->>'target_date')::date,
      (v_row->>'start_time')::time,(v_row->>'end_time')::time,
      (v_row->>'break_start')::time,(v_row->>'break_end')::time,'');
    v_created:=array_append(v_created,v_id);
  end loop;
  v_result:=jsonb_build_object('organization_id',p_organization,'request_id',p_request_id,
    'source_start',p_source_start,'target_start',p_target_start,'created_count',cardinality(v_created),
    'existing_count',(v_plan->>'existing_count')::integer,'created_ids',to_jsonb(v_created),'replayed',false);
  insert into public.staff_shift_week_copy_receipts(organization_id,request_id,actor_id,request_fingerprint,result)
    values(p_organization,p_request_id,auth.uid(),v_fingerprint,v_result);
  perform public.write_minuta_schedule_audit(p_organization,'shift_week_copied',p_request_id,
    jsonb_build_object('source_start',p_source_start,'target_start',p_target_start,
      'created_count',cardinality(v_created),'existing_count',(v_plan->>'existing_count')::integer));
  return v_result;
end $$;
revoke all on function public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
reset role; do $$ begin perform pg_temp.copy195_preserved(); end $$; set role postgres;


-- Run after each installation, as the installing role on the isolated clone.
do $check$
declare
  helper oid := 'public.minuta_shift_week_copy_plan_v195(uuid,date,date,uuid,uuid)'::regprocedure;
  preview oid := 'public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid)'::regprocedure;
  writer oid := 'public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid)'::regprocedure;
  receipts oid := 'public.staff_shift_week_copy_receipts'::regclass;
begin
  if not exists (select from pg_class where oid=receipts and relrowsecurity and relowner=current_user::regrole)
    or exists (select from pg_policy where polrelid=receipts)
    or has_table_privilege('authenticated', receipts, 'select,insert,update,delete,truncate,references,trigger')
    or has_table_privilege('anon', receipts, 'select,insert,update,delete,truncate,references,trigger')
    or not has_table_privilege('service_role', receipts, 'select')
    or exists (select from pg_proc where oid in (helper,preview,writer)
      and (not prosecdef or proowner<>current_user::regrole
        or not coalesce('search_path=""'=any(proconfig),false)
        or has_function_privilege('anon',oid,'execute')
        or has_function_privilege('authenticated',oid,'execute')<>(oid<>helper)))
  then raise exception 'copy_week_acl_mismatch'; end if;
end $check$;

do $reapplied$
begin
  if (select id from receipt_identity)<>'public.staff_shift_week_copy_receipts'::regclass::oid
    or exists (select from public.staff_shift_week_copy_receipts)
    or exists (table schedule_counts except table before_copy)
  then raise exception 'copy_week_reapply_failed'; end if;
end $reapplied$;

set role postgres;
-- Run after COPY195 rehearsal, via psql -X -qAt -v ON_ERROR_STOP=1 on the disposable clone only.
begin;
set local search_path=pg_catalog,public,extensions;
set local statement_timeout='45s';
do $exercise$
declare
  org uuid:=gen_random_uuid(); other_org uuid:=gen_random_uuid();
  loc uuid:=gen_random_uuid(); remote_loc uuid:=gen_random_uuid();
  boss uuid:=gen_random_uuid(); mgr uuid:=gen_random_uuid(); worker uuid:=gen_random_uuid();
  peer uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); actor uuid;
  src date:=date '2099-10-05'; dst date; req uuid:=gen_random_uuid();
  p jsonb; r jsonb; again jsonb; tok text; amount int;
begin
  if session_user<>'supabase_admin' or current_database()<>'eldion_rehearsal' or current_user<>'postgres'
    or current_setting('cron.launch_active_jobs')<>'off'
    or current_setting('max_worker_processes')<>'0' or inet_client_addr() is not null
    or exists(table public.staff_shift_week_copy_receipts)
  then raise exception 'behavior_scope'; end if;
  -- Only the synthetic auth bootstrap skips account provisioning. All public writes run normally.
  set local role supabase_admin;
  if current_user<>'supabase_admin' then raise exception 'fixture_role_supabase_admin'; end if;
  set local session_replication_role=replica;
  insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
  select u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
    u::text||'@example.invalid',now(),'{}','{}',now(),now() from unnest(array[boss,mgr,worker,peer,outsider]) u;
  set local session_replication_role=origin;
  set local role postgres;
  if current_user<>'postgres' then raise exception 'fixture_role_postgres'; end if;
  insert into public.performer_profiles(id,display_name) values(worker,'Copy fixture one'),(peer,'Copy fixture two');
  insert into public.organizations(id,name,created_by) values(org,'Copy fixture',boss),(other_org,'Other fixture',outsider);
  insert into public.locations(id,organization_id,name,active) values(loc,org,'Fixture',true),(remote_loc,other_org,'Other',true);
  insert into public.organization_memberships(organization_id,user_id,role,active,is_bookable)
    values(org,boss,'owner',true,false),(org,mgr,'admin',true,false),(org,worker,'specialist',true,true),
          (org,peer,'specialist',true,true),(other_org,outsider,'owner',true,false);
  perform set_config('fixture195.org',org::text,true);
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',boss,'role','authenticated')::text,true);
  set local role authenticated;
  if current_user<>'authenticated' then raise exception 'fixture_role_authenticated'; end if;
  perform public.upsert_minuta_staff_shift(org,null,loc,worker,src,'10:00','18:00','14:00','15:00','private');
  perform public.upsert_minuta_staff_shift(org,null,loc,peer,src+1,'09:00','17:00');
  perform public.upsert_minuta_staff_shift(org,null,loc,peer,src+29,'12:00','14:00');
  p:=public.preview_minuta_staff_shift_week_copy(org,src,src+28,null,loc);
  if (p->>'blocked_count')::int is distinct from 1 or (p->>'ready_count')::int is distinct from 1
    or p->>'can_copy' is distinct from 'false' or not (p->'rows' @> '[{"status":"overlap"}]'::jsonb)
  then raise exception 'conflict_preview'; end if;
  begin
    perform public.copy_minuta_staff_shift_week(org,src,src+28,null,loc,p->>'preview_token',gen_random_uuid());
    raise exception 'conflict_allowed';
  exception when exclusion_violation then if sqlerrm<>'copy_week_not_ready' then raise; end if; end;
  set local role postgres;
  if current_user<>'postgres' then raise exception 'fixture_role_postgres'; end if;
  if (select count(*) from public.staff_location_shifts where organization_id=org)<>3
    or exists(select from public.staff_shift_week_copy_receipts where organization_id=org)
    or exists(select from public.staff_schedule_audit_log where organization_id=org and action='shift_week_copied')
  then raise exception 'partial_batch'; end if;
  foreach actor in array array[boss,mgr,worker,outsider] loop
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    set local role authenticated;
    if current_user<>'authenticated' then raise exception 'fixture_role_authenticated'; end if;
    if actor=outsider then
      begin
        perform public.preview_minuta_staff_shift_week_copy(org,src,src+7,null,loc);
        raise exception 'foreign_preview';
      exception when insufficient_privilege then if sqlerrm<>'organization_access_denied' then raise; end if; end;
      begin
        perform public.copy_minuta_staff_shift_week(org,src,src+7,null,loc,tok,req);
        raise exception 'foreign_replay';
      exception when insufficient_privilege then if sqlerrm<>'organization_access_denied' then raise; end if; end;
      set local role postgres;
      if current_user<>'postgres' then raise exception 'fixture_role_postgres'; end if;
      continue;
    end if;
    dst:=src+case when actor=boss then 7 when actor=mgr then 14 else 21 end;
    amount:=case when actor=worker then 1 else 2 end;
    if actor=worker then
      begin
        perform public.preview_minuta_staff_shift_week_copy(org,src,dst,peer,loc);
        raise exception 'foreign_worker';
      exception when insufficient_privilege then if sqlerrm<>'foreign_performer_denied' then raise; end if; end;
      begin
        perform public.copy_minuta_staff_shift_week(org,src,dst,peer,loc,tok,gen_random_uuid());
        raise exception 'foreign_write';
      exception when insufficient_privilege then if sqlerrm<>'foreign_performer_denied' then raise; end if; end;
    end if;
    begin
      perform public.preview_minuta_staff_shift_week_copy(org,src,dst,null,remote_loc);
      raise exception 'foreign_location';
    exception when insufficient_privilege then if sqlerrm<>'foreign_schedule_scope' then raise; end if; end;
    p:=public.preview_minuta_staff_shift_week_copy(org,src,dst,null,loc);
    if (p->>'ready_count')::int is distinct from amount or (p->>'source_count')::int is distinct from amount
      or p->>'can_copy' is distinct from 'true' then raise exception 'role_preview'; end if;
    r:=public.copy_minuta_staff_shift_week(org,src,dst,null,loc,p->>'preview_token',case when actor=boss then req else gen_random_uuid() end);
    if (r->>'created_count')::int is distinct from amount or r->>'replayed' is distinct from 'false' then raise exception 'role_writer'; end if;
    if actor=boss then
      tok:=p->>'preview_token';
      again:=public.copy_minuta_staff_shift_week(org,src,dst,null,loc,tok,req);
      if again is distinct from (r||'{"replayed":true}'::jsonb) then raise exception 'bad_replay'; end if;
      begin
        perform public.copy_minuta_staff_shift_week(org,src,dst+7,null,loc,tok,req);
        raise exception 'changed_request';
      exception when invalid_parameter_value then if sqlerrm<>'copy_request_mismatch' then raise; end if; end;
    end if;
    set local role postgres;
    if current_user<>'postgres' then raise exception 'fixture_role_postgres'; end if;
    if (select count(*) from public.staff_location_shifts where organization_id=org and location_id=loc and created_by=actor
      and shift_date between dst and dst+6 and note='' and
        ((performer_id=worker and shift_date=dst and start_time='10:00' and end_time='18:00' and break_start='14:00' and break_end='15:00')
        or (actor<>worker and performer_id=peer and shift_date=dst+1 and start_time='09:00' and end_time='17:00')))<>amount
      or (select count(*) from public.staff_shift_week_copy_receipts where organization_id=org and actor_id=actor and result=r)<>1
      or (select count(*) from public.staff_schedule_audit_log where organization_id=org and actor_id=actor and action='shift_week_copied' and subject_id=(r->>'request_id')::uuid)<>1
    then raise exception 'writer_effect'; end if;
  end loop;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',boss,'role','authenticated')::text,true);
  perform set_config('fixture195.token',tok,true);
  perform set_config('fixture195.loc',loc::text,true);
  perform set_config('fixture195.req',req::text,true);
end $exercise$;
create temp view fixture195_state as
 select (select jsonb_agg(s order by id) from public.staff_location_shifts s where organization_id=current_setting('fixture195.org')::uuid) shifts,
 (select jsonb_agg(r order by request_id) from public.staff_shift_week_copy_receipts r where organization_id=current_setting('fixture195.org')::uuid) receipts,
 (select jsonb_agg(a order by id) from public.staff_schedule_audit_log a where organization_id=current_setting('fixture195.org')::uuid) audit;
create temp table fixture195_saved as table fixture195_state;
-- ROLLBACK_BODY
-- Operational rollback removes the additive RPCs only. Preserve receipts,
-- created shifts and audit history; never delete somebody's live schedule.
drop function if exists public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid);
drop function if exists public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid);
drop function if exists public.minuta_shift_week_copy_plan_v195(uuid,date,date,uuid,uuid);
notify pgrst,'reload schema';

do $check_drop$
begin
  if current_user<>'postgres' or exists(select from pg_proc where pronamespace='public'::regnamespace and proname in
      ('copy_minuta_staff_shift_week','preview_minuta_staff_shift_week_copy','minuta_shift_week_copy_plan_v195'))
     or not exists(select from fixture195_saved where jsonb_array_length(shifts)=8 and jsonb_array_length(receipts)=3 and jsonb_array_length(audit)>=11)
     or exists(table fixture195_saved except table fixture195_state)
  then raise exception 'operational_rollback'; end if;
end $check_drop$;
-- REAPPLY_BODY
set local search_path = public, extensions, pg_catalog;

-- Additive only: no existing schedules, absences, bookings or settings change.
do $$ begin
  if to_regprocedure('public.get_minuta_schedule_role(uuid)') is null
     or to_regprocedure('public.upsert_minuta_staff_shift(uuid,uuid,uuid,uuid,date,time without time zone,time without time zone,time without time zone,time without time zone,text)') is null then
    raise exception using errcode='P0001', message='v195_requires_v71';
  end if;
end $$;

create table if not exists public.staff_shift_week_copy_receipts (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  request_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  request_fingerprint text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, request_id)
);
alter table public.staff_shift_week_copy_receipts enable row level security;
revoke all on public.staff_shift_week_copy_receipts from public, anon, authenticated;
grant all on public.staff_shift_week_copy_receipts to service_role;

create or replace function public.minuta_shift_week_copy_plan_v195(
  p_organization uuid, p_source_start date, p_target_start date,
  p_performer uuid default null, p_location uuid default null
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text;
  v_rows jsonb;
  v_count integer;
  v_ready integer;
  v_blocked integer;
  v_existing integer;
  v_plan jsonb;
begin
  v_role := public.get_minuta_schedule_role(p_organization);
  if v_role not in ('owner','admin','specialist') then
    raise exception using errcode='42501', message='schedule_copy_denied';
  end if;
  if p_source_start is null or p_target_start is null
     or p_target_start <= p_source_start
     or (p_target_start - p_source_start) % 7 <> 0
     or p_target_start - p_source_start > 366 then
    raise exception using errcode='22023', message='invalid_copy_week_dates';
  end if;
  if v_role='specialist' and p_performer is not null and p_performer<>auth.uid() then
    raise exception using errcode='42501', message='foreign_performer_denied';
  end if;
  if p_performer is not null and not exists (
    select 1 from public.organization_memberships where organization_id=p_organization
      and user_id=p_performer and active and is_bookable
  ) then raise exception using errcode='42501', message='foreign_schedule_scope'; end if;
  if p_location is not null and not exists (
    select 1 from public.locations where id=p_location and organization_id=p_organization and active
  ) then raise exception using errcode='42501', message='foreign_schedule_scope'; end if;

  -- Same serialization key used by v71 shifts, absences and booking writes.
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text,7100));
  with source_rows as (
    select s.*, s.shift_date+(p_target_start-p_source_start) target_date,
      l.name location_name, l.active location_active, l.timezone,
      profile.display_name performer_name,
      coalesce(m.active and m.is_bookable,false) performer_active
    from public.staff_location_shifts s
    join public.locations l on l.id=s.location_id and l.organization_id=s.organization_id
    left join public.organization_memberships m on m.organization_id=s.organization_id and m.user_id=s.performer_id
    left join public.performer_profiles profile on profile.id=s.performer_id
    where s.organization_id=p_organization and s.active
      and s.shift_date between p_source_start and p_source_start+6
      and (p_performer is null or s.performer_id=p_performer)
      and (p_location is null or s.location_id=p_location)
      and (v_role in ('owner','admin') or s.performer_id=auth.uid())
  ), classified as (
    select s.*, case
      when not s.location_active or not s.performer_active then 'inactive_scope'
      when s.target_date < (now() at time zone coalesce(nullif(s.timezone,''),'Europe/Samara'))::date then 'past_date'
      when exists (select 1 from public.staff_absences a where a.organization_id=p_organization
        and a.performer_id=s.performer_id and a.active and s.target_date between a.starts_on and a.ends_on) then 'absence'
      when exists (select 1 from public.staff_location_shifts t where t.active and t.performer_id=s.performer_id
        and t.shift_date=s.target_date and t.organization_id=p_organization and t.location_id=s.location_id
        and t.start_time=s.start_time and t.end_time=s.end_time
        and t.break_start is not distinct from s.break_start and t.break_end is not distinct from s.break_end) then 'existing'
      when exists (select 1 from public.staff_location_shifts t where t.active and t.performer_id=s.performer_id
        and t.shift_date=s.target_date and t.start_time<s.end_time and t.end_time>s.start_time) then 'overlap'
      else 'ready' end status
    from source_rows s
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'source_id',id,'source_updated_at',updated_at,'performer_id',performer_id,
    'performer_name',coalesce(performer_name,'Специалист'),'location_id',location_id,'location_name',location_name,
    'source_date',shift_date,'target_date',target_date,'start_time',start_time,'end_time',end_time,
    'break_start',break_start,'break_end',break_end,'status',status
  ) order by target_date,performer_id,start_time,id),'[]'::jsonb),count(*),
    count(*) filter(where status='ready'),count(*) filter(where status not in('ready','existing')),
    count(*) filter(where status='existing')
  into v_rows,v_count,v_ready,v_blocked,v_existing from classified;
  if v_count>500 then raise exception using errcode='54000',message='copy_week_limit'; end if;
  v_plan := jsonb_build_object('organization_id',p_organization,'actor_id',auth.uid(),
    'source_start',p_source_start,'target_start',p_target_start,'performer_id',p_performer,'location_id',p_location,
    'rows',v_rows,'source_count',v_count,'ready_count',v_ready,'blocked_count',v_blocked,
    'existing_count',v_existing,'can_copy',v_count>0 and v_ready>0 and v_blocked=0);
  -- This stamp detects changed previews; it never grants permission. Every
  -- commit recomputes roles, scope and conflicts under the shared v71 lock.
  return v_plan || jsonb_build_object('preview_token',md5(v_plan::text));
end $$;
revoke all on function public.minuta_shift_week_copy_plan_v195(uuid,date,date,uuid,uuid)
  from public,anon,authenticated,service_role;

create or replace function public.preview_minuta_staff_shift_week_copy(
  p_organization uuid,p_source_start date,p_target_start date,p_performer uuid default null,p_location uuid default null
) returns jsonb language sql security definer set search_path to '' as $$
  select public.minuta_shift_week_copy_plan_v195(p_organization,p_source_start,p_target_start,p_performer,p_location);
$$;
revoke all on function public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid) to authenticated;

create or replace function public.copy_minuta_staff_shift_week(
  p_organization uuid,p_source_start date,p_target_start date,p_performer uuid,p_location uuid,
  p_preview_token text,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_role text;
  v_fingerprint text;
  v_receipt public.staff_shift_week_copy_receipts%rowtype;
  v_plan jsonb;
  v_row jsonb;
  v_created uuid[] := '{}';
  v_id uuid;
  v_result jsonb;
begin
  v_role:=public.get_minuta_schedule_role(p_organization);
  if v_role not in ('owner','admin','specialist') then raise exception using errcode='42501',message='schedule_copy_denied'; end if;
  if p_request_id is null or p_preview_token is null then raise exception using errcode='22023',message='copy_preview_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_organization::text,7100));
  v_fingerprint:=md5(jsonb_build_array(p_organization,p_source_start,p_target_start,p_performer,p_location,p_preview_token)::text);
  select * into v_receipt from public.staff_shift_week_copy_receipts
    where organization_id=p_organization and request_id=p_request_id;
  if found then
    if v_receipt.actor_id is distinct from auth.uid() or v_receipt.request_fingerprint<>v_fingerprint then
      raise exception using errcode='22023',message='copy_request_mismatch';
    end if;
    return v_receipt.result || jsonb_build_object('replayed',true);
  end if;
  v_plan:=public.minuta_shift_week_copy_plan_v195(p_organization,p_source_start,p_target_start,p_performer,p_location);
  if v_plan->>'preview_token'<>p_preview_token then raise exception using errcode='40001',message='copy_preview_stale'; end if;
  if not (v_plan->>'can_copy')::boolean then raise exception using errcode='23P01',message='copy_week_not_ready'; end if;
  for v_row in select value from jsonb_array_elements(v_plan->'rows') where value->>'status'='ready'
  loop
    -- Delegate to the established writer: same authorization, absence,
    -- exclusion constraint, booking checks and audit semantics as one shift.
    v_id:=public.upsert_minuta_staff_shift(p_organization,null,(v_row->>'location_id')::uuid,
      (v_row->>'performer_id')::uuid,(v_row->>'target_date')::date,
      (v_row->>'start_time')::time,(v_row->>'end_time')::time,
      (v_row->>'break_start')::time,(v_row->>'break_end')::time,'');
    v_created:=array_append(v_created,v_id);
  end loop;
  v_result:=jsonb_build_object('organization_id',p_organization,'request_id',p_request_id,
    'source_start',p_source_start,'target_start',p_target_start,'created_count',cardinality(v_created),
    'existing_count',(v_plan->>'existing_count')::integer,'created_ids',to_jsonb(v_created),'replayed',false);
  insert into public.staff_shift_week_copy_receipts(organization_id,request_id,actor_id,request_fingerprint,result)
    values(p_organization,p_request_id,auth.uid(),v_fingerprint,v_result);
  perform public.write_minuta_schedule_audit(p_organization,'shift_week_copied',p_request_id,
    jsonb_build_object('source_start',p_source_start,'target_start',p_target_start,
      'created_count',cardinality(v_created),'existing_count',(v_plan->>'existing_count')::integer));
  return v_result;
end $$;
revoke all on function public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid) to authenticated;
notify pgrst,'reload schema';

do $check_retry$
declare
  req uuid:=current_setting('fixture195.req')::uuid;
  org uuid:=current_setting('fixture195.org')::uuid;
  expected jsonb; actual jsonb;
begin
  select result||'{"replayed":true}'::jsonb into strict expected from public.staff_shift_week_copy_receipts where organization_id=org and request_id=req;
  set local role authenticated;
  if current_user<>'authenticated' then raise exception 'fixture_role_authenticated'; end if;
  actual:=public.copy_minuta_staff_shift_week(org,'2099-10-05','2099-10-12',null,current_setting('fixture195.loc')::uuid,current_setting('fixture195.token'),req);
  set local role postgres;
  if current_user<>'postgres' then raise exception 'fixture_role_postgres'; end if;
  if current_user<>'postgres' or actual is distinct from expected or exists(table fixture195_saved except table fixture195_state) then raise exception 'post_reapply_retry'; end if;
end $check_retry$;
rollback;

reset role; do $$ begin perform pg_temp.copy195_preserved(); end $$;
COPY195_SQL
test "$(sha256sum "$private/copy195.sql" | cut -d' ' -f1)" = 978124f41095f7fc6346a0469ae8217394f7c3804bd79aa8f6cc03b178adcd21
env -i PATH="$PATH" HOME="$private" python3 -I -S -B - "$copy195_id" "$private/copy195.sql" <<'COPY195_EXEC'
import pathlib,re,subprocess,sys
cid,path=sys.argv[1:];assert re.fullmatch('[0-9a-f]{64}',cid)
args=['docker','--host','unix:///var/run/docker.sock','exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-U','supabase_admin','-d','eldion_rehearsal','-f','-']
try:r=subprocess.run(args,input=pathlib.Path(path).read_bytes(),capture_output=True,timeout=900)
except subprocess.TimeoutExpired:raise SystemExit('COPY195_DIAGNOSTIC timeout')
if r.returncode:
 lines=re.findall(rb'psql:[^:\r\n]+:(\d+):',r.stderr)
 states=re.findall(rb'(?:ERROR|FATAL):[ \t]+([0-9A-Z]{5})(?:[ \r\n]|$)',r.stderr)
 print('COPY195_DIAGNOSTIC rc='+str(r.returncode)+' line='+(lines[-1].decode() if lines else 'unknown')+' state='+(states[-1].decode() if states else 'unknown'),file=sys.stderr)
 raise SystemExit(1)
if r.stdout.strip():raise SystemExit('COPY195_DIAGNOSTIC unexpected_stdout')
COPY195_EXEC
echo "COPY195_REHEARSAL_OK head=afa9ce1afbf13829656175ba4f7b6e268422cd88 sql=978124f41095f7fc6346a0469ae8217394f7c3804bd79aa8f6cc03b178adcd21 run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
COPY195_CHECK
test -f "$RUNNER_TEMP/sealed/SHA256SUMS"
test "$(wc -l < "$RUNNER_TEMP/sealed/SHA256SUMS")" = 4
(cd "$RUNNER_TEMP/sealed" && sha256sum --strict -c SHA256SUMS >/dev/null)
bash -n "$check"
rc=0
BACKUP_ENCRYPTION_PASSWORD="$copy195_backup" bash "$check" || rc=$?
unset copy195_backup
remaining_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\$")" || exit 1
test -z "$remaining_ids"
if test -s "$id_file"; then
  checked_ids=0
  while IFS= read -r saved_id; do
    [[ "$saved_id" =~ ^[0-9a-f]{64}$ ]] || exit 1
    remaining_exact="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "id=$saved_id")" || exit 1
    test -z "$remaining_exact" || exit 1
    checked_ids=$((checked_ids+1))
  done < "$id_file"
  test "$checked_ids" -gt 0
  echo "COPY195_CLEANUP_VERIFIED run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT ids=$checked_ids"
else
  echo 'COPY195_CLEANUP_NAME_ONLY no identity receipt' >&2
  test "$rc" != 0 || exit 1
fi
test "$rc" = 0
echo "COPY195_TEARDOWN_OK run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
