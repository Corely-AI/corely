# Learning: training paths and completion records

[LEARN-01 / #1055](https://github.com/Corely-AI/corely/issues/1055),
[LEARN-02 / #1056](https://github.com/Corely-AI/corely/issues/1056) and
[LEARN-03 / #1057](https://github.com/Corely-AI/corely/issues/1057) under
[EP-LEARNING / #1054](https://github.com/Corely-AI/corely/issues/1054) add the
`learning` domain module (product app "Corely Learning", runtime `appId`
`learning`). A training path is an ordered list of steps. Each step points at a
procedure published in Knowledge or at an approved web link. A path is assigned
to staff, and each person's record states which steps were marked as done, by
whom and when. An overview shows who is outstanding, and a training owner can
ask for a step again after its procedure was republished. Implementation
proceeds under a bounded maintainer exception recorded in the
[Learning decision](../products/corely/learning.md). Customer demand is **not
validated** and the app ships `defaultEnabled: false`.

A path is **not** a course, a class, a test or a copy of a procedure. The
module holds no content, score, grade or competence rating, and the create and
update contracts reject unknown fields. A completion is an attestation: a
person's statement that a step was done. It is not a test result, and nothing
in the module decides anything about a person.

## Ownership and references

| Concern                     | Owner                                                                              | How Learning uses it                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Training paths and steps    | Learning, `ext.kv` (moduleId `learning`)                                           | Owned here                                                                                      |
| Assignments and completions | Learning, `ext.kv` (moduleId `learning`)                                           | Owned here. One record per path and staff member                                                |
| Staff profiles, reporting   | People (`people/public` `StaffOperationsLookup`)                                   | A record stores `staffId` only. Names, the account link and direct reports are read per request |
| Follow-up tasks             | Tasks (`tasks/public` `TaskContextUseCase.createFollowUp`)                         | Tasks owns the task. Learning keeps its id and the follow-up state                              |
| Procedures and their text   | Knowledge (`knowledge/public` `PUBLISHED_PROCEDURE_CATALOG`)                       | A step stores `procedureId` only. Title and published version are read with the reader's access |
| Owner names                 | Identity (`USER_REPOSITORY_TOKEN`)                                                 | Display name of the path owner                                                                  |
| Permissions, app enablement | Identity (`GetWorkspacePermissionsUseCase`), Platform (`TenantEntitlementService`) | Server-side authorization on every request                                                      |
| Audit                       | `AUDIT_PORT` (`@corely/kernel`)                                                    | Written in the same transaction as state                                                        |

No Prisma schema, table or migration is added. Storage follows the
[persistence strategy](../architecture/DATABASE_PERSISTENCE_STRATEGY.md) for
small modules. One outbox event type is emitted, `learning.assignment.due`,
and handled by `TrainingAssignmentDueHandler` in the API-hosted outbox runner.

### Change to the assistant

`ai-copilot` registers two read-only Learning tools through
`learning/public` (`buildLearningTools`), and `AiCopilotModule` imports
`LearningAssignmentsModule` for them. See [Assistant tools](#assistant-tools).

### Change to Knowledge

Knowledge gains a public port, `PublishedProcedureCatalog`, with
`searchPublished(query, ctx)` and `summarizePublished(ids, ctx, tx?)`. Both
return a procedure's id, title and published version only for procedures that
are published, not archived and readable by the caller. A caller without
Knowledge access gets an empty result from `summarizePublished`. No Knowledge
record, route or rule changes.

### Changes to People and Tasks

People's `StaffOperationsLookup` gains `reportsOf(scope, managerStaffId)`. It
returns id, display name and archive date of current staff whose profile names
that manager. Direct reports only.

Tasks gains the source kind `training` (`TaskSourceKindSchema`). Its id is an
assignment id. Tasks asks Learning's `TrainingSourceAccess` on every read
whether the reader may open that record, as it does for bookings, requests,
procedures and equipment. `TasksModule` imports `LearningModule` for this, so
the commands that call Tasks live in a second module,
`LearningAssignmentsModule`.

## Storage (`ext.kv`, moduleId `learning`)

| Scope                              | Key                                     | Value                                                                                                   |
| ---------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `workspace:<id>:paths`             | path id                                 | `TrainingPath` (name, description, owner, status, steps, `version`)                                     |
| `workspace:<id>:assignments`       | assignment id                           | `TrainingAssignment` (path, staff, due date, reviewer, completions, confirmation, follow-up, `version`) |
|                                    |                                         | plus `earlierCompletions` and `reattestation` since #1057. Older rows read as empty and `null`          |
| `workspace:<id>:assignment-claims` | hash of path id and staff id            | the assignment id. Insert-only, so a second record for the pair cannot be stored                        |
| `workspace:<id>:replays`           | hash of acting user and idempotency key | request fingerprint and the ids of the records the command returned                                     |

Every write takes a transaction-scoped advisory lock for the tenant and
workspace, so versions, the path limit and replays are checked under one
writer.

## Rules

- A path is `draft`, `published` or `archived`. Publishing needs at least one
  step. Archiving is final: an archived path is kept and cannot be changed,
  published or restored.
- A step keeps its id for the life of the path. Its target cannot change under
  the same id. Only a link's title may be edited. To point elsewhere, remove
  the step and add a new one. #1056 relies on this to tie a completion to one
  target.
- A path cannot contain the same procedure or the same link twice.
- A procedure can be added only when it is published and the acting training
  owner can read it in Knowledge. Publishing a path checks every procedure step
  again.
- A link must be `http` or `https` and carry no credentials.
- The creator owns the path. Ownership stays where it is or moves to the
  training owner who is making the change. Learning lists no members.
- Limits: 500 paths per workspace, 40 steps per path.
- Every command needs an `Idempotency-Key`. A repeated command returns the
  first result. The same key with different input is refused. Updates carry the
  `version` they were based on.

### Assignments and completion

- A published path is assigned to current staff profiles. There is one record
  per path and person. Assigning again returns the existing record unchanged
  and reports it as already assigned. A draft or archived path, an unknown
  profile and an archived profile are refused.
- A step is attested by the assigned person, or by a training owner on their
  behalf. The record stores the acting account, the time and, for a procedure
  step, the version that was published at that moment. The person attesting
  must be able to open the procedure. The request carries the version that was
  on their screen (`procedureVersion`, `null` for a link). If the procedure was
  published again since, it is refused with `PROCEDURE_VERSION_CHANGED`, so a
  record never names a version the person did not see. Attesting the same step
  again changes nothing. An attestation cannot be taken back.
- A path can name one reviewer, a current staff profile. The reviewer is copied
  to the assignment when it is made. Changing the path's reviewer later does
  not change existing assignments.
- Without a reviewer the record is completed when the last step is attested.
  With a reviewer it waits until the reviewer or a training owner confirms.
  Nobody confirms their own training: not when they are the named reviewer, and
  not when they are a training owner. Another training owner then confirms. A
  manager cannot confirm either. The reviewer must hold `learning.paths.read`.
- `completedAt` is set once and stays. Steps added to the path later do not
  reopen a completed record. A completion for a step that left the path is
  kept but no longer counted. When a path edit removes the last step a person
  had outstanding, the same edit stores their completion.
- A training owner can withdraw open training. Completions are kept. Assigning
  the path again reopens the same record with the new due date and the path's
  current reviewer. A completed record cannot be withdrawn.
- Training is overdue when its due date has passed, it is neither completed nor
  withdrawn and its path is still published. An archived path leaves "open".
- Limits: 5000 assignments per workspace, 50 staff per assign command.

### Overview

The overview covers published paths and current staff. Each record falls into
one group:

| Group        | Record                                                                 |
| ------------ | ---------------------------------------------------------------------- |
| `completed`  | Completed                                                              |
| `overdue`    | Not completed, and the due date has passed                             |
| `inProgress` | Everything else that is assigned, including "waiting for confirmation" |

Withdrawn records are left out. A training owner sees every published path and
every current staff member. A manager with `learning.records.read` sees direct
reports, and only the paths at least one of them was assigned. A path without
such a record answers 404 for the manager, as do drafts, archived paths and
paths of another workspace. Everyone else gets 403.

### Procedures that were published again

A completion stores the procedure version that was published when the step was
marked as done. When Knowledge publishes the procedure again, that completion
is shown as made on an older version. This is read-time only: nothing is
stored, nothing is reopened and nobody is asked anything. The mark appears only
when the reader can open the procedure in Knowledge.

Asking again is a training owner's decision, per step:

- The request names the published version the owner saw. If Knowledge has
  published another one since, the request is refused with
  `PROCEDURE_VERSION_CHANGED`.
- It applies to current staff whose record is not withdrawn and whose
  completion of that step is on an older version. Completions on the current
  version are left alone.
- The earlier completion moves to the record's history with the time and the
  account that asked. The step is open again. A completed record is open
  again, its completion date is kept in `reattestation.completedBefore`, and a
  reviewer's confirmation has to be given again.
- An optional due date replaces the record's due date. Without one, a record
  that was completed gets no due date and an open record keeps its own.
- One request changes at most 200 records and reports how many are left. The
  records are stored in one statement, and follow-up tasks are left to the
  outbox, so a full batch fits into one transaction.
  Repeating the request takes the next ones.
- Attesting the step again works as before and records the new version. The
  history stays on the record.

### Staff who have left

An archived staff profile keeps its records. They stay readable under Training
records, marked as no longer on staff, with `completed`, `withdrawn` and `all`
filters. They are left out of the overview, of its counts and export, of the
`open`, `overdue` and `awaitingConfirmation` filters, of a reviewer's queue and
of re-attestation. They are never overdue, and a due follow-up is settled as
`none` instead of creating a task. The path overview states how many such
records exist.

### Export

`GET /learning/overview/csv` returns the overview rows the reader may see, for
every published path or for one (`pathId`). Columns: path, person, group,
status, steps done and total, due date, assigned and completed time, steps
done on an older version, when re-attestation was asked and the reviewer. Cells
that a spreadsheet would read as a formula are neutralised. Each export writes
`learning.overview.exported` with the row count and scope, and no names.

### Follow-up through Tasks

An assignment with a due date gets one task if the person still has a step to
do. Assigning queues `learning.assignment.due`: at once when the due date is
today or earlier, otherwise for 06:00 UTC on the due date. The assign command
never creates tasks itself. Tasks checks access and the staff list for each
one, which took too long for a group in one transaction.

Delivery acts as the account that assigned the training. It checks again that
this account may still assign training and create tasks, and that the record is
still open on a published path. The task is created through Tasks with the
assigned person as owner, the due date, the source `training:<assignment id>`
and a Tasks idempotency key made of the assignment id, the due date and the time
of assignment. Its title names neither the path nor the person. Reopened
training with another due date gets a task of its own. With the same due date
the existing task stands.

A re-attestation request resets the follow-up when it reopens a completed
record, sets a new due date or finds it blocked, and queues it again. Delivery
then acts as the training owner who asked, since whoever assigned the training
may have left. The Tasks key also contains the request time, so a new task is
created although the first one exists.

| Follow-up state | Meaning                                                                 |
| --------------- | ----------------------------------------------------------------------- |
| `none`          | No due date, or nothing was left for the person to do before it was due |
| `scheduled`     | The event is queued for the due date                                    |
| `created`       | Tasks holds the task. Its id is shown only to readers who can see it    |
| `blocked`       | Tasks refused, or the assigner lost the needed permissions              |

A repeated or stale delivery finds the state already settled and does nothing.
Completing or withdrawing training does not close a task that already exists.
Tasks owns it.

### Who sees a record

| Reader                                           | Sees                              |
| ------------------------------------------------ | --------------------------------- |
| Training owner (`paths.read` + `records.manage`) | Every record of the workspace     |
| Staff member (`own.read`, linked profile)        | Their own records                 |
| Manager (`records.read`, linked profile)         | Records of current direct reports |
| Named reviewer (`paths.read`, linked profile)    | The records they are named on     |

Everyone else gets 404 for a record, as does any reader in another workspace
or tenant. A command on a visible record the reader may not change answers 403.

## Assistant tools

Both tools read only. They need the assistant to be enabled and the caller's
own permissions, and they change nothing and send nothing.

| Tool                         | Needs                           | Returns                                                                                                                                                |
| ---------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `learning_suggestProcedures` | `paths.read` + `paths.manage`   | Published procedures the caller can open that match a query and are not in the named path, each with its Knowledge link, and the link to edit the path |
| `learning_prepareReminder`   | `paths.read` + `records.manage` | For one published path: counts per group, the earliest due date and the changed procedures. No names. States that nothing is sent                      |

A suggestion becomes a step only when the training owner adds it in the path
editor. Reminder text is drafted by the assistant from the counts and is the
owner's to send. Learning has no send action. Without the assistant, the path
editor's procedure picker and the overview give the same information.

### What a reader sees

A member with `learning.paths.read` sees published paths only. Drafts and
archived paths answer 404 for them. A procedure step shows its title and
published version only when the reader can open that procedure in Knowledge.
Otherwise the step is marked unavailable and nothing from the procedure is
returned. This also covers a procedure that was archived after the path was
published. The path is not changed by that.

Knowledge does not have to be enabled for Learning to work. Without it,
procedure steps show as unavailable and new ones cannot be added. Links work.

## Permissions

| Key                       | Grants                                                                               | Default roles                         |
| ------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------- |
| `learning.paths.read`     | See published training paths                                                         | Owner, admin, staff, read-only        |
| `learning.paths.manage`   | Build, publish and archive paths, name a reviewer (sensitive)                        | Owner and admin. Grant it explicitly. |
| `learning.own.read`       | See your own assigned training                                                       | Owner, admin, staff, read-only        |
| `learning.own.attest`     | Mark steps of your own training as done                                              | Owner, admin, staff                   |
| `learning.records.read`   | See records of staff who report to you (sensitive)                                   | Owner and admin. Grant it explicitly. |
| `learning.records.manage` | Assign, see every record, attest on behalf, confirm for others, withdraw (sensitive) | Owner and admin. Grant it explicitly. |

`learning.records.manage` works only together with `learning.paths.read`. The
"Training records" and "Training overview" menu items show with either records
permission.

The app must be enabled for the tenant (`app.learning.enabled`). Menu
visibility and route guards are not the authorization; the API checks both on
every request.

## Routes

All routes need an authenticated member and the `X-Workspace-Id` header.

| Route                                                      | Permission                                  | Purpose                                                        |
| ---------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------- |
| `GET /learning/paths`                                      | read                                        | Search, filter by status, page                                 |
| `POST /learning/paths`                                     | manage                                      | Create a draft                                                 |
| `GET /learning/paths/:pathId`                              | read                                        | Path with resolved steps                                       |
| `PATCH /learning/paths/:pathId`                            | manage                                      | Replace name, description, owner and steps                     |
| `POST /learning/paths/:pathId/publish`                     | manage                                      | Publish a draft                                                |
| `POST /learning/paths/:pathId/archive`                     | manage                                      | Archive                                                        |
| `GET /learning/procedure-options`                          | manage                                      | Published procedures the caller can read, by title             |
| `POST /learning/paths/:pathId/reviewer`                    | manage                                      | Name or clear the reviewer                                     |
| `GET /learning/staff-options`                              | manage                                      | Current staff by name, for the reviewer picker                 |
| `GET /learning/my-training`                                | own.read                                    | Own records, and records waiting for the reader's confirmation |
| `GET /learning/assignments`                                | records.manage or records.read              | Records, filtered by status, path and person                   |
| `POST /learning/assignments`                               | records.manage                              | Assign a path to staff                                         |
| `GET /learning/assign-options`                             | records.manage                              | Published paths and current staff                              |
| `GET /learning/assignments/:id`                            | see "Who sees a record"                     | One record with its steps                                      |
| `POST /learning/assignments/:id/steps/:stepId/attest`      | own.attest on own record, or records.manage | Mark a step as done                                            |
| `POST /learning/assignments/:id/confirm`                   | named reviewer or records.manage            | Confirm completion                                             |
| `POST /learning/assignments/:id/withdraw`                  | records.manage                              | Withdraw open training                                         |
| `GET /learning/overview`                                   | records.manage or records.read              | Published paths with counts per group                          |
| `GET /learning/overview/:pathId`                           | records.manage or records.read              | People per group, changed procedures, count of leavers         |
| `GET /learning/overview/csv`                               | records.manage or records.read              | The overview rows as CSV, optionally for one path              |
| `POST /learning/paths/:pathId/steps/:stepId/reattestation` | records.manage                              | Ask for a step again after its procedure was republished       |

Web routes: `/learning/paths`, `/learning/paths/new`,
`/learning/paths/:pathId`, `/learning/paths/:pathId/edit`, `/learning/my`,
`/learning/records`, `/learning/records/assign`,
`/learning/assignments/:assignmentId`, `/learning/overview` and
`/learning/overview/:pathId`.

## Errors

| Code                                 | Status | Meaning                                                    |
| ------------------------------------ | ------ | ---------------------------------------------------------- |
| `Learning:STALE_VERSION`             | 409    | The path changed since it was loaded                       |
| `Learning:IDEMPOTENCY_KEY_REUSED`    | 409    | The key was used with different input                      |
| `Learning:PATH_ARCHIVED`             | 409    | The path is archived                                       |
| `Learning:PATH_NOT_DRAFT`            | 409    | Only a draft can be published                              |
| `Learning:PATH_NEEDS_STEP`           | 400    | A published path needs at least one step                   |
| `Learning:DUPLICATE_STEP`            | 400    | The same procedure or link appears twice                   |
| `Learning:STEP_NOT_FOUND`            | 400    | A step id is not part of this path                         |
| `Learning:STEP_CHANGED`              | 400    | A step's target was changed under the same id              |
| `Learning:PROCEDURE_NOT_PUBLISHED`   | 400    | A procedure is not published or not readable by the owner  |
| `Learning:OWNER_NOT_ALLOWED`         | 400    | Ownership can only stay or move to the acting user         |
| `Learning:PATH_LIMIT_REACHED`        | 400    | The workspace has 500 paths                                |
| `Learning:REVIEWER_NOT_AVAILABLE`    | 400    | The reviewer is not a current staff profile                |
| `Learning:PATH_NOT_PUBLISHED`        | 409    | Only a published path can be assigned                      |
| `Learning:STAFF_NOT_AVAILABLE`       | 400    | A chosen person is not a current staff profile             |
| `Learning:ASSIGNMENT_LIMIT_REACHED`  | 400    | The workspace has 5000 assignments                         |
| `Learning:ASSIGNMENT_WITHDRAWN`      | 409    | The training was withdrawn                                 |
| `Learning:ASSIGNMENT_COMPLETED`      | 409    | A completed record cannot be withdrawn                     |
| `Learning:STEP_UNAVAILABLE`          | 409    | The procedure is not published or the actor cannot open it |
| `Learning:PROCEDURE_VERSION_CHANGED` | 409    | The procedure was published again since it was loaded      |
| `Learning:STEPS_OUTSTANDING`         | 409    | Completion cannot be confirmed before every step is done   |
| `Learning:REVIEW_NOT_REQUIRED`       | 409    | The assignment has no reviewer                             |

## Audit

`learning.path.created`, `learning.path.updated`, `learning.path.published`,
`learning.path.archived` and `learning.path.reviewer-set` on entity type
`TrainingPath`. Metadata holds the workspace id, version, status, step count
and the names of changed fields. It holds no name, description, link or
procedure title.

On entity type `TrainingAssignment`: `learning.assignment.assigned`,
`.reassigned`, `.step-attested`, `.confirmed`, `.completed`, `.withdrawn` and
`.follow-up-created`, `-blocked` and `-none`. Queuing a follow-up is part of the
assign command, whose row carries the follow-up state. Metadata holds the
workspace id, path id, staff id, version, due date, follow-up state and, for an
attestation, the step id and procedure version. It holds no names.

Re-attestation writes `learning.assignment.reattestation-requested` on each
changed record (step id, the requested and the earlier procedure version) and
one `learning.path.reattestation-requested` on the path (step id, version, due
date, how many records changed and how many are left). An export writes
`learning.overview.exported` on entity type `TrainingOverview`.

A failed audit write rolls the command back.

## Not implemented

There is no restore for archived paths, no sharing of paths between workspaces
and no notification when a path changes, training is assigned or a step is
asked for again: the follow-up task is the only prompt, and Learning sends no
message. Re-attestation is never requested automatically and cannot be undone
in bulk. It covers procedure steps only; a link has no version. An attestation
cannot be retracted and a due date cannot be changed without withdrawing and
assigning again, or asking for a step again. A manager sees direct reports
only, and not staff who have left. A task that already exists stays open when
training is completed, withdrawn or asked for again. The overview reads every
assignment of the workspace per request (at most 5000) and is not paged. The
assistant tools were tested directly; no model run was part of the tests.

## Tests

- `services/api/src/modules/learning/__tests__`: domain rules, access and
  default grants, and integration suites against PostgreSQL with the real
  Knowledge, People and Tasks use cases. The integration suites run only when
  `LEARNING_TEST_DATABASE_URL` names a disposable `learning_test_*` database.
  The assignment suites also need `DATABASE_URL` set when the files are loaded.
- `packages/web-features/src/modules/learning/*.spec.tsx`: list, detail and
  editor states, My training, records, the assign form, the record detail, the
  reviewer picker, the overview, asking again and the export.
- `apps/e2e/playwright.learning.config.ts`: owner, reader, assigned person,
  manager, reviewer and refused members in a browser against a running API,
  including a republished procedure, asking again, a leaver and the CSV file.
- #1057 adds `training-reattestation.spec.ts`, `learning-tools.spec.ts` and
  `training-overview.int.test.ts`: groups per permitted scope, a republished
  procedure, the owner's request with its refusals, replay and rollback, staff
  who have left, and the export's scope.
