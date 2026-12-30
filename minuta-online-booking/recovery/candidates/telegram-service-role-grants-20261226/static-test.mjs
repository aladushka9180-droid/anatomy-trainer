import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const forward = readFileSync(join(root, "forward.sql"), "utf8");
const rollback = readFileSync(join(root, "rollback.sql"), "utf8");
const verify = readFileSync(join(root, "verify.sql"), "utf8");
const readme = readFileSync(join(root, "README.md"), "utf8");

for (const name of readdirSync(root)) {
  assert.doesNotMatch(name, /^\d{14}[-_]/, `migration number must not be assigned: ${name}`);
}
assert.match(forward, /UNNUMBERED CANDIDATE/);
assert.match(forward, /revoke all on table public\.minuta_telegram_grant_install_state/);
assert.match(forward, /telegram_grant_public_acl_drift/);
assert.match(forward, /relrowsecurity/);
assert.match(forward, /telegram_grant_install_state_drift/);
assert.match(forward, /telegram_grant_requires_service_role_bypassrls/);
for (const [table, privilege] of [
  ["client_telegram_subscriptions", "select"],
  ["client_telegram_subscriptions", "insert"],
  ["client_telegram_subscriptions", "update"],
  ["telegram_notification_log", "select"],
]) {
  assert.ok(
    forward.includes(`grant ${privilege} on table public.${table} to service_role`),
    `missing minimal grant ${privilege} on ${table}`,
  );
}
assert.doesNotMatch(forward, /grant\s+(all|delete|truncate|references|trigger)/i);
assert.doesNotMatch(forward, /grant\s+[^;]*\b(delete|truncate|references|trigger)\b[^;]*to\s+service_role/i);
assert.match(forward, /jsonb_build_object/);
assert.match(forward, /to_jsonb\(v_sub\)/);
assert.match(forward, /to_jsonb\(v_log\)/);
assert.match(forward, /notify pgrst,'reload schema'/);

assert.match(rollback, /v_state\.added_privileges/);
assert.match(rollback, /jsonb_array_elements_text/);
assert.match(rollback, /revoke %s on table public\.client_telegram_subscriptions from service_role/);
assert.match(rollback, /revoke %s on table public\.telegram_notification_log from service_role/);
assert.match(rollback, /drop table public\.minuta_telegram_grant_install_state/);
assert.doesNotMatch(rollback, /revoke\s+all\s+on\s+table\s+public\.(client_telegram_subscriptions|telegram_notification_log)/i);
assert.doesNotMatch(rollback, /delete\s+from|truncate|drop\s+table\s+public\.(client_telegram_subscriptions|telegram_notification_log)/i);
assert.match(rollback, /added not in\('SELECT','INSERT','UPDATE'\)/);

assert.match(verify, /begin read only/i);
assert.match(verify, /has_table_privilege\('service_role'/);
assert.match(verify, /has_table_privilege\('anon'/);
assert.match(verify, /has_table_privilege\('authenticated'/);
assert.doesNotMatch(
  verify,
  /^\s*(insert|update|delete|grant|revoke|create|drop|alter)\b/im,
);
assert.match(readme, /ранее выданные права|сохраня/);
assert.match(readme, /Не назначать номер|номер выпуска/);

console.log("telegram-service-role-grants static checks: OK");
