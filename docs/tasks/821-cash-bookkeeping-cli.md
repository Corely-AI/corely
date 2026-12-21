# Cash-bookkeeping requests and CLI drafts

[Issue #821](https://github.com/Corely-AI/corely/issues/821) · [PR #822](https://github.com/Corely-AI/corely/pull/822)

A signed-in staff member submits a Cash bookkeeping request with an activity date
and details. An assigned reviewer can grant a CLI agent access to the request.
The agent prepares a pending Cash Management entry linked to that request version.
The reviewer reads the draft in Requests and approves it. The cash movement,
one Accounting journal linked by the cash entry ID, and the request decision
commit together. The Accounting posting retains the original request ID.

The workflow uses the existing cash entry confirmation and cash journal source.
For standard-VAT cash sales, the journal posts the gross receipt to Cash, the
net sale to Income, and the tax to Output VAT. Cash Management selects the tax
profile effective on the request's activity date. Reversing a request-backed
cash entry from Cash Management creates its exact Accounting offset in the same
transaction on the current open cash day. The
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
The backdated sale scenario uses a different tax profile on approval day and
verifies a €119 cash debit, €100 income credit and €19 output VAT credit.
It checks that a missing VAT account rolls back approval, a closed Accounting
period rolls back the cash and journal reversals, and retrying an open-period
reversal returns the same correction with exactly one linked journal.

Use the `cash-bookkeeping-workflow.int.test.ts` suite with
`SSO_TEST_DATABASE_URL` pointing to a migrated, disposable PostgreSQL
database named `corely_384_*` on `127.0.0.1`. The app and test send no
live messages or production requests.

The Playwright Requests test uses Vite preview and fixture API responses to
check the desktop and phone layouts, the disabled Approve action before drafting,
the activity-date VAT explanation on a cash sale, the confirmation dialog,
duplicate acknowledgement and the resulting Accounting link.

- [Desktop cash sale VAT review](assets/821/desktop-cash-sale-tax-review.png)
- [Phone cash sale VAT review](assets/821/mobile-cash-sale-tax-review.png)
- [Desktop request form](assets/821/desktop-cash-bookkeeping-request.png)
- [Phone request form](assets/821/mobile-cash-bookkeeping-request.png)
- [Phone cash draft review](assets/821/mobile-cash-draft-review.png)
- [Desktop approval confirmation](assets/821/desktop-cash-draft-approval.png)
- [Desktop duplicate acknowledgement](assets/821/desktop-cash-duplicate-approval.png)
