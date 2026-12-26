"""Only fixed success/refusal escapes private SQL logs."""
from pathlib import Path
import re,sys
def main():
    if len(sys.argv)!=3:raise RuntimeError()
    out=Path(sys.argv[1]).read_text(encoding='utf-8');err=Path(sys.argv[2]).read_text(encoding='utf-8')
    phases=['baseline','fixed','replay','undone','reapplied']
    rows=re.findall(r'^ADDON210 (baseline|fixed|replay|undone|reapplied) slots ([1-9][0-9]*) anon_checked admin_restored rows_and_queues_unchanged$',out,re.M)
    if [p for p,n in rows]!=phases or len({n for p,n in rows})!=1:raise RuntimeError()
    if len(re.findall(r'^ADDON210_FINAL_UNDO_OK$',out,re.M))!=1:raise RuntimeError()
    errors=re.findall(r'^ADDON210 (\S+) error (\S+) budget_ms=3000$',out,re.M)
    if len(errors)>2 or len({p for p,c in errors})!=len(errors) or any(p not in ('baseline','undone') or c!='57014' for p,c in errors):raise RuntimeError()
    if out.count('ADDON210 legacy_reference_only budget_ms=30000')!=len(errors):raise RuntimeError()
    # The exact psql script is ON_ERROR_STOP except one measured legacy call.
    # Every ERROR must be that known timeout; NOTICE output remains private.
    failures=re.findall(r'(?m)^.*\b(?:ERROR|FATAL|PANIC):\s*([^\r\n]*)',err)
    if len(failures)!=len(errors) or any(not re.fullmatch(r'57014\s*',s) for s in failures):raise RuntimeError()
    print('ADDON210_FIVE_PHASES_TWO_UNDOS_OK')
if __name__=='__main__':
    try:main()
    except BaseException:
        print('ADDON210_SQL_RESULT_REFUSED',file=sys.stderr);raise SystemExit(1) from None
