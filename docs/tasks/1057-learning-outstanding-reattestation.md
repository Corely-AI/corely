# 1057 Learning outstanding training and re-attestation

## Tracking and outcome

- Issue and parent/dependencies: [LEARN-03 / #1057](https://github.com/Corely-AI/corely/issues/1057)
  under [EP-LEARNING / #1054](https://github.com/Corely-AI/corely/issues/1054). It builds on
  [#1055](https://github.com/Corely-AI/corely/issues/1055) and
  [#1056](https://github.com/Corely-AI/corely/issues/1056) and is the last ticket of the epic.
- Branch and intended PR base: `1057-learning-outstanding-reattestation` into
  `1056-learning-assignments-attestation` (stacked on
  [PR #1074](https://github.com/Corely-AI/corely/pull/1074), which is stacked on
  [PR #1070](https://github.com/Corely-AI/corely/pull/1070)).
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: a training owner sees per path who has completed, who is in
  progress and who is overdue. When a procedure in a path is published again, earlier completions
  of that step are shown as made on an older version, and the training owner chooses whether to
  ask for the step again. Staff who have left are kept out of outstanding lists and their history
  is kept. The assistant may suggest published procedures for a path and give the facts for a
  reminder; the training owner confirms any change or message. The overview can be exported for
  the permitted scope.
- Scope exclusions: sending reminders or any other message, automatic re-attestation, versions
  for link steps, tests, scores, grades and ratings of any kind.

## Reuse and plan

The promotion gate is the bounded maintainer exception in the
[Learning decision](../products/corely/learning.md). Demand is not validated and the app ships
`defaultEnabled: false`.

- Knowledge owns procedure versions. The published version is read through the catalog port from
  #1055 with the reader's own access. Learning stores nothing new about a procedure.
- People owns staff profiles. "No longer on staff" is the profile's archive date, read through
  `StaffOperationsLookup`.
- Tasks owns follow-up tasks. A request to attest again arranges the follow-up through the same
  use case as #1056.
- The assistant reuses `ai-copilot`'s tool registry. Learning contributes two read-only tools
  through its public entry point, as Knowledge and Assets do.
- The export reuses the shared formula-safe CSV serializer and the Assets download pattern in the
  browser.
- Storage, locking, idempotent commands, audit and authorization reuse the pattern of #1055 and
  #1056. No table, migration, event type or permission is added.

Decisions made while building, all described in the [module page](../backend/learning.md):

- The older-version mark is computed when a record is read. Republishing a procedure changes no
  record and asks nobody anything.
- Asking again is per step and needs `learning.records.manage`. The request names the version the
  owner saw and is refused when Knowledge has published another one since.
- The earlier completion is kept on the record as history, with who asked and when.
- A completed record that is asked again is open again. A reviewer has to confirm again.
- One request changes at most 200 records and reports how many are left.
- A manager sees direct reports in the overview and the export, and cannot ask again.
- Archived staff are left out of the overview, its counts, the export, the open filters, the
  reviewer's queue, re-attestation and due follow-ups. Their records stay readable.
- The assistant tools return no names and send nothing. Learning has no send action.

## Verification

Checked on branch `1057-learning-outstanding-reattestation`, based on
`1056-learning-assignments-attestation` at `cd0962f2f`, on Windows with Node and a disposable
PostgreSQL 17 container with every checked-in migration applied.

| Command or manual check                                                                                                         | Result and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tsc -p tsconfig.json --noEmit` in `services/api`, `packages/web-features` and `apps/web`                                       | No errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `LEARNING_TEST_DATABASE_URL=…/learning_test_1055 DATABASE_URL=… pnpm --filter @corely/api exec vitest run src/modules/learning` | 9 files, 92 tests passed. New: re-attestation and overview rules (15), assistant tools (7) and a PostgreSQL suite with the real Knowledge, People and Tasks use cases (9)                                                                                                                                                                                                                                                                                                                     |
| Cases in `training-overview.int.test.ts`                                                                                        | Groups per path for the owner; manager limited to direct reports and their paths; staff member, other workspace and other tenant refused; draft path not shown; older-version mark after a republish; request with its 403s, stale version, link step, replay and key reuse; two parallel requests with one key; rollback when audit fails; new follow-up task and scheduled delivery; archived staff left out with history kept and no task; export scope, formula safety, headers and audit |
| `vitest run src/modules/people/__tests__/staff-operations-lookup.spec.ts`                                                       | 1 test passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `vitest run src/__tests__/di-smoke.int.test.ts src/__tests__/di-smoke.test.ts` in `services/api`                                | Passed: the application module resolves with the assistant importing `LearningAssignmentsModule`                                                                                                                                                                                                                                                                                                                                                                                              |
| `vitest run` on the `ai-copilot` unit specs (`*.spec.ts`)                                                                       | 14 files, 79 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `vitest run` on the Tasks unit specs and identity permission specs                                                              | 3 files, 13 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm --filter @corely/web-features exec vitest run src/modules/learning src/modules/tasks`                                     | 9 files, 97 tests passed. New: overview, path overview, asking again, export and the record history (23)                                                                                                                                                                                                                                                                                                                                                                                      |
| `vitest run src/app/backoffice-navigation.spec.ts` in `apps/web`                                                                | 85 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `eslint` on the changed and new files, from the repository root                                                                 | 0 errors. Test files under `__tests__` are ignored by the repository's ESLint configuration. Two unused-import warnings in `ai-copilot.module.ts` were there before                                                                                                                                                                                                                                                                                                                           |
| `prettier --write` on the changed and new files                                                                                 | Applied                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pnpm locales:check`                                                                                                            | 11137 errors, the same count as `development`. Learning adds none: 208 keys in ten locales and four navigation labels per locale                                                                                                                                                                                                                                                                                                                                                              |
| `pnpm arch:check`                                                                                                               | Passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `playwright test -c playwright.learning.config.ts` in `apps/e2e`                                                                | 3 journeys passed against a local API (`NODE_ENV=test`, database `learning_test_e2e`) and the `apps/web` Vite dev server: the new overview journey, and the journeys from #1055 and #1056. In the run of all three together the #1056 journey timed out once while a page was still loading and other checks ran on the same machine. It passed when run again on its own                                                                                                                     |

Not run: `pnpm test:unit`, `pnpm test:int`, `pnpm lint` and `pnpm typecheck` across the whole
repository, `pnpm docs:check` (it checks `docs-site`, which this change does not touch) and the
Docker validation in the prepare-pull-request skill. The `ai-copilot` integration suites were not
validly run: started against the Learning test database they failed in their own setup and
disturbed the Learning suite in the same run, so they need their own database. No model run was
part of the tests: the two tools were called directly. At that point the 200-record
limit was covered by a rule test only; the review fixes below cover it with stored records. English, German and Vietnamese were looked at
in a browser. The other seven locales are checked by key parity only and their wording was not
reviewed by a native speaker.

### Review fixes, 2 January 2027

A review of the three Learning PRs found these problems on this branch:

| Problem                                                                    | Change                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Asking 200 people again timed out after 15 seconds and never succeeded     | Records are stored in one statement and the outbox creates the tasks                              |
| The reminder was blocked when whoever assigned the training had left       | The follow-up acts as the training owner who asked again. A follow-up that was blocked is retried |
| A training owner without `learning.records.read` did not see the menu item | Either records permission shows "Training overview"                                               |

The branch also contains the fixes made on the #1055 and #1056 branches, among them that nobody
confirms their own training and that an attestation names the procedure version on screen.

Checked again after these changes, with a disposable PostgreSQL 16 container:

- Learning API suites: 9 files, 103 tests passed. A new case asks 201 people again with a due date of
  today: the request for the first 200 took 0.8 seconds on this machine, the next request took the last one.
- Learning web specs: 7 files, 88 tests passed. Backoffice navigation: 85 passed.
- `di-smoke` passed. `ai-copilot` unit specs: 18 files, 85 tests passed. Tasks, platform, identity
  permission and outbox unit specs passed.
- `tsc` in `services/api`, `packages/web-features` and `apps/web`: no errors. `eslint` on the changed
  files: 0 errors. `pnpm arch:check` passed. `pnpm locales:check`: 11137 errors, as on `development`.
- The three Playwright journeys passed together in 6.4 minutes against a local API with the real
  outbox runner and the Vite dev server. The screenshots below were taken again in that run.
- Not run again: the repository-wide suites and the Docker validation.

## UI/UX evidence

Captured by the Playwright run above. Desktop is 1366×850 and phone is 390×844, both in the dark
theme. The phone checks assert that the page does not scroll sideways.

| State                                            | Role            | Evidence                                                                                                                                                                                                         |
| ------------------------------------------------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview before any path is published            | Training owner  | [Desktop](1057-assets/desktop-en-overview-empty.png)                                                                                                                                                             |
| Overview with counts per path                    | Training owner  | [Desktop](1057-assets/desktop-en-overview.png)                                                                                                                                                                   |
| One path: overdue, in progress, completed        | Training owner  | [Desktop](1057-assets/desktop-en-path-overview.png)                                                                                                                                                              |
| A leaver's record kept under Training records    | Training owner  | [Desktop](1057-assets/desktop-en-records-former-staff.png)                                                                                                                                                       |
| A procedure was published again                  | Training owner  | [Path](1057-assets/desktop-en-path-overview-changed.png), [record](1057-assets/desktop-en-record-older-version.png)                                                                                              |
| Asking again: prompt and result                  | Training owner  | [Prompt](1057-assets/desktop-en-ask-again-dialog.png), [result](1057-assets/desktop-en-asked-again.png)                                                                                                          |
| Asked again: list, record and the step done anew | Assigned person | [My training](1057-assets/mobile-en-my-training-asked-again.png), [record](1057-assets/mobile-en-record-asked-again.png), [done again](1057-assets/mobile-en-record-attested-again.png)                          |
| Direct reports only, no way to ask               | Manager         | [Overview](1057-assets/desktop-en-manager-overview.png), [path](1057-assets/desktop-en-manager-path-overview.png)                                                                                                |
| No access                                        | Staff member    | [Phone](1057-assets/mobile-en-overview-denied.png)                                                                                                                                                               |
| German                                           | Training owner  | [Overview](1057-assets/mobile-de-overview.png), [path](1057-assets/mobile-de-path-overview.png), [record](1057-assets/mobile-de-record-older-version.png), [prompt](1057-assets/desktop-de-ask-again-dialog.png) |
| Vietnamese                                       | Training owner  | [Overview](1057-assets/mobile-vi-overview.png), [path](1057-assets/mobile-vi-path-overview.png), [record](1057-assets/mobile-vi-record-older-version.png)                                                        |

The run also downloads the CSV as the training owner and as the manager and checks its file name,
header, rows and that the leaver is absent. Loading, load-error, retry, a failed export, the
"procedure was published again in the meantime" conflict, lost access and the "still left" result
are covered by component specs, without screenshots. The prompt is an inline confirmation on the
page, as on the record screens of #1056. Keyboard and screen-reader use were not tested by hand.
Tables scroll inside their card on a phone, as other Backoffice lists do. The overview's "as of"
date is the server's UTC day, while times are shown in the reader's time zone.

## Impact and remaining work

- One new menu item ("Training overview", shown with `learning.records.read`), four routes and two
  read-only assistant tools. No permission, table, migration, event type or configuration is
  added. Nothing appears for a tenant until `app.learning.enabled` is switched on.
- `TrainingAssignment` gains `earlierCompletions` (default empty) and `reattestation` (default
  `null`). Records stored by #1056 read with the defaults. The record views gain `olderVersion`,
  `earlier`, `reattestation` and `reattestationOpen`.
- Behaviour change for records of archived staff: they are no longer overdue, leave the `open`,
  `overdue` and `awaitingConfirmation` filters and the reviewer's queue, and a due follow-up is
  settled without a task.
- The follow-up key sent to Tasks carries the request time after a re-attestation, so a second
  task can exist for one record.
- `AiCopilotModule` imports `LearningAssignmentsModule`.
- Rolling back to #1056 after this version has written records needs a data step first. The
  stored record schema is strict, and this version writes the two new fields on every save, so the
  #1056 code would refuse those records. Remove `earlierCompletions` and `reattestation` from the
  stored assignment values before rolling back. Records that were asked again then show the step
  as open without its history. This was not tried.
- Remaining for the epic: review of the three stacked PRs in order (#1070, #1074, this one). Not
  planned here: notifications, reminders sent by Corely, paging of the overview above the
  5000-record limit and versions for link steps.
