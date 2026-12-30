# #945 Finance inbox

- [Issue #945](https://github.com/Corely-AI/corely/issues/945) · [Epic #944](https://github.com/Corely-AI/corely/issues/944)
- Branch `945-finance-inbox` targets `development` at baseline `ef112185f`.
- Purchasing and Expenses both open the same permission-filtered queue. The list reads owning records and links to their existing detail screens. [Finance inbox operation and API](../backend/finance-inbox.md)

## Implementation

- Composed scoped read ports within Purchasing and Expenses, including the claim owner's existing visibility and status summaries.
- Added a next-action column, separate review, payment, and accounting export indicators, and a bounded cursor scoped to the user, workspace, and current filters.
- Kept authorization and original documents with their owners. The shared list persists no business records and adds no schema migration.

## Verification

| Command                                                                                                                                    | Result                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm prisma:generate` and `pnpm prisma:migrate`                                                                                           | Prisma generated and all 38 baseline migrations applied to a disposable Docker PostgreSQL 16 database at loopback port 6945.                                                                                                                                                                                                           |
| `docker build -f Dockerfile.api -t corely-945-api:local .` and local application smoke                                                     | Built the API and verified the source update in a ticket-private container. The API booted, mapped `GET /finance-inbox`, and returned healthy on loopback port 3945.                                                                                                                                                                   |
| `pnpm arch:check`                                                                                                                          | Passed.                                                                                                                                                                                                                                                                                                                                |
| `pnpm --filter @corely/api typecheck` and `pnpm --filter @corely/web typecheck`                                                            | Passed.                                                                                                                                                                                                                                                                                                                                |
| `pnpm --dir services/api exec vitest run src/modules/finance-inbox/application/list-finance-inbox.spec.ts --maxWorkers 1 --minWorkers 1`   | Five passed, including source eligibility, cursor replay and rejection, bounded search, filtering, and partial failure.                                                                                                                                                                                                                |
| `pnpm --dir services/api exec vitest run src/modules/finance-inbox/__tests__/finance-inbox.http.int.test.ts --maxWorkers 1 --minWorkers 1` | Passed against the started Docker API and its disposable database, selected through `FINANCE_INBOX_TEST_API_URL` and `FINANCE_INBOX_TEST_DATABASE_URL`. Covers Purchasing-only, Expenses-only and mixed access, claim and receipt privacy, accounting export permission, a stale owner link, and repeated and cross-workspace cursors. |
| `pnpm --dir apps/e2e exec playwright test --config playwright.finance-inbox.config.ts`                                                     | Four passed on Docker Web, covering both entry points, keyboard focus, filter and return navigation, empty and partial failure states, the 390px phone layout, and Spanish, Polish and Turkish copy.                                                                                                                                   |

The browser spec uses synthetic API responses. The HTTP integration uses the application's test authentication and actual workspace, app, role, owner and storage checks.

## UI evidence

- [Desktop mixed queue](945-assets/finance-inbox-desktop.png) and [loading](945-assets/finance-inbox-loading.png) at 1280 × 720.
- [Empty results](945-assets/finance-inbox-empty.png) and [partial source failure](945-assets/finance-inbox-partial.png) at 1280 × 720.
- [Expense-only phone layout](945-assets/finance-inbox-phone.png) at 390 × 844.
- [Polish receipt draft](945-assets/finance-inbox-polish.png) and [Turkish payment and unavailable source](945-assets/finance-inbox-turkish.png) at 1280 × 720.

## Review follow-up

- Approved expenses point to payment recording. The claim inbox uses the owner's pending export lines to decide whether to offer an export action. Claims-only users can open the Finance Inbox in Expenses when People is enabled.
- Supplier names are retrieved in one query per batch. Deleted cursor anchors return HTTP 400 so Retry can restart from the first page with the current filters.
- Twenty-seven API tests passed, including menu authorization and Docker PostgreSQL checks for deleted anchors, currency normalization, payment actions, and a reopened claim without pending export lines.
- [Spanish payment action and partial source failure](945-assets/finance-inbox-spanish.png) at 1280 × 720. All ten inbox catalogs contain the same 62 keys and interpolation markers. The repository-wide catalog check still reports missing translations elsewhere.
