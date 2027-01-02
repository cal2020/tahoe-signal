# Operation-publication freshness — January 2, 2027

## Observed and reproduced

The previous deployed strict check exposed older resort operation publications
and incomplete official coverage. At approximately 11:00 AM PST on January 2,
direct reads of the official operator lift/terrain pages and the v386 detailed
API returned the following matching issue times:

| Resort | Official issue (PST) | Named lift inventory |
| --- | --- | ---: |
| [Kirkwood](https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx) | 10:57:12.045 AM | 12 |
| [Heavenly](https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx) | 10:58:23.740 AM | 27 |
| [Northstar](https://www.northstarcalifornia.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx) | 10:58:08.865 AM | 19 |

The live recovery at that instant did not prove that older source replies have
stopped. The official pages embed their operation data; inspection of the
page-linked lift/trail rendering bundles did not reveal a separate public
live operations endpoint. No alternate unpublished endpoint is assumed.

## Actionable gap (L01/L03, O02/O05/O08, I07)

The public lift/terrain endpoint attempted a genuine bounded reread when known
same-source evidence established a newer issue. The scheduled five-minute and
hourly consumers shared a raw poll but lacked this repair step. The hourly
comparison also lacked the direct legacy source issue floor used by the
five-minute and public paths.

* Reuse one bounded repair in the existing shared scheduled poll. No new task,
  notification path or delivery cadence.
* Accept a replacement only for the same area and source, with a strictly
  newer actual source-read time, a valid issue/read sequence, and an issue at
  least as new as the established floor. Alpine and Olympic Valley refresh
  together only when the two readings have the same issue and read clocks.
* Preserve original and retry issue/read clocks in a bounded repair receipt.
  Retain prior comparison evidence and distinguish recovered, still older,
  reused, incomplete, unavailable, and invalid responses. The original raw
  report remains the chosen report when repair fails. Never promote a failed
  repair or borrow the other Palisades area's inventory.
* Include direct legacy issue floors in the hourly comparison. A confirmed
  unresolved rollback remains stale even if the subsequent archive read fails.
* Show the repair outcome in the lift-source stamp and hourly source detail;
  do not equate a refresh attempt with a new publication.

Controlled regressions reproduce scheduled recovery, failed/stale/reused/wrong
source responses, atomic shared-area refusal, the direct legacy cold-start
floor, and both scheduled consumers sharing one repaired poll. These are
targeted coverage improvements, not a full pass of the original 96-scenario
checklist. Live independent comparisons can still fail when the operator
publishes inconsistent or unavailable source data. No real notifications
were sent for testing.
