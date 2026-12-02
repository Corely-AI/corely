# #603 Supplier invoice requests

- [GitHub issue #603](https://github.com/Corely-AI/corely/issues/603) adds a supplier workflow to Purchasing. Related work includes bill intake [#357](https://github.com/Corely-AI/corely/issues/357) and forwarded invoice attachments [#509](https://github.com/Corely-AI/corely/issues/509).
- Branch `603-supplier-invoice-requests` targets `development`.
- Authorized Purchasing staff send a scoped email link from an approved purchase order. The supplier fills in structured invoice details, and the buyer reviews one linked vendor bill draft. The first release handles one request and submission per purchase order.
- The API-hosted outbox delivers mail. The request, delivery event and request audit are saved together. Submission links the draft and records its audit in one transaction. See the [supplier invoice request guide](../backend/supplier-invoice-requests.md).

## Verification

- Applied all Prisma migrations to disposable Docker PostgreSQL.
- Supplier request integration tests exercised concurrent request and submission, fake email delivery, retries, expired and invalid links, wrong-workspace access, canceled orders, duplicate invoice numbers and the vendor bill linkage.
- The API AppModule dependency injection smoke check passed against the local configuration.
- The architecture check reported the same findings as the base.
- API typecheck passed. Scoped ESLint reported no errors and six existing warnings in the supplier query adapter. The Backoffice typecheck reported the same 45 diagnostics on the branch and base.
- Playwright checked the Backoffice purchase order as a buyer and read-only user, and the supplier link as a signed-out visitor. At 1440 × 900 and 390 × 844, it exercised loading, queuing the email, checking the draft link, keyboard access, date validation, adding and removing lines, submission, and invalid link handling. Browser responses were mocked and database tests used a fake email sender.

## UI evidence

- Buyer views on [desktop](603-assets/buyer-desktop.png) and [mobile](603-assets/buyer-mobile.png)
- Supplier form on [desktop](603-assets/supplier-desktop.png) and [mobile](603-assets/supplier-mobile.png)
- [Supplier confirmation](603-assets/supplier-submitted.png)
