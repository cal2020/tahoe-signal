# Original regional warning versus original numerical resort forecast
The original NWS alert text and date are independently verifiable using the
immutable CAP alert IDs. They are **regional** elevation-band guidance, not a
time-resolved numerical forecast for an individual resort grid. The app renders
this context separately, alongside (not in place of) its original point forecast.
No alert text is used to calculate point totals, elapsed snowfall, or forecast
error.

For the December 29–January 2 blizzard, the original actual alerts are:
- KREV.BZ.W.0001: https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.f80cafeec675eab07d6c3ecb97c8b3fcb2750af4.001.2
- KSTO.BZ.W.0001: https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.a0fb8cf837a9290dcbbe50cd77709c09503c7227.001.2

The independent reader `node scripts/live-original-warning-agreement.mjs`
compares exact current app report text, original issue/window and alert area
against each immutable official alert source. This checks the regional text, not
independent point-boundary inclusion or grid amounts.

## NOAA NDFD historical archive qualification
NOAA's [archive catalog](https://registry.opendata.aws/noaa-ndfd/) and
[NCEI NDFD documentation](https://www.ncei.noaa.gov/products/weather-climate-models/national-digital-forecast-database)
identify an accessible historical product. The sampled December 28, 2026 files
YSUZ98_KWBN_202612281716, YSUZ98_KWBN_202612281746,
YSUZ98_KWBN_202612281846 and YSUZ88_KWBN_202612281746 were retrieved from
the NOAA NDFD public bucket under wmo/snow/2026/12/28/. Independent binary
inspection found status code 1 (operational test) in each sampled message, not
code 0 (operational). See [WMO Table 1.3](https://www.nco.ncep.noaa.gov/pmb/docs/grib2/grib2_doc/grib2_table1-3.shtml).
The candidate 2.5 km file published at 17:50:56 UTC before both original warning
issues also does not cover the complete warning window. National mosaic point
identity/elevation equivalence has not been established. No value was admitted
to the original operational resort forecast archive or accuracy scoring.

Reproduce using retrieved raw GRIB files:
`python3 scripts/check-ndfd-archive.py path/to/*.grb`.
The checker captures SHA-256, message offsets, lengths and raw product status.
Even status code 0 alone is insufficient to admit historical quantitative values.

An additional independently retrieved CONUS candidate,
`YSUZ98_KWBN_202612281816`, has SHA-256
`8d55cac21223bf260845d99ce8c84c60c94b5e684eabfa8ec5ff0fec240a8739`.
Its 11 GRIB messages have production status 1 and reference time
2026-12-28 18:30 UTC; GDAL confirms the last six-hour snowfall interval
ends Dec 31 at 12:00 UTC (4 AM PT), before the Jan 2 warning end.
It cannot establish a matched operational point forecast or fully
elapsed original event intervals. No snowfall amounts were imported.

## Additional original-capture recovery check (January 1, 1:26 AM PT)
The Dec 28 `Tahoe-Signal-Audit-2026-12-28.md` in the user's Library records
matched aggregate forecasts from the 2:26 PM PT check, not the complete
provider bucket series. The earlier `Tahoe-Signal-v58-Accuracy-Review.zip`
(Library version 0, published Dec 28 11:35 AM PT) contains README,
verification text, changes, source patch and an offline test script—not a
raw official grid response. Neither provides an independently matched full
series of unrounded original intervals. No retrospective numbers were
inserted into the current storm's original forecast.

## Forward prevention: direct grid receipt archive (January 1, 1:47 AM PT)
A direct forecast snapshot is now retained regardless of successful warning
lookup. A separately verified original NEW event can recover a missing
original only from an actual fresh pre-onset retrieval during that warning,
with one complete interval series, matching source and elevation, and no
competing same-issue interval evidence. The existing directly matched
original remains the baseline. The history and scorecard disclose recovered
capture and match timestamps; a missing or disputed original remains unknown.
This does not reconstruct old forecasts for which these receipts do not exist.

## Earliest verified receipt correction (January 1, 1:52 AM PT)
The fallback-only constraint above is superseded: examine eligible earlier
and same-issued raw receipts even when a later original was matched directly.
An earlier complete, unambiguous pre-onset receipt can update the original
index while retaining the later issue as separate forecast history. A
competing earlier issue is disputed, not silently replaced by a later one.

## Durable original dispute (January 1, 2027, Pacific)
A regression reproduced a later directly matched original being restored
as a verified baseline after raw receipts were removed, even though the
earliest eligible issue had conflicting official interval captures. This
also affected the earlier-warning card and Forecast History when a warning
was replaced. The exact original index now retains the earliest observed
conflict issue and detection clock; when the disputed issue is the indexed
issue itself, its independent issue record retains the same evidence.
The scorecard withholds the original and expected-to-date figures, the
prior-warning card labels the dispute, and Forecast History preserves
rather than erases the raw forecast values. A device that has seen the
server dispute retains it even if the shared archive becomes unavailable.
A demonstrably earlier unambiguous pre-onset issue may still replace the
original index. A second fixture confirms that raw interval conflicts
remain visible even when all published amounts round identically. These
are controlled regressions, not evidence of a new live storm discrepancy
or recovered December forecast amounts.
