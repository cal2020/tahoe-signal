# HYDRSA six-hour liquid precipitation independent source qualification — 2027-01-02

## Direct observation and limits

The official CNRFC [HYDRSA publication](https://www.cnrfc.noaa.gov/awipsProducts/RNOHYDRSA.php), independently opened on 2027-01-02, identifies issue SXUS56 KRSA 021605 and four six-hour PPQ intervals ending Jan 1 18Z, Jan 2 00Z, 06Z, 12Z. Its last PPD column is a separate 24-hour sum. The publisher explicitly distinguishes estimated, missing, and no measurable precipitation. The raw source was independently read before the workspace disconnect and the same report was visible through web retrieval after it.

The four independently qualified airport identities (not a complete source inventory) yielded these values in inches:

| Station | Jan 1 18Z | Jan 2 00Z | 06Z | 12Z |
|---|---:|---:|---:|---:|
| KRNO | 0.29 | 0.07 | 0.00 | 0.00 |
| KSAC | 0.07 | 0.02 | 0.00 | 0.00 |
| KSUU | 0.03 E | 0.00 | 0.00 E | 0.00 |
| KVCB | 0.00 | 0.00 | 0.00 | 0.00 |

14 nonestimated six-hour cells and 2 estimated cells. Three other registered airport IDs (KEDU, KTRK, KTVL) were not independently mapped. These are not measured pavement conditions, snowfall, exact hourly observations, or verified forecast skill. Do not split six-hour totals over hours or infer measurements for the missing stations. Compare only the exact native, pre-valid NWS six-hour forecast captured for the same station/grid and interval, after separately verifying the capture, issue, quality and conflict rules.

`scripts/audit-cnrfc-six-hour-source.mjs` is independent of the pending production parser. It provides an offline replay and exact same-issue scoped source representation comparison. A complete passing replay cannot promote the three omitted stations or estimated cells. It explicitly returns partial coverage even when the four qualified station listings match. It does not fetch the live publisher, alter the existing provisional capture or add any score. This is a companion to the production QC implementation interrupted by the workspace disconnect, not a replacement for it.

Reproduce on an independently saved, properly dated public publisher HTML:
```
node scripts/audit-cnrfc-six-hour-source.mjs saved-publisher.html 2027-01-02T17:15:00Z
```

The tests use a minimal controlled excerpt of the identified publication, not a saved full HTML response, to test exact UTC clocks, stations, estimates, missing data, and mismatch rejection.

## Exact v378 production follow-up

The full v378 audit [53331221815](https://github.com/cal2020/tahoe-signal/actions/runs/53331221815) ended with 17/33 scoped passing checks, not 96 original scenarios. The first scheduled historical archive capture happened after that audit's archive step. The subsequent [53331888070](https://github.com/cal2020/tahoe-signal/actions/runs/53331888070) was for newer source **not deployed**; its full release gate failed as expected. But its independently version-guarded archive check at 17:31:53Z directly observed v378 build 7f0ab19b7a3d before and after, exactly matched all 42 source cells across seven stations in the Jan 1 06Z archived issue and explicitly found no score-eligible provisional records. That supports historical receipt representation only. No completed original scenario is newly claimed by this note.

The later run read all seven Nevada route group restriction inventories successfully (16 listing requests), but the latest restriction observations were Jan 1 circa 18:38–18:40Z, nearly 23 hours prior to that check. Current coverage remained zero; absence of a current restriction is not evidence of open travel. No new independent CA pavement or physical-device evidence is claimed.
