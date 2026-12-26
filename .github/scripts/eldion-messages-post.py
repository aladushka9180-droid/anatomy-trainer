"""Finite five-RPC admission and safe inner result/failure transport only."""
from collections import Counter
import json
import os
from pathlib import Path
import re
import stat
import sys

EXPECTED={'public.get_minuta_support_capability_v1()': {'signature': 'public.get_minuta_support_capability_v1()', 'schema': 'public', 'owner': 'postgres', 'language': 'sql', 'returnType': 'jsonb', 'argTypes': [], 'defaults': '', 'acl': [['postgres', 'authenticated', 'EXECUTE', False], ['postgres', 'postgres', 'EXECUTE', False]], 'supportOid': 0, 'variadicOid': 0, 'bodySHA256': 'c82f8b4b584fb19650cdad68f8405940c64bc9e24f437b402d2564f863e953e8', 'metadata': {'proname': 'get_minuta_support_capability_v1', 'procost': 100, 'prorows': 0, 'prokind': 'f', 'prosecdef': True, 'proleakproof': False, 'proisstrict': False, 'proretset': False, 'provolatile': 's', 'proparallel': 'u', 'pronargs': 0, 'pronargdefaults': 0, 'proallargtypes': None, 'proargmodes': None, 'proargnames': None, 'protrftypes': None, 'probin': None, 'prosqlbody': None, 'proconfig': ['search_path=""']}}, 'public.list_minuta_support_conversations_v1(timestamp with time zone,uuid,integer,text)': {'signature': 'public.list_minuta_support_conversations_v1(timestamp with time zone,uuid,integer,text)', 'schema': 'public', 'owner': 'postgres', 'language': 'plpgsql', 'returnType': 'jsonb', 'argTypes': ['timestamp with time zone', 'uuid', 'integer', 'text'], 'defaults': "NULL::timestamp with time zone, NULL::uuid, 30, ''::text", 'acl': [['postgres', 'authenticated', 'EXECUTE', False], ['postgres', 'postgres', 'EXECUTE', False]], 'supportOid': 0, 'variadicOid': 0, 'bodySHA256': '9e68bb32a0c0657a6cbd22751e00f8da136222d601c9571e3e22bfdbb02b1ffc', 'metadata': {'proname': 'list_minuta_support_conversations_v1', 'procost': 100, 'prorows': 0, 'prokind': 'f', 'prosecdef': True, 'proleakproof': False, 'proisstrict': False, 'proretset': False, 'provolatile': 's', 'proparallel': 'u', 'pronargs': 4, 'pronargdefaults': 4, 'proallargtypes': None, 'proargmodes': None, 'proargnames': ['p_before_activity', 'p_before_id', 'p_limit', 'p_query'], 'protrftypes': None, 'probin': None, 'prosqlbody': None, 'proconfig': ['search_path=""']}}, 'public.claim_minuta_support_request_v1(uuid,uuid)': {'signature': 'public.claim_minuta_support_request_v1(uuid,uuid)', 'schema': 'public', 'owner': 'postgres', 'language': 'plpgsql', 'returnType': 'jsonb', 'argTypes': ['uuid', 'uuid'], 'defaults': '', 'acl': [['postgres', 'authenticated', 'EXECUTE', False], ['postgres', 'postgres', 'EXECUTE', False]], 'supportOid': 0, 'variadicOid': 0, 'bodySHA256': '4c8aa9846eda68f35d8a7715889b80766e6becec844580c2fb762582e9aa7876', 'metadata': {'proname': 'claim_minuta_support_request_v1', 'procost': 100, 'prorows': 0, 'prokind': 'f', 'prosecdef': True, 'proleakproof': False, 'proisstrict': False, 'proretset': False, 'provolatile': 'v', 'proparallel': 'u', 'pronargs': 2, 'pronargdefaults': 0, 'proallargtypes': None, 'proargmodes': None, 'proargnames': ['p_support_request', 'p_request_id'], 'protrftypes': None, 'probin': None, 'prosqlbody': None, 'proconfig': ['search_path=""']}}, 'public.mark_minuta_support_message_read_v1(uuid,bigint)': {'signature': 'public.mark_minuta_support_message_read_v1(uuid,bigint)', 'schema': 'public', 'owner': 'postgres', 'language': 'plpgsql', 'returnType': 'jsonb', 'argTypes': ['uuid', 'bigint'], 'defaults': '', 'acl': [['postgres', 'authenticated', 'EXECUTE', False], ['postgres', 'postgres', 'EXECUTE', False]], 'supportOid': 0, 'variadicOid': 0, 'bodySHA256': '2d2cc9327b808a1d21d414aa1d3783497887df38f35da1e9d133e49627fdb6f9', 'metadata': {'proname': 'mark_minuta_support_message_read_v1', 'procost': 100, 'prorows': 0, 'prokind': 'f', 'prosecdef': True, 'proleakproof': False, 'proisstrict': False, 'proretset': False, 'provolatile': 'v', 'proparallel': 'u', 'pronargs': 2, 'pronargdefaults': 0, 'proallargtypes': None, 'proargmodes': None, 'proargnames': ['p_conversation', 'p_sequence'], 'protrftypes': None, 'probin': None, 'prosqlbody': None, 'proconfig': ['search_path=""']}}, 'public.resolve_minuta_support_request_v1(uuid,uuid)': {'signature': 'public.resolve_minuta_support_request_v1(uuid,uuid)', 'schema': 'public', 'owner': 'postgres', 'language': 'plpgsql', 'returnType': 'jsonb', 'argTypes': ['uuid', 'uuid'], 'defaults': '', 'acl': [['postgres', 'authenticated', 'EXECUTE', False], ['postgres', 'postgres', 'EXECUTE', False]], 'supportOid': 0, 'variadicOid': 0, 'bodySHA256': '228243cd1622dfaadd2b36a0570a5d5c076f76c6f6abc3f262f8c434c6289b06', 'metadata': {'proname': 'resolve_minuta_support_request_v1', 'procost': 100, 'prorows': 0, 'prokind': 'f', 'prosecdef': True, 'proleakproof': False, 'proisstrict': False, 'proretset': False, 'provolatile': 'v', 'proparallel': 'u', 'pronargs': 2, 'pronargdefaults': 0, 'proallargtypes': None, 'proargmodes': None, 'proargnames': ['p_support_request', 'p_request_id'], 'protrftypes': None, 'probin': None, 'prosqlbody': None, 'proconfig': ['search_path=""']}}}
FILES=['message-support-lifecycle-candidate.sql', 'message-support-lifecycle-rollback.sql', 'message-support-lifecycle-inspect.sql', 'message-support-lifecycle-rehearse.psql']
STATES={'42501','55000','57014','42883','42704','55P03','40P01','P0001','XX000'}

def need(ok):
    if not ok:raise RuntimeError()

def signature(s):
    need(isinstance(s,str))
    s=s.replace(', ', ',')
    return s if s.startswith('public.') else 'public.'+s

def routine_rows(rows):
    need(isinstance(rows,list) and bool(rows))
    result=[]
    for row in rows:
        need(isinstance(row,list) and len(row)==3)
        row=list(row)
        if row[-1] is not None:row[-1]=sorted(row[-1])
        result.append(json.dumps(row,separators=(',',':'),ensure_ascii=True))
    return Counter(result)

def filter_inventory(metadata,target,result):
    need(isinstance(metadata,list) and len(metadata)==5)
    observed={row['signature']:row for row in metadata}
    need(len(observed)==5 and set(observed)==set(EXPECTED))
    need(observed==EXPECTED) # All normalized pg_proc fields and exact body SHA.
    need(set(target)==set(result)=={'roles','memberships','db','routines','relations','defaults'})
    need(not any(signature(row[0]) in EXPECTED for row in target['routines']))
    filtered=[];removed=[]
    for row in result['routines']:
        key=signature(row[0])
        if key in EXPECTED:
            need(row[1]=='postgres' and sorted(row[2] or [])==['authenticated=X/postgres','postgres=X/postgres'])
            removed.append(key)
        else:filtered.append(row)
    need(len(removed)==5 and len(set(removed))==5 and set(removed)==set(EXPECTED))
    # A sixth/new routine or ANY changed existing owner/ACL remains and refuses.
    need(routine_rows(filtered)==routine_rows(target['routines']))
    output=dict(result);output['routines']=filtered
    return output

def read_private(path,maximum=65536):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as f:
        info=os.fstat(f.fileno())
        need(stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid() and stat.S_IMODE(info.st_mode)==0o600 and info.st_size<=maximum)
        return f.read(maximum+1)

def safe_failure(root):
    stages=[p for p in root.iterdir() if re.fullmatch(r'messages\.[A-Za-z0-9]{8}',p.name) and p.is_dir() and not p.is_symlink()]
    if len(stages)!=1:return 'UNKNOWN'
    found=[]
    for name in ('guard.err','err'):
        p=stages[0]/name
        if not p.exists():continue
        raw=read_private(p)
        # SQLSTATE verbosity only. No messages/details/context/unknown values.
        found+=re.findall(rb'(?m)^.*\b(?:ERROR|FATAL|PANIC):\s*([0-9A-Z]{5})\s*$',raw)
    codes={s.decode('ascii') for s in found}
    return next(iter(codes)) if len(codes)==1 and codes<=STATES else 'UNKNOWN'

def main():
    if len(sys.argv)==4 and sys.argv[1]=='--inner':
        out=read_private(sys.argv[2]);err=read_private(sys.argv[3])
        expected=[name+': OK' for name in FILES]+['MESSAGES_ISOLATED_SQL_PASS_PENDING_PARENT_CLEANUP']
        need(not err and out.decode().splitlines()==expected)
        print('MESSAGES_INNER_PROTOCOL_OK')
    elif len(sys.argv)==4 and sys.argv[1]=='--failure':
        root=Path(sys.argv[2]);need(root.is_dir() and not root.is_symlink())
        code=safe_failure(root)
        fd=os.open(sys.argv[3],os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'w',encoding='utf-8') as f:
            json.dump({'sqlstate':code},f);f.flush();os.fsync(f.fileno())
    elif len(sys.argv)==6 and sys.argv[1]=='--post':
        metadata,target,result=[json.loads(read_private(p,16*1024*1024)) for p in sys.argv[2:5]]
        output=filter_inventory(metadata,target,result)
        fd=os.open(sys.argv[5],os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'w',encoding='utf-8') as f:json.dump(output,f)
        print('MESSAGES_FIVE_EXACT_RPC_POST_OK')
    else:raise RuntimeError()

if __name__=='__main__':
    try:main()
    except BaseException:
        print('MESSAGES_POST_OR_PROTOCOL_REFUSED',file=sys.stderr)
        raise SystemExit(1) from None
