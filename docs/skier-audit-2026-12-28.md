# Tahoe Signal • skier audit, Dec 28, 2026

## What would change my decision?

- **Can I cross the pass?** A clear chain checkpoint only answers the chain question. At 6:04 PM PT the Kyburz reopening coexisted with a 5:48 PM CHP crash near Echo. Plan pairs a selected arrival hour with its pass forecast, shows restriction and incident evidence, and does not infer route availability from a green sensor. I-580 northbound incidents must not become southbound closures. See [road evidence](road-evidence.md).
- **Could I actually ski this mountain today?** The archived afternoon sample at 2:59 PM covered 51 of 104 listed lifts, with 403 of 624 trails across five reporting resorts. A later Alpine list of 57 trails could not replace 13 at the daytime observation. Counts at the busiest observed lift sample for each resort can occur at different times. A skier relying on an indispensable return lift or on the only beginner chair must still check that lift. Scheduled, partial and held states do not count as fully open. No passage or route is inferred from acreage.
- **Which snowfall numbers can I compare?** Stations, grid elevations, first full estimates, remaining windows and sources are separate. Two pairs of forecast locations resolve to the same grid. Approximate target labels must not be read as exact summit elevations. Published point range bounds are not model confidence limits. An NWS event without verified start and end cannot define an original total. Regional amounts and the Palisades combined blog are never resort gauge readings.
- **Can I infer ice, traffic speed or a lane count from a dark camera?** No. Image processing flags poor visibility of the image, color and change for human inspection. A bright red region might be a brake light, a sign or a reflection. Timing and direction must come from the source. No external language or vision model determines travel safety.

## How the calculations run

The Worker samples the official inventory on five-minute monitor ticks during the Pacific daytime sampling window, 8:30 AM to 4 PM, with a final check for delayed daytime timestamps. The highest concurrent open count within each resort wins, using the newest report on ties. Display the trail counts from that same report. Summed open counts divided by summed inventories give the overall percentages. Coverage is separate for each measure. The shared database keeps readings through a 45-day rolling horizon. One forecast target is revisited per minute tick, with on-demand band refreshes. Dated public reports and hourly gaps are distinct. Camera checks run on visible images in the browser.

## Evidence and residual gaps

The additive migration imports five saved Dec 28 inventory checks and six earliest recoverable complete upper-mountain blizzard forecasts. Earlier hourly excerpts are not a complete observation log. Irregular reporting and missed ticks can understate a peak. Some operators count scheduled or held lifts differently. Missing readings, closed lanes, stale measurements and an agency declaring a road open must remain distinguishable. The most useful next sources would be authoritative georeferenced trail and lift polygons, reliable incident clearance notifications, and measured traffic speeds. The current trail percentage cannot establish the percentage of acres open, traversability, or vertical feet accessible.

Verification uses the network-isolated test suite, a migrated SQLite database, browser checks and public API checks. Production receipt and release evidence are recorded separately.
