#!/usr/bin/env bash
# Run from minuta-online-booking. Render only, never connect here.
set -euo pipefail
migration=supabase-migration-v202-payroll.sql
guard=recovery/payroll-v202-check.sql
test "$(grep -c '^begin;$' "$migration")" -eq 1
test "$(grep -c '^commit;$' "$migration")" -eq 1
case "$1" in
  apply|rehearse|reapply)
    echo "begin; set local lock_timeout='4s'; set local statement_timeout='40s';"
    echo "do \$\$ begin if not pg_try_advisory_xact_lock(hashtextextended('eldion-payroll-v202',0)) then raise exception 'busy'; end if; end \$\$;"
    phase=before; if [[ "$1" == reapply ]]; then phase=rollback; fi
    echo "set local eldion.release_phase='$phase';"
    cat "$guard"
    sed '1,/^begin;$/d; /^commit;$/,$d' "$migration"
    echo "set local eldion.release_phase='after';"
    cat "$guard"
    if [[ "$1" == rehearse ]]; then echo 'rollback;'; else echo "notify pgrst, 'reload schema'; commit;"; fi
    ;;
  before|after|rollback)
    echo "begin read only; set local eldion.release_phase='$1';"
    cat "$guard"
    echo 'rollback;'
    ;;
  *) exit 2;;
esac
