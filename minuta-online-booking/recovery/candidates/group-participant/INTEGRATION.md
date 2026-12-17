# Groups 19/25 SOURCE handoff

Single release owner retains main, HTML, versions, CI, production and public acceptance. This candidate author changes none of those. Baseline is main `242ffc8d9bf87582a8e3d7bd85de4357a8646695` / v1133; accepted archive-18 pagination is preserved. The authorized review correction adds narrow group compatibility in finance-center-provider.js and notification-center.js; reconcile those two files with the owner's current integrated source before publication.

## Runtime hookup (owner only)

Load `group-management.css` and `group-management.js` before the existing `group-bookings.js` in Pro. Add these two assets to the existing optional feature/cache list with the owner's next cache version. No new provider.js option or global CSS change is required. The modified group provider controller detects `window.MinutaGroupManagement`, passes existing scoped readers/writers/session context, and preserves public group registration behavior. An old controller without the addon retains its old UI; the new controller falls back to the existing v80 admin RPC only on a missing candidate RPC and presents addons as unavailable.

New manager controls: display hidden events; reasoned hide/restore of cancelled erroneous events; per-participant due terms, explicit completed-service accrual, receipts, partial refund and whole charge void; loaded-page sums and reminder history. Specialist receives no financial data or controls. Inputs remain real forms and request payloads are durably stored in sessionStorage before sending, preserving exact request IDs on uncertain retry. A confirmed scoped server receipt is required for success. External payment gateways, refunds and delivery activation are not invoked by these controls.

## SQL candidate (NOT numbered / NOT approved for production)

Generate in this order:

1. `node minuta-online-booking/scripts/build-group-finance-candidate.cjs`
2. `node minuta-online-booking/scripts/build-group-reminder-candidate.cjs`
3. `node minuta-online-booking/scripts/build-group-archive-candidate.cjs`

Review/apply only on the separately approved offline restored copy in order finance, reminder, archive. Exact original function security/body/owner and known final transaction/outbox checks are guarded; canonical checks and original function definitions are privately retained. Unknown schema fails. These source guards are necessary, not a substitute for inspecting the restored catalog's complete ACL/RLS/trigger/index dependency matrix. Files retain `candidate` identifiers and have no migration number.

Rollback in reverse order before any new feature data: archive, reminder, finance. Each rollback locks before its empty-history check and refuses to erase new finance/queue/audit history. After legitimate feature data, retain additive schema and correct forward; do not use an empty-candidate rollback to remove data. Existing ledger rows, ordinary booking FKs, payment-provider operations and personal posting/reversal contracts are preserved.

Hidden erroneous events must already be cancelled, with all participants cancelled. Hide is a separate auditable visibility command, not hard deletion. It leaves all rows and refund evidence in place and blocks editing/reactivating hidden events until explicit restore. New UI excludes them by default; manager-only display can recover them. An old cached admin reader may still show their cancelled record until the owner's full asset update; server guards still prevent editing them. Do not equate cancel or hide with physical deletion.

## Reminder worker integration (preparation only; DO NOT enable delivery)

`supabase/functions/notification-dispatcher/group-candidate.ts` exports a side-effect-free hook. Importing it starts nothing. Existing adapter types accept a discriminated group subject; unchanged booking jobs keep the same payload and metadata shape. The candidate uses one existing outbox/attempt table, with a closed `group_candidate` dispatcher and `group_reminder` kind, strict one-subject check and retained booking FK. Existing legacy/unified claim APIs cannot select the new jobs. Generic retry/ack/fail/receipt cannot transition them without the private scoped path.

Owner's future dispatcher hook, only AFTER a separately approved worker/schema readiness gate:

```ts
const groups = await runGroupNotificationCandidate({
  enabled: Deno.env.get('MINUTA_GROUP_CANDIDATE_ENABLED') === 'true',
  testMode: Boolean(test), channels, limit,
  rpc: (name, parameters) => rpc(name, parameters, secretKey),
  deliver: job => deliverNotification(job, configuration),
});
```

Leave the env unset/false and all `group_reminder_settings_candidate` flags false for this handoff. No browser activation function exists. Scheduling uses existing consent/active destination, master/channel settings, cutover, quiet hours, dedup and attempt leases. Private authorization is repeated immediately before calling an adapter and compares the endpoint/consent digest with its private claim digest (no destination/contact copy is stored). Unknown send/ack outcomes, including adapter-resolved network errors, become terminal delivery_unknown for every channel. Late 403 handling locks the current endpoint and compares its digest with the old lease before deactivation. Scheduler prefilter/try-lock/no-op rollback keeps covered or busy prefix subjects out of its retained lock budget. As with ordinary messaging, a revocation occurring after an external request starts cannot recall that request; this candidate makes no transactional claim across the network. Test and dry-run modes must never enable this hook. No real worker was started for qualification.

Notification workspace still returns the last 100 items; group rows identify subject_kind/group_participant_id and do not invent booking IDs. Legacy channel/message receipt lookup excludes group rows so a matching group provider ID cannot intercept a booking receipt. Historical sent receipts can be recorded through the group-specific exact outbox API even after settings are disabled; that records evidence, never delivery. Reminder overview shows last 20 rows per participant. UI/export consumers should label the closed new kind without treating sent as delivered.

## Qualification and next gates

Finance now additionally guards/snapshots/restores minuta_finance_event_rows_v163 (the exact v163 or v201 date-fixed body) and, when installed, the exact minuta_branch_finance_v201 body. New cash helper and original-function snapshot table are private. Restore gates must inventory those functions/OIDs/ACLs and the new group_notification_leases_candidate table/RLS, compare empty rollback bodies/ACLs, and include group receipt/refund scope in both organization and branch finance. Old personal services/debt formulas remain unchanged; group debt/credit is exposed in the group workspace. No activation is included.

- Existing 52 group recovery/archive pagination tests remain applicable.
- Management Node tests validate minor-unit input, persisted uncertain commands, exact retry, scope and role changes, storage failure, and malformed receipt rejection.
- Worker unit tests inject only fake RPC/adapters, verify default-off/test-mode no-op, valid subject, pre-send authorization and unknown acknowledgments; no network.
- Financial/archive and reminder SQL suites run in PGlite and separately in a newly initialized loopback-only PostgreSQL 17.6 cluster with exact data_directory/host/database validation, no inherited PG defaults. Native tests include two-connection last-seat, remaining-debt and notification-claim races. Actual old financial and notification writers are reused; the fixture is finite, not a production schema restore.
- Run `group-native-runner.cjs` with explicitly supplied existing PostgreSQL binary, pg module and output directory. It creates a new random-password cluster/port, disposes it and deletes only its checked temporary folder. No default connection is accepted. Logs never print credentials.
- Full original local UI must be checked at 390/760/1440 using a synthetic API through the shared browser queue, then independently reviewed. Publication needs owner's required CI, exact integrated manifest/cache, restored full apply/rollback/reapply/ACL gates and separate concrete production SQL authorization. No source/CI result is production or user acceptance.
