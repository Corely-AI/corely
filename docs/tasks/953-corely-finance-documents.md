# 953 Corely finance document storage and retrieval

- [Issue #953](https://github.com/Corely-AI/corely/issues/953) in [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `953-corely-finance-documents` targets `development`.

## Outcome

The native Finance documents view links back to Purchasing, Expenses, Expense Claims and Invoices. It uses existing source records and private Documents storage to preview and download original files, retrieve available PDF revisions, and generate a separate confirmation PDF of an already recorded payment. The Documents evidence port can link an authorized existing file in a payment owner's transaction. The payment-owner attachment commands are delivered in #956.

See [Finance documents](../backend/finance-documents.md) for user workflows, roles, the evidence port and S3-compatible configuration.

## Verification

The verification environment uses synthetic Finance records in disposable Docker PostgreSQL and a fake object-storage adapter for HTTP integration. It exercises ordinary expense uploads, workspace ownership, pagination, currency precision, and independent staging attempts. Browser tests use fixture responses against the production Backoffice build.

## UI/UX evidence

English Backoffice on Microsoft Edge, served from the production build in Docker.

- [Desktop at 1440 × 900](953-docs-assets/desktop-original-payment.png) shows supplier/reference search, the original supplier invoice, and the separately generated payment PDF.
- [Phone at 390 × 844](953-docs-assets/phone-receipt-revision.png) shows an owner-record deep link, the current claim receipt, and preview of the earlier image.
- [Ordinary expense at 1440 × 900](953-docs-assets/desktop-manual-expense.png) shows the receipt link on its owning expense.
- [Receipt inbox at 1440 × 900](953-docs-assets/desktop-receipt-editor.png) shows the editor and document link in the same column. The browser test also checks the stacked phone layout.
- The browser suite verifies signed-file opening with and without a popup, supplier search, payment PDF generation, owner-record links, and historical receipt retrieval.

## Impacts

The feature uses the existing Documents schema and payment records. New regeneration events retain the previously verified file. Previously overwritten versions are unavailable. Existing owners continue to record approvals and payments.
