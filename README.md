# Tahoe Signal

Live Tahoe highway and mountain reports with durable change history and background email alerts.

**[Open the live Tahoe Signal dashboard](https://tahoe-signal.escape4242.chatgpt.site/)** — public live reports, weather and road cameras.

**Current launch scope: live reports only.** The owner chose to keep Cloudflare Free after the account exhausted its daily D1 read allowance. Durable history, overnight tracking, saved email preferences and background email alerts are blocked during the storage outage. Existing data has not been deleted. Direct official reports continue to work; do not treat this release as an operational unattended alert service until storage and scheduled receipts recover.

## Live sources

- NWS point forecast for South Lake Tahoe, with source issue time; forecast temperatures are not current observations.
- Caltrans District 3 still cameras along Tahoe approaches, with source image timestamps where supplied. Image availability and age vary by camera.
- Five official Caltrans reports: I-80, US-50, SR-88, SR-89 and SR-267.
- Heavenly, Kirkwood and Northstar: structured official lift reports.
- Palisades Tahoe, including Alpine: official mountain feed with lift and published parking-lot statuses. Empty road reports remain unknown.
- Heavenly and Kirkwood: Marc Merlin public conditions-post relays for lift, access-road and parking announcements.
- Northstar: official sitewide access/parking notices. No live parking-capacity or Northstar Drive status feed is available; missing notices mean unknown. Approach-highway reports are separate from resort-road status.

Palisades feed configuration is read from the integration publicly embedded on its mountain-report page. Its feed URL is used only server-side; no publisher token is stored in source or exposed by dashboard responses. Parking status is a published label, never a space count or reservation guarantee.

## Run and verify

Node.js 24 or newer. Run `npm install`, `npm run build`, `npm test`, `npm run validate`, then `npm run dev`. Preview opens at http://localhost:4173. Recorded fixtures are tests, not live fallback data.

`node scripts/check-live.mjs` is the strict production check and requires fresh scheduled receipts, available history and configured background email. `node scripts/check-live.mjs --allow-storage-outage` is the explicitly accepted live-report launch check used by CI while the owner keeps Free. It permits only a structured `503 STORAGE_LIMIT` for durable service/history; five fresh highways, four fresh resort lift feeds, weather, cameras, identity isolation and blocked public writes must still pass. Its output reports `expected_storage_outage`, `live_reports_only`, and the blocked features. Any other outage still fails.

## Background service

A separate Cloudflare Worker checks sources every minute using a Cron Trigger and stores immutable events, snapshots, run receipts, settings and the email outbox in D1. The dashboard forwards public reads, private personal subscription requests, and authorized owner service actions to this service. It runs without an open dashboard or this computer.

Initial snapshots and imported posts are silent. Changes are queued once, with frozen email payloads and stable Resend idempotency keys. Uncertain sends retry inside a 23-hour window, then require review. Provider acceptance is distinct from inbox delivery. No automatic data deletion is configured.

Each subscriber chooses highways, resorts, access/parking categories, and optionally individual lifts. Routine updates are combined into one message at most every 30 minutes by default, adjustable to 60 or 180 minutes. Highway status transitions (including chain controls) bypass that wait by default. Resort emails default to 6 AM–4 PM Pacific, adjustable per subscriber; highways remain available 24/7. Tracking and history continue after hours, while quieted resort changes are not replayed the next morning. A digest preserves each included event, source and observation time; it does not collapse the history into a latest-only snapshot. New sends reserve at most 80 messages per rolling 24 hours, 48 routine messages per rolling 24 hours, and 2,400 messages per rolling 31 days. These conservative limits are shared across all subscribers, count attempted messages as well as accepted ones, and cover this monitor only; other applications share the Resend account quota. Existing uncertain sends retain their frozen payload and original idempotency key. Budget-deferred events remain archived and queued. Limits apply to test messages too. A delivery lock prevents overlapping drains. Provider quota errors back off rather than discarding queued changes.

Deploy both the dashboard Worker and the separate Cloudflare background Worker to enable this policy in production; building or publishing dashboard source alone does not update the cron runner. The status endpoint reports the active background service policy and reservations. X ingestion is not connected yet.

Source failures retain the last valid snapshot and are recorded. Observations over ten minutes old are marked stale. Polling cannot recover transitions between checks, relay delays, or nights before activation. Overnight closure-report hours are estimates and include local/scheduled restrictions; they do not establish end-to-end route availability.

## Personal email signup and owner controls

Conditions and history are public. In My alerts, use the built-in ChatGPT sign-in, select a quick preset or individual data points, and explicitly opt in. Delivery uses only the platform-verified account email; there is no arbitrary recipient field. When email settings are available, Follow buttons beside live road, resort, lift, access and parking reports update a subscriber’s own confirmed preferences immediately. During a settings outage or while settings are loading, the controls instead say Select on this device. These bounded, validated local choices persist on that browser without sending a subscription request. My alerts provides Review, Undo and Clear controls. After service recovery, explicitly review and save to activate any local choices; a reconnect or sign-in never activates them automatically. New subscriptions and resumed subscriptions start with future changes. Manual selections use Save my choices. Each subscriber can pause/resume, adjust delivery timing, or use the signed unsubscribe link in an email; opening that link alone does not unsubscribe.

Individual lift choices filter structured official lift changes. Free-text lift posts require following all lifts; access and parking notices follow their selected categories. Forecasts and camera images remain view-only. A shared provider budget can delay delivery.

Subscription records and settings are private to the signed-in platform identity. Background service settings, manual checks, test emails and MCP requests remain owner-only. Anonymous visitors cannot subscribe, choose another recipient, or change service settings. Public status responses omit recipient addresses. Subscription writes require same-origin requests and version checks prevent stale-tab overwrites.

Runtime secrets are configured through the hosting tools, never committed: Site `BACKGROUND_MONITOR_URL`, `MONITOR_SERVICE_TOKEN`, `ALERT_OWNER_EMAIL`; background Worker `MONITOR_SERVICE_TOKEN`, `RESEND_API_KEY`, `ALERT_FROM_EMAIL`, `ALERT_TO_EMAIL`. Preserve existing bindings and schedule during updates.

## Publish

Sites identity is in `.openai/hosting.json`. `build.mjs` emits `dist/server/index.js` for Sites and `dist/background/index.js` for the separate scheduled Worker. The background Worker applies the additive `0004` indexes and `0006_delivery_schedule.sql` upgrade atomically before work, behind a durable schema marker. An exhausted account cannot apply them until database access returns. Existing records are retained; normal dashboard proxy requests never import or read the old Site database. Then publish the matching dashboard UI. Preserve the background Worker’s existing secrets, D1 binding and every-minute cron. Verify the actual scheduled receipt after deployment, not only trigger configuration. GitHub source, Site deployment and background Worker version are separate revisions.

Development transfer routes in `preview.mjs` serve only generated deployment source and migration SQL on localhost; they are not part of either production Worker. Local preview databases, credentials and build output are ignored.

## Weather and cameras

Weather and camera reads fetch their official sources even when the hosting platform denies access to its optional cache. Cache read/write failures do not prevent source retrieval or replace real data with samples. Use the Sources links when an upstream feed is unavailable. These read-only feeds do not generate emails or change background alert quotas.

## Launch reliability and outages

The background monitor needs a database plan sized for sustained polling and public traffic. D1 Free blocks every database query once the account-wide daily allowance is exhausted; successful deployment and a passing short smoke check do not prove remaining capacity. Confirm Workers/D1 usage and plan before launch. The paid Workers plan removes the free daily D1 cap; review current account pricing and usage before enabling billing.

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

The reliability repair removes preventable quota amplification. Overview does not poll durable status/history; Activity log reads history on entry and at most every five minutes while visible, with explicit refresh and window changes available immediately. Hidden tabs pause read polling. Public status uses the latest run receipt for email usage rather than scanning retained messages. Normal proxy calls never access or migrate the legacy Site database. Canonical cache keys ignore irrelevant parameters and bound history ranges.

All five road observations commit in one atomic batch. Four unchanged resort feeds take two database calls; changed operations posts use deterministic primary-key lookups rather than rescanning historic or undated posts. The same atomic write maintains a versioned public post snapshot. Valid seeded resort views use one query for eight keyed state rows and no historical-post reads. Older checkpoints seed from bounded indexed history; source failures, empty feeds and month changes retain valid context. Snapshot size bounds preserve whole text and category facts; full archive records are never removed. The complete monitor shares a 40-call D1 budget, including reserved receipt/lease cleanup. Local full-cron measurements were 22 calls on cold schema startup, 17 unchanged and 30 when all 12 streams changed. These are invocation counts, not billable-row estimates. Run receipts record real `rows_read`/`rows_written` metadata when D1 provides it; unknown measurements stay unknown.

Fanout commits notices and version-guarded cursors together. Fair persisted delivery scheduling bounds each pass and leaves unfinished work durable; cadence- and provider-budget-deferred notices do not rescan their payloads every minute. Frozen retry payloads, provider idempotency, resort quiet hours and urgent highway eligibility are preserved. Private subscription reads do not count all retained notices.

History responses bound timestamp ties and mark event, baseline and run truncation separately; truncation never deletes stored data. Incomplete event/baseline data produces an unknown overnight estimate and asks for a narrower window.

These fixes reduce avoidable usage. Cloudflare Free still enforces account-wide daily read/write allowances, shared with other projects. Once exhausted, real queries and index changes remain blocked until the UTC reset or an authorized plan upgrade. A low invocation count is not proof of unlimited capacity or email delivery; verify new scheduled receipts, real row-cost metrics, private saves and a provider receipt before announcing recovery.
