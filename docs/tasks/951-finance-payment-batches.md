# 951 · Prepare payment batches from approved bills and reimbursements

## Tracking and outcome

- [Issue #951](https://github.com/Corely-AI/corely/issues/951), part of [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `951-finance-payment-batches` targets `development` with the safeguards from [#964](https://github.com/Corely-AI/corely/pull/964) and the Documents route from [#979](https://github.com/Corely-AI/corely/pull/979).
- Purchasing and Expenses users prepare a reviewable subset of outstanding bills and reimbursements. The draft keeps scoped references and reservations while each record owner keeps its own approval and balance.

## Scope and implementation

Use the existing Purchasing permissions and workspace capability, the Expenses bookkeeping rules, and the spend safeguards from #948. Keep bank details and payment operations with their current owner. Store the manifest and reservation index in existing extension storage. See the [operator and API guide](../backend/payment-batches.md).

## Verification

- Docker PostgreSQL applied the 38 existing migrations on the ticket-specific loopback port.
- The six focused API tests passed. They cover competing reservations, HTTP role/workspace checks and replay, mixed currencies, a held line beside ready items, late source changes, cancellation, and a caller predicting a future version during a racing edit.
- The focused Playwright spec passed on the Docker-hosted Backoffice in both desktop Chromium at 1440 × 900 and an emulated 390 × 664 phone viewport. The browser used synthetic workspace and finance API responses.

After integrating development, the disposable database applied the inherited recurring-order migration. The six payment-batch cases and four spend matcher cases passed. The batch integration uses the real spend-safety application service and PostgreSQL workspace lock with synthetic owner facts. An item held after preview cannot be reserved, and the remaining eligible bill and claim can still form a batch.

The rebuilt Docker API returned HTTP 200 from `/health` and HTTP 401 to anonymous requests for both payment batches and the Finance Inbox. Both desktop and phone payment-batch scenarios passed again on the rebuilt Docker Backoffice.

After integrating Finance Documents, the payment-batch cases and both browser viewports passed again. The adjacent Finance Documents browser case opened a supplier invoice original and a recorded payment PDF using synthetic responses. The packaged API exposed both routes and rejected anonymous requests to each with HTTP 401.

## UI evidence

The desktop and phone cases selected a bill and reimbursement, previewed separate EUR and JPY subtotals, saved the draft, reopened it after a mocked partial payment, removed the stale line, and cancelled it with a reason.

- Desktop [held candidate](951-assets/desktop-hold.png) and [mixed-currency preview](951-assets/desktop-preview.png)
- Phone [stale item](951-assets/phone-stale.png) and [cancelled batch](951-assets/phone-cancelled.png)

## Rollback

A rollback restores the previous navigation. Vendor bills and claim records are unchanged by draft creation. Manifest and reservation history can remain in extension storage for a later redeployment, with no database reverse migration.
