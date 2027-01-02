# #1064 PROJ-02: Track milestones linked to shared Tasks

## Tracking and outcome

- Issue: [#1064](https://github.com/Corely-AI/corely/issues/1064), second child of
  [#1062](https://github.com/Corely-AI/corely/issues/1062). Followed by #1065.
- Branch and base: `1064-initiative-milestones` → `1063-initiative-register` (stacked on #1063).
- Goal: milestones whose work is the employee task staff already complete in Daily Work.
- Exclusions: progress counts and drafting (#1065), a second task system, subtasks,
  dependencies, Gantt.

## Reuse and decisions

- Tasks creates, owns and authorizes every task. Initiatives stores task ids only.
- Tasks already had linked records (`TaskSource`). This adds the kind `milestone`, so the
  link back uses the existing task context. Existing kinds and stored tasks are unchanged.
- Linking an existing task writes nothing to Tasks, as the ticket requires. Such a task
  therefore shows no link back; only tasks created from a milestone do.
- New Tasks method `visibleTasks`: the tasks among given ids that the caller may see.
- Milestones are stored in the initiative record, links in `ext.kv`. No table or migration.

Canonical description: [Initiatives module](../backend/initiatives.md#milestones-and-tasks).

## Verification

Run on 1 January 2027 on the branch, Windows, disposable PostgreSQL 16 databases with
the checked-in migrations. Initiatives, browser, typecheck and lint rows were repeated on
2 January after the review fixes.

| Command or manual check                                               | Result and limits                                                    |
| --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `vitest run src/modules/initiatives` (API)                            | 34 passed, 19 of them on PostgreSQL                                  |
| `vitest run src/modules/tasks` (API)                                  | 47 passed                                                            |
| `vitest run src/modules/assets/__tests__/follow-up.int.test.ts`       | 18 passed (the other user of task sources)                           |
| `vitest run src/__tests__/task-source.schema.spec.ts` (contracts)     | 2 passed: earlier source kinds still parse, and the new one is valid |
| `vitest run src/modules/initiatives src/modules/tasks` (web-features) | 56 passed                                                            |
| `vitest run src/__tests__/di-smoke.int.test.ts`                       | 10 passed                                                            |
| `playwright test -c playwright.initiatives.config.ts`                 | 2 passed against a local API and the Vite dev server                 |
| Typecheck of `@corely/api`, `@corely/web-features`, `@corely/web`     | Passed                                                               |
| ESLint and Prettier on changed files, `pnpm arch:check`               | Passed                                                               |
| Full unit, integration and E2E suites, `docs:check`                   | Not run                                                              |

## UI/UX evidence

Route `/initiatives/:id`, dark theme, Chromium. Images in [1064-assets](1064-assets/):
milestones, new-task form and removal question on desktop (EN); the assignee's Daily Work
with the link back, and the milestones they see with one hidden task, on a 390 px phone
(EN); milestones on a phone in German and Vietnamese. Phone initiative pages were checked
for horizontal overflow. Loading, Tasks-unavailable, load-error, rejected-link and
version-conflict states are covered by component tests only. The time zone notes next to the
due field and above the milestones were added after the screenshots.

## Impact and remaining work

- Rolling the code back to #1063 after milestones were saved makes those initiatives
  unreadable, because its schema rejects the new field. The app is disabled by default.
- A Backoffice tab opened before the deployment cannot show the context of a task that has
  a milestone source until it is reloaded.
- No pilot, native-speaker review of the German and Vietnamese copy, or screen-reader
  test has happened.
