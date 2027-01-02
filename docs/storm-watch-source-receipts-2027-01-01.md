# Storm Watch source-page incident receipt audit — January 1, 2027

Scope: continuing 96-scenario audit, W08 (cross-page consistency), R11 (coverage-loss and recovery), R12 (readable source detail). This is an additional presentation finding, not an upgrade of any scenario to verified.

## Production evidence

Ridgepop version 357. The natural background receipt `71fe9294-dd76-4d0a-ba83-97e607db038a`, completed January 1 at 5:55:12 PM PST, was read from the monitor status endpoint (no new monitoring run). Four scoped CHP mobile dispatch centers were unknown; the dispatch XML timed out. Caltrans QuickMap's same-provider CHP incident listing had state `complete`, checked 5:54:50 PM PST, response Date 5:54:52 PM and Last-Modified 5:54:49 PM. The full listing contained 383 records, not 383 Tahoe incidents. California checkpoint district inventory was 127 and 34 scoped records. Nevada six corridor groups remained unverified because segment observations were expired. The complete hourly comparison was not established.

The Sources renderer at main `aedfd1805085e365e2a74185d9776918c871f163` reports only dispatch-center coverage under CHP traffic incidents, while the Roads renderer separately discloses XML and QuickMap receipts. A successful QuickMap listing therefore disappears from the Sources overview when the dispatch centers are unavailable.

## Candidate correction

Show separate direct-linked XML and QuickMap listing cards with independent check states and times, plus source update time when published. A complete listing does not imply that all four dispatch centers were verified, that a specific road is open, or that a second independent agency observed the event. Do not label future or stale receipt clocks as current. Keep aggregate dispatch coverage unchanged.

Regression: `tests/source-freshness-coverage.test.mjs` covers a partial aggregate with four unknown mobile centers, timed-out XML and complete QuickMap; partial, future-clock and aged QuickMap receipts. No subscriber test messages.

Status: candidate; CI and production read-back pending. The development executor was disconnected during this work. The separate trip parking/access formatting candidate remains pending locally and is not part of this patch.
