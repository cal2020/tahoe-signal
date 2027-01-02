# Nevada background source gaps — 2027-01-02

At **00:48 PST Jan 2** (08:48:23.737 UTC), the public `/api/monitor/latest`
read on published v363 showed a completed poll at 00:48:00 PST, all six
Nevada monitored groups incomplete for restriction coverage, and I-80,
SR-431 and I-580 also incomplete for incident coverage. The previous
summary supplied the source names but no Nevada gap diagnostics. This is an
actual report-presentation gap, not a claim that the official Nevada
publisher has current observations. The latest-hour snow coverage was zero
*current reports*, not zero snowfall; the separate forecast sweep was 18/18.

The independent v362 main audit ([53273277979](https://github.com/cal2020/tahoe-signal/actions/runs/53273277979))
passed 2,088 automated tests and the exact release check; eight live-source
steps remained incomplete. The Reno municipal scheme matched all three
qualified independent layers in that run, including empty typed layers.
Five of six named operations receipts matched current sources, with Mt.
Rose stale/disputed; the legacy Palisades issue differed from the modern
combined same-facts issue. Canonical NWS narrative five of six, selected and
future windows six of six, different generation clocks. Original warnings
12/18 and California pavement 0/12 with all gaps disclosed. The independent
Nevada audit restored the prior 403 receipt, made zero public-list requests,
and waited until at least 08:57:46 UTC. Do not treat that independent pause
receipt as the app's own transport result.

## Fix

The background worker already stored the actual per-list Nevada evidence,
request count, publisher refusal and retry boundary, six scoped group
inventory counts and latest listed clocks. The public change-receipt
projection discarded that information. It now projects a bounded copy of
those facts, with the app's own check and denial times, public-list attempts
and deferrals, and a separate per-group count of listed, current, retained
and missing stretches; no arbitrary provider query string, payload, road
name or credentials are projected. The source audit prints the qualified
same bounded object. Unknown, future, malformed, contradictory and legacy
fields are withheld explicitly. No fetch, retry, source cooldown, alert
cadence, route status, comparison gate or subscription was changed.

Today and Weather place the explanation under the existing incomplete-road
source disclosure; the per-product denial and retry clocks appear once,
and the six Nevada groups with gaps are individually named. The receipt
never says a public list was read when it was deferred, never turns a
retained record or unspecified list result into current road conditions,
and does not infer reopened roads. Existing foreground road and trip
receipts remain separate. SR-88 remains a separately qualified supplemental
approach, not a new monitored subscription. Controlled fixtures replay
access denial, unknown pause storage, malformed/future clocks, contradictory
counts, zero actual requests, and failed refresh. No live road reports or
notifications are modified by these tests.

Relevant original scenario subchecks: R10, D06, W04, O02, O03, I05. No
historic scenario is promoted; aggregate remains historical 25 full / 5
scoped / 66 partial until exact original acceptance evidence exists.
