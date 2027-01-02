# NOAA historical snowfall archive: confirmed inventory, unresolved exact baseline

Checked **Jan 1, 2027, 8:18 PM Pacific** (Jan 2 UTC) in the bounded independent GitHub audit [run 53247043247](https://github.com/cal2020/tahoe-signal/actions/runs/53247043247). Direct publisher inventory, not cached search snippets.

NOAA's [NDFD registry](https://registry.opendata.aws/noaa-ndfd/) and [NCEI archive overview](https://www.ncei.noaa.gov/products/weather-climate-models/national-digital-forecast-database) identify the public unsigned S3 archive. A root listing discovered the snow parameter prefix; eight date-specific listings succeeded, each untruncated.

| Archive date UTC | Listed objects |
|---|---:|
| 2026-12-18 | 144 |
| 2026-12-19 | 143 |
| 2026-12-20 | 143 |
| 2026-12-21 | 144 |
| 2026-12-29 | 144 |
| 2026-12-30 | 143 |
| 2026-12-31 | 144 |
| 2027-01-01 | 144 |
| Total | 1149 |

The exact response-derived object examples, WMO heading counts and storage clocks are retained in [ndfd-snow-archive-inventory-20270102.json](ndfd-snow-archive-inventory-20270102.json). Reproduction is opt-in: `python3 scripts/check-ndfd-snow-archive.py`. It performs one root listing plus at most eight scoped date listings; stops on failure, does not decode forecast values, and does not run automatically in production.

## What this solves

- The archive is not merely hypothetical. Published snowfall forecast files for both December storm sequences were actually listed.
- This creates a reproducible independent research route for recovering historical forecast **products**, not missing observed snow and not a live road source.
- Archival filenames and object modification clocks are insufficient to establish an original WFO issue. The registry describes a combined mosaic; the [NWS API documentation](https://www.weather.gov/documentation/services-web-api) describes separate local WFO grid definitions. No equality of grid, exact issue, elevation, or original forecast windows has been demonstrated.
- No original resort expected-to-date totals were filled from this inventory. Unknown stays unknown; later forecasts are never subtracted from an earlier total.

## Subsequent decoding and remaining evidence gate

Identify the relevant geographic WMO product using authoritative metadata. Inspect GRIB2 issuance and accumulation metadata, then use a NOAA-recommended decoder to check location/grid/clock/units, exact interval coverage and any same-issue disagreements. A separately labeled historical mosaic may be useful if the original WFO point-grid mapping cannot be proved; it must never overwrite the original forecast scorecard, be represented as a snowfall measurement, or substitute its entire interval for an elapsed one. Existing forward point-grid capture remains the preferred original-issue evidence. Unknown historical equality is an external evidence limitation, not a numerical zero.


**Jan 1, 8:35 PM PT update:** the [follow-up decode](ndfd-snow-sample-receipts.md) succeeded for two actual objects, each with twelve six-hour snowfall grids and six separately sampled locations. The central NDFD production-cycle reference is not the WFO point API issue. A separate historical forecast disclosure is now provided in the candidate app; original totals and expected-to-date remain unavailable wherever exact WFO identity cannot be established.
