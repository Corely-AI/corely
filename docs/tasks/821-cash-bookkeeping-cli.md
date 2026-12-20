# Cash-bookkeeping requests and CLI drafts

[Issue #821](https://github.com/Corely-AI/corely/issues/821) · [PR #822](https://github.com/Corely-AI/corely/pull/822)

A signed-in staff member submits a Cash bookkeeping request with an activity date
and details. An assigned reviewer can grant a CLI agent access to the request.
The agent prepares a pending Cash Management entry linked to that request version.
The reviewer reads the draft in Requests and approves it. The cash movement,
one Accounting journal linked by the cash entry ID, and the request decision
commit together. The Accounting posting retains the original request ID.

The workflow uses the existing cash entry confirmation and cash journal source.
It supports cash sales and expenses without a separate VAT posting. The
[CLI setup and commands](../backend/corely-cli.md#cash-bookkeeping-through-an-agent)
cover the required register, accounts and permissions.

## Local verification

The isolated HTTP workflow test uses the real API, password sign-in, a CLI
manager session and the CLI command handler with an in-memory credential store.
It verifies that the pending cash draft leaves both ledgers untouched, a closed
Accounting period rolls back approval, and retries of the CLI draft, human
approval and cash event leave one cash entry and one linked posting.
It also verifies discovery beyond the first account page, actionable CLI
conflict messages, explicit acknowledgement of a matching entry for a separate
request, and rejection when a register day closes before approval can write.

Use the `cash-bookkeeping-workflow.int.test.ts` suite with
`SSO_TEST_DATABASE_URL` pointing to a migrated, disposable PostgreSQL
database named `corely_384_*` on `127.0.0.1`. The app and test send no
live messages or production requests.

The Playwright Requests test uses Vite preview and fixture API responses to
check the desktop and phone layouts, the disabled Approve action before drafting,
the confirmation dialog, duplicate acknowledgement and the resulting Accounting link.

- [Desktop request form](assets/821/desktop-cash-bookkeeping-request.png)
- [Phone request form](assets/821/mobile-cash-bookkeeping-request.png)
- [Phone cash draft review](assets/821/mobile-cash-draft-review.png)
- [Desktop approval confirmation](assets/821/desktop-cash-draft-approval.png)
- [Desktop duplicate acknowledgement](assets/821/desktop-cash-duplicate-approval.png)
