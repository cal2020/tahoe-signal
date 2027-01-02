# Post-deployment independent Storm Watch repeat — 2027-01-02

This receipt supplements the complete recovered 96-case historical index in
[storm-watch-v315-complete-index.csv](storm-watch-v315-complete-index.csv).
It does not promote any historical acceptance case. A separate live observation,
a compiled candidate comparison, and physical/device evidence are not interchangeable.

## Exact production repeat

[CI run 53268595672, latest attempt](https://github.com/cal2020/tahoe-signal/actions/runs/53268595672)
verified v358 on both serving hosts before (08:13:56 UTC) and after (08:15:34 UTC)
the independent source checks. Expected build and both actual builds:
`b64c45eea0da`. The legacy HuckFinn /tahoe URL redirected to ridgepop.com.
2,076 JavaScript tests and the build/validation steps passed. This repeat had 11
incomplete live steps; it is not a passing full-source audit. Source sample was
00:13–00:15 PST Jan 2 (08:13–08:15 UTC).

| Area | Independent repeat | Limitation |
|---|---|---|
| Quantitative NWS grids | 16/18 matched, 112/126 seven-day dates and 1,344/1,344 known fields for matched targets | Kirkwood base/mid shared STO/91,63 app issue Jan 1 10:31 PM PST vs independent Jan 2 12:06 AM PST. No same-issue comparison, production ski-choice replay refused. Exact local candidate separately matched 18/18, 126/126 dates and 42/42 isolated area-date rows. |
| NWS narrative | 3/6 canonical/current, 3/6 future windows, 0/6 identical generation; two saved-reference rows matched | Kirkwood different issue; Northstar/Alpine saved references, not current. |
| Reno–Mt. Rose weather | 4/4 matched, candidate independently 1/1 | Weather forecast is not road clearance. |
| CA checkpoints / travel time / CHP | 161/161 scoped checkpoint listings, 5/5 travel-time inventory but zero current, 4/4 CHP centers | Return I-80 prior incident awaiting second dispatch check; no assertion of cleared segment. |
| NV roads and weather | 0 independent public-list requests: restored official 403 from 07:53:25 UTC with retry not before 08:23:25 UTC; seven groups unknown in this attempt | No current restriction, incident, weather or sign listing pass; honor publisher pause. |
| NDOT direct weather | 28/28 published station rows; 22 recent, 0 confirmed active, 17 with a matching 511 field | No independent new physical surface sensors or confirmed road clearance. |
| California pavement | 0/12 current, all 12 unavailable disclosed; 1/3 alternate distributor listing checks | Direct records expired or not listed. IEM transport error in independent read; distributor agreement is not additional sensors. Candidate pavement gate 1/2. |
| Snow | 6/6 official numeric listings; zero current numeric new-snow reports at midnight; candidate snow gate matched | Old or disputed measurements remain historical. No stake-camera report or physical snowfall inferred. |
| Named operations | 4/6 current and matched. Heavenly older response despite same independently listed issue; Rose same-issue dispute and stale published report | Candidate resort 2/2 separately; legacy/current 3/4, Heavenly older response still retained as unverified. |
| Original warning archives | 12/18 region/issue receipts matched | Six unavailable (Kirkwood base/mid/upper, Palisades mid/upper, Alpine upper). Not original resort point totals. |
| Hourly report and road comparison | Stored live reports verified; monitor scope incomplete in six NV groups and return I-80 | No “no material changes” claim. Return I-80 one prior incident awaiting second dispatch check. |
| Forecast skill and notifications | 242 matched, 1,153 pending and 27 disputed frozen predictions out of 1,422; 20 sampled independent gauge probes unavailable. Server poll 12:10 AM PST, zero attempted/accepted | No complete independent scoring or physical notification delivery. |
| Reno municipal road work | Independent audit stopped at top-level `partial` instead of reporting separate layer states | This patch retains the individual official layer receipt, counts and bounded reasons without relaxing the full listing gate. No claim about what broke the real source until rechecked. |
| Other local supplements | Patrol matched regional listing (zero scoped cases); avalanche membership matched, clocks unverified; Washoe and Carson checks completed | No regional incident clearance, physical plow activity, slope or lane-safety claim. |

The current production data source constraints above remain acceptance gates,
not failures to be hidden. The earlier exact scenario index is historical:
25 full, 5 scoped, 66 partial. Physical results, unauthorized source access,
and actual device notifications are not reconstructed or triggered for the audit.

## Actionable municipal receipt fix

The preceding audit failed at its assertion that every Reno layer must be
`listed`, before showing which endpoint failed. The worker already withheld
malformed and unavailable data but collapsed the reasons. The change preserves
per-layer transport, publisher, inventory, identity, schema and row-clock
diagnostics; returns only bounded, non-sensitive categories and counts; and
keeps valid schedule text separate from unknown layer coverage. Roads and the
applicable origin in Plan show a compact list of incomplete categories. The
independent audit reads all three layers for the same verified window and
reports their results individually, yet exits unsuccessfully unless every
layer and exact record qualifies. Fixtures test partial responses, 503,
truncation, malformed dates/text, stale receipts, complete availability and
field mismatch. The municipal schedule is never reinterpreted as current lane
status. No fallback detour was added.

## v360 validation and empty-layout schema correction

PR #537 was merged to `b2f75ce81c4574c6be4eb101de2835fa685ec8b4`, tracked
tree `628ca6d97b17f617ccb6fef1839bb274db60a270`. Native v360 published at
08:26:22 UTC; both hosts and the legacy redirect verified expected build
`acb41ae3fb0c` at 08:26:34 and 08:29:04 UTC. [PR CI 53271709753](https://github.com/cal2020/tahoe-signal/actions/runs/53271709753):
2,085 tests, zero failures, build/validation and isolated mobile/desktop
layout completed. Live Roads page reloaded the new version at 00:27 PST;
Carson City showed 11 published schedules, Reno 8, both separate and with
48-hour window and check clocks. Reno disclosure expanded to eight dated
notices. This verifies the current complete display, not a real lane status
or a live failed source; unavailable and partial displays are controlled tests.

[Main CI 53272000201](https://github.com/cal2020/tahoe-signal/actions/runs/53272000201)
completed with nine incomplete live steps. Quantitative grid **18/18**,
seven-day **126/126** dates and exact isolated production-page replay
**42/42** area-date rows passed. Narrative three of six current and three
future windows; Nevada six groups remain incomplete, while return I-80
was no longer among the monitor gaps. Independent Nevada 511 again denied
the RoadConditions public list (403, 08:27:46 UTC), with retry not before
08:57:46 UTC; respect this pause. CA checkpoints 161/161, travel-time
5/5 listed and zero current; snow 6/6 official lists but midnight zero
current numeric new-snow reports; named operations 3/6. NDOT direct 28/28, 22 recent, zero confirmed active. Original warning archives 12/18,
forecast verification 242 matched, 27 disputed, 1,165 pending.
Pavement coverage and independent gauges remain incomplete.

The new municipal checker exposed a separate actionable mismatch: Reno
projects all eight matched, but two empty layers failed the independent
schema test because MapServer omitted the optional `objectIdFieldName`.
The worker already correctly allowed the complete typed schema on zero
rows. Corrected the separate independent verifier to accept only the
same independently validated alternative (full typed fields or exact
object identifier on an empty inventory); naked empty replies still
fail. At **08:30:01–08:30:05 UTC** (00:30 PST), a fresh read of the exact
production v360 endpoint and the three official layers matched **3/3
layers, 8/8 projects, 0/0 maintenance and 0/0 detour schedule rows**.
All three sources returned HTTP 200, all three had the complete typed
schema, none returned the optional objectIdFieldName. This is exact
schedule-list agreement only, not road clearance. The new ninth
municipal regression covers full typed and malformed empty responses.
No source coverage criterion for other products was weakened.
