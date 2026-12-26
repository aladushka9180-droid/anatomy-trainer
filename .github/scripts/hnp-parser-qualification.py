"""Fixed synthetic parser qualification ONLY; no data input, SQL/DB or subprocess.

ROOT must stage the exact public wheel into the named sibling directory first.
This is not the sealed handler collector, graph visitor, or an admission gate.
"""
import hashlib
import json
import platform
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FIXTURE = '''create function public.synthetic_sealed_probe() returns trigger language plpgsql as $$
begin
 if new.id is not null then
  insert into synthetic.target_a(id) values(new.id);
 else
  insert into synthetic.target_b(id) values(new.id);
 end if;
 return new;
end $$;'''
SEQUENTIAL = '''create function public.synthetic_sealed_probe() returns trigger language plpgsql as $$
begin
 insert into synthetic.target_a(id) values(new.id);
 insert into synthetic.target_b(id) values(new.id);
 return new;
end $$;'''
DYNAMIC = '''create function public.synthetic_dynamic_probe() returns trigger language plpgsql as $$
begin
 execute 'select 1';
 return new;
end $$;'''

def require(condition):
    if not condition:
        raise RuntimeError('fixed_synthetic_check_refused')

def walk(value):
    if isinstance(value, dict):
        yield value
        for item in value.values():
            yield from walk(item)
    elif isinstance(value, list):
        for item in value:
            yield from walk(item)

def fragments(tree):
    result = []
    for item in walk(tree):
        if 'PLpgSQL_expr' in item:
            expr = item['PLpgSQL_expr']
            require(isinstance(expr, dict) and isinstance(expr.get('query'), str))
            mode = expr.get('parseMode')
            require(type(mode) is int and mode in (0, 2))
            result.append((mode, expr['query']))
    return result

def count(tree, key):
    return sum(key in node for node in walk(tree))

def main():
    require(len(sys.argv) == 1)
    linux = sys.platform == 'linux'
    require(linux or sys.platform == 'win32')
    require(sys.implementation.name == 'cpython')
    require(sys.version_info[:2] == ((3, 12) if linux else (3, 14)))
    require(platform.machine().lower() in ('x86_64', 'amd64'))
    release = json.loads((HERE / 'runtime-pins.json').read_bytes())
    target = release['linux' if linux else 'windows']
    wheel = HERE / target['filename']
    require(hashlib.sha256(wheel.read_bytes()).hexdigest() == target['sha256'])
    site = HERE / target['directory']
    for name, pin in target['modulePins'].items():
        require(hashlib.sha256((site / name).read_bytes()).hexdigest() == pin)
    sys.path.insert(0, str(site))
    import pglast
    from pglast import parser
    require(Path(pglast.__file__).resolve().is_relative_to(site.resolve()))
    require(Path(parser.__file__).resolve().is_relative_to(site.resolve()))
    require(pglast.__version__ == 'v7.25')
    require(tuple(parser.get_postgresql_version()) == (17, 7))
    passed = []
    require(type(parser.parse_sql(FIXTURE)[0].stmt).__name__ == 'CreateFunctionStmt')
    passed.append('outer_function_sql')
    tree = json.loads(parser.parse_plpgsql_json(FIXTURE))
    require(tree == pglast.parse_plpgsql(FIXTURE))
    passed.append('native_json_and_wrapper_agree')
    require(count(tree, 'PLpgSQL_function') == 1 and count(tree, 'PLpgSQL_stmt_if') == 1)
    require(count(tree, 'PLpgSQL_stmt_execsql') == 2 and count(tree, 'PLpgSQL_stmt_return') == 1)
    passed.append('conditional_two_insert_paths_and_return')
    parts = fragments(tree)
    require(len(parts) == 4 and sorted(mode for mode, query in parts) == [0, 0, 2, 2])
    for mode, query in parts:
        parsed = parser.parse_sql(query if mode == 0 else 'SELECT ' + query)
        require(len(parsed) == 1)
        require(type(parsed[0].stmt).__name__ == ('InsertStmt' if mode == 0 else 'SelectStmt'))
    passed.append('all_four_embedded_sql_or_expression_fragments')
    sequential = pglast.parse_plpgsql(SEQUENTIAL)
    require(count(sequential, 'PLpgSQL_stmt_if') == 0 and count(sequential, 'PLpgSQL_stmt_execsql') == 2)
    require(count(sequential, 'PLpgSQL_stmt_return') == 1)
    require(len(fragments(sequential)) == 3)
    passed.append('sequential_two_insert_effects')
    dynamic = pglast.parse_plpgsql(DYNAMIC)
    require(count(dynamic, 'PLpgSQL_stmt_dynexecute') == 1)
    passed.append('dynamic_sql_remains_distinguishable_not_approved')
    try:
        parser.parse_sql('insert into synthetic.target_a(id) values (')
    except pglast.Error:
        passed.append('malformed_embedded_sql_refused')
    else:
        require(False)
    try:
        pglast.parse_plpgsql(FIXTURE.replace('if new.id is not null then', 'if then'))
    except pglast.Error:
        passed.append('malformed_plpgsql_refused')
    else:
        require(False)
    for mutation in ({'PLpgSQL_expr': {'query': '1', 'parseMode': 99}}, {'PLpgSQL_expr': {'parseMode': 0}}):
        try:
            fragments(mutation)
        except RuntimeError:
            pass
        else:
            require(False)
    passed.append('unknown_fragment_mode_or_missing_query_refused')
    require(len(passed) == 9)
    print(json.dumps({
        'protocol': 'hnp-fixed-parser-qualification-v1',
        'status': 'SYNTHETIC_LINUX_RUNTIME_PASS_SEALED_STAGE_NOT_ADMITTED' if linux else 'WINDOWS_SYNTHETIC_PASS_LINUX_PENDING',
        'syntheticOnly': True, 'platform': sys.platform,
        'pythonVersion': platform.python_version(), 'parserVersion': pglast.__version__,
        'postgresGrammarVersion': list(parser.get_postgresql_version()),
        'wheelSHA256': target['sha256'],
        'passedCount': len(passed), 'checks': passed,
        'actualHandlerRead': False, 'actualGraphUnderstood': False,
        'captureAdmitted': False, 'authSyntheticMayBePrepared': False,
    }))

if __name__ == '__main__':
    try:
        main()
    except BaseException:
        print('HNP_FIXED_SYNTHETIC_PARSER_REFUSED', file=sys.stderr)
        raise SystemExit(1) from None
