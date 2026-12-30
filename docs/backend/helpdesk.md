# Helpdesk

Corely Helpdesk lets employees raise an IT support ticket and lets one support team work
a shared queue. It is delivered under [EP-HELPDESK / #294](https://github.com/Corely-AI/corely/issues/294)
with children [#349](https://github.com/Corely-AI/corely/issues/349),
[#350](https://github.com/Corely-AI/corely/issues/350),
[#351](https://github.com/Corely-AI/corely/issues/351) and
[#352](https://github.com/Corely-AI/corely/issues/352).

**Status:** implemented under a bounded maintainer exception, disabled by default.
The internal IT queue is independent of the [customer support queue](#customer-support-queue).
Demand is not validated and no pilot ticket volume was measured. See the
[promotion criteria](../products/corely/p2-promotion-criteria.md#ep-helpdesk--294) and
the [function decision](../tasks/349-helpdesk-support-function-intake.md).

## Scope

- One support function: **IT**. HR and facilities are out of scope.
- Employee intake, the requester's own tickets, an agent queue, requester-visible
  replies, internal notes, one response target, a queue report and reviewable reply
  drafts from published Knowledge.
- This section covers internal IT. Service requests in Issues (`/issues/requests`),
  Tasks and operational Requests keep their own workflows.

## Ownership and reuse

| Need                       | Owner reused                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| Ticket, messages, history  | Issues tables `crm.Issue`, `crm.IssueComment`, `crm.IssueActivity`, `crm.IssueAttachment`        |
| Attachments                | Documents `SupportTicketDocuments` (private files), ids in the Issues attachment repository      |
| Permissions and enablement | Identity `GetWorkspacePermissionsUseCase`, Platform `TenantEntitlementService`                   |
| Notifications              | Notifications `PublishNotificationUseCase` behind the `SUPPORT_NOTIFIER` port                    |
| Delayed reminder           | Transactional outbox with `availableAt`, handled by the API-hosted background runtime            |
| Linked task or request     | Tasks `EmployeeTasksUseCase.authorizeVisibleTask`, Requests `OperationalRequestsUseCase.canRead` |
| Cited passages             | Knowledge `PUBLISHED_PROCEDURES` and the existing `AnswerKnowledgeQuestionUseCase`               |
| Settings and link storage  | `ext.kv` (`moduleId issues`, scope `workspace:<id>:helpdesk`) and `ext.entity_link`              |

The code lives in `services/api/src/modules/issues` (`application/support`,
`domain/support-ticket.rules.ts`, `http/support-tickets.controller.ts`). The app
manifest `helpdesk.manifest.ts` adds only the app switch, permissions and menu entries.
The reply draft lives in `ai-copilot` and reads tickets through `issues/public`.

A support ticket is an `Issue` row with a non-null `supportCategory` and a workspace.
The existing Issues repository filters these rows out of every read, so a support ticket
never appears in `/issues`, and an Issues record can never be opened through Helpdesk.

### Storage change

Migration `20261212090000_helpdesk_support_tickets` is additive:

- `crm.Issue`: `supportCategory`, `supportClockStartedAt`, `supportResponseDueAt`,
  `supportRespondedAt` (all nullable) and `version` (default 0), plus an index on
  `(tenantId, workspaceId, supportCategory, status)`.
- `crm.IssueComment`: `visibility` (default `INTERNAL`). Every existing comment was
  already an operator-only note, so the default keeps that meaning.

Rollback to a build without Helpdesk isolation requires a verified backup and a
maintainer-approved removal of the live Helpdesk tickets and their private document
records before restoring that build. Confirm that no tickets with `supportCategory`
or Helpdesk document records remain. Keep the additive migration in place during the
application rollback.

## Access

| Permission              | Default grant                        | Allows                                                                                |
| ----------------------- | ------------------------------------ | ------------------------------------------------------------------------------------- |
| `helpdesk.own.read`     | Owner, Admin, Staff, Read-only       | Read own tickets and their requester-visible replies                                  |
| `helpdesk.own.submit`   | Owner, Admin, Staff                  | Submit a ticket, reply to an own open ticket, reopen an own resolved or closed ticket |
| `helpdesk.queue.manage` | Owner, Admin only (marked sensitive) | Read every ticket, internal notes, assign, prioritize, change status, links, report   |

Default grants apply to newly seeded roles. Existing stored role grants are not
backfilled; an administrator grants the keys in role settings.

Every request requires a trusted tenant, workspace and user from the request context,
the `helpdesk` app enabled for the tenant, and the permission for the action.
Permissions are read again on each request and again inside each write transaction, so
a revoked grant stops access on the next call. Menu visibility is not relied upon.
Requests for a ticket outside the caller's workspace, or for another employee's ticket
without queue permission, answer 404.

## Tickets

Intake (`POST /support/tickets`) accepts a category (`ACCESS`, `HARDWARE`, `SOFTWARE`,
`NETWORK`, `OTHER`), a title, a description and an idempotency key. Requester, tenant and workspace are taken from the context;
unknown body fields are rejected. The ticket id is derived from tenant, workspace,
requester and key, so a retry returns the same ticket without a second event or audit
entry.

Lifecycle:

```text
NEW ──────────► IN_PROGRESS ◄──► WAITING
 │                  │               │
 └──────────────────┴───────────────┴──► RESOLVED ──► CLOSED
                                             │           │
REOPENED ◄───────────────────────────────────┴───────────┘
REOPENED ──► IN_PROGRESS | WAITING | RESOLVED
```

`TRIAGED` from Issues is not used. Agents make every transition. A requester can only
reopen their own resolved or closed ticket.

Ticket commands (`assign`, `priority`, `status`) carry the ticket `version`. A command
with an old version, or one that loses a concurrent write, answers 409
`Helpdesk:STALE_VERSION` and changes nothing. A client retry therefore cannot apply a
change twice; it reloads the ticket instead. An assignee must currently hold
`helpdesk.queue.manage` in the workspace.

### Images

The requester adds up to five PNG or JPEG images of at most 5 MB each to their own open
ticket (`POST /support/tickets/:id/attachments`), normally right after submitting it. A
failed upload never loses the ticket; the ticket page offers the upload again.

- The API checks the file signature and stores the image through Documents as a private
  file that belongs to the ticket. A client cannot attach an existing document by id.
- Document ids start with `support-file-private-`. Generic Documents APIs refuse that
  prefix, so `documents.read` gives no access.
- `GET /support/tickets/:id/attachments/:attachmentId/download` checks ticket access
  and returns a link that expires after two minutes. Until then the link works for
  anyone who has it.
- The upload is keyed, so a retry stores one image. The limit is checked with the ticket
  row locked. Adding an image is recorded in the audit log, not in the ticket history.
- A failed transaction can leave an unreferenced private object in storage.

### What a requester sees

The requester view contains the reference, category, title, description, status,
timestamps, attachments and `REPLY` messages. It never contains priority, assignee,
response target, internal notes, history, links or other people's user ids. Internal
notes are not loaded for a requester at all.

## Replies and internal notes

`POST /support/tickets/:id/messages` stores a message with `visibility`:

- `REPLY` is visible to the requester. An agent's first reply stops the response
  clock and notifies the requester. A requester's reply notifies the assignee and moves
  a `WAITING` ticket to `IN_PROGRESS`. A requester cannot reply to a resolved or closed
  ticket (409 `Helpdesk:TICKET_CLOSED`); they reopen it first.
- `INTERNAL` is visible to agents only. It sends no notification and does not change
  the ticket row, so the requester sees no new timestamp.

The message id is derived from ticket, author and idempotency key. A retried message is
stored and notified once.

Notifications are in-app only. They carry a fixed title and a link to the ticket, never
ticket or message text. Search (`q`) matches the ticket title and description only, so
neither replies nor notes can surface in a result. Audit entries record ids and field
changes, not message text. Helpdesk sends no email.

## Linked records

An agent can reference an existing task or request (`POST`/`DELETE
/support/tickets/:id/links`). Only the target kind and id are stored in
`ext.entity_link`. Adding a link requires that the agent can read the target through
its owner. On every read each link is checked again for the viewer and is returned as
`unavailable` without an id when the owner refuses. Linking never approves a request,
completes a task or copies their content. A ticket holds at most ten links. Assets are
not linkable because no asset register exists yet.

## Response target

There is one clock per ticket: **time to first response**.

- **Start:** submission, and again each time the ticket is reopened.
- **Stop:** the first requester-visible reply by someone other than the requester, or
  resolution, whichever comes first.
- **Target:** `responseTargetHours` (default 24, range 1–720) from workspace settings,
  read when the clock starts. Changing the setting affects later clocks only.
- **Time base:** elapsed time on UTC instants. There is no business calendar.
  Clients display due times in the viewer's timezone.
- **Pause policy:** the clock never pauses. Moving a ticket to `WAITING` or adding an
  internal note does not stop it.

States: `PENDING`, `OVERDUE`, `MET`, `MISSED`. The queue can filter overdue tickets.

When a clock starts, the same transaction enqueues `helpdesk.ticket.response-due` with
`availableAt` set to the due instant. The handler reminds the assignee once and does
nothing when the ticket was answered, resolved or closed, has a newer clock, is
unassigned, the assignee lost queue access, or the app is disabled. The notification
dedupe key `helpdesk.response-due:<ticket>:<clock start>` absorbs repeated delivery.
Unassigned overdue tickets get no notification; they appear under the overdue filter
and in the report.

### Report

`GET /support/report?from&to` returns counts for one workspace: tickets opened (by
category), tickets resolved, how many of the opened tickets were answered within or
after the target or are still waiting, the median first-response time, and a snapshot
of open, overdue and unassigned tickets. Days are UTC calendar days and the period is
at most 366 days. All figures come from ticket records. There are no per-person
figures. The target is an internal aim, not a contractual service level.

Response figures use the latest clock after a reopen. Resolution totals count distinct
tickets with a resolution in the period from their status history. Periods containing
more than 10,000 submissions require a shorter date range.

## Reply drafts from Knowledge

`POST /copilot/support/tickets/:id/draft` (agents only) returns one of:

- `drafted` — one to three verbatim passages from published procedures, with their
  version and review state, and an optional suggested category.
- `insufficient` — no permitted published procedure supports an answer; a person
  must reply.
- `source-changed` — a cited procedure changed during the check; retry.
- `unavailable` — the assistant is disabled or the model failed.

How it stays grounded:

- The model only selects passage numbers (the existing cited-answer flow) and picks a
  category from the fixed list. It writes no reply text. The client builds the draft
  text from the quoted passages.
- Only the ticket title and description are sent to Knowledge search and the model.
  Replies and internal notes are never read by this flow.
- A passage is dropped unless the requester may read that procedure too. Before sending
  a draft, Helpdesk verifies that the agent and requester can still read every cited
  version. When a source changes, the agent can clear the reply and generate a new draft.
- Nothing is posted. The agent edits the draft and sends it through the normal message
  command. The reply's audit entry records `draftOutcome` (`USED` or `EDITED`), so a
  review can count drafts kept or corrected instead of chat volume.
- With the assistant unavailable, every manual path works unchanged.

## Not included

- HR, facilities or multiple queues; categories are fixed.
- Email intake or email notifications.
- Business-hours calendars, escalation chains, resolution-time targets, or contractual
  service levels.
- Asset links, ticket merging, canned responses, satisfaction surveys.
- Images on replies, images added by agents, and file types other than PNG and JPEG.

## Customer support queue

Issue [#987](https://github.com/Corely-AI/corely/issues/987) adds a separate
Backoffice queue at `/support/customers` for customer questions. It uses the same
Issues-owned ticket repository and private Documents adapter. The Helpdesk app
must be enabled for the tenant, and each workspace opts in independently.
Workspace owners and admins can access customer support settings from Workspace
Settings. They can set the first-response target and designate reviewers. The
sidebar and command palette show the customer queue when it is enabled in the
active workspace and the user has permission to work it.

Role settings expose two independent grants. `helpdesk.customer.manage` lets an
operator access and work the customer queue. `helpdesk.customer.review` makes an
operator eligible for designation as a reviewer. Designation needs both grants
and current workspace access. Future review commands must check designation and
both grants again on execution. Existing roles do not receive new grants
automatically. Neither grant supplies access to the IT queue.

Authorized operators can log a question with the customer's email and optional
name, assign the conversation to an eligible workspace operator, set its priority,
add private notes, and move it through new, in progress, waiting for customer,
resolved and reopened. Logging records the initial question. It does not create
an authenticated requester. Ticket searches match subject and question only.
The customer contact and private notes appear only on authorized customer
details, and downloads validate the same scope before issuing a short-lived URL.
There is no customer-facing route or external reply command in this slice.

Each command rechecks access inside its transaction. Assignment, status,
priority and note changes check the current ticket version. Notes are private
and do not stop the first-response clock. An exact retry of a manual log or note
returns the existing result. Changes, history, audit and relevant outbox intents
commit together. The due reminder goes to the current assignee while a
conversation remains open and unanswered. It contains a fixed title and private
link. Resolving a conversation makes its reminder obsolete without fabricating a
response. Reopening starts a new response clock. Review decisions will be separate
from the customer conversation lifecycle.

### Storage and rollback

Migration `20261230145400_customer_helpdesk_queue` adds nullable
`supportKind`, `supportChannel`, `supportContactEmail` and
`supportContactName` columns to `crm.Issue`, a shape check and a queue index.
Existing tickets keep `supportKind = NULL` and continue to belong to IT.
Customer records have `supportKind = CUSTOMER` and no employee requester. Generic
Issues omit all Helpdesk rows as before. Workspace settings use the existing
`ext.kv` Helpdesk workspace scope with the key `customer-settings`.

Turn off the customer queue in the affected workspace to withdraw customer
access without deleting or reclassifying records. Keep the additive migration
and records in place. A pre-#987 build treats every Helpdesk row as IT. If an
application rollback must go that far, disable the entire Helpdesk entitlement
for every affected tenant before switching builds, stop customer intake, and
quiesce pending customer response reminders. Verify denial for IT and customer
list, detail and download routes against the rollback candidate with retained
records. Keep the entitlement disabled until a build with queue isolation is
restored and verified. If access isolation cannot be guaranteed, stop the
rollback and use a build with the isolation fix intact.

## Tests

- `services/api/src/modules/issues/__tests__/support-*.spec.ts` — rules, intake and
  privacy, images, queue and notes, response target, reminders and report.
- `services/api/src/modules/issues/__tests__/support-tickets.int.test.ts` — the Prisma
  adapter on a disposable local database (`HELPDESK_TEST_DATABASE_URL`, name
  `helpdesk_test_*`), including the Issues regression.
- `services/api/src/modules/ai-copilot/__tests__/draft-support-reply.spec.ts` —
  grounded, unsupported, leakage, access and assistant-off cases.
