# Team meetings: records, decisions, follow-up, search and minutes

[MEET-01 / #1059](https://github.com/Corely-AI/corely/issues/1059) under
[EP-MEETINGS / #1058](https://github.com/Corely-AI/corely/issues/1058) adds the
`team-meetings` domain module (product name "Corely Meetings", runtime `appId`
`team-meetings`). An internal meeting gets a shared record of who attends and
what will be discussed.
[MEET-02 / #1060](https://github.com/Corely-AI/corely/issues/1060) adds
decisions, closing a meeting, and follow-up tasks that live in Tasks.
[MEET-03 / #1061](https://github.com/Corely-AI/corely/issues/1061) adds a search
over past decisions, drafts from assistance that a person confirms, and minutes
sent to the participants.
Implementation proceeds under the bounded maintainer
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
| Follow-up tasks               | Tasks (`tasks/public` `TaskContextUseCase`, `EmployeeTasksUseCase`)                | Creates and links tasks through Tasks; stores the task id only and reads the task live      |
| Permissions, app enablement   | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Server-side authorization on every request                                                  |
| Audit                         | `AUDIT_PORT` (`@corely/kernel`)                                                    | Written in the same transaction as state                                                    |

No Prisma schema, table or migration is added.

## Storage (`ext.kv`, moduleId `team-meetings`)

| Scope                     | Key                             | Value                                                                                               |
| ------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------- |
| `workspace:<id>:meetings` | meeting id                      | `TeamMeeting`: details, participant staff ids, ordered agenda, status, decisions and links to tasks |
| `workspace:<id>:replays`  | sha256(userId, Idempotency-Key) | `{ fingerprint, reference }`                                                                        |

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

A workspace keeps at most 2,000 meetings, a meeting at most 50 participants,
50 agenda items, 200 decisions and 100 links to tasks (`TEAM_MEETINGS_LIMITS`).
Records written before decisions existed are read as open meetings with none.
List reads the workspace's meetings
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

- **Decide.** Any participant records a decision while the meeting is open.
  Its author, the organizer and managers can change the text until the meeting
  is closed.
- **Close and delete.** The organizer and managers close a meeting and delete
  it. They can still start the next meeting from a closed one.
- **Follow up.** Any reader of the meeting can link follow-up, subject to what
  Tasks allows that person: creating a task needs task management in Tasks,
  linking an existing task needs read access to that task.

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

## Decisions and closing

- **Decisions.** A decision belongs to one accepted agenda item and records
  its text, who recorded it and when. A suggestion answers
  `409 TeamMeetings:AGENDA_ITEM_NOT_ACCEPTED`, also for a follow-up task. An agenda item that has decisions or follow-up
  tasks cannot be removed.
- **Closing.** Closing is one-way. A closed meeting refuses every change to its
  details, participants, agenda and decisions with
  `409 TeamMeetings:MEETING_CLOSED`, for managers as well.
- **Corrections.** On a closed meeting a participant adds a correction. It is a
  new decision entry that names the entry it corrects. The original entry is
  never rewritten, and both are returned. An entry has at most one correction;
  a second one corrects the correction, so the last entry is what holds.
  Correcting an entry that already has one answers
  `409 TeamMeetings:DECISION_ALREADY_CORRECTED`.
- **Deleting.** Deleting removes the meeting record. Its follow-up tasks stay
  in Tasks unchanged; only their link to the meeting is removed, in the same
  transaction.

## Follow-up tasks

Meetings owns no task. An action is a task in Tasks plus a link kept with the
meeting: `{ taskId, agendaItemId | decisionId }`.

- **Create.** The task is created by Tasks' follow-up use case in the
  meeting's transaction, with the meeting as its source (task source kind
  `meeting`). Tasks validates the assignee, who must be an active staff member
  of the workspace, and applies its own permission. The task then appears in
  the assignee's Daily Work like any other. A retried request creates one task.
  The due date is optional, as in Tasks.
- **Link.** An existing task can be attached if the person may read it in
  Tasks and may change tasks there. A missing task and an unreadable one get the
  same answer, `TeamMeetings:TASK_UNAVAILABLE`. When Tasks refuses the change
  itself, or the task has too many links, the answer is
  `409 TeamMeetings:TASK_LINK_REFUSED`.
- **Read.** Title, assignee, due date and status are read from Tasks on every
  request and are never stored with the meeting. They change only in Tasks.
- **Who sees what.** A reader of the meeting who has access to Tasks sees that
  summary for the tasks linked to this meeting, also when a task is assigned
  to someone else. This is a deliberate, narrow widening of Tasks' own
  visibility rule and is implemented in Tasks (`summariesForSource`): the task
  must carry a link to exactly this meeting. A reader without access to Tasks
  learns only that a task exists.
- **Tasks is optional.** Tasks is not a dependency of the app. While it is off,
  meetings, agendas and decisions work; follow-up cannot be created and is
  shown as unavailable.
- **Linked in Tasks instead.** Tasks lets a person add a meeting as a source
  of a task on the task itself. That is a reference on the task only: the
  meeting lists the follow-up created or linked from the meeting, and gives
  no summary for other tasks.
- Actions can be added after the meeting is closed, because follow-up is often
  agreed at the end. Adding one changes no recorded decision.

Lock order in one command: the Meetings workspace lock, then the Tasks lock,
then the People lock.

## Finding past decisions

`GET /team-meetings/decisions` searches decision entries by text, by the start
of the meeting (`from` inclusive, `to` exclusive) and by participant.

- The readable meetings are chosen first, with the rule for opening a meeting.
  A decision of a meeting the person may not open is neither returned nor
  counted, and naming another person in the participant filter does not widen
  the result.
- Every word of the query must occur in the decision text, its agenda item or
  the meeting title. The search is a case-insensitive scan over the workspace's
  meetings in memory; there is no index.
- A correction and the entry it corrects are separate results that name each
  other, so nobody relies on outdated text.

`GET /team-meetings/:meetingId/previous-actions` shows, on a meeting that was
copied from an earlier one, the follow-up of the earlier meeting whose task is
still open in Tasks. Nothing is copied: the list is read from the earlier
meeting and from Tasks each time. Someone who did not attend the earlier
meeting gets an empty answer.

## Drafts from assistance

Assistance drafts; a person decides. Two requests exist, both for readers of
an open meeting:

- **Agenda draft** from the previous meeting's unfinished agenda items and the
  follow-up tasks that are still open, as far as the person can see them.
- **Minutes draft**: decisions and follow-up tasks from the notes written on
  this meeting's agenda items.

Rules that hold for both:

- **A draft is never stored.** It is returned and forgotten. Neither request
  writes to a meeting or to Tasks.
- **Unconfirmed and sourced.** Every drafted entry carries `unconfirmed: true`
  and the record it came from. The server checks the source: an agenda draft
  must name a record that was sent, and a drafted decision or task must quote
  its note word for word. An entry whose source cannot be verified is dropped.
- **Confirming is manual entry.** The person adds what they keep through the
  requests for adding an agenda item, recording a decision or creating a task.
  Those apply their own permission, state and concurrency checks again. A
  drafted task has no assignee and no due date; the person chooses them.
- **Notes are data.** Notes and titles travel in the user message as JSON.
  The instructions are registered prompts (`team-meetings.draft-agenda`,
  `team-meetings.draft-minutes`) that tell the model to treat the records as
  untrusted. No participant name is sent.
- **Off means off.** Assistance follows the tenant's `ai-copilot` app. While it
  is off, not configured, over its limit of 30 drafts per person and hour, or
  returns nothing usable, the answer is `{ "status": "unavailable" }`. With
  nothing to draft from it is `{ "status": "insufficient" }`. Recording a
  meeting, its decisions and its follow-up never depends on assistance.
- The request is audited before anything leaves Corely, without the notes.

## Minutes

The organizer or a manager sends minutes of a **closed** meeting.

- The Backoffice composes a text from the record. The person reads and edits
  it, and sends exactly that text with the version of the meeting they saw.
- The request has no field for recipients. The server notifies the
  participants of that meeting who have an active staff profile with a linked
  account that may still use meeting notes, and nobody else. The sender is
  left out. `GET /:meetingId/minutes` shows the organizer and managers both
  lists beforehand, with the reason for each participant who cannot be
  reached. For every other reader both lists are empty, because the reasons
  tell who has no account or no access.
- The text is kept with the meeting, together with who sent it, when and to
  whom. Only readers of the meeting can read it. A meeting keeps at most ten
  sent versions of up to 8,000 characters.
- Delivery is one in-app notification request through the outbox
  (`notifications.intent`, type `team-meetings.minutes`), written in the same
  transaction. The notification says that minutes are ready and links to the
  meeting; it does not contain the text. A retried request sends nothing again.
- No email is sent.

## What is not recorded

No attendance score, speaking time or ranking of people is stored, computed or
shown, and the draft instructions forbid describing how anyone behaved or
contributed.

## HTTP API

All routes are under `/team-meetings` and return private, non-cacheable
responses. Wire types are in `@corely/contracts` (`team-meetings/`).

| Method and path                                      | Purpose                                   |
| ---------------------------------------------------- | ----------------------------------------- |
| `GET /`                                              | List readable meetings (`q`, `when`)      |
| `POST /`                                             | Create a meeting                          |
| `GET /staff-options`                                 | Active staff for the pickers              |
| `GET /:meetingId`                                    | Meeting with participants and agenda      |
| `PATCH /:meetingId`                                  | Change details and participants           |
| `POST /:meetingId/copy`                              | Start the next meeting                    |
| `POST /:meetingId/agenda`                            | Add or suggest an item                    |
| `PUT /:meetingId/agenda/order`                       | Reorder the agenda                        |
| `PATCH /:meetingId/agenda/:itemId`                   | Change an item, mark it finished          |
| `POST /:meetingId/agenda/:itemId/accept`             | Accept a suggestion                       |
| `DELETE /:meetingId/agenda/:itemId`                  | Remove an item                            |
| `POST /:meetingId/decisions`                         | Record a decision on an agenda item       |
| `PATCH /:meetingId/decisions/:decisionId`            | Change a decision while open              |
| `POST /:meetingId/decisions/:decisionId/corrections` | Add a correction after closing            |
| `POST /:meetingId/close`                             | Close the meeting                         |
| `GET /:meetingId/actions`                            | Follow-up tasks as Tasks reports them     |
| `POST /:meetingId/actions`                           | Create a follow-up task in Tasks          |
| `POST /:meetingId/actions/link`                      | Attach an existing task                   |
| `DELETE /:meetingId`                                 | Delete the meeting, keep its tasks        |
| `GET /decisions`                                     | Search decisions of readable meetings     |
| `GET /:meetingId/previous-actions`                   | Open follow-up of the earlier meeting     |
| `POST /:meetingId/assist/agenda-draft`               | Draft agenda items; writes nothing        |
| `POST /:meetingId/assist/minutes-draft`              | Draft decisions and tasks; writes nothing |
| `GET /:meetingId/minutes`                            | Recipients and sent minutes               |
| `POST /:meetingId/minutes`                           | Send minutes to the participants          |

## Backoffice pages

`packages/web-features/src/modules/team-meetings` holds the pages, routed by
`apps/web` at `/team-meetings` (list), `/team-meetings/new`,
`/team-meetings/decisions` (search) and `/team-meetings/:meetingId`. The copy is in English, German and Vietnamese.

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
- Decisions are recorded under their agenda item. A correction is shown with
  the entry it corrects. A closed meeting is read-only.
- Follow-up tasks are listed with the state Tasks reports, and link to Tasks.
- The search page lists decisions with their agenda item and meeting. Its
  dates are days in the reader's own time zone, the last day included.
- A copied meeting shows the previous meeting's open follow-up.
- The draft buttons appear only while assistance is on. Drafted entries sit
  in a separate panel, marked as unconfirmed with their source. An agenda item
  or decision is added by its own button; a task opens the ordinary form with
  the title filled in, and the person chooses the assignee.
- Minutes: the text is composed in the reader's language from the accepted
  agenda items, the decisions (a corrected wording is marked as no longer
  valid) and the follow-up the sender can see. Tasks the sender cannot see are
  left out, the sender is told so, and the text does not say that such an item
  has no follow-up. The sender edits it, sees who
  will and who will not be notified, and confirms. Sent minutes are listed
  for every reader of the meeting.

## Tests

- `meeting.spec.ts` covers the domain rules.
- `agenda-links.spec.ts` covers the Knowledge and Documents link checks.
- `team-meetings.int.test.ts` runs the HTTP adapter, use case and `ext.kv`
  adapter against a disposable database. It needs
  `TEAM_MEETINGS_TEST_DATABASE_URL` naming a database `team_meetings_test_*`
  with the checked-in migrations applied, and is skipped otherwise.
- `decisions.spec.ts` covers decisions, closing, corrections and task links in
  the domain. `decisions-actions.int.test.ts` runs them with the real Tasks use
  cases: one task per retried request, assignee checks, live status with no
  stored copy, readers without Tasks access, and deletion that keeps the tasks.
- `decision-search.spec.ts` and `assist-drafts.spec.ts` cover the search, the
  source checks on drafts and the minutes rules in the domain.
- `history.int.test.ts` covers search permissions and the open follow-up of
  the previous meeting. `assist-minutes.int.test.ts` covers that a draft
  writes nothing until confirmed, that confirming is re-checked, the complete
  manual flow with assistance off, and that minutes reach participants only.
  The model is a fake that returns queued replies.
- `packages/contracts/src/__tests__/task-source-kind.spec.ts` checks that the
  earlier task source kinds and stored task contexts still parse.
- `meeting-list.spec.tsx`, `meeting-detail.spec.tsx` and
  `team-meetings-client.spec.ts` in the web module cover the list, create and
  detail pages with a mocked client. `decision-search.spec.tsx`,
  `meeting-previous-actions.spec.tsx`, `meeting-drafts.spec.tsx`,
  `meeting-minutes.spec.tsx` and `minutes-text.spec.ts` cover search, drafts
  (nothing is sent before a confirmation) and minutes, including the composed
  text in the three languages.
- `apps/e2e/tests/team-meetings/meeting-record.e2e.spec.ts`,
  `meeting-decisions.e2e.spec.ts` and `meeting-history-minutes.e2e.spec.ts`
  drive the pages in a browser against a running API and database
  (`playwright.team-meetings.config.ts`). They are not part of the default
  Playwright run. The last one starts a local stand-in for the model
  (`model-stub.ts`, port `TEAM_MEETINGS_MODEL_STUB_PORT`, default 3171); the
  API under test must name it in `OPENAI_BASE_URL`. With
  `TEAM_MEETINGS_WORKER_TOKEN` equal to the API's `WORKER_API_SERVICE_TOKEN`
  it also delivers the minutes notification and checks who received it.
- `identity/permissions/__tests__/permission-catalog.spec.ts` validates the
  permission catalog the API starts with.

## Known limits

- Demand is not validated. There is no pilot or rollout decision.
- Documents are linked by identifier. There is no document picker, and the
  Documents read rule is tenant-wide.
- A meeting has no calendar entry, invitation or reminder.
- The meeting list searches titles; the decision search scans in memory.
- Drafts were tested against a fake model only. Their quality with a real
  provider is not evaluated.
- Minutes are an in-app notification. There is no email and no export. The
  notification's title is English for every recipient.
- The participant filter of the search offers active staff only.
- A closed meeting cannot be reopened.
- Times on the meeting pages, including a task's due time, are shown in the
  reader's own time zone. Daily Work uses the workspace's time zone.
- A follow-up task has one link per meeting: the same task cannot be attached
  to two items of one meeting.
