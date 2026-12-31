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

## December 30 source assurance

* California: check the official fourth FF-delimited TXT encoding in parallel with XML when JSON/CSV omit expected stations or have faults. The minimum inventory of twelve named Sierra stations is cross-referenced with [IEM CA_RWIS metadata](https://mesonet.agron.iastate.edu/geojson/network/CA_RWIS.geojson). A missing station has no source observation time or conditions. Additional listed stations may increase the denominator. The IEM archive retries once with a one-hour interval after an empty or failed three-hour export; its readings still lack probe quality flags.
* Nevada: retain the last-seen segment inventory for seven days, with the listing receipt stored separately from the unchanged source time. A missing segment is marked unknown, not cleared. The [documented Nevada 511 developer endpoint](https://www.nvroads.com/help/endpoint/roadconditions) is optional: configure a valid, authorized `NEVADA_511_API_KEY` in the server environment, never in the client or Git. No key is assumed or provisioned. It republishes conditions from the same agency; a repeated LastUpdated value is not a new measurement. Same-time conflicting statuses are withheld. No provider credential is exposed in results or error text. A source outage remains explicit.
* CHP: archived previous incident evidence is available to direct road reads as well as incident and monitor reads. Failure to retrieve a dispatch center cannot validate clearance.
* Plan: Echo Summit uses the 7,382-ft station elevation reference and presents a separate nearby NWS grid only when that grid is closer in elevation. The nearby location is not the highway or a correction to the road forecast. Both directions to/from a selected lodge are links to navigation rather than calculated or guaranteed routes.

## December 30 · Nevada incident coverage

The separate SR-88 Nevada approach (California border to US-395) now receives events from the Nevada 511 traffic list, including independent closures when its road-condition segment is missing. This does not add a seventh public watch group or imply a complete through route. The Plan shows selected California and Nevada event lists inline, scoped to the chosen candidate corridors, both directions. Older listings and previously current events that disappear are explicitly unverified (up to 24 hours based on the source time). Shared event history uses the existing bounded ten-minute evidence sampling; in-page prior observations fill the interval between shared writes. All prior entries remain separate from current closures, alerts and traffic markers. A missing list never establishes clearance. [Nevada 511 phone fallback](https://www.nvroads.com/about/phonefaq): 1-877-NVROADS provides official conditions and driving-time information; Tahoe Signal does not obtain an automated ETA from the phone service.

## December 30 · trip return evidence

The [Heavenly parking and shuttle page](https://www.skiheavenly.com/explore-the-resort/about-the-resort/getting-here-and-parking.aspx) prints four Kingsbury timetable columns: Transit Center, Boulder, Stagecoach, and Boulder on the return loop. Compare times only for the chosen pickup and destination; the table does not provide a final Transit Center arrival. New pickup/date/lodge selection invalidates earlier return-time assumptions. A custom parking address is not a verified shuttle stop, and the Plan does not treat lodge arrival as arrival at that car. Published departures are not live service or seat confirmations. The [Mountaineer FAQ](https://www.mountaineertransit.org/faq) places its Olympic Valley on-demand stop at the east side of the Village near CoffeeBar, distinct from the resort’s separately described shuttle stop. It recommends a 15-minute request lead or 30+ minutes when busy, during service only. No live vehicle prediction is claimed.

## December 30 · planner date and lodge scope

The readiness summary groups advisory reasons per route and retains separate urgent and unverified warnings where both apply. Changing the ski date, including an automatic date rollover, clears manual travel/return estimates and pass/parking confirmations instead of reusing yesterday’s timing. The selected ski mountain and actual arrival lodge have separate operating notices: a Village parking cancellation is never attributed to Alpine Lodge. A closure at either end blocks a cross-mountain ski plan; a conditional opening does not confirm transport or parking. Refund status for an individual reservation remains unverified.

## December 30 · local origin recognition and NDEX source review

The Plan bundles all 1,760 California and Nevada place names from the [2026 Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) ([download](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/2026_Gaz_place_national.zip)). Rebuild with `python scripts/generate-trip-origins.py /path/to/2026_Gaz_place_national.zip`. Representative coordinates are used at build time only to classify a conservative western approach; named local anchors are curated. The text match is local, not an exact address/ZIP lookup or a computed road route; no origin is sent to a geocoder. Duplicate names and distant places with no defensible regional approach require manual choice. The suggestion list is limited on mobile. Map directions retain the entered string, not the Census representative location.

NDOT's [NDEX/Waze export portal](https://colondexsrv.its.nv.gov/WAZE/) was rechecked at 9:15 PM PT. The [official incident export](https://colondexsrv.its.nv.gov/Waze_cifs/traffic-incidents.json) returned 77 records, but the newest update was June 8, 2022 despite a December 30, 2026 HTTP Last-Modified date. Some records contained far-future end times. It is not a current road restriction or traffic source and was not integrated. The two Waze inventory links returned HTML rather than directly usable JSON event evidence. Nevada 511 remains authoritative for official road restrictions; the optional authorized developer key is still not configured. A fresh HTTP receipt, stale export, or empty list cannot establish road clearance.

## Nevada incident locations

The traffic layer counts recent events separately from the ones with map locations. The list expires after 15 minutes. A successful road-condition request cannot refresh the traffic list. Events without verified positions remain in the list. A missing pin never confirms clearance.

When NEVADA_511_API_KEY is configured, the [Nevada 511 events feed](https://www.nvroads.com/help/endpoint/event) can supply a point for an existing public listing. The event ID, source ID, organization, road, direction, closure flag and update minute must match. Duplicate IDs, conflicting lane descriptions and out-of-area points cannot add a pin. A point represents an incident location only. It does not establish the start or end of a closure. Offline fixtures cover this match and feed outages. Production matching still needs an authorized key.

NV-88's border–US-395 evidence also has a separate background comparison receipt under Storm watch. The receipt preserves each source timestamp, the directed report, direct 511 links and independent restriction/traffic coverage. It compares only adjacent samples with matching segment inventory, non-decreasing source clocks and complete evidence. An identical-clock discrepancy retains the prior competing report; repeating the same source clock cannot resolve it. An unknown segment or missing traffic listing prevents a verified unchanged conclusion. The supplemental receipt does not add a subscription, California closure estimate, archived road event or delivery.

## December 31 · authorized Nevada developer access and request budget

Correction, Dec 31 at 10:25 AM PT: the signed-in [Nevada 511 API documentation](https://www.nvroads.com/developers/doc), shown in the user's screenshot, states that NDOT is reviewing the APIs and is not currently approving developer-key requests. The earlier successful HTTP response and accessible form did not establish that approvals were open. The user elected to pursue an expressly authorized limited-pilot exception; requests for an exception must not be represented as an approval or assumed to succeed. Public sources remain the operational path until an actual credential is authorized. The production secret name inventory did not contain `NEVADA_511_API_KEY`. The documented limit is ten calls per minute. For an authorized key configured on the server, the road-conditions and event-point endpoints now share one atomic D1 polling lease across foreground requests and the background worker: at most two requests per 65 seconds per shared database. A database error or missing database skips credentialed calls and retains public-feed checks. The cache stores only approved scoped normalized fields and the original provider observation time; a cached response, failed response or poll in progress does not renew source observations. HTTP 429 and invalid payloads remain explicit and do not trigger immediate new developer calls. No authenticated result or new road clearance is claimed until an authorized key is available and verified.

### Supplemental sources

The public Nevada road cards read [511 message signs](https://www.nvroads.com/messagesigns) for the six approaches. Only dated postings from the previous 15 minutes are displayed. Each keeps the sign location and all message phases. Signs may refer to intersecting roads and do not change a segment status, trigger a clearance notification or count toward current coverage. A missing or truncated list cannot establish that a road is clear.

The [Iowa State current station feed](https://mesonet.agron.iastate.edu/api/1/currents.json?network=CA_RWIS) adds a second way to read California surface probes when the direct publications lag. Station identifiers and coordinates must agree. The app keeps surface temperature and condition paired by probe, excludes failed hardware and ambiguous values, and displays recent ungraded samples separately. Air and subsurface temperatures are never substituted.

### Independent pavement audit (December 31, 2026)
Run `node scripts/live-pavement-agreement.mjs` to independently read the official Caltrans District 3 JSON, CSV, XML and text encodings, compare the twelve catalogued corridor stations by name, road and coordinates, and check exact provider observation time, healthy probe status and pavement temperature. The gate reports verified current observations separately from correctly disclosed unavailable stations; even perfect disclosure with zero usable sensors is an incomplete coverage result. Separate Iowa Environmental Mesonet and NOAA MADIS feed availability is reported, not counted as primary pavement verification. Unknown or newly listed stations require scope review. This audit is deliberately independent of the worker parser; it does not establish road traction, route clearance, or conditions between stations.

The worker now binds each parsed observation to its original raw sensor record. Duplicate indices, including an inactive row reusing a live index, cannot attach a different station's direction, air or surface readings to a parsed observation. A regression covers the cross-station contamination.
