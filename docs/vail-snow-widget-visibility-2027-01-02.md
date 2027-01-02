# Resort snowfall widget visibility audit — January 2, 2027 (Pacific)

Scope: R01/S01/S02, official report windows, historical evidence, comparison, watch snapshots and mobile resort reports. This is a source-publication correction, not a snowfall forecast skill measurement.

Direct official resort pages, retrieved January 2 during the 10 AM PT hour:

| Resort | Publisher report clock PT | 24h published | 48h published | Raw embedded short-window value | Short-window publication |
|---|---|---:|---:|---:|---|
| [Kirkwood](https://www.kirkwood.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx) | 5:11 AM | 11 in | 30 in | 11 in | hidden; label 12h |
| [Heavenly](https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx) | 7:49 AM | 10 in | 26 in | 10 in | hidden; label 12h |
| [Northstar](https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx) | 6:40 AM | 10 in | 30 in | 10 in | hidden; label 12h |

In each document, the settings set Show12Hr false, Show24Hr/Show48Hr/Show7Day/BaseDepth/ShowTotalSeasonSnowfall true. The official [widget bundle](https://www.kirkwood.com/dist/mountain.snowReport.bundle.c9732ea78aecbe919843.js) maps Show12Hr to the technical field OvernightSnowfall, with display label supplied by the publisher. It contains no mapped storm-total field. None publishes an overnight amount in the numeric widget. Northstar selects summit readings; the other two do not specify the measuring elevation. These numbers are report-specific, not new measurements taken at retrieval time.

The old parser and independent check both read the embedded data value as overnight regardless of visibility. New ingestion checks the individual publication flags and the short-window label; 12h and overnight are distinct, unknown/hidden values stay null, and no unsupported storm amount is inferred. Historical raw receipts remain stored; only unsupported historical interpretations are withheld from display/comparison. Older receipts without visibility evidence cannot certify an unchanged baseline. Official written snow reports, forecasts and webcams remain separate sources. No alert is sent for an omitted field or the change of measurement interpretation.
