# Same-issue quantitative snowfall conflict audit — Jan 2, 2027

A controlled reproduction found that an otherwise valid NWS grid with the
same issue timestamp and exact same cell/elevation could change a 6-hour
amount from 1.00 to 1.01 inches. Because the displayed window totals round to
tenths, the existing rounded-window history did not flag the contradiction,
and the later numeric forecast remained eligible for a current score. The
rollback-format recovery path could also retain a saved current issue after
a separately retrieved same-issue representation directly contradicted it.
These are controlled regressions, not claims that those exact amounts were
observed at a real resort.

## Resolution

- Retain the first *known* unrounded snowfall amount for every exact
  provider interval of a qualified issue/cell/elevation. Unknown or different
  intervals never create numeric conflicts. A later observation can fill an
  initially missing interval, but cannot overwrite an earlier amount.
- Atomic insert/merge and readback share an issue anchor across named
  targets at the same NWS cell. One bounded batch per band handles anchor
  evidence; a second batch stores first detected conflicts and reads the
  latest exact-cell marker. No additional NWS calls or alert fanout.
- A conflicting issue remains disputed in foreground and unattended receipt
  checks, including a later read that happens to match the first amount. A
  newer directly verified issue can be used; an older returned issue does not
  clear a newer dispute. The original event's archived forecast remains
  withheld when an exact conflicting interval overlaps its event window,
  even after a new issue arrives and the raw archive rotates.
- Source detail displays the two competing forecast amounts as forecasts,
  the exact interval, official issue and first detection time, in Pacific
  time. The main tables withhold unverified current totals and conditions;
  scheduled coverage reports the disputed grid separately from point text
  and warning coverage. No measured snowfall is altered.
- All reads require numeric known intervals, strict office/cell/elevation,
  source issue and capture times. The anchors and markers rely on the existing
  evidence cache and bounded 45-day pruning. If storage is unavailable, the
  app does not claim a saved conflict history was verified. The latest sources
  and data availability still require live checks.

Acceptance scope: quantitative grid and original forecast integrity, exact
same-issue/interval comparisons, shared-cell evidence, hourly receipt accuracy,
and readable forecast evidence. Does not establish historical missing
operational WFO forecasts, snowfall measurements, road passage, or actual
weather. No original 96-case classification is promoted solely because these
controlled regressions pass.
