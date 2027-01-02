# Storm Watch snow window display audit — January 1, 2027

Scope: C02, C04, C05, C15; separate resort reports and their reporting windows; original forecast progress versus reported snow.

The prior scorecard used report publication time even when an explicitly published, identity-checked storm measurement window supplied an earlier cutoff. It also allowed a numeric-looking field marked invalid to select a publication cutoff. Controlled fixture: original forecast 2 inches through the last complete interval at the check; report published at a later time than a 3–5 inch storm measurement. The correct original-issue forecast through the last complete interval before the measurement cutoff is 1 inch. These are synthetic fixture values, not January snowfall observations.

Use the explicit measurement cutoff when the publisher's source, station identity, quantity/unit, amount, method, issue and exact bounds all match. Display its actual start/end and identify a different warning start. Without a qualified measurement window, a publication-clock comparison is visibly a reference with unverified measurement cutoff. Invalid/disputed values cannot select the extra forecast cutoff. Preserve qualified amounts (range, trace, upper bound) and their valid explicit windows without turning them into exact arithmetic. The full resort detail and storm scorecard display only verified publisher windows. The original issue, measured amounts and remaining forecast are still independent, and no forecast error is asserted from unmatched stations/windows.

Regressions: tests/forecast-history.test.mjs, existing tests/snow-window-audit.test.mjs. Source-shaped fixtures only; no historical forecast or resort measurement is reconstructed. No provider call or notification change.

Cross-page receipt qualification from PR #498 is retained. Native deployment and live visual confirmation remain outstanding; the deployment executor was disconnected at this check. No scenario is promoted in the 96-scenario acceptance register.
