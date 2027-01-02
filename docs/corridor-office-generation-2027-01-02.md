# Corridor exact generation lag — W04/W09/D08/O05

Live v369 audit 53278090795 attempt 5: three of four Mt. Rose reference points matched independent NWS products; SR-431 Bulls Eye hourly and raw issued 06:30:37 UTC vs independently retrieved 11:30:42 UTC. Local built v369 candidate four points matched; no live acceptance promotion.

For each distinct same-office pair, both valid exact product clocks of the older point must trail another point by at least three hours before one optional exact hourly + raw GeoJSON reread. Validate returned cell, unchanged exact raw and hourly elevations, forward-moving clocks and independently reported quantitative fields. Peer clocks are only a recheck trigger; no peer data substituted. Previous same-cell format recovery consumes its existing budget; suppress extra peer reads after access denial. If the exact reread cannot resolve both product generations, retain issue provenance and expose no current hourly/quantitative forecast for that point. The single-target scheduler never performs peer rechecks. Never imply travel safety or pavement measurements.

Candidate controlled test pending. Production v369 unchanged; native executor offline.