# #1061 Find past decisions and draft agendas and minutes for review

## Tracking and outcome

- Issue and parent/dependencies: [#1061](https://github.com/Corely-AI/corely/issues/1061) (`MEET-03`) under [#1058](https://github.com/Corely-AI/corely/issues/1058). Builds on [#1059](https://github.com/Corely-AI/corely/issues/1059) and [#1060](https://github.com/Corely-AI/corely/issues/1060).
- Branch and intended PR base: `1061-meeting-decision-search-minutes` into `1060-meeting-decisions-actions` (stacked). Once the earlier PRs are merged the base becomes `development`.
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: people find earlier decisions, the next meeting starts from the open follow-up of the previous one, assistance drafts and a person confirms, and minutes go to the participants. The criteria are those of the issue; "Verification" names the check for each.
- Scope exclusions: email delivery or export of minutes, a search index, transcription, and any measure of a person.

## Reuse and plan

The rules are in [Team meetings](../backend/team-meetings.md), sections "Finding past decisions", "Drafts from assistance", "Minutes" and "What is not recorded".

- **Search** is a pure function over the meetings the reader may open. The use case selects those meetings with the existing read rule first, so search cannot widen access. No index and no table.
- **Previous meeting's open follow-up** is read from the earlier meeting and from Tasks on each request; nothing is copied.
- **Assistance** reuses the shared model port (`AI_TEXT_PORT`), the prompt registry (`team-meetings.draft-agenda`, `team-meetings.draft-minutes`), the tenant's `ai-copilot` app as the switch and the existing fixed-window rate limit. The precedent is the coaching assistant.
- **Minutes delivery** reuses the existing in-app notification intent through the transactional outbox. No new handler, no email.
- **Sent minutes** are kept in the meeting document (`ext.kv`), at most ten versions.

Decisions a reviewer should check:

- **A draft is never stored**, and confirming is the normal manual request. There is no "accept draft" endpoint, so a drafted entry cannot bypass permission, state or concurrency checks.
- **Sources are verified on the server.** An agenda draft entry must name a record that was sent to the model; a drafted decision or task must quote its note word for word (ignoring case and spacing). Entries that fail are dropped.
- **No names go to the model**, and the instructions forbid describing how a person behaved or contributed.
- **The minutes text is written in the Backoffice** from the record, in the sender's language, and the sender edits and sends exactly that text. The server does not generate minutes.
- **Recipients are resolved on the server** from the participants of the meeting. The request has no recipient field. Participants without an active profile, a linked account or current access are not notified and are listed with the reason beforehand.
- **The notification carries no minutes text**, only that minutes are ready and a link to the meeting, so the text stays behind the meeting's read rule.

## Verification

Checked at the head of `1061-meeting-decision-search-minutes` on Windows 11, against a disposable PostgreSQL 17 container with the checked-in migrations applied by `prisma migrate deploy`. The model is a fake that returns queued replies; no provider was called.

| Command or manual check                                                                                                                                                                                                         | Result and limits                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npx vitest run src/modules/team-meetings src/modules/identity/permissions` in `services/api` with `TEAM_MEETINGS_TEST_DATABASE_URL` and `DATABASE_URL`                                                                         | 10 files, 88 tests passed. The database tests are skipped without the variable.        |
| `npx tsc --noEmit -p .` in `services/api`                                                                                                                                                                                       | Passed.                                                                                |
| `npx vitest run` in `packages/prompts`                                                                                                                                                                                          | 8 tests passed.                                                                        |
| `npx vitest run src/modules/team-meetings src/modules/tasks` in `packages/web-features`                                                                                                                                         | 13 files, 160 tests passed.                                                            |
| `npx vitest run src/modules/notifications` in `apps/web`                                                                                                                                                                        | 35 tests passed.                                                                       |
| `pnpm --filter @corely/web-features typecheck`, `pnpm --filter @corely/web typecheck`                                                                                                                                           | Passed.                                                                                |
| `npx eslint` on the team-meetings API module, the web module, the route file and the notification presentation; `npx prettier --check` on the changed files                                                                     | No findings.                                                                           |
| `pnpm exec playwright test -c playwright.team-meetings.config.ts` in `apps/e2e` against the API of this branch (`node build.mjs`, `node dist/main.js` with `OPENAI_BASE_URL` naming the local stand-in) and the Vite dev server | 3 tests passed in 3.7 min.                                                             |
| `pnpm arch:check`                                                                                                                                                                                                               | Passed.                                                                                |
| `node scripts/check-prompts.mjs`                                                                                                                                                                                                | Fails on `development` as well, for other files. No finding names the two new prompts. |

Which test covers which criterion:

- Search by text, date range and participant, only in readable meetings: `history.int.test.ts` "finds decisions only in meetings the person may open", "filters by text, meeting date and participant, and pages the result", "shows a correction and the entry it corrects side by side"; `decision-search.spec.ts`.
- The next meeting shows the open actions of the previous one: `history.int.test.ts` "starts the next meeting with the open follow-up of the previous one".
- Drafts from unfinished items, open actions and notes, each with its note and marked unconfirmed: `assist-minutes.int.test.ts` "drafts an agenda from the previous meeting and adds nothing until confirmed", "drafts decisions and tasks from the notes, each with its note, and records nothing"; `assist-drafts.spec.ts`.
- Nothing drafted is recorded until confirmed; confirming is revalidated: the same two tests check that the meeting and Tasks are unchanged after a draft, then confirm through the ordinary requests for adding an item, recording a decision and creating a task. Those requests' permission, state and version checks are covered by the #1059 and #1060 tests. There is no separate request that accepts a draft. Also "drafts only for readers of an open meeting and says so when it cannot help".
- Sending minutes is a user action with the final text; only participants receive them: `assist-minutes.int.test.ts` "sends minutes to the participants of the meeting and to nobody else", "refuses to send when no participant can be notified"; `assist-drafts.spec.ts` "refuses a recipient who is not a participant, and an empty audience".
- Everything works with assistance off: `assist-minutes.int.test.ts` "works in full by hand while assistance is turned off".
- No attendance score, speaking time or ranking: `decision-search.spec.ts` "returns nothing beyond what is recorded: no score, count or ranking per person"; `assist-drafts.spec.ts` "drafts no assignee, due date or measure of a person".

A review of the finished branch led to these corrections, each with a test:

- Every participant could read which other participants have no account or no access to meeting notes. Only the organizer and managers get these lists now, because only they can send.
- The composed minutes said "No decision or follow-up task recorded" for an item whose tasks the sender cannot see or that were not loaded. They now claim only what is known, and the sender is told that tasks were left out.
- If one entry was corrected twice, search and the badges showed two texts as the one that holds. Every entry of a thread but the last is now marked as corrected.
- Saving a task from an earlier draft could remove an entry of a newer draft.

Not run: the full `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` and `pnpm test:int` across the repository, and `pnpm docs:check` (it crashes on this machine and covers `docs-site` only, which is unchanged). The limit of 30 drafts per person and hour is not covered by a database test. Draft quality with a real provider was not evaluated.

## UI/UX evidence

Captured by `apps/e2e/tests/team-meetings/meeting-history-minutes.e2e.spec.ts` against the API built from this branch, a disposable PostgreSQL database and the Backoffice dev server. All three browser specs passed in that run (3 tests, 3.7 min). Accounts, staff profiles, meetings and tasks are synthetic. Desktop is 1440 wide in English, the phone is 390×844; the theme is the dark one.

**How the model was provided.** The API's model adapter was pointed at a local stand-in (`model-stub.ts`, an HTTP server inside the test process) through `OPENAI_BASE_URL`; no provider was called and nothing in the API was changed or replaced. The path from the browser through the API, the prompt, the HTTP call and the server's source check back to the browser is therefore the real one. The stand-in's replies contain entries the server must drop (an unknown source, a quote that is not in the notes); the run asserts that they are absent from the page. "Unavailable" is the stand-in refusing the key. The run says nothing about the quality of a real model's drafts.

- Decision search, organizer: [all results with a correction and its original](./assets/1061/desktop-en-decision-search.png), [by text](./assets/1061/desktop-en-decision-search-text.png), [by day](./assets/1061/desktop-en-decision-search-day.png), [by participant](./assets/1061/desktop-en-decision-search-participant.png), [no result](./assets/1061/desktop-en-decision-search-empty.png).
- Decision search, a participant of one meeting only: [sees that meeting's decisions only](./assets/1061/desktop-en-decision-search-one-meeting.png).
- Copied meeting: [open follow-up of the previous meeting](./assets/1061/desktop-en-previous-open.png), [after one task was completed in Tasks](./assets/1061/desktop-en-previous-open-after-completion.png).
- Agenda draft: [unconfirmed entries with their sources](./assets/1061/desktop-en-draft-agenda.png), [one added, one discarded](./assets/1061/desktop-en-draft-agenda-added.png), [a participant's view, where adding is a suggestion](./assets/1061/desktop-en-draft-agenda-participant.png).
- Decisions and tasks drafted from the notes: [entries with the quoted note](./assets/1061/desktop-en-draft-minutes.png), [the ordinary task form with the title filled in and no assignee](./assets/1061/desktop-en-draft-task-form.png), [after confirming one decision and one task](./assets/1061/desktop-en-draft-minutes-confirmed.png).
- Without assistance: [not available right now](./assets/1061/desktop-en-draft-unavailable.png), [switched off, with a decision and a task entered by hand](./assets/1061/desktop-en-assistance-off.png).
- Minutes: [hint on an open meeting](./assets/1061/desktop-en-minutes-open-hint.png), [text with who will and will not be notified](./assets/1061/desktop-en-minutes-compose.png), [confirmation](./assets/1061/desktop-en-minutes-confirm.png), [sent, for the sender](./assets/1061/desktop-en-minutes-sent.png), [read by a participant](./assets/1061/desktop-en-minutes-participant.png), [someone who is not a participant](./assets/1061/desktop-en-minutes-not-a-participant.png), [the recipient's notification](./assets/1061/desktop-en-minutes-notification.png).
- Phone: search in [German](./assets/1061/mobile-de-decision-search.png) and [Vietnamese](./assets/1061/mobile-vi-decision-search.png); minutes in [German](./assets/1061/mobile-de-minutes.png) and [Vietnamese](./assets/1061/mobile-vi-minutes.png).

The run asserts, besides what is visible: the meeting and Tasks are unchanged after a draft until an entry is confirmed; a reader without access to Tasks gets a draft request without task titles; with assistance off no request reaches the stand-in; sending minutes of an open meeting is refused with 409; one `notifications.intent` outbox event is written whose recipients are the two reachable participants and nobody else, without the minutes text; the notification reaches exactly those two people; the phone pages do not overflow sideways.

Seen in the pictures and left as is:

- On the phone the search field's placeholder is cut off in German and Vietnamese; the label above the field names it.
- The task form for a drafted task opens in the Follow-up section further down the page; focus moves there.
- Sent minutes stay in the language they were written in.
- A meeting dated in the future and already closed is listed under "Upcoming" with its Closed badge.
- Native date fields follow the browser's locale, not the language chosen in Corely.

Not captured: the loading and generic error states (component tests).

## Impact and remaining work

- No migration and no change to existing routes. `TeamMeetingDetail.access` gains `assistance`; the meeting document gains `minutes`, which defaults for existing meetings.
- `node scripts/check-prompts.mjs` fails on `development` for other files; it reports nothing for the two new prompts.
- Search scans the workspace's meetings in memory (at most 2,000). A larger history needs an index and a separate decision.
- Minutes are an in-app notification only.
- Demand is not validated; the work runs under the maintainer exception recorded in [Corely Meetings](../products/corely/meetings.md). The epic's pilot and rollout decision remains open.
