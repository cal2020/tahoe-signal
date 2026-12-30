# Mobile audit — December 30, 2026

## Observed defects and changes

- Nevada 511 public list `lastUpdated` describes when the entry changed, not when a new field inspection occurred. Preserve its separate stale flag. A still-listed restriction is labeled with the source change time and not recently confirmed; the strict 30-minute verification threshold, map observations and confirmed restriction counts are unchanged. Stale or failed cached data is not promoted to current status.
- Recognized city names and addresses suggest a corridor; an unfamiliar origin resets the old route. Additional Bay Area, Sacramento-area and Nevada origins are supported. Reno to Heavenly now includes I-580, US-50 and the Nevada lodge approach. Exact address routing remains in Google Maps.
- Road readiness checks run automatically even without personal time inputs. The planning form exposes drive and delay inputs, calculates a departure target and shows distinct timing notes. Closures, holds, chains and unverified corridors are explicitly separated. No automatic traffic ETA or future road clearance is invented.
- CHP incidents in archived updates are matched by identity rather than their enclosing bulletin direction; moving within the report or changing the description no longer falsely implies that an incident disappeared.
- The short release blog entry explains road evidence, trip planning, resort closures, trail inventory, conflicting snowfall and location feedback.

## Browser evidence

Production v74 opened in Chrome at the HuckFinn custom path. Preview of the v75 source used the managed Sites preview with a 390 by 844 CSS-pixel frame, with actual agency reads (preview database is separate from production). Observed: mobile navigation, Today, mountain comparison, road detail, location chooser and Vallejo receipt, map and traffic layer, blog entry, plan address/lodge/approach, date/arrival, drive and delay, optional departure, pass and parking confirmation, crossing and lift/return timing inputs, save for comparison. A 9 AM arrival with 120-minute drive and 30-minute delay produced a 6:30 AM departure. Unknown origin removed the previous corridor; manual selection restored a corridor. Six Nevada groups were returned.

At approximately 3:09 PM PT, I-80 NV had five source rows explicitly saying No Report, US-50 six chain listings, NV-431 seven chain listings and four No Report, NV-207 three chain listings, NV-28 four chains-or-snow-tires listings, and I-580 two wind-related restrictions and two No Report. Source data can change; these are not present-time travel advice. All source-only older restrictions remain unverified by the app's freshness rule.

## Limits

The responsive preview is not an actual iPhone/Safari session. Geolocation permission behavior is covered by regression fixtures; a real user-device authorization is not exercised. The preview has no production archive, so historic discrepancies require production readback. The public Nevada list does not supply verified geometry for every closure; exact official developer geometry requires a keyed feed. California pavement readings can be unavailable. Real traffic ETA, road clearance, parking space, delivery of alerts, camera image interpretation and new snow measurements depend on their upstream sources; no paid navigation service or real subscription is invoked by this audit.
