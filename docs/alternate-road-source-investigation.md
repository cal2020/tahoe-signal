# Alternate pavement and Nevada coverage: source investigation

The checks below concern source interfaces and availability only, not observations. A successful HTTP read or a map link does not count as a valid sensor or road restriction.

| Candidate | Evidence | Disposition |
| --- | --- | --- |
| WeatherShare | [WSRTC project](https://www.westernstates.org/Projects/Weathershare/), [Caltrans maintenance contract](https://dot.ca.gov/-/media/dot-media/programs/research-innovation-system-information/documents/research-notes/task4501-rns-11-25-a11y.pdf) | Repository for Caltrans RWIS plus other weather distributors. Not a demonstrated separate pavement instrument. No verified authorized public surface API found. |
| One Stop Shop | [WSRTC public traveler project](https://www.westernstates.org/Impact/OSS/Default.html), [public map](https://oss.weathershare.org/) | Public manual reference; no directly verified dated surface values from this interface. |
| Caltrans maintenance vehicles | [Tahoe ITS strategic plan](https://www.trpa.gov/wp-content/uploads/documents/TahoeBasinITSStrategicPlanReport_Final8-26-15.pdf) | Onboard infrared temperature sensors described; no verified public measurement feed. Plow tracking cannot substitute for pavement. |
| Caltrans District 9 status layer | [Public ArcGIS layer](https://services1.arcgis.com/8CpMUd3fdw6aXef7/ArcGIS/rest/services/D9_Road_Status_Public/FeatureServer/0) | Layer metadata shows last data edit September 22, 2020. No dated per-segment observations. Reject for current Tahoe/Nevada restrictions. |
| NDOT NDEX/Waze | [Official distribution landing page](https://colondexsrv.its.nv.gov/WAZE/), [NDOT NDEX inventory](https://www.dot.nv.gov/doing-business/about-ndot/ndot-divisions/operations/traffic-operations/nevadaitrp/inventory) | Describes statewide real-time construction, incident, restriction and closure distribution. First inspect public landing-page controls for a documented read path; no partner or authenticated calls, no inferred fresh reports. NDEX is the same agency's warehouse rather than independent field measurement. |

Run `node scripts/check-ndex-public-interface.mjs` to check the exact documented landing page with a GET, without credentials, script execution, form submission or retries. A visible public navigation URL warrants a separate review of its data and intended public usage before adding an adapter. A denial or missing controls is not proof of zero incidents. Do not treat either candidate as a replacement for unavailable verified Nevada 511 segment reports or Caltrans pavement observations.
