# 361 Assess the first spend source for Budgets

## Tracking and outcome

[BUD-01 #361](https://github.com/Corely-AI/corely/issues/361) ·
[Budgets #297](https://github.com/Corely-AI/corely/issues/297) ·
[Strategy inventory #298](https://github.com/Corely-AI/corely/issues/298) ·
[Promotion decision #334](https://github.com/Corely-AI/corely/issues/334).

`361-budget-spend-basis` targets `development`. The inspected revision was
`bd0bf27ced82865be1612304c0dc41d9b99f5f49` on 13 December 2026.

**Recommendation: keep Budgets in discovery.** Validate Purchasing vendor bills as the sole
initial source. The merged code supplies a candidate lifecycle, but no anonymized observation of a
customer's recurring budgeting decision, agreed reconciliation, or Budgets promotion decision was
available. The [promotion criteria](../products/corely/p2-promotion-criteria.md#ep-budgets--297)
remain open. The proposal below is for review with the source owner and intended bookkeeper or
accountant.

## Reuse and scope

- **Purchasing vendor bills.** The recommended source dependency for
  [BUD-03 #363](https://github.com/Corely-AI/corely/issues/363) is
  [BILL-03 #359](https://github.com/Corely-AI/corely/issues/359), integrated in
  [#742](https://github.com/Corely-AI/corely/pull/742). The
  [contracts](../../packages/contracts/src/purchasing/vendor-bill.types.ts) expose stable bill and
  payment IDs, status, dates, currency, payable totals, and reversals.
  [External payment confirmation and correction](../backend/vendor-bill-review.md) work on eligible
  workspace-owned bills without Accounting. Schedules, posting journals, and
  [accountant export batches](../backend/vendor-bill-accountant-export.md) contribute no additional
  amounts.
- **Employee claims.** [EXP-03 #344](https://github.com/Corely-AI/corely/issues/344), integrated in
  [#737](https://github.com/Corely-AI/corely/pull/737), measures
  [employee reimbursements](../backend/expense-claims.md). A later decision would need to demonstrate
  demand, coverage, and a cross-source identity rule before adding claims.
- **Reporting and external feeds.** The
  [dashboard](../../services/api/src/modules/reporting/application/use-cases/get-dashboard-report.usecase.ts)
  counts expenses, and the
  [monthly pack](../../services/api/src/modules/reporting/application/use-cases/get-monthly-pack.usecase.ts)
  assembles finance and inventory summaries. The payable lifecycle still belongs to Purchasing. No
  external feed has been verified for this scope.

## Proposed measurement

- **Period.** Use the supplier bill's date to assign exactly one half-open calendar month. Show
  the current settlement state of that bill cohort with an explicit refresh timestamp. A later
  settlement changes the earlier month's view. It stays attributable to the original bill. This
  bill-date basis answers how much of a month's recorded supplier cost is settled and still owed.
  Confirm that this view fits the intended decision before defining reporting or version behavior.
- **Commitment and actual.** For an eligible approved, posted, partially paid, or paid bill,
  committed is the remaining due balance and actual is the sum of confirmed, unreversed payments
  against it. Compare their sum with the plan. Reconcile them to Purchasing's recorded payable
  total, including any amounts already included by the source. Never recompute tax from lines or
  infer an amount from a document. Flag discrepancies against the original. Drafts, pending or
  rejected reviews and void bills add no utilization. A payment correction removes the original
  payment from actuals and restores the balance where Purchasing does so. Credits and real refunds
  without an agreed source representation are unsupported and need review.
- **Currency and allocation.** Begin with EUR in integer cents. Surface other currencies, missing
  dates, unmatched categories and unverified amounts as coverage exceptions. Use one explicit
  category per bill only when all lines map to that category. Keep mixed or unknown-category bills
  in an unallocated bucket counted once in the workspace total. Do not copy the amount to teams or
  locations. Agree how finer plan allocations in [BUD-02 #362](https://github.com/Corely-AI/corely/issues/362)
  will be shown when source allocation is unavailable.
- **Identity and coverage.** Count by `(tenant, workspace, bill ID)` and use the owning bill plus
  payment ID for settlement. A request, linked purchase order, duplicate export, journal entry or
  scheduled payment adds no utilization to that same cost. A duplicate intake that produced two
  distinct bill IDs needs Purchasing review. Hold unresolved duplicate candidates as explicit
  exceptions rather than merging by amount or supplier name. Report scope and exclusions so a
  partial total cannot be mistaken for all spend.
- **Access and freshness.** A future Purchasing-owned reader must use exact tenant and workspace
  scope. The current [general-purpose repository](../../services/api/src/modules/purchasing/infrastructure/adapters/prisma-vendor-bill-repository.adapter.ts)
  includes tenant-wide records in workspace reads, which is too broad for this proposal. Recheck
  source permission for totals and drilldown before returning data. A failed, stale, or incomplete
  read needs an explicit coverage state. Use an owner snapshot with stable IDs for verification and
  prove complete events, replay and rebuild before relying on an event projection. Budgets plans
  can own versions and allocations while Purchasing retains the transaction records.

## Verification

Synthetic example. A EUR 100.00 supplier bill dated 30 April matches a purchase order. Each row
shows the **current** view of the April cohort after the change. Amounts are cents.

| Source change                                | Payable included | Committed | Actual | Utilization |
| -------------------------------------------- | ---------------: | --------: | -----: | ----------: |
| Request, purchase order and bill draft       |                0 |         0 |      0 |           0 |
| Bill approved                                |            10000 |     10000 |      0 |       10000 |
| External payment scheduled                   |            10000 |     10000 |      0 |       10000 |
| Payment `P1` of 4000 confirmed on 2 May      |            10000 |      6000 |   4000 |       10000 |
| `P1` evidence replayed                       |            10000 |      6000 |   4000 |       10000 |
| Incorrect `P1` reversed                      |            10000 |     10000 |      0 |       10000 |
| Correct replacement `P2` of 3500 confirmed   |            10000 |      6500 |   3500 |       10000 |
| `P2` reversed, then the eligible bill voided |                0 |         0 |      0 |           0 |

An April plan of 12000 has 2000 remaining while the approved bill contributes 10000. A second EUR
bill with an unmapped category would be included in the workspace total and shown as unallocated.
A USD bill would have no EUR equivalent in the total and would appear as an unsupported-currency
exception.

The source inspection and synthetic arithmetic provide discovery evidence. The bill and payment
examples were not run against a live source. No owner/accountant review or customer validation
was available. Application, Docker, and browser validation do not apply to this prose change.

## UI/UX evidence

N/A. This record changes no interface.

## Impact and remaining work

1. Attach anonymized examples of the recurring budgeting decision, current workaround, decisions
   affected and the spend actually represented by supplier bills.
2. With the source owner and intended bookkeeper or accountant, reconcile an approved bill,
   partial settlement, reversal or cancellation, and a date or currency exception to source
   records. Confirm the basis, amount, attribution, coverage, and treatment of gaps.
3. Record the decision under #334 or an explicit documented equivalent. If approved, confirm
   #359 as the source dependency for #363 and deliver #362, #363, then [#364](https://github.com/Corely-AI/corely/issues/364).
   Warnings and explanations remain advisory. No additional application or ledger follows from
   this discovery record.
