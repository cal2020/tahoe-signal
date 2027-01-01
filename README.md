# Ridgepop

Live Tahoe highway and mountain reports with durable change history and background email alerts.

**[Open Ridgepop](https://huckfinn.ai/tahoe/)** — live reports, weather, cameras and history require no sign-in. The older GitHub Pages copy is separately published and can lag this source.

[Manage private email alerts](https://tahoe-signal.escape4242.chatgpt.site/#alerts) on the existing alert service. Its managed database and unattended email pipeline remain in use. Email alerts are a premium feature (see [Premium email alerts](#premium-email-alerts)); on-screen watches and phone notifications are free. Subscribers manage their private choices and unsubscribe without a ChatGPT account.

**Managed-storage recovery:** The dashboard can use its built-in Sites database after a complete, verified migration. The existing Free Cloudflare Worker schedules checks and relays email without using the exhausted account’s D1 database. No Workers Paid upgrade is required. Activation is gated by the imported history, subscription position, prior sending ledger and credential-continuity proof. Historical observation gaps remain visible; they are not reconstructed as guessed road changes.

## Live sources

- NWS point forecast for South Lake Tahoe, with source issue time; forecast temperatures are not current observations.
- Caltrans District 3 still cameras along Tahoe approaches, with source image timestamps where supplied. Image availability and age vary by camera.
- Five official Caltrans reports: I-80, US-50, SR-88, SR-89 and SR-267.
- Heavenly, Kirkwood and Northstar: structured official lift reports.
- Palisades Tahoe, including Alpine: official mountain feed with lift and published parking-lot statuses. Empty road reports remain unknown.
- Heavenly and Kirkwood: Marc Merlin public conditions-post relays for lift, access-road and parking announcements.
- Northstar: official sitewide access/parking notices. No live parking-capacity or Northstar Drive status feed is available; missing notices mean unknown. Approach-highway reports are separate from resort-road status.

Palisades feed configuration is read from the integration publicly embedded on its mountain-report page. Its feed URL is used only server-side; no publisher token is stored in source or exposed by dashboard responses. Parking status is a published label, never a space count or reservation guarantee.

### Official Facebook updates

Today shows lift disruptions. Mountains and Lifts show the original post, Pacific publication time, a direct Page link and a viewer that loads Meta’s timeline only on request. Sources & trust lists the five publishers for six ski areas. Palisades Tahoe covers both sides. The [Dec 31 Kirkwood notice](https://www.facebook.com/KirkwoodMtn/posts/pfbid0qSfxWXV78WrZrUhD9cY2aMuTn48y7bv8gLCMk88Zwa56bWG1xuA7TkzauYwmhfKml) is a manually checked seven-day advisory. A later lift opening supersedes its warning. Its display window says nothing about the repair date.

The existing protected scheduler reads five fixed Page IDs every five minutes at minutes ending in 2 and 7. See each operator’s About > Page transparency record when reviewing the registry in worker/facebook-operations.js. Enable automatic reads with a server-side secret named `FACEBOOK_PAGE_ACCESS_TOKEN` for a system user with [Meta Page Public Content Access](https://developers.facebook.com/docs/features-reference/page-public-content-access/) approved for the app. Keep the token out of URLs, browsers and the repository. The Page viewer works independently. Without authorization, automatic checks are off and the scheduler sends no request to Meta.

After activation, verify the five `facebook.pages` states and timestamps at [/api/operations-news](https://ridgepop.com/api/operations-news) and [/api/lift-terrain](https://ridgepop.com/api/lift-terrain) across two cycles. Public reads use the existing evidence cache. The last 48 hours are considered, up to 50 feed items and 20 operational excerpts per Page. A missing identity field or more results sets partial coverage. Only complete, recent checks can create new full-day decisions. Visitor posts, undated messages and unpublished posts are excluded. Ambiguous text stays advisory. Reopening decisions supersede earlier Facebook closures for the same date and area. A failed or old check cannot establish current status. Raw inventory and history are preserved. No new outbound notifications are enabled.

## Run and verify

Node.js 24 or newer. Run `npm install`, `npm run build`, `npm test`, `npm run validate`, then `npm run dev`. Preview opens at http://localhost:4173. Recorded fixtures are tests, not live fallback data.

`node scripts/check-live.mjs` is the strict production check and requires fresh scheduled receipts, available history and configured background email. `node scripts/check-live.mjs --allow-storage-outage` is a narrow diagnostic for a known storage incident; it is not the production CI gate or evidence of recovery. It permits only a structured `503 STORAGE_LIMIT` for durable service/history; five fresh highways, four fresh resort lift feeds, weather, cameras, identity isolation and blocked public writes must still pass. Its output reports `expected_storage_outage`, `live_reports_only`, and the blocked features. Any other outage still fails.

## Background service

The existing Free Cloudflare Worker triggers a protected Site writer every minute. The Site’s managed D1 stores immutable events, snapshots, run receipts, private subscriptions and the email ledger. The same Site database serves public history and private settings; requests do not proxy back to the exhausted account database. The Resend API key stays encrypted on the Cloudflare Worker, which forwards frozen messages through a constrained authenticated relay. Neither service creates a visitor identity. It runs without an open dashboard or this computer.

Initial snapshots, imported posts and road notices whose start time is only added, dropped or rephrased are silent. Changes are queued once, with frozen email payloads and stable Resend idempotency keys. Uncertain sends retry inside a 23-hour window, then require review. Provider acceptance is distinct from inbox delivery. No automatic data deletion is configured.

Each subscriber chooses highways, resorts, access/parking categories, and optionally individual lifts. Routine updates are combined into one message at most every 30 minutes by default, adjustable to 60 or 180 minutes. Highway status transitions (including chain controls) bypass that wait by default. Resort emails default to 6 AM–4 PM Pacific, adjustable per subscriber; highways remain available 24/7. Tracking and history continue after hours, while quieted resort changes are not replayed the next morning. A digest preserves each included event, source and observation time; it does not collapse the history into a latest-only snapshot. New sends reserve at most 40 messages per rolling 24 hours, 24 routine messages per rolling 24 hours, and 1,000 messages per rolling 31 days. These conservative limits are shared across all subscribers, count attempted messages as well as accepted ones, and cover this monitor only; other applications share the Resend account quota. Existing uncertain sends retain their frozen payload and original idempotency key. Budget-deferred events remain archived and queued. Limits apply to test messages too. A delivery lock prevents overlapping drains. Provider quota errors back off rather than discarding queued changes.

Deploy both the dashboard Worker and the stateless Cloudflare scheduler/relay to enable this policy in production; building or publishing dashboard source alone does not update the cron runner. The status endpoint reports the active background service policy and reservations. X ingestion is not connected yet.

Source failures retain the last valid snapshot and are recorded. Observations over ten minutes old are marked stale. Polling cannot recover transitions between checks, relay delays, or nights before activation. Overnight closure-report hours include only intervals bracketed by adjacent successful road checks no more than ten minutes apart. Failed road checks, larger monitoring gaps, missing report status and unbracketed window edges are excluded and shown as unknown hours. These estimates include local/scheduled restrictions and do not establish end-to-end route availability.

## Personal email signup and owner controls

Conditions and history are public. In My alerts, link the browser once with a private email link, then add, change or stop highways, resorts and lifts there. Alerts go only to an address confirmed through that link, and new subscribers opt in explicitly. The link lasts up to 30 days, and every alert email carries it as Manage your choices. The public GitHub Pages copy keeps no private settings: its link opens the main site. When email settings are available, Follow buttons beside live road, resort, lift, access and parking reports update a subscriber’s own confirmed preferences immediately. During a settings outage or while settings are loading, the controls instead say Select on this device. These bounded, validated local choices persist on that browser without sending a subscription request. My alerts provides Review, Undo and Clear controls. After service recovery, explicitly review and save to activate any local choices; a reconnect or sign-in never activates them automatically. New subscriptions and resumed subscriptions start with future changes. Manual selections use Save my choices. Each subscriber can pause/resume, adjust delivery timing, or use the signed unsubscribe link in an email; opening that link alone does not unsubscribe.

Individual lift choices filter structured official lift changes. Free-text lift posts require following all lifts; access and parking notices follow their selected categories. Forecasts and camera images remain view-only. A shared provider budget can delay delivery.

Subscription records and settings are private to the signed-in platform identity. Background service settings, manual checks, test emails and MCP requests remain owner-only. Anonymous visitors cannot subscribe, choose another recipient, or change service settings. Public status responses omit recipient addresses. Subscription writes require same-origin requests and version checks prevent stale-tab overwrites.

Runtime secrets are configured through the hosting tools, never committed: Site `MONITOR_SERVICE_TOKEN` and `ALERT_OWNER_EMAIL`, and optionally `PREMIUM_EMAILS`, `EMAIL_ALERTS_ACCESS` and `CONTENT_SECURITY_POLICY`; Cloudflare Worker `MONITOR_SERVICE_TOKEN`, `RESEND_API_KEY`, `ALERT_FROM_EMAIL`, `ALERT_TO_EMAIL`. The Site keeps the existing Cloudflare URL as its email relay and uses `MONITOR_STORAGE_MODE=sites-managed` with the verified migration ID/digest. The Cloudflare scheduler has the fixed `SITE_MONITOR_URL`. Preserve the existing service/HMAC secret, sender, bindings and schedule. Temporary `TAHOE_MIGRATION_*` settings are restricted to operator maintenance and removed at activation.

## Publish

Sites identity is in `.openai/hosting.json`. `build.mjs` emits `dist/server/index.js` for Sites and `dist/background/index.js` for the stateless Cloudflare scheduler/relay. Native Sites schema migrations include the durable storage proof tables. Follow [the private migration protocol](docs/free-storage-migration.md) to recover the full old database, verify every page and table, preserve prior provider receipts and reconcile existing target data. Only an actual atomic promotion can supply the runtime’s strict boolean permission to send. A configuration string or an empty healthy database cannot substitute for this proof.

The old Cloudflare mutation paths and schema initialization are frozen while `SITE_MONITOR_URL` is configured. The relay/configuration paths require the existing server credential and never access D1. After promotion, remove the temporary migration credential and activate the proof-bound managed storage. Verify two fresh scheduled receipts, signed-in preference save/reload, history and an authorized provider-accepted email. GitHub source, Site deployment and Cloudflare Worker version are separate revisions.

Development transfer routes in `preview.mjs` serve only generated deployment source and migration SQL on localhost; they are not part of either production Worker. Local preview databases, credentials and build output are ignored.

## Weather and cameras

Weather and camera reads fetch their official sources even when the hosting platform denies access to its optional cache. Cache read/write failures do not prevent source retrieval or replace real data with samples. Use the Sources links when an upstream feed is unavailable. These read-only feeds do not generate emails or change background alert quotas.

## Launch reliability and outages

The original account’s D1 Free allowance is shared across its databases. Exhaustion blocks ordinary table queries, but Cloudflare’s supported full-export path can recover the data. This deployment keeps that account Free and moves the authoritative data to the Site’s existing managed storage after verified promotion. The old database and private export remain preserved. No billing change is part of this recovery; provider limits and upstream outages still require honest health reporting.

Migration `0004_launch_read_indexes.sql` adds indexes without deleting history. Highway cards use a small snapshot endpoint; history baselines use bounded indexed lookups. The background service coalesces identical public reads for 20 seconds and clears them after checks and mutations. Private subscription responses never share that cache. Sender preparation uses bounded joins/batches and processes every selected delivery target, so another subscriber's digest cooldown does not block urgent road alerts.

If background storage is unavailable, APIs return an explicit retryable 503. Highway cards can still read live Caltrans reports, labeled separately from unavailable durable history. Email settings reads retry automatically and have a manual Retry control; cloud saves are disabled until settings can be confirmed. Device-only Follow choices remain interactive and require explicit review and save after recovery. Existing edits stay visible during transient failures. No successful save, archive coverage, or email delivery is inferred from a storage error.

The production dashboard has no simulation mode and ignores older saved demo preferences. Resort loading runs independently of archive health. If storage is blocked, the dashboard can still retrieve official resort lift reports and supported operations sources directly, with a visible notice that history and email alerts are unavailable. Missing source reports stay unknown; a loading placeholder is never used as a permanent error state.

Returning visitors’ malformed legacy browser snapshots/history cannot suppress current official road reports. Live data renders independently from optional device storage and archive rendering. Road reads have bounded timeouts and automatic retries; the dashboard distinguishes loading from unavailable rather than reporting a misleading 0/5. HTML is not cached so reloads retrieve the current release.

Cold direct highway reads retry each failed official source once, within the dashboard request timeout. Concurrent visitors share that bounded read; successful reports cache for 60 seconds and incomplete results only for two seconds. Persistent failures stay unavailable and trigger the dashboard’s recovery flow.

## Public navigation and camera images

The four Overview cards are keyboard- and touch-accessible shortcuts. Roads, cameras and the on-screen watchlist open their corresponding views; weather opens the forecast. Shared section paths such as `/cameras`, `/roads`, `/mountains`, `/weather`, `/history`, `/alerts` and `/sources` redirect to the matching dashboard view.

Camera directory requests have a bounded timeout and coalesce overlapping refreshes. Image frames refresh each minute while the camera view is visible, and Refresh cameras requests new frames. Each image has an explicit source link and route filters include SR-267 and SR-28. Caltrans can publish an offline placeholder even when its directory says the camera is in service; source image time and usability must be checked in the image itself. Directory retrieval time is not image capture time.

During a storage outage, About history export opens an explanation instead of downloading an empty file. Public Refresh live reports checks highways, mountains, weather and cameras, with immediate progress and actual availability results. The separate background-recording control is visible only to the owner when authorized. Individual mountain and camera refreshes also show progress and completion or failure. Trip checklists validate legacy browser data and preserve keyboard focus after building a brief.

## Bounded Free-plan monitor work

The reliability repair removes preventable quota amplification. Overview does not poll durable status/history; Activity log reads history on entry and at most every five minutes while visible, with explicit refresh and window changes available immediately. Hidden tabs pause read polling. Public status uses the latest run receipt for email usage rather than scanning retained messages. Managed requests use the verified Site database directly; imports are restricted to temporary authenticated maintenance. Canonical cache keys ignore irrelevant parameters and bound history ranges.

All five road observations commit in one atomic batch. Four unchanged resort feeds take two database calls; changed operations posts use deterministic primary-key lookups rather than rescanning historic or undated posts. The same atomic write maintains a versioned public post snapshot. Valid seeded resort views use one query for eight keyed state rows and no historical-post reads. Older checkpoints seed from bounded indexed history; source failures, empty feeds and month changes retain valid context. Snapshot size bounds preserve whole text and category facts; full archive records are never removed. The complete monitor shares a 40-call D1 budget, including reserved receipt/lease cleanup. Local full-cron measurements were 22 calls on cold schema startup, 17 unchanged and 30 when all 12 streams changed. These are invocation counts, not billable-row estimates. Run receipts record real `rows_read`/`rows_written` metadata when D1 provides it; unknown measurements stay unknown.

Fanout commits notices and version-guarded cursors together. Fair persisted delivery scheduling bounds each pass and leaves unfinished work durable; cadence- and provider-budget-deferred notices do not rescan their payloads every minute. Frozen retry payloads, provider idempotency, resort quiet hours and urgent highway eligibility are preserved. Private subscription reads do not count all retained notices.

History responses bound timestamp ties and mark event, baseline and run truncation separately; truncation never deletes stored data. Incomplete event/baseline data produces an unknown overnight estimate and asks for a narrower window. Truncated run receipts cannot bridge omitted checks; only the bounded, evidenced portion can contribute to a duration. Historical window boundaries use indexed single-receipt lookups before and after the range, without reconstructing missing observations.

These fixes reduce avoidable usage. Cloudflare Free still enforces account-wide daily read/write allowances, shared with other projects. Once exhausted, real queries and index changes remain blocked until the UTC reset or an authorized plan upgrade. A low invocation count is not proof of unlimited capacity or email delivery; verify new scheduled receipts, real row-cost metrics, private saves and a provider receipt before announcing recovery.

## Direct reports and navigation

Both Ridgepop logos link home, and every non-Overview view has a clear Back to overview control. Official reports opens Sources & trust. Overview mountain cards open `#resort/<id>` directly, with the selected resort’s structured lift list, access and parking reports, timestamps, Retry and official-source links. All resorts returns to the full list. Trip briefs embed the same destination report for Heavenly, Kirkwood, Palisades Tahoe and Northstar, including late-arriving source data. Missing reports stay unknown.

A successful archive response with stale or missing lifts can recover fresh official lift data without discarding historical operations context. Failed direct resort reads have a short retry cache; successful reports retain the normal bounded cache.

Email signup exposes topic choices, frequency (30 minutes, hourly, every 3 hours, or at most once every 24 hours), detail (brief, standard, full reports), prompt highway alerts and Pacific resort hours before explicit opt-in. These settings remain editable in My alerts. Brief emails contain headlines and source links; standard includes current road reports or selected lift changes; full adds previous road reports or resort source snapshots. Existing subscriptions keep their choices until edited. Shared limits can delay delivery, and selecting prompt highway alerts bypasses the routine interval.

### Access from your lodge

Lifts & terrain asks which lodge you are starting from, remembers it on that device, and shows which parts of the mountain are reachable from there and whether you can get back. It names the lift or connecting trail responsible, marks what changed since the last check that day, and tags the key links in the lift list. The same summary appears on that resort's Mountains page. Each key link keeps the ordinary Watch on screen button.

- **Status** comes only from the official lift and trail reports already on the page. Scheduled, weather-flagged and unlisted lifts are never shown as open, and a report older than two hours is labeled as last known.
- **Connections** are fixed geography in `accessMaps` in `app.html`, read from each resort's own trail map: Heavenly 2026-27, Northstar and Palisades Tahoe 2025-26, Mt. Rose 2025, Kirkwood 2022. When a resort adds or removes a lift or link, edit it there; `tests/lodge-access.test.mjs` checks that every ID still matches the feed's name for it.
- **Left out on purpose:** expert-only runs, hiking and shuttles. Mt. Rose publishes no trail status, so a closed connecting trail there cannot be shown.

### Plan a day

The parking card also compares the lodges of a mountain for the day you pick: what each one reaches, which lifts that depends on, the National Weather Service forecast and alerts for that day, the roads in, and how many open runs suit the easiest level in your group. With a lodge picked, plan B says what you lose if a key lift closes, which areas to stay out of because there would be no lift back, and which lodge is better then. The plan can be shared as text.

- **Lift status counts only for the day it describes:** today while lifts run or are about to, and tomorrow once the resort posts its plan. Any other day shows what each lodge depends on, never today's closures. Heavenly lists every lift as closed overnight, so tomorrow there is always planned this way until morning.
- **The day:** the card opens on today, and from 4 PM, when the lifts close, on tomorrow. A day you pick stays picked until it has passed.
- **Another lodge is offered only when it is better:** its own lifts run, and it reaches more of the mountain, there and back, than staying put does. After 3 PM nobody is told to drive to another lodge.
- **Nothing is left silent:** a missing forecast, storm-warning feed or lift report is said on the card. After one failed check, the last known lift status counts for half an hour and is labelled that way.
- **"Easy blues"** means groomed blue runs. The resorts do not grade blues any further.
- **Runs** are counted only on parts of the mountain you can reach and get back from, and for greens and easy blues the card names them. Mt. Rose publishes no trail list.

### Where to park

Lifts & terrain shows the parking rule for every lodge on the day you pick: whether to reserve, until what time, what it costs for the people in the car, where to book and the cancel-by time. The trip brief carries the same rule for its destination.

- **Rules** are in `parkingRules` in `app.html`, copied from each resort's own page, with a link and the date they were checked. The Heavenly Village garage price comes from the city, and its height limit from parking directories. They cover the 2026-27 season.
- **Each autumn,** update the dates, the source and the checked date there, and the matching list in `tests/parking-rules.test.mjs`. A day outside the dates a resort lists shows "Check first" instead of a guess.
- **Not shown:** how many spaces are left. No resort publishes that.

## External public dashboard

`node scripts/build-public.mjs` builds `dist/public/index.html` for the GitHub Pages public dashboard. Roads, resorts, history, weather and cameras read the existing public backend without credentials. Cross-origin reads are restricted to the GitHub Pages origin and strip identity headers. The public dashboard calls the protected email API with a private email token; no ChatGPT account is required. Existing managed storage and delivery stay in place.

## Email-only signup and management

Choose highways, resorts, categories or individual lifts, frequency, detail and Pacific resort hours in My alerts. Enter an email and request confirmation. A new subscriber stays disabled until confirming, and confirmation starts from current history. Existing subscriptions remain unchanged until an authenticated save. Verification GETs never activate email; confirmation uses an expiring one-use POST. Private management links are scoped to one address, expire after 30 days and use URL fragments that the app removes before further navigation. Mail contains both management and unsubscribe access. Use another email ends the browser session without pausing the previous subscription.

Verification mail shares the existing outbox, provider idempotency and 40/day sending cap. Requests are bounded to one per address per ten minutes, five per IP per hour, ten globally per hour and forty per day. Limited requests return a clear retry error. Expired unsent confirmations are cancelled. Pending verification records are retained for eight days with bounded cleanup. Migrations 0008 and 0009 add the indexed request table and email lookup; history, saved settings and sending-ledger proof are preserved. No new runtime secret or billing change is required.

### December 20 audit
The snow page now retrieves six independent official measuring-area reports (four source systems); Northstar missing notice does not imply road or parking availability. Historic seasonal winter closures are excluded from active closure estimates. Verified email management links use the canonical Site origin and are remembered on the same browser for the token lifetime. Shared email attempt reservations are 40/rolling 24h, 24 routine/rolling 24h, and 1,000/rolling 31d; other projects use the same provider quota and are not included in the app ledger.

### Independent condition coverage and source audit (December 20, 2026)

The mountain view separates three observation types: official resort snow readings, hourly USDA NRCS SNOTEL snowpack depth/water equivalent, and NWS forecast text at each independent station area. Station snowpack-depth change is **not** snowfall. The reported snow stake's location and issue time are preserved; older resort reports (>12h) are explicitly labeled. Palisades Tahoe's published resort-wide storm/season totals are distinct from its six named measuring stations. Mt. Rose XML supplies parking labels, wind, chutes, terrain parks and lift states. Vail ski-trail coverage is derived from unique official ski-trail IDs when supplied. No absent station total is filled with an invented zero.

The road page retains five Caltrans archived corridor reports and additionally provides read-only point controls from [Caltrans Districts 3 and 10](https://cwwp2.dot.ca.gov/chain-controls.html), restricted to the mountain routes. Individual point status and record times are shown; a no-restriction point does not establish a clear corridor. A directional traffic hold is explicitly called out even when the report also contains chain controls. The camera directory uses both districts without the previous fixed 50-row cap; the SR-88 Pine Grove camera is on the foothill approach, not at the resort. Official mountain webcam links supplement still imagery.

NDOT has suspended approval of developer API keys. Nevada 511 public road conditions and map remain linked for NV-431, NV-207, Nevada US-50 and Nevada I-80. Automated conditions for these Nevada segments are not asserted, and no undocumented/key-gated endpoint is called. This is an outstanding data coverage limitation.

New read-only endpoints: `/api/snow-stations` (USDA hourly CSV), `/api/chain-points` (Caltrans CC JSON), `/api/mountain-forecast` (NWS point forecasts). These do not write monitor history or enqueue emails. Public source failures are independently surfaced, and partial district coverage is labeled.

### Background Web Push (Home Screen and supported desktop browsers)

The device watch list is independent of email subscriptions. Use **My alerts → Background notifications → Enable background push** from a supported browser; on iOS/iPadOS 16.4+ launch the Home Screen web app. Add highway or mountain watches, then use **Send background test** and close the app or lock the device. The test is persisted for the protected minute scheduler (eligible after 20 seconds); the status screen distinguishes queued, push-provider accepted, rejected and uncertain outcomes. Provider acceptance does not prove that the OS displayed the notification.

- Stable P-256 VAPID public key and private JWK are runtime bindings `PUSH_VAPID_PUBLIC` and `PUSH_VAPID_PRIVATE` (the latter is a secret; never rotate it without re-enrollment). The Worker uses native WebCrypto per RFC 8291/8292. Provider HTTPS origins are allowlisted and redirects rejected.
- The existing protected Sites-managed scheduler continues its road/resort/email cycle. Device tests are checked each successful minute; conditional push watch polling occurs at five-minute boundaries, with lift/terrain polls staggered around snow (15-minute) and forecast (30-minute) reads. Archived road/access data must be fresh. No devices or unwatched sources incur extra weather feed reads. This initial deployment supports at most 50 devices, 12 automatic deliveries per poll and 12 automatic attempts per device per 24-hour window; missed checks and provider errors can delay or suppress delivery. Notifications are not an emergency warning system.
- No alert sends on first baseline, missing or stale data. A device capability is stored locally and hashed at rest; no device email or personal identity is required. Subscriptions can be disabled individually; expired endpoints are removed. The independent push tables are additive and included in maintenance export review. The push path never consumes the email outbox or provider quota. Test and routine notifications are reserved before sending, and ambiguous network results are not replayed.
- Production verification: confirm `/api/push/config` is configured and its last poll advances, run `npm test`, and perform the installed iPhone test. Do not claim handset display from a server receipt.

### Share Ridgepop
The persistent top-right Share control invokes the platform's native share sheet when supported. It always shares the public address, https://huckfinn.ai/tahoe/ (never the current URL, private preferences or email-management tokens). If sharing is unsupported, it copies the public link or offers a selectable link when clipboard access fails. A bounded powder-and-snowflake burst plays on tap and respects reduced-motion settings.

### Map: cumulative snowfall forecast

The overview's geographic map now separates measured SNOTEL snowpack depth (blue)
from NWS grid forecast new snowfall (purple). Tap 1d through 7d to compare the same
cumulative window across all six ski areas. Each marker opens its forecast grid
elevation, source issue time, exact Pacific time window and seven totals.
The keyless `/api/snowfall-forecast` feed uses six independently located NWS
Sacramento/Reno grids. It starts at the next complete six-hour UTC interval,
sums only contiguous nonoverlapping periods in the requested window, converts
the NWS units to inches, and reports a missing/partial window instead of zero.
Grid elevations are not claimed to be summit measurements. Forecast data is
cached for ten minutes and fetched only when that map layer is selected.
Mountain map callouts use collision-aware placement with leader lines and original
geographic anchors; road observations retain their independent reports.

### Location focus and regional forecast context

On Overview, manually choose a Tahoe area or explicitly request device location.
The map centers on that point only within its covered geography. The focus tabs
rank the nearest three tracked ski areas by straight-line distance, show their
official snow reports, point/grid forecasts and lift states with source times,
and highlight nearby road observations and camera links. Outside Tahoe the view
shows tracked ski areas for trip planning, not purported local road conditions.
The browser keeps a device fix in tab session storage for up to 30 minutes.
Expiry is checked again on resume. Only a nearby named area is remembered
locally across sessions. The app sends no coordinates to the server.
If location fails, choose a town, route or resort in the same dialog. On iOS,
**Reload & retry** requests a fresh page because WebKit can retain a denial.
A one-use marker carries the tap and snow range for less than a minute. Regular
visits do not ask. Permission settings remain under device and browser control.
Use Update location to refresh the fix or All Tahoe to restore the
regional view. Nearest-mountain weather is a named NWS point, not a forecast
for the device coordinates.

Cumulative forecast markers remain direct NWS grid values. If a newer NWS
winter storm alert from the same office overlaps the window, show an amber
outline and the regional alert's snowfall guidance, timing, and issuance.
Regional ranges must not overwrite the grid totals or be read as resort-specific
measurements.

### App icon

The icon is a snowy peak that sends a signal over the lake. The files are in `assets/icon`: an SVG for browser tabs (one bold arc below 48 px, two arcs and the lake's ripples above), a 180 px PNG for the Home Screen and for browsers without SVG icons, and `favicon.ico` for anything that asks for that address. `worker/index.js` holds copies of them, and `tests/app-icon.test.mjs` fails if a copy differs. A Home Screen icon is copied when it is added, so an existing one keeps the old picture until it is added again.

### Blog

`blog/posts.json` holds the posts, newest first: what changed and how to use it, in plain words. A post has a slug, a date, a title, a summary and a body made of these blocks: `p` (a paragraph), `h` (a heading), `steps` (a numbered list), `picture` with `alt` (a WebP file in `blog/pictures`, 720 px wide), `go` with `label` and `note` (a button to a screen of the app), `icon` and `small`. `pin` puts one post on top.

`scripts/blog.mjs` checks the posts and the build puts them into the page, so a post that names a missing picture or screen stops the build. The addresses are `#blog` and `#blog/<slug>`; `/blog` and `/blog/<slug>` lead there. The pictures are served at `/blog/<name>.webp`, and the other addresses of this app load them from there. A line at the top of the overview names the newest posts until the visitor opens the blog or hides the line, and for 45 days at most. That choice stays on the device (`ts-blogSeen`).

This repository is public: a post names no person, no lodging and no plans.

### Premium email alerts

The email provider's allowance is small (100 messages a day on the free plan) and shared with other projects, so email alerts are not open to everyone. On-screen watches and phone notifications use none of it and stay free.

- **Who has email:** the owner (`ALERT_OWNER_EMAIL`, `ALERT_TO_EMAIL`), every address in the `PREMIUM_EMAILS` runtime value (separated by commas, spaces or new lines), and anyone who subscribed before email became premium (`EMAIL_PREMIUM_SINCE` in `worker/subscriptions.js`, 4:00 PM Pacific on December 26, 2026). They can still get their private link, change, pause, resume and unsubscribe.
- **Taking someone off:** remove the address from `PREMIUM_EMAILS`. Its alert emails stop at the next delivery run, waiting ones are cancelled, and My alerts says the address no longer has email. The choices stay saved, so adding the address back starts new alerts again without a backlog. This does not apply to the owner or to people who subscribed before email became premium; they pause or unsubscribe themselves.
- **Everyone else:** asking for a link sends no email, stores nothing and uses none of the sending allowance. The reply is the same for every address, so it never shows who has email alerts. A signed-in visitor without email alerts cannot start a subscription either; the service answers `PREMIUM_REQUIRED`.
- **Opening sign-up to everyone:** set the runtime value `EMAIL_ALERTS_ACCESS` to exactly `open`. Any other value, or none, keeps email premium. People who join while sign-up is open need to be listed to keep email once it is premium again.
- **On the page:** My alerts says email is premium, keeps the private-link request for people who have it, and hides the sign-up form and the Follow buttons. The page learns the mode from `/api/subscription` (`emailAlerts`: `premium` or `open`).
- One address can ask for at most three links a day, so a known address cannot use up the shared daily link allowance.

### Page and link safety

- **Scripts:** every document is sent with a Content-Security-Policy. A script runs only with the nonce of its own response, so markup that arrives in a report cannot run script. The build marks the page's two script elements and fails if the page gains another or an inline event handler. Only this site and ChatGPT, which hosts it, may frame a page.
- **After publishing, load the live site once and look at the browser console.** The policy was checked against this build in a browser, but not on the hosting platform, which adds a script of its own and takes the nonce from the header. If something is blocked, set the runtime value `CONTENT_SECURITY_POLICY` to `report` (nothing is blocked, the console lists what would be) or `off`, without a new build.
- **Links:** a link that arrived with a report never runs as a script or data address, and every value the page puts into a link or attribute is escaped.
- **Phone notifications:** one network can enable at most six new devices a day (only a keyed fingerprint of its address is kept, for two days), and a device that watches nothing and has never been reached gives its place back after two weeks. Both keep one caller from taking all 50 places.

### Release checks

`/api/version` returns a content hash of the shipped source. `npm run build` writes the same hash to `dist/build-id.txt`, and `node scripts/check-live.mjs` warns when production differs. A green check alone does not mean that a merged change is live. `/privacy` describes stored data; set the optional `PRIVACY_CONTACT` runtime value to publish a deletion contact.
