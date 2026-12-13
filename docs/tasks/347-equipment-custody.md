# 347 — Record assignments, handovers and returns (ASSET-02)

## Tracking and outcome

- Issue and parent/dependencies:
  [#347](https://github.com/Corely-AI/corely/issues/347), parent epic
  [EP-ASSETS / #293](https://github.com/Corely-AI/corely/issues/293). Builds on
  ASSET-01 (#346) and on People staff records (#310).
- Branch and intended PR base: `347-equipment-custody` → `346-equipment-register`.
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: record custodian, effective time, condition and
  acknowledgment without duplicate simultaneous custody; allow an optional link to
  an equipment request without treating approval as delivery; validate concurrent
  handovers and retries; surface outstanding returns when someone leaves; show past
  custodians and condition changes to authorized users without unrelated personnel
  data.
- Scope exclusions: due-date follow-up, reminders, tasks, exports and AI assistance
  (ASSET-03), changes to People or Requests, stock movements, financial values,
  Prisma schema changes and migrations.

## Promotion gate

Same bounded exception as ASSET-01, recorded in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md). Demand is
**not validated** and the app stays `defaultEnabled: false`.

## Reuse and plan

- People owns staff and departure. Assets stores `staffId` references, checks them
  through `StaffOperationsLookup` inside the write transaction (People lock after
  the Assets lock) and reads only name and archival.
- Requests owns equipment requests. The link is checked through
  `OperationalRequestsUseCase.detail`, so the caller's own visibility applies.
- Storage, command replay, versions, audit and the workspace lock are the ASSET-01
  ones. Custody adds two `ext.kv` kinds: assignments and the exclusive claim.
- A departure needs no event consumer: views derive it from People when read, so an
  item can neither be missed nor reassigned by a failed delivery.
- Canonical design and API: [Assets module](../backend/assets.md#custody).

## Follow-up review

PR #733 incorporates the latest equipment register from PR #731. The
review fixes a distinct custody-history limit message, preserves seconds in
handover and return times, and locks the active People account link while a
receipt is acknowledged.

The follow-up run passed 51 Assets API tests, 10 DI smoke tests and 32
Assets web component tests. PostgreSQL 17 ran in Docker with disposable
databases. The full locale checker reported the same 7,427 findings on
the register base and the custody candidate.

## Verification

Windows 11, Node 22, pnpm from the repository lockfile. Integration tests ran only
against a disposable local Docker PostgreSQL database (`assets_test_*`).

| Command or manual check                                                                   | Result and limits                                                                                            |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `ASSETS_TEST_DATABASE_URL=… pnpm --filter @corely/api exec vitest run src/modules/assets` | 47 tests passed in 6 files, including a concurrent handover race, retries, departure and workspace isolation |
| `pnpm --filter @corely/api exec vitest run src/__tests__/di-smoke.int.test.ts`            | 10 tests passed with the People and Requests imports                                                         |
| `pnpm --filter @corely/web-features exec vitest run src/modules/assets`                   | 25 tests passed in 3 files                                                                                   |
| `typecheck` for contracts, API, web-features and web                                      | Passed                                                                                                       |
| ESLint and Prettier on changed files, `pnpm arch:check`                                   | Passed; `apps/e2e` files were formatted but not linted, as in the pre-push hook                              |
| Playwright against a local API and database (`apps/e2e`, `playwright.assets.config.ts`)   | The custody flow and the register flow passed                                                                |

The integration test replaces the request lookup with a double; the real adapter is
covered by a unit test. `pnpm locales:check` was not run.

## UI/UX evidence

Captured by the Playwright run with a real API and database and synthetic data.

- [Handover form, EN desktop](./assets/347/desktop-en-handover-form.png).
- [Detail with the current and an earlier holder, EN desktop](./assets/347/desktop-en-detail-custody.png).
- [Overview with an item held by someone who left, EN desktop](./assets/347/desktop-en-overview-departed.png).
- My equipment on a 390 × 844 phone:
  [EN, not yet confirmed](./assets/347/mobile-en-mine-unconfirmed.png),
  [DE](./assets/347/mobile-de-mine.png) and [VI](./assets/347/mobile-vi-mine.png);
  no horizontal overflow (asserted).

Denied, failed and retried requests, outdated forms, missing staff links and empty
states are covered by component tests, not screenshots. Keyboard-only and
screen-reader passes were not performed.

## Impact and remaining work

- Compatibility: additive. New permissions, two menu entries that need the People
  app, and `held` plus two access flags on the equipment detail response. No
  migration; rollback is reverting the commit.
- Permission defaults: `assets.self.read` goes to Staff and Read-only roles;
  custody read and manage do not.
- The request link takes a request ID typed or pasted by the user; there is no
  request picker.
- The People offboarding view does not list outstanding equipment. Managers see it
  in the custody overview.
- Open: due returns, warranty follow-up, reminders and assistance (#348).
