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

The production Backoffice bundle ran in local Docker Nginx with synthetic API responses. The
initial browser run passed eight existing claim capture and review scenarios. Both new scenarios
passed in the final Docker browser run, including camera and file selection, image preview and
replacement, an interrupted upload and retry, company-paid submission, and personal claim submission.

Run `pnpm --dir apps/e2e exec playwright test --config playwright.expense-claims.config.ts mobile-receipt-capture.e2e.spec.ts`
with `EXPENSE_CLAIMS_WEB_URL` set to the local Docker Backoffice address after building the web app.
The camera controls were exercised with a synthetic image.

The review follow-up passed all 13 PostgreSQL claim-review cases and four Docker Backoffice
browser scenarios. The new cases verify authorization again at submission, preserve the
claim owner's view of private meal details, reconcile an accepted upload before changing files,
reuse the exact retry key, and hide receipt capture for read-only access. The browser mock
preserves the production distinction between the claim owner, reviewer and bookkeeper.

A later review covered saved receipt amounts, claim-only capture, and localized copy. The form
keeps the entered amount visible while the currency changes and requires a complete, compatible
amount and currency before submission. Claim-only users can open personal capture without fetching
the receipt inbox or a receipt detail. The browser replay tests simulate a receipt committed before
the first response and both automatic retries fail, then verify the manual retry adds no duplicate.
The focused PostgreSQL suites passed 22 cases, and nine scenarios passed in Edge on the Docker-hosted
Backoffice. The Backoffice production build, typecheck, architecture check, and targeted lint also passed.

- [Phone company receipt preview](./947-assets/company-receipt-mobile.png) at 390 × 844.
- [Phone submitted company receipt](./947-assets/company-receipt-submitted-mobile.png) at 390 × 844.
- [Desktop personal claim preview](./947-assets/personal-meal-desktop.png) at 1280 × 720.
- [Phone amount preserved when changing currency](./947-assets/currency-change-mobile.png) and
  [phone claim-only capture](./947-assets/claim-only-capture-mobile.png), both at 390 × 844.
