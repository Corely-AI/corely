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
- **Platform** app registry, entitlements and permissions carry the new disabled-by-default app `team-meetings` with the permissions `team-meetings.participate` and `team-meetings.manage`.
- The Assets module was the structural precedent for the command runner (idempotent replay, one writer per workspace) and for the Backoffice module layout.

Steps taken: contracts, domain rules, use case with access and replay, `ext.kv` adapter, HTTP adapter, manifest and permission registration, Backoffice pages, documentation.

One change came out of building the pages: an update of an agenda item may leave `link` out to keep the stored link, because a reader who may not open the linked record never receives its id.

## Verification

Checked at the head of `1059-meeting-record-agenda` on Windows 11 with Node and pnpm from the repository, against a disposable PostgreSQL 17 container with the checked-in migrations applied by `prisma migrate deploy`.

| Command or manual check                                                                                                | Result and limits                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `npx vitest run src/modules/team-meetings` in `services/api` with `TEAM_MEETINGS_TEST_DATABASE_URL` and `DATABASE_URL` | 3 files, 27 tests passed: 12 domain, 3 link checks, 12 against PostgreSQL. Without the variable the 12 PostgreSQL tests are skipped.   |
| `npx tsc --noEmit -p .` in `services/api`                                                                              | Passed.                                                                                                                                |
| `npx vitest run src/modules/team-meetings` in `packages/web-features`                                                  | 3 files, 36 tests passed.                                                                                                              |
| `pnpm --filter @corely/web-features typecheck`, `pnpm --filter @corely/web typecheck`                                  | Passed.                                                                                                                                |
| `npx eslint` on the new API module, contracts, web module and route file                                               | No errors or warnings.                                                                                                                 |
| `npx prettier --check` on the same files and the new documents                                                         | Passed.                                                                                                                                |
| `pnpm arch:check`                                                                                                      | Passed.                                                                                                                                |
| `pnpm locales:check`                                                                                                   | Fails on `development` as well. This branch adds 7 findings of the kind the Assets copy already has: no catalog for 7 other languages. |

Which test covers which criterion:

- Create with title, time, organizer and participants from the staff directory: "creates a meeting with an organizer and participants from the staff directory".
- Add, edit, reorder, remove and propose agenda items: "lets the organizer add, edit, reorder and remove items, and participants suggest them".
- Link a procedure or document the user may read, storing the identifier only: "links a procedure or document only for a reader allowed to open it, storing the id alone" and `agenda-links.spec.ts`.
- Only participants and managers read a meeting; other workspaces are rejected: "shows a meeting only to its participants and to meeting managers", "refuses accounts without the permission, and everyone while the app is off", "rejects meetings from another workspace or tenant on read and write".
- Copy to start the next meeting: "copies a meeting with the same participants and the unfinished agenda items".
- Concurrent edits are reported: "reports concurrent edits instead of overwriting them" and "runs a retried command once and refuses a reused key with other input".

Not run: the full `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` and `pnpm test:int` across the repository, and `pnpm docs:check`.

## UI/UX evidence

See "Rendered pages" below once the screenshots are attached. Until then the PR stays Draft.

## Impact and remaining work

- No migration and no change to existing contracts or routes. The app is off for every tenant until it is enabled.
- Rollback is removing the module registration; the `ext.kv` rows under moduleId `team-meetings` can stay or be deleted.
- Demand is not validated: the work runs under the maintainer exception recorded in the product document.
- The Documents read rule is tenant-wide, and there is no picker for procedures or documents.
