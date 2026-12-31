# Storm windows — experimental planning aid

## Weather → Rain breaks near me

Choose device location (browser permission) or enter latitude and longitude. No address is required or committed. The exact point is held in memory, not uploaded or stored; only public z=8 map-tile indices go to the relay. Clear location or reload removes the point. The panel refreshes every five minutes while visible and open. There is no background notification or unattended service in this version.

The relay validates a fixed recent MRMS archived tile timestamp and regional tile coordinates and restricts upstream requests to Iowa Environmental Mesonet's documented mirror. It requires PNG type, signature and dimensions, and does not cache failed requests. The browser obtains three 3×3 mosaics observed 10 minutes apart. It estimates displacement using overlap of actual radar echo masks, rejects low overlap, rapidly changing motion, stale imagery and missing tiles, then advects a neighborhood around the selected point backwards from each five-minute forecast sample. Neighborhood uncertainty expands with lead time and motion disagreement. Only contiguous projected no-echo samples spanning at least 15 minutes appear as candidate breaks; mixed or missing evidence interrupts a break. Projection ends within 90 minutes. Image agreement is not a calibrated probability.

Source: [IEM MRMS archived imagery](https://mesonet1.agron.iastate.edu/ogc/); [NOAA MRMS](https://www.nssl.noaa.gov/projects/mrms/). Reflectivity is not a rain gauge. Transparent no-echo pixels are not confirmation of radar coverage, absence of drizzle, or a dry surface. New precipitation may form. Use the NWS radar and current observations before beginning work. The algorithm is a regional motion estimate, not a trained forecast model.

## Plan → Storm-window departure planner

Select I-80 Vallejo–Reno or US-50 Vallejo–Carson City, direction, and your own estimated drive duration (including delays). Twelve departures spaced 30 minutes apart are screened, with approximate passage times at all eleven reference points including the corresponding mountain summit. Each checkpoint window includes ±15 minutes. NWS hourly precipitation probability, weather text, temperature and gust forecasts and active warnings are considered. Missing or disputed evidence remains unknown. Forecast rain/snow/ice, gusts, cold and alerts screen out the "lower precipitation" category; thresholds are conservative interface heuristics, not agency thresholds.

The planner is a forecast-only reference point comparison, not automatic routing, road clearance, a safe departure recommendation, or a continuous roadway forecast. Sparse points and approximate travel-time fractions miss local hazards. Current selected-highway status and official Caltrans/Nevada 511 links remain separate, and users must recheck closures, chain requirements, pavement and traffic before departure. Route radar projection, forecast amount calibration, turn-by-turn travel times and predictive alerts are follow-up work.

## Validation

- Deterministic tests cover moving echo bands, stale/empty/inconsistent frames, out-of-bounds estimation, malformed relay URLs/images and incomplete/stale route evidence and hazard screening.
- Live source check on 2026-12-31: 27/27 archived raster tiles for a representative Vallejo point (weather frame 11:20 AM Pacific) retrieved from the IEM mirror. Three-frame motion produced a projected no-echo candidate from 11:50 AM to 12:15 PM Pacific at the representative point, not the user's address. This is a single live-source replay, not proof of prediction accuracy.
- Before promoting to a dependable alerting feature, archive predictions with observation timestamps, compare each 5-minute forecast against subsequent radar and rain-gauge observations at 15/30/60/90-minute lead times, measure start/end error, dry-window misses and false-dry rate separately, and report performance by event class. Do not issue calibrated probability or guaranteed dry-window claims before that evaluation.
