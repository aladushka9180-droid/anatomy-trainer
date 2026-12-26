"""Trusted owner-only projection from the verified, disposable ACL restore.

Never emit source definitions, raw errors, arguments, or source row data.
The supplied-container identity is independently checked by the shell binding.
Only the schema and a redacted trigger projection leave this trusted process.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit


class Refused(Exception):
    pass


def need(value, code):
    if not value:
        raise Refused(code)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def literal(value):
    need(isinstance(value, str) and '\x00' not in value, 'literal')
    return ("E" if '\\' in value else '') + "'" + value.replace('\\', '\\\\').replace("'", "''") + "'"


def ident(value):
    need(isinstance(value, str) and re.fullmatch('[a-z_][a-z0-9_]{0,62}', value), 'identifier')
    return '"' + value + '"'


def unique_json(value):
    def pairs(items):
        out={}
        for key,item in items:
            need(key not in out,'duplicate_json_key')
            out[key]=item
        return out
    return json.loads(value,object_pairs_hook=pairs)


def sanitized_trigger(row):
    need(row['schema'] == 'public' and row['table'] == 'bookings'
         and row['name'] == 'new_booking_telegram' and row['function'] == 'supabase_functions.http_request()'
         and row['type'] == 5 and row['nargs'] == 5 and row['enabled'] == 'O', 'trigger_identity')
    parts = base64.b64decode(row['args'], validate=True).decode('utf8').split('\x00')
    need(len(parts) == 6 and parts[-1] == '', 'trigger_arguments')
    args = parts[:-1]
    url = urlsplit(args[0])
    need(url.scheme == 'https' and url.hostname and not url.username and not url.password
         and not url.fragment and not url.query and args[1] == 'POST', 'trigger_url_method')
    headers = unique_json(args[2])
    need(isinstance(headers, dict) and headers and all(isinstance(k, str) and isinstance(v, str) for k,v in headers.items()), 'trigger_headers')
    need(len({k.lower() for k in headers}) == len(headers), 'trigger_duplicate_header')
    clean = {}
    replaced = 0
    for key, value in headers.items():
        if key.lower() == 'authorization':
            need(value.startswith('Bearer ') and len(value) > 7, 'trigger_authorization')
            clean[key] = 'Bearer synthetic-series197'
            replaced += 1
        elif key.lower() == 'apikey':
            need(bool(value), 'trigger_apikey')
            clean[key] = 'synthetic-series197'
            replaced += 1
        elif key.lower() == 'x-booking-secret':
            need(re.fullmatch('[0-9a-f]{64}', value), 'trigger_booking_secret')
            clean[key] = '0' * 64
            replaced += 1
        else:
            need(key.lower() in ('content-type', 'accept') and value == 'application/json', 'trigger_unknown_header')
            clean[key] = value
    need(replaced > 0 and unique_json(args[3]) == {} and re.fullmatch('[0-9]{1,6}', args[4]), 'trigger_other_args')
    boundary = ' EXECUTE FUNCTION supabase_functions.http_request('
    definition = row['definition']
    need(definition.count(boundary) == 1, 'trigger_definition_boundary')
    prefix, suffix = definition.split(boundary)
    need(suffix == ', '.join(literal(x) for x in args) + ')', 'trigger_argument_render')
    changed = list(args)
    changed[0] = 'https://series197.invalid/telegram'
    changed[2] = json.dumps(clean, ensure_ascii=False, separators=(',', ':'))
    need(all(changed[i] == args[i] for i in (1, 3, 4)), 'trigger_structural_diff')
    need(set(clean) == set(headers), 'trigger_header_structure')
    result = prefix + boundary + ', '.join(literal(x) for x in changed) + ')'
    need(result != definition, 'trigger_no_change')
    return result


def roles_sql(data):
    rows = data['roles']
    need(rows and len({r[0] for r in rows}) == len(rows), 'role_inventory')
    roles = {r[0]: r[1:] for r in rows}
    need(roles['supabase_admin'][:7] == [True]*7
         and roles['postgres'][:7] == [False, True, True, True, True, True, True]
         and roles['authenticator'][:7] == [False, False, False, False, True, False, False], 'critical_role_flags')
    options = ['SUPERUSER','INHERIT','CREATEROLE','CREATEDB','LOGIN','REPLICATION','BYPASSRLS']
    out = ['SET standard_conforming_strings = on;']
    for name, values in sorted(roles.items()):
        q = ident(name)
        need(len(values) == 8 and all(type(x) is bool for x in values[:7]), 'role_flags')
        if name != 'supabase_admin':
            out.append('CREATE ROLE '+q+';')
        out.append('ALTER ROLE '+q+' '+ ' '.join(('' if b else 'NO')+opt for b,opt in zip(values[:7], options))+';')
    pending=list(data['memberships']);authority=set()
    while pending:
        eligible=[m for m in pending if roles.get(m[2],[False])[0] or (m[0],m[2]) in authority]
        need(eligible,'membership_dependency')
        for role, member, grantor, admin, inherit, set_role in eligible:
            need(all(type(x) is bool for x in (admin, inherit, set_role)), 'membership_flags')
            out.append('GRANT '+ident(role)+' TO '+ident(member)+' WITH ADMIN '+str(admin).lower()+', INHERIT '+str(inherit).lower()+', SET '+str(set_role).lower()+' GRANTED BY '+ident(grantor)+';')
            if admin:authority.add((role,member))
            pending.remove([role, member, grantor, admin, inherit, set_role])
    return '\n'.join(out)+'\n'


def settings_sql(rows,database,role_names,reset):
    need(database in ('eldion_rehearsal','eldion-series-fixture'),'settings_database')
    db_ident='"'+database+'"'
    out=[]
    if reset:
        out=['ALTER ROLE '+ident(n)+' RESET ALL;' for n in sorted(role_names)]
        out+=['ALTER DATABASE '+db_ident+' RESET ALL;']
    seen=set()
    for global_setting,role,settings in rows:
        need(type(global_setting) is bool and isinstance(settings,list),'settings_row')
        need((global_setting,role) not in seen,'settings_duplicate_row');seen.add((global_setting,role))
        need(role in role_names or role=='','settings_role')
        need(global_setting and role or not global_setting and not role,'settings_scope')
        target='ROLE '+ident(role) if global_setting else 'DATABASE '+db_ident
        keys=set()
        for entry in settings:
            key,value=entry.split('=',1)
            need(key not in keys,'duplicate_setting');keys.add(key)
            if not global_setting:
                need(key=='app.settings.jwt_exp' and re.fullmatch('[0-9]{1,8}',value),'database_setting')
            elif key=='search_path':
                need(re.fullmatch(r'[a-zA-Z0-9_$,\\" .-]+',value),'search_path')
            elif key=='session_preload_libraries':
                need(value.replace(' ','') in ('','supautils','supautils,safeupdate'),'role_preload')
            elif key in ('statement_timeout','lock_timeout','idle_in_transaction_session_timeout'):
                need(re.fullmatch(r'[0-9]{1,9}(?:ms|s|min)?',value),'role_timeout')
            elif key=='log_statement':need(value=='none','role_logging')
            elif key=='default_transaction_read_only':need(value in ('on','off'),'role_read_only')
            else:raise Refused('unreviewed_setting')
            if key in ('search_path','session_preload_libraries'):
                out.append('SELECT pg_catalog.set_config('+literal(key)+','+literal(value)+',false);')
                out.append('ALTER '+target+' SET '+ident(key)+' FROM CURRENT;')
                out.append('SET '+ident(key)+' = DEFAULT;')
            else:out.append('ALTER '+target+' SET '+('"app.settings.jwt_exp"' if key=='app.settings.jwt_exp' else ident(key))+' = '+literal(value)+';')
    return '\n'.join(out)+'\n'


def public_acl_sql(public,role_names):
    need(public.get('databaseOwner')=='postgres' and public.get('owner') in ('postgres','pg_database_owner')
         and public.get('acl'),'public_origin')
    owner=public['owner']
    if owner=='pg_database_owner':
        expected={(owner,'','USAGE',False),(owner,owner,'CREATE',False),(owner,owner,'USAGE',False)}
        expected.update((owner,grantee,'USAGE',False) for grantee in ('postgres','anon','authenticated','service_role'))
        need(isinstance(public['acl'],list) and len(public['acl'])==7
             and all(isinstance(row,list) and len(row)==4 and all(isinstance(x,str) for x in row[:3])
                     and type(row[3]) is bool for row in public['acl'])
             and {tuple(row) for row in public['acl']}==expected,'public_acl')
    footer='SET ROLE postgres;\nREVOKE ALL ON SCHEMA public FROM PUBLIC,'+','.join(ident(n) for n in sorted(set(role_names+['pg_database_owner'])))+';\n'
    for grantor,grantee,privilege,grantable in public['acl']:
        need(grantor==owner and privilege in ('USAGE','CREATE') and type(grantable) is bool,'public_acl')
        footer+='GRANT '+privilege+' ON SCHEMA public TO '+(ident(grantee) if grantee else 'PUBLIC')+(' WITH GRANT OPTION' if grantable else '')+';\n'
    footer+='SET ROLE supabase_admin;\nSET search_path TO "$user", public;\n'
    return footer


def exclude_source_values(clean,forbidden):
    for secret in forbidden:
        need(secret and all(value not in clean for value in [secret,json.dumps(secret)[1:-1],literal(secret)[1:-1]]),'source_sensitive_value_remains')


PUBLIC197 = 'select jsonb_build_object(\n \'databaseOwner\',(select pg_get_userbyid(datdba) from pg_database where datname=current_database()),\n \'owner\',pg_get_userbyid(nspowner),\n \'acl\',(select jsonb_agg(v order by v::text collate "C") from\n   (select jsonb_build_array(pg_get_userbyid(a.grantor),coalesce(pg_get_userbyid(nullif(a.grantee,0)),\'\'),a.privilege_type,a.is_grantable) v\n    from aclexplode(coalesce(nspacl,acldefault(\'n\',nspowner))) a) acl))\n from pg_namespace where nspname=\'public\';'


def replay_source_public(source_public,role_names,sql):
    need(isinstance(source_public,dict) and set(source_public)=={'databaseOwner','owner','acl'},'source_public_shape')
    footer=public_acl_sql(source_public,role_names)
    observed=json.loads(sql(PUBLIC197))
    need(isinstance(observed,dict) and observed.get('databaseOwner')==source_public['databaseOwner']
         and observed.get('owner')==source_public['owner'],'public_source_identity')
    sql(footer)
    need(json.loads(sql(PUBLIC197))==source_public,'public_source_replay_mismatch')


def screen(ddl,sanitized_definition=None):
    # Fail closed on unreviewed literals. Nothing matched is printed.
    patterns = [r'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+',
                r'-----BEGIN [A-Z ]*PRIVATE KEY-----', r'(?:postgres(?:ql)?|https?)://[^\s\x27\x22/:]+:[^\s\x27\x22/@]+@',
                r'(?:sb_secret_|sk_live_|xox[baprs]-)[A-Za-z0-9_-]+', r'\b[0-9]{8,}:[A-Za-z0-9_-]{25,}\b',
                r'Bearer\s+(?!synthetic-series197\b)[A-Za-z0-9_.-]{12,}',
                r'(?im)^\s*(?:COPY|INSERT|UPDATE|DELETE|TRUNCATE|CALL|DO|CREATE\s+(?:SERVER|FOREIGN|SUBSCRIPTION|PUBLICATION)|ALTER\s+SYSTEM)\b']
    # Body statements are valid schema definitions; the last top-level rule is
    # applied by the pinned SQL lexer in the native runner, not by line regex.
    for pattern in patterns[:-1]:
        need(not re.search(pattern, ddl), 'sensitive_literal')
    # Exact public source literals: v83, v142, v209 at pinned parent485,
    # and sales-catalog-candidate.sql at pinned f7bfa79. They are validators
    # or an empty public booking-link prefix, never a captured request URL.
    public_literals={
      r'https://[^[:space:]?#]+(?:\?[^[:space:]#]*)?$',
      r'https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(/[A-Za-z0-9_./~!$&()*+,;=:@%-]*)?$',
      r'https://[^/]+)',r'https://[^[:space:]]+$',r'https://[^/?#]*@',
      'https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/index.html?org='}
    for value in re.findall(r'https?://[^\s\x27\x22<>]+', ddl,re.I):
        if value in public_literals:continue
        url=urlsplit(value)
        need(not url.username and not url.password and not url.query and not url.fragment
             and value=='https://series197.invalid/telegram', 'unreviewed_url_literal')
    credential_text=ddl
    if sanitized_definition is not None:
        need(ddl.count(sanitized_definition)==1,'sanitized_definition_occurrence')
        credential_text=ddl.replace(sanitized_definition,'',1)
    need(not re.search(r'(?i)(?:authorization|api[_-]?key|access[_-]?token|client[_-]?secret|password|x-booking-secret)\\?[\x27\x22]?\s*(?::=|=>|[:=])\s*\\?[\x27\x22]?[A-Za-z0-9_./+-]+',credential_text),'unreviewed_sensitive_assignment')
    need(not re.search(r'(?im)^\s*(?:CREATE|ALTER)\s+(?:ROLE|USER)\b[^;]*\bPASSWORD\b', ddl), 'role_password')
    need(len(re.findall(r'(?im)^CREATE SCHEMA "public"(?: AUTHORIZATION "(?:postgres|pg_database_owner)")?;', ddl)) == 1, 'public_schema')
    need('minuta_migration_guard' not in ddl, 'guard_schema_export')


def main():
    need(sys.platform == 'linux' and len(sys.argv) == 4, 'invocation')
    container, output = sys.argv[1], Path(sys.argv[2])
    source_checkpoint=json.loads(Path(sys.argv[3]).read_text())
    need(isinstance(source_checkpoint,dict) and set(source_checkpoint)=={'settings','public'},'source_checkpoint')
    source_settings=source_checkpoint['settings']
    source_public=source_checkpoint['public']
    need(re.fullmatch('[0-9a-f]{64}', container), 'container_id')
    need(output.is_absolute() and output.is_dir() and not output.is_symlink(), 'output_directory')
    docker = ['docker','--host','unix:///var/run/docker.sock']
    def run(args, payload=None, limit=70*1024*1024):
        result = subprocess.run(docker+args, input=payload, capture_output=True, timeout=180, env={'PATH':os.environ['PATH'],'HOME':str(output)})
        need(result.returncode == 0 and not result.stderr and len(result.stdout) <= limit, 'private_command')
        return result.stdout
    def sql(query):
        return run(['exec','-i',container,'psql','-X','-qAt','-w','-h','/var/run/postgresql','-U','supabase_admin','-d','eldion_rehearsal','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate'], ('SET search_path TO "$user", public;\n'+query).encode()).strip()
    need(sql("select current_database()='eldion_rehearsal' and current_user='supabase_admin' and inet_client_addr() is null and current_setting('max_worker_processes')='0' and current_setting('cron.launch_active_jobs')='off' and not exists(select from pg_foreign_server) and not exists(select from pg_subscription);") == b't', 'source_guard')
    need(sql("""select count(*)=2 and bool_and(t.tgnargs=1 and t.tgenabled='O'
      and t.tgargs=convert_to('service_role','UTF8')||decode('00','hex')
      and t.tgrelid='storage.buckets'::regclass and
       ((t.tgname='protect_bucket_control_insert' and t.tgtype=7 and t.tgfoid='storage.protect_bucket_control_columns()'::regprocedure)
        or(t.tgname='protect_bucket_control_update_role' and t.tgtype=17 and t.tgfoid='storage.enforce_bucket_lifecycle_service_role()'::regprocedure)))
      from pg_trigger t where not t.tgisinternal and t.tgnargs<>0 and not(t.tgrelid='public.bookings'::regclass and t.tgname='new_booking_telegram');""")==b't','other_trigger_arguments')
    role_names=json.loads(sql("select json_agg(rolname order by rolname) from pg_roles where rolname !~ '^pg_';"))
    replay_source_public(source_public,role_names,sql)
    sql(settings_sql(source_settings,'eldion_rehearsal',role_names,True))
    settings_query="select coalesce(jsonb_agg(jsonb_build_array(setdatabase=0,coalesce(pg_get_userbyid(nullif(setrole,0)),''),setconfig) order by setdatabase=0,coalesce(pg_get_userbyid(nullif(setrole,0)),'')),'[]'::jsonb) from pg_db_role_setting where setdatabase=0 or setdatabase=(select oid from pg_database where datname=current_database());"
    need(json.loads(sql(settings_query))==source_settings,'source_settings_parity')
    row = json.loads(sql("""select json_build_object('schema',n.nspname,'table',c.relname,'name',t.tgname,'function',t.tgfoid::regprocedure::text,'type',t.tgtype,'nargs',t.tgnargs,'enabled',t.tgenabled,'args',replace(encode(t.tgargs,'base64'),E'\\n',''),'definition',pg_get_triggerdef(t.oid,false)) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='bookings' and t.tgname='new_booking_telegram' and not t.tgisinternal;"""))
    clean_definition = sanitized_trigger(row)
    raw_args=base64.b64decode(row['args']).decode().split('\x00')[:-1]
    raw_headers=unique_json(raw_args[2])
    forbidden=[raw_args[0]]+[v for k,v in raw_headers.items() if k.lower() in ('authorization','apikey','x-booking-secret')]
    forbidden += [x[7:] for x in forbidden if x.startswith('Bearer ')]
    inventory = sql("select json_agg(json_build_array(tgname,tgenabled,case when tgname='new_booking_telegram' then "+literal(clean_definition)+" else pg_get_triggerdef(oid,false) end) order by tgname collate \"C\")::text from pg_trigger where tgrelid='public.bookings'::regclass and not tgisinternal;")
    rows = json.loads(inventory)
    need(len(rows) == 28 and all(r[1] == 'O' for r in rows) and sum(r[0]=='new_booking_telegram' for r in rows) == 1, 'trigger_inventory')
    role_data = json.loads(sql("""select json_build_object('roles',(select json_agg(json_build_array(rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls,rolconfig) order by rolname collate "C") from pg_roles where rolname !~ '^pg_'), 'memberships',(select json_agg(json_build_array(pg_get_userbyid(roleid),pg_get_userbyid(member),pg_get_userbyid(grantor),admin_option,inherit_option,set_option) order by (grantor='supabase_admin'::regrole) desc,roleid,member,grantor) from pg_auth_members));"""))
    prelude = roles_sql(role_data)
    prelude += settings_sql(source_settings,'eldion-series-fixture',role_names,False)
    prelude += 'ALTER DATABASE "eldion-series-fixture" OWNER TO "postgres";\n'
    public=json.loads(sql(PUBLIC197))
    need(public==source_public,'public_source_drift')
    footer=public_acl_sql(public,role_names)
    pg = ['exec',container,'pg_dump','-U','supabase_admin','-h','/var/run/postgresql','-d','eldion_rehearsal','--schema-only','--quote-all-identifiers','--no-publications','--no-subscriptions','--no-tablespaces','--exclude-schema=minuta_migration_guard','--format=custom','--file=/tmp/series197-owner.dump']
    run(pg)
    toc = run(['exec',container,'pg_restore','--list','/tmp/series197-owner.dump']).decode()
    selected = []
    removed = 0
    for line in toc.splitlines():
        if re.fullmatch(r'[0-9]+; [0-9]+ [0-9]+ TRIGGER public bookings new_booking_telegram [a-z_][a-z0-9_]*', line):
            removed += 1
        else:
            selected.append(line)
    need(removed == 1, 'trigger_toc')
    run(['exec','-i',container,'sh','-c','umask 077; cat > /tmp/series197-owner.list'], ('\n'.join(selected)+'\n').encode())
    ddl = run(['exec',container,'pg_restore','--schema-only','--use-list=/tmp/series197-owner.list','--file=-','/tmp/series197-owner.dump']).decode()
    need('CREATE TRIGGER "new_booking_telegram"' not in ddl, 'trigger_toc_exclusion')
    count_public=len(re.findall(r'(?im)^CREATE SCHEMA "public";',ddl))
    need(count_public in (0,1),'public_schema_count')
    if count_public==0:prelude+='CREATE SCHEMA "public" AUTHORIZATION '+ident(public['owner'])+';\n'
    clean = prelude+ddl+'\n'+footer+clean_definition+';\n'
    exclude_source_values(clean,forbidden)
    screen(clean,clean_definition)
    payload = clean.encode('utf8')
    need(len(payload) <= 64*1024*1024, 'schema_size')
    with (output/'schema.sql').open('xb') as f:
        f.write(payload)
    os.chmod(output/'schema.sql', 0o600)
    access_query=(output/'access197.sql').read_text()
    proof = {'schemaSHA256':sha(payload),'triggerSHA256':sha(inventory),'accessSHA256':sha(sql(access_query)),'triggers':28,'sanitizedTriggers':1,'sourceRowsExported':False,'roles':len(role_data['roles']),'memberships':len(role_data['memberships'])}
    with (output/'projection.json').open('x',encoding='utf8') as f:
        json.dump(proof,f)


if __name__ == '__main__':
    try:
        main()
    except Refused as error:
        print('SERIES197_SCHEMA_REFUSED '+str(error), file=sys.stderr)
        sys.exit(1)
    except Exception:
        print('SERIES197_SCHEMA_REFUSED unclassified', file=sys.stderr)
        sys.exit(1)
