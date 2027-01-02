# Team meetings: records, participants and agenda

[MEET-01 / #1059](https://github.com/Corely-AI/corely/issues/1059) under
[EP-MEETINGS / #1058](https://github.com/Corely-AI/corely/issues/1058) adds the
`team-meetings` domain module (product name "Corely Meetings", runtime `appId`
`team-meetings`). An internal meeting gets a shared record of who attends and
what will be discussed. Implementation proceeds under the bounded maintainer
exception recorded in the [Meetings decision](../products/corely/meetings.md);
demand is **not validated** and the app ships `defaultEnabled: false`.

A team meeting is **not** a Booking appointment or its meeting link, **not** a
CRM meeting fact and **not** the OpenBuk day agenda. Nothing in those is read or
changed. The module holds no video link, recording, calendar invitation or room.

## Ownership and references

| Concern                       | Owner                                                                              | How Meetings uses it                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Meeting, participants, agenda | Meetings, `ext.kv` (moduleId `team-meetings`)                                      | Owned here                                                                                  |
| Staff profiles                | People (`people/public` `StaffOperationsLookup`)                                   | Stores `staffId` only; reads name, archival and the profile linked to the signed-in account |
| Procedures                    | Knowledge (`knowledge/public` `PUBLISHED_PROCEDURES`)                              | Optional agenda link by id; Knowledge checks the reader on every write and read             |
| Documents                     | Documents (`documents/public` `DocumentsApplication`)                              | Optional agenda link by id; needs `documents.read`; restricted documents are never returned |
| Permissions, app enablement   | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Server-side authorization on every request                                                  |
| Audit                         | `AUDIT_PORT` (`@corely/kernel`)                                                    | Written in the same transaction as state                                                    |

No Prisma schema, table or migration is added.

## Storage (`ext.kv`, moduleId `team-meetings`)

| Scope                     | Key                             | Value                                                            |
| ------------------------- | ------------------------------- | ---------------------------------------------------------------- |
| `workspace:<id>:meetings` | meeting id                      | `TeamMeeting`: details, participant staff ids and ordered agenda |
| `workspace:<id>:replays`  | sha256(userId, Idempotency-Key) | `{ fingerprint, reference }`                                     |

`tenantId` is the trusted request tenant. Every write runs in one Prisma
transaction that first takes a per-workspace advisory lock
(`pg_advisory_xact_lock` on `["team-meetings", tenantId, workspaceId]`). The
record, the audit row and the replay row commit or roll back together. A
command that validates staff then takes the People lock, in that order.

Linked procedures and documents are read through connections of their own, so
they are never read inside that transaction: whether a link may be added is
checked before it starts, and the titles in the response are read after it
commits. Otherwise a command could hold the workspace lock while it waits for a
connection that the commands queued behind it are using.

A workspace keeps at most 2,000 meetings, a meeting at most 50 participants and
50 agenda items (`TEAM_MEETINGS_LIMITS`). List reads the workspace's meetings
and filters in memory.

## Access

Every endpoint needs trusted tenant, workspace and user context, the
`team-meetings` and `people` apps enabled for the tenant, and the
`meetings.participate` permission. `meetings.manage` is additive and
is marked as sensitive in the role editor.

- **Read.** A meeting is readable by its participants and by holders of
  `manage`. A participant is the staff profile linked to the signed-in account.
  Everyone else receives `404 TeamMeetings:MEETING_NOT_FOUND`, the same answer
  as for a meeting that does not exist, in another workspace or another tenant.
- **Create.** A person organizes their own meetings. Only a manager can create
  a meeting for another organizer. An account without a staff profile and
  without `manage` cannot create one.
- **Edit.** The organizer and managers change the details, the participants and
  the agenda, and can copy the meeting. Only a manager can name another
  organizer.
- **Suggest.** Any participant can add an agenda item. It is stored as
  `PROPOSED` until the organizer accepts it; its author can still change or
  withdraw it until then.

Menu visibility is not relied on.

## Rules

- **Participants.** The organizer and the participants are chosen from active
  staff profiles of the workspace. The organizer always attends. A profile
  archived later stays on the meetings it already attends and is shown as
  archived; it cannot be added to another one or take a meeting over.
- **Agenda items.** Each has a title, an optional owner, optional notes, an
  optional link and a finished flag. The owner must attend the meeting; when a
  participant is removed, the items they led lose their owner. Only an accepted
  item can be marked as finished.
- **Links.** An item can point at one Knowledge procedure or one document. Only
  `{ kind, id }` is stored; the contract rejects any other field. The link is
  accepted only if the person adding it may open the target. On read, each
  reader sees the target's title if they may open it, and otherwise only that a
  procedure or document is linked. A link that is kept unchanged is not checked
  again on edit. A reader who may not open the target never receives its id, so
  an update may leave `link` out to keep the stored link; `null` removes it.
  While the owning app cannot answer, its links are shown the same way.
- **Documents.** The rule is the one the Documents endpoints apply: the reader
  holds `documents.read` and Documents returns the document for the tenant.
  Documents has no per-workspace or per-person read check, and never returns
  personnel, equipment, finance and other restricted files on this path.
- **Versions.** Every change increments `version`. Commands that change
  existing content carry the expected version; a mismatch returns
  `409 TeamMeetings:STALE_VERSION` and nothing is overwritten. Adding an item
  is append-only and carries no version, so two people can add at once. A
  command that changes nothing spends no version and writes no audit row.
- **Copy.** Copying starts the next meeting with the same organizer,
  participants and length, every item that is not finished, and
  `previousMeetingId` set to the source. The source is unchanged. Archived
  staff are left out, and items they led lose their owner. If the organizer is
  archived, the manager who copies the meeting organizes the next one; a
  manager without a staff profile gets `TeamMeetings:STAFF_UNAVAILABLE`.
- **Previous meeting.** A response names the previous meeting only while it
  exists and the reader may open it; otherwise `previousMeetingId` is `null`.
- **Idempotency.** Every command requires an `Idempotency-Key`. A retry with
  the same key and input is not executed again and returns the meeting as it is
  now. Reusing the key with different input returns
  `409 TeamMeetings:IDEMPOTENCY_KEY_REUSED`.

## HTTP API

All routes are under `/team-meetings` and return private, non-cacheable
responses. Wire types are in `@corely/contracts` (`team-meetings/`).

| Method and path                          | Purpose                              |
| ---------------------------------------- | ------------------------------------ |
| `GET /`                                  | List readable meetings (`q`, `when`) |
| `POST /`                                 | Create a meeting                     |
| `GET /staff-options`                     | Active staff for the pickers         |
| `GET /:meetingId`                        | Meeting with participants and agenda |
| `PATCH /:meetingId`                      | Change details and participants      |
| `POST /:meetingId/copy`                  | Start the next meeting               |
| `POST /:meetingId/agenda`                | Add or suggest an item               |
| `PUT /:meetingId/agenda/order`           | Reorder the agenda                   |
| `PATCH /:meetingId/agenda/:itemId`       | Change an item, mark it finished     |
| `POST /:meetingId/agenda/:itemId/accept` | Accept a suggestion                  |
| `DELETE /:meetingId/agenda/:itemId`      | Remove an item                       |

## Backoffice pages

`packages/web-features/src/modules/team-meetings` holds the pages, routed by
`apps/web` at `/team-meetings` (list), `/team-meetings/new` and
`/team-meetings/:meetingId`. The copy is in English, German and Vietnamese.

- The list separates upcoming, past and all meetings and searches by title.
- The detail page edits the meeting, its participants and the agenda, and
  starts the next meeting as a copy.
- A procedure is linked by pasting its address or id, a document by its id.
  There is no picker, as in Tasks and Requests.
- An item whose linked record the reader may not open can be marked as done
  and removed, but not edited in the form.
- After a conflict the page offers Reload. It loads the current meeting and keeps
  what the person had typed; people added or removed by both sides are combined.
- Fields cannot be changed while they are being saved.

## Tests

- `meeting.spec.ts` covers the domain rules.
- `agenda-links.spec.ts` covers the Knowledge and Documents link checks.
- `team-meetings.int.test.ts` runs the HTTP adapter, use case and `ext.kv`
  adapter against a disposable database. It needs
  `TEAM_MEETINGS_TEST_DATABASE_URL` naming a database `team_meetings_test_*`
  with the checked-in migrations applied, and is skipped otherwise.
- `meeting-list.spec.tsx`, `meeting-detail.spec.tsx` and
  `team-meetings-client.spec.ts` in the web module cover the list, create and
  detail pages with a mocked client.
- `apps/e2e/tests/team-meetings/meeting-record.e2e.spec.ts` drives the pages
  in a browser against a running API and database
  (`playwright.team-meetings.config.ts`). It is not part of the default
  Playwright run.
- `identity/permissions/__tests__/permission-catalog.spec.ts` validates the
  permission catalog the API starts with.

## Known limits

- Demand is not validated. There is no pilot or rollout decision.
- Documents are linked by identifier. There is no document picker, and the
  Documents read rule is tenant-wide.
- A meeting has no calendar entry, invitation or reminder.
- Text search covers meeting titles only.
