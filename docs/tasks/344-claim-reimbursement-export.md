# 344 Track reimbursement evidence and export claims for bookkeeping

## Tracking and outcome

- Issue and parent/dependencies: [#344](https://github.com/Corely-AI/corely/issues/344) (EXP-03),
  epic [#292](https://github.com/Corely-AI/corely/issues/292). Builds on #343.
- Branch and intended PR base: `344-claim-reimbursement-export` → `343-claim-review-routing`.
- Goal: a bookkeeper can see what was approved, paid back and exported, and hand it to an accountant
  without counting anything twice.
- Scope exclusions: sending money, bank matching, ledger posting, `Expense` records, tax codes,
  extraction (#345).
- Promotion: REL-04 (#334) is still open. This is the bounded direction recorded in the
  [promotion criteria](../products/corely/p2-promotion-criteria.md#ep-expenses--292), not pilot
  evidence.

## Reuse and plan

Canonical description: [Expense claims, Bookkeeping](../backend/expense-claims.md#bookkeeping).

| Existing part                 | Decision                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| Working time exports          | Same approach: immutable numbered batches, deterministic CSV, signed corrections, audited downloads    |
| `safeCsvCell`                 | Reused for text cells. Signed amounts are written as numbers, because the helper would escape `-89.50` |
| `currencyMinorUnitDigits`     | Reused for decimals of EUR, VND and other currencies                                                   |
| Claim commands                | Reused for permission checks, locking, replay, audit and outbox                                        |
| `Expense`, ledger, Purchasing | Not touched. An approved expense feeds tax queries, which an export must not trigger                   |

## Acceptance

| Criterion                                                         | State                                                                               |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Record externally confirmed payments; release no money            | Implemented and tested                                                              |
| Approved, exported, partly and fully paid back stay distinct      | Implemented and tested; payment and export states are derived from their records    |
| Permission-controlled batches, stable ids, originals, corrections | Implemented and tested                                                              |
| **Verify the chosen accountant format with real requirements**    | **Open.** No accountant or bookkeeping product was available. The CSV is a proposal |
| Replay, partial payments and corrections do not duplicate totals  | Implemented and tested, including adding up the delivered CSV files                 |
| Works without Corely Accounting or a Payments app                 | Implemented. The module needs only Expenses and People                              |

## Verification

Checked on 12 December 2026 with Node 24 and the disposable PostgreSQL 17 container.

| Command or manual check                                                                                   | Result and limits                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/expenses/__tests__/claims` with `EXPENSE_CLAIM_TEST_DATABASE_URL`                 | Passed. New: states, duplicate and concurrent payments, access, one export under concurrent and repeated requests, corrections, rejection after export, voided payments, overpayment after a correction, payment lines while a correction waits for review, rollback, download audit, CSV reconciliation. |
| `tsc --noEmit` for `services/api` and `apps/web`; ESLint and Prettier on changed files; `pnpm arch:check` | Passed.                                                                                                                                                                                                                                                                                                   |
| `playwright test --config playwright.expense-claims.config.ts`                                            | 12 journeys passed, 4 of them new, against a production web build and a synthetic API, with automated WCAG 2.1 A/AA and overflow checks.                                                                                                                                                                  |
| Accountant handoff review                                                                                 | **Not done with a real accountant.** Only the synthetic file was reviewed.                                                                                                                                                                                                                                |

The browser journeys do not call the real API.

## UI/UX evidence

Built Backoffice in Chromium with synthetic data. Desktop 1280 × 720, mobile 390 × 844.

- [Bookkeeping list](344-assets/claim-bookkeeping-desktop.png),
  [partly paid claim](344-assets/claim-partly-paid-desktop.png),
  [reopen for correction](344-assets/claim-reopen-desktop.png)
- [Exports](344-assets/claim-exports-desktop.png),
  [correction in a later export](344-assets/claim-export-correction-desktop.png),
  [no exports yet, Vietnamese, mobile](344-assets/claim-exports-empty-vi-mobile.png)
- [Voided payment, German, mobile](344-assets/claim-payment-voided-de-mobile.png),
  [the employee's view, Vietnamese, mobile](344-assets/claim-payment-employee-vi-mobile.png)

German and Vietnamese texts have not been reviewed by a native speaker.

## Impact and remaining work

- No migration and no environment variable.
- `expenses.claims.bookkeeping` is a new sensitive permission; existing tenants need it granted.
- Open: confirm the CSV with a real accountant, then adjust columns or add a second version.
