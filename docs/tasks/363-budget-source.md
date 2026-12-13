# 363 Purchasing spend projection

[#363](https://github.com/Corely-AI/corely/issues/363) ·
[#297](https://github.com/Corely-AI/corely/issues/297) ·
[BILL-03 #359](https://github.com/Corely-AI/corely/issues/359) ·
[Spending basis](https://github.com/Corely-AI/corely/pull/744).

`363-budget-source` temporarily targets `362-budget-plans`. Retarget and recheck after #362
integrates. The selected Purchasing source dependency is linked natively on #363.

The budgets utilization API reads a fresh, bounded Purchasing-owned snapshot for the original
bill month. It requires both Budgets read access and Purchasing read access in the active
workspace. The owner query requires exact tenant and workspace IDs and excludes legacy tenant-wide
bills from workspace totals. Each included bill reconciles remaining due plus unreversed
settlements to the recorded payable total. Source IDs support drilldown through the existing
Purchasing screen and support replay-free rebuilding because no event deltas are applied.

A missing bill date, incompatible currency, unresolved duplicate, or settlement mismatch
produces an excluded bill with a reason. Eligible bills from the same supplier with matching bill
numbers, ignoring case and surrounding spaces, are excluded even when their bill months differ.
A saved duplicate hint is cleared for Budgets when the referenced bill is confirmed void in the
same workspace. Missing access, failed reads, and oversized snapshots produce an unavailable
status without an amount. Paid and open commitments stay tied to the original bill month.
Category-incomplete bills still contribute once to the workspace total.

The Docker fixture covers the period boundary, partial payment, repeated read, reversal,
cancellation, scope, denied Purchasing access, and duplicate reconciliation across periods.
The [variance ticket](https://github.com/Corely-AI/corely/issues/364) renders the source records.
