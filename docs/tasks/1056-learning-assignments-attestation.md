# 1056 Learning assignments and attested completion

## Tracking and outcome

- Issue and parent/dependencies: [LEARN-02 / #1056](https://github.com/Corely-AI/corely/issues/1056)
  under [EP-LEARNING / #1054](https://github.com/Corely-AI/corely/issues/1054). It builds on
  [#1055](https://github.com/Corely-AI/corely/issues/1055) and is the prerequisite for #1057.
- Branch and intended PR base: `1056-learning-assignments-attestation` into
  `1055-learning-training-paths` (stacked on [PR #1070](https://github.com/Corely-AI/corely/pull/1070)).
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: a training owner assigns a published path to staff with an
  optional due date. The person marks steps as done. A named reviewer confirms where the path
  asks for it. The record states who attested what, when, and against which procedure version.
  A due assignment gets one task through Tasks. Staff see their own records, managers their
  direct reports', training owners all.
- Scope exclusions: overviews, older-version marking and re-attestation, assistance and export
  (#1057); tests, scores, grades and ratings of any kind; notifications other than the task.

## Reuse and plan

The promotion gate is the bounded maintainer exception in the
[Learning decision](../products/corely/learning.md). Demand is not validated and the app ships
`defaultEnabled: false`.

- People owns staff profiles. Learning reads names, the account link and direct reports through
  `StaffOperationsLookup`, which gains `reportsOf`. Learning stores staff ids only.
- Tasks owns tasks. Learning creates the follow-up through `TaskContextUseCase.createFollowUp`
  with the new source kind `training`, and Tasks asks Learning on every read whether the reader
  may open the record. Equipment follow-up in Assets was the model.
- Knowledge owns procedures. The published version is read through the catalog port from #1055,
  with the access of the person attesting.
- Storage, locking, versions, idempotent commands, audit and authorization reuse the pattern from
  #1055. One outbox event type is added with its handler.

Decisions made while building, all described in the [module page](../backend/learning.md):

- One record per path and person. Assigning again changes nothing; a withdrawn record is reopened.
- Only the person or a training owner attests. The manager cannot, and neither can the reviewer.
- The person attesting must be able to open the procedure, so a version can be stored.
- The reviewer is copied to the assignment when it is made.
- Completion is stamped once. Later steps do not reopen it.
- The follow-up acts as the assigner and is marked blocked when Tasks refuses it.
- `learning.records.read` and `learning.records.manage` are sensitive and not granted to staff.

## Verification

Checked on branch `1056-learning-assignments-attestation`, based on
`1055-learning-training-paths` at `d58480077`, on Windows with Node and a disposable PostgreSQL 17
container with every checked-in migration applied.

| Command or manual check                                                                                                         | Result and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tsc -p tsconfig.json --noEmit` in `services/api`, `packages/web-features` and `apps/web`                                       | No errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `LEARNING_TEST_DATABASE_URL=…/learning_test_1055 DATABASE_URL=… pnpm --filter @corely/api exec vitest run src/modules/learning` | 6 files, 61 tests passed. New: assignment rules (17) and two PostgreSQL suites with the real Knowledge, People and Tasks use cases (21): assign, assign again, five parallel assigns, retry and key reuse, refusals and limit, who may attest, procedure version kept after a republish, unavailable procedure, reviewer confirmation, reviewer snapshot, withdraw and reopen, rollback when audit fails, visibility by role, filters, workspace and tenant isolation, app disabled, and the follow-up cases below |
| Follow-up cases in `assignment-follow-up.int.test.ts`                                                                           | Task created at once when already due; scheduled for the due date; one task after three parallel and one repeated delivery; none after completion or withdrawal; stale event ignored after a new due date; blocked when the assigner may not create tasks or lost access; Tasks shows the link as available to the person and refuses a made-up record id                                                                                                                                                          |
| `vitest run src/modules/people/__tests__/staff-operations-lookup.spec.ts`                                                       | 1 test passed: current direct reports only                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `vitest run` on Tasks unit specs, identity permissions, platform and the outbox module folder                                   | 21 files, 93 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `vitest run src/__tests__/di-smoke.int.test.ts src/__tests__/di-smoke.test.ts` in `services/api`                                | Passed with `LearningAssignmentsModule`, the Tasks import of `LearningModule` and the new outbox handler in the application module                                                                                                                                                                                                                                                                                                                                                                                 |
| `vitest run src/modules/identity` in `services/api`                                                                             | 30 files passed, 12 skipped. `sign-in-http.int.test.ts` failed in its own setup, where it runs `prisma generate`; it does not reach any code of this change                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm --filter @corely/web-features exec vitest run src/modules/learning`                                                       | 6 files, 61 tests passed. New: My training (7), record detail (10), records list, assign form and reviewer picker (13)                                                                                                                                                                                                                                                                                                                                                                                             |
| `vitest run src/modules/tasks` in `packages/web-features`; `vitest run src/app/backoffice-navigation.spec.ts` in `apps/web`     | 13 and 85 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `eslint` on the changed and new files, from the repository root                                                                 | 0 errors. Five test files are ignored by the repository's ESLint configuration                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `prettier --write` on the changed and new files                                                                                 | Applied                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `pnpm locales:check`                                                                                                            | 11137 errors, the same count as `development`. Learning adds none: 176 keys in ten locales and three navigation labels per locale                                                                                                                                                                                                                                                                                                                                                                                  |
| `pnpm arch:check`                                                                                                               | Passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `playwright test -c playwright.learning.config.ts` in `apps/e2e`                                                                | 2 tests passed against a local API (`NODE_ENV=test`, database `learning_test_e2e`) and the `apps/web` Vite dev server proxying `/api` to it: the new assignment journey and the path journey from #1055                                                                                                                                                                                                                                                                                                            |

Not run: `pnpm test:unit`, `pnpm test:int`, `pnpm lint` and `pnpm typecheck` across the whole
repository, the Assets follow-up integration suite (it needs its own database), `pnpm docs:check`
(it checks `docs-site`, which this change does not touch) and the Docker validation in the
prepare-pull-request skill. The outbox poller was not run end to end: the handler is registered
and the delivery use case is tested directly. English, German and Vietnamese were looked at in a
browser. The other seven locales are checked by key parity only and their wording was not
reviewed by a native speaker.

`outbox.module.ts` was 511 lines before this change and is 518 after the handler registration.
`scripts/check-staged-line-limit.mjs` would report it, as it would on `development`. The file was
not restructured here.

## UI/UX evidence

Captured by the Playwright run above. Desktop is 1366×850 and phone is 390×844, both in the dark
theme. The phone checks assert that the page does not scroll sideways.

| State                                        | Role            | Evidence                                                                                                                                                                                       |
| -------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No records yet                               | Training owner  | [Desktop](1056-assets/desktop-en-records-empty.png)                                                                                                                                            |
| Reviewer named on a path                     | Training owner  | [Desktop](1056-assets/desktop-en-path-reviewer.png)                                                                                                                                            |
| Assign form, and refused input               | Training owner  | [Desktop](1056-assets/desktop-en-assign.png), [invalid](1056-assets/desktop-en-assign-invalid.png)                                                                                             |
| Record list                                  | Training owner  | [Desktop](1056-assets/desktop-en-records.png)                                                                                                                                                  |
| My training                                  | Assigned person | [Phone](1056-assets/mobile-en-my-training.png)                                                                                                                                                 |
| Record with open steps and the created task  | Assigned person | [Phone](1056-assets/mobile-en-assignment.png)                                                                                                                                                  |
| Every step done, waiting for the reviewer    | Assigned person | [Phone](1056-assets/mobile-en-awaiting-confirmation.png)                                                                                                                                       |
| A direct report's record, read-only          | Manager         | [Desktop](1056-assets/desktop-en-manager-read-only.png)                                                                                                                                        |
| Records waiting for confirmation             | Reviewer        | [Desktop](1056-assets/desktop-en-reviewer-queue.png)                                                                                                                                           |
| Confirmation prompt and the completed record | Reviewer        | [Prompt](1056-assets/desktop-en-confirm-dialog.png), [completed](1056-assets/desktop-en-completed.png)                                                                                         |
| Withdraw prompt and the withdrawn record     | Training owner  | [Prompt](1056-assets/desktop-en-withdraw-confirm.png), [withdrawn](1056-assets/desktop-en-withdrawn.png)                                                                                       |
| Account without a staff profile              | Member          | [Phone](1056-assets/mobile-en-not-linked.png)                                                                                                                                                  |
| German                                       | Person, owner   | [My training](1056-assets/mobile-de-my-training.png), [record](1056-assets/mobile-de-assignment.png), [assign](1056-assets/mobile-de-assign.png), [records](1056-assets/mobile-de-records.png) |
| Vietnamese                                   | Assigned person | [My training](1056-assets/mobile-vi-my-training.png), [record](1056-assets/mobile-vi-assignment.png)                                                                                           |

Refused access is asserted in the run for the manager on the assign form, the reviewer on the
record list and an unrelated member on a record, without screenshots. Loading, load-error, retry
and conflict states are covered by component specs. Keyboard and screen-reader use were not tested
by hand. Tables scroll inside their card on a phone, as other Backoffice lists do. Long pages
scroll inside the app shell, so a phone screenshot shows the first screen only.

## Impact and remaining work

- Four new permissions, two new menu items ("My training", "Training records") and one outbox
  event type. Staff and read-only roles get `learning.own.read` by default, staff also
  `learning.own.attest`. Nothing appears for a tenant until `app.learning.enabled` is switched on.
- `TrainingPath` gains `reviewerStaffId` (default `null`) and the path views gain `reviewer` and
  `access.canAssign`. Paths stored by #1055 read with the default.
- Tasks accepts the source kind `training`. People gains one lookup method. No table, migration or
  configuration change.
- Rolling back removes the routes and the handler. Queued `learning.assignment.due` events would
  then fail in the outbox runner as an unknown type, so drain or delete them first. Tasks created
  as follow-ups stay in Tasks with a `training` source, which a rollback of the Tasks contract
  change would no longer accept. This was not tried.
- Next: #1057 on a branch stacked on this one.
