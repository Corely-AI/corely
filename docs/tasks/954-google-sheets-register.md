# 954 Google Sheets register

- [Issue #954](https://github.com/Corely-AI/corely/issues/954) in [Finance Inbox #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `954-google-sheets-register` targets `development`.

## Outcome

Administrators map a workbook tab and reviewed status vocabulary without changing Finance’s existing spreadsheet. Authorized record users preview register values, deliberately link pre-existing rows and publish new or corrected revisions from reviewed records.

Integrations owns workbook mappings and register job markers. Purchasing and Expenses provide narrow source readers, using their approved records and minor-unit amounts. A transactional outbox job performs each confirmed write. See [Google Sheets register](../backend/google-sheets-register.md) for user workflows, configuration and rollback.

## Verification

Disposable Docker PostgreSQL uses synthetic workspace records and credentials. Both browser and API verification use fake provider responses. Live Google consent, Picker, and Sheets behavior remain unverified.

- `pnpm exec vitest run --workspace ./vitest.workspace.ts --maxWorkers 1 --minWorkers 1 google-sheets-register.spec.ts`
- `pnpm exec vitest run --workspace ./vitest.workspace.int.ts --maxWorkers 1 --minWorkers 1 google-sheets-register.int.test.ts di-smoke.int.test.ts`
- `pnpm --filter @corely/e2e exec playwright test -c playwright.google-sheets-register.config.ts`

## UI/UX evidence

Workspace settings and approved vendor bill detail use the Backoffice’s existing layout. Screenshots in the draft PR come from desktop and phone browser scenarios in English using reduced motion.

## Impact and rollback

The migration adds a Google Sheets connection kind to the existing integration enum. Mapping and per-record references use workspace-scoped extension storage. The existing CSV and manual exports remain available. Nothing was deployed or written to a live provider.
