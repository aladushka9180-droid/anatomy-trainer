set -euo pipefail
umask 077
[[ "$#" = 0 || ( "$#" = 1 && "$1" = --metadata-only ) ]] || exit 1
if test -n "${BACKUP_ENCRYPTION_PASSWORD-}"; then
  hist119_backup="$BACKUP_ENCRYPTION_PASSWORD"
  export -n hist119_backup
  unset BACKUP_ENCRYPTION_PASSWORD
fi
test -n "${HIST119_METADATA_TOKEN-}"
hist119_metadata="$HIST119_METADATA_TOKEN"
export -n hist119_metadata
unset HIST119_METADATA_TOKEN
expected_parent=4af991a62e3679315df2fc244666b683b7a0d297
hist119_head=441576a87b21479b3133c867f996f42054154879
test "$GITHUB_REPOSITORY" = aladushka9180-droid/anatomy-trainer
test "$GITHUB_REF" = refs/heads/main
test "$GITHUB_RUN_ATTEMPT" = 1
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
parents="$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')"
test "$parents" = "$expected_parent"
test -z "${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${PGHOST+x}${PGSERVICE+x}${PGPASSWORD+x}"

# Read only public GitHub metadata. No database credentials are used here.
HIST119_METADATA_TOKEN="$hist119_metadata" python3 -I -S -B - "$GITHUB_SHA" "$hist119_head" <<'HIST119_REFS'
import json, os, sys, urllib.error, urllib.request
base='https://api.github.com/repos/aladushka9180-droid/anatomy-trainer/'
token=os.environ.pop('HIST119_METADATA_TOKEN','')
if not token: raise SystemExit('HIST119_METADATA_TOKEN_MISSING')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None
opener=urllib.request.build_opener(NoRedirect)
def read(path):
    if path not in ('git/ref/heads/main','pulls/119'): raise SystemExit('HIST119_METADATA_PATH')
    req=urllib.request.Request(base+path,headers={'Accept':'application/vnd.github+json','User-Agent':'Eldion-hist119-rehearsal','Authorization':'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'})
    try:
        with opener.open(req,timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise SystemExit('HIST119_METADATA_HTTP_'+str(error.code)) from None
    except (OSError,ValueError):
        raise SystemExit('HIST119_METADATA_UNAVAILABLE') from None
assert read('git/ref/heads/main')['object']['sha']==sys.argv[1], 'main changed'
pr=read('pulls/119')
assert pr['state']=='open' and pr['head']['sha']==sys.argv[2] and not pr['merged'], 'PR119 changed'
assert pr['base']['ref']=='main', 'PR119 target branch changed'
assert pr['base']['repo']['full_name']=='aladushka9180-droid/anatomy-trainer', 'PR119 base repository changed'
assert pr['head']['repo']['full_name']=='aladushka9180-droid/anatomy-trainer', 'PR119 head repository changed'
HIST119_REFS
unset hist119_metadata
if test "${1-}" = --metadata-only; then
  unset hist119_backup
  echo "HIST119_METADATA_OK run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
  exit 0
fi
test -n "${hist119_backup-}"
db="eldion-verify-access-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
initial_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\$")" || exit 1
test -z "$initial_ids"
git fetch --no-tags --depth=1 origin "$expected_parent" "$hist119_head" >/dev/null 2>&1
test "$(git diff --name-only "$expected_parent" HEAD)" = "$(printf '%s\n' .github/scripts/eldion-hist119-v3-rehearsal.sh .github/workflows/eldion-full-recovery-check.yml)"
test "$(git rev-parse "$expected_parent:.github/workflows/eldion-full-recovery-check.yml")" = b4764228e81f7ff89d691ccc825bd185866367e8


check="$RUNNER_TEMP/hist119-check-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.sh"
id_file="$RUNNER_TEMP/hist119-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"
owner="$RUNNER_TEMP/hist119-owner-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.py"
test ! -e "$owner"
test ! -e "$check"; test ! -e "$id_file"
cleanup_source(){ unset hist119_backup; rm -f -- "$check" "$id_file" "$owner"; }
trap cleanup_source EXIT
cat > "$owner" <<'HIST119_OWNER'
"""PR119: isolated full ACL clone ONLY. Offline default verifies immutable inputs.
Release owner binds HIST119_VERIFIED_RESTORE to the inspected disposable container
after archive and ACL verification. Require teardown even on failure. No live DSN.
"""
import hashlib, json, os, re, subprocess as sp, sys
HEAD='441576a87b21479b3133c867f996f42054154879'
PINS={
 'notifications':'c014112709335de68f7e5caa0948fde765614cda',
 'forward':'3945e67b182a2a15b574119fdcc6bffe76911cef',
 'rollback':'26e027a6b573181b39a1bf9a8e3ed8976b7e1b8f',
}
def require(ok, msg):
    if not ok:
        raise SystemExit(msg)

def body(name):
    ref = HEAD + ':minuta-online-booking/recovery/historical-inventory-' + name + '.sql'
    raw = sp.check_output(['git','--no-replace-objects','cat-file','blob',ref])
    require(hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()==PINS[name], 'blob mismatch')
    lines = raw.decode().strip().splitlines()
    require(lines.count('begin;')==1 and lines.count('commit;')==1 and lines[-1]=='commit;'
            and all(not l.strip() or l.startswith('--') for l in lines[:lines.index('begin;')]), 'unexpected wrapper')
    return '\n'.join(lines[lines.index('begin;')+1:-1])

PRE = """
begin;
set local search_path=pg_catalog,public;
set local statement_timeout='2min';
set local row_security=off;
do $$ begin
 if (current_database()='eldion_rehearsal' and current_user='supabase_admin'
 and inet_client_addr() is null and current_setting('cron.launch_active_jobs')='off'
 and current_setting('max_worker_processes')='0') is not true then raise exception 'not isolated'; end if;
end $$;
set local role postgres;
create temp view check119 as
select (select jsonb_agg(jsonb_build_array(oid,proowner,proacl,prosecdef,proconfig) order by oid)
 from pg_proc where pronamespace='public'::regnamespace and proname in
 ('consume_minuta_inventory_for_booking','create_minuta_historical_booking')) as rights,
 (select md5(prosrc) from pg_proc where oid='public.consume_minuta_inventory_for_booking(uuid)'::regprocedure) as stock,
 (select md5(prosrc) from pg_proc where oid='public.create_minuta_historical_booking(uuid,uuid,date,time,text,text,int)'::regprocedure) as create7,
 (select md5(prosrc) from pg_proc where oid='public.create_minuta_historical_booking(uuid,uuid,date,time,text,text,int,text,int)'::regprocedure) as paid,
 (select md5(pg_get_triggerdef(oid)) from pg_trigger where tgrelid='public.bookings'::regclass and tgname='new_booking_telegram') as hook,
 (select md5(tgargs) from pg_trigger where tgrelid='public.bookings'::regclass and tgname='new_booking_telegram') as args,
 (select jsonb_agg(jsonb_build_array(c.oid,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity) order by c.oid)
  from pg_class c where c.relnamespace='public'::regnamespace and c.relname in
  ('bookings','booking_outcomes','inventory_movements','inventory_stock_balances','notification_outbox')) as table_rights,
 (select md5(string_agg(h,'' order by h)) from (select md5(to_jsonb(t)::text) h from public.bookings t) s) as bookings_digest,
 (select md5(string_agg(h,'' order by h)) from (select md5(to_jsonb(t)::text) h from public.booking_outcomes t) s) as booking_outcomes_digest,
 (select md5(string_agg(h,'' order by h)) from (select md5(to_jsonb(t)::text) h from public.inventory_movements t) s) as inventory_movements_digest,
 (select md5(string_agg(h,'' order by h)) from (select md5(to_jsonb(t)::text) h from public.inventory_stock_balances t) s) as inventory_stock_balances_digest,
 (select md5(string_agg(h,'' order by h)) from (select md5(to_jsonb(t)::text) h from public.notification_outbox t) s) as notification_outbox_digest,
 (select count(*) from public.bookings) as visits,
 (select count(*) from public.booking_outcomes) as outcomes,
 (select count(*) from public.inventory_movements) as movements,
 (select count(*) from public.notification_outbox) as queued;
create temp table original119 as select * from check119;
do $$ begin
 if not exists(select from original119 where stock='4ce8a73e07e108bcd45db5a4f7b993b3'
 and create7='0dbec83a1deb2e3881a2b5ff00a87503' and paid='1dd789f8679b772cc5df5c2049eab05e'
 and hook is not null and args is not null) then raise exception 'baseline drift'; end if;
end $$;
"""
BEHAVIOR = """-- For the verified networkless ACL clone only, inside PR119 v2 after reapply.
savepoint fixture119;
reset role;
do $fixture$
declare
  actor uuid:=gen_random_uuid(); org uuid; loc uuid; svc uuid:=gen_random_uuid();
  wh uuid; first_item uuid:=gen_random_uuid(); second_item uuid:=gen_random_uuid();
  tmp uuid; result jsonb; visit uuid; ctrl uuid; idx int; cond text;
begin
  if (current_database()='eldion_rehearsal' and current_user='supabase_admin'
      and inet_client_addr() is null and current_setting('cron.launch_active_jobs')='off'
      and current_setting('max_worker_processes')='0' and to_regclass('pg_temp.installed119') is not null)
      is not true then raise exception 'isolation required'; end if;
  if first_item>second_item then tmp:=first_item;first_item:=second_item;second_item:=tmp;end if;
  set local session_replication_role=replica;
  insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
    values(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',actor::text||'@example.invalid',now(),'{}','{}',now(),now());
  set local session_replication_role=origin;
  set local role postgres;
  create temporary table http119(id uuid);
  create function pg_temp.count119() returns trigger language plpgsql as $fn$
    begin insert into pg_temp.http119 values(new.id);return new;end $fn$;
  select split_part(pg_get_triggerdef(oid),' EXECUTE FUNCTION ',1) into strict cond from pg_trigger
    where tgrelid='public.bookings'::regclass and tgname='new_booking_telegram' and tgenabled='O'
    and tgfoid='supabase_functions.http_request()'::regprocedure;
  if position('minuta.historical_code' in cond)=0 then raise exception 'missing guard';end if;
  execute replace(cond,'CREATE TRIGGER ','CREATE OR REPLACE TRIGGER ')||' EXECUTE FUNCTION pg_temp.count119()';
  if exists(select from pg_trigger where tgrelid='public.bookings'::regclass and tgenabled in ('O','A')
       and tgfoid='supabase_functions.http_request()'::regprocedure) then raise exception 'http still active';end if;
  insert into public.performer_profiles(id,display_name) values(actor,'Historical fixture');
  select o.id,l.id into strict org,loc from public.organizations o
    join public.locations l on l.organization_id=o.id and l.active and l.is_primary
    join public.organization_memberships m on m.organization_id=o.id and m.user_id=actor and m.active and m.role='owner'
    where o.legacy_performer_id=actor and o.status='active';
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  insert into public.provider_schedule(performer_id,weekday,enabled,start_time,end_time,slot_interval_minutes)
    select actor,d,true,'09:00','21:00',15 from generate_series(1,7) d
    on conflict(performer_id,weekday) do update set enabled=true,start_time='09:00',end_time='21:00',break_start=null,break_end=null;
  insert into public.services(id,performer_id,name,duration_minutes,price_rub,active)
    values(svc,actor,'Historical fixture',60,3000,true);
  insert into public.organization_inventory_settings(organization_id,enabled,auto_deduct_completed_visits)
    values(org,true,true) on conflict(organization_id) do update set enabled=true,auto_deduct_completed_visits=true;
  insert into public.inventory_warehouses(id,organization_id,location_id,name,active)
    values(gen_random_uuid(),org,loc,'Fixture',true) on conflict(organization_id,location_id) do update set active=true returning id into wh;
  insert into public.inventory_items(id,organization_id,name,unit,active)
    values(first_item,org,'First','piece',true),(second_item,org,'Second','piece',true);
  insert into public.inventory_service_usage(organization_id,service_id,inventory_item_id,quantity)
    values(org,svc,first_item,1),(org,svc,second_item,1);
  insert into public.inventory_stock_balances(organization_id,warehouse_id,inventory_item_id,quantity)
    values(org,wh,first_item,5),(org,wh,second_item,0);
  set local role authenticated;
  result:=public.create_minuta_historical_booking(org,svc,current_date-5,time '19:00','Fixture client','+79990000000',60,'transfer',2500);
  visit:=(result->>'booking_id')::uuid;
  begin
    perform public.create_minuta_historical_booking(org,svc,current_date+5,time '19:00','Fixture client','+79990000000',60,'transfer',2500);
    raise exception 'future accepted';
  exception when sqlstate '22023' then if sqlerrm<>'historical_time_required' then raise;end if;end;
  set local role postgres;
  if not exists(select from public.bookings b join public.booking_outcomes o on b.id=o.booking_id
    where b.id=visit and b.organization_id=org and b.performer_id=actor and b.total_price_rub=3000
      and b.booking_policy_snapshot @> '{"historical":true,"stock_skipped":true}'::jsonb
      and o.payment_method='transfer' and o.amount_rub=2500 and o.visit_status='completed')
    or exists(select from pg_temp.http119) or exists(select from public.notification_outbox where booking_id=visit)
    or not exists(select from public.inventory_audit_log where organization_id=org and subject_id=visit and action='inventory_historical_not_deducted')
    then raise exception 'paid historical visit or silence failed';end if;
  perform set_config('minuta.booking_organization',org::text,true);
  perform set_config('minuta.booking_location',loc::text,true);
  for idx in 1..3 loop
    ctrl:=gen_random_uuid();
    insert into public.bookings(id,booking_code,manage_token,performer_id,service_id,client_name,client_phone,
      booking_date,booking_time,duration_minutes,original_price_rub,total_price_rub,status,deposit_amount_rub,payment_status,payment_url)
    values(ctrl,'MIN-'||upper(left(replace(ctrl::text,'-',''),10)),gen_random_uuid(),actor,svc,'Control',
      case when idx=3 then '0000000000' else '+79990000001' end,
      current_date+case idx when 1 then -3 when 2 then 3 else 4 end,time '12:00',60,3000,3000,'new',0,'not_required','');
    if (select count(*) from pg_temp.http119 where id=ctrl)<>(case when idx=3 then 0 else 1 end)
      then raise exception 'control hook mismatch';end if;
    if idx<3 then
      begin
        perform public.save_minuta_booking_outcome_v106(ctrl,'completed','transfer',2500,null,'manual');
        raise exception 'control completed';
      exception when sqlstate '55000' then if sqlerrm<>'insufficient_inventory_stock_for_completed_visit' then raise;end if;end;
    end if;
  end loop;
  if exists(select from public.inventory_movements where organization_id=org)
    or (select array_agg(quantity order by inventory_item_id) from public.inventory_stock_balances
      where organization_id=org and warehouse_id=wh and inventory_item_id in(first_item,second_item))
      is distinct from array[5,0]::numeric[] then raise exception 'stock changed';end if;
end $fixture$;
rollback to fixture119;
release savepoint fixture119;
do $$ begin
  if (select to_jsonb(c) from check119 c) is distinct from (select to_jsonb(o) from installed119 o)
    then raise exception 'fixture rollback drift';end if;
end $$;
"""
require(hashlib.sha256(BEHAVIOR.encode()).hexdigest()=='91d54159f48689b0c11298c2287e5ffaf2defc3eb8ffc76623ef3e2f75d8e891','fixture drift')
def build():
    guard,install,undo=map(body,PINS)
    assert guard.count("text := 'forward';")==1
    reverse=guard.replace("text := 'forward';","text := 'rollback';")
    verify="""do $$ begin
      if not exists(select from check119 c,original119 o where c.stock='ed39d74bfe3097a582bc5ce7dc124c8b'
        and c.create7<>o.create7 and c.hook<>o.hook and
        (to_jsonb(c)-array['stock','create7','hook'])=(to_jsonb(o)-array['stock','create7','hook']))
      then raise exception 'install drift'; end if;
    end $$;"""
    same="""do $$ begin
      if (select to_jsonb(c) from check119 c) is distinct from (select to_jsonb(o) from installed119 o)
      then raise exception 'reapply drift'; end if;
    end $$;"""
    restored=same.replace('installed119','original119')
    return '\n'.join([PRE,guard,install,verify,'create temp table installed119 as select * from check119;',
        guard,install,same,undo,reverse,restored,guard,install,same,BEHAVIOR,undo,reverse,restored,"rollback; select 'PR119_ROLLBACK_CONFIRMED';"]).encode()

def rehearse(sql):
    env=os.environ
    require(env.get('GITHUB_ACTIONS')=='true' and env.get('RUNNER_OS')=='Linux'
            and not any(k in env for k in ('BACKUP_ENCRYPTION_PASSWORD','password','SUPABASE_DB_URL',
                'SUPABASE_SERVICE_ROLE_KEY','DOCKER_HOST','DOCKER_CONTEXT','PGPASSWORD')), 'owner gate')
    run,attempt=[env.get(k,'') for k in ('GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT')]
    require(run.isdigit() and attempt=='1','missing run or retry')
    require(hashlib.sha256(sql).hexdigest()=='6e5204b229beabf09f27beece392ec3e101e900e5c90da21339b6af50fc76ca3','sql drift')
    name='eldion-verify-access-'+run+'-'+attempt
    docker=['docker','--host','unix:///var/run/docker.sock']
    info=json.loads(sp.check_output(docker+['inspect','--type','container',name]))[0]
    host=info['HostConfig']
    require(not any(v.split('=',1)[0] in ('PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGDATABASE','PGUSER','PGPASSWORD','PGPASSFILE','PGOPTIONS','PGPORT')
                    for v in info['Config'].get('Env') or []), 'unexpected connection environment')
    require(info['Id']==env.get('HIST119_VERIFIED_RESTORE') and info['State']['Running']
            and host['NetworkMode']=='none' and not host['PortBindings'] and not host['Privileged'] and not host.get('CapAdd') and not host.get('Devices')
            and '/var/lib/postgresql/data' in host.get('Tmpfs',{})
            and info['Config']['Image']=='supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8'
            and not any(m['Type']=='bind' for m in info['Mounts']), 'isolation')
    cmd=docker+['exec','-i',info['Id'],'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-v',
                'VERBOSITY=sqlstate','-U','supabase_admin','-d','eldion_rehearsal','-f','-']
    result=sp.run(cmd,input=sql,capture_output=True,timeout=900)
    if result.returncode:
        lines=re.findall(rb'psql:[^:\n]+:(\d+):',result.stderr)
        raise SystemExit('rehearsal failed at '+(lines[-1].decode() if lines else 'connection'))
    require(result.stdout.strip()==b'PR119_ROLLBACK_CONFIRMED', 'rollback receipt missing')
    print('PASS isolated PR119 rollback rehearsal')

if __name__=='__main__':
    require(sys.argv[1:] in ([],['--owner-rehearsal']), 'invalid arguments')
    sql=build()
    print('3 verified blobs; SQL SHA256',hashlib.sha256(sql).hexdigest())
    if sys.argv[1:]:
        rehearse(sql)
HIST119_OWNER
test "$(sha256sum "$owner" | cut -d' ' -f1)" = c4047d5e73b2edb39e96a66fbcf0eeb05369685b6b50a19b33713ae4dc601e96
source_path=.github/workflows/eldion-verify-archive-access.yml
test "$(git rev-parse "HEAD:$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
test "$(git hash-object --no-filters "$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
python3 -I -S -B - "$source_path" "$check" <<'HIST119_EXTRACT'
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
script=script.replace('-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n','-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n  created_id="$(docker --host unix:///var/run/docker.sock inspect --type container -f \'{{.Id}}\' "$db")" || exit 1\n  [[ "$created_id" =~ ^[0-9a-f]{64}$ ]]\n  printf \'%s\\n\' "$created_id" >> "$RUNNER_TEMP/hist119-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"\n')
assert script.count('test -z "$(docker ps -aq --filter name=^/${db}$)"')==2
script=script.replace('test -z "$(docker ps -aq --filter name=^/${db}$)"','helper_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\\$")" || exit 1\ntest -z "$helper_ids"')
Path(sys.argv[2]).write_text(script,encoding='utf-8')
HIST119_EXTRACT
cat >> "$check" <<'HIST119_CHECK'

stage=hist119-isolation
test -z "${BACKUP_ENCRYPTION_PASSWORD+x}${password+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}"
test -z "${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${PGHOST+x}${PGSERVICE+x}${PGPASSWORD+x}"
docker --host unix:///var/run/docker.sock inspect --type container "$db" > "$private/hist119-container.json"
hist119_id="$(python3 -I -S -B - "$private/hist119-container.json" "$db" <<'HIST119_CONTAINER'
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
HIST119_CONTAINER
)"
grep -Fxq "$hist119_id" "$RUNNER_TEMP/hist119-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"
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
stage=hist119-access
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
stage=hist119-rehearsal
cd "$GITHUB_WORKSPACE"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
owner="$RUNNER_TEMP/hist119-owner-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.py"
test "$(sha256sum "$owner" | cut -d' ' -f1)" = c4047d5e73b2edb39e96a66fbcf0eeb05369685b6b50a19b33713ae4dc601e96
if ! env -i PATH="$PATH" HOME="$private" GITHUB_ACTIONS=true RUNNER_OS=Linux \
 GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
 HIST119_VERIFIED_RESTORE="$hist119_id" python3 -I -S -B "$owner" --owner-rehearsal \
 > "$private/hist119-result.log" 2> "$private/hist119-error.log"; then
  python3 -I -S -B - "$private/hist119-error.log" <<'HIST119_DIAGNOSTIC'
import pathlib,re,sys
data=pathlib.Path(sys.argv[1]).read_bytes()
match=re.search(rb'(?:^|\n)rehearsal failed at ([0-9]+|connection)(?:\r?\n|$)',data)
print('HIST119_DIAGNOSTIC line='+(match.group(1).decode() if match else 'unknown'),file=sys.stderr)
HIST119_DIAGNOSTIC
  exit 1
fi
test "$(cat "$private/hist119-result.log")" = "$(printf '%s\n' \
 '3 verified blobs; SQL SHA256 6e5204b229beabf09f27beece392ec3e101e900e5c90da21339b6af50fc76ca3' \
 'PASS isolated PR119 rollback rehearsal')"
test ! -s "$private/hist119-error.log"
HIST119_CHECK
test -f "$RUNNER_TEMP/sealed/SHA256SUMS"
test "$(wc -l < "$RUNNER_TEMP/sealed/SHA256SUMS")" = 4
(cd "$RUNNER_TEMP/sealed" && sha256sum --strict -c SHA256SUMS >/dev/null)
bash -n "$check"
rc=0
BACKUP_ENCRYPTION_PASSWORD="$hist119_backup" bash "$check" || rc=$?
unset hist119_backup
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
  echo "HIST119_CLEANUP_VERIFIED run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT ids=$checked_ids"
else
  echo 'HIST119_CLEANUP_NAME_ONLY no identity receipt' >&2
  test "$rc" != 0 || exit 1
fi
test "$rc" = 0
echo "HIST119_TEARDOWN_OK run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
echo "HIST119_REHEARSAL_OK head=441576a87b21479b3133c867f996f42054154879 sql=6e5204b229beabf09f27beece392ec3e101e900e5c90da21339b6af50fc76ca3 run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
