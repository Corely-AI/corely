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

| Command or manual check                                                                                                                                     | Result and limits                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npx vitest run src/modules/team-meetings src/modules/identity/permissions` in `services/api` with `TEAM_MEETINGS_TEST_DATABASE_URL` and `DATABASE_URL`     | 10 files, 81 tests passed. The database tests are skipped without the variable.        |
| `npx tsc --noEmit -p .` in `services/api`                                                                                                                   | Passed.                                                                                |
| `npx vitest run` in `packages/prompts`                                                                                                                      | 8 tests passed.                                                                        |
| `npx vitest run src/modules/team-meetings src/modules/tasks` in `packages/web-features`                                                                     | 13 files, 152 tests passed.                                                            |
| `npx vitest run src/modules/notifications` in `apps/web`                                                                                                    | 35 tests passed.                                                                       |
| `pnpm --filter @corely/web-features typecheck`, `pnpm --filter @corely/web typecheck`                                                                       | Passed.                                                                                |
| `npx eslint` on the team-meetings API module, the web module, the route file and the notification presentation; `npx prettier --check` on the changed files | No findings.                                                                           |
| `pnpm arch:check`                                                                                                                                           | Passed.                                                                                |
| `node scripts/check-prompts.mjs`                                                                                                                            | Fails on `development` as well, for other files. No finding names the two new prompts. |

Which test covers which criterion:

- Search by text, date range and participant, only in readable meetings: `history.int.test.ts` "finds decisions only in meetings the person may open", "filters by text, meeting date and participant, and pages the result", "shows a correction and the entry it corrects side by side"; `decision-search.spec.ts`.
- The next meeting shows the open actions of the previous one: `history.int.test.ts` "starts the next meeting with the open follow-up of the previous one".
- Drafts from unfinished items, open actions and notes, each with its note and marked unconfirmed: `assist-minutes.int.test.ts` "drafts an agenda from the previous meeting and adds nothing until confirmed", "drafts decisions and tasks from the notes, each with its note, and records nothing"; `assist-drafts.spec.ts`.
- Nothing drafted is recorded until confirmed; confirming is revalidated: the same two tests check that the meeting and Tasks are unchanged after a draft, then confirm through the ordinary requests for adding an item, recording a decision and creating a task. Those requests' permission, state and version checks are covered by the #1059 and #1060 tests. There is no separate request that accepts a draft. Also "drafts only for readers of an open meeting and says so when it cannot help".
- Sending minutes is a user action with the final text; only participants receive them: `assist-minutes.int.test.ts` "sends minutes to the participants of the meeting and to nobody else", "refuses to send when no participant can be notified"; `assist-drafts.spec.ts` "refuses a recipient who is not a participant, and an empty audience".
- Everything works with assistance off: `assist-minutes.int.test.ts` "works in full by hand while assistance is turned off".
- No attendance score, speaking time or ranking: `decision-search.spec.ts` "returns nothing beyond what is recorded: no score, count or ranking per person"; `assist-drafts.spec.ts` "drafts no assignee, due date or measure of a person".

Not run: the full `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` and `pnpm test:int` across the repository, and `pnpm docs:check` (it crashes on this machine and covers `docs-site` only, which is unchanged). The limit of 30 drafts per person and hour is not covered by a database test. Draft quality with a real provider was not evaluated.

## UI/UX evidence

Pending: the browser run for search, drafts and minutes is being captured into `docs/tasks/assets/1061/`. Until it is listed here the PR stays Draft.

## Impact and remaining work

- No migration and no change to existing routes. `TeamMeetingDetail.access` gains `assistance`; the meeting document gains `minutes`, which defaults for existing meetings.
- `node scripts/check-prompts.mjs` fails on `development` for other files; it reports nothing for the two new prompts.
- Search scans the workspace's meetings in memory (at most 2,000). A larger history needs an index and a separate decision.
- Minutes are an in-app notification only.
- Demand is not validated; the work runs under the maintainer exception recorded in [Corely Meetings](../products/corely/meetings.md). The epic's pilot and rollout decision remains open.
