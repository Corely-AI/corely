# 364 Advisory variance and source records

[#364](https://github.com/Corely-AI/corely/issues/364) ·
[#297](https://github.com/Corely-AI/corely/issues/297) ·
[#326](https://github.com/Corely-AI/corely/issues/326) ·
[Purchasing projection](363-budget-source.md).

`364-budget-variance` temporarily targets `363-budget-source`. Retarget and recheck after
the prerequisite reaches `development`.

Budget readers can open any month from the period list and inspect authorized Purchasing spend,
including months without a saved plan. A month without a published plan has no variance.

The period page compares the current supplier-bill snapshot with the last eligible published plan
effective as of the current UTC date. The draft stays visible separately. Actuals are confirmed,
unreversed payments attributed to the bill month. Commitments are the unpaid balance. Amounts
without a matching plan category remain visible as unallocated.

The variance is planned minus actuals and commitments. From 80% utilization the page shows an
advisory warning. Above the plan the warning reports the overage instead. The single warning is
derived per read, so refreshes do not queue duplicates or affect Purchasing. Missing access,
source errors, and excluded transactions suppress the variance and threshold warning.
When every bill is excluded, the period page and assistant leave the spending subtotals blank.

The period page labels the source timestamp and links each included or excluded bill to the
existing Purchasing screen. Payment rows reconcile the actuals. The optional Copilot tool
reuses the same authorized calculation and supplies source paths and freshness. It reads no
untrusted free-text bill labels and has no command to write plans. Manual review works with
Copilot disabled.

## Verification

The Docker-backed and unit suites cover plan lifecycle, Purchasing reconciliation, effective
publication selection, warning deduplication, missing and unsupported data, and the assistant's
workspace and enablement checks. Chromium exercised loading, manual variance with a synthetic
AI-disabled API, source and payment links, an unsupported-currency exception, and a denied
Purchasing read. No live model or customer data was used.
The review rerun passed all six Budgets browser journeys and 15 focused API tests, including
read-only navigation to an unplanned month and the assistant's all-excluded coverage case.

An authenticated smoke test against the assembled API used disposable Docker PostgreSQL and
Redis. It verified that Budgets starts disabled, enabled the fixture workspace, drafted,
replayed, and published a plan, then reconciled €60 due, €40 paid, and €20 remaining.
Purchasing drilldown worked before its permission was revoked. After revocation, the direct
bill route returned 403 and the variance API suppressed source figures.

[Variance and settlement details, 1280 × 720](364-assets/variance-desktop.png) ·
[Partial coverage and withheld variance, 390 × 844](364-assets/partial-mobile.png) ·
[No published plan with every bill excluded, 390 × 844](364-assets/unplanned-excluded.png).
