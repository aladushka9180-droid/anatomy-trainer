set -euo pipefail
umask 077
test -n "${BACKUP_ENCRYPTION_PASSWORD-}"
sales70_backup="$BACKUP_ENCRYPTION_PASSWORD"
export -n sales70_backup
unset BACKUP_ENCRYPTION_PASSWORD
expected_parent=4804205a83fb0699f70e8b8b493fc0ddd5ee292b
sales70_head=f7bfa79dad33ae459126a6d7d041691296248822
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
python3 -I -S -B - "$GITHUB_SHA" "$sales70_head" <<'SALES70_REFS'
import json, sys, urllib.request
base='https://api.github.com/repos/aladushka9180-droid/anatomy-trainer/'
def read(path):
    req=urllib.request.Request(base+path,headers={'Accept':'application/vnd.github+json','User-Agent':'Eldion-sales70-rehearsal'})
    with urllib.request.urlopen(req,timeout=30) as response:
        return json.load(response)
assert read('git/ref/heads/main')['object']['sha']==sys.argv[1], 'main changed'
pr=read('pulls/70')
assert pr['state']=='open' and pr['head']['sha']==sys.argv[2] and not pr['merged'], 'PR70 changed'
assert pr['base']['ref']=='main', 'PR70 target branch changed'
assert pr['base']['repo']['full_name']=='aladushka9180-droid/anatomy-trainer', 'PR70 base repository changed'
assert pr['head']['repo']['full_name']=='aladushka9180-droid/anatomy-trainer', 'PR70 head repository changed'
SALES70_REFS
git fetch --no-tags --depth=1 origin "$expected_parent" "$sales70_head" >/dev/null 2>&1
test "$(git diff --name-only "$expected_parent" HEAD)" = "$(printf '%s\n' .github/scripts/eldion-sales70-r4-rehearsal.sh .github/workflows/eldion-full-recovery-check.yml)"
test "$(git rev-parse "$expected_parent:.github/workflows/eldion-full-recovery-check.yml")" = 4654e8d1d6870d980b2d8065f7a128f28040bdcb


check="$RUNNER_TEMP/sales70-check-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.sh"
id_file="$RUNNER_TEMP/sales70-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"
owner="$RUNNER_TEMP/sales70-owner-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.py"
test ! -e "$owner"
test ! -e "$check"; test ! -e "$id_file"
cleanup_source(){ unset sales70_backup; rm -f -- "$check" "$id_file" "$owner"; }
trap cleanup_source EXIT
cat > "$owner" <<'SALES70_OWNER'
"""PR70 review only. Default invocation validates Git inputs offline.
Owner invocation only inside the pinned fresh recovery job, after provenance,
role/ACL and data verification, before any fixtures. Owner must enforce trusted
workflow/actor, no egress, no secrets, exclusive disposable clone and teardown
even on failure. Set SALES70_VERIFIED_RESTORE to its immutable container ID.
No URL or SQL arguments. Never run on a persistent DB. No raw DB output.
"""
import hashlib, json, os, re, subprocess as sp, sys
HEAD = 'f7bfa79dad33ae459126a6d7d041691296248822'
PINS = {
    'candidate':'d9f9357a852cd06c7e01983725bdebd38e35b009',
    'operational-rollback':'360c882645354bcb642ea468bd0be20fb874ba07',
    'schema-rollback':'cc7912efaaed9971180ea260ed97fb2293e03e09',
}
def require(ok, msg):
    if not ok:
        raise SystemExit(msg)

def body(name):
    ref = HEAD + ':minuta-online-booking/sales-catalog-' + name + '.sql'
    raw = sp.check_output(['git','--no-replace-objects','cat-file','blob',ref])
    require(hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()==PINS[name], 'blob mismatch')
    lines = raw.decode().strip().splitlines()
    require(lines.count('begin;')==1 and lines.count('commit;')==1 and lines[-1]=='commit;'
            and all(not l.strip() or l.startswith('--') for l in lines[:lines.index('begin;')]), 'unexpected wrapper')
    return '\n'.join(lines[lines.index('begin;')+1:-1])

PRE = """
begin;
set local statement_timeout='2min';
set local lock_timeout='10s';
set local search_path=public,extensions,pg_catalog;
set local row_security=off;
do $$ begin
 if (current_database()='eldion_rehearsal' and current_user='supabase_admin'
 and inet_client_addr() is null and current_setting('cron.launch_active_jobs')='off'
 and current_setting('max_worker_processes')='0'
 and has_schema_privilege('postgres','public','CREATE')
 and has_schema_privilege('postgres','auth','USAGE')
 and has_column_privilege('postgres','auth.users','id','REFERENCES')
 and has_schema_privilege('authenticated','public','USAGE')
 and (select proowner='postgres'::regrole from pg_proc
 where oid='public.refund_minuta_commercial_sale_v147(uuid,uuid,numeric,bigint,text,uuid)'::regprocedure)
 and (select rolbypassrls or rolsuper from pg_roles where rolname='postgres')
 and not exists(select from pg_roles where rolname in ('anon','authenticated') and (rolsuper or rolbypassrls))
 and not exists(select from pg_class where relnamespace='public'::regnamespace and relname=any(@TABLES@))
 and not exists(select from pg_proc where pronamespace='public'::regnamespace and proname=any(@FUNCS@))
 ) is not true then raise exception 'preflight'; end if;
end $$;

-- Multiset fingerprints preserve duplicate counts. No row values leave the clone.
create function pg_temp.s70_snapshot(installed boolean) returns jsonb language plpgsql as $$
declare r record; digest text; result jsonb:='{}'; legacy oid:=
 'public.refund_minuta_commercial_sale_v147(uuid,uuid,numeric,bigint,text,uuid)'::regprocedure;
begin
 for r in select c.oid,c.relname,n.nspname,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,
 (select jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attacl,
   pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d
   on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) cols,
 (select jsonb_agg(to_jsonb(p) order by p.oid) from pg_policy p where p.polrelid=c.oid) policies,
 (select jsonb_agg(jsonb_build_array(case when n.nspname='public' and c.relname=any(@TABLES@)
  then null else t.oid end,t.tgenabled,pg_get_triggerdef(t.oid)) order by t.tgname)
  from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal) triggers,
 (select jsonb_agg(jsonb_build_array(k.oid,pg_get_constraintdef(k.oid)) order by k.oid)
  from pg_constraint k where k.conrelid=c.oid) constraints
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where c.relkind in ('r','p') and n.nspname in ('auth','public','storage')
 and not (installed and n.nspname='public' and c.relname=any(@TABLES@))
 loop
  execute format('select md5(string_agg(h, '''' order by h)) from
    (select md5(to_jsonb(x)::text) h from only %I.%I x) q',r.nspname,r.relname) into digest;
  result:=result||jsonb_build_object('t'||r.oid,jsonb_build_array(to_jsonb(r),digest));
 end loop;
 return result || (select jsonb_object_agg('f'||p.oid,jsonb_build_array(p.proowner,p.proacl,p.prosecdef,p.proconfig,
  case when not installed or p.oid<>legacy then md5(pg_get_functiondef(p.oid)) end,
  case when not installed or p.oid<>legacy then obj_description(p.oid,'pg_proc') end))
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prokind in ('f','p')
  and n.nspname in ('public','auth','storage') and not (installed and n.nspname='public' and p.proname=any(@FUNCS@)));
end $$;
create temp table s70_before as select pg_temp.s70_snapshot(false) full_state,pg_temp.s70_snapshot(true) protected_state;
"""
VERIFY = """
reset role;
do $$ begin
 if (select protected_state from s70_before) is distinct from pg_temp.s70_snapshot(true)
 or not exists(select from public.sales_catalog_candidate_state s join pg_proc p
 on p.oid='public.refund_minuta_commercial_sale_v147(uuid,uuid,numeric,bigint,text,uuid)'::regprocedure
 where s.singleton and s.writes_enabled and p.proacl::text is not distinct from s.legacy_refund_acl
 and obj_description(p.oid,'pg_proc')='sales-catalog-candidate-refund:md5='||md5(p.prosrc))
 or 7<>(select count(*) from pg_class c where relnamespace='public'::regnamespace and relname=any(@TABLES@)
 and relkind='r' and relowner='postgres'::regrole and relrowsecurity and relforcerowsecurity
 and not exists(select from unnest(array['anon','authenticated','service_role']) r
 where has_table_privilege(r::name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 or has_any_column_privilege(r::name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
 or 15<>(select count(distinct proname) from pg_proc p where pronamespace='public'::regnamespace
 and proname=any(@FUNCS@) and prosecdef and proowner='postgres'::regrole and proconfig=array['search_path=""']
 and obj_description(p.oid,'pg_proc')='sales-catalog-candidate:md5='||md5(p.prosrc)
 and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE')
 and has_function_privilege('authenticated',p.oid,'EXECUTE')=(proname!~'^(require|protect|expand|normalize|persist)_'))
 or 3<>(select count(*) from pg_trigger where tgfoid='public.protect_minuta_sales_candidate()'::regprocedure
 and tgenabled='O' and not tgisinternal)
 then raise exception 'installed invariants'; end if;
end $$;
"""
RESTORED = """
reset role;
do $$ begin
 if (select full_state from s70_before) is distinct from pg_temp.s70_snapshot(false)
 then raise exception 'restoration mismatch'; end if;
end $$;
"""
FIXTURE = """
savepoint fixture;
do $$ declare actor uuid:=gen_random_uuid(); org uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
begin
 insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
 values(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',actor::text||'@qa.invalid',now(),'{}','{}');
 insert into public.organizations(id,name,public_slug) values(org,'Sales QA','qa-'||left(org::text,8));
 insert into public.performer_profiles(id,display_name) values(actor,'Sales QA') on conflict(id) do nothing;
 insert into public.organization_memberships(organization_id,user_id,role,is_bookable,active,created_by)
 values(org,actor,'owner',true,true,actor);
 insert into public.sales_carts_candidate(organization_id,seller_id,request_id,request_fingerprint,total_minor,intent_lines)
 values(org,actor,req,'synthetic',100,'[]');
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 perform set_config('qa.org',org::text,true);
 perform set_config('qa.req',req::text,true);
end $$;
set local role postgres;
do $$ begin perform public.require_minuta_sales_candidate(current_setting('qa.org')::uuid,true); end $$;
"""
READ = """
set local row_security=on;
set local role authenticated;
do $$ declare org uuid:=current_setting('qa.org')::uuid; req uuid:=current_setting('qa.req')::uuid; cart jsonb; hist jsonb;
begin
 cart:=public.get_minuta_sales_cart_candidate(org,req,null);
 hist:=public.get_minuta_sales_history_candidate(org,null,50,false);
 if (cart @> '{"found":true,"total_minor":100}' and hist @> '{"grouped_count":1,"gross_minor":100}'
 and cart->>'request_id'=req::text) is not true then raise exception 'missing history'; end if;
 if current_setting('qa.history',true) is null then
   perform set_config('qa.history',md5(jsonb_build_array(cart,hist)::text),true);
 elsif current_setting('qa.history')<>md5(jsonb_build_array(cart,hist)::text) then raise exception 'changed history'; end if;
end $$;
reset role;
set local row_security=off;
"""
REFUSE = """
do $test$ begin
 begin
  perform public.require_minuta_sales_candidate(current_setting('qa.org')::uuid,true);
  raise exception 'writes open';
 exception when sqlstate '55000' then if sqlerrm<>'sales_catalog_writes_disabled' then raise; end if; end;
 begin
  execute $nested$@GUARD@$nested$;
  raise exception 'unsafe contraction';
 exception when sqlstate '55000' then if sqlerrm<>'sales_catalog_rollback_has_dependent_data' then raise; end if; end;
end $test$;
"""
NEGATIVE = """
savepoint stock_checks;
do $setup$
declare org uuid:=current_setting('qa.org')::uuid; actor uuid:=auth.uid();
 loc uuid:=gen_random_uuid(); wh uuid:=gen_random_uuid(); item uuid:=gen_random_uuid();
 cash uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); ret uuid:=gen_random_uuid();
 lines jsonb; cart jsonb;
begin
 insert into public.locations(id,organization_id,name,timezone,active,is_primary)
 values(loc,org,'QA','Europe/Samara',true,true);
 insert into public.organization_finance_settings(organization_id,enabled,enabled_at,enabled_by) values(org,true,now(),actor);
 insert into public.organization_inventory_settings(organization_id,enabled,auto_deduct_completed_visits) values(org,true,false);
 insert into public.inventory_items(id,organization_id,name,unit,created_by) values(item,org,'QA pack','ml',actor);
 insert into public.inventory_warehouses(id,organization_id,location_id,name) values(wh,org,loc,'QA');
 insert into public.financial_accounts(id,organization_id,name,account_class,account_type,creation_request_id,request_fingerprint,created_by)
 values(cash,org,'QA cash','asset','cash',gen_random_uuid(),repeat('1',64),actor);
 insert into public.organization_inventory_transfer_settings(organization_id,initialized_at,initialized_by) values(org,now(),actor);
 insert into public.sales_catalog_items_candidate(organization_id,inventory_item_id,purpose,sale_unit,base_unit,stock_per_sale_unit,sale_price_minor)
 values(org,item,'both','pack','ml',500,100);
 perform public.apply_minuta_stock_movement(org,wh,item,'receipt',5000,null,'QA initial',gen_random_uuid());
 lines:=jsonb_build_array(jsonb_build_object('line_id','first','inventory_item_id',item,'warehouse_id',wh,
   'quantity',1,'metadata_version',1,'unit_price_minor',100,'discount_minor',0));
 cart:=public.sell_minuta_inventory_cart_candidate(org,null,null,actor,lines,'cash',cash,gen_random_uuid());
 perform public.apply_minuta_stock_movement(org,wh,item,'write_off',500,null,'QA unrelated',
   md5(md5('sales-cart-candidate:'||req::text||':2')::uuid::text||':inventory')::uuid);
 perform public.apply_minuta_stock_movement(org,wh,item,'receipt',500,null,'QA unrelated',
   md5(ret::text||':inventory-return')::uuid);
 perform set_config('qa.sale',cart#>>'{lines,0,sale_id}',true);
 perform set_config('qa.cash',cash::text,true);
 perform set_config('qa.lines',(lines||jsonb_build_array((lines->0)||'{"line_id":"second"}'::jsonb))::text,true);
 perform set_config('qa.write',req::text,true);
 perform set_config('qa.return',ret::text,true);
end $setup$;
-- Exact multiset comparison, scoped only to this synthetic organization.
create function pg_temp.s70_ledger() returns jsonb language plpgsql as $$
declare t text; rows_before jsonb; result jsonb:='{}';
begin
 foreach t in array array['inventory_cost_layers','inventory_cost_allocations','inventory_movement_cost_snapshots',
 'inventory_movements','inventory_stock_balances','financial_transactions','financial_postings','commercial_sales',
 'commercial_sale_lines','commercial_sale_refunds','sales_carts_candidate','sales_cart_lines_candidate'] loop
  execute format('select jsonb_agg(to_jsonb(x) order by to_jsonb(x)) from public.%I x where organization_id=$1',t)
   into rows_before using current_setting('qa.org')::uuid;
  if rows_before is null and t<>'commercial_sale_refunds' then raise exception 'missing synthetic evidence';end if;
  result:=result||jsonb_build_object(t,rows_before);
 end loop;
 return result;
end $$;
create temp table s70_ledger_before as select pg_temp.s70_ledger() v;
"""
DENIAL = """
set local row_security=on;
set local role authenticated;
do $denial$
declare org uuid:=current_setting('qa.org')::uuid;
begin
 begin
  perform public.@CALL@;
  raise exception 'denial expected';
 exception when sqlstate '@CODE@' then if sqlerrm<>'@MESSAGE@' then raise;end if;end;
end $denial$;
reset role;
set local row_security=off;
do $$ begin
 if pg_temp.s70_ledger() is distinct from (select v from s70_ledger_before)
 then raise exception 'ledger drift';end if;
end $$;
"""
def negative_checks():
    sql = NEGATIVE
    for call, code, message in [
        ("sell_minuta_inventory_cart_candidate(org,null,null,auth.uid(),current_setting('qa.lines')::jsonb,'cash',current_setting('qa.cash')::uuid,current_setting('qa.write')::uuid)",'23505','inventory_request_conflict'),
        ("refund_minuta_commercial_sale_v147(org,current_setting('qa.sale')::uuid,1,100,'QA receipt',current_setting('qa.return')::uuid)",'23505','inventory_request_conflict'),
        ("refund_minuta_commercial_sale_v147(org,current_setting('qa.sale')::uuid,0.5,50,'QA half pack',gen_random_uuid())",'22023','catalog_stock_precision_invalid')]:
        sql += DENIAL.replace('@CALL@',call).replace('@CODE@',code).replace('@MESSAGE@',message)
    return sql + 'rollback to stock_checks;'

def build():
    candidate, disable, rollback = map(body,PINS)
    guard = re.search(r'do \$rollback_guard\$.*?end \$rollback_guard\$;',rollback,re.S).group()
    tables = re.findall(r'create table if not exists public\.(\w+)',candidate)
    funcs = re.findall(r'create or replace function public\.(\w+_candidate)\(',candidate)
    require(len(set(tables))==7 and len(set(funcs))==15, 'inventory')
    role = 'set local role postgres;\n'
    install = role + candidate + VERIFY
    snapshot = 'create temp table s70_installed as select pg_temp.s70_snapshot(false) v;'
    same = """do $$ begin
     if (select v from s70_installed) is distinct from pg_temp.s70_snapshot(false)
     then raise exception 'reapply drift'; end if;
    end $$;"""
    # Recreated triggers keep their definition and mode, not their catalog OID.
    sql = '\n'.join([PRE,install,snapshot,install,same,role+rollback,RESTORED,install,FIXTURE,negative_checks(),READ,
                     role+disable,REFUSE.replace('@GUARD@',guard),READ,
                     'rollback to fixture;',VERIFY,role+rollback,RESTORED,'rollback;'])
    return sql.replace('@TABLES@','array'+repr(tables)).replace('@FUNCS@','array'+repr(funcs)).encode()

def rehearse(sql):
    env=os.environ
    require(env.get('GITHUB_ACTIONS')=='true' and env.get('RUNNER_OS')=='Linux'
            and not any(k in env for k in ('BACKUP_ENCRYPTION_PASSWORD','password','SUPABASE_DB_URL',
                'SUPABASE_SERVICE_ROLE_KEY','DOCKER_HOST','DOCKER_CONTEXT','PGPASSWORD')), 'owner gate')
    run,attempt=[env.get(k,'') for k in ('GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT')]
    require(run.isdigit() and attempt.isdigit(),'missing run')
    name='eldion-verify-access-'+run+'-'+attempt
    docker=['docker','--host','unix:///var/run/docker.sock']
    info=json.loads(sp.check_output(docker+['inspect','--type','container',name]))[0]
    host=info['HostConfig']
    require(info['Id']==env.get('SALES70_VERIFIED_RESTORE') and info['State']['Running']
            and host['NetworkMode']=='none' and not host['PortBindings'] and not host['Privileged']
            and not any(m['Type']=='bind' and m['RW'] for m in info['Mounts']), 'isolation')
    cmd=docker+['exec','-i',info['Id'],'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-v',
                'VERBOSITY=sqlstate','-U','supabase_admin','-d','eldion_rehearsal','-f','-']
    result=sp.run(cmd,input=sql,capture_output=True,timeout=900)
    if result.returncode:
        lines=re.findall(rb'psql:[^:\n]+:(\d+):',result.stderr)
        raise SystemExit('rehearsal failed at '+(lines[-1].decode() if lines else 'connection'))
    print('PASS isolated PR70 rollback rehearsal')

if __name__=='__main__':
    require(sys.argv[1:] in ([],['--owner-rehearsal']), 'invalid arguments')
    sql=build()
    print('3 verified blobs; SQL SHA256',hashlib.sha256(sql).hexdigest())
    if sys.argv[1:]:
        rehearse(sql)
SALES70_OWNER
test "$(sha256sum "$owner" | cut -d' ' -f1)" = 758c366971b467d4e6ba4c56f49c6f206d59a9694043334a98385f24dd999bdd
source_path=.github/workflows/eldion-verify-archive-access.yml
test "$(git rev-parse "HEAD:$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
test "$(git hash-object --no-filters "$source_path")" = faa45ea69be43950a87a1983cab4f547454bbc71
python3 -I -S -B - "$source_path" "$check" <<'SALES70_EXTRACT'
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
script=script.replace('-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n','-c cron.database_name=eldion_rehearsal -c cron.launch_active_jobs=off >/dev/null\n  created_id="$(docker --host unix:///var/run/docker.sock inspect --type container -f \'{{.Id}}\' "$db")" || exit 1\n  [[ "$created_id" =~ ^[0-9a-f]{64}$ ]]\n  printf \'%s\\n\' "$created_id" >> "$RUNNER_TEMP/sales70-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"\n')
assert script.count('test -z "$(docker ps -aq --filter name=^/${db}$)"')==2
script=script.replace('test -z "$(docker ps -aq --filter name=^/${db}$)"','helper_ids="$(docker --host unix:///var/run/docker.sock ps -aq --no-trunc --filter "name=^/${db}\\$")" || exit 1\ntest -z "$helper_ids"')
Path(sys.argv[2]).write_text(script,encoding='utf-8')
SALES70_EXTRACT
cat >> "$check" <<'SALES70_CHECK'

stage=sales70-isolation
test -z "${BACKUP_ENCRYPTION_PASSWORD+x}${password+x}${SUPABASE_DB_URL+x}${SUPABASE_SERVICE_ROLE_KEY+x}"
test -z "${DOCKER_HOST+x}${DOCKER_CONTEXT+x}${PGHOST+x}${PGSERVICE+x}${PGPASSWORD+x}"
docker --host unix:///var/run/docker.sock inspect --type container "$db" > "$private/sales70-container.json"
sales70_id="$(python3 -I -S -B - "$private/sales70-container.json" "$db" <<'SALES70_CONTAINER'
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
SALES70_CONTAINER
)"
grep -Fxq "$sales70_id" "$RUNNER_TEMP/sales70-container-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.id"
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
stage=sales70-access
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
stage=sales70-rehearsal
cd "$GITHUB_WORKSPACE"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
owner="$RUNNER_TEMP/sales70-owner-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT.py"
test "$(sha256sum "$owner" | cut -d' ' -f1)" = 758c366971b467d4e6ba4c56f49c6f206d59a9694043334a98385f24dd999bdd
if ! env -i PATH="$PATH" HOME="$private" GITHUB_ACTIONS=true RUNNER_OS=Linux \
 GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" \
 SALES70_VERIFIED_RESTORE="$sales70_id" python3 -I -S -B "$owner" --owner-rehearsal \
 > "$private/sales70-result.log" 2> "$private/sales70-error.log"; then
  python3 -I -S -B - "$private/sales70-error.log" <<'SALES70_DIAGNOSTIC'
import pathlib,re,sys
data=pathlib.Path(sys.argv[1]).read_bytes()
match=re.search(rb'(?:^|\n)rehearsal failed at ([0-9]+|connection)(?:\r?\n|$)',data)
print('SALES70_DIAGNOSTIC line='+(match.group(1).decode() if match else 'unknown'),file=sys.stderr)
SALES70_DIAGNOSTIC
  exit 1
fi
test "$(cat "$private/sales70-result.log")" = "$(printf '%s\n' \
 '3 verified blobs; SQL SHA256 8f03442917d2e38559f57801cf2eb427dc1441eb522b053e22797910146827e7' \
 'PASS isolated PR70 rollback rehearsal')"
test ! -s "$private/sales70-error.log"
echo "SALES70_REHEARSAL_OK head=f7bfa79dad33ae459126a6d7d041691296248822 sql=8f03442917d2e38559f57801cf2eb427dc1441eb522b053e22797910146827e7 run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
SALES70_CHECK
test -f "$RUNNER_TEMP/sealed/SHA256SUMS"
test "$(wc -l < "$RUNNER_TEMP/sealed/SHA256SUMS")" = 4
(cd "$RUNNER_TEMP/sealed" && sha256sum --strict -c SHA256SUMS >/dev/null)
bash -n "$check"
rc=0
BACKUP_ENCRYPTION_PASSWORD="$sales70_backup" bash "$check" || rc=$?
unset sales70_backup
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
  echo "SALES70_CLEANUP_VERIFIED run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT ids=$checked_ids"
else
  echo 'SALES70_CLEANUP_NAME_ONLY no identity receipt' >&2
  test "$rc" != 0 || exit 1
fi
test "$rc" = 0
echo "SALES70_TEARDOWN_OK run=$GITHUB_RUN_ID attempt=$GITHUB_RUN_ATTEMPT"
