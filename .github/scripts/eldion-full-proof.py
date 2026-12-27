"""Offline transformer for the exact a81 common restore. Never invoke Docker here."""
import hashlib, os, sys
from pathlib import Path

INPUT = '0bdb94b023d918afc3fc5e971c1d3d9c26de8b7047a73562f56af869237506c8'

GUARD = r'''import os,re,sys,stat,shutil,secrets,subprocess,time

end=time.monotonic()+60
from pathlib import Path

def require(ok):
    if not ok: raise RuntimeError()

def docker(*args):
    limit=min(10,end-time.monotonic())
    require(limit>0)
    p=subprocess.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock',*args],
        stdin=subprocess.DEVNULL,capture_output=True,timeout=limit)
    require(p.returncode==0 and not p.stderr and len(p.stdout)<1048576)
    return p.stdout.decode('ascii')

def engine():
    val=docker('info','--format','{{.ID}}')
    require(re.fullmatch(r'[A-Za-z0-9:-]{16,128}\n',val))
    return val[:-1]

def inventory():
    containers=docker('ps','-a','--no-trunc','--format','{{.ID}} {{.Names}}')
    volumes=docker('volume','ls','--format','{{.Name}}')
    require(re.fullmatch(r'(?:[a-f0-9]{64} [A-Za-z0-9_.-]+\n)*',containers))
    require(re.fullmatch(r'(?:[A-Za-z0-9_.-]+\n)*',volumes))
    pairs=[line.split(' ') for line in containers.splitlines()]
    ids={i:n for i,n in pairs}
    require(len(ids)==len(set(ids.values()))==len(pairs))
    vs=set(volumes.splitlines())
    require(len(vs)==len(volumes.splitlines()))
    return ids,vs

def owned_volume(name,tag):
    fmt='{{.Name}} {{.Driver}} {{index .Labels "eldion.full"}}'
    require(docker('volume','inspect','--format',fmt,name)==name+' local '+tag+'\n')

def owned_container(cid,name,tag):
    fmt='{{.Id}} {{.Name}} {{index .Config.Labels "eldion.full"}}'
    require(docker('inspect','--type','container','--format',fmt,cid)==cid+' /'+name+' '+tag+'\n')

def cidfile(path):
    st=path.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_uid==os.geteuid() and st.st_size in (64,65))
    raw=path.read_bytes()
    require(re.fullmatch(b'[a-f0-9]{64}\n?',raw))
    return raw[:64].decode('ascii')

def identity(root,fd):
    st=os.fstat(fd)
    require(stat.S_ISDIR(st.st_mode) and st.st_uid==os.geteuid() and not st.st_mode&0o022)
    require(os.path.samestat(st,root.lstat()) and root.resolve(strict=True)==root)
    rows=Path('/proc/self/mountinfo').read_text().splitlines()
    mounts=[s.split(' ')[4] for s in rows]
    require([s.split(' - ')[1].split()[0] for s in rows if s.split(' ')[4]=='/dev/shm']==['tmpfs']
                 and not any(x==str(root) or x.startswith(str(root)+'/') for x in mounts))

def finish(root,names,volume,tag,daemon,complete):
    require(engine()==daemon)
    all_ids,volumes=inventory()
    known={}
    for role,name in names.items():
        try: cid=cidfile(root/('.cid-'+role))
        except FileNotFoundError:
            require(not complete and name not in all_ids.values())
            continue
        require(cid not in known and all_ids.get(cid)==name and cid not in all_ids.values())
        owned_container(cid,name,tag)
        known[cid]=name
    present=volume in volumes
    require(not complete or (present and len(known)==4))
    if present: owned_volume(volume,tag)
    for cid,name in known.items():
        require(engine()==daemon)
        owned_container(cid,name,tag)
        require(docker('rm','-fv',cid)==cid+'\n')
    if present:
        require(engine()==daemon)
        owned_volume(volume,tag)
        require(docker('volume','rm',volume)==volume+'\n')
    ids,vs=inventory()
    require(engine()==daemon and not set(known).intersection(ids))
    require(not set(names.values()).intersection(ids.values()) and volume not in vs)

def main(mode,run,path,fd,claim,rc):
    require(re.fullmatch('[0-9]+',run) and re.fullmatch('/dev/shm/eldion-restore[.][A-Za-z0-9]{8}',path))
    root=Path(path)
    names={k:'eldion-'+k+'-'+run for k in ('rest','auth','storage','db')}
    volume='eldion-socket-'+run
    identity(root,int(fd))
    if mode=='begin':
        daemon=engine()
        ids,vs=inventory()
        require(not set(names.values()).intersection(ids.values()) and volume not in vs)
        print(daemon+' '+secrets.token_hex(24))
        return
    try:
        daemon,tag=claim.split(' ')
        require(re.fullmatch('[0-9a-f]{48}',tag))
        if mode=='volume':
            require(engine()==daemon)
            owned_volume(volume,tag)
            return
        require(mode=='finish')
        finish(root,names,volume,tag,daemon,rc=='0')
    finally:
        if mode=='finish':
            identity(root,int(fd))
            require(shutil.rmtree.avoids_symlink_attacks)
            shutil.rmtree(root)
            try: root.lstat()
            except FileNotFoundError: pass
            else: raise RuntimeError()
            require(os.fstat(int(fd)).st_nlink==0)

if __name__=='__main__':
    try: main(*sys.argv[1:])
    except BaseException:
        print('ELDION_FULL_CLEANUP_REFUSED',file=sys.stderr)
        raise SystemExit(1) from None
'''
SHELL = r'''exec {proof_fd}<"$root"
claim=''
proof(){
  env -i PATH=/usr/bin:/bin python3 -I -S -B - "$1" "$GITHUB_RUN_ID" "$root" "$proof_fd" "$claim" "$2" <<'FULL_CLEANUP_PROOF'
@GUARD@FULL_CLEANUP_PROOF
}
cleanup(){
  local rc=$?
  trap - EXIT ERR
  trap 'rc=1' HUP INT TERM
  proof finish "$rc" || exit 1
  if [[ $rc == 0 ]]; then echo 'ELDION_FULL_CLEANUP_VERIFIED containers=4 socket=1 tree=absent'; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
[[ -z "${DOCKER_CONTEXT:-}${DOCKER_HOST:-}" ]]
export DOCKER_HOST=unix:///var/run/docker.sock
claim=$(proof begin 1)
proof_label="eldion.full=${claim#* }"
'''

def transform(raw):
    if hashlib.sha256(raw).hexdigest()!=INPUT: raise ValueError('restore pin')
    s=raw.decode('ascii')
    start=s.index('cleanup() {')
    end=s.index("trap 'printf ",start)
    s=s[:start]+SHELL.replace('@GUARD@',GUARD)+s[end:]
    if s.count('docker volume create "$socket" >/dev/null')!=1: raise ValueError('unexpected volume')
    s=s.replace('docker volume create "$socket" >/dev/null',
        'docker volume create --label "$proof_label" "$socket" >/dev/null\nproof volume 1')
    for role in ('db','storage','auth','rest'):
        old='docker run -d --name "$'+role+'"'
        if s.count(old)!=1: raise ValueError('unexpected container count')
        s=s.replace(old,old+' --cidfile "$root/.cid-'+role+'" --label "$proof_label"')
    return s.encode('ascii')

if __name__=='__main__':
    if not (sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode): raise SystemExit(1)
    file=Path(os.environ['RUNNER_TEMP'])/'restore.sh'
    if not file.is_file() or file.is_symlink() or file.stat().st_nlink!=1: raise SystemExit(1)
    file.write_bytes(transform(file.read_bytes()))
