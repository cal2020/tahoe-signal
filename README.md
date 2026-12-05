# Tahoe Signal

Live Tahoe highway and mountain reports with durable change history and background email alerts.

**[Open the live Tahoe Signal dashboard](https://tahoe-signal.escape4242.chatgpt.site/)** — public reports, weather, road cameras and change history. Owner email settings remain protected.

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

## Background service

A separate Cloudflare Worker checks sources every minute using a Cron Trigger and stores immutable events, snapshots, run receipts, settings and the email outbox in D1. The dashboard forwards reads and authorized owner actions to this service. It runs without an open dashboard or this computer.

Initial snapshots and imported posts are silent. Changes are queued once, with frozen email payloads and stable Resend idempotency keys. Uncertain sends retry inside a 23-hour window, then require review. Provider acceptance is distinct from inbox delivery. No automatic data deletion is configured.

The delivery policy combines routine report edits and resort changes into one message at most every 30 minutes when updates exist. Highway status transitions (including chain controls) bypass that wait. A digest preserves each included event, source and observation time; it does not collapse the history into a latest-only snapshot. New sends reserve at most 80 messages per rolling 24 hours, 48 routine messages per rolling 24 hours, and 2,400 messages per rolling 31 days. These conservative limits count attempted messages as well as accepted ones and cover this monitor only; other applications share the Resend account quota. Existing uncertain sends retain their frozen payload and original idempotency key. Budget-deferred events remain archived and queued. Limits apply to test messages too. A delivery lock prevents overlapping drains. Provider quota errors back off rather than discarding queued changes.

Deploy both the dashboard Worker and the separate Cloudflare background Worker to enable this policy in production; building or publishing dashboard source alone does not update the cron runner. The status endpoint reports the active background service policy and reservations. X ingestion is not connected yet.

Source failures retain the last valid snapshot and are recorded. Observations over ten minutes old are marked stale. Polling cannot recover transitions between checks, relay delays, or nights before activation. Overnight closure-report hours are estimates and include local/scheduled restrictions; they do not establish end-to-end route availability.

## Public access and owner controls

Conditions and history are public. Background settings, manual checks, test emails and MCP requests require the owner's platform-authenticated identity. Public status responses omit the recipient; visitors cannot alter the owner's subscription or send email. This is an owner alert service, not an open subscriber signup.

Runtime secrets are configured through the hosting tools, never committed: Site `BACKGROUND_MONITOR_URL`, `MONITOR_SERVICE_TOKEN`, `ALERT_OWNER_EMAIL`; background Worker `MONITOR_SERVICE_TOKEN`, `RESEND_API_KEY`, `ALERT_FROM_EMAIL`, `ALERT_TO_EMAIL`. Preserve existing bindings and schedule during updates.

## Publish

Sites identity is in `.openai/hosting.json`. `build.mjs` emits `dist/server/index.js` for Sites and `dist/background/index.js` for the separate scheduled Worker. Apply additive D1 migrations before backend changes. Publish the compatible dashboard before a backend introduces new event types. Verify the actual scheduled receipt after deployment, not only trigger configuration. GitHub source, Site deployment and background Worker version are separate revisions.

Development transfer routes in `preview.mjs` serve only generated deployment source and migration SQL on localhost; they are not part of either production Worker. Local preview databases, credentials and build output are ignored.

## Weather and cameras

Weather and camera reads fetch their official sources even when the hosting platform denies access to its optional cache. Cache read/write failures do not prevent source retrieval or replace real data with samples. Use the Sources links when an upstream feed is unavailable. These read-only feeds do not generate emails or change background alert quotas.
