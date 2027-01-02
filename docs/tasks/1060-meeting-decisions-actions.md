# #1060 Capture decisions and turn actions into employee Tasks

## Tracking and outcome

- Issue and parent/dependencies: [#1060](https://github.com/Corely-AI/corely/issues/1060) (`MEET-02`) under [#1058](https://github.com/Corely-AI/corely/issues/1058). Builds on [#1059](https://github.com/Corely-AI/corely/issues/1059); prerequisite for [#1061](https://github.com/Corely-AI/corely/issues/1061).
- Branch and intended PR base: `1060-meeting-decisions-actions` into `1059-meeting-record-agenda` (stacked). Once #1059 is merged the base becomes `development`.
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: participants record decisions against agenda items, the organizer closes the meeting, and follow-up becomes employee Tasks that stay owned by Tasks. The criteria are those of the issue; "Verification" names the check for each.
- Scope exclusions: decision search, drafts from assistance and minutes (#1061); reopening a closed meeting; a second task store.

## Reuse and plan

The module's rules are in [Team meetings](../backend/team-meetings.md), sections "Decisions and closing" and "Follow-up tasks". The Tasks side is in [Employee tasks](../backend/employee-tasks.md), section "Linked source records".

- **Tasks** owns every follow-up task. Meetings calls Tasks' existing follow-up use case (`createFollowUp`) inside the meeting's transaction and stores `{ taskId, agendaItemId | decisionId }` only.
- **Task source kind `meeting`** is added to the shared `TaskSourceKindSchema`. The shape of a source and of a stored task context is unchanged; a contract test parses the earlier kinds and a stored context.
- **Three additions to `TaskContextUseCase`**, for any module that owns a source: `linkSource` (link an existing task in the owner's transaction), `detachSource` (remove the link when the owner deletes its record) and `summariesForSource` (title, status, assignee and due date of tasks that carry a link to exactly that source).
- **Decisions, status and task links** are new fields of the meeting document in `ext.kv`, with defaults, so meetings stored by #1059 read as open meetings without decisions. No table or migration.
- `TeamMeetingsActionsModule` holds the follow-up endpoints and imports Tasks; Tasks imports `TeamMeetingsModule` for its source reader. This keeps the two modules free of a circular import.

Decisions a reviewer should check:

- **Visibility of follow-up.** A reader of a meeting who has access to Tasks sees title, status, assignee and due date of the tasks linked to that meeting, also when the task is assigned to someone else. Tasks otherwise shows a non-manager only their own tasks. The widening is implemented in Tasks and limited to tasks that carry a link to exactly this meeting.
- **Due date is optional**, as it is in Tasks. The issue speaks of "an assignee and due date"; requiring a date here would make Meetings stricter than the owner of the task.
- **A closed meeting cannot be reopened**, also not by a manager. Corrections are new entries.
- **Follow-up can be added after closing**, because it is often agreed at the end. It changes no recorded decision.
- **A meeting added as a source from the Tasks page** is a reference on the task only. The meeting lists the follow-up created or linked from the meeting.

## Verification

Checked at the head of `1060-meeting-decisions-actions` on Windows 11, against a disposable PostgreSQL 17 container with the checked-in migrations applied by `prisma migrate deploy`.

| Command or manual check                                                                                                                                                        | Result and limits                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `npx vitest run src/modules/team-meetings src/modules/identity/permissions` in `services/api` with `TEAM_MEETINGS_TEST_DATABASE_URL` and `DATABASE_URL`                        | 6 files, 58 tests passed. The database tests use the real Tasks use cases and are skipped without the variable.             |
| `npx vitest run src/modules/tasks` in `services/api` with `TASKS_TEST_DATABASE_URL`                                                                                            | Passed together with the Assets follow-up suite: 61 passed, 18 skipped (the Assets database tests need their own variable). |
| `npx vitest run src/__tests__/task-source-kind.spec.ts` in `packages/contracts`                                                                                                | 4 tests passed.                                                                                                             |
| `npx tsc --noEmit -p .` in `services/api`                                                                                                                                      | Passed.                                                                                                                     |
| `npx vitest run src/modules/team-meetings src/modules/tasks` in `packages/web-features`                                                                                        | 8 files, 89 tests passed.                                                                                                   |
| `pnpm --filter @corely/web-features typecheck`, `pnpm --filter @corely/web typecheck`                                                                                          | Passed.                                                                                                                     |
| `npx eslint` on the team-meetings API module, the changed Tasks files, the web module and the Tasks panel; `npx prettier --check` on the changed files                         | No findings.                                                                                                                |
| `pnpm exec playwright test -c playwright.team-meetings.config.ts` in `apps/e2e` against the API of this branch (`node build.mjs`, `node dist/main.js`) and the Vite dev server | 2 tests passed in 2.3 min.                                                                                                  |
| `pnpm arch:check`                                                                                                                                                              | Passed.                                                                                                                     |

Which test covers which criterion (`decisions-actions.int.test.ts` unless named):

- A participant records a decision against an agenda item with text, who and when: "records a decision with who, what and when, and lets it be edited while open".
- Closing; no edits afterwards; a correction refers to the original and both stay visible: "keeps a closed meeting unchanged and shows a correction next to the original".
- An action from an agenda item or decision is created through Tasks, appears in the assignee's list and links back: "creates the follow-up task in Tasks, assigned and linked back to the meeting", "creates an action from a decision, also after the meeting is closed".
- Status, assignee and due date change only in Tasks; the meeting keeps no copy: "reads the task status from Tasks each time and keeps no copy".
- A retry creates one task: "creates one task when the same request is sent twice".
- An assignee outside the workspace, or a task the person may not read, is rejected: "rejects an assignee outside the workspace and creates nothing", "leaves creating and linking to what Tasks allows the person".
- Deleting a meeting keeps its tasks and removes the link: "deletes a meeting, leaving its tasks in Tasks without the link".
- Beyond the criteria: "tells a participant without Tasks access only that a task exists", "keeps meeting notes usable while the Tasks app is off", "applies workspace isolation and the meeting permission to the new endpoints", "rolls back the task when recording the link fails".

A review of the finished branch led to these corrections, each with a test:

- "Link existing task" was offered to people who may only read tasks, and the refusal by Tasks was shown as losing access to the meeting. The offer now follows the right to change tasks, and refusals by Tasks have codes of their own (`TASK_LINK_REFUSED`, `TASKS_UNAVAILABLE`).
- The API accepted decisions and follow-up on a suggestion that was not accepted. It now answers `AGENDA_ITEM_NOT_ACCEPTED`.
- Two people could correct the same entry, which left open which text holds. An entry now has one correction at most; the page moves an unsaved correction onto the latest entry.

Not run: the full `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` and `pnpm test:int` across the repository, and `pnpm docs:check` (it crashes on this machine and covers `docs-site` only, which is unchanged).

## UI/UX evidence

Captured by `apps/e2e/tests/team-meetings/meeting-decisions.e2e.spec.ts` against the API built from this branch, a disposable PostgreSQL database and the Backoffice dev server. Both browser specs passed in that run (2 tests, 2.3 min). Accounts, staff profiles, meetings and tasks are synthetic. Desktop is 1440×900 in English, the phone is 390×844; the theme is the dark one.

- Organizer, open meeting: [decisions under their agenda items](./assets/1060/desktop-en-detail-decisions.png), [creating a task from a decision](./assets/1060/desktop-en-follow-up-create.png), [follow-up with and without a due date](./assets/1060/desktop-en-follow-ups.png), [linking an existing task](./assets/1060/desktop-en-follow-up-link.png).
- Assignee in Tasks: [the task in Daily Work with the meeting as its source](./assets/1060/desktop-en-tasks-assignee.png), [completed in Tasks](./assets/1060/desktop-en-tasks-completed.png). Back on the meeting: [the task shown as done](./assets/1060/desktop-en-follow-up-completed.png).
- Closing: [confirmation](./assets/1060/desktop-en-close-dialog.png), [the closed, read-only meeting](./assets/1060/desktop-en-detail-closed.png), [a participant's correction next to the original](./assets/1060/desktop-en-detail-correction.png), [a task added after closing](./assets/1060/desktop-en-detail-closed-follow-up.png).
- Participant without access to Tasks: [follow-up exists, no task details](./assets/1060/desktop-en-detail-no-tasks-access.png).
- List: [Closed badge with decision and follow-up counts](./assets/1060/desktop-en-list-closed.png).
- Deleting: [confirmation](./assets/1060/desktop-en-delete-dialog.png), [list afterwards](./assets/1060/desktop-en-list-after-delete.png), [the task still in Tasks, without the meeting](./assets/1060/desktop-en-tasks-after-delete.png).
- Phone: closed meeting in [German](./assets/1060/mobile-de-detail-closed.png) and [Vietnamese](./assets/1060/mobile-vi-detail-closed.png).

The run asserts, besides what is visible: a changed decision on a closed meeting is refused with 409 for the organizer and for a manager; completing a task leaves the meeting document unchanged, version included; a participant without Tasks access receives no task fields from the API; after deleting a meeting the task is still open in Tasks and has no source; the phone pages do not overflow sideways.

Seen in the pictures and left as is:

- The meeting page shows a due time in the reader's own time zone, like every time on the meeting pages. Daily Work shows it in the workspace's time zone. With a browser in another zone than the workspace the same task reads differently on the two pages.
- "Follow-up tasks: 1" can appear twice in one agenda card, once under a decision and once for the item itself.
- On a closed meeting a suggestion that was never accepted keeps its "Suggested by" badge.
- In Tasks the source link reads "Meeting" without the meeting's title, like the other source kinds.

Not captured: follow-up shown as unavailable while the Tasks app is off (covered by an API test), and the loading and generic error states (component tests).

## Impact and remaining work

- **Shared contract change:** `TaskSourceKindSchema` gains `meeting`. Existing values and stored task contexts are unaffected. A client that validates the kind against the old list would reject a task linked to a meeting; the Backoffice Tasks panel is updated in this PR.
- No migration. Rollback is reverting the PR; tasks created as follow-up stay in Tasks and would show their meeting source as unavailable.
- The action list answers with the tasks only, so the page reloads the meeting after creating or linking one.
- Demand is not validated; the work runs under the maintainer exception recorded in [Corely Meetings](../products/corely/meetings.md).
