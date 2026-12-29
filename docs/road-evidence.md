# Road evidence and the December 28 coverage check

The Roads page separates four questions. A public feed can answer one while the other three remain unknown.

| Question | Evidence | Expiry and gaps |
| --- | --- | --- |
| Does Nevada report a restriction? | [Nevada 511 road conditions](https://www.nvroads.com/roadconditions), by named segment | An observation must be at most 30 minutes old and have a reported condition. A “No Report” row remains unknown. |
| Is there a traffic incident? | [Nevada 511 traffic events](https://www.nvroads.com/list/events/traffic), by roadway, direction, location and lane description | The app uses a list up to 15 minutes old and an event update up to 30 minutes old. Future and ended events are excluded. Older or recurring listings require confirmation. A ramp or individual lane closure alone does not close the highway. |
| What weather did a roadside station observe? | [Nevada 511 weather stations](https://www.nvroads.com/list/weatherstations) and [Caltrans RWIS](https://cwwp2.dot.ca.gov/roadway-weather-information-systems.html) | A current air temperature, gust or precipitation report describes that station only. No ice, road opening or pavement temperature is inferred. |
| Did a surface probe work? | Caltrans districts 3 and 10, [JSON](https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.json), [CSV](https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.csv) and [XML](https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.xml) | A probe needs a valid surface status, a no-error code and a station record no more than 30 minutes old. Temperature readings use tenths of a degree Celsius converted to Fahrenheit. |

## What the public feeds returned

These are historical checks of the new parsers against public feeds on December 28, 2026. They do not describe current travel conditions.

* **6:09 PM PT** — The district 3 feeds returned May observations under current HTTP response headers. All 11 scoped surface reports expired. The app uses observation dates, so it rejected those readings.
* **6:10 PM PT** — The same feeds returned 1 of 11 usable pavement reports, 8 failed probes and 2 expired stations. Riverton Barn on eastbound US-50 reported trace moisture and 34.9°F at the surface. Nine stations had recent roadside weather. The eleventh sensor in the updated scope is SR-28 at Dollar Point.
* **6:10 PM PT** — Nevada 511 returned “No Report” on all 29 previously tracked segments and all four added Reno–Carson I-580 segments. The road-condition count was therefore 0 of 33. Separately, 31 of 35 station records were current. The traffic list showed incident 346000 on northbound I-580 at South Virginia Street, two right lanes closed, updated at 5:49 PM PT. A much older I-80 ramp listing was retained as unverified.

NV station counts refer to distinct provider records. Some instruments are co-located. The I-580 group includes the shared US-395 freeway. It excludes the parallel US-395 Alternate and unrelated northern and southern US-395 segments. Traffic reports without a recognizable in-scope location can be missed, so an empty filtered list cannot establish clearance.

## Computation, retention and tests

The server reads the paginated Nevada lists and combines California feed formats by station. It checks times against Pacific time, allows five minutes of clock skew and retains the raw reporting window. The same restriction logic runs in the browser and server. The foreground APIs can save the latest sampled usable readings in the shared D1 evidence cache. The cache allows at most one update per feed every ten minutes and displays prior samples up to seven days old as history. It cannot recover observations the app never captured.

Run the following after building the project.

```sh
node --test tests/road-evidence.test.mjs tests/nv-freshness.test.mjs tests/road-data-accuracy.test.mjs tests/road-conflicts.test.mjs tests/source-freshness-coverage.test.mjs
```
