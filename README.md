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

There is no continuous server-side history, background monitoring, email sending, social-feed ingestion, live resort operations integration, or navigation engine. Local history records only observations, not exact closure times. Camera image timestamps are shown when the source provides them; retrieval is not proof of image freshness. Weather is a forecast period, not a measured current temperature.

Browser storage contains watch rules, observed snapshots, history, and optional trip preferences. It is device-specific. Demo reports and history are not persisted into live snapshots.

## Source and deployment

Sites identity is in .openai/hosting.json. Run `node build.mjs`, validate, and package with the Sites source workflow. The production artifact is dist/server/index.js. Build output is ignored by Git. The source helper owns source synchronization and deployment packaging.

This project is independent of the owner's shared portfolio and does not enroll itself in unrelated public catalogs.
