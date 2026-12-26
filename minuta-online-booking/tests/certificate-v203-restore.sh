set -euo pipefail
[[ "$db" == "eldion-db-$GITHUB_RUN_ID" && "$GITHUB_RUN_ID" =~ ^[0-9]+$ ]]
test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$db")" = none
test "$(docker inspect -f '{{len .HostConfig.PortBindings}}' "$db")" = 0
app="$GITHUB_WORKSPACE/minuta-online-booking"
cert_sql() {
  docker exec -i "$db" psql -X -Atq -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -U supabase_admin -d eldion_rehearsal "$@" 2>"$root/cert.err" || {
    grep -Eo 'ERROR:  [A-Z0-9]{5}' "$root/cert.err" | head -1 >&2 || true
    return 1
  }
}
cert_snapshot() {
  cert_sql -c 'select md5(concat((select jsonb_agg(t) from public.certificate_design_templates t),(select jsonb_agg(i) from public.certificate_design_issues i),(select jsonb_agg(d) from public.certificate_design_drafts d)))'
}
cert_rights() {
  test "$(cert_sql -c "select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like '%certificate%' and proname<>'minuta_certificate_can_read' and has_function_privilege('authenticated',oid,'execute')")" = "$1"
  test "$(cert_sql -c "select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like '%certificate%' and has_function_privilege('anon',oid,'execute')")" = 0
}
stage=v203-empty
test "$(cert_sql -c "select current_database()='eldion_rehearsal' and to_regclass('public.certificate_design_issues') is null")" = t
stage=v203-apply
cert_sql < "$app/supabase-migration-v203-certificate-designer.sql" >/dev/null
cert_rights 11
stage=v203-test
cert_sql < "$app/tests/certificate-v203-restore.sql" >/dev/null
test "$(cert_sql -c 'select (select count(*) from public.certificate_design_templates)=1 and (select count(*) from public.certificate_design_issues)=1 and (select count(*) from public.certificate_design_drafts)=1')" = t
before_cert=$(cert_snapshot)
[[ "$before_cert" =~ ^[a-f0-9]{32}$ ]]
stage=v203-rollback
cert_sql < "$app/recovery/rollback-certificate-designer-v203.sql" >/dev/null
cert_rights 0
test "$(cert_snapshot)" = "$before_cert"
stage=v203-reapply
cert_sql < "$app/supabase-migration-v203-certificate-designer.sql" >/dev/null
cert_rights 11
test "$(cert_snapshot)" = "$before_cert"
echo 'PASS v203: template, draft, single issue, replay, history, RPC grants, rollback and reapply on restored copy.'
