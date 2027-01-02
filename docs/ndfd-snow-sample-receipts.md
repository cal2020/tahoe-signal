# Historical NOAA snowfall forecast samples: independently decoded

Checked Jan 1, 2027, **8:34:58–8:35:04 PM PT**. [Exact research job](https://github.com/cal2020/tahoe-signal/actions/runs/53248811654/job/164901056478). Both publisher-listed file byte counts, timestamps and SHA-256 digests were confirmed. NOAA-recommended wgrib2 3.8.0 decoded unaltered ASNOW snowfall accumulation in metres, with the nearest archive-cell coordinates separately for all six resorts. The runner used the compatible JasPer 4.2.9 library. No app endpoint was refreshed, no observations were written and no notification was triggered.

These are intentionally **fixed research samples**, not the original local NWS point forecasts. The NOAA [NDFD encoding documentation](https://vlab.noaa.gov/web/mdl/ndfd-grib-all-sections) describes the GRIB reference time as the central production cycle. The [NWS point API](https://www.weather.gov/documentation/services-web-api) uses each weather office's own grid. An archive file has no verified per-cell WFO issue timestamp or cell elevation here. Thus equal coordinates or a matching central clock cannot prove the original point-grid issue. The Dec 30 sample occurs during the later storm sequence, not before its onset.

## Fixed 72-hour forecast windows

| Resort (nearest archive cell) | Dec 19 4 PM–Dec 22 4 PM PT | Dec 30 4 PM–Jan 2 4 PM PT |
|---|---:|---:|
| Kirkwood | 22.6″ | 33.9″ |
| Heavenly | 9.2″ | 18.5″ |
| Northstar | 11.5″ | 19.8″ |
| Alpine Meadows | 22.6″ | 27.4″ |
| Palisades Olympic Valley | 25.2″ | 27.2″ |
| Mt. Rose | 8.7″ | 14.1″ |

These are *forecasts* for the exact fixed 72-hour intervals, not measured or full-storm snowfall, and not forecasts remaining now. Each object has twelve consecutive, non-overlapping six-hour accumulation fields and a 2,539.703 m Lambert conformal grid. Totals are computed with exact metre-to-inch conversion, then rounded. The public UI uses a separate collapsed historical section with individual resort cards, three 24-hour subperiods, requested sample dates, nearest grid locations, unknown elevation and direct NOAA file links. The current storm scorecard remains unchanged.

- [First official file](https://noaa-ndfd-pds.s3.amazonaws.com/wmo/snow/2026/12/19/YSUZ98_KWBN_202612192347) · storage clock Dec 19 3:51:31 PM PT · reference cycle Dec 19 4 PM PT.
- [Second official file](https://noaa-ndfd-pds.s3.amazonaws.com/wmo/snow/2026/12/30/YSUZ98_KWBN_202612302347) · storage clock Dec 30 3:50:23 PM PT · reference cycle Dec 30 4 PM PT.

[Full evidence: exact decoder output, source clocks, hashes, grid metadata, six-hour bounds and original values in metres](ndfd-snow-sample-receipts-20270102.json). The app's historical fixture is checked against this canonical receipt. This remains separate from the exact first saved WFO forecast and cannot establish forecast error or repair missing actual snowfall measurements. The bounded script can be reproduced with a compatible, installed NOAA-recommended wgrib2 version 3.8.0; it never executes in production or as a recurring audit.
