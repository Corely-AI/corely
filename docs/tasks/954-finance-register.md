# #954 Corely finance register

- [Issue #954](https://github.com/Corely-AI/corely/issues/954) · [Epic #944](https://github.com/Corely-AI/corely/issues/944)
- [Finance Inbox prerequisite](https://github.com/Corely-AI/corely/pull/967)
- [Register workflow and API](../backend/finance-register.md)

## Verification

- The Docker API runs on port 3954 against PostgreSQL on port 6954 with all 38 baseline migrations. The Docker Web server on port 5954 proxies the API.
- The HTTP suites use synthetic identities with actual workspace membership, permissions, app entitlements and persisted owner data. They exercise Purchasing-only and Expenses-only workspaces, exact IDs, history, received and document date sorting and filtering, canceled payment evidence, protected claims and receipts, page totals for EUR and VND, and authorized and denied accounting export requests.
- Purchasing archive tests verify a ZIP manifest, preserved originals, stable retry and a later void. They use a disposable Docker database and a fake object store. The claim bookkeeping flow verifies the downloaded CSV and its register export status.
- The Playwright scenarios use synthetic responses against the Docker Web server. Desktop covers filters, the currency summary, owner payment history links and the Purchasing export dialog. The phone view covers an Expenses-only workspace with owner-visible cards and no horizontal page overflow.
- The reviewer-name regression checks the real register API against disposable PostgreSQL. It verifies the recorded reviewer name on an approved claim and the workspace staff display name on a pending claim.

## Screenshots

- [Desktop register and bill details](954-assets/register-desktop.png) at 1280 × 720.
- [Native vendor bill export from the register](954-assets/register-export.png) at 1280 × 720.
- [Expenses-only register on phone](954-assets/register-phone.png) at 390 × 844.
