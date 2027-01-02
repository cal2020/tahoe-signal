# 96 original acceptance scenarios — compact evidence recovery checkpoint

As of 2027-01-02 03:12:50 UTC, both production hosts still served v357 build `c57c2c650de7`. [Main CI 53240128694](https://github.com/cal2020/tahoe-signal/actions/runs/53240128694) built candidate `7adda673080d` at merged commit `108d5442451ffcb07be061355d3621bfaaa377fa`: 2,003/2,003 JavaScript tests, two Python replays and 21 migration/schema files validated. The exact production-build gate **failed**; there is no proof that this candidate was deployed. This checkpoint is historical and is not a claim that current main or production still has those IDs.

The Dec 30 v141 source table in [storm-watch-scenario-disposition.md](storm-watch-scenario-disposition.md) preserves the exact original scenario wording, evidence and baseline residuals. The latest located Library row-level artifact is `Ridgepop-96-Scenario-Crosswalk-v315.csv`, accompanied by `Ridgepop-96-Scenario-Audit-v315.md`. Its aggregate is **25 full original acceptance, 5 scoped, 66 partial**, retained from the preceding audits, not a new pass count. Full original acceptance in those reports includes controlled replays and deployed browser UI where the original permitted them; physical/device/current-source proof is separate. The v315 CSV's text extraction is capped at ten lines: W01–W06 were fully parsed against all 199 headers as partial; the W07 row is truncated and subsequent rows are outside the extract. The exact latest row-level classifications cannot be completely recovered from that extraction. The older complete v209 Library crosswalk was recovered in bounded reads (all 96 rows, each with 32 fields). [Exact historical row index](storm-watch-v209-v315-extracted-index.csv) retains its 17 scoped controlled replays and 79 partial original dispositions for build `35b6da40f662`, alongside the six directly recovered v315 partial rows for build `fd91befb9f5d`. These are dated classifications, not interchangeable with the v315 aggregate; a blank v315 cell means not recovered, never a new partial or pass. Earlier dated Library reports establish the explicitly named historical evidence below. v304 names three cases (F04, L03, W18) while recording an increase of two historical full cases; the compact record deliberately does not guess their exact classifications. The remaining reported scoped row assignments also require the full CSV. This does not downgrade or promote any earlier scenario. The 96 IDs remain invariant.

## Incremental evidence through 2027-01-02 05:54 UTC

This addendum preserves all 96 original IDs and all previously reported dispositions. It is **not a new full acceptance count**. The 25 full / 5 scoped / 66 partial figure is the historical v315 aggregate; the six recovered current rows, complete older v209 index, and original v141 wording remain separate. Production verification still requires an exact published build, real source/observation agreement where specified, and actual physical/device evidence where the original case requires it.

| Original cases affected (relevant subchecks only) | Later evidence | Remaining qualification |
|---|---|---|
| R10, D06, W04, O02, O03, I05 | [PR #521 receipt](https://github.com/cal2020/tahoe-signal/pull/521#issuecomment-8299764326): separate SR-88 weather parsing, seven-route independent weather listing, Sources view, empty or unavailable inventory handling; [2,038-test CI](https://github.com/cal2020/tahoe-signal/actions/runs/53253138381). | A prior 35/35 weather-row agreement actually covered six core weather groups. Seven-group signs/restrictions were separate; no historical complete seven-group weather pass. SR-88 has no reviewed direct NDOT stations. |
| R10, D06, O02, O03, I03, I05 | [PR #522 receipt](https://github.com/cal2020/tahoe-signal/pull/522#issuecomment-8299980104): per-field comparison explains matched air/gust value and minute, different minute, same-minute value difference, unavailable/ambiguous primary or direct reading. [2,043 tests and 135 browser checks](https://github.com/cal2020/tahoe-signal/actions/runs/53254625867). | The independent live sample at 05:37–05:38 UTC found 36 matching fields, 6 different minutes, 12 direct unavailable, 2 primary unavailable, 0 same-minute value differences, and all 56 new explanations missing from v357. Controlled same-minute conflict is not claimed as a real observed conflict. |
| D04, W04, W08, D08, O02 | [PR #520](https://github.com/cal2020/tahoe-signal/pull/520) retained only scope-qualified QuickMap republished event evidence during CHP outages; [PR #523](https://github.com/cal2020/tahoe-signal/pull/523) adds direction-matched receipts to journey details. Combined four-route journeys, endpoint swap, Nevada details, previous clocks and monitor receipt use controlled browser input. | Not independent CHP dispatch confirmation or physical route passage. Do not turn missing, map-only or older records into clearance or alerts. |
| W12, U07, O05 | [PR #525](https://github.com/cal2020/tahoe-signal/pull/525) and [controlled CI](https://github.com/cal2020/tahoe-signal/actions/runs/53256487901): cached road/lane/pass evidence stays visibly unverified through offline and deferred reconnect; existing route inputs and saved watches preserved. | Physical installed-app overnight suspension, actual handset receipt and production deployment remain unobserved. |
| F02, F06, W03, O02, O03, I05, I07 | [PR #524](https://github.com/cal2020/tahoe-signal/pull/524) and [controlled CI](https://github.com/cal2020/tahoe-signal/actions/runs/53256487956): first-capture same-issue/same-generation conflict quarantine, durable no-winner marker, newer-clock recovery, older-conflict guard, current-plan/watch suppression, exact independent pair recheck. 2,046 JS, 2 Python, 21 schema files, 159 browser checks on PR merge ref. | The same-clock conflict in this test is controlled; the live narrative audit before this merge matched 4/6 canonical and all 6 future windows ([run 53255323675](https://github.com/cal2020/tahoe-signal/actions/runs/53255323675)). The first-capture new behavior does not establish physical snowfall, full narrative agreement, or forecast skill. |

### Source coverage and release boundary

- [Run 53254923904](https://github.com/cal2020/tahoe-signal/actions/runs/53254923904) independently matched 18/18 NWS quantitative grids, 126/126 ski outlook dates, 4/4 Mt. Rose reference forecasts, 161/161 CA chain checkpoints, 5/5 listed travel-time rows (0 current), four CHP centers, 6/6 snow listings, 5/6 operations listings; exact candidate resort profile 2/2 (6/6 snow and 6/6 operations, 5 current). Same-time matching is a publisher listing receipt, not physical conditions.
- California pavement 0/12 usable in the preceding live audits, 3/3 alternate listing/quarantine checks, all same physical Caltrans instruments. Independent NDOT direct weather 28/28 raw source matches, 22 recent, zero confirmed active, no recognized surface parameters in the independently bracketed source inventory. None is an additional usable physical pavement sensor.
- Independent Nevada 511 traffic read returned HTTP 403 at 05:37:25.378 UTC. Cache **ridgepop-nevada-audit-pause-v1-53254923904-1**, retry not before **06:07:25.379 UTC**. Other 511 public-list calls were halted. Subsequent main audit restored the pause; all seven weather coverage counts were null in that independent attempt. A production monitor receipt at 05:46:49 UTC showed 26/35 current 511 weather entries, 15 unverified surface fields, 22 recent direct NDOT entries, 21 station reports with at least one matching value/minute; 0 confirmed active and no current verified road-restriction group. Monitor counts are not independent coverage.
- At 05:54 UTC, #524 merged commit `d83e8245a17b428f3e7d67a7e70f78a41878a952` includes #525 (parent `6734bb674cbf75225dc90a3b3b257dbac1b9d2e8`) which landed after #524's PR checkout. Therefore the prior isolated PR Chromium evidence does not cover the combined tree. [Combined main verification run 53256815464](https://github.com/cal2020/tahoe-signal/actions/runs/53256815464) is the separate verification of that tree; this addendum does not claim its result before observing it.
- Both hosts still served v357 build `c57c2c650de7` in the latest completed live audit. Native hosting checkout returned 502 on repeated checks. No new production publication, actual device receipt, physical route clearance, or entire original scenario pass can be inferred from these increments.

## How to read the checkpoint

- **Historical full**: original acceptance as explicitly documented in the dated report, not automatically reverified on the latest build.
- **v304 evidence**: directly documented scoped evidence; the historical report's two-of-three allocation is not recoverable from the excerpt.
- **Historical scoped**: expressly scoped in the named report.
- **Baseline retained**: no more specific individual disposition recovered here; retain original row and residual, not an inferred present-day pass or failure.
- Recent evidence labels below are relevant **subchecks**, not complete acceptance. A check may concern only one portion of a case. No status is promoted by association.

## Recent evidence labels

| Label | Observed evidence and limit |
|---|---|
| A | [PR #493](https://github.com/cal2020/tahoe-signal/pull/493) same-issue resort conflict safeguards and Nevada traffic conflict handling; [CI 53236978127](https://github.com/cal2020/tahoe-signal/actions/runs/53236978127) 1,995 controlled JS tests. Live v357 independently matched six snow listings (three current numeric new-snow reports) and four of six named operations listings (four current) in [latest audit](https://github.com/cal2020/tahoe-signal/actions/runs/53240128694); candidate resort listing gate only 1/2. Physical operations, terrain connectivity and actual access unproven. |
| B | Latest live v357 California checkpoints 161/161; Nevada official public list returned HTTP 403 on road/traffic session, subsequent weather/sign reads halted; denominator unavailable for that attempt. Two preceding [independent sessions](https://github.com/cal2020/tahoe-signal/actions/runs/53238598993) and [repeat](https://github.com/cal2020/tahoe-signal/actions/runs/53238885701) matched 34/34 listed restriction segments, 2/2 closure listings, 35/35 weather rows across the six then-implemented weather groups, and 29/29 signs across seven road groups (I-80, US-50, SR-431, SR-207, SR-28, I-580, SR-88); zero of 34 current restriction segments. Direct NDOT weather 28/28 latest, not independent surface or clearance. CA pavement 0/12; 3/3 alternative listing checks latest, all same physical instruments and none qualifying. |
| C | [PR #499](https://github.com/cal2020/tahoe-signal/pull/499) persistent provider refusal deadlines; [CI 53238382849](https://github.com/cal2020/tahoe-signal/actions/runs/53238382849) 2,000 controlled JS tests. [PR #501](https://github.com/cal2020/tahoe-signal/pull/501) malformed/unscoped Nevada traffic row coverage accounting by corridor; [CI 53239953518](https://github.com/cal2020/tahoe-signal/actions/runs/53239953518) 2,003 controlled JS tests. These fixes are merged, not confirmed on v357. Missing traffic coverage cannot establish no incident or clearance. |
| D | [PR #498](https://github.com/cal2020/tahoe-signal/pull/498) snow receipt qualification and [PR #500](https://github.com/cal2020/tahoe-signal/pull/500) snow-window display integrated into the tested candidate. Latest live resort numeric listing agreement 6/6; three current numeric new-snow reports; measured accumulation and historical provenance remain distinct. |
| E | Latest live NWS forecasts 18/18 elevation targets, 126/126 ski outlook days, 4/4 Mt. Rose corridor reference checks. Current narrative incomplete; original regional warning 0/18. Exact candidate forecast listing checks 2/2 and corridor 1/1. Compare source windows, not independent physical snowfall, prediction accuracy, or road safety. |
| F | Latest live source-receipt and scheduled monitor coverage incomplete; forecast sample explicitly unverified for the expected release. No new actual handset or email receipt, full-device workflow, offline recovery, or physical trip proved by these logs. The build mismatch is a release blocker. |

## All original IDs

Exact original acceptance and baseline evidence remain in the linked source table. The residual column below is the last **baseline** residual, not a new result; the historical evidence and recent subchecks are separate.

| ID | Baseline disposition | Recovered historical evidence | Relevant recent subchecks | Baseline residual |
|---|---|---|---|---|
| W01 | Partial | Baseline retained | E | Six areas × three forecast levels. A common grid does not verify a best-day or backup choice. |
| W02 | Partial | Baseline retained | A | Six current closures and conditional plans compared using live payloads. Tentative lifts are not reported as running. Tomorrow remains unconfirmed. |
| W03 | Partial | Baseline retained | A, D, E | Compare report issue and receipt times. No live morning rollover observed in this evening run. |
| W04 | Partial | Baseline retained | B, E | Both passes and six NV groups checked. No time-dependent route computation for all origins. |
| W05 | Partial | Baseline retained | B | Cutoff and booking cases replayed. Lot occupancy and first ride time still depend on operator data. |
| W06 | Partial | Baseline retained | A | Named trails and feeder logic tested. Complete expert terrain and safe egress not verified. |
| W07 | Partial | Baseline retained | A | Hold and gate scenarios replayed. No verified release times for all ropes. |
| W08 | Partial | Baseline retained | A, B | Road and mountain changes tested separately. No complete live diversion with parking. |
| W09 | Partial | Baseline retained | B, E | Pass weather and return thresholds checked. No verified cross-route travel times or real-time shuttle status. |
| W10 | Partial | Baseline retained | A | Peak and latest captures replayed. Historical source inventory for all areas incomplete. |
| W11 | Partial | Baseline retained | C, F | Watch filters and preferences tested locally. Device receipt not witnessed. |
| W12 | Partial | Baseline retained | C, F | Manual origin and refresh failures replayed. No overnight offline phone test. |
| W13 | Partial | Baseline retained | A | Closed terrain history does not establish untouched snow. |
| W14 | Partial | Baseline retained | — | Available weather cannot establish aspect-specific softening or crust timing. |
| W15 | Partial | Historical scoped (v312): Party change, date-specific pass rules and lot status controlled replay/UI; actual lot, account, price and booking remain unverified. | — | Reservation and carpool cutoffs replayed. Individual pass validity is not confirmed. |
| W16 | Pass in replay | Historical full (v301): Exact 284/269-minute comparison and unknown queue behavior in deployed UI with controlled inputs. | — | Two hypothetical itineraries compared. Drive 120 min, queue 30 min and 15 min after connector gives 284 minutes. Drive 165 min and no queue gives 269. Blank queue withholds the estimate. Queue durations are fixture inputs. |
| W17 | Partial | Historical full (v307): Two-skill regroup controlled replay and operator schedule/UI; actual transit capacity unknown. | — | Heavenly Nevada crossing uncertainty shown. Both parties’ reunion not verified in the field. |
| W18 | Pass in replay | v304 evidence: Both connector cutoff cases reproduced in production; verified return alternative unavailable. | — | 2:55–3:10 PM at a 3 PM cutoff gives a possible miss. A shortened 2:45 PM day gives a definite miss. Both suppress the ski window and disclose the lack of a verified alternative. |
| W19 | Partial | Historical full (v309): Parked replan and focused-delay reset directly reproduced in deployed browser with controlled inputs. | B | Plan-to-lifts state replayed. Real alternate parking and transfer unverified. |
| W20 | Partial | Historical scoped (v315): Frozen device-local decision receipt and exact resort-switch UI; later qualifying measured snow and road clearance absent. | D, E | Historical forecasts present. Exact reconstruction of all decision inputs unavailable. |
| R01 | Partial | Baseline retained | D | Firsthand estimate lacks matching station and measurement period. |
| R02 | Partial | Baseline retained | D | Written versus widget conflict handling tested. Original disputed observation lacks a resolved measurement window. |
| R03 | Partial | Baseline retained | D | Mt. Rose range and missing-value handling covered. Original observation not independently recovered. |
| R04 | Partial | Baseline retained | A, D | Separate blog and NWS bands. Original post and observation windows not fully aligned. |
| R05 | Partial | Baseline retained | E | Recomputed current grid values. Original two Kirkwood revisions not independently re-created. |
| R06 | Partial | Baseline retained | A | Hold versus running distinction tested. Historical per-asset record incomplete. |
| R07 | Partial | Baseline retained | A | Weighted inventory replay passed. Original full inventory at the reported minute unavailable. |
| R08 | Pass in replay | Baseline retained | B | Bliss and Emerald Bay closures retained with nearby controls. SR-267 R-2 beats clear bulletin. |
| R09 | Partial | Baseline retained | B | Connector stays advisory in replay. No full independent chronology for Kyburz and Echo. |
| R10 | Partial | Historical full (v307): Exact historical 0/29, 0/10, 1/12, direction, rollback and reopening replays; current restrictions/pavement separately unverified. | B, C | Nevada and pavement feed age checked on both hosts. Counts in summary.json. Missing sources remain unknown. |
| R11 | Partial | Baseline retained | B, C | Outage and recovery suppressed while real closure survives. Full historical event stream unavailable. |
| R12 | Partial | Baseline retained | A | After-hours history and closures checked. Historical browser state not reproduced. |
| S01 | Pass in replay | Historical full (v268): Post-close snow split controlled acceptance; equal rolling totals preserved. | D | Two 12-inch totals rendered 2 and 10 inches since close, an 8-inch difference. With no cutoff amount the page displayed Not published. |
| S02 | Pass in replay | Historical full (v268): Overlapping rolling-window and reset controlled acceptance. | D | 8 and 14 displayed in separate rolling windows. Later 3 stays a 24h amount without a melt claim. |
| S03 | Partial | Historical full (v266): Zero, trace, range, missing and prior-value controlled acceptance. | D | Zero and trace fixture reviewed. No end-to-end coverage of all exports and alerts. |
| S04 | Partial | Baseline retained | D | No independent measurement-site change history for every station. |
| S05 | Partial | Baseline retained | E | 18 forecast points checked. Exact observed rain/snow transition unavailable. |
| S06 | Partial | Baseline retained | — | No complete timed grooming and machine-snow record. |
| S07 | Partial | Baseline retained | E | Surface weather evidence incomplete. Aspect and solar response not measured. |
| S08 | Partial | Baseline retained | D | Station, depth and snowfall separated. No matched stake for every area. |
| F01 | Pass in replay | Historical full (v261): Exact 3-inch four-interval replay; missing zero interval withholds complete total. | E | Both paths return 3 inches. Removing zero gives 3 known over 18/24 hours and no full total. |
| F02 | Pass in replay | Historical full (v261): Exact duplicate/order/revision and older-issue replay. | E | Archive and display retain the 4-inch issue through a late 3-inch response. Earlier issue preserved. |
| F03 | Partial | Historical full (v261): Exact rolling, daily and cumulative map windows reproduced in browser; incomplete intervals withheld. | E | Partial edges and complete windows tested. Not every UI mode exercised on device. |
| F04 | Pass in replay | v304 evidence: 18/18 direct point-grid identities and 16 unique cells, same-grid labels in production. | E | All 18 target assignments and heights verified against NWS. Kirkwood base and mid share one cell, Rose mid and upper share another. |
| F05 | Partial | Baseline retained | E | Warning overlap and unverified start tested. Complete cancellation lifecycle not observed. |
| F06 | Partial | Baseline retained | E | Different products kept separate. No full forecast narrative reconciliation. |
| F07 | Pass in replay | Historical full (v261): Exact point/range forecast-error arithmetic replay. | D, E | Synthetic bias 0, MAE 1.333, inclusive range hit 2/3, width 4, upper miss 2 inches. |
| F08 | Partial | Baseline retained | D, E | Lead-time and future capture guards pass. Missing matched live outcome windows. |
| L01 | Partial | Baseline retained | A | Feeder restriction replayed. Incomplete return-path validation to car. |
| L02 | Partial | Baseline retained | A | Skyline Trail grade and service, missing connector and planned start tested. Operator timetable has no live availability. |
| L03 | Partial | v304 evidence: Northstar transport-only Highlands Gondola controlled operation/push case, deployed closed transport row and timetable. | A | Village transport and ski access separated. Exact final return not verified. |
| L04 | Partial | Baseline retained | A | Independent area closures checked. No live backup transfer confirmed. |
| L05 | Partial | Baseline retained | A | Chutes gate tests and Main Lodge outlook checked. No live release sequence observed. |
| L06 | Pass in replay | Historical full (v264): Exact peak, distinct, last daytime and current inventory replay. | A | Noon peak 2 with 55 trails, 3 distinct observed, 1 late and 0 after close in fixture. Watch changes tested separately. |
| L07 | Partial | Historical full (v266): Weighted denominator, missing area and inventory change controlled acceptance. | A | 10/12 rounds to 83% with two reporting areas. Shared and renamed asset resolution incomplete. |
| L08 | Partial | Baseline retained | A | Dependent terrain tested locally. No complete trail-to-exit graph. |
| D01 | Partial | Historical full (v291): Emerald Bay scope, distinct route and alternate controlled replay and UI. | B | Truckee approach distinct from South Lake closure. Complete detour path not independently routed. |
| D02 | Partial | Historical full (v293): Vehicle, direction, truck, towing and chain applicability controlled replay. | B | Multi-digit weight limits, towing, resident access, direction, local lane and general closure exceptions tested. No comprehensive individual vehicle eligibility. |
| D03 | Partial | Historical full (v264): Exact 11-check departure/delay/closure timing replay; no physical drive. | B, E | Departure stored. No verified ETA forecast through all restrictions. |
| D04 | Partial | Historical full (v296): Collision deduplication/independent event controlled replay with three official presentations; not physical incident verification. | B | Distinct incidents survive same-site replay. Cross-agency matching incomplete. |
| D05 | Pass in replay | Historical full (v281): Direction-specific hold and explicit release controlled acceptance, retained on v281. | B | Plan replay retained the westbound 12:30 hold as unverified, bounded the eastbound change between 12:33 and 12:35 and kept R-2 at Baxter. An older R-0 could not clear the hold. Background baseline remains unavailable while a direction is missing. |
| D06 | Partial | Historical full (v278): Pavement and camera capture-clock original replay and browser evidence; no actual surface condition inferred. | B, C | Wet and expired readings separated. Limited live coverage. |
| D07 | Partial | Historical full (v283): Local closure, lot, shuttle cutoff and carpool condition replay and deployed UI. | B | Access and parking warnings replayed. Real approach road and lot coverage incomplete. |
| D08 | Partial | Historical full (v287): Complete Donner/Echo original controlled replay and exact production UI; current whole-route evidence remains partial. | B, C, E | Both CA approaches and NV legs included. Missing segment and last-mile verification. |
| O01 | Partial | Baseline retained | A, B, D, E | Current identities checked. No exhaustive independently versioned inventory. |
| O02 | Partial | Baseline retained | A, B, D, E | Stale reports separated from fresh fetches. Not every feed dropped in combination. |
| O03 | Partial | Baseline retained | A, B, C, D, E | Malformed inputs tested. No exhaustive upstream schema capture. |
| O04 | Partial | Baseline retained | A, B, C, D, F | Live monitor sampled. Scheduler outages and recovery tested locally only. |
| O05 | Partial | Baseline retained | C, F | Reload and stale response tests run. No full physical suspension test. |
| O06 | Partial | Baseline retained | F | Five boundary checks passed. Physical timezone switch not exercised. |
| O07 | Partial | Baseline retained | F | Shared forecast snapshots present. No second-device account recovery proof. |
| O08 | Partial | Baseline retained | B, C, D, E, F | Both public builds and endpoint responses checked. No complete scheduler-to-client trace. |
| A01 | Partial | Baseline retained | F | Local subscriptions tested. All segment, terrain and parking selections not confirmed live. |
| A02 | Partial | Baseline retained | C, F | Coverage and change filters replayed. No delivery to actual subscriber. |
| A03 | Partial | Baseline retained | F | Two mock digests sorted newest first. End-to-end opening cancellation and device tap-through not verified. |
| A04 | Partial | Baseline retained | C, F | Mock retry and duplicate tests only. No provider acceptance evidence. |
| A05 | Pass in replay | Historical full (v268): Eligibility changes at dispatch controlled acceptance, not physical device receipt. | F | Two synthetic devices. Change topic, pause or unsubscribe between queue and dispatch. Only the still-eligible device gets the simulated send. No cross-device receipt or fallback. |
| A06 | Partial | Baseline retained | F | Quota and urgency replays passed. No live quota exhaustion induced. |
| A07 | Pass in replay | Historical full (v264): Exact late-vs-useful delivery-time replay, not physical delivery. | F | Controlled push and worker replay. 7:30 AM event, 7:45 AM deadline. Receipt at 7:40 gives five minutes and 7:50 is five minutes late. Missing receipt stays unknown. No real handset delivery verified. |
| A08 | Partial | Baseline retained | F | Watched lift priority replayed. Real background receipt unverified. |
| U01 | Partial | Baseline retained | F | Partial loading tested through page harness. No cold physical phone trace. |
| U02 | Partial | Baseline retained | F | Touch emulation on Chromium and WebKit at six widths with rotation, larger text and reduced motion. Physical iPhone, daylight, VoiceOver, installed mode and reach remain unverified. |
| U03 | Partial | Baseline retained | B, F | Map tests run. No physical multi-touch or dense-label inspection. |
| U04 | Partial | Baseline retained | E, F | Playback tests run. Future imagery not verified for every requested hour. |
| U05 | Partial | Baseline retained | B, F | Camera timestamp fixture replayed. No full operator-frame validation. |
| U06 | Partial | Baseline retained | F | Location denial and manual origin replayed. No real phone GPS transition. |
| U07 | Partial | Baseline retained | F | Expired plan now disclosed. Offline signal, Back, delayed reconnect and reload in isolated browser sessions. No overnight installed app suspension across a deployment. |
| U08 | Partial | Baseline retained | F | Measured initial warning, first tap, comparison and return navigation with imagery blocked. Timings in browser.json. Six simulated cache and delay samples in perf.jsonl. Quiet time does not prove every background update finished. |
| I01 | Partial | Baseline retained | E | Generated summaries sampled. No exhaustive claim provenance for every view. |
| I02 | Partial | Baseline retained | B | Feeder and closure cases covered. No complete field verification of alternate advice. |
| I03 | Partial | Baseline retained | B | Unit and duplicate cases replayed. No exhaustive permutation testing. |
| I04 | Partial | Baseline retained | — | Skill filters checked. No complete rider-profile comparison. |
| I05 | Partial | Baseline retained | A, B, D, E | Negation, advisory and conflicting text tested. All source variants not independently validated. |
| I06 | Partial | Baseline retained | A, B, D | Uncertainty visible. Exact personal access and ride timing unverified. |
| I07 | Partial | Baseline retained | A, B, C | Lift identity and archive tested. No exhaustive change history through dropped observations. |
| I08 | Partial | Baseline retained | — | Deterministic fixtures rerun. No independent model-output consistency trial. |

## Resume gates

1. The complete v209 index and six exact v315 rows are recovered. Materialize the original v315 CSV once the executor returns, reconcile its 199-column row-level dispositions against the historical 25/5/66 aggregate, and do not silently assign missing statuses.
2. Restore native deployment executor, build/publish exact current tested main; independently verify both serving build IDs and legacy redirect before and after the complete audit.
3. Rerun this scenario matrix with directly observed evidence per ID and separate controlled, live listing, archival, operational, actual trip and real device proof. A successful regression or partial provider response cannot substitute for required source completeness.
4. Current independent pavement observations require qualified clocks, station, location, direction, field health and exact surface readings; the three alternative distributors do not supply independent new instruments. Acquire authorized or official working source coverage, not guessed readings. For all seven Nevada groups require current exact restrictions, closures, incidents, sign and weather coverage appropriate to each claim. Preserve denial and freshness failures.
5. Continue device/notification verification using isolated accounts and permissioned devices, historical or naturally maturing observations, and actual physical constraints only as independently available. Never generate real subscriber notifications or reconstruct unobserved trips merely to pass a test.
