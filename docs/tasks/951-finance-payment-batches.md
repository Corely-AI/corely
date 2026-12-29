# 951 · Prepare payment batches from approved bills and reimbursements

## Tracking and outcome

- [Issue #951](https://github.com/Corely-AI/corely/issues/951), part of [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `951-finance-payment-batches` uses `948-spend-safeguards` at `0110b2ea0` as its current base until [#964](https://github.com/Corely-AI/corely/pull/964) integrates into `development`.
- Purchasing and Expenses users prepare a reviewable subset of outstanding bills and reimbursements. The draft keeps scoped references and reservations while each record owner keeps its own approval and balance.

## Scope and implementation

Use the existing Purchasing permissions and workspace capability, the Expenses bookkeeping rules, and the spend safeguards from #948. Keep bank details and payment operations with their current owner. Store the manifest and reservation index in existing extension storage. See the [operator and API guide](../backend/payment-batches.md).

## Verification

- Docker PostgreSQL applied the 38 existing migrations on the ticket-specific loopback port.
- The six focused API tests passed. They cover competing reservations, HTTP role/workspace checks and replay, mixed currencies, a held line beside ready items, late source changes, cancellation, and a caller predicting a future version during a racing edit.
- The focused Playwright spec passed on the Docker-hosted Backoffice in both desktop Chromium at 1440 × 900 and an emulated 390 × 664 phone viewport. The browser used synthetic workspace and finance API responses.

## UI evidence

The desktop and phone cases selected a bill and reimbursement, previewed separate EUR and JPY subtotals, saved the draft, reopened it after a mocked partial payment, removed the stale line, and cancelled it with a reason.

- Desktop [held candidate](951-assets/desktop-hold.png) and [mixed-currency preview](951-assets/desktop-preview.png)
- Phone [stale item](951-assets/phone-stale.png) and [cancelled batch](951-assets/phone-cancelled.png)

## Rollback

A rollback restores the previous navigation. Vendor bills and claim records are unchanged by draft creation. Manifest and reservation history can remain in extension storage for a later redeployment, with no database reverse migration.
