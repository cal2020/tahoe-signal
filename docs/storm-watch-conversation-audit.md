# Storm Watch conversation audit · continuing checklist

**Scope:** the six ski areas individually, current storm/weather sources and history, Tahoe and Reno access and return corridors to Vallejo, plus the dated mobile and alert defects. Baseline: the December 30 v99 audit reviewed 96 scenarios: 5 scoped replay passes, 87 partial, 4 not end-to-end verified. Do not turn a previously partial scenario into a pass just because a new build exists. A correct unknown is not the same as independently verifying the upstream fact.

## Evidence and release gate

For each check use the same time, route/direction or station/forecast window where possible. Record the build, source and exact evidence timestamp, fixture used, and what is still unverified. No test sends to real subscribers. Repeat regressions against both the GitHub source and the live HuckFinn / native site build. Never publish an older tree over a newer release.

Initial live sample (Dec 30 10:04 PM PT, API build `6919a202e63b`): 16/16 requested JSON endpoints returned HTTP 200, including six-resort snowfall, separate forecast bands, lift/terrain, operations, road bulletins, chain checkpoints, Nevada roads, incidents, pass weather, pavement, snow stations, and monitor status/history. The monitor was **partial**, with multiple expired/unreported Nevada segments and unavailable CHP dispatch coverage; HTTP success did not certify roads clear. The six upper forecasts each returned 13 history records. Previous source check data is not substituted for a new road observation.

## Checklist — current pass

| ID / prior audit links | Acceptance criteria | Disposition / next verification |
|---|---|---|
| C01 (R04, F06) | Keep earlier resort-issued Palisades base/mid/upper estimate, actual dated narrative observation, additional forecast and revised cumulative conditional estimate separate; link original articles. | **Fixed in source**, `storm-blog-progress.test.mjs`; verify production response and rendered card. |
| C02 (S01–S04, R01–R03) | Each area has measured overnight/since close, 24/48/72h, storm and depth if available, station/elevation, report vs fetch time; stale or conflicting 0 cannot overwrite a dated nonzero silently. | **Fixed same-time dispute displays and alert suppression:** both raw values kept, no value chosen; map and incomplete-window bounds exclude disputes; browser observations between hourly samples retained. Independent source coverage and historical reconstruction remain open. |
| C03 (R04, O01) | Never assign a combined Palisades forecast or measurement separately to Alpine and Olympic Valley. | Regression asserts shared narrative excluded from individual measured table; independently retest live station rows. |
| C04 (F01–F05) | Original event forecast preserved; remaining, exact 24h, next complete period, days 2–7, issued/valid intervals and actual grid elevation; no overlap, null-as-zero, prorating, or late rollback. | Current upper history present; compare every one of 18 bands and replay edges. |
| C05 (F07–F08, W20) | Forecast accuracy only on matched location/elevation/window; robust revision history and earlier issue isolation. | Historical matched pairs not independently complete. |
| C06 (S05–S08, W03/W13/W14) | Snow versus rain, snow level, wind/refreeze, SNOTEL depth/SWE, webcam frame time and calibrated stake distinction. | Separate evidence feeds exist; verify fresh observation availability and unknown display. |
| C07 (R02, O02/O03) | Resort written reports, numeric widgets, operations and webcam source retrieval; distinguish publication/observation time. | **Fixed independent Vail forecast when numeric widget fails**, including earlier measurement retention; further historical narrative and webcam verification remain open. |
| C08 (R06/R07, L01–L08) | Closure overrides historical lift rates, transport distinct from ski access, holds and tentative opens distinct; preserve current, daytime and peak sample timestamps and denominators. | Current closures/plans present; replay all ski-area access transitions. |
| C09 (R08/R09/R11, D01–D05) | Directional CA highway segment reconciliation, R1/R2/R3, truck vs passenger, hold vs closure, seasonal vs storm; more restrictive conflict wins. | Recheck direct QuickMap and highway bulletins (I-80, US-50, SR-88/89/267/28) with timestamps and same segment. |
| C10 (D08, R10) | Six Nevada corridor groups, direction and segment-level 511 restrictions and incidents; stale/missing data unknown. | Latest live partial coverage; verify newer merges #106–114 and direct source. |
| C11 (D06, U05) | Caltrans and Nevada pavement and webcam evidence with observed time and direction; stale imagery or stale/absent pavement never certifies route safe. | Upstream availability and image timestamps require independent verification. |
| C12 (D03/D08, W04/W09) | Return trip westbound I-80 Reno to Vallejo, US-50 Carson/Tahoe to Sacramento/I-80; pass risks, timing, daylight, lower valley hazards; no speculative detours. | Recheck live Reno, Sacramento, Bay Area/Monterey forecast and lower corridor; route forecast vs current restrictions distinct. |
| C13 (W05/W06/W15–W19, D07) | First chair, lodging/parking/last connector and shuttle, return to car, timed and evidenced feasibility. | #112–113 changed timing/transfer gate; verify live and fixture paths, avoid invented occupancy or opening. |
| C14 (O04–O08, A01–A08, W11/W12) | Scheduled check heartbeat even unchanged, coverage-aware material comparisons, missing-source vs no-change, anti-duplicate delivery and timestamp provenance; device and server history independent. | Live monitor partial; verify hourly report behavior, source scope and simulated queue, no real notification tests. |
| C15 (U01–U05, R12, W08) | Small-screen dates/headings, line breaks, clickable source links (human-readable forecast, raw data separate), sticky headers/footer, readable tables/radar/maps and location filter preservation. | Regression suite plus mobile QA required; physical device behavior remains unverified until observed. |
| C16 (W01/W02/W10) | Readable skier-facing summary including next storm outlook, prior-day operation and tomorrow's possible opening, and clear indication of uncertainty. | Review output and compare to dated reports, not just code. |

## Publication decisions

Publish fixes in small tested batches, following the current main branch. Preserve existing work, existing alert preferences, and live storage. Explicitly record unavailable or stale agency readings; no fabricated statistics or notifications. Continue all unresolved scenarios from the baseline audit, including its remaining UI and security/scoping tests, rather than declaring this checkpoint a completed audit.
