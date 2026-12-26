"""In-memory reference extraction. No CLI, file output, network or secret lookup.

GPG uses a private throwaway home and ends its own agent on every call.
"""
import hashlib,io,json,re,stat,tarfile,zipfile,zlib
PINS={'evidenceCanonicalSHA256': 'f8130f389dc011b74bf9fd6db793d35f7143314a1ffb429fc7ff7280e15b8d6b', 'artifactSHA256': '6fcf3d29cd096ee31232bdd4e07d0dbfe2fa34dda07c7fdeb3c41aa121bb62fe', 'artifactBytes': 9236259, 'revision': 'dbe58193b723fce1211390fd41ac98f1af747252', 'configPins': {'source-config/project.toml': {'source': 'supabase/config.toml', 'sha256': 'd8ab74f181f86bb358268d51b5d6b6cb12c70682aefd23572ff1c780b129811c', 'bytes': 421}, 'source-config/application.toml': {'source': 'minuta-online-booking/supabase/config.toml', 'sha256': '6864f4697563a8f717c8b019936aaec0e102d4b484175b19083aa88ba99a65f3', 'bytes': 291}}}
NAMES={'access.json.gpg','configuration.tgz.gpg','database.dump.gpg','storage-files.json.gpg','SHA256SUMS'}
CONFIG_FILES={'checkpoint','audit.sql','source-config/project.toml','source-config/application.toml',
              'source-config/revision','source-config/v204-rights','source-config/series197-settings'}
class Refused(Exception):pass
def need(ok):
    if not ok:raise Refused('OWNER197_REFERENCE_REFUSED')
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode()
def unique(rows):
    value={}
    for k,v in rows:need(k not in value);value[k]=v
    return value
def document(raw,keys):
    need(type(raw) is bytes and 0<len(raw)<=8388608 and raw.endswith(b'\n') and raw.count(b'\n')==1 and b'\r' not in raw and b'\0' not in raw)
    value=json.loads(raw,object_pairs_hook=unique);need(type(value) is dict and set(value)==set(keys));return value
def zip_ciphertexts(archive,pins):
    need(type(archive) is bytes and len(archive)==pins['artifactBytes'] and sha(archive)==pins['artifactSHA256'])
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        info=z.infolist();need(len(info)==5 and {r.filename for r in info}==NAMES)
        data={}
        for r in info:
            need(not r.is_dir() and not (r.flag_bits&1) and r.compress_type in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED)
              and not stat.S_ISLNK(r.external_attr>>16) and 0<r.file_size<=16777216)
            data[r.filename]=z.read(r)
    sums=data.pop('SHA256SUMS');need(sums.endswith(b'\n') and len(sums)<=1024)
    rows=sums.splitlines();need(len(rows)==4);seen=set()
    for row in rows:
        match=re.fullmatch(rb'([0-9a-f]{64})  (access.json.gpg|configuration.tgz.gpg|database.dump.gpg|storage-files.json.gpg)',row)
        need(match is not None);name=match[2].decode();need(name not in seen);seen.add(name);need(sha(data[name])==match[1].decode())
    need(seen==NAMES-{'SHA256SUMS'});return data
def configuration(raw,pins):
    need(type(raw) is bytes and 0<len(raw)<=16777216)
    decoder=zlib.decompressobj(31);tar=decoder.decompress(raw,33554433)
    need(decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail and len(tar)<=33554432)
    files={};dirs=set();end=0
    with tarfile.open(fileobj=io.BytesIO(tar),mode='r:') as t:
        for row in t:
            need(not row.pax_headers)
            if row.isdir():need(row.name.rstrip('/')=='source-config' and not dirs);dirs.add('source-config');continue
            need(row.isreg() and row.name in CONFIG_FILES and row.name not in files and 0<row.size<=8388608)
            stream=t.extractfile(row);need(stream is not None);files[row.name]=stream.read(row.size+1);need(len(files[row.name])==row.size)
            end=max(end,row.offset_data+((row.size+511)//512)*512)
    need(set(files)==CONFIG_FILES and dirs=={'source-config'} and len(tar)%512==0 and len(tar)-end>=1024 and not any(tar[end:]))
    need(files['source-config/revision']==(pins['revision']+'\n').encode())
    for name,p in pins['configPins'].items():need(len(files[name])==p['bytes'] and sha(files[name])==p['sha256'])
    return files
def _gpg(payload,password,maximum,encrypt=False):
    import os,subprocess,tempfile
    from pathlib import Path
    need(type(password) is bytes and 0<len(password)<=4095 and not any(v in password for v in (b'\0',b'\n',b'\r')))
    need(type(payload) is bytes and 0<len(payload)<=16777216)
    need(not encrypt or (password==b'isolated-synthetic-only' and payload==b'owner197-gpg-self-test'))
    with tempfile.TemporaryDirectory(dir='/dev/shm',prefix='o197-') as home:
        root=Path(home)
        need(stat.S_IMODE(root.stat().st_mode)==0o700)
        env={'PATH':'/usr/bin:/bin','LC_ALL':'C','HOME':home,'GNUPGHOME':home}
        rd,wr=os.pipe()
        try:
            try:
                need(os.write(wr,password+b'\n')==len(password)+1)
            finally:os.close(wr)
            args=['/usr/bin/gpg','--homedir',home,'--no-options','--batch','--no-tty','--no-symkey-cache','--pinentry-mode','loopback','--passphrase-fd',str(rd),'--no-auto-key-retrieve','--output','-']
            if encrypt:args+=['--symmetric','--cipher-algo','AES256']
            else:args+=['--max-output',str(maximum),'--decrypt']
            p=subprocess.run(args,env=env,input=payload,capture_output=True,timeout=30,close_fds=True,pass_fds=(rd,))
            need(p.returncode==0 and 0<len(p.stdout)<=maximum)
            need(not list(root.rglob('*.gpg~')))
        finally:
            os.close(rd)
            q=subprocess.run(['/usr/bin/gpgconf','--homedir',home,'--kill','gpg-agent'],env=env,input=b'',capture_output=True,timeout=10,close_fds=True)
            need(q.returncode==0 and not list(root.rglob('S.gpg-agent*')))
    need(not root.exists())
    return p.stdout
def self_test():
    body=b'owner197-gpg-self-test'
    key=b'isolated-synthetic-only'
    coded=_gpg(body,key,1048576,True)
    need(body==_gpg(coded,key,1048576,False))
    try:_gpg(coded,b'wrong-synthetic',1048576,False)
    except Refused:return
    raise Refused('SYNTHETIC_FAILURE')
def _decrypt(cipher,password,maximum):
    return _gpg(cipher,password,maximum,False)
def _extract(archive,password,pins,decrypt):
    data=zip_ciphertexts(archive,pins)
    # Only these two ciphertexts may be decrypted; dump/storage never reach backend.
    access=decrypt(data['access.json.gpg'],password,8388608)
    config=configuration(decrypt(data['configuration.tgz.gpg'],password,16777216),pins)
    a=document(access,{'roles','memberships','db','routines','relations','defaults'})
    need(all(type(a[k]) is list and a[k] for k in a))
    need(a['db'][0]=='postgres')
    settings=config['source-config/series197-settings'];document(settings,{'settings','public'})
    rights=config['source-config/v204-rights'];need(rights==b't|t|t|t|t|t|t\n')
    return {'access':access,'settings':settings,'rights':rights}
def reference(archive:bytes,password:bytes,evidence:dict)->dict[str,bytes]:
    try:
        need(type(password) is bytes and 0<len(password)<=49152 and not any(v in password for v in (b'\0',b'\n',b'\r')))
        need(type(evidence) is dict and sha(canonical(evidence))==PINS['evidenceCanonicalSHA256'])
        return _extract(archive,password,PINS,_decrypt)
    except BaseException:raise Refused('OWNER197_REFERENCE_REFUSED') from None
