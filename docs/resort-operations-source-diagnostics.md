# Resort operations source diagnostics (W07, W08, W11, R12)

Production v315 repeatedly returned incomplete Heavenly and Kirkwood legacy operations-source checks while the independent official lift inventory read was successful. At the 11:20 UTC Jan 1 live monitor check, both relay gaps were explicitly recorded; the previous implementation did not retain the reason for the unsuccessful relay attempt.

The monthly operations relay now requests plain text and reports the requested archive identity, attempt clock, bounded transport classification/HTTP status, invalid response, empty archive, no dated usable posts in the requested Pacific month, or a successful read with latest message clock and count. Earlier accepted posts and their original source clocks are retained when a new read fails.

For the two resorts with independent relay inputs, inspect the public sitewide alert widget only from the same exact resort lift page whose inventory independently passed identity/format validation. A read notice is explicitly undated; absent or invalid widget is not an all-clear. The alternate notice is shown separately and does not replace the relay status or produce subscriber events. Existing dated closure and official social-page handling remain unchanged.

Persist the bounded source diagnostics in the monitor run receipt and expose them separately in the latest monitor and per-resort API. Controlled tests verify transport, prior-month and invalid body cases, official page identity, last good archived report, zero extra alerts, and public markup. The actual current relay failure classification, official notice availability and all source freshness require a post-deployment audit; these tests do not establish that either external relay is currently available.
