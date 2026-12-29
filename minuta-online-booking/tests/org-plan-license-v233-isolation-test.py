"""Run v233 capacity races in a new disposable PostgreSQL 17 cluster.

No plan commands or user-provided connection strings. Requires PostgreSQL
binaries, Python 3.10+ and an unprivileged OS account. Run from the app tree:
python tests/org-plan-license-v233-isolation-test.py --bin /path/to/pg/bin
"""
import argparse
import hashlib
import json
import os
import re
import secrets
import socket
import subprocess as sp
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

if not __debug__:
    raise SystemExit("Assertions must be enabled")

APP = Path(__file__).resolve().parents[1]
PLANS = "sql-candidates/org-plan-license/apply.sql"
BASE = "tests/org-plan-license-v233-concurrency-test.mjs"
OWNER = "supabase-migration-v142.sql"


def bootstrap():
    # Share the table definitions, not the start/change/renew calls.
    text = (APP / BASE).read_text(encoding="utf-8")
    ddl = text.split("await admin.query(" + chr(96), 1)[1].split(
        "insert into public.organizations(id,status)", 1)[0]
    assert "create schema auth;" in ddl and "generate_series(1, 100)" in ddl
    assert "$" + "{" not in ddl and "change_minuta_org_plan" not in ddl
    guard = re.search(
        r"create or replace function public\.require_minuta_integration_owner_v142\([\s\S]*?from public,anon,authenticated,service_role;",
        (APP / OWNER).read_text(encoding="utf-8"),
    )[0]
    assert guard.count("create or replace function") == 1
    return ddl + guard


def oid(n):
    return f"10000000-0000-0000-0000-{n:012d}"


def uid(n):
    return f"00000000-0000-0000-0000-{n:012d}"


@contextmanager
def disposable(bin_dir, scratch, report):
    # Never inherit PGHOST, PGSERVICE, .pgpass, psqlrc or a connection URL.
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "PATH", "WINDIR", "SYSTEMROOT", "COMSPEC", "PATHEXT", "USERPROFILE",
        "SYSTEMDRIVE", "USERNAME", "LOCALAPPDATA", "APPDATA", "PROCESSOR_ARCHITECTURE",
    }}
    env.update(PGCLIENTENCODING="UTF8", PGSSLMODE="disable", PGGSSENCMODE="disable",
               LC_ALL="C", LANG="C", TEMP=str(scratch), TMP=str(scratch), PGCONNECT_TIMEOUT="4")
    cluster = scratch / "data"
    user = "postgres"
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = str(probe.getsockname()[1])

    def exe(tool):
        return str(bin_dir / (tool + (".exe" if os.name == "nt" else "")))

    def ctl(*args):
        # A detached postgres must not retain a pipe back to the test.
        sp.run([exe("pg_ctl"), "-D", str(cluster), "-w", "-t", "25", *args],
               check=True, stdin=sp.DEVNULL, stdout=sp.DEVNULL, timeout=34, env=env)

    def connect(app):
        return dict(args=[exe("psql"), "-X", "-qAt", "-w", "-v", "ON_ERROR_STOP=1",
                          "-v", "VERBOSITY=verbose", "-h", "127.0.0.1", "-p", port,
                          "-U", user, "-d", "postgres"],
                    env=dict(env, PGAPPNAME=app, PGOPTIONS="-c statement_timeout=15000 "
                             "-c lock_timeout=10000 -c idle_in_transaction_session_timeout=20000 "
                             "-c client_min_messages=warning"))

    def query(stmt, reject=False):
        result = sp.run(**connect("observe"), input=(stmt + "\n").encode(),
                        capture_output=True, timeout=32)
        if reject:
            assert is_limit(result.returncode, result.stderr), result.stderr[:300]
            return "23514"
        assert not result.returncode and not result.stderr, result.stderr[:300]
        return result.stdout.decode().strip()

    version = sp.check_output([exe("pg_ctl"), "--version"], env=env).decode().strip()
    assert re.search(r"\b17\.", version), version
    env["PGPASSWORD"] = secrets.token_urlsafe(48)
    key = scratch / "init"
    with key.open("xb") as out:
        os.chmod(key, 0o600)
        out.write((env["PGPASSWORD"] + "\n").encode())
    sp.run([exe("initdb"), "-D", str(cluster), "-E", "UTF8", "--locale=C",
            "--auth=scram-sha-256", "-U", user, "--pwfile=" + str(key)],
           check=True, env=env, stdout=sp.DEVNULL, timeout=45)
    key.unlink()
    info = sp.check_output([exe("pg_controldata"), str(cluster)], env=env)
    identifier = re.search(rb"(?m)^[^\n]+?:\s+(\d{15,22})\s*$", info)[1].decode()
    options = f"-h 127.0.0.1 -p {port} -c shared_buffers=16MB -c max_connections=8 -c timezone=UTC"
    if os.name != "nt":
        options += " -c unix_socket_directories=''"
    pid_file = cluster / "postmaster.pid"
    try:
        ctl("-l", str(scratch / "postgres.log"), "-o", options, "start")
        identity = query("""select current_setting('server_version'),system_identifier,
            inet_server_addr(),inet_server_port(),current_setting('data_directory'),
            current_user,current_database(),(select count(*) from pg_tables where schemaname='public')
            from pg_control_system();""").split("|")
        assert identity[0].startswith("17.") and identity[1:4] == [identifier, "127.0.0.1", port], identity
        assert Path(identity[4]).resolve() == cluster and identity[5:] == [user, "postgres", "0"]
        report.update(version=identity[0], system=identifier, empty=True, loopback=True)
        yield query, connect
    finally:
        if pid_file.exists():
            pid = pid_file.read_text().splitlines()
            if Path(pid[1]).resolve() != cluster or pid[3] != port or pid[5] != "127.0.0.1":
                raise RuntimeError("Cluster identity changed, no stop attempted")
            ctl("-m", "fast", "stop")
        assert not pid_file.exists()


def is_limit(code, err):
    return code == 3 and b"23514:" in err and b"plan_limit_exceeded" in err


def usage(query, org):
    return [int(x) for x in query(f"select * from minuta_org_actual_usage_v233('{org}');").split("|")]


def claim(org, resource, n):
    if resource == "staff":
        return f"insert into organization_memberships values ('{org}','{uid(n)}','specialist',true,true);"
    return f"insert into locations(organization_id,name) values('{org}','branch-{n}');"


def race(query, connect, org, isolation, resource, action):
    expected = [5, 0] if resource == "staff" else [0, 1]
    assert usage(query, org) == ([4, 0] if resource == "staff" else [0, 0])
    begin = f"begin isolation level {isolation};"
    second = begin + claim(org, resource, 34) + "commit;\n"
    pipes = dict(stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE)
    with sp.Popen(**connect("first"), **pipes) as a, sp.Popen(**connect("second"), **pipes) as b:
        try:
            a.stdin.write((begin + claim(org, resource, 33) + "select pg_backend_pid();\n").encode())
            a.stdin.flush()
            pid = int(a.stdout.readline())
            b.stdin.write(second.encode())
            b.stdin.close()
            b.stdin = None
            deadline = time.monotonic() + 6
            while True:
                waiting = query(f"""select pid from pg_stat_activity where application_name='second'
                    and wait_event_type='Lock' and wait_event='advisory'
                    and {pid}=any(pg_blocking_pids(pid));""")
                if waiting:
                    break
                if time.monotonic() >= deadline or b.poll() is not None:
                    raise RuntimeError("Second session did not wait for first")
                time.sleep(.05)
            assert int(waiting) != pid
            _, err = a.communicate((action + ";\n").encode(), timeout=9)
            assert a.returncode == 0 and not err, err[:300]
            _, err = b.communicate(timeout=15)
        finally:
            for child in (a, b):
                if child.poll() is None:
                    child.kill()
                    child.wait(5)
    retry = None
    if not b.returncode and not err:
        outcome = "accepted"
    elif is_limit(b.returncode, err):
        outcome = "23514"
    elif b.returncode == 3 and b"40001:" in err and isolation == "repeatable read":
        outcome = "40001"
        # A fresh transaction must see the winner and enforce the capacity.
        retry = query(second, reject=True)
    else:
        raise RuntimeError(err[:300])
    actual = usage(query, org)
    wanted = "accepted" if action == "rollback" else ("23514" if isolation == "read committed" else "40001")
    return dict(resource=resource, isolation=isolation, first=action, waiting=int(waiting),
                blockedBy=pid, second=outcome, retry=retry, actual=actual, expected=expected,
                ok=outcome == wanted and actual == expected)


def qualify(query, connect, report):
    query(bootstrap())
    candidate = (APP / PLANS).read_text(encoding="utf-8")
    report["sqlSha256"] = hashlib.sha256(candidate.encode()).hexdigest()
    query(candidate)
    cases = [(isolation, resource, action)
             for isolation in ("read committed", "repeatable read")
             for resource in ("staff", "locations")
             for action in ("commit", "rollback")]
    seed = ["begin;", "create table bookings(id int primary key, org uuid references organizations(id));"]
    for n in range(1, 12):
        org = oid(n)
        seed.append(f"insert into organizations(id) values('{org}');insert into bookings values({n},'{org}');")
        if n <= 9:
            seed.append(f"insert into minuta_org_plan_contour_v233(organization_id) values('{org}');")
        if n <= 8 and cases[n-1][1] == "staff":
            seed.extend(claim(org, "staff", i) for i in range(10, 14))
        if n <= 8 or n == 11:
            # Fixture states only. No start, renewal or change command.
            end = "current_date+1" if n <= 8 else "current_date"
            seed.append(f"""insert into minuta_org_licenses_v233
                (organization_id,plan,started_on,until_at,revision,updated_by)
                values('{org}','team',current_date-7,{end},1,'{uid(1)}');""")
    query("\n".join(seed + ["commit;"]))
    tables = ["bookings", "minuta_org_licenses_v233", "minuta_org_license_receipts_v233",
              "minuta_org_plan_contour_v233", "minuta_org_plans_v233"]

    def snapshot():
        return {t: hashlib.sha256(query(f"select row_to_json(x)::text from {t} x order by 1;").encode()).hexdigest()
                for t in tables}

    before = snapshot()
    folder = (APP / PLANS).parent / "capacity"
    guards = """select proname, prosrc, proacl, proconfig from pg_proc
                where pronamespace='public'::regnamespace
                and proname in ('guard_minuta_org_plan_membership_v233',
                                'guard_minuta_org_plan_location_v233') order by 1;"""
    baseline = query(guards)
    stages = []
    for name in ("apply", "rollback", "apply"):
        ddl = (folder / (name + ".sql")).read_text(encoding="utf-8")
        query(ddl)
        now = query(guards)
        assert (now == baseline) == (name == "rollback")
        assert snapshot() == before
        stages.append((name, hashlib.sha256(ddl.encode()).hexdigest(), hashlib.sha256(now.encode()).hexdigest()))
    assert stages[0] == stages[2]
    report["rehearsal"] = stages
    report["races"] = [race(query, connect, oid(i), *case) for i, case in enumerate(cases, 1)]
    for n in (9, 10, 11):
        org = oid(n)
        query("begin isolation level repeatable read;\n" +
              "\n".join(claim(org, "staff", i) for i in range(5, 56)) +
              "\n" + "\n".join(claim(org, "locations", i) for i in range(12)) + "\ncommit;")
        assert usage(query, org) == [51, 12]
    report["free"] = ["in contour without license", "outside without license", "outside expired"]
    assert before == snapshot()
    assert query("select count(*) from minuta_org_license_receipts_v233;") == "0"
    report.update(unchanged=before, receipts=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bin", type=Path, required=True, help="PostgreSQL 17 binaries")
    parser.add_argument("--temp", type=Path, help="Parent for a private temporary directory")
    args = parser.parse_args()
    report = {}
    scratch = Path(tempfile.mkdtemp(prefix="tariff-", dir=args.temp)).resolve()
    try:
        with disposable(args.bin.resolve(strict=True), scratch, report) as (query, connect):
            qualify(query, connect, report)
    finally:
        if not (scratch / "data" / "postmaster.pid").exists():
            import shutil
            shutil.rmtree(scratch)
        else:
            raise RuntimeError(f"Unconfirmed shutdown. Retained {scratch}")
    report["cleaned"] = not scratch.exists()
    print(json.dumps(report, indent=2))
    if not report["cleaned"] or not all(item["ok"] for item in report["races"]):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
