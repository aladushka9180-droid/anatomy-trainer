# Same-location server entry point — candidate v189

## Release sequence (26 December)

This branch combines the SQL of Pro #5 and #8. Do not apply the older PRs
again. The client adapter in client #35 is required. Keep the Worker flag
absent or off throughout deployment. Do not give browser roles RPC access.

1. Verify native CI, current migration numbers, the target project, existing
   functions and grants. In particular verify the v153 atomic booking marker
   on the live single RPC (offline schema filtering omits comments).
2. On the integrated main revision run the encrypted backup and the ephemeral
   restore drill with candidate_version=v189, candidate_sha and commit_sha
   equal to that main SHA. Verify the backup digest, candidate rollback,
   reapply and role checks. Never run the drill against the live database.
3. Only the authorized Pro publisher may use the SQL emitted by
   `node minuta-online-booking/scripts/same-location-v189-bundle.mjs apply`
   after these checks. Review both directions before applying. Verify the
   wrapper grant using the real API role and refresh the REST schema.
4. Client publisher verifies the private Worker binding and deploys the
   compatible adapter with the flag off. Recheck single-master quotes.
5. Once two real bookable members share a public branch, verify both public
   services, consecutive availability, correct timezone (Europe/Samara),
   price, zero waiting and session handling on a restricted preview. Only
   create a live visit with explicit authorization. Enable the flag on the
   verified Worker only after acceptance. Roll back by disabling it first,
   then use the same generator with `rollback` to revoke both RPCs without
   deleting journals or bookings. Reconcile pending requests before retries.

This migration depends on the closed v188/v176 multi-resource route. It adds
`book_minuta_same_location_route_v189(uuid,text,text,jsonb)` for the trusted
client Worker. The wrapper accepts 2–6 items only when every item names the
same organization and location; it supplies an empty travel-transition list
to v176. The cross-location v176 RPC remains revoked for `service_role`,
`anon`, and `authenticated`. The new wrapper grants `EXECUTE` only to
`service_role`; browser roles cannot call it.

The client Worker must call the four-argument v189 wrapper and keep
`PRIMETIME_MULTI_RESOURCE_SAME_LOCATION_ENABLED` off until the production
contract, backup, rollback, access grant, and live validation are complete.
The Worker alone enforces public-session authorization and requires its
existing service-role credential. This migration does not send messages,
charge payments, create a route by itself, or configure cross-location travel.

The isolated PGlite test applies v188 and v189 twice, checks function
privileges, creates one synthetic two-performer route, rejects a cross-location
route with no rows, replays after a price change, revokes access without
removing bookings or journals, and reapplies the grant. It does not prove a
production booking or the client Worker integration.

A separate full-schema PostgreSQL 17 job now reads only the schema of the
guarded test project into a disposable localhost database. It checks v188/v189
apply twice, original RPC definitions and grants, browser/cross-location denial,
the real service-role wrapper through the existing booking function, concurrent
duplicate and competing calendar requests, and rollback/reapply with committed
bookings and journals preserved. The existing v153/v167 integration suites run
with both migrations installed. Native execution passed on 2026-10-02 at
`3bb6d45f` (Actions run `36921656346`); it is not a production backup or
restoration rehearsal.

The final contract check captures input and acknowledgements from the native
v189 wrapper, existing single-booking RPC and native booking rows for two
consecutive synthetic performers. The private client runs its actual adapter
against these captured responses and compares its emitted body to the body
executed by PostgreSQL. Exact replay must return the same bookings. The
artifact contains only disposable fixture data; client source and private
schema are not uploaded. No request reaches a public API, and the capture
transaction rolls back. Native capture passed on `c667b7d0` in Actions run
`36923410974`; the actual client adapter accepted that artifact, emitted the
identical body, and accepted exact replay on 2026-10-02. This verifies the
native JSON contract; production PostgREST and live booking remain gated.

Before production SQL: recheck the migration number against fresh `main` and
other release candidates; the sole Pro release owner must verify a fresh
closed backup, isolated restoration, apply/rollback/reapply and existing
booking paths on the target schema, then confirm the user's exact SQL
authorization. Apply v188 before v189. Keep the client flag off until both
servers and the final Worker release are checked. Operational rollback applies
`supabase-migration-v189-rollback.sql` to revoke new traffic while retaining
confirmed bookings and route journals.
