# #1063 PROJ-01: Keep a register of initiatives

## Tracking and outcome

- Issue: [#1063](https://github.com/Corely-AI/corely/issues/1063), first child of
  [#1062](https://github.com/Corely-AI/corely/issues/1062). Followed by #1064 and #1065.
- Branch and base: `1063-initiative-register` → `development` (`af8143232`).
- Goal: one workspace list of initiatives with owner, members, status and dates.
- Exclusions: milestones and task links (#1064), progress and drafting (#1065),
  Gantt, capacity, time, cost, budgets, portals, any change to `portfolio`.

## Gate, name and storage

- Demand evidence was not collected. The maintainer's request of 1 January 2027 to
  implement #1062 is recorded as a bounded exception in
  [P2 promotion criteria](../products/corely/p2-promotion-criteria.md#ep-projects--1062).
- Runtime app `initiatives`, not `projects`: Portfolio already uses "projects" for
  public showcase work.
- Storage is `ext.kv` with moduleId `initiatives`. No table or migration.

## Reuse and plan

People owns staff; Identity and Platform own permissions and enablement. The module
follows the Assets register (#346): workspace lock, versions, immutable history,
Idempotency-Key replay and transactional audit. Gap filled: no existing owner held
larger work with an accountable person. Canonical description:
[Initiatives module](../backend/initiatives.md).

## Verification

Run on 1 January 2027 on the branch, Windows, disposable PostgreSQL 16 with the
checked-in migrations. Repeated on 2 January after the review fixes, except
`locales:check`.

| Command or manual check                                           | Result and limits                                                                                                                  |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/initiatives` (API)                        | 19 passed: 9 unit, 10 PostgreSQL (`INITIATIVES_TEST_DATABASE_URL`). Without that variable the PostgreSQL tests are skipped         |
| `vitest run src/modules/initiatives` (web-features)               | 26 passed                                                                                                                          |
| `vitest run src/__tests__/di-smoke.int.test.ts`                   | 10 passed                                                                                                                          |
| `playwright test -c playwright.initiatives.config.ts`             | 1 passed against a local API and the Vite dev server                                                                               |
| Typecheck of `@corely/api`, `@corely/web-features`, `@corely/web` | Passed                                                                                                                             |
| ESLint and Prettier on changed files, `pnpm arch:check`           | Passed                                                                                                                             |
| `pnpm locales:check`                                              | Fails on `development` with 11,137 errors. This adds 7: like the sibling apps, the app copy has en, de and vi, others show English |
| Full unit, integration and E2E suites, `docs:check`               | Not run                                                                                                                            |

## UI/UX evidence

Route `/initiatives`, dark theme, Chromium. Images in [1063-assets](1063-assets/):
list, detail, invalid input, stale-edit conflict and archived record on desktop (EN);
member list, read-only detail and denied create on a 390 px phone (EN); detail on a
phone in German and Vietnamese. Each phone page was checked for horizontal overflow.
Loading, empty, no-match and load-error states are covered by component tests only.
After the screenshots, the stale-edit merge changed, the form is locked while a save is
pending, edits wait while someone else has the initiative completed or archived, and a
person who lost only the manage permission keeps reading the record. None changes the layout.

## Impact and remaining work

- New optional app, disabled by default. Two new permissions; Staff and Read-only
  roles receive `initiatives.read`. Rollback: disable the app; stored rows remain.
- No pilot, native-speaker review of the German and Vietnamese copy, or screen-reader
  test has happened.
