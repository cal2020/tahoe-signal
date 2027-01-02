# Storm Watch: retain official measurement station elevations and 72-hour snowfall

## Live reproduction and direct corroboration (Jan 2, 2027 PT)

* 11:26:20 AM: Ridgepop /api/snow exposed the six separate named Palisades/Alpine stations but omitted their structured `elevationFt` fields. CSV therefore lacked officially supplied elevations, and the storm scorecard omitted the published 72-hour figures.
* 11:28:13 AM: re-read the official Palisades Tahoe mountain report's configured provider, [MtnFeed configuration](https://v4.mtnfeed.com/resorts/palisades-tahoe.json) and [MtnPowder report](https://mtnpowder.com/feed/v3.json), resort ID 61, issued 9:30:23 AM PST on Jan 2. The primary publisher page is [Mountain Report](https://www.palisadestahoe.com/mountain-information/mountain-report). The station names explicitly contain feet. Do not confuse summit forecast elevations with station elevations.

| Exact publisher station name | Elevation ft | Since lifts closed | Last 24h | Last 48h | Last 72h | Snow depth |
|---|---:|---:|---:|---:|---:|---:|
| Palisades Base, el. 6200' | 6200 | 0 | 2 | Not published | 31 | 86 |
| Palisades Mid-Mountain, el. 8000' | 8000 | 1 | 7 | Not published | 50 | 89 |
| Palisades Siberia Crest, el. 8700' | 8700 | Not published | Not published | Not published | Not published | Not published |
| Alpine Base, el. 6950' | 6950 | 0 | 6 | Not published | 40 | 85 |
| Alpine Mid-Mountain, el. 8120' | 8120 | 1 | 7 | Not published | 50 | 89 |
| Alpine Summit, el. 8543' | 8543 | Not published | Not published | Not published | Not published | Not published |

All amounts are publisher-listed inches, not new independent stake readings. The report clock is not proof of a precise clearing cutoff. The 72-hour amounts are overlapping rolling reports, not additional storm snowfall and not substitutes for unavailable 48-hour observations. Keep the resort-wide shared total separate.

## Regression / checklist mapping

* S01, S03, S04: source name, station elevation, exact measure, timing and missingness preserved; numeric CSV works for both legacy and current records. No inference from nearby terrain, unlabeled numbers or other units.
* Hourly/background watches: old station key and watch label preserved when the structured field is simply redundant with the exact publisher station name. Fingerprinting still detects real changes. Conflicting explicit elevation is not treated as equivalent.
* Storm scorecard / resort evidence: show a distinct 72h amount only when available, keep report and separate measurement window information, avoid duplicating the elevation already printed in the station name.
* Independent live snowfall verification rejects missing or incorrect structured elevation for explicitly named Palisades stations. Nonredundant or unqualified source metadata is not invented.
* `tests/palisades-station-elevation.test.mjs` and `tests/live-snow-agreement.test.mjs` cover the fixture and upgrade behavior. The broader source-coverage and missing historical forecast intervals remain distinct open evidence items; these changes do not resolve Nevada or unsupported original forecast intervals.
