import hashlib,os,re,selectors,subprocess,time
def need(ok):
    if not ok:raise RuntimeError('transport')
class LiveIOExpiry(Exception):pass
def transport(container_id,check_identity,deadline):
    need(re.fullmatch('[a-f0-9]{64}',container_id))
    def call(sql, kind):
        need(kind in ('observe', 'data', 'write') and check_identity() is True)
        left = min(150, deadline - time.monotonic())
        need(left > 0)
        options = '-c log_statement=none -c log_min_error_statement=panic -c statement_timeout=120000'
        if kind != 'write':
            options += ' -c default_transaction_read_only=on'
        argv = ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', 'exec', '-i', container_id,
                'env', '-i', 'PATH=/usr/lib/postgresql/17/bin:/usr/local/bin:/usr/bin:/bin', 'HOME=/tmp',
                'PGOPTIONS=' + options, 'psql', '-X', '-qAt', '-w', '-h', '/var/run/postgresql',
                '-U', 'supabase_admin', '-d', 'eldion_rehearsal', '-v', 'ON_ERROR_STOP=1',
                '-v', 'VERBOSITY=sqlstate', '-f', '-']
        p = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             env={'PATH': '/usr/bin:/bin'}, close_fds=True, start_new_session=True, bufsize=0)
        digest, result, head, tail, total = hashlib.sha256(), bytearray(), bytearray(), b'', 0
        until = min(deadline, time.monotonic() + left)
        try:
            with selectors.DefaultSelector() as selector:
                for stream in (p.stdin, p.stdout, p.stderr):
                    os.set_blocking(stream.fileno(), False)
                selector.register(p.stdin, selectors.EVENT_WRITE, 'in')
                selector.register(p.stdout, selectors.EVENT_READ, 'out')
                selector.register(p.stderr, selectors.EVENT_READ, 'err')
                pending = memoryview(sql)
                while selector.get_map():
                    remaining = until - time.monotonic()
                    need(remaining > 0)
                    ready = selector.select(remaining)
                    if not ready:
                        need(time.monotonic() >= until and p.poll() is None)
                        need(not pending and total==0 and not p.stderr.closed)
                        p.kill()
                        need(p.wait(timeout=2)==-9)
                        need(os.read(p.stderr.fileno(),1)==b'' and os.read(p.stdout.fileno(),1)==b'')
                        raise LiveIOExpiry()
                    for key, _ in ready:
                        if key.data == 'in':
                            n = os.write(key.fd, pending[:65536])
                            need(n > 0)
                            pending = pending[n:]
                            if not pending:
                                selector.unregister(key.fileobj)
                                key.fileobj.close()
                            continue
                        chunk = os.read(key.fd, 65536)
                        if not chunk:
                            selector.unregister(key.fileobj)
                            continue
                        need(key.data != 'err')
                        total += len(chunk)
                        need(total <= (8 * 1024**3 if kind == 'data' else 65536))
                        if kind == 'data':
                            digest.update(chunk)
                            head.extend(chunk[:max(0, 17-len(head))])
                            tail = (tail + chunk)[-15:]
                        else:
                            result.extend(chunk)
            need(p.wait(timeout=max(0.01, until-time.monotonic())) == 0)
        finally:
            if p.poll() is None:
                p.kill()
            p.wait(timeout=10)
            for stream in (p.stdin, p.stdout, p.stderr):
                stream.close()
        need(check_identity() is True and time.monotonic() < deadline)
        if kind == 'data':
            need(bytes(head) == b'W4_DATA_BEGIN_V1\n' and tail == b'W4_DATA_END_V1\n')
            return digest.hexdigest(), total
        need(kind != 'write' or not result)
        return bytes(result)

    return call
