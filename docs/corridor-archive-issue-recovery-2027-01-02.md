# Corridor forecast archive-aware recovery — 2027-01-02

## Observed production gap

Version 385, build `3998bc5fbf84`, full live audit [53341434214](https://github.com/cal2020/tahoe-signal/actions/runs/53341434214), 18:48:07 UTC: three of four Reno–Mt. Rose reference points matched exact independently read NWS hourly/grid issues and source fields. The summit was withheld as stale or disputed despite the direct read matching the app's returned 11:30:42 UTC issue. The adjacent three cells also returned that older issue; a within-office peer comparison alone cannot distinguish the common rollback. Exact full NWS resort grid audit separately matched 18/18 at the newer 18:30/18:31 UTC generations. No values from a resort or adjacent road cell are interchangeable with the summit.

## Product change

When a foreground pass/corridor check returns an older issue than a valid retained issue for the same grid identity and modeled elevation, request only the affected product(s), exactly once per cell per fetch. Reuse a same-cell recheck within the request. No alternative host, cache-busting, neighboring values, or new requests after a detected 401/403/429/451; in-flight requests may settle. A cell already using the existing grid-format or peer-lag recheck has exhausted its recovery budget. The raw exact-grid check may select the publisher's JSON-LD representation; the hourly read uses the same exact URL. Validate both issue clocks, cell and elevation, usable hourly fields, and coherence of hourly and raw issues before considering a candidate. A second bounded archive read must preserve the high-water evidence and check applicable same-issue conflict flags; absent, regressed, or contradictory archive evidence keeps the affected forecast withheld.

Expose initial, retained and rechecked product clocks and recovery status; no score, pass clearance, measured weather, or recommendation proof is inferred. The independent Mt. Rose comparator now reports the app's archive constraint, retained issue and recheck outcome when a source agreement cannot qualify, rather than a generic stale/disputed reason alone.

Controlled replay covers newer exact issue, single affected raw grid, wrong cell, unchanged older issue, HTTP refusal and metadata/alert denial, missing re-comparison and same-clock dispute. No new original acceptance verdict. Production recovery and independent current matching are separate evidence.

Relevant scenario subchecks: W04, W08, W09, D08, F04, O02, O03, O05, O08, I05. Physical road conditions, actual travel timing, alerts and complete data coverage remain outstanding.

The next **unmodified-by-this-candidate** v386 live audit [53342177364](https://github.com/cal2020/tahoe-signal/actions/runs/53342177364) at 18:54:22 UTC naturally returned 4/4 current exact 18:30:36 UTC grid/hourly issues, 73 eligible hours each; the summit modeled elevation was 200 ft below FHWA's road high point. This is evidence of intermittent recovery, not proof the candidate retry path has already executed live. The same v386 audit matched CD043 Riverton Barn 18:55:03 UTC on JSON, CSV, XML and TXT with sensor error code 2, one of twelve independently usable California stations. Nevada still respected the previous HTTP 403 pause. The full audit failed other source/acceptance scopes.
