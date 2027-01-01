# SR-88 decision-review history (W20, R10)

The seven Nevada road groups are not equivalent event streams. SR-88 is stored as a supplemental approach receipt on the scheduled monitor run, preserving restriction and incident check completeness, observation clock, report, and the existing comparison result.

The per-road history endpoint now supports the exact `nv:SR-88` key. It projects only the public approach receipt at the SQL boundary, retains at most 2,000 checks, reports missing and unverified receipts separately, and returns at most 20 latest qualifying changed reports (600 characters each, with a truncation indicator). It does not expose or synthesize road events for this approach, generate subscriber notifications, score historical closure duration, or claim verified road passage. The W20 decision review surfaces the archived scope and explicit unknowns; the normal six Nevada event streams remain unchanged.

Controlled tests exercise full-day payload size, original raw receipt retention, cross-border ID isolation, qualified versus failed, reused or disputed receipt clocks, independent restriction/incident counts, and selected-date UI. A direct current-road completeness audit and production replay remain necessary; retrieval of an archived listing does not resolve the Nevada 511 source freshness/authorization limitation.
