# Cash-bookkeeping requests and CLI drafts

[Issue #821](https://github.com/Corely-AI/corely/issues/821)

A signed-in staff member submits a Cash bookkeeping request with an activity date
and details. A workspace manager assigned to review the request can delegate
the two bookkeeping operations. The agent reads the submitted request by ID,
then drafts a journal with the reviewed request version and balanced EUR lines.
An authorized human follows the returned review path, opens the source request,
and confirms the current journal draft in Accounting. Requests decisions remain
separate from ledger posting.

See the [CLI setup and commands](../backend/corely-cli.md#cash-bookkeeping-through-an-agent)
and [Requests routing notes](../backend/operational-requests.md).

## Local verification

The browser used a Vite preview of Backoffice with synthetic signed-in requester
and reviewer sessions and fixture API responses. The request and journal flows
were also exercised through the application with disposable Docker PostgreSQL.
An independent HTTP integration test checked the agent credential, operation
scope, workspace boundary and revocation. No production signup, journal posting
or CLI package release was run.

- CLI unit tests (42), build and typecheck passed.
- Requests and Accounting integration and support tests (12) passed, including
  transaction and replay checks and explicit human posting. CLI grant HTTP
  integration (1) and API dependency-injection smoke tests (10) passed.
- Web Requests unit tests (7), build and typecheck passed. Architecture checks passed.
- The Playwright Requests test passed. It checked the source link and confirmed
  posting with the revision shown in the journal.
- The new journal source enum migration applied successfully to local PostgreSQL.
- API typecheck is blocked by an existing excess `userId` property on
  `InvoiceAppointmentScope` in the invoice appointment draft use case.

## Browser evidence

- [Desktop request form, 1280 × 900](assets/821/desktop-cash-bookkeeping-request.png)
- [Mobile request form, 390 × 844 viewport](assets/821/mobile-cash-bookkeeping-request.png)
- [Desktop journal posting confirmation](assets/821/desktop-cash-journal-review.png)
