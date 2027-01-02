# Earlier official regional outlooks: area expansion, not original grid totals

## Reproduction (January 2, 2027, Pacific)

The three Kirkwood elevation targets, Alpine upper target, and Palisades mid and upper targets had current NWS Winter Storm Watch KSTO.WS.A.0010, but no verified original NEW regional outlook on January 2 at 12:53 AM PT. A repeat direct app check at 1:03–1:04 AM PT confirmed the same six missing original receipts and fresh exact official point-zone metadata. Current warning issue is January 2 12:00 AM PT; the watch window is January 2 10:00 PM through January 3 10:00 PM PT.

- [Current official CAP message](https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.ac2e8d8217ddf5f80a741bb6c77201f97227fb62.002.2), VTEC CON, references two immutable alerts sent January 1 at 12:08 PM PT.
- [Earlier area expansion for CAZ133, CAZ136, CAZ139](https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.6f51c5d4eded37c5f1bd09d7474015176a7130ad.004.1) is the exact regional predecessor for these six targets; VTEC EXA, the same watch onset/end, and a regional watch forecast of 1–2 feet with locally higher peaks up to 3 feet. The preceding warning clause is not the watch forecast.
- [The other referenced expansion](https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.6f51c5d4eded37c5f1bd09d7474015176a7130ad.003.1) explicitly covers CAZ128/130, not the above resort points. Its text must not be assigned to these points.

Both earlier CAP documents were independently retrieved (HTTP 200), and the current message's explicit references were retrieved directly. The original NEW bulletin for the broader event is distinct from its area expansion. The six targets do **not** receive an invented original grid forecast or expected-to-date amount.

## Fix and acceptance

- Require the exact current zone-based CAP, current VTEC identity and explicit, bounded references; exact point metadata, canonical publisher identifiers, immutable source clocks, same event window, and exact zone membership. Require a unique qualified EXA/EXB, and withhold conflicts, stale mapping, malformed or unavailable references.
- Separate Earlier area-expansion outlook under **Weather → Forecast**. Group identical regional text while preserving the per-elevation evidence; never use this text for resort totals, numerical forecast error, or route clearance.
- Deduplicate identical immutable source reads per brief. Stop historical CAP attempts on publisher denial, and bound reference reads; do not trigger an alert or background test notification.
- Record the qualified coverage in rotating forecast receipts and the audit, separate from original NEW, current weather warnings and quantitative original grid evidence. Independent source audit checks the exact original expansion, current source, point mapping and the other explicit CAP references. Preserve the original coverage denominator.
- Controlled fixture contains the three dated official source messages; no live snowfall or road validation is inferred from replay. Current data and actual device delivery remain distinct verification tasks.
