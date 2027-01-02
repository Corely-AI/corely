# #1059 Record a meeting with its participants and agenda

## Tracking and outcome

- Issue and parent/dependencies: [#1059](https://github.com/Corely-AI/corely/issues/1059) (`MEET-01`) under [#1058](https://github.com/Corely-AI/corely/issues/1058). Prerequisite for [#1060](https://github.com/Corely-AI/corely/issues/1060) and [#1061](https://github.com/Corely-AI/corely/issues/1061).
- Branch and intended PR base: `1059-meeting-record-agenda` into `development`, branched from `af8143232`.
- PR: Draft, linked from the issue.
- Goal and acceptance criteria: a staff member records an internal meeting with its organizer, participants and agenda. The criteria are those of the issue; the table under "Verification" names the check for each.
- Scope exclusions: decisions, follow-up tasks and closing (#1060); decision search, drafts and minutes (#1061); video, recording, calendar invitations, room booking and customer appointments.

## Reuse and plan

The promotion gate, the decision between a shared feature and a standalone app, the name and the storage choice are recorded in [Corely Meetings](../products/corely/meetings.md). The module's rules, storage, access model and HTTP API are in [Team meetings](../backend/team-meetings.md).

- **People** supplies participants through `StaffOperationsLookup`; the meeting stores staff ids only.
- **Knowledge** and **Documents** decide whether a reader may open a linked procedure or document; the meeting stores `{ kind, id }`.
- **Extension storage** (`ext.kv`) holds one document per meeting; no table or migration was added.
- **Platform** app registry, entitlements and permissions carry the new disabled-by-default app `team-meetings` with the permissions `meetings.participate` and `meetings.manage`.
- The Assets module was the structural precedent for the command runner (idempotent replay, one writer per workspace) and for the Backoffice module layout.

Steps taken: contracts, domain rules, use case with access and replay, `ext.kv` adapter, HTTP adapter, manifest and permission registration, Backoffice pages, documentation.

One change came out of building the pages: an update of an agenda item may leave `link` out to keep the stored link, because a reader who may not open the linked record never receives its id.

## Verification

Checked at the head of `1059-meeting-record-agenda` on Windows 11 with Node and pnpm from the repository, against a disposable PostgreSQL 17 container with the checked-in migrations applied by `prisma migrate deploy`.

| Command or manual check                                                                                                                                           | Result and limits                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `npx vitest run src/modules/team-meetings` in `services/api` with `TEAM_MEETINGS_TEST_DATABASE_URL` and `DATABASE_URL`                                            | 3 files, 31 tests passed: 13 domain, 3 link checks, 15 against PostgreSQL. Without the variable the 15 PostgreSQL tests are skipped.   |
| `npx tsc --noEmit -p .` in `services/api`                                                                                                                         | Passed.                                                                                                                                |
| `npx vitest run src/modules/team-meetings` in `packages/web-features`                                                                                             | 3 files, 38 tests passed.                                                                                                              |
| `pnpm --filter @corely/web-features typecheck`, `pnpm --filter @corely/web typecheck`                                                                             | Passed.                                                                                                                                |
| `npx eslint` on the new API module, contracts, web module and route file                                                                                          | No errors or warnings.                                                                                                                 |
| `npx prettier --check` on the same files and the new documents                                                                                                    | Passed.                                                                                                                                |
| `npx vitest run src/modules/identity/permissions` in `services/api`                                                                                               | 3 tests passed, one of which validates the catalog the API starts with.                                                                |
| `node build.mjs`, then `node dist/main.js` with `NODE_ENV=test` in `services/api`                                                                                 | The API starts and answers `/health`; `/team-meetings` answers 401 without a session.                                                  |
| `pnpm exec playwright test -c playwright.team-meetings.config.ts` in `apps/e2e` with `API_URL`, `DATABASE_URL`, `TEST_HARNESS_SECRET` and `TEAM_MEETINGS_WEB_URL` | 1 test passed against that API and the Vite dev server. The config's default path (previewing a built `apps/web`) was not run.         |
| `pnpm arch:check`                                                                                                                                                 | Passed.                                                                                                                                |
| `pnpm locales:check`                                                                                                                                              | Fails on `development` as well. This branch adds 7 findings of the kind the Assets copy already has: no catalog for 7 other languages. |

Which test covers which criterion:

- Create with title, time, organizer and participants from the staff directory: "creates a meeting with an organizer and participants from the staff directory".
- Add, edit, reorder, remove and propose agenda items: "lets the organizer add, edit, reorder and remove items, and participants suggest them".
- Link a procedure or document the user may read, storing the identifier only: "links a procedure or document only for a reader allowed to open it, storing the id alone" and `agenda-links.spec.ts`.
- Only participants and managers read a meeting; other workspaces are rejected: "shows a meeting only to its participants and to meeting managers", "refuses accounts without the permission, and everyone while the app is off", "rejects meetings from another workspace or tenant on read and write".
- Copy to start the next meeting: "copies a meeting with the same participants and the unfinished agenda items".
- Concurrent edits are reported: "reports concurrent edits instead of overwriting them" and "runs a retried command once and refuses a reused key with other input".

The permissions were first named `team-meetings.participate` and `team-meetings.manage`. The shared catalog allows no hyphen in a key, so the API refused to start; the module tests build the use cases directly and did not notice. The keys are now `meetings.participate` and `meetings.manage`, and a test validates the whole catalog.

A review of the finished branch led to these corrections, each with a test:

- Linked titles were read inside the locked transaction on connections of their own. With more writers than the pool has connections, commands timed out with 500. The link check now runs before the transaction and the response is built after it commits. "serves many writers at once on a meeting with linked records" fails on the earlier code.
- A copied meeting took over archived participants. They are now left out.
- `previousMeetingId` was returned for a meeting that was deleted or that the reader may not open. It is now `null` then.
- Naming another organizer took the previous one off the meeting. The form now keeps them as a participant, and the manager can untick them.
- A staff list that failed to load was never requested again.
- Meetings pages showed the menus of all apps. The routes are now registered in `apps/web/src/app/backoffice-navigation.ts`, so the sidebar shows only the Meetings menu and the shared entries. The unit tests (`backoffice-navigation.spec.ts` and `AppSidebar.spec.tsx`, 110 passed) and the browser spec check this, and `AGENTS.md` states the rule for future apps.

The CodeRabbit review led to these further corrections:

- An organizer could hand a meeting to someone else, although only a manager can create one for another organizer. Both now need `meetings.manage`.
- A retry of an applied command failed when Knowledge or Documents could not answer. The failure now counts only for a command that needs the answer.
- The list loaded every meeting with its agenda notes. It now reads the agenda counts from the database.
- Fields could still be changed while they were being saved, and those changes were lost. They are now disabled meanwhile.
- After a conflict, a participant added by someone else could be dropped, and a link could combine one person's type with the other's id. Participants are now combined, and a link is kept whole.
- Saving unrelated details could move a start that the date field cannot show exactly (seconds, or the repeated hour when clocks go back). The stored start is now sent unless the time was changed.
- A manager could name an archived participant as the new organizer. A new organizer must now be active.
- One linked title that could not be read failed the whole page and the answer to a saved command. That link now shows as unavailable until its app answers.
- A staff list that failed to load looked like a workspace without other staff. The form now says so and can ask again without losing what was typed.

Not run: the full `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` and `pnpm test:int` across the repository, and `pnpm docs:check`.

## UI/UX evidence

Captured by `apps/e2e/tests/team-meetings/meeting-record.e2e.spec.ts` against the API built from this branch, a disposable PostgreSQL database and the Backoffice dev server. Accounts, staff profiles and meetings are synthetic. Desktop is 1440×900 in English, the phone is 390×844; the theme is the dark one.

- Organizer: [empty list](./assets/1059/desktop-en-list-empty.png), [create form with a validation message](./assets/1059/desktop-en-create-validation.png), [list](./assets/1059/desktop-en-list.png), [meeting with agenda, a suggestion and a finished item](./assets/1059/desktop-en-detail-organizer.png).
- Organizer, concurrent edit: [a stale save is refused and offers Reload](./assets/1059/desktop-en-edit-conflict.png).
- Organizer, next meeting: [dialog](./assets/1059/desktop-en-copy-dialog.png), [the copied meeting with its unfinished items](./assets/1059/desktop-en-detail-next-meeting.png).
- Meeting manager without a staff profile: [create form with an organizer to choose](./assets/1059/desktop-en-create-manager.png).
- Participant: [suggesting an item](./assets/1059/desktop-en-detail-participant-suggest.png), [the meeting afterwards, with controls on their own suggestions only](./assets/1059/desktop-en-detail-participant.png), [a meeting they do not attend](./assets/1059/desktop-en-detail-not-found.png).
- Account without the permission: [denied](./assets/1059/desktop-en-list-denied.png).
- Phone, German: [list](./assets/1059/mobile-de-list.png), [meeting](./assets/1059/mobile-de-detail.png). Phone, Vietnamese: [list](./assets/1059/mobile-vi-list.png), [meeting](./assets/1059/mobile-vi-detail.png).

The run also asserts that the document does not overflow sideways on the phone. Seen in the pictures and left as is:

- On a phone the list table scrolls sideways inside its card, as the shared list layout does; the title, time and the link to the meeting stay visible.
- Error text uses the shared `text-destructive` colour, which is dark red on the dark theme and hard to read. Other modules use the same class.
- The denied list shows its message on the page and as a toast.

Not captured: the loading skeleton and the generic load error with Retry; component tests cover both.

## Impact and remaining work

- No migration and no change to existing contracts or routes. The app is off for every tenant until it is enabled.
- Rollback: turn Meetings off for every tenant that enabled it, so that nobody is left with a menu entry for missing routes. Then revert the change, which removes the API module, the app manifest and the navigation together; the `ext.kv` rows under moduleId `team-meetings` can stay or be deleted.
- Demand is not validated: the work runs under the maintainer exception recorded in the product document.
- The Documents read rule is tenant-wide, and there is no picker for procedures or documents.
