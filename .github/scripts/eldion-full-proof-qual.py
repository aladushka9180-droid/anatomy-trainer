"""Synthetic Linux qualification. No production template, runner inputs or DB process."""
import ast, hashlib, json, os, re, secrets, select, shutil, signal, stat, subprocess as sp, sys, time
from pathlib import Path
IMAGE='supabase/postgres@sha256:d5424e9f4d0c21d63991c3f3dd77881f23f722c3a212452a61bc91924b79e8c8'
DATA='/var/lib/postgresql/data'
PIN='1497463a0a4a3893c5d45f637e8962ae6cd7ddbd92a301bcc6502cee42e1510e'
PASS=b'ELDION_FULL_CLEANUP_VERIFIED containers=4 socket=1 tree=absent\n'
FAIL=b'ELDION_FULL_CLEANUP_REFUSED\n'
ENV={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','HOME':'/nonexistent'}
ROLES=['db','storage','auth','rest']
# n created; expected exit; guard mode; number left for independent observer; root left.
CASES={
 'complete':(4,0,'pass',0,False),
 'before_claim':(0,1,'refuse',0,False),
 'partial_exit':(2,41,'clean_exit',0,False),
 'truncated_cid':(1,1,'refuse',1,False),
 'wrong_label':(1,1,'refuse',1,False),
 'wrong_volume_label':(0,1,'refuse',0,False),
 'other_name':(1,1,'refuse',1,False),
 'bad_fd':(1,1,'refuse',1,True),
 'uid_guard':(1,1,'refuse',1,True),
 'unsafe_mode':(1,1,'refuse',1,True),
 'daemon_identity':(1,1,'refuse',1,False),
 'term_work':(1,143,'clean_exit',0,False),
 'term_finish':(4,1,'clean_exit',0,False)
}
def need(x):
    if not x: raise RuntimeError()

def cli(*args,limit=12):
    p=sp.run(['/usr/bin/docker','--host','unix:///var/run/docker.sock',*args],env=ENV,
             stdin=sp.DEVNULL,capture_output=True,timeout=limit)
    need(p.returncode==0 and not p.stderr)
    return p.stdout.decode('utf8').strip()

def inventory():
    rows=cli('ps','-a','--no-trunc','--format','{{.ID}} {{.Names}}').splitlines()
    need(all(re.fullmatch(r'[a-f0-9]{64} [A-Za-z0-9_.-]+',r) for r in rows))
    ids=dict(r.split(' ') for r in rows)
    vs=cli('volume','ls','--format','{{.Name}}').splitlines()
    need(len(set(ids.values()))==len(rows)==len(ids) and len(vs)==len(set(vs)))
    return ids,set(vs)

def engine():
    x=cli('info','--format','{{.ID}}')
    need(re.fullmatch(r'[A-Za-z0-9:-]{16,128}',x))
    return x

def root_check(root,fd):
    st=os.fstat(fd)
    need(os.path.samestat(st,root.lstat()) and stat.S_ISDIR(st.st_mode) and st.st_uid==os.geteuid())
    need(root.resolve(strict=True)==root and re.fullmatch('/dev/shm/eldion-restore[.][a-f0-9]{8}',str(root)))
    rows=[s.split() for s in Path('/proc/self/mountinfo').read_text().splitlines()]
    need([r[r.index('-')+1] for r in rows if r[4]=='/dev/shm']==['tmpfs'])
    need(not any(r[4]==str(root) or r[4].startswith(str(root)+'/') for r in rows))

def remove_root(root,fd):
    if os.fstat(fd).st_nlink:
        root_check(root,fd)
        need(shutil.rmtree.avoids_symlink_attacks)
        shutil.rmtree(root)
    try:root.lstat()
    except FileNotFoundError:pass
    else:raise RuntimeError()
    need(os.fstat(fd).st_nlink==0)

def owned(cid,name,token):
    row,=json.loads(cli('inspect','--type','container',cid))
    c=row['Config']; h=row['HostConfig']
    need(row['Id']==cid and row['Name']=='/'+name and row['Image']==image_id)
    need(c['Labels']['eldion.qual']==token and c['Image']==IMAGE)
    need(c['Entrypoint']==['/bin/sh'] and c['Cmd']==['-ec','exec sleep 480'])
    need(h['NetworkMode']=='none' and not h.get('PortBindings') and not h['Privileged'] and h['ReadonlyRootfs'])
    need(all(x['Type']=='tmpfs' or x['Type']=='volume' and x['Name']=='eldion-socket-'+name.split('-')[-1] for x in row['Mounts']))

def volume_owner(volume,token):
    row,=json.loads(cli('volume','inspect',volume))
    need(row['Name']==volume and row['Driver']=='local' and row['Labels']['eldion.qual']==token)

def observe(names,socket,token):
    ids,vs=inventory()
    current={i:n for i,n in ids.items() if n in names}
    candidates=cli('ps','-aq','--no-trunc','--filter','label=eldion.qual='+token).splitlines()
    need(set(current)==set(candidates) and len(current)==len(candidates))
    for cid,name in current.items():
        need(cid not in ids.values())
        owned(cid,name,token)
    tagged=cli('volume','ls','-q','--filter','label=eldion.qual='+token).splitlines()
    need(tagged==([socket] if socket in vs else []))
    if tagged:volume_owner(socket,token)
    return current,bool(tagged)

def outer_cleanup(names,socket,token,recorded,original):
    need(engine()==daemon)
    pending,vol=observe(names,socket,token)
    for cid,name in pending.items():
        need(cid not in original[0] and (not recorded or recorded.get(cid)==name))
        need(engine()==daemon)
        owned(cid,name,token)
        need(cli('rm','-f',cid)==cid)
    if vol:
        need(engine()==daemon)
        volume_owner(socket,token)
        need(cli('volume','rm',socket)==socket)
    need(observe(names,socket,token)==({},False) and inventory()==original and engine()==daemon)

BODY=r'''
if [[ $test == before_claim ]];then exit 90;fi
socket=eldion-socket-$GITHUB_RUN_ID
vtag=$proof_label
if [[ $test == wrong_volume_label ]];then vtag=eldion.full=invalid;fi
docker volume create --label "$vtag" --label "eldion.qual=$token" "$socket" >/dev/null
if [[ $test != wrong_volume_label ]];then proof volume 1;fi
for role in $roles;do
  name=eldion-$role-$GITHUB_RUN_ID
  tag=$proof_label
  extra=()
  if [[ $test == other_name ]];then name=eldion-alternate-$GITHUB_RUN_ID;fi
  if [[ $test == wrong_label ]];then tag=eldion.full=invalid;fi
  if [[ $role == db ]];then extra=(--mount "type=volume,source=$socket,target=/var/run/postgresql,volume-nocopy");fi
  docker run --pull=never -d --name "$name" --cidfile "$root/.cid-$role" --label "$tag" \
    --label "eldion.qual=$token" --read-only --network none --cap-drop ALL --security-opt no-new-privileges \
    --user 65534:65534 --log-driver none --no-healthcheck --pids-limit 16 --memory 64m \
    --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=1048576 "${extra[@]}" \
    --entrypoint /bin/sh "$image" -ec 'exec sleep 480' >/dev/null
done
chmod a+rx "$root"
printf R >&"$ready"
read -r go <&"$release"
[[ $go == go ]]
case "$test" in
  complete|term_finish) exit 0;;
  partial_exit) exit 41;;
  term_work) kill -TERM "$BASHPID";exit 99;;
  wrong_volume_label) proof volume 1;exit 91;;
  truncated_cid) truncate -s 12 "$root/.cid-db";;
  bad_fd) exec {proof_fd}<&-;;
  uid_guard) exec {proof_fd}< /dev/shm;;
  unsafe_mode) chmod g+w "$root";;
  daemon_identity) claim="different ${claim#* }";;
  wrong_label|other_name) :;;
  *) exit 93;;
esac
exit 41
'''

def signal_finish(p):
    pidfd=os.pidfd_open(p.pid)
    try:
        children=Path('/proc/%d/task/%d/children'%(p.pid,p.pid))
        until=time.monotonic()+10
        while p.poll() is None and time.monotonic()<until:
            for child in children.read_text().split():
                try:cmd=Path('/proc/'+child+'/cmdline').read_bytes().split(b'\0')
                except FileNotFoundError:continue
                if cmd[:6]==[b'python3',b'-I',b'-S',b'-B',b'-',b'finish']:
                    signal.pidfd_send_signal(pidfd,signal.SIGTERM)
                    return
            time.sleep(.002)
        raise RuntimeError()
    finally:os.close(pidfd)


def enable_reaping():
    # Only this single-threaded process. Adopt orphaned descendants before any launch.
    import ctypes
    libc=ctypes.CDLL(None)
    active=ctypes.c_int()
    need(libc.prctl(36,1,0,0,0)==0)  # PR_SET_CHILD_SUBREAPER
    need(libc.prctl(37,ctypes.byref(active),0,0,0)==0 and active.value==1)
    need(signal.getsignal(signal.SIGCHLD)==signal.SIG_DFL)

def stop_writer(p):
    wait_failed=False
    if p is not None:
        if p.poll() is None:
            try:p.communicate(timeout=100)
            except Exception as e:
                wait_failed=True
                print('QUAL_DRAIN_TIMEOUT' if isinstance(e,sp.TimeoutExpired) else 'QUAL_DRAIN_REFUSED',flush=True)
                # No independent reaper or threads. The child remains ours until wait.
                if p.poll() is None:
                    try:pidfd=os.pidfd_open(p.pid)
                    except ProcessLookupError:pass
                    else:
                        try:
                            if p.poll() is None:
                                try:signal.pidfd_send_signal(pidfd,signal.SIGTERM)
                                except ProcessLookupError:pass
                        finally:os.close(pidfd)
                p.wait(timeout=15)
        need(p.poll() is not None)
    deadline=time.monotonic()+8
    while time.monotonic()<deadline:
        try:child,_=os.waitpid(-1,os.WNOHANG)
        except ChildProcessError:return wait_failed
        if not child:time.sleep(.05)
    raise RuntimeError()

def finalize(case,p,pipes,fd,root,proof,primary):
    # Neither a failed wait nor a failed cleanup may replace the first exception.
    if primary is not None:
        print('QUAL_PRIMARY_TIMEOUT' if isinstance(primary,sp.TimeoutExpired) else 'QUAL_PRIMARY_REFUSED',flush=True)
    failed=False
    for handle in pipes:
        try:os.close(handle)
        except Exception:failed=True
    stopped=False
    try:
        try:
            failed=stop_writer(p) or failed
            stopped=True
            try:outer_cleanup(*proof)
            finally:remove_root(root,fd)
        finally:os.close(fd)
    except Exception:
        failed=True
        print('QUAL_OBSERVER_REFUSED' if stopped else 'QUAL_WRITER_UNKNOWN',flush=True)
    if primary is not None:return
    need(stopped and not failed)
    print('QUAL_OBSERVER_ABSENT case='+case,flush=True)

def exercise(case,index):
    count,rc,mode,left,tree=CASES[case]
    run=os.environ['GITHUB_RUN_ID']+('%02d'%index)
    names={'eldion-'+r+'-'+run for r in ROLES+['alternate']}
    socket='eldion-socket-'+run
    token=secrets.token_hex(24)
    original=inventory()
    need(not names.intersection(original[0].values()) and socket not in original[1])
    need(observe(names,socket,token)==({},False) and engine()==daemon)
    root=Path('/dev/shm/eldion-restore.'+secrets.token_hex(4))
    root.mkdir(mode=0o700)
    fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    recorded={};p=None
    ready,w=os.pipe()
    r,release=os.pipe()
    try:
        root_check(root,fd)
        (root/'probe').write_bytes(b'empty fixture\n')
        env=dict(ENV,root=str(root),test=case,token=token,roles=' '.join(ROLES[:count]),
            GITHUB_RUN_ID=run,ready=str(w),release=str(r),image=IMAGE)
        if case=='before_claim':env['DOCKER_CONTEXT']='deliberately-not-empty'
        p=sp.Popen(['/bin/bash','--noprofile','--norc','-c',shell],stdin=sp.DEVNULL,
            stdout=sp.PIPE,stderr=sp.PIPE,env=env,pass_fds=(w,r),cwd='/')
        os.close(w);os.close(r)
        if case!='before_claim':
            need(select.select([ready],[],[],80)[0] and os.read(ready,1)==b'R')
            recorded,has_volume=observe(names,socket,token)
            need(len(recorded)==count and has_volume)
            root_check(root,fd)
            for role in ROLES[:count]:
                f=root/('.cid-'+role)
                need(f.lstat().st_uid==os.geteuid() and f.lstat().st_nlink==1)
                target='alternate' if case=='other_name' else role
                need(recorded[f.read_text().strip()]=='eldion-'+target+'-'+run)
            need(os.write(release,b'go\n')==3)
            if case=='term_finish':signal_finish(p)
        out,err=p.communicate(timeout=85)
        need(p.returncode==rc)
        need(out==(PASS if mode=='pass' else b''))
        need(err==(FAIL*(2 if case=='wrong_volume_label' else 1) if mode=='refuse' else b''))
        remaining,has_volume=observe(names,socket,token)
        need(len(remaining)==left and has_volume==(left>0 or case=='wrong_volume_label'))
        need(all(recorded.get(k)==v for k,v in remaining.items()))
        need((os.fstat(fd).st_nlink!=0)==tree and os.path.lexists(root)==tree)
    finally:
        pipes=(ready,release) if p is not None else (ready,release,w,r)
        finalize(case,p,pipes,fd,root,(names,socket,token,recorded,original),sys.exc_info()[1])

def main():
    global shell,daemon,image_id,phase
    os.umask(0o077)
    need(sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode and os.geteuid()!=0)
    need(os.stat('/dev/shm').st_uid!=os.geteuid())
    need(re.fullmatch('[1-9][0-9]+',os.environ['GITHUB_RUN_ID']))
    raw=Path(__file__).with_name('eldion-full-proof.py').read_bytes()
    need(hashlib.sha256(raw).hexdigest()==PIN)
    literals={n.targets[0].id:ast.literal_eval(n.value) for n in ast.parse(raw).body if isinstance(n,ast.Assign)}
    shell='set -Eeuo pipefail\numask 077\n'+literals['SHELL'].replace('@GUARD@',literals['GUARD'])+BODY
    enable_reaping()
    phase='engine'
    daemon=engine()
    phase='image'
    cli('pull',IMAGE,limit=240)
    row,=json.loads(cli('image','inspect',IMAGE))
    image_id=row['Id']
    need(IMAGE in row['RepoDigests'] and re.fullmatch('sha256:[a-f0-9]{64}',image_id))
    need(row['Config'].get('Volumes') in [None,{}, {DATA:{}}])
    for i,phase in enumerate(CASES):
        exercise(phase,i)
        print('QUAL_CASE_OK case='+phase,flush=True)
    print('QUAL_LIMITED_OK cases=13 nested_mount_fault=untested daemon_outage=untested')
phase='setup'
if __name__=='__main__':
    try:main()
    except BaseException:
        print('QUAL_REFUSED phase='+phase,flush=True)
        raise SystemExit(1) from None
