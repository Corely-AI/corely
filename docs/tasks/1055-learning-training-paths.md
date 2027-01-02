# 1055 Learning training paths

## Tracking and outcome

- Issue and parent/dependencies: [LEARN-01 / #1055](https://github.com/Corely-AI/corely/issues/1055)
  under [EP-LEARNING / #1054](https://github.com/Corely-AI/corely/issues/1054). It is the hard
  prerequisite for #1056, which is the prerequisite for #1057.
- Branch and intended PR base: `1055-learning-training-paths` into `development`.
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: a training owner builds an ordered path from procedures already
  published in Knowledge and from approved links, publishes it and archives it. Staff with read
  access see published paths. A path holds references, not copies.
- Scope exclusions: assignment, completion, attestation, reviewers and follow-up tasks (#1056);
  overviews, re-attestation, assistance and export (#1057); scores, grades or tests of any kind.

## Reuse and plan

The promotion gate is met by a bounded maintainer exception dated 1 January 2027, recorded in the
[Learning decision](../products/corely/learning.md). Demand is not validated and the app ships
`defaultEnabled: false`.

- Knowledge owns procedures. Learning reads them through a new public port,
  `PublishedProcedureCatalog`, which returns id, title and published version for procedures the
  caller can read. Nothing else in Knowledge changes.
- The module copies the small-module pattern from Assets: `ext.kv` storage, a workspace advisory
  lock, integer versions, idempotent commands with replay rows, audit in the same transaction and
  server-side permission and entitlement checks.
- Classes and attendance were assessed and not reused: they model an educational vertical, not
  staff training.
- No outbox event is emitted. Nothing consumes one yet, and an unhandled event type fails
  permanently in the outbox runner.

Decisions made while building, all described in the [module page](../backend/learning.md):

- A step keeps its id and its target for life. Only a link's title can be edited.
- Readers see published paths only. A procedure they cannot open shows as an unavailable step
  with no title.
- Ownership stays or moves to the acting training owner. Learning lists no members.
- Archiving is final.
- Learning does not depend on Knowledge being enabled. Without it, links still work.

## Verification

Checked on branch `1055-learning-training-paths`, based on `development` at `af8143232`, on
Windows with Node and a disposable PostgreSQL 17 container with every checked-in migration applied.

| Command or manual check                                                                                          | Result and limits                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tsc -p tsconfig.json --noEmit` in `services/api`                                                                | No errors                                                                                                                                                                                                                                                                                       |
| `LEARNING_TEST_DATABASE_URL=…/learning_test_1055 pnpm --filter @corely/api exec vitest run src/modules/learning` | 3 files, 23 tests passed: domain rules (8); access, default grants, manifest and contract strictness (5); PostgreSQL create, update, publish, archive, replay, key reuse, stale version, ownership, rollback when audit fails, reader and Knowledge access, workspace and tenant isolation (10) |
| `KNOWLEDGE_TEST_DATABASE_URL=…/knowledge_test_1055 … vitest run src/modules/knowledge`                           | Knowledge suites passed, including 3 PostgreSQL tests, after `authorize` became public and the catalog port was added                                                                                                                                                                           |
| `vitest run src/__tests__/di-smoke.int.test.ts` in `services/api`                                                | 10 tests passed with `LearningModule` in the application module                                                                                                                                                                                                                                 |
| `vitest run` on the platform catalog, menu builder and identity operational-access specs                         | Passed                                                                                                                                                                                                                                                                                          |
| `pnpm --filter @corely/web-features exec vitest run src/modules/learning`                                        | 3 files, 31 tests passed: list, empty, denied, error and retry, read-only, German; detail, unavailable step, publish and archive confirmation, conflict, key reuse; create and edit with the step editor                                                                                        |
| `tsc -p tsconfig.json --noEmit` in `packages/web-features`                                                       | No Learning errors. Two baseline errors remain for unbuilt `@corely/offline-*` packages                                                                                                                                                                                                         |
| `vitest run src/app/backoffice-navigation.spec.ts` in `apps/web`                                                 | 85 tests passed with the `learning` route entry                                                                                                                                                                                                                                                 |
| `eslint` on the changed and new files                                                                            | 0 errors, 0 warnings                                                                                                                                                                                                                                                                            |
| `prettier --check` on the new files                                                                              | Clean. Existing files checked out with CRLF line endings warn on `development` too                                                                                                                                                                                                              |
| `pnpm locales:check`                                                                                             | 11137 errors, the same count as `development`. Learning adds none: 92 keys in ten locales and one navigation label per locale                                                                                                                                                                   |
| `playwright test -c playwright.learning.config.ts` in `apps/e2e`                                                 | 1 test passed against a local API (`NODE_ENV=test`, database `learning_test_e2e`) and the `apps/web` Vite dev server proxying `/api` to it. See UI/UX evidence                                                                                                                                  |

`pnpm arch:check` passed. `pnpm docs:check` checks `docs-site`, which this change does not touch;
it crashed on this Windows machine before reporting anything. Not run: `pnpm test:unit`,
`pnpm test:int`, `pnpm lint` and `pnpm typecheck` across the whole repository, and the Docker
validation in the prepare-pull-request skill. Only
English, German and Vietnamese were looked at in a browser. The other seven locales are checked by
key parity only and their wording was not reviewed by a native speaker.

### Review fix, 2 January 2027

Pressing Enter in a link field saved the path and dropped the typed link, and so did saving with a
link that was not added yet. Enter now adds the link. Saving with a half-entered link is refused
with a message (new copy key in ten locales). Checked with the component tests for the editor, not
in a browser, so there is no new screenshot.

## UI/UX evidence

Captured by the Playwright run above. Desktop is 1366×850 and phone is 390×844, both in the dark
theme. The phone checks assert that the page does not scroll sideways.

| State                                                   | Role                     | Evidence                                                                                                      |
| ------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Empty workspace                                         | Training owner           | [Desktop](1055-assets/desktop-en-empty.png)                                                                   |
| List with draft and published paths                     | Training owner           | [Desktop](1055-assets/desktop-en-list.png)                                                                    |
| Create form with steps, and refused input               | Training owner           | [Desktop](1055-assets/desktop-en-create.png), [invalid](1055-assets/desktop-en-create-invalid.png)            |
| Draft detail and publish confirmation                   | Training owner           | [Detail](1055-assets/desktop-en-detail-draft.png), [confirmation](1055-assets/desktop-en-publish-confirm.png) |
| Edit                                                    | Training owner           | [Desktop](1055-assets/desktop-en-edit.png)                                                                    |
| Procedure archived in Knowledge after the path was made | Training owner           | [Desktop](1055-assets/desktop-en-detail-withdrawn-procedure.png)                                              |
| Archived path                                           | Training owner           | [Desktop](1055-assets/desktop-en-archived.png)                                                                |
| Read-only list and detail                               | Reader                   | [List](1055-assets/mobile-en-list-read-only.png), [detail](1055-assets/mobile-en-detail-read-only.png)        |
| Procedure steps without Knowledge access                | Reader without Knowledge | [Phone](1055-assets/mobile-en-detail-unavailable-steps.png)                                                   |
| Access refused                                          | Member without Learning  | [Phone](1055-assets/mobile-en-denied.png)                                                                     |
| German                                                  | Training owner           | [Detail](1055-assets/mobile-de-detail.png), [create](1055-assets/mobile-de-create.png)                        |
| Vietnamese                                              | Training owner           | [Detail](1055-assets/mobile-vi-detail.png), [create](1055-assets/mobile-vi-create.png)                        |

Keyboard and screen-reader use were not tested by hand. The list table scrolls inside its card on
a phone, as other Backoffice lists do. Loading and load-error states are covered by component
specs, not screenshots.

## Impact and remaining work

- New permissions `learning.paths.read` and `learning.paths.manage`, a new app entry and a new
  menu item. Nothing appears for a tenant until `app.learning.enabled` is switched on.
- No table, migration or configuration change. Rolling back removes the module; rows under
  `ext.kv` moduleId `learning` would be left unused.
- Knowledge gains one public port and one public method. Its routes and records are unchanged.
- Next: #1056 on a branch stacked on this one, then #1057.
