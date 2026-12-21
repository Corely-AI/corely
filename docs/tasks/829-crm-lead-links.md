# 829 CRM lead links

[Issue #829](https://github.com/Corely-AI/corely/issues/829) extends #615 and #616.
Branch `829-crm-lead-links` targets `development` from `defd18cd8`.

## Outcome

People and Companies reuse Party identities. The lead retains its intake snapshot and
can now reference both before conversion. Sales history includes existing conversions
and deals across merged aliases. New lead links require explicit selection.
See [Customers and CRM](../backend/customers-and-crm.md#open-leads-and-sales-history)
for access, API compatibility and rollout.

## Verification

- Applied checked-in migrations to disposable Docker PostgreSQL 17 with Prisma migrate deploy.
- Built contracts, data and API. Checked API and Web Features types and ran `pnpm arch:check`.
- Ran API Vitest suites `lead-conversion-company.int.test.ts` and `access-surface.int.test.ts`
  with one worker. Nine tests passed across link validation, retry, stale changes,
  history, optional conversion, tenant isolation and permission checks.
- Used Playwright Chromium with local Backoffice and Docker API, Redis and PostgreSQL.
  The local config inherited the general test config, pointing at already running isolated
  servers. Test records were synthetic. Component checks also exercised German history and
  Vietnamese intake at 390 × 844 with mocked API responses.

## Impact

Deploy the additive migration before the API and UI. Roll back application code while
retaining the new columns and historical IDs. No deployment or remote migration was performed.

## UI evidence

Chromium passed `apps/e2e/tests/crm-conversion.spec.ts` with synthetic CRM manager access.
The flow converted without a deal, started a second inquiry, saved and removed the company,
reloaded the open lead, checked email and phone suggestions and created a person inline.
English desktop at 1280 × 850 and phone at 390 × 844.

[Profile history](829-assets/history.png) · [Linked inquiry](829-assets/new.png) ·
[Phone after reload](829-assets/mobile.png)
