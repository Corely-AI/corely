# 954 Google Sheets register

- [Issue #954](https://github.com/Corely-AI/corely/issues/954) in [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `954-google-sheets-register` targets `development`.
- [Draft PR #973](https://github.com/Corely-AI/corely/pull/973).

## Outcome

Administrators map a workbook tab and reviewed status vocabulary without changing Finance’s existing spreadsheet. Authorized record users preview register values, deliberately link pre-existing rows and publish new or corrected revisions from reviewed records.

Integrations owns workbook mappings and register job markers. Purchasing and Expenses provide narrow source readers, using their approved records and minor-unit amounts. A transactional outbox job performs each confirmed write. See [Google Sheets register](../backend/google-sheets-register.md) for user workflows, configuration and rollback.

## Verification

Disposable Docker PostgreSQL uses synthetic workspace records and credentials. Both browser and API verification use fake provider responses. Live Google consent, Picker, and Sheets behavior remain unverified.

- Five cases passed with `pnpm exec vitest run --workspace ./vitest.workspace.ts --maxWorkers 1 --minWorkers 1 google-sheets-register.spec.ts`.
- Two PostgreSQL HTTP tests passed with `pnpm exec vitest run --workspace ./vitest.workspace.int.ts --maxWorkers 1 --minWorkers 1 google-sheets-register.int.test.ts`. Set `GOOGLE_SHEETS_TEST_DATABASE_URL` to the migrated disposable PostgreSQL instance.
- All ten application dependency-injection tests passed with `pnpm exec vitest run --workspace ./vitest.workspace.int.ts --maxWorkers 1 --minWorkers 1 di-smoke.int.test.ts`.
- The production Backoffice bundle built with `VITE_API_BASE_URL=/api`, and Docker Nginx served it for both passing Edge scenarios. Run `pnpm --filter @corely/e2e exec playwright test -c playwright.google-sheets-register.config.ts` with `GOOGLE_SHEETS_TEST_BASE_URL` set to the Docker server.
- Prisma generated the application client and applied all migrations in the disposable PostgreSQL instance. `pnpm arch:check` passed.

## UI/UX evidence

Workspace settings and approved vendor bill detail use the Backoffice’s existing layout. Screenshots use English and reduced motion.

- Workspace settings as a synthetic administrator at 390 × 844. [Required column mapping](./954-assets/phone-columns.png) and [approval labels before saving](./954-assets/phone-mapping.png).
- Vendor bill detail as a synthetic finance user at 1440 × 900. [Preview and ambiguous matches](./954-assets/desktop-preview.png) and [matched link with a later conflict](./954-assets/desktop-conflict.png).

## Impact and rollback

The migration adds a Google Sheets connection kind to the existing integration enum. Mapping and per-record references use workspace-scoped extension storage. The existing CSV and manual exports remain available. Nothing was deployed or written to a live provider.
