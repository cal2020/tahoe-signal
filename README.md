# Tahoe Signal

A responsive Tahoe travel dashboard built as a dependency-free Cloudflare Worker.

## Run

- `npm run build` embeds app.html in the Worker.
- `npm run dev` serves the built Worker at http://localhost:4173.
- `npm test` exercises road parsing, source failures, regional camera filtering, routing, and frontend syntax.
- `npm run validate` checks the deployment artifact.

## Implemented

Five Caltrans highway reports (80, 50, 88, 89, 267), regional schematic map with selectable routes and zoom, NWS forecast, District 3 road camera list and route filters, browser-local report change history and CSV export, saved watch rules with visible alerts while open, resort operations source links and archives, trip briefs and saved preparation checklist, independent email subscription links, and a labeled isolated fictional storm scenario.

## Data boundaries

Public feeds are retrieved by the Worker and cached for up to 120 seconds. The browser refreshes reports and weather every five minutes while open. Road labels summarize report text and can include a closure on only one segment or a scheduled connector closure; full source reports remain accessible. No label establishes end-to-end route availability.

Version 2 provides server-side change history and a Resend email outbox. Unattended operation requires an enabled, verified linked cloud schedule, and email delivery requires configured runtime secrets. There is no social-feed ingestion, live resort operations integration, or navigation engine. Recorded times are observations, not exact closure times. Camera image timestamps are shown when the source provides them; retrieval is not proof of image freshness. Weather is a forecast period, not a measured current temperature.

Browser storage contains on-screen watch rules, observed snapshots, and optional trip preferences. The durable server archive and background alert settings use D1. Demo reports and history are not persisted into live snapshots.

## Source and deployment

Sites identity is in .openai/hosting.json. Run `node build.mjs`, validate, and package with the Sites source workflow. The production artifact is dist/server/index.js. Build output is ignored by Git. The source helper owns source synchronization and deployment packaging.

This project is independent of the owner's shared portfolio and does not enroll itself in unrelated public catalogs.

## Version 2: persistent monitoring

D1 stores immutable report events, current snapshots, check receipts, preferences, and an email outbox. The platform applies the generated Drizzle migration during deployment. The archive is shared only within this owner-private Site; preserve owner-only access because the monitor tool is authorized at the platform boundary.

`POST /mcp` exposes `check_roads_and_send_alerts` and `read_monitor_status` for a linked cloud schedule. A background schedule must be created and verified separately; publishing code does not enable a scheduler. The writer fetches uncached official road reports, archives normalized report changes transactionally, and queues selected-road emails. The first report is a silent baseline. An unavailable report records a partial check and never overwrites the last valid state.

Runtime secrets: `RESEND_API_KEY`, `ALERT_FROM_EMAIL` (verified Resend sender), `ALERT_TO_EMAIL` (owner destination). Configure only using native Sites environment tools. No secret belongs in source, a schedule prompt, the browser, or Git. Delivery is disabled until all three values exist. Sender configuration is not inferred from a test fixture.

Outbox IDs become Resend idempotency keys. Payloads are frozen on first send. Retry delays grow exponentially; uncertain sends older than 23 hours require review instead of risking a duplicate outside Resend's 24-hour idempotency window. Provider-accepted means the sending API returned a receipt, not confirmed inbox delivery. Unselected roads cancel their unsent jobs. A requested test email has its own persistent request ID and never creates a fictitious road event.

The overnight view uses the last completed 6 PM–6 AM Pacific window, with DST-aware boundaries. It labels closure-report hours as estimates, and marks partial coverage and failed checks. Polling cannot reconstruct unobserved transitions or historic nights before activation. Data is retained without automatic deletion; archive queries show up to 1,000 events per selected window and explicitly flag truncation.

### Activation and verification

1. Confirm the v2 deployment succeeded and D1 migrations applied.
2. Connect the Site's provisioned MCP plugin if not automatically available. Run `check_roads_and_send_alerts` via intended unattended access and read back `read_monitor_status`; verify baseline records.
3. Read current Site automations. Reuse the existing matching monitor, or create one linked cloud schedule using the native Sites schedule action. Desired cadence: one minute, America/Los_Angeles. If the scheduler rejects it, report the supported interval rather than silently weakening coverage. The schedule should call the hosted monitor tool once per run, check the receipt and health, and avoid sending any additional messages for unchanged road reports.
4. Store owner-provided Resend secrets with native Sites tools and republish to apply the runtime environment revision. Never create an external account or accept terms on the owner's behalf.
5. Send a test using the dashboard's explicit Send test email action. Verify the provider receipt and ask the owner to confirm inbox delivery if no delivery webhook is configured.
6. Verify the cloud schedule is enabled and its first run persisted an actual check while the dashboard was closed. Do not label background monitoring active from schedule creation alone.
