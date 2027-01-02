# #1065 PROJ-03: Show initiative progress and draft a summary

## Tracking and outcome

- Issue: [#1065](https://github.com/Corely-AI/corely/issues/1065), last child of
  [#1062](https://github.com/Corely-AI/corely/issues/1062).
- Branch and base: `1065-initiative-progress` → `1064-initiative-milestones` (stacked on #1064).
- Goal: progress read from Tasks, and a summary a person can check and share.
- Exclusions: stored reports, scheduled or automatic summaries, sending, per-person
  numbers, forecasts.

## Reuse and decisions

- Overdue uses the existing Daily Work filter in Tasks, not a second rule.
- The draft follows the operations briefing: the model selects facts by number, and code
  writes the text from stored values. The parser for that answer is now shared by both.
- The draft is not editable on the page. People edit the copied text where they share it.
- The button follows the existing web capability `ai.copilot`. If the tenant has not enabled
  the assistant, the API answers `unavailable` and the page says so, as the briefing does.

Canonical description:
[Initiatives module](../backend/initiatives.md#progress-and-the-summary-draft).

## Verification

Run on 1 and 2 January 2027 on the branch, Windows, disposable PostgreSQL 16 databases with
the checked-in migrations.

| Command or manual check                                               | Result and limits                                                                                                                                                                      |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run src/modules/initiatives` (API)                            | 35 passed, 20 of them on PostgreSQL, including counts with hidden tasks                                                                                                                |
| `vitest run …/draft-initiative-progress`, `…/operations-briefing`     | 22 passed. On PostgreSQL, a draft leaves all storage, audit and outbox rows of the tenant unchanged                                                                                    |
| `vitest run src/modules/ai-copilot` (API)                             | 21 of 22 files passed. `private-retrieval.int.test.ts` has 8 failures, and has the same 8 on the #1064 branch, which does not touch this module                                        |
| `vitest run src/modules/tasks` (API)                                  | 47 passed                                                                                                                                                                              |
| `vitest run src/modules/initiatives src/modules/tasks` (web-features) | 66 passed                                                                                                                                                                              |
| `vitest run` (prompts)                                                | 8 passed                                                                                                                                                                               |
| `vitest run src/__tests__/di-smoke.int.test.ts`                       | 10 passed                                                                                                                                                                              |
| `playwright test -c playwright.initiatives.config.ts`                 | 3 passed against a local API and the Vite dev server. The test answers the draft request itself                                                                                        |
| Draft through the running API (manual)                                | Passed once in the browser with a local stand-in for the model. Its request held states, dates and counts only. No real model was called, so the quality of its choices is not checked |
| Typecheck of `@corely/api`, `@corely/web-features`, `@corely/web`     | Passed                                                                                                                                                                                 |
| ESLint and Prettier on changed files, `pnpm arch:check`               | Passed                                                                                                                                                                                 |
| `pnpm prompt:check`                                                   | Fails on nine files that this branch does not change                                                                                                                                   |
| Full unit, integration and E2E suites, `docs:check`                   | Not run                                                                                                                                                                                |

## UI/UX evidence

Route `/initiatives/:id`, dark theme, Chromium. Images in [1065-assets](1065-assets/):
counts as a manager and the draft as a member with one hidden task on desktop (EN); the
draft on a 390 px phone in English, German and Vietnamese, checked for horizontal overflow.
Loading, nothing-to-summarize, changed, unavailable and failed-copy states are covered by
component tests only.

## Impact and remaining work

- No stored data changes. Rolling back to #1064 needs no data step.
- No pilot, native-speaker review of the German and Vietnamese copy, or screen-reader
  test has happened.
