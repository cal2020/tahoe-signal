# NWS issue-clock and archival receipt integrity (W01, W20, R05)

At 11:39 UTC Jan 1, the independent production v315 audit matched 15/18 forecast targets. Palisades base and the shared Mt. Rose mid/upper cell displayed an 11:30:44 UTC issue while the independent official GeoJSON response and a bounded explicit GeoJSON retry returned 06:30:40 UTC. No like-issued numeric comparison was possible.

The live audit now optionally requests the documented JSON-LD representation of the identical official grid only if BOTH earlier valid responses remain older than the app issue. This is one additional request per unique affected cell, no cache-busting or new location, not a different publisher. Unsupported or malformed representation, denial, stale issue, wrong coordinates, changed amounts or same-issue dispute stays incomplete. All receipts and exact issues are retained; a newer issue invalidates an earlier matching older target on the same shared grid. NWS API content negotiation documentation: https://www.weather.gov/documentation/services-web-api.

A direct grid archive insert is deduplicated to one retrieval clock per minute/bucket and exact interval digest. Read the projected stored clock and matching interval data back within the existing bounded history batch: a second check in the same minute cannot claim its distinct clock was retained. Corrupt digest rows cannot provide a verified receipt.

When the provider returns an older issue, retain the higher-water forecast's original captured time. The displayed newer issue must not carry the older observed issue's raw-grid receipt as current proof. Keep the older response/receipt and the historical retained issue/receipt separate, without advancing the saved observation clock or making current recommendations depend on the rollback. Existing historical raw data remains intact.

Controlled regressions cover both source representations, shared cells, wrong and inaccessible data, same-minute archive dedup, corrupt rows, exact readback, retained forecast and source-clock UI. Production deployment and exact live issue agreement are still required.
