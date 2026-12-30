# Finance Inbox acceptance

- [Epic #944](https://github.com/Corely-AI/corely/issues/944) tracks the twelve Finance Inbox journeys.
- Branch `944-finance-inbox-acceptance` targets `development`. The current suite uses synthetic workspaces, disposable PostgreSQL and a local email capture.

## What changed

The claims browser fixture now serves the spend-safety response expected by the review page. The receipt test verifies the upload response and original on the saved draft after navigation. A PostgreSQL case takes the same customer meal from capture through full reimbursement and checks replay and workspace access.

The recurring supplier case generates an order with the native background handler, follows a captured invitation, submits an invoice, reviews and hands off a payment batch, records external settlement and checks the owner and register. The packaged handoff suite creates and reviews a bill in differently configured workspaces, covers stale approvals and tracks direct partial, final and reversed payments. The statement suite records a supplier top-up payment before verifying its credit separately.

Older fixtures now supply the outbox dependency or assert the separate workspace rules event emitted by Finance owners.

## Journeys

| Journey                                       | Acceptance evidence                                                                                                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supplier invoice to completed                 | Supplier request integration, packaged bill creation and review, internal payment handoff and native settlement.                                                     |
| Customer dinner to reimbursement              | Mobile capture in Backoffice and one PostgreSQL claim with the original, assigned approval, full reimbursement and replay.                                           |
| Company-card receipt to expense               | Mobile capture and native routing HTTP, including a confirmed company-paid receipt that creates one expense.                                                         |
| Recurring contractor invoice to settled batch | One scheduled order, linked supplier invoice, exact replay, review, payment batch and owner settlement over the real Nest routes.                                    |
| Supplier top-up and credit verification       | Packaged native approval and payment followed by separate supplier statement credit verification.                                                                    |
| Find outstanding payments                     | Packaged register assertions before payment and after a partial payment and reversal, desktop and phone register, and packed CLI lookup.                             |
| Record a direct external payment              | Purchasing payment command with its persisted owner payment and updated register.                                                                                    |
| Partial to final settlement                   | Same bill progresses from 5,000 to 3,000 to zero outstanding.                                                                                                        |
| Reverse a payment                             | Reversing the final payment restores 3,000 outstanding on the same bill.                                                                                             |
| Search and download historical originals      | Finance Documents HTTP and PostgreSQL, desktop and phone browser tests, and an authorized download with the packed CLI.                                              |
| CLI equivalent operations                     | CLI command suite, Backoffice SSO ingress, packed-client runs and authorized document routing.                                                                       |
| Two workspace configurations                  | The same bill workflow runs with distinct suppliers and review settings. Packaged workspace rules and CLI checks exercise scoped reads and denial across workspaces. |

## Local verification

Apply current Prisma migrations to the disposable databases. Use the existing PostgreSQL and API URL settings in each HTTP suite. The recurring test uses `RECURRING_SUPPLIER_ACCEPTANCE_DATABASE_URL` against a migrated local `corely_944_recurring_test` database.

```sh
pnpm --filter @corely/api exec vitest run src/modules/purchasing/__tests__/recurring-supplier-invoice-acceptance.http.int.test.ts --maxWorkers=1 --minWorkers=1
pnpm --filter @corely/api exec vitest run src/modules/payment-batches/__tests__/payment-batch-handoff.http.int.test.ts src/modules/payment-batches/__tests__/finance-statement-import.http.int.test.ts --maxWorkers=1 --minWorkers=1
pnpm --filter @corely/e2e exec playwright test -c playwright.expense-claims.config.ts
pnpm exec tsx --test "apps/cli/src/*.test.ts"
pnpm exec vitest run apps/web/src/app/corely-sso-ingress.spec.ts --maxWorkers=1 --minWorkers=1
```

The browser suites exercise a packaged Backoffice on desktop and phone with synthetic API responses. The HTTP and PostgreSQL tests check actual application behavior and persisted state. Optional email uses a synthetic transport. Changes are confined to tests and this acceptance record.
