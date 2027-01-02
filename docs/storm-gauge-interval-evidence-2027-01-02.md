# Rainfall forecast accuracy — verify the accumulation window before scoring

Follow-up to issue #290. Airport forecast verification is separate from snowfall
verification, radar echo timing, personal rainfall and travel safety.

The existing sources use NWS observation listings or an explicit Iowa State
airport precipitation amount paired with the routine NOAA METAR from the same
instrument. These establish an observation/report time, and in the fallback
case corroborating publication, but not a proven top-of-hour accumulation.
The [NWS observation FAQ](https://www.weather.gov/lot/weather_observations_faq)
describes routine METAR issuance before the hour. The [ASOS information reporting
manual](https://www.weather.gov/asos/InformationReporting.html) distinguishes a
separate 60-minute SHEF accumulation product with missing-value handling.
No verified current and historical SHEF feed for all seven fixed points was
established in this change. Do not assume the METAR timestamp is that period.

* Keep original forecast predictions and nearest-report associations, including
  legacy records. Legacy `matched` denotes a nearby association for compatibility.
* New primary and fallback evidence retains source, read clock, report clock,
  source record and original measurement metadata; conflicting rechecks retain
  the original evidence. Report timestamp offset is not the accumulation offset.
* API exactMatched is zero, approximateMatched counts associations; all exact
  score sample sizes are zero, error values null, calibration empty. Every
  associated record carries scoreEligible false and null accumulation endpoints.
* UI shows the forecast hour and report clock separately, labels nearby reports
  as unscored, and does not show misleading accuracy statistics, even when a
  stale earlier API reply is returned. Radar verification remains separate.
* Tests distinguish the seven-minute early, on-hour and seven-minute late
  routine reports, preserving values, source and clocks without certifying
  an accumulation interval. Legacy associations retain data but are never
  promoted to exact scores. Existing quality and contradiction tests remain.
* The independent audit asserts the no-score invariant independently of the
  nearby-event matcher and keeps sampling published report facts. Sample
  reproduction is not proof of accumulation-window alignment.

Remaining source task: locate a documented, publicly accessible accumulation
product, establish its station identity, units, interval start/end, QC and
publication clocks, test incomplete/late/corrected periods, then implement an
explicit exact-score path. Until then the app must not emit exact-hour scores.
