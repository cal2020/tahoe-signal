# Nevada closure-screening extension — 2027-01-02

## Product defect and scope

The existing Plan manual crossing workflow handled normalized 511 closure events, but the Storm Watch weather-window comparison screened only California work. A Nevada-only forecast scenario could therefore appear eligible despite an official planned full closure. This candidate extends the existing full-mainline gate to the exact Nevada road groups on the selected graph. The Kings Beach–Crystal Bay edge also crosses the state line and now requires the SR-28 Nevada receipt.

- The background monitor compacts the **existing** Nevada EventData observation into a separate receipt, including all seven group identities (I-80, US-50, SR-431, SR-207, SR-28, I-580, SR-88), event-list receipt clock, source, missing/rejected scope and public event source URLs. It is stored with the existing bounded road metadata even when current restrictions are unavailable. An explicitly failed next list does not inherit a successful prior receipt.
- Foreground Storm Watch and the background push evaluator use that same stored receipt. No extra Nevada upstream source requests, credential changes, or denial/cooldown bypass. California and Nevada listings remain independently gated.
- The event must have a qualifying current listing (15-minute receipt), original observation (30-minute record), direction and schedule. Prior, duplicate, conflicted, rolled-back, malformed, or elapsed-plan records remain unverified, including a disputed older partial-lane record whose contradictory same-issue record described full blockage.
- The entire selected highway-model time interval is conservatively screened with the existing ±15-minute envelope. No exact road intersection or reopening is inferred. A definite opposite direction is excluded; an uncertain direction, after-estimated-end, active closure, or overlapping planned closure withholds the screened departure. A fresh empty **listing** never independently proves current restrictions or actual passage.
- The route graph uses available modeled Nevada segments only. Although the receipt includes SR-207 and SR-88, the Storm Watch model does not yet offer dedicated reference-point paths along both; do not claim live or actual passage coverage for those routes.
- New tests: `tests/storm-nevada-closure.test.mjs` includes direction, schedule, disputed scope, mixed-state/border route, browser/worker parity, background eligibility and persistent storage fixtures. All timings and conditions are synthetic controlled replays.

## Exact production status

Production v369 / build fad337b6fe74 is unchanged; candidate branch PR #551, not deployed. The most recent independent exact-v369 audit is run [53278090795 attempt 6](https://github.com/cal2020/tahoe-signal/actions/runs/53278090795/attempts/6) at 12:17–12:20 UTC. Nevada public source returned HTTP 403; the existing shared denial cooldown is respected. 0/7 current Nevada restriction groups, 0/12 independent California pavement observations, and physical travel/device tests and exact new deployment evidence remain unresolved. No original 96-scenario disposition is promoted. The 13:18 UTC live monitor had incomplete CHP coverage as well. No invented road/weather observations.

## Verification

The added candidate tests must pass the full CI and exact deployed candidate must subsequently be independently re-audited. No candidate release assertion is made here.
