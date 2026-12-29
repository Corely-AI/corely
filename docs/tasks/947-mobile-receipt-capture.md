# #947 Mobile receipt capture

- Issue [#947](https://github.com/Corely-AI/corely/issues/947), child of [#944](https://github.com/Corely-AI/corely/issues/944)
- Branch `947-mobile-receipt-capture`, base `development`
- Prerequisites within the epic are absent.

Capture uses the existing receipt and claim owners. Company-card and automatic-debit receipts
become ordinary business expenses through the private expense receipt flow. Personal purchases use
the existing employee claim and alternate reviewer flow. Meal evidence stays out of shared summaries
and is optional unless the workspace requires names. Customer references require Party authorization.
The API additions are optional for existing callers and require no schema migration.

The browser coverage uses synthetic API responses. The PostgreSQL coverage uses synthetic workspaces
and private object-storage fakes. It does not open a physical camera or send anything externally.

## Verification

- Applied the existing Prisma migrations to Docker PostgreSQL on port 6947. This ticket adds no
  migration.
- Ran `pnpm exec vitest run --workspace ./vitest.workspace.int.ts --maxWorkers 1 --minWorkers 1 expense-receipt-upload.int.test.ts claim-review.int.test.ts`
  with `EXPENSE_CLAIM_TEST_DATABASE_URL` set to the disposable claims test database. Both suites passed
  all 21 cases, including upload and submit replay, workspace isolation, meal evidence privacy,
  alternate review, and company-paid exclusion from claims.

The rendered previews use the production Backoffice bundle served by local Docker Nginx
with synthetic API responses. The initial browser run passed eight existing claim scenarios.
The personal capture scenario passed on the Docker app. The company scenario exposed the
shared client's automatic retry behavior, so the final test keeps the simulated outage
active through the automatic attempts before exercising the visible retry action.

- [Phone company receipt preview](./947-assets/company-receipt-mobile.png) at 390 × 844.
- [Desktop personal claim preview](./947-assets/personal-meal-desktop.png) at 1280 × 720.
