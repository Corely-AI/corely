# 348 — Connect due-return and warranty follow-up (ASSET-03)

## Tracking and outcome

- Issue and parent/dependencies:
  [#348](https://github.com/Corely-AI/corely/issues/348), parent epic
  [EP-ASSETS / #293](https://github.com/Corely-AI/corely/issues/293). Builds on
  ASSET-01 (#346) and ASSET-02 (#347).
- Branch and PR base: `348-equipment-follow-up` → `development`. The register and custody prerequisites are already integrated into the base.
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: show due returns and warranties with the origin of
  each date; create deduplicated, linked follow-up tasks; let the assistant find
  permitted records and prepare a return checklist without changing custody or a
  financial value; keep purchase references optional; keep manual views, export and
  disabled-assistant behavior useful; remove previews when source access ends.
- Scope exclusions: messages to holders, maintenance plans, purchase values,
  depreciation, purchase order links, Prisma schema changes and migrations.

## Promotion gate

Same bounded exception as ASSET-01, recorded in
[P2 promotion criteria](../products/corely/p2-promotion-criteria.md). Demand is
**not validated** and the app stays `defaultEnabled: false`.

## Reuse and plan

- Tasks owns follow-up tasks. `TaskContextUseCase.createFollowUp` now accepts the
  caller's transaction, and `equipment` joins the existing task source kinds.
- The outbox and its handlers deliver scheduled reminders, as for Requests.
- Purchasing answers whether a reader may open a vendor bill. Purchase orders have
  no workspace and are deliberately not linkable.
- `AssetsFollowUpModule` is separate from `AssetsModule` because Tasks imports the
  latter to check equipment links; one module would create an import cycle.
- When a reminder creates a task, Tasks acquires its workspace lock before
  locking People and revalidating the owner. Scheduling alone locks People
  without taking a Tasks write lock.
- Canonical design and API: [Assets module](../backend/assets.md#follow-up).

## Verification

Windows 11, Node 22, pnpm from the repository lockfile. Integration tests ran only
against a disposable local Docker PostgreSQL database (`assets_test_*`).

| Command or manual check                                                                   | Result and limits                                                                                                                                                                |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ASSETS_TEST_DATABASE_URL=… pnpm --filter @corely/api exec vitest run src/modules/assets` | 82 tests passed in 9 files                                                                                                                                                       |
| Vendor bill access, Tasks unit tests, DI smoke                                            | Passed. In `src/modules/ai-copilot`, 8 tests of `private-retrieval.int.test.ts` fail against this local database; the same 8 fail on `347-equipment-custody` without this change |
| `pnpm --filter @corely/web-features exec vitest run src/modules/assets src/modules/tasks` | 50 tests passed in 6 files                                                                                                                                                       |
| `typecheck` for contracts, API, web-features and web; API build                           | Passed                                                                                                                                                                           |
| ESLint and Prettier on changed files, `pnpm arch:check`                                   | Passed                                                                                                                                                                           |
| Playwright against a local API and database (`apps/e2e`, `playwright.assets.config.ts`)   | 3 flows passed: register, custody, follow-up                                                                                                                                     |

How the required cases are covered:

- **Reminder deduplication:** replayed key, different key, different owner, four
  concurrent requests and four deliveries each leave one task.
- **Dates and sources:** origin record and field, overdue and window boundaries,
  changed date, returned item, leap day.
- **Assistant authorization:** unverified workspace, missing user, disabled
  assistant, denied use case, extra input; the tool list contains reads only.
- **Optional integrations:** Tasks disabled and Purchasing disabled against the real
  access checks.
- **Revocation:** removing `assets.equipment.read` hides the link on an existing task.

- **Scheduled delivery:** the browser flow schedules a reminder, moves its outbox event
  forward and runs the real outbox runner, which creates the task.

Limits: vendor bills are a double behind the real access check. The assistant tools
were not run through a model. `pnpm locales:check` was not run; `pnpm docs:check`
crashed locally before reporting (exit 3221225477).

## UI/UX evidence

Captured by the Playwright run with a real API and database and synthetic data.

- [Creating a follow-up task, EN desktop](./assets/348/desktop-en-reminder-form.png).
- [List with a created and a scheduled task, EN desktop](./assets/348/desktop-en-follow-ups.png).
- [The linked task, EN desktop](./assets/348/desktop-en-task.png).
- [Return checklist, EN desktop](./assets/348/desktop-en-checklist.png).
- On a 390 × 844 phone:
  [EN, warranties only](./assets/348/mobile-en-warranties-only.png),
  [DE](./assets/348/mobile-de-follow-ups.png) and
  [VI](./assets/348/mobile-vi-follow-ups.png). The page does not overflow
  (asserted); the table scrolls sideways to reach the follow-up column.

Denied, failed, retried, empty, changed-date and missing-Tasks states are covered by
component tests, not screenshots. Keyboard-only and screen-reader passes were not
performed.

## Impact and remaining work

- Compatibility: additive. New routes, one menu entry, one task source kind and one
  outbox event. No migration. Rollback is reverting the commit; older code rejects
  stored `equipment` task links, so remove those links first if tasks were created.
- Days are evaluated in UTC, so a date can turn overdue a few hours early or late for
  a workspace in another timezone.
- The bill link takes an id; there is no bill picker.
