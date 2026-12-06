# Lossless migration to Sites-managed storage

This is a private, operator-run maintenance protocol, not a public API or a normal request handler. `worker/storage-migration.js` does not deploy, fetch credentials, call a provider, or write files. No production snapshot belongs in Git, build output, logs, PRs, or portfolio evidence. The existing `cloudflare/import.mjs` is not a cutover tool: its five-table/25,000-row import omits subscriber/schedule state and SQLite rowids.

## Activation requirements

The Sites database may become primary only after the complete authoritative Cloudflare application database has been exported, verified and promoted. A healthy new database or an old native snapshot cannot establish historic completeness. If the Free account currently refuses reads, keep history/email recovery explicitly incomplete until a supported control-plane export, a verified backup, or quota reset permits full recovery. Do not upgrade billing.

Two independent facts are required: every source record was recovered, and the source event sequence used by subscriber cursors was preserved. Ordinary SQL dumps may omit implicit `road_events.rowid`. Re-importing their INSERT statements assigns new contiguous rowids and can silently skip or replay alerts when old subscriber cursors are retained. Never assert that old rowids were contiguous, had no holes, or matched dump order without source evidence. A SQL dump alone is insufficient if it lacks the original rowids. Obtain an explicit paged original `CAST(rowid AS TEXT),id` map from the authoritative source (including a full count/digest), a supported export preserving rowids, or an equivalent verified backup. Match every logical event ID exactly once and preserve the original rowid before creating a complete migration manifest. Do not reset cursors to the newest imported event or replay all historical rows as a substitute.

## Freeze and inventory

1. Stop the Cloudflare cron's mutation/sending path, manual runs, test sends, subscriber preference/unsubscribe writes and any other source writers. Stop target cron/writes/mail as well. Use a durable maintenance fence validated by every mutating route; changing an environment label alone is not a writer fence. Wait for current fetch/send work and leases to finish. Resolve uncertain provider requests using their existing outbox IDs/receipts; never retry with a new ID.
2. Keep a private full official source export and native target backup before changes. Do not print their contents. Use private owner-only temporary files if an external exporter requires files. The module itself can stream messages without files.
3. Identify the authoritative physical source DB and target Sites DB. Keep both IDs in the operator receipt. Use a unique 8–32-character lowercase alphanumeric migration ID and private freeze token for this maintenance session. `confirmedFrozen:true` is an operator attestation; the library cannot stop external writers. Its active-lease check and second content pass add detection, not a replacement for the fence.
4. Apply the current schema to the native database through normal Sites schema migrations first. Do not overwrite Sites' migration journal with Cloudflare's journal. `inspectStorage` inventories every application table, columns, indexes and row bounds; rejects unreviewed application tables/triggers/unsupported rowid schemas; and includes supported source migration journals for archival. Unknown tables require explicit review and `additionalTables`; never omit them silently. The application has `subscribers` profiles, not a separate source-owned profile table.

## Stream, stage and verify

```js
const maintenance = {
  confirmedFrozen: true,
  sourceId: '<authoritative-physical-database-id>',
  freezeToken: '<private-maintenance-session-value>',
  migrationId: '<unique-lowercase-session-id>',
  pageRows: 50
};
for await (const message of exportStorage(sourceDB, maintenance)) {
  // Keep this transport service-authenticated and private. No public endpoint.
  if (message.type === 'header') await beginImport(targetDB, message.header, maintenance);
  if (message.type === 'page') await importPage(targetDB, message);
  if (message.type === 'manifest') await verifyImport(targetDB, message, maintenance);
}
```

The source DB adapter must query the actual frozen authoritative database, or an independently verified complete copy with original rowids. Merely labeling a newly restored SQL dump `sourceId` does not establish provenance. Do not call exportStorage on an incomplete/re-numbered dump and describe it as authoritative.

Every page includes explicit rowids and storage-typed cells. Integers use decimal text, so 64-bit values survive JavaScript transport. NULL, Unicode, embedded NUL, and blobs remain distinct. Pages use keyset pagination, not OFFSET or a total-row cap. A page too large for private transport fails explicitly; retry the entire export with a smaller row limit or reviewed byte limit. There is no silent row truncation. Failed/interrupted streams have no complete manifest.

The importer creates isolated staging tables. A page's rows and durable receipt commit atomically. An exact retry is safe; conflicting or out-of-order retries fail. Stage completion requires a manifest matching all actual imported rows, counts, schema identity, per-table content hashes and rowids. The exporter re-reads all source content before producing its complete manifest to detect in-place changes. The source remains fenced afterwards; the final operator receipt should include source/control-plane backup identifiers and the manifest digest.

The complete inventory includes:

- `road_events`, including `published`, all historic baselines/posts and original rowids;
- `road_state`, including relay/checkpoint/materialized public snapshots, complete JSON bytes;
- `monitor_runs`, `monitor_locks`, `monitor_settings`, and `monitor_schema` when present;
- `subscribers`: IDs, hashed `user_key`, exact address/preferences/version, cursor, enabled state, and scan/delivery times;
- `delivery_schedule`: preparation/fairness/due times;
- `email_outbox`: event/member IDs, complete frozen payload, state, attempts, original first attempt, due time, accepted provider receipt, subscriber ID and policy stamp;
- supported source schema journals, retained as separate source audit tables.

Do not regenerate outbox IDs, payloads or policy stamps. Resend idempotency uses `tahoe-alert/<outbox.id>`; an uncertain retry must retain its original first-attempt time and key. Existing retry-window policy still applies. Migration itself sends zero mail.

## Native data conflicts and promotion

Run `targetConflicts(targetDB, migrationId)` before promotion. Target event/subscriber/outbox/schedule rows must already be contained exactly in source staging, including original rowids. Native-only events or sequence collisions block promotion; reconcile them in a separately reviewed offline union with an explicit event-ID/sequence/cursor mapping. Do not append old native history above a subscriber cursor, use `INSERT OR IGNORE`, discard it, or silently reset cursors.

For known obsolete native configuration/state/run logs only, the operator may explicitly pass `quarantineTargetTables`. The allowlist is narrow and excludes event history, subscribers, outbox and schedules. Those native tables remain intact under `__tahoe_backup_<migration-id>_<table>`, with the decision recorded in the proof. Source schema journals remain under `__tahoe_source_<migration-id>_<journal>`; native platform journals stay canonical and unchanged. Inspect any quarantined run logs separately when reviewing historic monitor receipts. Backups are not automatically deleted.

```js
const proof = await promoteImport(targetDB, migrationId, {
  ...maintenance,
  targetId: '<sites-physical-database-id>',
  credentialContinuityVerified: true,
  quarantineTargetTables: ['road_state', 'monitor_settings'] // only reviewed conflicts
});
```

Before setting `credentialContinuityVerified:true`, compare privately that the exact old `MONITOR_SERVICE_TOKEN` is preserved at the Site and the Cloudflare relay. Existing unsubscribe URLs are HMAC-SHA256 signatures of `unsubscribe:<subscriber.id>` using that token. Preserve the existing sender/relay credential chain without including secret values in snapshots. Keep the fixed sender, single recipient per provider request and the same 100/day quota policy. A new token breaks old unsubscribe links. The attestation is an operator check, not proof generated by this module.

Offline promotion re-reads staged data and rejects new conflicts. The temporary Worker API instead uses the durable bounded verifier and its staging write lock, then promotes without repeating an unbounded scan. Its staging tables must remain accessible only to this maintenance protocol; direct administrative changes invalidate verification. All application table swaps, old target retention, explicit index recreation and the proof write occur in one D1 transactional `batch()`. An index/constraint/write failure rolls the entire promotion back. No source row is deleted. Staging or backups can occupy significant storage, so confirm free capacity before starting. Do not remove staging/backups under pressure without a separate reviewed retention decision.

The durable `monitor_storage_migration` row stores a proof only after promotion, with `sourceComplete:true`, `ledgerVerified:true`, `credentialContinuityVerified:true`, exact `sourceId`, `targetId`, `migrationId`, `manifestDigest`, timestamp and quarantine/source-journal lists. Normal app runtime should not expose import functions or provide a public way to create this proof.

## Re-enable and validate

`readMigrationProof(DB,{targetId,migrationId,manifestDigest})` must return a matching promoted proof before the scheduler sets the internal boolean `MAIL_LEDGER_VERIFIED=true`. Missing/mismatched proof returns null. Never translate a config string, readable empty database or failed proof read into permission to send.

Switch the Site to local Sites D1 as primary; configure the existing Cloudflare Worker solely as a fixed-URL scheduler and constrained Resend relay. Prevent monitor proxy recursion. Ensure the old CF cron no longer writes its old database. Keep the private preference/user-key identity boundary unchanged. Clear caches after switching storage so old outage responses do not mask recovery.

Then prove actual behavior, in order: correct imported table counts/digests and cursor/event mapping; existing signed-in profile retrieval; an authorized preference change and reload; a fresh scheduled durable monitor receipt; a new archived observation; safe existing queue progress with stable IDs; and an authorized provider-accepted email receipt. Observe two unattended schedule firings and confirm lease cleanup. A healthy API or synthetic test alone does not prove unattended persistence/delivery. Restore desired owner/subscriber enabled preferences from the preserved data, not blanket activation. Clear test preferences afterwards.

Rollback before any new target writes can atomically return to the preserved target backups under the same maintenance fence. Once new events/preferences/provider sends occur, rollback requires a new verified incremental merge of all new target records and receipts. Never restore an old snapshot over accepted sends. Keep the old CF database/read-only snapshot available for independent historic verification and a separately authorized retention plan.

## Narrow caught-up-frontier recovery for an official dump without rowids

A complete official dump can be usable without original event rowids when an independent audit proves the only profile had consumed the entire recovered event set. This is a semantic boundary proof, not a claim that source rowids had no gaps. Use `normalizeCaughtUpDump` only on the private offline reconstruction, never the original live DB.

The helper requires exactly one profile; all source mail states must be terminal `accepted` or `included`, each with a nonempty provider receipt; its original cursor must be at least the recovered event count; every event's observation `time` must be at least ten minutes before profile creation; and all timestamps must be valid canonical UTC timestamps. It requires the full official export SHA256 and five explicit operator attestations: all historical event writers use observation time, no later delayed/manual import or backfill occurred, every recovered event committed before profile creation, the source was frozen before the final complete export, and the profile cursor was initialized to the event frontier. These historical/operator facts cannot be established by the dump timestamps alone. Audit all deployed writer/import versions and completed monitor receipts; do not merely set booleans to pass the guard.

```js
const normalization = await normalizeCaughtUpDump(privateReconstruction, {
  ...maintenance,
  reconstructedCopy: true,
  officialExportSha256: '<full-private-source-export-sha256>',
  frontierAudit: {
    allEventWritersUseObservationTime: true,
    noDelayedOrManualBackfillAfterBoundary: true,
    allRecoveredEventsCommittedBeforeBoundary: true,
    sourceFrozenBeforeFinalExport: true,
    cursorInitializedAtEventFrontier: true
  }
});
// The reconstruction still contains every original application value/receipt,
// except the explicitly recorded subscriber cursor frontier normalization.
for await (const message of exportStorage(privateReconstruction, {
  ...maintenance, normalization
})) { /* privately stage and verify as above */ }
```

This changes only the subscriber's cursor to the reconstructed event MAX, preserving its meaning: all recovered events have already been consumed. Events, identities, preferences, provider receipts, payloads and idempotency IDs remain unchanged. The receipt records the original cursor, normalized cursor, event count/digest, latest observation, profile boundary, official export hash and exact audit attestations. Export revalidates this receipt against current reconstructed rows before accepting it. The final promotion proof retains `rowidProvenance.receipt.mode='caught-up-frontier-normalized'`. It must never claim original rowids were recovered.

If any profile is behind, an event is recent/late/backfilled, a message is pending/held/uncertain, the audit is incomplete, or there is more than one profile, this scoped helper fails. Obtain the original event sequence or design a separately reviewed mapping instead. No blanket cursor reset is authorized.

## Temporary authenticated transport

Append-only Drizzle migration `0007_storage_migration_proof.sql` provisions the durable `monitor_storage_migration` and `monitor_storage_migration_pages` tables. `beginImport` requires them to exist and performs no permanent-table DDL. Staging/backup table creation and renaming are limited to the explicit operator migration protocol.

Root can mount `storageMigrationAPI(request,env,fixedPlan)` only at POST `/api/private/storage-migration`. It rejects wrong methods/paths, a missing/wrong bearer credential, all browser-Origin calls, and credentials outside their configured maximum 24-hour creation/expiry interval before database access. Configure the temporary private `TAHOE_MIGRATION_TOKEN` plus `TAHOE_MIGRATION_CREATED_AT` and `TAHOE_MIGRATION_EXPIRES_AT`. The server fixes the migration ID, physical source/target IDs, freeze token and reviewed promotion attestations; client JSON cannot override that plan. The action allowlist is begin/page/verify/conflicts/promote/proof, with no arbitrary SQL or export action. Revoke the secret/remove the route immediately after activation. Permanent app runtime only reads matching durable proof; it does not need the migration credential.

For native transport, repeat the `verify` action with the same manifest until `result.verified===true`. Each call scans at most 12 pages (operator maximum 16), persists its hash cursor and rejects further page imports. Normal app writes remain fenced throughout. The root router must also require its fixed `migrating` mode before dispatching this temporary path. Reject every Origin-bearing request, including same-origin browser requests; this is service-only maintenance. Body consumption stops/cancels above 1.8 MB before JSON decoding. After verified staging is locked, the transport promotes without an unbounded repeated scan; offline callers retain the default full pre-promotion reread.
