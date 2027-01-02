# Independent QuickMap inventory receipt, v387

## Exact production evidence

* GitHub main `30d992a12701a0f21cd31bf305a87f37c2abbffc` and native v387 `c742172763800aefb93122528d25ab29414ac114` have identical tree `19ab0eb2b6487958fc7befdcf2614e97f320bff1`. Both live hosts returned build `9d345e32d98c` at 19:11:06.875 UTC; legacy redirect verified. PR #575 independent CI 53343945290 passed.
* Production `/api/incidents` retrieved 19:11:20.419 UTC: four scoped dispatch centers `ok`, QuickMap `complete`, 247 listed and parsed, zero rejected, Last-Modified 19:10:51 UTC. The independent official KML GET HTTP 200 at 19:11:27 UTC reported exactly the same Last-Modified 19:10:51 UTC. Python standard-library XML + HTML parsing of the downloaded body found 247 placemarks, 247 unique recognized identifiers, zero invalid or duplicates, one BCFSP. No raw identifier or private incident details are retained in the audit output.
* Same-issue counts verify the published identifier inventory only. They do not compare every incident field, represent an independent physical sensor, certify a road is clear, or establish a previous incident has physically cleared. The earlier scheduled monitor started 19:10:49 UTC before v387 completed publication. It is not evidence of the new scheduled reconciliation path.

## Repeatable audit

The scheduled independent roster diagnostic adds at most one direct Caltrans KML request when the application has a QuickMap receipt and no explicit source refusal is known. It invokes an independent standard-library Python XML/HTML parser, not the Worker parser. Missing or malformed clocks, different publications, unknown ID grammar, duplicate IDs and count mismatch remain unverified; an explicit refusal pauses further reads in the diagnostic. Full audit must not exit successfully if same-publication QuickMap identifier count coverage is not established. The prior four-center availability result stays separate.

Seven focused tests cover the independent parse, privacy, exact clock, count arithmetic, incomplete app and independent lists, duplicate/malformed/unsafe XML and refusal behavior. This audit-only change does not modify the shipped Worker or the original 96 scenario verdicts.
