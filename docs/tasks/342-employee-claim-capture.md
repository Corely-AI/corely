# 342 Audit and complete employee claim capture

## Tracking and outcome

- Issue and parent/dependencies: [#342](https://github.com/Corely-AI/corely/issues/342) (EXP-01),
  epic [#292](https://github.com/Corely-AI/corely/issues/292).
- Branch and intended PR base: `342-employee-claim-capture` → `development`.
- Goal: an employee can capture, correct and submit a claim with its original receipt; the
  submitted facts stay unchanged afterwards; other employees cannot see it.
- Scope exclusions: review decisions (#343), reimbursement evidence and export (#344), receipt
  extraction and duplicate suggestions (#345), tax treatment, payment, a native-ledger requirement.
- Promotion: REL-04 (#334) is still open. The maintainer asked on 12 December 2026 for #292 to be
  implemented. That is recorded as a bounded direction in the
  [promotion criteria](../products/corely/p2-promotion-criteria.md#ep-expenses--292), not as
  pilot evidence.

## Reuse and plan

Canonical description: [Expense claims](../backend/expense-claims.md).

Audit of the existing Expenses domain:

| Existing part                                         | Finding                                                                                                                             | Decision                                                                   |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `Expense` record and statuses                         | A business cost. Tax, VAT and filing queries count `APPROVED` rows. It has no claimant, business purpose, submission copy or review | Not used as a claim; approving a claim must not create a tax-relevant cost |
| Emailed receipt inbox                                 | Drafts for the bookkeeper with private originals                                                                                    | Kept as is; its private receipt storage port is reused for claim originals |
| Receipt upload checks, categories, minor-unit amounts | Usable                                                                                                                              | Reused                                                                     |
| Cost dimensions for `expense`                         | Usable, but readable only with a settings permission                                                                                | Reused through the read port, with a narrow list of choices for the form   |
| People staff profiles                                 | Own the employee identity and account link                                                                                          | Reused; a claim stores the staff id and the name at creation               |
| Operational Requests                                  | Same employee/reviewer pattern, but no money, receipts or immutable submissions                                                     | Pattern followed; records kept separate                                    |

Claims use extension storage, so there is no schema change or migration.

## Verification

Checked on 12 December 2026 with Node 24. Database checks used the disposable container
`corely-claims-342-pg` (PostgreSQL 17, all checked-in migrations applied).

| Command or manual check                                                                                   | Result and limits                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/expenses/__tests__/claims` with `EXPENSE_CLAIM_TEST_DATABASE_URL` (services/api)  | 16 tests passed in 3 files: 6 domain rules, 9 PostgreSQL integration (receipts, immutable submissions, isolation, replay, concurrency, rollback, allocation, staff profile), 1 HTTP test that boots `AppModule` and checks `401` on the claim routes. |
| `vitest run` for expenses, permissions, platform and dimensions with `DATABASE_URL` set                   | 6 tests failed in `expenses-api`, `expenses-contract`, `menu-app-entitlements` and `tenant-entitlement`. The same 6 fail on the base commit `1b5631295`, so they are not caused by this change.                                                       |
| `tsc --noEmit` for `services/api` and `apps/web`; ESLint and Prettier on changed files; `pnpm arch:check` | Passed.                                                                                                                                                                                                                                               |
| `playwright test --config playwright.expense-claims.config.ts`                                            | 4 journeys passed against a production web build and a synthetic, stateful API. They include automated WCAG 2.1 A/AA checks and horizontal-overflow checks.                                                                                           |
| `pnpm test:unit`                                                                                          | 451 files passed: 2179 tests passed, 7 skipped.                                                                                                                                                                                                       |
| `pnpm locales:check`                                                                                      | Exits with an error on missing keys in other features. None of the reported keys belongs to this change.                                                                                                                                              |
| `pnpm docs:check`                                                                                         | Not usable here: the Mintlify process crashes on this Windows machine. No `docs-site` page changed.                                                                                                                                                   |

The browser journeys do not call the real API; the API is covered by the integration tests. Object
storage is an in-memory fake in those tests. No test exercised real S3 storage.

## UI/UX evidence

Built Backoffice in Chromium with synthetic data. Desktop 1280 × 720, mobile 390 × 844. The shell
navigation comes from the shared fixture, so the new menu entries are not visible in the images.

- Employee, `/expenses/claims`: [empty](342-assets/claims-empty-desktop.png),
  [loading, mobile](342-assets/claims-loading-mobile.png),
  [list, mobile](342-assets/claims-list-mobile.png),
  [list, Vietnamese](342-assets/claims-list-vi-desktop.png),
  [access denied, mobile](342-assets/claims-denied-mobile.png)
- Employee, claim: [receipt missing](342-assets/claim-new-missing-receipt-desktop.png),
  [draft with receipt](342-assets/claim-draft-desktop.png),
  [draft, German, mobile](342-assets/claim-draft-de-mobile.png),
  [submitted](342-assets/claim-submitted-desktop.png),
  [corrected, with the earlier submission open](342-assets/claim-corrected-desktop.png),
  [changed elsewhere](342-assets/claim-stale-desktop.png)
- Reviewer, `/expenses/claims/review`: [list](342-assets/claim-review-list-desktop.png)

German and Vietnamese texts have not been reviewed by a native speaker.

## Impact and remaining work

- No migration and no new configuration. Disabling the Expenses or People app hides claims and
  closes the API; stored claims remain.
- New permissions reach new tenants through the default roles. Existing tenants need an
  administrator to grant them or run the existing role synchronization.
- Outbox events `expenses.claim.submitted|recalled|withdrawn` are acknowledged by the background
  runtime. Nothing reacts to them yet, so nobody is notified.
- Until #343 lands, a submitted claim can be read by reviewers but not decided.
- Open: pilot evidence, real object storage check, retention rules.
